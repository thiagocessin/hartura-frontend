/**
 * Espelha o módulo com.hartura.list do backend.
 *
 * Os nomes dos campos seguem o JSON do Spring: `totalEstimated` é calculado no
 * servidor a cada leitura (é @Transient) e `checked` é boolean primitivo, então
 * vem sempre presente, nunca nulo.
 */

export type ListType = 'WEEKLY' | 'MONTHLY' | 'ONE_OFF';
export type ListStatus = 'DRAFT' | 'ACTIVE' | 'COMPLETED' | 'ARCHIVED';

/** Classe embutida em ShoppingList — não é coleção própria. */
export interface ListItem {
  id: string;
  name: string;
  normalizedName?: string;
  quantity: number;
  unit: string;
  category?: string;
  /** boolean primitivo no Java: nunca vem null. */
  checked: boolean;
  /** Preço UNITÁRIO. O total do item é price × quantity. */
  price?: number;
  notes?: string;
}

export interface ShoppingList {
  id: string;
  name: string;
  type: ListType;
  status: ListStatus;
  items: ListItem[];
  /** Soma de price × quantity, calculada no servidor. Zero quando não há preço. */
  totalEstimated: number;
  /** NOVO: versão de controle de concorrência. O cliente devolve a que leu nas alterações. */
  version?: number;
  completedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

/* ---------- Requests ---------- */

export interface CreateItemRequest {
  name: string;
  quantity?: number;
  unit?: string;
  category?: string;
  notes?: string;
}

export interface CreateListRequest {
  name: string;
  /** O backend usa ONE_OFF quando ausente. */
  type?: ListType;
  items?: CreateItemRequest[];
}

export interface PatchListRequest {
  name?: string;
  type?: ListType;
  status?: ListStatus;
  /** NOVO: versão lida pelo cliente. Se estiver desatualizada, o backend responde 409. */
  version?: number;
}

export interface PatchItemRequest {
  name?: string;
  quantity?: number;
  unit?: string;
  category?: string;
  checked?: boolean;
  price?: number;
  notes?: string;
  /** NOVO: versão lida pelo cliente. Se estiver desatualizada, o backend responde 409. */
  version?: number;
}

/**
 * Resposta da conclusão.
 *
 * `nextListId` já vem preenchido quando o tipo é recorrente — é o backend
 * criando a próxima lista a partir desta. `itemsRemaining` conta os itens que
 * ficaram desmarcados e não foram para a despensa.
 */
export interface CompleteListResponse {
  listId: string;
  purchaseId: string;
  itemsToPantry: number;
  itemsRemaining: number;
  nextListId?: string;
  totalSpent: number;
  completedAt: string;
}

export interface ListQuery {
  status?: ListStatus;
  page?: number;
  size?: number;
}

/* ---------- Rótulos ---------- */

export const LIST_TYPE_LABEL: Record<ListType, string> = {
  WEEKLY: 'Semanal',
  MONTHLY: 'Mensal',
  ONE_OFF: 'Avulsa',
};

export const LIST_STATUS_LABEL: Record<ListStatus, string> = {
  DRAFT: 'Rascunho',
  ACTIVE: 'Em andamento',
  COMPLETED: 'Concluída',
  ARCHIVED: 'Arquivada',
};

/**
 * Badge do tipo. Reaproveita as variantes globais do _ui.scss.
 *
 * Recorrente em verde e avulsa em neutro não é decoração: é o que explica por
 * que uma lista volta sozinha e a outra não. A cor faz essa distinção antes de
 * o usuário ler o rótulo.
 */
export const LIST_TYPE_BADGE: Record<ListType, string> = {
  WEEKLY: 'badge badge-verde',
  MONTHLY: 'badge badge-verde',
  ONE_OFF: 'badge',
};

export const LIST_STATUS_BADGE: Record<ListStatus, string> = {
  DRAFT: 'badge',
  ACTIVE: 'badge badge-acafrao',
  COMPLETED: 'badge badge-verde',
  ARCHIVED: 'badge',
};

/** Ordem dos tipos no seletor de criação. */
export const LIST_TYPES: ListType[] = ['WEEKLY', 'MONTHLY', 'ONE_OFF'];

/* ---------- Derivados ---------- */

/** Quantos itens estão marcados. */
export function contarMarcados(lista: ShoppingList): number {
  return (lista.items ?? []).filter((item) => item.checked).length;
}

/**
 * Progresso de 0 a 100.
 *
 * Lista vazia devolve 0, não 100 — uma barra cheia numa lista sem item daria a
 * impressão de tarefa cumprida.
 */
export function progresso(lista: ShoppingList): number {
  const total = (lista.items ?? []).length;
  if (total === 0) return 0;

  return (contarMarcados(lista) / total) * 100;
}

/** Total do item, ou null quando falta preço. */
export function totalDoItem(item: ListItem): number | null {
  if (item.price == null || item.quantity == null) return null;

  return item.price * item.quantity;
}

/** Formata em reais. Usado no card e no resumo da conclusão. */
export function formatarMoeda(valor: number | null | undefined): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(Number(valor ?? 0));
}

/** Data da compra, com ano para diferenciar listas de períodos semelhantes. */
export function formatarData(iso: string | undefined): string {
  if (!iso) return '';

  return new Intl.DateTimeFormat('pt-BR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(iso));
}

/**
 * Gera a chave de idempotência exigida por POST /{id}/complete.
 *
 * crypto.randomUUID existe no Safari 15.4+. O fallback cobre webview antigo,
 * e não é criptográfico de propósito: a chave só precisa ser única por
 * tentativa, não imprevisível.
 */
export function gerarChaveIdempotencia(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

/* ---------- Recorrência ---------- */

/**
 * Semanal ou mensal é recorrente: a lista vira um modelo com os itens que a
 * pessoa sempre compra e fica disponível para "Preparar agora" a qualquer hora.
 * Avulsa (ONE_OFF) é uma compra pontual e não vira modelo.
 */
export function ehRecorrente(lista: Pick<ShoppingList, 'type'>): boolean {
  return lista.type === 'WEEKLY' || lista.type === 'MONTHLY';
}

/** Nome comparável: sem acento, sem maiúscula, sem espaço extra. */
export function chaveDeNome(nome: string): string {
  return (nome ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Converte um modelo recorrente na lista que vai para o mercado:
 * cópia dos itens (quantidade, unidade e categoria), nada marcado e tipo
 * avulso — assim ela convive com o modelo sem se confundir com ele.
 */
export function modeloParaListaAtiva(modelo: ShoppingList): CreateListRequest {
  return {
    name: modelo.name,
    type: 'ONE_OFF',
    items: (modelo.items ?? []).map((item) => ({
      name: item.name,
      quantity: item.quantity,
      unit: item.unit,
      ...(item.category ? { category: item.category } : {}),
    })),
  };
}