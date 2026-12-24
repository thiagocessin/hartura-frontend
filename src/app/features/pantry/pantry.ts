import {
  Component,
  ElementRef,
  OnInit,
  ViewChild,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  EMPTY,
  Subject,
  catchError,
  debounceTime,
  distinctUntilChanged,
  finalize,
  switchMap,
  tap,
} from 'rxjs';
import {
  PantryService,
  TAMANHO_PAGINA,
  mensagemDeErro,
} from './pantry.service';
import { PantryForm } from './pantry-form/pantry-form';
import {
  LOCATION_LABEL,
  PantryItem,
  PantryLocation,
  PantryQuery,
  PantryStatus,
  Previsao,
  STATUS_LABEL,
  calcularStatus,
  descreverPrevisao,
  descreverEstoque,
} from './pantry.model';

@Component({
  selector: 'app-pantry',
  // O formulário é componente próprio, importado aqui
  imports: [PantryForm],
  templateUrl: './pantry.html',
  styleUrl: './pantry.scss',
})
export class Pantry implements OnInit {
  private readonly pantry = inject(PantryService);

  @ViewChild('campoBusca')
  private campoBusca?: ElementRef<HTMLInputElement>;

  protected readonly items = this.pantry.items;
  protected readonly summary = this.pantry.summary;
  protected readonly carregado = this.pantry.carregado;
  protected readonly loading = this.pantry.loading;
  protected readonly refreshing = this.pantry.refreshing;
  protected readonly error = this.pantry.error;

  protected readonly total = this.pantry.totalItens;
  protected readonly emDia = this.pantry.emDia;

  /* ALTERADO: `acabando` virou `suficiente`. O template usa este nome no
     segundo contador e no botão de filtro. */
  protected readonly suficiente = this.pantry.suficiente;

  protected readonly criticos = this.pantry.criticos;

  /* Os chips de local vêm do service — mesma fonte que a home usa. */
  protected readonly porLocal = this.pantry.porLocal;

  protected readonly filtroStatus = signal<PantryStatus | ''>('');
  protected readonly filtroLocal = signal<PantryLocation | ''>('');
  protected readonly busca = signal('');

  protected readonly aviso = signal('');
  protected readonly confirmando = signal<string | null>(null);

  /* REMOVIDO (Fase 1.5): o signal `respondendo`, que bloqueava os botões
     enquanto a confirmação não voltava. A pergunta de consumo saiu desta
     tela e vive no cartão da home (app-pantry-question), que tem signal
     próprio. Nesta tela, editar o item continua sendo o caminho para
     corrigir o estoque. */

  /* Instante de referência da previsão.
     Um único valor por carga, como o backend faz com Instant agora por
     requisição. Sem ele, cada item usaria um Date.now() diferente e dois
     cards vizinhos poderiam mostrar um dia de diferença. */
  protected readonly agora = signal(new Date());

  /* Estado do formulário. `itemEmEdicao` null = cadastro novo. */
  protected readonly formAberto = signal(false);
  protected readonly itemEmEdicao = signal<PantryItem | null>(null);

  /* ---------- Paginação ---------- */

  /** Página atual da listagem. 0 = primeira. */
  protected readonly pagina = signal(0);

  /** Requisição de "carregar mais" em andamento. */
  protected readonly carregandoMais = signal(false);

  /**
   * `items().length` é o que está no DOM; `total` é o total do filtro
   * (vem de totalElements). A diferença é quanto ainda falta.
   */
  protected readonly totalFiltrado = this.pantry.total;

  protected readonly temMais = computed(
    () => this.items().length < this.totalFiltrado(),
  );

  protected readonly restantes = computed(() =>
    Math.max(this.totalFiltrado() - this.items().length, 0),
  );

  protected readonly rotuloLocal = LOCATION_LABEL;
  protected readonly rotuloStatus = STATUS_LABEL;
  protected readonly descreverEstoque = descreverEstoque;


  private readonly busca$ = new Subject<string>();

  protected readonly vazio = computed(
    () => this.carregado() && this.items().length === 0,
  );

  protected readonly temFiltro = computed(
    () => !!this.filtroStatus() || !!this.filtroLocal() || !!this.busca().trim(),
  );

  constructor() {
    this.busca$
      .pipe(
        debounceTime(300),
        distinctUntilChanged(),
        switchMap(() => this.recarregar()),
        takeUntilDestroyed(),
      )
      .subscribe();
  }

  ngOnInit(): void {
    this.recarregar().subscribe();
  }

  /* ---------- Busca e filtros ---------- */

  protected aoBuscar(event: Event): void {
    const valor = (event.target as HTMLInputElement).value;

    this.busca.set(valor);

    /* Qualquer mudança de recorte volta para a primeira página.
       Sem isso, buscar estando na página 3 pediria a página 3 do novo filtro. */
    this.pagina.set(0);

    this.busca$.next(valor);
  }

  protected limparBusca(): void {
    if (this.campoBusca) this.campoBusca.nativeElement.value = '';

    this.busca.set('');
    this.pagina.set(0);
    this.busca$.next('');
  }

  protected filtrarStatus(valor: PantryStatus | ''): void {
    this.filtroStatus.set(valor);
    this.pagina.set(0);
    this.recarregar().subscribe();
  }

  protected filtrarLocal(valor: PantryLocation | ''): void {
    this.filtroLocal.set(valor);
    this.pagina.set(0);
    this.recarregar().subscribe();
  }

  protected limparFiltros(): void {
    this.filtroStatus.set('');
    this.filtroLocal.set('');
    this.busca.set('');
    this.pagina.set(0);

    if (this.campoBusca) this.campoBusca.nativeElement.value = '';

    this.recarregar().subscribe();
  }

  /**
   * Busca a próxima página e concatena.
   * `pagina` só avança no sucesso — se a requisição falhar, um novo clique
   * pede a mesma página de novo em vez de pular um bloco de 24 itens.
   *
   * Não pede resumo: acumular páginas não muda nenhuma contagem. O recorte é
   * o mesmo, só o alcance da lista cresce.
   */
  protected carregarMais(): void {
    if (this.carregandoMais() || !this.temMais()) return;

    const proxima = this.pagina() + 1;

    this.carregandoMais.set(true);

    this.pantry
      .carregar(
        { ...this.filtros(), page: proxima, size: TAMANHO_PAGINA },
        { acumular: true },
      )
      .pipe(finalize(() => this.carregandoMais.set(false)))
      .subscribe({
        next: () => this.pagina.set(proxima),
        error: (err) => this.aviso.set(mensagemDeErro(err)),
      });
  }

  /* ---------- Formulário ---------- */

  protected abrirNovo(): void {
    this.aviso.set('');
    this.itemEmEdicao.set(null);
    this.formAberto.set(true);
  }

  protected abrirEdicao(item: PantryItem): void {
    this.aviso.set('');
    this.confirmando.set(null);
    this.itemEmEdicao.set(item);
    this.formAberto.set(true);
  }

  protected fecharForm(): void {
    this.formAberto.set(false);
    this.itemEmEdicao.set(null);
  }

  /**
   * O item já foi inserido/substituído localmente pelo service.
   * Ainda assim recarregamos: com `sort=name,asc` a posição muda, e o item
   * recém-criado pode não casar com o filtro ativo na tela.
   */
  protected aoSalvar(item: PantryItem): void {
    const eraEdicao = this.itemEmEdicao() !== null;

    this.formAberto.set(false);
    this.itemEmEdicao.set(null);

    /* Recomeça da primeira página, senão o item criado pode cair numa
       página que ainda não foi carregada. */
    this.pagina.set(0);

    this.aviso.set(
      eraEdicao
        ? `${item.name} foi atualizado.`
        : `${item.name} entrou no estoque.`,
    );

    this.atualizarResumo();
    this.recarregar().subscribe();
  }

  /* ---------- Ações do item ---------- */

  protected ajustar(item: PantryItem, delta: number): void {
    const atual = Number(item.quantity ?? 0);
    const nova = Math.max(0, atual + delta);

    if (nova === atual) return;

    this.pantry.items.update((lista) =>
      lista.map((i) =>
        i.id === item.id
          ? { ...i, quantity: nova, status: calcularStatus(nova, i.minQuantity) }
          : i,
      ),
    );

    this.pantry.ajustarQuantidade(item.id, nova).subscribe({
      next: () => this.atualizarResumo(),
      error: () => {
        this.pantry.items.update((lista) =>
          lista.map((i) =>
            i.id === item.id
              ? {
                  ...i,
                  quantity: atual,
                  status: calcularStatus(atual, i.minQuantity),
                }
              : i,
          ),
        );
        this.aviso.set('Não foi possível alterar a quantidade.');
      },
    });
  }

  /* REMOVIDO (Fase 1.5): responderTem, responderAcabou,
     responderComQuantidade, responder e mensagemConfirmacao.
     A pergunta de consumo agora é o cartão da home, uma por vez.
     Esta tela não faz mais pergunta — quem quiser corrigir, edita. */

  /** Previsão do card, ou null quando não há taxa para prever. */
  protected previsao(item: PantryItem): Previsao | null {
    return descreverPrevisao(item, this.agora());
  }

  /* ---------- Demais ações ---------- */

  protected repor(item: PantryItem): void {
    this.aviso.set('');

    this.pantry.repor(item.id).subscribe({
      next: (resposta) => {
        this.aviso.set(
          resposta.listCreated
            ? `Lista ativa criada com ${resposta.itemName}.`
            : `${resposta.itemName} foi para a lista ativa.`,
        );
      },
      error: (err) => this.aviso.set(mensagemDeErro(err)),
    });
  }

  protected pedirConfirmacao(id: string): void {
    this.confirmando.set(id);
  }

  protected cancelarRemocao(): void {
    this.confirmando.set(null);
  }

  protected remover(item: PantryItem): void {
    this.pantry.remover(item.id).subscribe({
      next: () => {
        this.confirmando.set(null);
        this.aviso.set(`${item.name} foi removido do estoque.`);
        this.atualizarResumo();
      },
      error: (err) => {
        this.confirmando.set(null);
        this.aviso.set(mensagemDeErro(err));
      },
    });
  }

  protected fecharAviso(): void {
    this.aviso.set('');
  }

  protected formatarQuantidade(valor: number): string {
    return new Intl.NumberFormat('pt-BR', {
      maximumFractionDigits: 2,
    }).format(Number(valor ?? 0));
  }

  /* ---------- Privados ---------- */

  /** Recorte atual, sem pagina/size. Centraliza para não duplicar. */
  private filtros(): PantryQuery {
    return {
      status: this.filtroStatus() || undefined,
      location: this.filtroLocal() || undefined,
      q: this.busca().trim() || undefined,
      sort: 'name,asc',
    };
  }

  private recarregar() {
    return this.pantry
      .carregar(
        /* page e size explícitos. Sem eles o Spring devolve
           20 itens fixos e o resto da despensa fica inalcançável. */
        { ...this.filtros(), page: this.pagina(), size: TAMANHO_PAGINA },
        /* ALTERADO: era `{ incluirResumo: !this.carregado() }`, com o
           comentário "o resumo é global e não muda ao filtrar".
           Isso deixou de ser verdade quando o resumo passou a ser facetado: os
           contadores agora dependem do recorte, então precisam vir em TODA
           carga filtrada — não só na primeira. Sem isso, o chip continuaria
           mostrando o número da abertura da tela para sempre. */
        { incluirResumo: true },
      )
      .pipe(
        /* Um único instante para toda a lista, para a previsão usar o mesmo
           relógio em todos os cards. */
        tap(() => this.agora.set(new Date())),
        catchError((err) => {
          if (this.pantry.carregado()) this.aviso.set(mensagemDeErro(err));

          return EMPTY;
        }),
      );
  }

  /**
   * Recalcula as contagens depois de criar, ajustar ou remover.
   *
   * ALTERADO: era `this.pantry.resumo()` sem argumento. Passa o recorte atual
   * para o contador não voltar ao total global depois de uma ação — senão,
   * com um filtro ativo, o número saltaria para o panorama inteiro até a
   * próxima recarga.
   */
  private atualizarResumo(): void {
    this.pantry.resumo(this.filtros()).subscribe({ error: () => {} });
  }
}