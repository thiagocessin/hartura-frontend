import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, forkJoin, tap } from 'rxjs';
import { API_BASE_URL } from '../../core/app-config';
import { SpringPage } from '../../core/spring-page.model';
import {
  CreatePantryRequest,
  PantryItem,
  PantryQuery,
  PantrySummary,
  PatchPantryRequest,
  QuantityRequest,
  RepurchaseResponse,
} from './pantry.model';

@Injectable({ providedIn: 'root' })
export class PantryService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/api/pantry`;

  /* Estado compartilhado. A tela de estoque e o card da home leem os mesmos sinais. */
  readonly items = signal<PantryItem[]>([]);
  readonly summary = signal<PantrySummary | null>(null);
  readonly total = signal(0);
  readonly loading = signal(false);
  readonly error = signal('');

  /* Derivados do summary — é ele que a home usa para o card verde. */
  readonly totalItens = computed(() => this.summary()?.total ?? 0);
  readonly emDia = computed(() => this.summary()?.porStatus?.['OK'] ?? 0);
  readonly acabando = computed(() => this.summary()?.porStatus?.['LOW'] ?? 0);
  readonly criticos = computed(() => this.summary()?.porStatus?.['CRITICAL'] ?? 0);
  readonly precisamAtencao = computed(() => this.acabando() + this.criticos());

  /** GET /api/pantry — devolve Page<PantryItem> e alimenta `items`. */
  listar(query: PantryQuery = {}): Observable<SpringPage<PantryItem>> {
    return this.http
      .get<SpringPage<PantryItem>>(this.base, { params: toParams(query) })
      .pipe(
        tap((page) => {
          this.items.set(page.content ?? []);
          this.total.set(page.totalElements ?? 0);
        }),
      );
  }

  /** GET /api/pantry/summary — contagens por status, local e categoria. */
  resumo(): Observable<PantrySummary> {
    return this.http
      .get<PantrySummary>(`${this.base}/summary`)
      .pipe(tap((summary) => this.summary.set(summary)));
  }

  /** GET /api/pantry + GET /api/pantry/summary em paralelo. */
  carregar(query: PantryQuery = {}): Observable<{
    page: SpringPage<PantryItem>;
    summary: PantrySummary;
  }> {
    this.loading.set(true);
    this.error.set('');

    return forkJoin({
      page: this.listar(query),
      summary: this.resumo(),
    }).pipe(
      tap({
        next: () => this.loading.set(false),
        error: (err) => {
          this.error.set(mensagemDeErro(err));
          this.loading.set(false);
        },
      }),
    );
  }

  /** GET /api/pantry/{id} */
  buscar(id: string): Observable<PantryItem> {
    return this.http.get<PantryItem>(`${this.base}/${id}`);
  }

  /** POST /api/pantry — devolve 201 com o item criado. */
  criar(body: CreatePantryRequest): Observable<PantryItem> {
    return this.http
      .post<PantryItem>(this.base, body)
      .pipe(tap((item) => this.inserirLocalmente(item)));
  }

  /** PATCH /api/pantry/{id} */
  atualizar(id: string, body: PatchPantryRequest): Observable<PantryItem> {
    return this.http
      .patch<PantryItem>(`${this.base}/${id}`, body)
      .pipe(tap((item) => this.substituirLocalmente(item)));
  }

  /** PATCH /api/pantry/{id}/quantity — atalho do backend para só a quantidade. */
  ajustarQuantidade(id: string, quantity: number): Observable<PantryItem> {
    const body: QuantityRequest = { quantity };

    return this.http
      .patch<PantryItem>(`${this.base}/${id}/quantity`, body)
      .pipe(tap((item) => this.substituirLocalmente(item)));
  }

  /** DELETE /api/pantry/{id} — devolve 204 sem corpo. */
  remover(id: string): Observable<void> {
    return this.http
      .delete<void>(`${this.base}/${id}`)
      .pipe(tap(() => this.removerLocalmente(id)));
  }

  /**
   * POST /api/pantry/{id}/repurchase
   * Coloca o item na lista ativa — cria a lista se não existir (`listCreated`).
   */
  repor(id: string): Observable<RepurchaseResponse> {
    return this.http.post<RepurchaseResponse>(`${this.base}/${id}/repurchase`, {});
  }

  /** Limpa o estado ao sair da sessão. */
  resetar(): void {
    this.items.set([]);
    this.summary.set(null);
    this.total.set(0);
    this.error.set('');
  }

  private inserirLocalmente(item: PantryItem): void {
    this.items.update((atual) => [item, ...atual]);
    this.total.update((n) => n + 1);
  }

  private substituirLocalmente(item: PantryItem): void {
    this.items.update((atual) =>
      atual.map((existente) => (existente.id === item.id ? item : existente)),
    );
  }

  private removerLocalmente(id: string): void {
    this.items.update((atual) => atual.filter((item) => item.id !== id));
    this.total.update((n) => Math.max(n - 1, 0));
  }
}

/** Monta o query string só com os campos preenchidos. */
function toParams(query: PantryQuery): HttpParams {
  let params = new HttpParams();

  if (query.status) params = params.set('status', query.status);
  if (query.location) params = params.set('location', query.location);
  if (query.q?.trim()) params = params.set('q', query.q.trim());
  if (query.page != null) params = params.set('page', query.page);
  if (query.size != null) params = params.set('size', query.size);
  if (query.sort) params = params.set('sort', query.sort);

  return params;
}

/** O backend ainda não padronizou o corpo de erro; isto cobre os casos conhecidos. */
export function mensagemDeErro(err: unknown): string {
  const status = (err as { status?: number })?.status;

  if (status === 0) return 'Sem conexão com o servidor.';
  if (status === 401) return 'Sua sessão expirou. Entre novamente.';
  if (status === 403) return 'Você não tem permissão para esta ação.';
  if (status === 404) return 'Item não encontrado.';

  const message = (err as { error?: { message?: string } })?.error?.message;

  return message ?? 'Não foi possível concluir a operação.';
}