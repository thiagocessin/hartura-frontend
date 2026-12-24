import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { SessionService } from '../../core/session.service';

import {
  Observable,
  catchError,
  finalize,
  forkJoin,
  map,
  of, // NOVO (Estoque): usado pelo buscarPorNome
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

/* NOVO: opções de carga. Substituiu o segundo parâmetro booleano solto. */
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

  /* ALTERADO: era `acabando`, que lia LOW, e depois virou `suficiente` somando
     SUFFICIENT + LOW. A soma existia para não perder os documentos gravados
     com o valor antigo enquanto a migração não rodava.
     A migração rodou e não sobrou nenhum LOW, então o segundo termo passou a
     ser sempre zero. Deixá-lo aqui faria a conta parecer maior do que é —
     e, pior, se um LOW voltasse a aparecer por qualquer motivo, o contador
     mostraria um item que o filtro não consegue trazer, porque o filtro pede
     SUFFICIENT puro para a API. Contador e filtro precisam ler a mesma fonte. */
  readonly suficiente = computed(
    () => this.summary()?.porStatus?.['SUFFICIENT'] ?? 0,
  );

  readonly criticos = computed(() => this.summary()?.porStatus?.['CRITICAL'] ?? 0);

  /* ALTERADO: acompanha o nome novo. "Atenção" continua sendo tudo que não
     está OK — item no mínimo é o gatilho de compra. */
  readonly precisamAtencao = computed(
    () => this.suficiente() + this.criticos(),
  );

  /* Os quatro locais sempre aparecem, mesmo com zero itens. */
  readonly porLocal = computed(() =>
    PANTRY_LOCATIONS.map((local) => ({
      local,
      label: LOCATION_LABEL[local],
      total: this.summary()?.porLocation?.[local] ?? 0,
    })),
  );

  /**
   * GET /api/pantry — devolve Page<PantryItem> e alimenta `items`.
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

          this.total.set(page.totalElements ?? 0);
        }),
      );
  }

  /**
   * GET /api/pantry/summary — contagens por status, local e categoria.
   *
   * ALTERADO: passou a aceitar o recorte da tela. Antes era sempre a
   * residência inteira, e por isso o contador ao lado de um filtro mostrava o
   * total global daquela dimensão enquanto a lista aplicava todos os filtros
   * ativos: com "Em dia" e "Geladeira" marcados, o chip dizia 10 e a lista
   * trazia 4.
   *
   * O backend aplica cada dimensão ignorando o filtro dela própria — então
   * `porStatus` respeita o local, e `porLocal` respeita o status. Cada número
   * é exatamente o que aquele clique vai mostrar.
   *
   * Chamadas sem argumento (a home, por exemplo) continuam recebendo o
   * panorama completo, sem recorte nenhum.
   */
  resumo(query: PantryQuery = {}): Observable<PantrySummary> {
    return this.http
      .get<PantrySummary>(`${this.base}/summary`, { params: toFiltroParams(query) })
      .pipe(tap((summary) => this.summary.set(summary)));
  }

  /**
   * Carrega a página e, quando solicitado, o summary em paralelo.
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
          /* ALTERADO: era `this.resumo()` sem argumento. O resumo agora
             depende do recorte, então precisa receber a mesma query da lista —
             senão continua sendo o total global e divergindo dos cards. */
          summary: this.resumo(query),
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

  // NOVO (Estoque): procura um item do estoque com o mesmo nome (sem acento e sem caixa).
  // Não altera os sinais da tela de estoque, então a despensa não é afetada.
  buscarPorNome(nome: string): Observable<PantryItem | null> {
    const alvo = normalizarNome(nome);

    if (!alvo) return of(null);

    const params = new HttpParams().set('q', nome.trim()).set('size', 50);

    return this.http.get<SpringPage<PantryItem>>(this.base, { params }).pipe(
      map((page) =>
        (page.content ?? []).find((item) => normalizarNome(item.name) === alvo) ?? null,
      ),
    );
  }

  /* NOVO (Fase 1.5): GET /api/pantry/review?limit=N
   *
   * Fila de conferência para o cartão da home. NÃO usa `carregar` nem
   * `listar` de propósito: aqueles escrevem em `items` e `total`, que são o
   * estado da tela de despensa. Um card de home não pode trocar a lista que o
   * usuário está vendo em outra aba — e `carregado` ficaria true, o que faria
   * a despensa pular o `incluirResumo` da primeira carga.
   *
   * A ordem e o filtro de "não confirmado hoje" vêm do servidor. */
  revisao(limite = 3): Observable<PantryItem[]> {
    const params = new HttpParams().set('limit', limite);

    return this.http.get<PantryItem[]>(`${this.base}/review`, { params });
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

  /* POST /api/pantry/{id}/confirm
   *
   *   confirmar(id, { tem: true })       -> ainda tem, reancora a contagem
   *   confirmar(id, { tem: false })      -> acabou, quantidade vira zero
   *   confirmar(id, { quantity: 1.5 })   -> quantidade exata
   *
   * Devolve o PantryItem já com status e consumptionRate atualizados. */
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

/**
 * Params do resumo: só recorte, sem paginação nem ordenação.
 *
 * O endpoint /summary não pagina — o facet devolve contagens inteiras. Mandar
 * page/size/sort seria ruído que o Spring ignoraria em silêncio; separar deixa
 * explícito que o resumo só conhece filtro.
 */
function toFiltroParams(query: PantryQuery): HttpParams {
  let params = new HttpParams();

  if (query.status) params = params.set('status', query.status);
  if (query.location) params = params.set('location', query.location);
  if (query.q?.trim()) params = params.set('q', query.q.trim());

  return params;
}

/** Converte um erro HTTP em texto para o usuário, sem expor detalhes técnicos. */
export function mensagemDeErro(err: unknown): string {
  const status = (err as { status?: number })?.status;

  if (status === 0) return 'Sem conexão com o servidor.';
  if (status === 401) return 'Sua sessão expirou. Entre novamente.';

  /* O backend devolve a mensagem no campo "erro" (GlobalExceptionHandler).
     Ela vem antes dos fallbacks por status, para não ser escondida por eles. */
  const corpo = (err as { error?: { erro?: string; message?: string } })?.error;
  const doServidor = corpo?.erro ?? corpo?.message;

  if (doServidor) return doServidor;
  if (status === 403) return 'Você não tem permissão para esta ação.';
  if (status === 404) return 'Item não encontrado.';
  if (status !== undefined && status >= 500) {
    return 'O servidor não conseguiu concluir a operação. Tente novamente.';
  }

  return 'Não foi possível concluir a operação.';
}

// NOVO (Estoque): nome para comparação, sem acento, sem caixa e com espaços simples.
export function normalizarNome(nome: string | null | undefined): string {
  return (nome ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}