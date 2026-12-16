import {
  Component,
  ElementRef,
  OnInit,
  ViewChild,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { PantryService, mensagemDeErro } from '../pantry.service';
import {
  CATEGORIAS_SUGERIDAS,
  CreatePantryRequest,
  LOCATION_LABEL,
  PANTRY_LOCATIONS,
  PantryItem,
  PantryLocation,
  PantryStatus,
  UNIDADES_SUGERIDAS,
  calcularStatus,
} from '../pantry.model';

@Component({
  selector: 'app-pantry-form',
  imports: [ReactiveFormsModule],
  templateUrl: './pantry-form.html',
  styleUrl: './pantry-form.scss',
  host: { '(document:keydown.escape)': 'aoEsc()' },
})
export class PantryForm implements OnInit {
  private readonly pantry = inject(PantryService);
  private readonly fb = inject(FormBuilder);

  /** null = cadastro novo. Preenchido = edição. */
  readonly item = input<PantryItem | null>(null);

  readonly salvo = output<PantryItem>();
  readonly fechado = output<void>();

  protected readonly salvando = signal(false);
  protected readonly erro = signal('');

  protected readonly locais = PANTRY_LOCATIONS;
  protected readonly rotuloLocal = LOCATION_LABEL;
  protected readonly unidades = UNIDADES_SUGERIDAS;
  protected readonly categorias = CATEGORIAS_SUGERIDAS;

  protected readonly editando = computed(() => this.item() !== null);

  /**
   * Reaproveita as variantes globais do _ui.scss em vez de recriar
   * .badge-ok/.badge-low/.badge-critical aqui — mesmas cores, sem duplicação.
   * Classes de componente (pantry.scss) não atravessam a fronteira do componente.
   */
  /* ALTERADO: SUFFICIENT entrou reaproveitando o âmbar do antigo LOW — é o
     mesmo estado, com nome novo. LOW fica até a migração reescrever os
     documentos antigos. */
  protected readonly badgeDoStatus: Record<PantryStatus, string> = {
    OK: 'badge badge-verde',
    LOW: 'badge badge-acafrao',
    CRITICAL: 'badge badge-terra',
    SUFFICIENT: 'badge badge-acafrao',
  };

  /* ALTERADO: SUFFICIENT adicionado. Sem esta chave, a prévia de status do
     formulário compila mas mostra vazio quando o item está no mínimo. */
  protected readonly rotuloStatus: Record<PantryStatus, string> = {
    OK: 'Em dia',
    LOW: 'Acabando',
    CRITICAL: 'Crítico',
    SUFFICIENT: 'Suficiente',
  };

  /**
   * Number inputs devolvem string. Manter string aqui evita o atrito de tipo
   * do FormControl e a conversão acontece uma única vez, no submit.
   */
  protected readonly form = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.maxLength(80)]],
    quantity: ['1', [Validators.required]],
    unit: ['un', [Validators.required, Validators.maxLength(20)]],
    category: [''],
    location: ['PANTRY' as PantryLocation],
    minQuantity: ['0'],
  });

  private readonly valores = signal(this.form.getRawValue());

  /** Prévia do status que o item vai ter, com a mesma regra do backend. */
  protected readonly statusPrevisto = computed(() => {
    const v = this.valores();

    return calcularStatus(Number(v.quantity) || 0, Number(v.minQuantity) || 0);
  });

  @ViewChild('campoNome')
  private set focarNome(ref: ElementRef<HTMLInputElement> | undefined) {
    ref?.nativeElement.focus();
  }

  constructor() {
    this.form.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.valores.set(this.form.getRawValue()));
  }

  /**
   * O componente é criado a cada abertura (o pai usa @if), então o formulário
   * nasce limpo. Aqui só preenchemos quando é edição.
   */
  ngOnInit(): void {
    const item = this.item();

    if (!item) return;

    this.form.patchValue({
      name: item.name,
      quantity: String(item.quantity),
      unit: item.unit,
      category: item.category ?? '',
      location: item.location,
      minQuantity: String(item.minQuantity),
    });

    this.valores.set(this.form.getRawValue());
  }

  protected fechar(): void {
    if (this.salvando()) return;

    this.fechado.emit();
  }

  protected aoEsc(): void {
    this.fechar();
  }

  protected salvar(): void {
    if (this.salvando()) return;

    this.form.markAllAsTouched();
    this.erro.set('');

    const v = this.form.getRawValue();
    const nome = v.name.trim();
    const unidade = v.unit.trim();

    /* Aceita vírgula decimal, que é como o usuário brasileiro digita. */
    const quantidade = Number(v.quantity.replace(',', '.'));
    const minimo = Number((v.minQuantity || '0').replace(',', '.'));

    if (!nome) {
      this.erro.set('Informe o nome do item.');
      return;
    }

    if (!unidade) {
      this.erro.set('Informe a unidade — un, kg, L, pacote.');
      return;
    }

    if (!Number.isFinite(quantidade) || quantidade < 0) {
      this.erro.set('A quantidade precisa ser um número igual ou maior que zero.');
      return;
    }

    if (!Number.isFinite(minimo) || minimo < 0) {
      this.erro.set('O mínimo precisa ser um número igual ou maior que zero.');
      return;
    }

    const body: CreatePantryRequest = {
      name: nome,
      quantity: quantidade,
      unit: unidade,
      category: v.category.trim(),
      location: v.location,
      minQuantity: minimo,
    };

    const emEdicao = this.item();
    const requisicao = emEdicao
      ? this.pantry.atualizar(emEdicao.id, body)
      : this.pantry.criar(body);

    this.salvando.set(true);

    requisicao.subscribe({
      next: (item) => {
        this.salvando.set(false);
        this.salvo.emit(item);
      },
      error: (err) => {
        this.salvando.set(false);
        this.erro.set(mensagemDeErro(err));
      },
    });
  }
}