/**
 * Espelha o pacote com.hartura.notafiscal do backend.
 *
 * Nada aqui é inventado: cada campo existe em NotaFiscalService.LeituraNota,
 * ItemConferencia ou NotaAplicada.
 */

/** Um item lido do cupom, como o backend devolveu para conferência. */
export interface ItemConferencia {
  codigo: string;
  descricao: string;
  nomeNormalizado: string;
  quantidade: number;
  unidade: string;
  valorUnitario: number | null;
  valorTotal: number | null;
  /** Sugestão do backend por palavra-chave. null quando não reconheceu. */
  categoria: string | null;
  codigoBarras: string | null;
  /** Sempre false na leitura; a tela decide o que marcar. */
  selecionado: boolean;
}

/** Resposta de POST /api/nota-fiscal/ler */
export interface LeituraNota {
  chave: string;
  chaveResumo: string;
  emitente: string | null;
  emitidaEm: string | null;
  valorTotal: number | null;
  /** true quando veio do simulador ou de uma chave fapi_test_. */
  homologacao: boolean;
  /** true quando esta casa já aplicou esta nota ao estoque. */
  jaAplicada: boolean;
  itens: ItemConferencia[];
}

/** Resposta de POST /api/nota-fiscal/aplicar */
export interface NotaAplicada {
  chave: string;
  householdId: string;
  itensAplicados: number;
  itensIgnorados: number;
  aplicadaEm: string;
}

/**
 * Item na tela, com o estado de seleção que só o cliente conhece.
 *
 * O backend devolve `selecionado: false` de propósito: quem decide o que vai
 * para o estoque é a pessoa, não o servidor.
 */
export interface ItemTela extends ItemConferencia {
  marcado: boolean;
  /** Item que já existe no estoque com esse nome — mostrado como informação. */
  jaNoEstoque: boolean;
}

/** Formata em reais; null vira "—" em vez de R$ 0,00 enganoso. */
export function moeda(valor: number | null | undefined): string {
  if (valor == null) return '—';
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(valor);
}

/** Quantidade no formato brasileiro, sem casas decimais inúteis. */
export function quantidade(valor: number, unidade: string): string {
  const numero = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 }).format(valor ?? 0);
  return `${numero} ${unidade || 'un'}`;
}

/** Data legível para o cabeçalho do cupom. */
export function dataCurta(iso: string | null): string {
  if (!iso) return '';
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return '';

  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(data);
}

/**
 * Total dos itens marcados.
 *
 * Usa valorTotal da nota, não valorUnitario × quantidade: o cupom pode ter
 * desconto por item e a conta refeita aqui divergiria do que a pessoa pagou.
 */
export function totalMarcado(itens: ItemTela[]): number {
  return itens
    .filter((item) => item.marcado)
    .reduce((soma, item) => soma + (item.valorTotal ?? 0), 0);
}
