import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import {
  Subject,
  catchError,
  debounceTime,
  distinctUntilChanged,
  of,
  switchMap,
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
import { PantryService, mensagemDeErro } from '../pantry/pantry.service';
import { PantryItem, UNIDADES_SUGERIDAS } from '../pantry/pantry.model';
import { iconeDoItem } from '../pantry/pantry-icon';
import { interpretarItens } from './list-parser';

interface NovoItemLista {
  id: number;
  name: string;
  quantity: number;
  unit: string;
}

interface CandidatoItem {
  name: string;
  unit: string;
  category: string;
  peso: number;
}

type AbaListas = 'ativas' | 'recorrentes' | 'historico';

/** Compara nomes sem acento, sem maiúscula e sem espaço extra. */
function chave(valor: string): string {
  return (valor ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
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
  private readonly pantry = inject(PantryService);

  private proximoItemId = 0;

  /* Estado direto do service. */
  protected readonly ativas = this.lists.ativasAvulsas;
  protected readonly recorrentes = this.lists.recorrentes;
  protected readonly totalRecorrentes = this.lists.totalRecorrentes;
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

  /** Itens planejados nas listas que estão de fato em uso (avulsas). */
  protected readonly totalItens = computed(() =>
    this.ativas().reduce((total, lista) => total + lista.items.length, 0),
  );

  /* ---------- Abas ---------- */
  protected readonly aba = signal<AbaListas>('ativas');

  protected mudarAba(nova: AbaListas): void {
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

  /* Forma de adicionar itens: texto livre ("Escrever") ou um por um */
  protected readonly modoEntrada = signal<'texto' | 'item'>('texto');

  /* Modo texto livre */
  protected readonly itensTexto = signal('');
  protected readonly scrollTexto = signal(0);

  /* Modo um por um */
  protected readonly novoItemNome = signal('');
  protected readonly novoItemQtd = signal('1');
  protected readonly novoItemUnidade = signal('un');
  protected readonly unidades = UNIDADES_SUGERIDAS;
  protected readonly itemNoEstoque = signal<PantryItem | null>(null);
  private readonly buscaEstoque$ = new Subject<string>();

  /* ---------- Recorrência: "Preparar agora" ---------- */
  protected readonly preparandoId = signal<string | null>(null);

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

  protected readonly vazioRecorrentes = computed(
    () => this.lists.carregado() && this.recorrentes().length === 0,
  );

  /* ---------- Candidatos (autocomplete inline e "Frequentes") ----------
     Sai só do que já existe: itens da despensa (com o peso de compra)
     e itens de listas anteriores. Nada é inventado. */
  private readonly candidatos = computed<CandidatoItem[]>(() => {
    const mapa = new Map<string, CandidatoItem>();

    const registrar = (
      name: string,
      unit: string | undefined,
      category: string | undefined,
      peso: number,
    ) => {
      const nome = (name ?? '').trim();
      if (!nome) return;

      const id = chave(nome);
      const atual = mapa.get(id);

      if (atual) {
        atual.peso += peso;
        if (!atual.category && category) atual.category = category;
        if (atual.unit === 'un' && unit) atual.unit = unit;
        return;
      }

      mapa.set(id, {
        name: nome,
        unit: unit || 'un',
        category: category || '',
        peso,
      });
    };

    for (const item of this.pantry.items?.() ?? []) {
      registrar(item.name, item.unit, item.category, 1 + (item.purchaseCount ?? 0));
    }

    for (const lista of [...this.ativas(), ...this.recorrentes(), ...this.historico()]) {
      for (const item of lista.items) {
        registrar(item.name, item.unit, undefined, 1);
      }
    }

    return [...mapa.values()].sort(
      (a, b) => b.peso - a.peso || a.name.localeCompare(b.name),
    );
  });

  /** Os mais usados, fora os que já estão na lista. Ficam acima do campo. */
  protected readonly frequentes = computed(() =>
    this.candidatos()
      .filter((c) => !this.jaNaLista(c.name))
      .slice(0, 6),
  );

  /* ---------- Autocomplete inline (estilo WhatsApp) ---------- */

  /** true quando o cursor está no fim do texto (só aí o sufixo é mostrado). */
  private readonly caretNoFim = signal(true);

  /**
   * Sufixo que aparece em cinza depois da palavra sendo digitada.
   * Ex.: texto termina em "lei" e existe "Leite" -> devolve "te".
   * Nunca altera o texto: se a pessoa continuar digitando, é recalculado.
   */
  protected readonly sufixoPalavra = computed(() => {
    if (!this.caretNoFim()) return '';

    const texto = this.itensTexto();
    const linhas = texto.split('\n');
    const linha = linhas[linhas.length - 1] ?? '';

    const palavra = linha.match(/[A-Za-zÀ-ÿ]+$/)?.[0] ?? '';
    if (palavra.length < 2) return '';

    const alvo = chave(palavra);

    const achado = this.candidatos().find((c) => {
      const nome = chave(c.name);
      return nome.startsWith(alvo) && nome.length > alvo.length;
    });

    if (!achado) return '';

    return achado.name.slice(palavra.length);
  });

  /** Verdadeiro quando o item digitado no modo "um por um" já está na lista. */
  protected readonly itemJaNaLista = computed(() => {
    const nome = this.novoItemNome().trim();
    if (!nome) return false;
    const alvo = chave(nome);
    return this.novosItens().some((item) => chave(item.name) === alvo);
  });

  constructor() {
    /* Busca no estoque ao digitar o nome do item (modo um por um). */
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

  /* ---------- Recorrência ---------- */

  /**
   * "Preparar agora": leva o modelo recorrente para o mercado.
   *
   * Se já existe uma cópia ativa preparada a partir deste modelo, apenas abre
   * o modo compra dela — não cria uma segunda. O modelo nunca é tocado: ele
   * continua com os itens dele para a próxima semana ou o próximo mês.
   */
  protected prepararAgora(modelo: ShoppingList): void {
    if (this.preparandoId()) return;

    this.aviso.set('');
    this.erroAcao.set('');

    const existente = this.lists.listaAtivaDe(modelo);
    if (existente) {
      this.router.navigate(['/listas', existente.id, 'compras']);
      return;
    }

    this.preparandoId.set(modelo.id);

    this.lists.prepararDe(modelo).subscribe({
      next: (lista) => {
        this.preparandoId.set(null);
        this.router.navigate(['/listas', lista.id, 'compras']);
      },
      error: (err) => {
        this.preparandoId.set(null);
        this.erroAcao.set(mensagemDeErro(err));
      },
    });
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
    this.modoEntrada.set('texto');
    this.itensTexto.set('');
    this.scrollTexto.set(0);
    this.caretNoFim.set(true);
    this.novoItemNome.set('');
    this.novoItemQtd.set('1');
    this.novoItemUnidade.set('un');
    this.itemNoEstoque.set(null);
    this.novaAberta.set(true);
  }

  protected fecharNova(): void {
    if (this.criando()) return;
    this.novaAberta.set(false);
  }

  protected mudarModo(modo: 'texto' | 'item'): void {
    this.erroAcao.set('');
    this.modoEntrada.set(modo);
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

  /* ---------- Composer: texto livre -> itens ---------- */

  protected aoDigitarItens(event: Event): void {
    const campo = event.target as HTMLTextAreaElement;
    this.itensTexto.set(campo.value);
    this.caretNoFim.set(campo.selectionStart === campo.value.length);
  }

  protected aoMoverCaret(event: Event): void {
    const campo = event.target as HTMLTextAreaElement;
    this.caretNoFim.set(campo.selectionStart === campo.value.length);
  }

  protected aoRolarTexto(event: Event): void {
    const campo = event.target as HTMLTextAreaElement;
    this.scrollTexto.set(campo.scrollTop);
  }

  /** Tab aceita o sufixo em cinza, como um "toque no teclado". */
  protected aoTeclar(event: KeyboardEvent): void {
    if (event.key === 'Tab' && this.sufixoPalavra()) {
      event.preventDefault();
      this.aceitarSugestao();
    }
  }

  /** Completa a palavra com o sufixo em cinza. */
  protected aceitarSugestao(): void {
    const sufixo = this.sufixoPalavra();
    if (!sufixo) return;
    this.itensTexto.set(this.itensTexto() + sufixo);
    this.caretNoFim.set(true);
  }

  /** Botão seta: converte o texto digitado em itens e limpa o campo. */
  protected confirmarTexto(): void {
    this.adicionarTexto(this.itensTexto());
    this.itensTexto.set('');
    this.scrollTexto.set(0);
    this.caretNoFim.set(true);
  }

  /** Chip "Frequentes": adiciona o item com 1 unidade. */
  protected adicionarRapido(candidato: CandidatoItem): void {
    this.adicionarTexto(`${candidato.name} 1 ${candidato.unit}`);
  }

  /* ---------- Modo um por um ---------- */

  protected aoDigitarNovoItem(
    campo: 'nome' | 'qtd' | 'unidade',
    event: Event,
  ): void {
    const valor = (event.target as HTMLInputElement | HTMLSelectElement).value;

    if (campo === 'nome') {
      this.novoItemNome.set(valor);
      this.buscaEstoque$.next(valor);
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
    this.itemNoEstoque.set(null);
    this.erroAcao.set('');
  }

  /** Categoria do item (para o ícone), buscada nos candidatos. */
  protected categoriaDoItem(name: string): string {
    const alvo = chave(name);
    return this.candidatos().find((c) => chave(c.name) === alvo)?.category ?? '';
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

    /* Converte o que ainda estiver escrito no campo antes de criar. */
    this.confirmarTexto();

    const nome = this.novoNome().trim();
    if (!nome) {
      this.erroAcao.set('Dê um nome à lista.');
      return;
    }

    const tipo = this.novoTipo();
    const recorrente = tipo === 'WEEKLY' || tipo === 'MONTHLY';

    this.criando.set(true);
    this.erroAcao.set('');

    this.lists
      .criar({
        name: nome,
        type: tipo,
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

          /* Recorrente nasce como MODELO: aparece na aba Recorrentes, pronta
             para "Preparar agora" a qualquer momento. Avulsa vai para Ativas. */
          this.aba.set(recorrente ? 'recorrentes' : 'ativas');
          this.aviso.set(
            recorrente
              ? `"${lista.name}" foi criada e ficará sempre disponível em Recorrentes.`
              : `"${lista.name}" foi criada.`,
          );
        },
        error: (err) => {
          this.criando.set(false);
          this.erroAcao.set(mensagemDeErro(err));
        },
      });
  }

  /* ---------- Histórico ---------- */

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

  /** Interpreta o texto e funde nos itens já planejados (soma quando a unidade bate). */
  private adicionarTexto(texto: string): void {
    const interpretados = interpretarItens(texto);
    if (interpretados.length === 0) return;

    this.novosItens.update((itens) => {
      const lista = [...itens];

      for (const novo of interpretados) {
        const indice = lista.findIndex((i) => chave(i.name) === chave(novo.name));

        if (indice >= 0) {
          const atual = lista[indice];
          if (atual.unit === novo.unit) {
            lista[indice] = {
              ...atual,
              quantity: Number((atual.quantity + novo.quantity).toFixed(2)),
            };
          }
          continue;
        }

        lista.push({
          id: ++this.proximoItemId,
          name: novo.name,
          quantity: novo.quantity,
          unit: novo.unit,
        });
      }

      return lista;
    });

    this.erroAcao.set('');
  }

  private jaNaLista(name: string): boolean {
    const alvo = chave(name);
    return this.novosItens().some((item) => chave(item.name) === alvo);
  }

  private recarregarTudo(): void {
    this.paginaHistorico.set(0);
    this.lists.carregarTudo().subscribe({ error: () => {} });
  }
}