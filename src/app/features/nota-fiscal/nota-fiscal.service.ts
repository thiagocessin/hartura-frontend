import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, catchError, tap, throwError } from 'rxjs';

import { API_BASE_URL } from '../../core/app-config';
import { SessionService } from '../../core/session.service';
import { PantryService } from '../pantry/pantry.service';
import { ItemTela, LeituraNota, NotaAplicada } from './nota-fiscal.model';

/**
 * Estado da leitura de cupom.
 *
 * A leitura e a aplicação ficam no mesmo serviço porque compartilham o
 * estado da tela: o cupom lido, os itens marcados e o resultado. Separar
 * criaria dois lugares para limpar no logout — e um deles ficaria esquecido.
 */
@Injectable({ providedIn: 'root' })
export class NotaFiscalService {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly pantry = inject(PantryService);
  private readonly base = `${API_BASE_URL}/api/nota-fiscal`;

  /** Resultado da última leitura; null = nenhuma nota aberta. */
  readonly leitura = signal<LeituraNota | null>(null);
  readonly itens = signal<ItemTela[]>([]);

  readonly lendo = signal(false);
  readonly aplicando = signal(false);
  readonly erro = signal('');

  readonly marcados = computed(() => this.itens().filter((item) => item.marcado).length);
  readonly total = computed(() => this.itens().length);
  readonly podeAplicar = computed(() => this.marcados() > 0 && !this.aplicando());

  constructor() {
    // Mesmo motivo do PantryService: sem isso a próxima sessão herda a nota
    // de quem saiu, com os itens já marcados.
    this.session.registrarReset(() => this.resetar());
  }

  /**
   * POST /api/nota-fiscal/ler
   *
   * Recebe o texto bruto do QR ou os 44 dígitos digitados. O backend aceita
   * os dois: a chave digitada à mão é o caminho de quem está com o cupom
   * apagado ou sem câmera.
   */
  ler(texto: string): Observable<LeituraNota> {
    this.erro.set('');
    this.lendo.set(true);

    return this.http.post<LeituraNota>(`${this.base}/ler`, { texto }).pipe(
      tap((leitura) => {
        this.lendo.set(false);
        this.leitura.set(leitura);

        /*
         * Todos os itens começam MARCADOS.
         *
         * A decisão contrária (tudo desmarcado) exigiria um toque por item,
         * justamente no produto em que a maioria das compras vai para o
         * estoque. Quem quer excluir toca para tirar — e há o atalho
         * "Nenhum" para o caso oposto.
         */
        this.itens.set(
          leitura.itens.map((item) => ({
            ...item,
            marcado: true,
            jaNoEstoque: false,
          })),
        );
      }),
      catchError((err) => {
        this.lendo.set(false);
        this.erro.set(mensagemNota(err));
        return throwError(() => err);
      }),
    );
  }

  /** POST /api/nota-fiscal/aplicar — só os itens marcados. */
  aplicar(): Observable<NotaAplicada> {
    const leitura = this.leitura();

    if (!leitura) {
      return throwError(() => new Error('Nenhuma nota lida.'));
    }

    const escolhidos = this.itens()
      .filter((item) => item.marcado)
      .map(({ marcado, jaNoEstoque, ...item }) => item);

    this.erro.set('');
    this.aplicando.set(true);

    return this.http
      .post<NotaAplicada>(`${this.base}/aplicar`, {
        chave: leitura.chave,
        itens: escolhidos,
      })
      .pipe(
        tap(() => {
          this.aplicando.set(false);
          // O estoque mudou: o card da home e a tela de despensa precisam saber.
          this.pantry.atualizarAposCompra();
        }),
        catchError((err) => {
          this.aplicando.set(false);
          this.erro.set(mensagemNota(err));
          return throwError(() => err);
        }),
      );
  }

  alternar(index: number): void {
    this.itens.update((lista) =>
      lista.map((item, i) => (i === index ? { ...item, marcado: !item.marcado } : item)),
    );
  }

  marcarTodos(): void {
    this.itens.update((lista) => lista.map((item) => ({ ...item, marcado: true })));
  }

  desmarcarTodos(): void {
    this.itens.update((lista) => lista.map((item) => ({ ...item, marcado: false })));
  }

  /** Só os perecíveis: o caso de quem quer repor geladeira/hortifruti e ignorar o resto. */
  marcarPerceveis(): void {
    const pereciveis = new Set(['Hortifruti', 'Frios', 'Carnes', 'Congelados']);

    this.itens.update((lista) =>
      lista.map((item) => ({
        ...item,
        marcado: item.categoria != null && pereciveis.has(item.categoria),
      })),
    );
  }

  /** Limpa a nota aberta e volta para a tela de leitura. */
  descartar(): void {
    this.leitura.set(null);
    this.itens.set([]);
    this.erro.set('');
  }

  resetar(): void {
    this.leitura.set(null);
    this.itens.set([]);
    this.lendo.set(false);
    this.aplicando.set(false);
    this.erro.set('');
  }
}

/**
 * Mensagem de erro para o usuário.
 *
 * O backend responde status com significado de negócio (400 chave inválida,
 * 404 não encontrada, 409 já aplicada, 422 cancelada, 503 indisponível), então
 * mensagem própria por status — não a técnica do provedor.
 */
export function mensagemNota(err: unknown): string {
  const status = (err as { status?: number })?.status;
  const corpo = (err as { error?: { erro?: string } })?.error;

  if (status === 0) return 'Sem conexão com o servidor.';

  if (corpo?.erro) return corpo.erro;

  switch (status) {
    case 400:
      return 'Esse QR code não é de um cupom fiscal. Confira se apontou para o código certo.';
    case 404:
      return 'Nota não encontrada. Se o cupom acabou de ser emitido, tente em alguns minutos.';
    case 409:
      return 'Esta nota já foi aplicada ao estoque.';
    case 422:
      return 'Esta nota não pode ir para o estoque.';
    case 503:
      return 'A consulta de notas está indisponível agora. Tente em alguns minutos.';
    default:
      return 'Não foi possível ler a nota. Tente novamente.';
  }
}
