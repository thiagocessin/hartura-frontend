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
import { ListService } from './list.service';
import {
  LIST_TYPE_LABEL,
  LIST_TYPES,
  ListType,
  ShoppingList,
  contarMarcados,
  formatarData,
  formatarMoeda,
  progresso,
} from './list.model';
import { PantryService, mensagemDeErro, normalizarNome } from '../pantry/pantry.service'; // ALTERADO (Duplicado): inclui normalizarNome
import { PantryItem, UNIDADES_SUGERIDAS } from '../pantry/pantry.model'; // ALTERADO (Estoque): inclui PantryItem
import { iconeDoItem } from '../pantry/pantry-icon';

interface NovoItemLista {
  id: number;
  name: string;
  quantity: number;
  unit: string;
}

@Component({
  selector: 'app-lists',
  templateUrl: './lists.html',
  styleUrl: './lists.scss',
  host: { '(document:keydown.escape)': 'fecharNova()' },
})
export class Lists implements OnInit {
  private readonly lists = inject(ListService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly pantry = inject(PantryService); // NOVO (Estoque)

  private proximoItemId = 0;

  /* NOVO (Estoque): item do estoque com o mesmo nome do que está sendo digitado. */
  protected readonly itemNoEstoque = signal<PantryItem | null>(null);
  private readonly buscaEstoque$ = new Subject<string>(); // NOVO (Estoque)

  /* Estado direto do service. */
  protected readonly ativas = this.lists.ativas;
  protected readonly historico = this.lists.historico;
  protected readonly totalHistorico = this.lists.totalHistorico;
  protected readonly loading = this.lists.loading;
  protected readonly error = this.lists.error;
  protected readonly emAndamento = this.lists.emAndamento;
  protected readonly gastoHistorico = this.lists.gastoHistorico;

  /* Rótulos e funções do model, expostos para o template. */
  protected readonly rotuloTipo = LIST_TYPE_LABEL;
  protected readonly tipos = LIST_TYPES;
  protected readonly contarMarcados = contarMarcados;
  protected readonly formatarMoeda = formatarMoeda;
  protected readonly formatarData = formatarData;
  protected readonly progresso = progresso;
  protected readonly progressoInteiro = (lista: ShoppingList) =>
    Math.round(progresso(lista));
  protected readonly iconeDoItem = iconeDoItem;

  protected readonly totalItens = computed(() =>
    this.ativas().reduce((total, lista) => total + lista.items.length, 0),
  );

  /* ---------- Abas ---------- */
  protected readonly aba = signal<'ativas' | 'historico'>('ativas');

  protected mudarAba(nova: 'ativas' | 'historico'): void {
    this.aba.set(nova);
  }

  /* ---------- Feedback ---------- */
  protected readonly aviso = signal('');
  protected readonly erroAcao = signal('');

  /* ---------- Nova lista ---------- */
  protected readonly novaAberta = signal(false);
  protected readonly criando = signal(false);
  protected readonly novoNome = signal('');
  protected readonly novoTipo = signal<ListType>('WEEKLY');
  protected readonly novosItens = signal<NovoItemLista[]>([]);
  protected readonly novoItemNome = signal('');
  protected readonly novoItemQtd = signal('1');
  protected readonly novoItemUnidade = signal('un');
  protected readonly unidades = UNIDADES_SUGERIDAS;

  // NOVO (Duplicado): verdadeiro quando o nome digitado já está nos itens planejados.
  protected readonly itemJaNaLista = computed(() => {
    const nome = this.novoItemNome().trim();
    if (!nome) return false;
    const alvo = normalizarNome(nome);
    return this.novosItens().some((item) => normalizarNome(item.name) === alvo);
  });

  /* ---------- Exclusão ---------- */
  protected readonly confirmandoExclusaoId = signal<string | null>(null);
  protected readonly excluindoId = signal<string | null>(null);

  /* ---------- Histórico ---------- */
  protected readonly carregandoMais = signal(false);
  protected readonly paginaHistorico = signal(0);
  protected readonly reativandoId = signal<string | null>(null);

  protected readonly temMaisHistorico = computed(
    () => this.historico().length < this.totalHistorico(),
  );

  protected readonly vazio = computed(
    () => this.lists.carregado() && this.ativas().length === 0,
  );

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
    this.recarregarTudo();

    /* Atalho da home: /listas?nova=1 abre o formulário de nova lista e limpa
       o parâmetro para não reabrir ao recarregar a página. */
    if (this.route.snapshot.queryParamMap.get('nova') === '1') {
      this.abrirNova();
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: {},
        replaceUrl: true,
      });
    }
  }

  /* ---------- Navegação ---------- */

  protected editarLista(lista: ShoppingList): void {
    this.router.navigate(['/listas', lista.id]);
  }

  protected irAsCompras(lista: ShoppingList): void {
    this.router.navigate(['/listas', lista.id, 'compras']);
  }

  protected irParaHistorico(): void {
    this.aba.set('historico');
  }

  /* ---------- Exclusão ---------- */

  protected pedirExclusao(lista: ShoppingList): void {
    this.aviso.set('');
    this.erroAcao.set('');
    this.confirmandoExclusaoId.set(lista.id);
  }

  protected cancelarExclusao(): void {
    if (this.excluindoId()) return;
    this.confirmandoExclusaoId.set(null);
  }

  protected excluirLista(lista: ShoppingList): void {
    if (this.excluindoId()) return;
    this.excluindoId.set(lista.id);
    this.erroAcao.set('');

    this.lists.remover(lista.id).subscribe({
      next: () => {
        this.excluindoId.set(null);
        this.confirmandoExclusaoId.set(null);
        this.aviso.set(`"${lista.name}" foi excluída.`);
      },
      error: (err) => {
        this.excluindoId.set(null);
        this.confirmandoExclusaoId.set(null);
        this.erroAcao.set(mensagemDeErro(err));
      },
    });
  }

  /* ---------- Nova lista ---------- */

  protected abrirNova(): void {
    this.aviso.set('');
    this.erroAcao.set('');
    this.novoNome.set('');
    this.novoTipo.set('WEEKLY');
    this.novosItens.set([]);
    this.novoItemNome.set('');
    this.novoItemQtd.set('1');
    this.novoItemUnidade.set('un');
    this.itemNoEstoque.set(null); // NOVO (Estoque)
    this.novaAberta.set(true);
  }

  protected fecharNova(): void {
    if (this.criando()) return;
    this.novaAberta.set(false);
  }

  protected aoDigitarNome(event: Event): void {
    this.novoNome.set((event.target as HTMLInputElement).value);
  }

  protected escolherTipo(tipo: ListType): void {
    this.novoTipo.set(tipo);
  }

  protected sugerirNome(nome: string): void {
    this.novoNome.set(nome);
  }

  // ALTERADO (Estoque): dispara a busca no estoque ao digitar o nome do item.
  protected aoDigitarNovoItem(
    campo: 'nome' | 'qtd' | 'unidade',
    event: Event,
  ): void {
    const valor = (event.target as HTMLInputElement | HTMLSelectElement).value;

    if (campo === 'nome') {
      this.novoItemNome.set(valor);
      this.buscaEstoque$.next(valor); // NOVO (Estoque)
    }
    if (campo === 'qtd') this.novoItemQtd.set(valor);
    if (campo === 'unidade') this.novoItemUnidade.set(valor);
  }

  protected adicionarNovoItem(event?: Event): void {
    event?.preventDefault();

    const name = this.novoItemNome().trim();
    const quantity = Number(this.novoItemQtd().replace(',', '.'));

    if (!name) {
      this.erroAcao.set('Informe o nome do item antes de adicioná-lo.');
      return;
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      this.erroAcao.set('A quantidade do item precisa ser maior que zero.');
      return;
    }

    // NOVO (Duplicado): não inclui o mesmo item duas vezes.
    if (this.itemJaNaLista()) return;

    this.novosItens.update((itens) => [
      ...itens,
      {
        id: ++this.proximoItemId,
        name,
        quantity,
        unit: this.novoItemUnidade(),
      },
    ]);
    this.novoItemNome.set('');
    this.novoItemQtd.set('1');
    this.itemNoEstoque.set(null); // NOVO (Estoque)
    this.erroAcao.set('');
  }

  protected removerNovoItem(id: number): void {
    this.novosItens.update((itens) => itens.filter((item) => item.id !== id));
  }

  protected alterarQuantidadeNovoItem(id: number, delta: number): void {
    this.novosItens.update((itens) =>
      itens.map((item) =>
        item.id === id
          ? {
              ...item,
              quantity: Math.max(
                0.1,
                Number((item.quantity + delta).toFixed(2)),
              ),
            }
          : item,
      ),
    );
  }

  protected criar(): void {
    if (this.criando()) return;

    const nome = this.novoNome().trim();
    if (!nome) {
      this.erroAcao.set('Dê um nome à lista.');
      return;
    }

    this.criando.set(true);
    this.erroAcao.set('');

    this.lists
      .criar({
        name: nome,
        type: this.novoTipo(),
        items: this.novosItens().map(({ name: itemName, quantity, unit }) => ({
          name: itemName,
          quantity,
          unit,
        })),
      })
      .subscribe({
        next: (lista) => {
          this.criando.set(false);
          this.novaAberta.set(false);
          this.novosItens.set([]);
          this.aviso.set(`"${lista.name}" foi criada.`);
        },
        error: (err) => {
          this.criando.set(false);
          this.erroAcao.set(mensagemDeErro(err));
        },
      });
  }

  /* ---------- Histórico ---------- */

  /*
   * ALTERADO: reativar move a MESMA lista de volta para as ativas, trocando o
   * status no servidor. Antes criava uma cópia e deixava a concluída no
   * histórico, o que duplicava a lista. Depois do sucesso, recarrega as
   * ativas e o histórico, para a lista sair da seção de concluídas.
   */
  protected reativar(lista: ShoppingList): void {
    if (this.reativandoId()) return;
    this.reativandoId.set(lista.id);
    this.aviso.set('');
    this.erroAcao.set('');

    this.lists.atualizar(lista.id, { status: 'ACTIVE' }).subscribe({
      next: () => {
        this.reativandoId.set(null);
        this.aviso.set(`"${lista.name}" foi reativada.`);
        this.recarregarTudo();
        document.getElementById('listas-ativas')?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
      },
      error: (err) => {
        this.reativandoId.set(null);
        this.erroAcao.set(mensagemDeErro(err));
      },
    });
  }

  protected carregarMais(): void {
    if (this.carregandoMais() || !this.temMaisHistorico()) return;

    const proxima = this.paginaHistorico() + 1;
    this.carregandoMais.set(true);

    this.lists.carregarHistorico(proxima, true).subscribe({
      next: () => {
        this.paginaHistorico.set(proxima);
        this.carregandoMais.set(false);
      },
      error: (err) => {
        this.carregandoMais.set(false);
        this.erroAcao.set(mensagemDeErro(err));
      },
    });
  }

  protected fecharAviso(): void {
    this.aviso.set('');
  }

  protected fecharErro(): void {
    this.erroAcao.set('');
  }

  /* ---------- Compartilhar ---------- */

  /**
   * Envia a lista em texto pelo WhatsApp. Abre o WhatsApp com a mensagem
   * pronta, e o usuário escolhe o contato ou grupo.
   */
  protected compartilharLista(lista: ShoppingList): void {
    const linhas: string[] = [`*${lista.name}*`];

    if (lista.items.length === 0) {
      linhas.push('', 'Lista sem itens por enquanto.');
    } else {
      linhas.push(
        '',
        ...lista.items.map(
          (item) => `- ${item.name} (${item.quantity} ${item.unit ?? ''})`.trim(),
        ),
      );
    }

    const texto = encodeURIComponent(linhas.join('\n'));
    window.open(`https://wa.me/?text=${texto}`, '_blank', 'noopener');
  }

  /* ---------- Privados ---------- */

  private recarregarTudo(): void {
    this.paginaHistorico.set(0);
    this.lists.carregarTudo().subscribe({ error: () => {} });
  }
}