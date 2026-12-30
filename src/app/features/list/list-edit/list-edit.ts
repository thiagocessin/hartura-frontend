import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'; // NOVO (Estoque)
import { ActivatedRoute, Router } from '@angular/router';
import {
  Subject, // NOVO (Estoque)
  catchError, // NOVO (Estoque)
  debounceTime, // NOVO (Estoque)
  distinctUntilChanged, // NOVO (Estoque)
  of, // NOVO (Estoque)
  switchMap, // NOVO (Estoque)
} from 'rxjs';

import { ListService } from '../list.service';
import { LIST_TYPE_LABEL, ListItem, ShoppingList } from '../list.model';
import { PantryService, mensagemDeErro, normalizarNome } from '../../pantry/pantry.service'; // ALTERADO (Duplicado): inclui normalizarNome
import { PantryItem, UNIDADES_SUGERIDAS } from '../../pantry/pantry.model'; // ALTERADO (Estoque): inclui PantryItem
import { iconeDoItem } from '../../pantry/pantry-icon';

// Tela de edição de uma lista (renomear, adicionar, editar e remover itens).
// Acessada por /listas/:id.
@Component({
  selector: 'app-list-edit',
  templateUrl: './list-edit.html',
  styleUrl: './list-edit.scss',
})
export class ListEdit implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly lists = inject(ListService);
  private readonly pantry = inject(PantryService); // NOVO (Estoque)

  /* Identificador vindo da URL. Preenchido em ngOnInit. */
  private listaId = '';

  /* ---------- Estado da lista ---------- */

  protected readonly lista = signal<ShoppingList | null>(null);
  protected readonly loading = signal(true);
  protected readonly erro = signal('');
  protected readonly itemPendente = signal<string | null>(null);

  /* Só é editável enquanto a lista está em andamento. */
  protected readonly somenteLeitura = computed(() => this.lista()?.status !== 'ACTIVE');

  /* ---------- Feedback ---------- */

  protected readonly aviso = signal('');
  protected readonly erroAcao = signal('');

  /* ---------- Nome ---------- */

  protected readonly nome = signal('');
  protected readonly salvandoNome = signal(false);

  protected readonly nomeAlterado = computed(() => {
    const atual = this.lista();
    return !!atual && this.nome().trim() !== atual.name;
  });

  /* ---------- Novo item ---------- */

  protected readonly novoItemNome = signal('');
  protected readonly novoItemQtd = signal('1');
  protected readonly novoItemUnidade = signal('un');
  protected readonly salvandoItem = signal(false);
  protected readonly unidades = UNIDADES_SUGERIDAS;

  // NOVO (Duplicado): verdadeiro quando o nome digitado já está nos itens da lista.
  protected readonly itemJaNaLista = computed(() => {
    const nome = this.novoItemNome().trim();
    const itens = this.lista()?.items ?? [];
    if (!nome) return false;
    const alvo = normalizarNome(nome);
    return itens.some((item) => normalizarNome(item.name) === alvo);
  });

  /* NOVO (Estoque): item do estoque com o mesmo nome do que está sendo digitado. */
  protected readonly itemNoEstoque = signal<PantryItem | null>(null);
  private readonly buscaEstoque$ = new Subject<string>(); // NOVO (Estoque)

  /* ---------- Edição de item (NOVO) ---------- */

  // NOVO: id do item com o formulário de edição aberto. Só um por vez.
  protected readonly editandoItemId = signal<string | null>(null);
  // NOVO: campos do formulário de edição, preenchidos com os valores atuais do item.
  protected readonly editItemNome = signal('');
  protected readonly editItemQtd = signal('');
  protected readonly editItemUnidade = signal('');
  // NOVO: evita dois PATCH para o mesmo item.
  protected readonly salvandoEdicaoItem = signal(false);

  /* ---------- Remoção (com confirmação inline, como na despensa) ---------- */

  protected readonly confirmandoId = signal<string | null>(null);

  /* Rótulos e funções do model, expostos para o template. */
  protected readonly rotuloTipo = LIST_TYPE_LABEL;
  protected readonly iconeDoItem = iconeDoItem;

  // NOVO (Estoque): busca no estoque com espera de 300 ms entre as teclas.
  constructor() {
    this.buscaEstoque$
      .pipe(
        debounceTime(300),
        distinctUntilChanged(),
        switchMap((nome) =>
          nome.trim()
            ? this.pantry.buscarPorNome(nome).pipe(catchError(() => of(null)))
            : of(null),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((item) => this.itemNoEstoque.set(item));
  }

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
        this.nome.set(lista.name);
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

  protected irAsCompras(): void {
    this.router.navigate(['/listas', this.listaId, 'compras']);
  }

  /* ---------- Nome ---------- */

  protected aoDigitarNome(event: Event): void {
    this.nome.set((event.target as HTMLInputElement).value);
  }

  protected salvarNome(): void {
    if (this.salvandoNome() || this.somenteLeitura()) return;

    const novo = this.nome().trim();

    if (!novo) {
      this.erroAcao.set('O nome da lista não pode ficar vazio.');
      return;
    }

    this.salvandoNome.set(true);
    this.erroAcao.set('');

    this.lists.atualizar(this.listaId, { name: novo }).subscribe({
      next: (lista) => {
        this.lista.set(lista);
        this.nome.set(lista.name);
        this.salvandoNome.set(false);
        this.aviso.set('Nome atualizado.');
      },
      error: (err) => {
        this.salvandoNome.set(false);
        this.erroAcao.set(mensagemDeErro(err));
      },
    });
  }

  /* ---------- Novo item ---------- */

  // ALTERADO (Estoque): dispara a busca no estoque ao digitar o nome do item.
  protected aoDigitarNovoItem(campo: 'nome' | 'qtd' | 'unidade', event: Event): void {
    const valor = (event.target as HTMLInputElement).value;

    if (campo === 'nome') {
      this.novoItemNome.set(valor);
      this.buscaEstoque$.next(valor); // NOVO (Estoque)
    }
    if (campo === 'qtd') this.novoItemQtd.set(valor);
    if (campo === 'unidade') this.novoItemUnidade.set(valor);
  }

  /* Recebe o evento do submit do form, para o Enter também adicionar. */
  protected adicionarItem(event: Event): void {
    event.preventDefault();

    if (this.salvandoItem() || this.somenteLeitura()) return;

    const nome = this.novoItemNome().trim();

    if (!nome) {
      this.erroAcao.set('Informe o nome do item.');
      return;
    }

    /* Vírgula decimal, como o usuário brasileiro digita. */
    const quantidade = Number(this.novoItemQtd().replace(',', '.'));

    if (!Number.isFinite(quantidade) || quantidade <= 0) {
      this.erroAcao.set('A quantidade precisa ser maior que zero.');
      return;
    }

    // NOVO (Duplicado): não inclui o mesmo item duas vezes.
    if (this.itemJaNaLista()) return;

    this.salvandoItem.set(true);
    this.erroAcao.set('');

    this.lists
      .adicionarItem(this.listaId, {
        name: nome,
        quantity: quantidade,
        unit: this.novoItemUnidade().trim() || 'un',
      })
      .subscribe({
        next: (lista) => {
          this.lista.set(lista);
          this.salvandoItem.set(false);
          /* Mantém o formulário pronto para o próximo item. */
          this.novoItemNome.set('');
          this.novoItemQtd.set('1');
          this.itemNoEstoque.set(null); // NOVO (Estoque)
          this.aviso.set(`${nome} foi adicionado.`);
        },
        error: (err) => {
          this.salvandoItem.set(false);
          this.erroAcao.set(mensagemDeErro(err));
        },
      });
  }

  /* ---------- Edição de item (NOVO) ---------- */

  // NOVO: abre o formulário de edição do item, preenchido com os valores atuais.
  protected iniciarEdicaoItem(item: ListItem): void {
    if (this.somenteLeitura() || this.salvandoEdicaoItem()) return;

    /* Fecha a confirmação de remoção, se houver, para não ter dois painéis abertos no item. */
    this.confirmandoId.set(null);
    this.erroAcao.set('');

    this.editItemNome.set(item.name);
    /* Vírgula decimal, como o usuário brasileiro digita. */
    this.editItemQtd.set(String(item.quantity).replace('.', ','));
    this.editItemUnidade.set(item.unit ?? '');
    this.editandoItemId.set(item.id);
  }

  // NOVO
  protected cancelarEdicaoItem(): void {
    if (this.salvandoEdicaoItem()) return;

    this.editandoItemId.set(null);
  }

  protected alterarQuantidade(item: ListItem, delta: number): void {
    if (this.somenteLeitura() || this.itemPendente()) return;

    const quantidade = Math.max(0.1, Number((item.quantity + delta).toFixed(2)));

    if (quantidade === item.quantity) return;

    this.itemPendente.set(item.id);
    this.erroAcao.set('');

    this.lists.atualizarItem(this.listaId, item.id, { quantity: quantidade }).subscribe({
      next: (lista) => {
        this.lista.set(lista);
        this.itemPendente.set(null);
      },
      error: (err) => {
        this.itemPendente.set(null);
        this.erroAcao.set(mensagemDeErro(err));
      },
    });
  }

  protected ajustarNovaQuantidade(delta: number): void {
    const atual = Number(this.novoItemQtd().replace(',', '.'));
    const quantidade = Math.max(0.1, (Number.isFinite(atual) ? atual : 1) + delta);
    this.novoItemQtd.set(String(Number(quantidade.toFixed(2))).replace('.', ','));
  }

  // NOVO
  protected aoDigitarEdicaoItem(campo: 'nome' | 'qtd' | 'unidade', event: Event): void {
    const valor = (event.target as HTMLInputElement).value;

    if (campo === 'nome') this.editItemNome.set(valor);
    if (campo === 'qtd') this.editItemQtd.set(valor);
    if (campo === 'unidade') this.editItemUnidade.set(valor);
  }

  // NOVO: salva nome, quantidade e unidade via PATCH /api/lists/{id}/items/{itemId}.
  // Recebe o evento do submit do form, para o Enter também salvar.
  protected salvarEdicaoItem(item: ListItem, event: Event): void {
    event.preventDefault();

    if (this.salvandoEdicaoItem() || this.somenteLeitura()) return;

    const nome = this.editItemNome().trim();

    if (!nome) {
      this.erroAcao.set('Informe o nome do item.');
      return;
    }

    const quantidade = Number(this.editItemQtd().replace(',', '.'));

    if (!Number.isFinite(quantidade) || quantidade <= 0) {
      this.erroAcao.set('A quantidade precisa ser maior que zero.');
      return;
    }

    this.salvandoEdicaoItem.set(true);
    this.erroAcao.set('');

    this.lists
      .atualizarItem(this.listaId, item.id, {
        name: nome,
        quantity: quantidade,
        unit: this.editItemUnidade().trim() || 'un',
      })
      .subscribe({
        next: (lista) => {
          this.lista.set(lista);
          this.salvandoEdicaoItem.set(false);
          this.editandoItemId.set(null);
          this.aviso.set(`${nome} foi atualizado.`);
        },
        error: (err) => {
          this.salvandoEdicaoItem.set(false);
          this.erroAcao.set(mensagemDeErro(err));
        },
      });
  }

  /* ---------- Remoção ---------- */

  protected pedirRemocao(item: ListItem): void {
    // ALTERADO: fecha a edição do item, se houver, para não ter dois painéis abertos.
    this.editandoItemId.set(null);
    this.confirmandoId.set(item.id);
  }

  protected cancelarRemocao(): void {
    this.confirmandoId.set(null);
  }

  protected removerItem(item: ListItem): void {
    if (this.somenteLeitura()) return;

    this.erroAcao.set('');

    this.lists.removerItem(this.listaId, item.id).subscribe({
      next: (lista) => {
        this.lista.set(lista);
        this.confirmandoId.set(null);
        this.aviso.set(`${item.name} saiu da lista.`);
      },
      error: (err) => {
        this.confirmandoId.set(null);
        this.erroAcao.set(mensagemDeErro(err));
      },
    });
  }

  /* ---------- Feedback ---------- */

  protected fecharAviso(): void {
    this.aviso.set('');
  }

  protected fecharErro(): void {
    this.erroAcao.set('');
  }
}