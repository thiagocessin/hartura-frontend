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
import { EMPTY, Subject, catchError, debounceTime, distinctUntilChanged, switchMap } from 'rxjs';
import { PantryService, mensagemDeErro } from './pantry.service';
import {
  LOCATION_LABEL,
  PANTRY_LOCATIONS,
  PantryItem,
  PantryLocation,
  PantryStatus,
  STATUS_LABEL,
  calcularStatus,
} from './pantry.model';

@Component({
  selector: 'app-pantry',
  imports: [],
  templateUrl: './pantry.html',
  styleUrl: './pantry.scss',
})
export class Pantry implements OnInit {
  private readonly pantry = inject(PantryService);

  /* Estado da lista vem do service — é o mesmo que o card da home lê. */
  protected readonly items = this.pantry.items;
  protected readonly summary = this.pantry.summary;
  protected readonly carregado = this.pantry.carregado;
  protected readonly loading = this.pantry.loading;
  protected readonly refreshing = this.pantry.refreshing;
  protected readonly error = this.pantry.error;

  /* Contadores do topo — derivados do summary, não da lista filtrada. */
  protected readonly total = this.pantry.totalItens;
  protected readonly emDia = this.pantry.emDia;
  protected readonly acabando = this.pantry.acabando;
  protected readonly criticos = this.pantry.criticos;

  /* Filtros */
  protected readonly filtroStatus = signal<PantryStatus | ''>('');
  protected readonly filtroLocal = signal<PantryLocation | ''>('');
  protected readonly busca = signal('');

  /* Feedback de ações — a tela não tem toast, então usa faixa inline. */
  protected readonly aviso = signal('');
  protected readonly confirmando = signal<string | null>(null);

  /* Rótulos expostos ao template */
  protected readonly locais = PANTRY_LOCATIONS;
  protected readonly rotuloLocal = LOCATION_LABEL;
  protected readonly rotuloStatus = STATUS_LABEL;

  /* Termo de busca com debounce — não dispara request por tecla. */
  private readonly busca$ = new Subject<string>();
  @ViewChild('campoBusca')
  private campoBusca?: ElementRef<HTMLInputElement>;

  /* Chips de local com contagem real vinda de summary.porLocation. */
  protected readonly porLocal = computed(() => {
    const mapa = this.summary()?.porLocation ?? {};

    return PANTRY_LOCATIONS.map((local) => ({
      local,
      label: LOCATION_LABEL[local],
      total: mapa[local] ?? 0,
    }));
  });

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
    this.recarregar(true).subscribe();
  }

  protected aoBuscar(event: Event): void {
    const valor = (event.target as HTMLInputElement).value;
    this.busca.set(valor);
    this.busca$.next(valor);
  }

  protected limparBusca(): void {
    if (this.campoBusca) {
      this.campoBusca.nativeElement.value = '';
    }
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
    if (this.campoBusca) {
      this.campoBusca.nativeElement.value = '';
    }
    this.recarregar().subscribe();
  }

  /**
   * Atualização otimista: a quantidade muda na tela antes do servidor responder.
   * O status é recalculado localmente com a mesma regra do PantryStatusCalculator.
   */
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
              ? { ...i, quantity: atual, status: calcularStatus(atual, i.minQuantity) }
              : i,
          ),
        );
        this.aviso.set('Não foi possível alterar a quantidade.');
      },
    });
  }

  /** POST /api/pantry/{id}/repurchase — o backend cria a lista se não houver uma ativa. */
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

  /** 2.25 → "2,25"; 2.5 → "2,5"; 2 → "2". Sem arrastar sujeira de ponto flutuante. */
  protected formatarQuantidade(valor: number): string {
    return new Intl.NumberFormat('pt-BR', {
      maximumFractionDigits: 2,
    }).format(Number(valor ?? 0));
  }

  private recarregar(incluirResumo = false) {
    return this.pantry
      .carregar(
        {
          status: this.filtroStatus() || undefined,
          location: this.filtroLocal() || undefined,
          q: this.busca().trim() || undefined,
          sort: 'name,asc',
        },
        incluirResumo,
      )
      .pipe(
        catchError((err) => {
          if (this.pantry.carregado()) {
            this.aviso.set(mensagemDeErro(err));
          }
          return EMPTY;
        }),
      );
  }

  private atualizarResumo(): void {
    this.pantry.resumo().subscribe({ error: () => {} });
  }
}