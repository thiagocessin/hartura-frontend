import { HttpClient, HttpErrorResponse, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, catchError, forkJoin, map, switchMap, tap, throwError } from 'rxjs';

import { API_BASE_URL } from '../../core/app-config';
import { SpringPage } from '../../core/spring-page.model';
import { SessionService } from '../../core/session.service';
import { mensagemDeErro } from '../pantry/pantry.service';
import {
  CompleteListResponse,
  CreateItemRequest,
  CreateListRequest,
  ListQuery,
  PatchItemRequest,
  PatchListRequest,
  ShoppingList,
  chaveDeNome,
  ehRecorrente,
  gerarChaveIdempotencia,
  modeloParaListaAtiva,
} from './list.model';

/** Listas concluídas por página no histórico. */
export const TAMANHO_PAGINA_HISTORICO = 10;

/** Teto das ativas. Na prática são uma ou duas; 50 é folga, não expectativa. */
const TETO_ATIVAS = 50;

@Injectable({ providedIn: 'root' })
export class ListService {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly base = `${API_BASE_URL}/api/lists`;

  /**
   * Chaves de idempotência por lista.
   *
   * A chave precisa ser ESTÁVEL por tentativa. Gerar uma nova a cada clique
   * seria pior que não ter idempotência: o usuário toca em "Concluir", a rede
   * cai depois de o servidor já ter processado, ele tenta de novo com outra
   * chave — e a compra é aplicada duas vezes na despensa.
   *
   * O Map guarda a chave até a resposta chegar. Em erro ela fica, e a próxima
   * tentativa reaproveita a mesma. Em sucesso, sai.
   */
  private readonly chavesConclusao = new Map<string, string>();

  /* Um signal para cada seção: em andamento (ativas) e histórico. */
  readonly ativas = signal<ShoppingList[]>([]);
  readonly historico = signal<ShoppingList[]>([]);
  readonly totalHistorico = signal(0);

  /**
   * Recorrentes: as listas semanais e mensais.
   *
   * Elas são MODELOS. Ficam sempre disponíveis com os itens que a pessoa costuma
   * comprar e não vão para o mercado — "Preparar agora" cria uma cópia avulsa a
   * partir delas. Por isso são derivadas de `ativas`: enquanto o modelo existe,
   * ele está ACTIVE.
   */
  readonly recorrentes = computed(() =>
    this.ativas().filter((lista) => ehRecorrente(lista)),
  );

  /** Ativas de verdade: as avulsas em andamento, as que vão para as compras. */
  readonly ativasAvulsas = computed(() =>
    this.ativas().filter((lista) => !ehRecorrente(lista)),
  );

  readonly totalRecorrentes = computed(() => this.recorrentes().length);

  readonly carregado = signal(false);
  readonly loading = signal(false);
  readonly error = signal('');

  /** Quantas listas estão de fato em uso (as recorrentes são modelos). */
  readonly emAndamento = computed(() => this.ativasAvulsas().length);

  /** Soma do histórico carregado. Cresce conforme o "carregar mais". */
  readonly gastoHistorico = computed(() =>
    this.historico().reduce((soma, lista) => soma + (lista.totalEstimated ?? 0), 0),
  );

  constructor() {
    // Mesmo motivo do PantryService: sem isso a próxima sessão herda as
    // listas de quem saiu.
    this.session.registrarReset(() => this.resetar());
  }

  /* ---------- Cargas ---------- */

  /**
   * GET /api/lists?status=ACTIVE
   *
   * Sem paginação de propósito: lista em andamento é uma ou duas. Paginar aqui
   * só criaria a possibilidade de uma ativa ficar escondida na página 2.
   */
  carregarAtivas(): Observable<ShoppingList[]> {
    const params = new HttpParams().set('status', 'ACTIVE').set('size', TETO_ATIVAS);

    return this.http.get<SpringPage<ShoppingList>>(this.base, { params }).pipe(
      map((page) => page.content ?? []),
      tap((listas) => this.ativas.set(listas)),
    );
  }

  /** GET /api/lists?status=COMPLETED — paginado, acumula quando pedido. */
  carregarHistorico(
    page = 0,
    acumular = false,
  ): Observable<SpringPage<ShoppingList>> {
    const params = new HttpParams()
      .set('status', 'COMPLETED')
      .set('page', page)
      .set('size', TAMANHO_PAGINA_HISTORICO);

    return this.http.get<SpringPage<ShoppingList>>(this.base, { params }).pipe(
      tap((pagina) => {
        const conteudo = pagina.content ?? [];

        if (acumular) {
          this.historico.update((atuais) => [...atuais, ...conteudo]);
        } else {
          this.historico.set(conteudo);
        }

        this.totalHistorico.set(pagina.totalElements ?? 0);
      }),
    );
  }

  /**
   * Carga inicial: as duas seções em paralelo.
   *
   * forkJoin e não duas chamadas soltas: se uma falhar, a outra não deve deixar
   * a tela num estado meio-carregado. Ou vem tudo, ou o erro aparece.
   */
  carregarTudo(): Observable<unknown> {
    if (!this.carregado()) this.loading.set(true);

    this.error.set('');

    return forkJoin({
      ativas: this.carregarAtivas(),
      historico: this.carregarHistorico(0),
    }).pipe(
      tap(() => {
        this.carregado.set(true);
        this.loading.set(false);
      }),
      catchError((err: unknown) => {
        this.loading.set(false);
        this.error.set(mensagemDeErro(err));
        return throwError(() => err);
      }),
    );
  }

  /** GET /api/lists/{id} */
  buscar(id: string): Observable<ShoppingList> {
    return this.http.get<ShoppingList>(`${this.base}/${id}`);
  }

  /**
   * Guarda uma lista lida diretamente (ex.: ao abrir a tela de compra), para que
   * as alterações seguintes enviem a versão correta e o conflito (409) seja detectado.
   */
  registrarLocal(lista: ShoppingList): void {
    if (lista.status !== 'ACTIVE') return;

    this.ativas.update((atuais) => [
      lista,
      ...atuais.filter((existente) => existente.id !== lista.id),
    ]);
  }

  /* ---------- Lista ---------- */

  /** POST /api/lists — nasce ACTIVE, então entra na seção de cima. */
  criar(body: CreateListRequest): Observable<ShoppingList> {
    return this.http
      .post<ShoppingList>(this.base, body)
      .pipe(tap((lista) => this.ativas.update((atual) => [lista, ...atual])));
  }

  /**
   * "Preparar agora": cria a lista que vai para o mercado a partir do modelo
   * recorrente. O modelo não é tocado — continua com os itens dele para a
   * próxima semana ou o próximo mês.
   */
  prepararDe(modelo: ShoppingList): Observable<ShoppingList> {
    return this.criar(modeloParaListaAtiva(modelo));
  }

  /**
   * Cópia ativa já preparada a partir deste modelo, se houver.
   * Evita preparar duas vezes a mesma lista e abrir duas cópias na aba Ativas.
   */
  listaAtivaDe(modelo: ShoppingList): ShoppingList | undefined {
    const alvo = chaveDeNome(modelo.name);

    return this.ativasAvulsas().find((lista) => chaveDeNome(lista.name) === alvo);
  }

  /** PATCH /api/lists/{id} — envia a versão lida; se o cliente não informar, usa a versão local. */
  atualizar(id: string, body: PatchListRequest): Observable<ShoppingList> {
    const corpo: PatchListRequest = { ...body, version: body.version ?? this.versaoLocal(id) };

    return this.http.patch<ShoppingList>(`${this.base}/${id}`, corpo).pipe(
      tap((lista) => this.substituirLocalmente(lista)),
      catchError(this.tratarConflito(id)),
    );
  }

  /** DELETE /api/lists/{id} — 204 sem corpo. */
  remover(id: string): Observable<void> {
    return this.http
      .delete<void>(`${this.base}/${id}`)
      .pipe(tap(() => this.removerLocalmente(id)));
  }

  /* ---------- Itens ---------- */

  /**
   * POST /api/lists/{id}/items — versão enviada no header If-Match.
   *
   * Devolve a lista INTEIRA, não o item: os itens são uma classe embutida, então
   * qualquer alteração é uma escrita no documento pai. Aproveitamos para
   * substituir o objeto local de uma vez, sem reconciliar item por item.
   */
  adicionarItem(listId: string, item: CreateItemRequest): Observable<ShoppingList> {
    return this.http
      .post<ShoppingList>(`${this.base}/${listId}/items`, item, {
        headers: this.cabecalhoVersao(listId),
      })
      .pipe(
        tap((lista) => this.substituirLocalmente(lista)),
        catchError(this.tratarConflito(listId)),
      );
  }

  /** PATCH /api/lists/{id}/items/{itemId} — marca, desmarca, corrige preço. Versão no corpo. */
  atualizarItem(
    listId: string,
    itemId: string,
    patch: PatchItemRequest,
  ): Observable<ShoppingList> {
    const corpo: PatchItemRequest = { ...patch, version: patch.version ?? this.versaoLocal(listId) };

    return this.http
      .patch<ShoppingList>(`${this.base}/${listId}/items/${itemId}`, corpo)
      .pipe(
        tap((lista) => this.substituirLocalmente(lista)),
        catchError(this.tratarConflito(listId)),
      );
  }

  /** DELETE /api/lists/{id}/items/{itemId} — versão enviada no header If-Match. */
  removerItem(listId: string, itemId: string): Observable<ShoppingList> {
    return this.http
      .delete<ShoppingList>(`${this.base}/${listId}/items/${itemId}`, {
        headers: this.cabecalhoVersao(listId),
      })
      .pipe(
        tap((lista) => this.substituirLocalmente(lista)),
        catchError(this.tratarConflito(listId)),
      );
  }

  /* ---------- Conclusão ---------- */

  /**
   * POST /api/lists/{id}/complete — o ponto onde o app aprende.
   *
   * ALTERADO: agora aceita a escolha do usuário sobre o estoque e a envia no corpo.
   * `enviarParaEstoque = true` mantém o comportamento anterior. Com `false`, a
   * compra é registrada, mas a despensa não é alterada.
   *
   * ALTERADO: o backend não cria mais a lista "(continuação)" sozinho. Por isso
   * `nextListId` sempre volta null e o trecho que recarregava as ativas por causa
   * dele foi removido.
   *
   * Exige o header Idempotency-Key. A chave vem do Map por lista e só é
   * descartada quando a resposta chega: uma nova tentativa depois de falha
   * reaproveita a mesma chave, e o servidor reconhece que já processou.
   */
  concluir(listId: string, enviarParaEstoque = true): Observable<CompleteListResponse> {
    let chave = this.chavesConclusao.get(listId);

    if (!chave) {
      chave = gerarChaveIdempotencia();
      this.chavesConclusao.set(listId, chave);
    }

    const headers = new HttpHeaders({ 'Idempotency-Key': chave });

    // ALTERADO: corpo com a escolha do usuário, em vez de {}.
    const corpo = { enviarParaEstoque };

    return this.http
      .post<CompleteListResponse>(`${this.base}/${listId}/complete`, corpo, { headers })
      .pipe(
        tap(() => {
          this.chavesConclusao.delete(listId);

          /* Sai das ativas na hora. O histórico é recarregado pelo componente. */
          this.ativas.update((atuais) =>
            atuais.filter((lista) => lista.id !== listId),
          );
        }),
      );
  }

  /** Limpa o estado ao sair da sessão. */
  resetar(): void {
    this.ativas.set([]);
    this.historico.set([]);
    this.totalHistorico.set(0);
    this.carregado.set(false);
    this.loading.set(false);
    this.error.set('');
    this.chavesConclusao.clear();
  }

  /* ---------- Auxiliares ---------- */

  /** Versão que o cliente já tem desta lista (ativa ou carregada do histórico). */
  private versaoLocal(listId: string): number | undefined {
    const ativa = this.ativas().find((lista) => lista.id === listId);
    if (ativa) return ativa.version;

    const doHistorico = this.historico().find((lista) => lista.id === listId);
    return doHistorico?.version;
  }

  /** Versão enviada no header If-Match. Sem versão conhecida, o header não é enviado. */
  private cabecalhoVersao(listId: string): HttpHeaders {
    const versao = this.versaoLocal(listId);
    return versao !== undefined
      ? new HttpHeaders({ 'If-Match': String(versao) })
      : new HttpHeaders();
  }

  /**
   * Em 409 (lista alterada por outra pessoa), recarrega a lista do servidor,
   * atualiza a memória local e repassa o erro para o componente mostrar a mensagem.
   */
  private tratarConflito(listId: string) {
    return (erro: unknown) => {
      if (erro instanceof HttpErrorResponse && erro.status === 409) {
        return this.http.get<ShoppingList>(`${this.base}/${listId}`).pipe(
          tap((lista) => this.substituirLocalmente(lista)),
          switchMap(() => throwError(() => erro)),
        );
      }
      return throwError(() => erro);
    };
  }

  /* ---------- Locais ---------- */

  /**
   * Procura nos dois sinais.
   *
   * Os itens são embutidos na lista, então marcar um item devolve a lista
   * inteira atualizada. Ela pode estar em andamento ou no histórico carregado —
   * e atualizar só um dos sinais deixaria a outra seção com dados velhos.
   */
  private substituirLocalmente(lista: ShoppingList): void {
    const trocar = (atuais: ShoppingList[]) =>
      atuais.map((existente) => (existente.id === lista.id ? lista : existente));

    this.ativas.update(trocar);
    this.historico.update(trocar);
  }

  private removerLocalmente(id: string): void {
    this.ativas.update((atuais) => atuais.filter((lista) => lista.id !== id));

    const antes = this.historico().length;
    this.historico.update((atuais) => atuais.filter((lista) => lista.id !== id));

    if (this.historico().length < antes) {
      this.totalHistorico.update((n) => Math.max(n - 1, 0));
    }
  }
}