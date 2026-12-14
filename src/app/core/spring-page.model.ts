/* Envelope de paginação do Spring Data.
   Fica em core porque pantry, lists e history devolvem Page<T> — três módulos. */

/**
 * Todo endpoint de listagem do backend declara `Pageable` e retorna `Page<T>`:
 * GET /api/pantry  → Page<PantryItem>
 * GET /api/lists   → Page<ShoppingList>
 */
export interface SpringPage<T> {
  /** Os registros da página atual. Confirmado pela coleção Postman (body.content). */
  content: T[];
  totalElements: number;
  totalPages: number;
  /** Índice da página atual, começando em 0 — igual ao `page` do Pageable. */
  number: number;
  size: number;
  first: boolean;
  last: boolean;
  empty: boolean;
  numberOfElements: number;
}

/** Parâmetros que qualquer endpoint paginado aceita via Pageable. */
export interface PageQuery {
  page?: number;
  size?: number;
  /** Formato do Spring: "campo,direção". Ex: "name,asc" ou "createdAt,desc". */
  sort?: string;
}