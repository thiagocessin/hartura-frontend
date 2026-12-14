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
export type PantryStatus = 'OK' | 'LOW' | 'CRITICAL';

export const PANTRY_STATUSES: readonly PantryStatus[] = ['OK', 'LOW', 'CRITICAL'];

export const STATUS_LABEL: Record<PantryStatus, string> = {
  OK: 'Em dia',
  LOW: 'Acabando',
  CRITICAL: 'Crítico',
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
  createdAt: string;
  updatedAt: string;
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
 */
export function calcularStatus(
  quantity: number,
  minQuantity: number,
): PantryStatus {
  const qtd = quantity ?? 0;
  const min = minQuantity ?? 0;

  if (min <= 0) return qtd > 0 ? 'OK' : 'CRITICAL';
  if (qtd > min * 1.5) return 'OK';
  if (qtd > min) return 'LOW';

  return 'CRITICAL';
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