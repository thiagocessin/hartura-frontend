import { PantryItem } from './pantry.model';

export type IconeCategoria =
  | 'graos'
  | 'frios'
  | 'hortifruti'
  | 'carnes'
  | 'bebidas'
  | 'congelados'
  | 'higiene'
  | 'limpeza'
  | 'caixa';

/** Compara sem acento, sem maiúscula e sem espaço extra. */
function normalizar(valor: string | null | undefined): string {
  return (valor ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

const POR_CATEGORIA: Record<string, IconeCategoria> = {
  mercearia: 'graos',
  frios: 'frios',
  hortifruti: 'hortifruti',
  carnes: 'carnes',
  bebidas: 'bebidas',
  congelados: 'congelados',
  higiene: 'higiene',
  limpeza: 'limpeza',
};

/**
 * Escolhe o ícone do item pela categoria que já vem da API.
 * Quando a categoria não é reconhecida (ou está vazia), cai no ícone neutro
 * de caixa — nenhum item fica sem ícone.
 */
export function iconeDoItem(item: { category?: string | null }): IconeCategoria {
  return POR_CATEGORIA[normalizar(item.category)] ?? 'caixa';
}