import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, catchError, forkJoin, map, tap, throwError } from 'rxjs';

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
  gerarChaveIdempotencia,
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

  /* ALTERADO: um signal só (`listas`) não dava conta da tela.
   *
   * A tela tem duas seções visíveis ao mesmo tempo — em andamento e histórico —
   * e cada uma vem de uma consulta diferente (status=ACTIVE e status=COMPLETED).
   * Com um único signal, a segunda chamada sobrescrevia a primeira e uma das
   * seções ficava vazia.
   *
   * Separar também é mais barato: as ativas são poucas e vêm inteiras numa
   * chamada; o histórico pagina. */
  readonly ativas = signal<ShoppingList[]>([]);
  readonly historico = signal<ShoppingList[]>([]);
  readonly totalHistorico = signal(0);

  readonly carregado = signal(false);
  readonly loading = signal(false);
  readonly error = signal('');

  readonly emAndamento = computed(() => this.ativas().length);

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

  /* ---------- Lista ---------- */

  /** POST /api/lists — nasce ACTIVE, então entra na seção de cima. */
  criar(body: CreateListRequest): Observable<ShoppingList> {
    return this.http
      .post<ShoppingList>(this.base, body)
      .pipe(tap((lista) => this.ativas.update((atual) => [lista, ...atual])));
  }

  /** PATCH /api/lists/{id} */
  atualizar(id: string, body: PatchListRequest): Observable<ShoppingList> {
    return this.http
      .patch<ShoppingList>(`${this.base}/${id}`, body)
      .pipe(tap((lista) => this.substituirLocalmente(lista)));
  }

  /** DELETE /api/lists/{id} — 204 sem corpo. */
  remover(id: string): Observable<void> {
    return this.http
      .delete<void>(`${this.base}/${id}`)
      .pipe(tap(() => this.removerLocalmente(id)));
  }

  /* ---------- Itens ---------- */

  /**
   * POST /api/lists/{id}/items
   *
   * Devolve a lista INTEIRA, não o item: os itens são uma classe embutida, então
   * qualquer alteração é uma escrita no documento pai. Aproveitamos para
   * substituir o objeto local de uma vez, sem reconciliar item por item.
   */
  adicionarItem(listId: string, item: CreateItemRequest): Observable<ShoppingList> {
    return this.http
      .post<ShoppingList>(`${this.base}/${listId}/items`, item)
      .pipe(tap((lista) => this.substituirLocalmente(lista)));
  }

  /** PATCH /api/lists/{id}/items/{itemId} — marca, desmarca, corrige preço. */
  atualizarItem(
    listId: string,
    itemId: string,
    patch: PatchItemRequest,
  ): Observable<ShoppingList> {
    return this.http
      .patch<ShoppingList>(`${this.base}/${listId}/items/${itemId}`, patch)
      .pipe(tap((lista) => this.substituirLocalmente(lista)));
  }

  /** DELETE /api/lists/{id}/items/{itemId} */
  removerItem(listId: string, itemId: string): Observable<ShoppingList> {
    return this.http
      .delete<ShoppingList>(`${this.base}/${listId}/items/${itemId}`)
      .pipe(tap((lista) => this.substituirLocalmente(lista)));
  }

  /* ---------- Conclusão ---------- */

  /**
   * POST /api/lists/{id}/complete — o ponto onde o app aprende.
   *
   * Exige o header Idempotency-Key. A chave vem do Map por lista e só é
   * descartada quando a resposta chega: uma nova tentativa depois de falha
   * reaproveita a mesma chave, e o servidor reconhece que já processou.
   *
   * É daqui que saem `itemsToPantry` (o que entrou na despensa) e `nextListId`
   * (a próxima lista, criada pelo servidor quando o tipo é recorrente).
   */
  concluir(listId: string): Observable<CompleteListResponse> {
    let chave = this.chavesConclusao.get(listId);

    if (!chave) {
      chave = gerarChaveIdempotencia();
      this.chavesConclusao.set(listId, chave);
    }

    const headers = new HttpHeaders({ 'Idempotency-Key': chave });

    return this.http
      .post<CompleteListResponse>(`${this.base}/${listId}/complete`, {}, { headers })
      .pipe(
        tap((resposta) => {
          this.chavesConclusao.delete(listId);

          /* Sai das ativas na hora. O histórico é recarregado pelo componente,
             que também precisa buscar a próxima lista se `nextListId` vier. */
          this.ativas.update((atuais) =>
            atuais.filter((lista) => lista.id !== listId),
          );

          if (resposta.nextListId) {
            this.carregarAtivas().subscribe({ error: () => {} });
          }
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

  /* ---------- Locais ---------- */

  /**
   * ALTERADO: procura nos dois sinais.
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