/* Espelha o pacote com.hartura.pantry do backend.
   Cada campo abaixo existe no PantryItem.java ou em um dos DTOs —
   nada aqui é inventado. O que é String no Java continua string aqui. */

/** PantryLocation.java */
export type PantryLocation = 'PANTRY' | 'FRIDGE' | 'FREEZER' | 'CLEANING';

export const PANTRY_LOCATIONS: readonly PantryLocation[] = [
  'PANTRY',
  'FRIDGE',
  'FREEZER',
  'CLEANING',
];

export const LOCATION_LABEL: Record<PantryLocation, string> = {
  PANTRY: 'Despensa',
  FRIDGE: 'Geladeira',
  FREEZER: 'Freezer',
  CLEANING: 'Higiene e limpeza',
};

/** PantryStatus.java */
/* ALTERADO: SUFFICIENT entrou. A escala agora é OK > SUFFICIENT > CRITICAL,
   correspondendo a acima de 1,5× o mínimo, no mínimo, e abaixo do mínimo.

   LOW permanece no tipo por causa dos documentos já gravados no Mongo. O
   cálculo não o produz mais, mas ele ainda chega nas respostas até a migração
   reescrever os itens antigos. Sai do tipo depois disso. */
export type PantryStatus = 'OK' | 'LOW' | 'CRITICAL' | 'SUFFICIENT';

/* ALTERADO: SUFFICIENT no lugar de LOW. Esta constante não alimenta os botões
   de filtro da despensa — eles são escritos à mão no pantry.html. Fica
   coerente com a régua nova de qualquer forma. */
export const PANTRY_STATUSES: readonly PantryStatus[] = [
  'OK',
  'SUFFICIENT',
  'CRITICAL',
];

export const STATUS_LABEL: Record<PantryStatus, string> = {
  OK: 'Em dia',
  /* Legado: só aparece até a migração reescrever o status gravado. */
  LOW: 'Acabando',
  CRITICAL: 'Crítico',
  /* NOVO */
  SUFFICIENT: 'Suficiente',
};

/* NOVO (Fase 1): RateSource.java — origem da taxa de consumo.
   A ordem abaixo é a de confiança: MEDIDO vence COMPRA, que vence PADRAO. */
export type RateSource = 'MEDIDO' | 'COMPRA' | 'PADRAO';

export const RATE_SOURCE_LABEL: Record<RateSource, string> = {
  MEDIDO: 'medido pelas suas respostas',
  COMPRA: 'estimado pelas compras',
  PADRAO: 'estimativa inicial',
};

/** PantryItem.java — documento retornado pela API */
export interface PantryItem {
  id: string;
  ownerId: string;
  householdId: string;
  name: string;
  normalizedName: string;
  quantity: number; // BigDecimal chega como number no JSON
  unit: string; // String livre no backend
  category: string; // String livre no backend
  purchaseCount: number;
  firstPurchasedAt: string | null; // ISO Instant
  lastPurchasedAt: string | null;
  location: PantryLocation;
  minQuantity: number;
  status: PantryStatus;

  /* NOVO (Fase 1): previsão de consumo.
   *
   * Opcionais de propósito: documentos criados antes desta fase não têm os
   * campos, e Jackson pode simplesmente não enviá-los. `undefined` e `null`
   * significam a mesma coisa aqui — "não sei" — e o estimador trata os dois. */

  /** Quando alguém afirmou a quantidade. null = nunca confirmado. */
  confirmedAt?: string | null;

  /** Consumo em unidades por dia. null = desconhecido, item não decai. */
  consumptionRate?: number | null;

  /** Origem da taxa. Presente apenas quando consumptionRate existe. */
  rateSource?: RateSource | null;

  createdAt: string;
  updatedAt: string;
    /** Quando o item entrou no estoque. Itens antigos podem vir sem data. */
  estocadoEm?: string | null;

  /** Dias desde a inclusão, calculados pelo servidor a cada resposta. */
  diasNoEstoque?: number | null;
}

/** PantrySummary.java — record devolvido por GET /api/pantry/summary */
export interface PantrySummary {
  total: number;
  porStatus: Record<string, number>;
  porLocation: Record<string, number>;
  porCategory: Record<string, number>;
}

/** CreatePantryRequest.java */
export interface CreatePantryRequest {
  name: string;
  quantity: number;
  unit: string;
  category: string;
  location: PantryLocation;
  minQuantity: number;
}

/** PatchPantryRequest.java — PATCH aceita qualquer subconjunto */
export type PatchPantryRequest = Partial<CreatePantryRequest>;

/** QuantityRequest.java */
export interface QuantityRequest {
  quantity: number;
}

/* NOVO (Fase 1): ConfirmRequest.java
 *
 * Os três campos são mutuamente exclusivos, e o backend rejeita corpo vazio
 * ou tem+quantity juntos. Repare que `tem` é opcional: omitir é diferente de
 * false, e é essa diferença que permite mandar só a quantidade. */
export interface ConfirmRequest {
  tem?: boolean;
  quantity?: number;
  suggestionId?: string;
}

/** RepurchaseResponse.java */
export interface RepurchaseResponse {
  listId: string;
  itemName: string;
  listCreated: boolean;
  itemAdded: boolean;
}

/** Filtros aceitos por GET /api/pantry (todos opcionais no backend) */
export interface PantryQuery {
  status?: PantryStatus;
  location?: PantryLocation;
  q?: string;
  page?: number;
  size?: number;
  sort?: string;
}

/**
 * Replica PantryStatusCalculator.java para atualização otimista na tela.
 * A verdade continua sendo o status que a API devolve.
 *
 * ALTERADO: a segunda faixa era LOW (quantidade > mínimo) e virou SUFFICIENT
 * (quantidade >= mínimo). Item exatamente no mínimo deixou de ser CRITICAL.
 */
export function calcularStatus(
  quantity: number,
  minQuantity: number,
): PantryStatus {
  const qtd = quantity ?? 0;
  const min = minQuantity ?? 0;

  if (min <= 0) return qtd > 0 ? 'OK' : 'CRITICAL';

  /* A folga de 1e-9 existe porque o Java usa BigDecimal e aqui é double:
     0,7 × 1,5 dá 1,0499999999999998, e sem ela o front marcaria OK num item
     que o backend considera SUFFICIENT. A conta do servidor é a que vale;
     a réplica só precisa errar o menos possível. */
  if (qtd - min * 1.5 > 1e-9) return 'OK';

  /* >= e não >: é exatamente esta comparação que tira o "igual ao mínimo"
     do crítico. */
  if (qtd >= min) return 'SUFFICIENT';

  return 'CRITICAL';
}

/* ==========================================================================
   NOVO (Fase 1): previsão de consumo — espelha ConsumptionEstimator.java

   Esta réplica existe para uma coisa só: desenhar a linha "≈ 0,4 kg · acaba
   em 2 dias" sem uma ida ao servidor por item. A verdade continua sendo o
   que a API calcula; se as duas divergirem, a da API ganha.
   ========================================================================== */

/** ConsumptionEstimator.JANELA_MAXIMA_DIAS */
export const JANELA_MAXIMA_DIAS = 60;

const SEGUNDOS_POR_DIA = 86_400;

/**
 * Dias corridos desde a confirmação, limitados a JANELA_MAXIMA_DIAS.
 *
 * Confirmação no futuro (relógio do aparelho adiantado) conta como zero.
 * Sem o teto, um item esquecido há seis meses ficaria "acabado" para sempre
 * e a previsão viraria ficção.
 */
export function diasDeDecaimento(
  confirmadoEm: string | null | undefined,
  agora: Date = new Date(),
): number {
  if (!confirmadoEm) return 0;

  const confirmado = new Date(confirmadoEm).getTime();

  if (!Number.isFinite(confirmado)) return 0;

  const segundos = (agora.getTime() - confirmado) / 1000;

  if (!Number.isFinite(segundos) || segundos <= 0) return 0;

  return Math.min(segundos / SEGUNDOS_POR_DIA, JANELA_MAXIMA_DIAS);
}

/**
 * Quantidade restante estimada.
 *
 * Sem taxa conhecida devolve a própria quantidade: melhor mostrar o último
 * valor afirmado do que inventar uma queda.
 */
export function estimar(
  item: PantryItem,
  agora: Date = new Date(),
): number {
  const quantidade = item.quantity ?? 0;
  const taxa = item.consumptionRate;

  if (taxa == null || taxa <= 0 || !item.confirmedAt) return quantidade;

  const estimativa = quantidade - taxa * diasDeDecaimento(item.confirmedAt, agora);

  return estimativa < 0 ? 0 : estimativa;
}

/**
 * Dias até o item chegar no mínimo — que é o "acaba" para quem usa o app.
 *
 * Desconta o mínimo de propósito: com 500 g em estoque e mínimo de 200 g,
 * o usuário considera que acabou quando bate 200 g, não zero.
 * null quando não há taxa: sem ela não existe previsão honesta.
 */
export function diasRestantes(
  item: PantryItem,
  agora: Date = new Date(),
): number | null {
  const taxa = item.consumptionRate;

  if (taxa == null || taxa <= 0) return null;

  const folga = estimar(item, agora) - (item.minQuantity ?? 0);

  if (folga <= 0) return 0;

  /* Arredonda a uma casa, como o backend faz com HALF_UP. */
  return Math.round((folga / taxa) * 10) / 10;
}

/** Status aplicado à estimativa, com a mesma régua de calcularStatus. */
export function statusEstimado(
  item: PantryItem,
  agora: Date = new Date(),
): PantryStatus {
  return calcularStatus(estimar(item, agora), item.minQuantity ?? 0);
}

/* NOVO (Fase 1): o que a tela precisa para desenhar a linha de previsão. */
export interface Previsao {
  /** Quantidade estimada hoje, já arredondada para exibição. */
  quantidade: string;
  /** Dias até o mínimo. null quando não há taxa. */
  diasRestantes: number | null;
  status: PantryStatus;
  /** Texto pronto para o card: "acaba em 2 dias". Vazio quando não há taxa. */
  rotulo: string;
  /** true quando já passou do prazo — o card usa outro tom. */
  atrasado: boolean;
}

const FORMATO_QUANTIDADE = new Intl.NumberFormat('pt-BR', {
  maximumFractionDigits: 2,
});

/**
 * Monta os textos da linha de previsão.
 *
 * Devolve null quando o item não tem taxa: nesse caso a tela não mostra
 * previsão nenhuma, em vez de mostrar "—" ou um número inventado.
 */
export function descreverPrevisao(
  item: PantryItem,
  agora: Date = new Date(),
): Previsao | null {
  const taxa = item.consumptionRate;

  if (taxa == null || taxa <= 0) return null;

  const estimada = estimar(item, agora);
  const dias = diasRestantes(item, agora);
  const status = calcularStatus(estimada, item.minQuantity ?? 0);

  const quantidade = `${FORMATO_QUANTIDADE.format(estimada)} ${item.unit}`;

  if (dias === null) {
    return { quantidade, diasRestantes: null, status, rotulo: '', atrasado: false };
  }

  if (dias <= 0) {
    return {
      quantidade,
      diasRestantes: 0,
      status,
      rotulo: 'já era pra ter acabado',
      atrasado: true,
    };
  }

  const rotulo = dias === 1 ? 'acaba em 1 dia' : `acaba em ${Math.round(dias)} dias`;

  return { quantidade, diasRestantes: dias, status, rotulo, atrasado: false };
}

/** Sugestões para os selects — a API aceita qualquer String */
export const UNIDADES_SUGERIDAS = [
  'un',
  'kg',
  'g',
  'L',
  'ml',
  'pacote',
  'caixa',
  'maço',
  'dúzia',
  'fatia',
  'garrafa',
  'lata',
  'pote',
  'rolo',
  'saco',
] as const;

export const CATEGORIAS_SUGERIDAS = [
  'Mercearia',
  'Frios',
  'Hortifruti',
  'Carnes',
  'Bebidas',
  'Congelados',
  'Higiene',
  'Limpeza',
] as const;


/**
 * Linha do card: "Em estoque desde dd/mm/aaaa · N dias".
 * Item sem data (anterior à migração) mostra "—", sem número inventado.
 */
export function descreverEstoque(item: PantryItem): string {
  if (!item.estocadoEm || item.diasNoEstoque == null) return '—';

  const data = new Date(item.estocadoEm).toLocaleDateString('pt-BR');
  const dias = item.diasNoEstoque;

  if (dias === 0) return `Em estoque desde ${data} · entrou hoje`;
  if (dias === 1) return `Em estoque desde ${data} · 1 dia`;

  return `Em estoque desde ${data} · ${dias} dias`;
}