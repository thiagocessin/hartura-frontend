import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { concatMap, finalize, from, tap } from 'rxjs';

import { ListService } from '../list.service';
import {
  CompleteListResponse,
  ListItem,
  ShoppingList,
  contarMarcados,
  progresso,
} from '../list.model';
import { PantryService, mensagemDeErro } from '../../pantry/pantry.service';
import { iconeDoItem } from '../../pantry/pantry-icon';

// NOVO ARQUIVO: modo compra. Acessado por /listas/:id/compras (rota no passo 9/12).
// Itens marcados ficam riscados. Ao finalizar, o usuário escolhe se envia os
// comprados ao estoque e se cria uma nova lista com os que não foram marcados.

/** Resumo exibido depois que a compra é finalizada. */
interface ResultadoFinal {
  nomeLista: string;
  comprados: number;
  enviadoEstoque: boolean;
  naDespensa: number;
  sobras: number;
  novaLista: string | null;
  avisoNova: string;
}

@Component({
  selector: 'app-list-shop',
  templateUrl: './list-shop.html',
  styleUrl: './list-shop.scss',
  host: { '(document:keydown.escape)': 'fecharFinalizacao()' },
})
export class ListShop implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly lists = inject(ListService);
  private readonly pantry = inject(PantryService);
  private readonly destroyRef = inject(DestroyRef);

  /* Identificador vindo da URL. Preenchido em ngOnInit. */
  private listaId = '';

  /* ---------- Estado da lista ---------- */

  protected readonly lista = signal<ShoppingList | null>(null);
  protected readonly loading = signal(true);
  protected readonly erro = signal('');

  /* Compra só acontece com a lista em andamento. */
  protected readonly somenteLeitura = computed(() => this.lista()?.status !== 'ACTIVE');

  /* Contagens derivadas dos itens marcados. */
  protected readonly totalComprados = computed(() => {
    const atual = this.lista();
    return atual ? contarMarcados(atual) : 0;
  });

  protected readonly itensComprados = computed<ListItem[]>(
    () => this.lista()?.items.filter((item) => item.checked) ?? [],
  );

  protected readonly itensRestantes = computed<ListItem[]>(
    () => this.lista()?.items.filter((item) => !item.checked) ?? [],
  );

  /* O backend rejeita a conclusão sem nenhum item marcado. */
  protected readonly podeFinalizar = computed(
    () => !this.somenteLeitura() && this.totalComprados() > 0,
  );

  /* ---------- Selecionar todos ---------- */

  /* Verdadeiro quando todos os itens da lista já estão marcados. */
  protected readonly todosMarcados = computed(() => {
    const atual = this.lista();
    if (!atual || atual.items.length === 0) return false;
    return atual.items.every((item) => item.checked);
  });

  /* Evita disparar duas vezes enquanto as marcações em sequência acontecem. */
  protected readonly selecionandoTodos = signal(false);

  /* ---------- Item em atualização ---------- */

  /* Evita toques repetidos no mesmo item enquanto o servidor responde. */
  protected readonly itemPendente = signal<string | null>(null);

  /* ---------- Finalização ---------- */

  protected readonly painelFinal = signal(false);
  protected readonly finalizando = signal(false);
  protected readonly enviarEstoque = signal(true);
  protected readonly criarNova = signal(true);
  protected readonly resultado = signal<ResultadoFinal | null>(null);

  /* ---------- Feedback ---------- */

  protected readonly erroAcao = signal('');

  /* Funções do model, expostas para o template. */
  protected readonly progresso = progresso;
  protected readonly iconeDoItem = iconeDoItem;

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id');

    if (!id) {
      this.erro.set('Lista não informada.');
      this.loading.set(false);
      return;
    }

    this.listaId = id;

    this.lists.buscar(id).subscribe({
      next: (lista) => {
        this.lista.set(lista);
        this.lists.registrarLocal(lista);
        this.loading.set(false);
      },
      error: (err) => {
        this.erro.set(mensagemDeErro(err));
        this.loading.set(false);
      },
    });
  }

  /* ---------- Navegação ---------- */

  protected voltar(): void {
    this.router.navigate(['/listas']);
  }

  /* ---------- Itens ---------- */

  /** Marca ou desmarca. O servidor devolve a lista inteira, já atualizada. */
  protected alternarItem(item: ListItem): void {
    if (this.somenteLeitura() || this.itemPendente() || this.selecionandoTodos()) return;

    this.itemPendente.set(item.id);
    this.erroAcao.set('');

    this.lists
      .atualizarItem(this.listaId, item.id, { checked: !item.checked })
      .subscribe({
        next: (lista) => {
          this.lista.set(lista);
          this.itemPendente.set(null);
        },
        error: (err) => {
          this.itemPendente.set(null);

          // NOVO: lista alterada por outra pessoa. Recarrega a tela e mostra mensagem clara.
          if (err instanceof HttpErrorResponse && err.status === 409) {
            this.erroAcao.set(
              'Esta lista foi alterada por outra pessoa. A tela foi atualizada, marque o item novamente.',
            );
            this.lists.buscar(this.listaId).subscribe({
              next: (atualizada) => this.lista.set(atualizada),
            });
            return;
          }

          this.erroAcao.set(mensagemDeErro(err));
        },
      });
  }

  /**
   * Marca todos os itens (ou desmarca, se já estiverem todos marcados).
   *
   * As chamadas vão EM SEQUÊNCIA: o backend valida a versão do documento a cada
   * gravação, então PATCHes em paralelo dariam 409. Só os itens com estado
   * diferente do alvo são enviados.
   */
  protected alternarTodos(): void {
    if (this.somenteLeitura() || this.selecionandoTodos() || this.itemPendente()) return;

    const atual = this.lista();
    if (!atual || atual.items.length === 0) return;

    const alvo = !this.todosMarcados();
    const pendentes = atual.items.filter((item) => item.checked !== alvo);
    if (pendentes.length === 0) return;

    this.selecionandoTodos.set(true);
    this.erroAcao.set('');

    from(pendentes)
      .pipe(
        concatMap((item) =>
          this.lists
            .atualizarItem(this.listaId, item.id, { checked: alvo })
            .pipe(tap((lista) => this.lista.set(lista))),
        ),
        finalize(() => this.selecionandoTodos.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        error: (err) => {
          if (err instanceof HttpErrorResponse && err.status === 409) {
            this.erroAcao.set(
              'Esta lista foi alterada por outra pessoa. A tela foi atualizada, tente de novo.',
            );
            this.lists.buscar(this.listaId).subscribe({
              next: (atualizada) => this.lista.set(atualizada),
            });
            return;
          }

          this.erroAcao.set(mensagemDeErro(err));
        },
      });
  }

  /* ---------- Finalização ---------- */

  protected abrirFinalizacao(): void {
    if (!this.podeFinalizar()) {
      this.erroAcao.set('Marque ao menos um item comprado antes de finalizar.');
      return;
    }

    this.erroAcao.set('');
    this.enviarEstoque.set(true);
    /* Só faz sentido perguntar sobre nova lista se sobrou algum item. */
    this.criarNova.set(this.itensRestantes().length > 0);
    this.painelFinal.set(true);
  }

  protected fecharFinalizacao(): void {
    if (this.finalizando()) return;

    this.painelFinal.set(false);
  }

  protected escolherEstoque(enviar: boolean): void {
    this.enviarEstoque.set(enviar);
  }

  protected escolherNovaLista(criar: boolean): void {
    this.criarNova.set(criar);
  }

  /**
   * Conclui a lista e, se pedido, cria a nova lista com os itens não marcados.
   * A conclusão vem primeiro: a nova lista só é criada depois que a compra foi registrada.
   */
  protected confirmarFinalizacao(): void {
    const atual = this.lista();

    if (!atual || this.finalizando()) return;

    const enviar = this.enviarEstoque();
    const sobras = this.itensRestantes();
    const criar = this.criarNova() && sobras.length > 0;
    const comprados = this.totalComprados();

    this.finalizando.set(true);
    this.erroAcao.set('');

    this.lists.concluir(this.listaId, enviar).subscribe({
      next: (resposta) => {
        // NOVO (Compra): recarrega o estoque e os cards, para mostrar os itens recém-enviados.
        if (enviar) this.pantry.atualizarAposCompra();

        if (!criar) {
          this.mostrarResultado(atual, resposta, comprados, enviar, null, '');
          return;
        }

        /* Mesma regra do fluxo anterior: nome com "(continuação)" e os itens copiados. */
        this.lists
          .criar({
            name: `${atual.name} (continuação)`,
            type: atual.type,
            items: sobras.map((item) => ({
              name: item.name,
              quantity: item.quantity,
              unit: item.unit,
              category: item.category,
              notes: item.notes,
            })),
          })
          .subscribe({
            next: (nova) =>
              this.mostrarResultado(atual, resposta, comprados, enviar, nova.name, ''),
            error: (err) =>
              this.mostrarResultado(
                atual,
                resposta,
                comprados,
                enviar,
                null,
                `A compra foi finalizada, mas a nova lista não foi criada (${mensagemDeErro(err)}). Crie-a manualmente com os itens que sobraram.`,
              ),
          });
      },
      error: (err) => {
        this.finalizando.set(false);

        if (err instanceof HttpErrorResponse && err.status === 409) {
          this.lists.buscar(this.listaId).subscribe({
            next: (atualizada) => this.lista.set(atualizada),
          });
          this.erroAcao.set(
            'Esta lista já foi finalizada por outra pessoa. A tela foi atualizada.',
          );
          return;
        }

        this.erroAcao.set(mensagemDeErro(err));
      },
    });
  }

  /* ---------- Privados ---------- */

  private mostrarResultado(
    lista: ShoppingList,
    resposta: CompleteListResponse,
    comprados: number,
    enviado: boolean,
    novaLista: string | null,
    avisoNova: string,
  ): void {
    this.finalizando.set(false);
    this.painelFinal.set(false);

    this.resultado.set({
      nomeLista: lista.name,
      comprados,
      enviadoEstoque: enviado,
      naDespensa: resposta.itemsToPantry,
      sobras: resposta.itemsRemaining,
      novaLista,
      avisoNova,
    });
  }
}