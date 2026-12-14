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
  switchMap,
} from 'rxjs';
import { PantryService, mensagemDeErro } from './pantry.service';
import { PantryForm } from './pantry-form/pantry-form';
import {
  LOCATION_LABEL,
  PantryItem,
  PantryLocation,
  PantryStatus,
  STATUS_LABEL,
  calcularStatus,
} from './pantry.model';

@Component({
  selector: 'app-pantry',
  // NOVO: o formulário é componente próprio, importado aqui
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
  protected readonly acabando = this.pantry.acabando;
  protected readonly criticos = this.pantry.criticos;

  /* Os chips de local agora vêm do service — mesma fonte que a home usa. */
  protected readonly porLocal = this.pantry.porLocal;

  protected readonly filtroStatus = signal<PantryStatus | ''>('');
  protected readonly filtroLocal = signal<PantryLocation | ''>('');
  protected readonly busca = signal('');

  protected readonly aviso = signal('');
  protected readonly confirmando = signal<string | null>(null);

  /* NOVO: estado do formulário. `itemEmEdicao` null = cadastro novo. */
  protected readonly formAberto = signal(false);
  protected readonly itemEmEdicao = signal<PantryItem | null>(null);

  protected readonly rotuloLocal = LOCATION_LABEL;
  protected readonly rotuloStatus = STATUS_LABEL;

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
    this.busca$.next(valor);
  }

  protected limparBusca(): void {
    if (this.campoBusca) this.campoBusca.nativeElement.value = '';

    this.busca.set('');
    this.busca$.next('');
  }

  protected filtrarStatus(valor: PantryStatus | ''): void {
    this.filtroStatus.set(valor);
    this.recarregar().subscribe();
  }

  protected filtrarLocal(valor: PantryLocation | ''): void {
    this.filtroLocal.set(valor);
    this.recarregar().subscribe();
  }

  protected limparFiltros(): void {
    this.filtroStatus.set('');
    this.filtroLocal.set('');
    this.busca.set('');

    if (this.campoBusca) this.campoBusca.nativeElement.value = '';

    this.recarregar().subscribe();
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

  private recarregar() {
    return this.pantry
      .carregar({
        status: this.filtroStatus() || undefined,
        location: this.filtroLocal() || undefined,
        q: this.busca().trim() || undefined,
        sort: 'name,asc',
      })
      .pipe(
        catchError((err) => {
          if (this.pantry.carregado()) this.aviso.set(mensagemDeErro(err));

          return EMPTY;
        }),
      );
  }

  private atualizarResumo(): void {
    this.pantry.resumo().subscribe({ error: () => {} });
  }
}