import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { SessionService } from '../../core/session.service';

import {
  Observable,
  catchError,
  finalize,
  forkJoin,
  map,
  tap,
  throwError,
} from 'rxjs';
import { API_BASE_URL } from '../../core/app-config';
import { SpringPage } from '../../core/spring-page.model';
import {
  ConfirmRequest,
  CreatePantryRequest,
  LOCATION_LABEL,
  PANTRY_LOCATIONS,
  PantryItem,
  PantryQuery,
  PantrySummary,
  PatchPantryRequest,
  QuantityRequest,
  RepurchaseResponse,
} from './pantry.model';

/* NOVO: itens por requisição. 24 preenche as duas colunas do desktop
   sem deixar a primeira carga lenta. */
export const TAMANHO_PAGINA = 24;

/* NOVO: opções de carga. Substituiu o segundo parâmetro booleano solto,
   que já não bastava com dois comportamentos independentes. */
export interface OpcoesCarga {
  incluirResumo?: boolean;
  acumular?: boolean;
}

@Injectable({ providedIn: 'root' })
export class PantryService {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly base = `${API_BASE_URL}/api/pantry`;

  constructor() {
    // Sem isso, os itens do usuário anterior continuam em memória depois
    // do logout — e como `carregado` fica true, a próxima pessoa nem vê
    // o skeleton: vê a lista alheia.
    this.session.registrarReset(() => this.resetar());
  }

  /* Estado compartilhado. A tela de estoque e o card da home leem os mesmos sinais. */
  readonly items = signal<PantryItem[]>([]);
  readonly summary = signal<PantrySummary | null>(null);
  readonly total = signal(0);
  readonly carregado = signal(false);
  readonly loading = signal(false);
  readonly refreshing = signal(false);
  readonly error = signal('');

  /* Derivados do summary — é ele que a home usa para o card verde. */
  readonly totalItens = computed(() => this.summary()?.total ?? 0);
  readonly emDia = computed(() => this.summary()?.porStatus?.['OK'] ?? 0);
  readonly acabando = computed(() => this.summary()?.porStatus?.['LOW'] ?? 0);
  readonly criticos = computed(() => this.summary()?.porStatus?.['CRITICAL'] ?? 0);
  readonly precisamAtencao = computed(() => this.acabando() + this.criticos());

  /* Os quatro locais sempre aparecem, mesmo com zero itens.
     Fica no service porque a home e a despensa mostram os mesmos chips. */
  readonly porLocal = computed(() =>
    PANTRY_LOCATIONS.map((local) => ({
      local,
      label: LOCATION_LABEL[local],
      total: this.summary()?.porLocation?.[local] ?? 0,
    })),
  );

  /**
   * GET /api/pantry — devolve Page<PantryItem> e alimenta `items`.
   *
   * ALTERADO: ganhou `acumular`. Com false (padrão) substitui a lista, que é
   * o comportamento de filtro e busca. Com true, concatena: é o que faz
   * "carregar mais" empilhar páginas em vez de trocar o conteúdo.
   */
  listar(
    query: PantryQuery = {},
    acumular = false,
  ): Observable<SpringPage<PantryItem>> {
    return this.http
      .get<SpringPage<PantryItem>>(this.base, { params: toParams(query) })
      .pipe(
        tap((page) => {
          const conteudo = page.content ?? [];

          if (acumular) {
            this.items.update((atuais) => [...atuais, ...conteudo]);
          } else {
            this.items.set(conteudo);
          }

          /* totalElements é o total do filtro, não o da página.
             É dele que sai o "de 137" da contagem. */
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

  /**
   * Carrega a página e, quando solicitado, o summary global em paralelo.
   *
   * ALTERADO: o segundo parâmetro virou objeto de opções.
   * - incluirResumo: o summary é global, não muda com filtro nem busca.
   * - acumular: repassa para `listar`.
   */
  carregar(
    query: PantryQuery = {},
    opcoes: OpcoesCarga = {},
  ): Observable<{
    page: SpringPage<PantryItem>;
    summary: PantrySummary | null;
  }> {
    const { incluirResumo = false, acumular = false } = opcoes;

    const primeiraCarga = !this.carregado();

    if (primeiraCarga) {
      this.loading.set(true);
    } else {
      this.refreshing.set(true);
    }

    this.error.set('');

    const requisicao: Observable<{
      page: SpringPage<PantryItem>;
      summary: PantrySummary | null;
    }> = incluirResumo
      ? forkJoin({
          page: this.listar(query, acumular),
          summary: this.resumo(),
        })
      : this.listar(query, acumular).pipe(
          map((page) => ({
            page,
            summary: null,
          })),
        );

    return requisicao.pipe(
      tap(() => this.carregado.set(true)),
      catchError((err: unknown) => {
        this.error.set(mensagemDeErro(err));
        return throwError(() => err);
      }),
      /* finalize cobre sucesso, erro e cancelamento do switchMap.
         Sem ele, uma requisição descartada deixa a barra presa. */
      finalize(() => {
        this.loading.set(false);
        this.refreshing.set(false);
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

  /* NOVO (Fase 1): POST /api/pantry/{id}/confirm
   *
   * Registra a resposta à pergunta de consumo. Três formas, mutuamente
   * exclusivas — o backend rejeita corpo vazio e rejeita tem+quantity juntos:
   *
   *   confirmar(id, { tem: true })       -> ainda tem, reancora a contagem
   *   confirmar(id, { tem: false })      -> acabou, quantidade vira zero
   *   confirmar(id, { quantity: 1.5 })   -> quantidade exata, melhor calibração
   *
   * Devolve o PantryItem já com status e consumptionRate atualizados, então
   * substituirLocalmente basta: não é preciso recarregar a lista.
   *
   * O summary NÃO é atualizado aqui, seguindo o padrão de criar/atualizar/
   * remover — quem chama decide se recarrega (ver o handler na tela). */
  confirmar(id: string, body: ConfirmRequest): Observable<PantryItem> {
    return this.http
      .post<PantryItem>(`${this.base}/${id}/confirm`, body)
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
    this.carregado.set(false);
    this.loading.set(false);
    this.refreshing.set(false);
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