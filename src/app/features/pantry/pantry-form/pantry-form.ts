import {
  Component,
  DestroyRef,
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
import {
  catchError,
  concatMap,
  debounceTime,
  distinctUntilChanged,
  finalize,
  from,
  map,
  of,
  switchMap,
} from 'rxjs';
import { PantryService, mensagemDeErro, normalizarNome } from '../pantry.service';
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
import { interpretarItens } from '../../list/list-parser';

/* NOVO (Duplicado): o que o usuário escolhe quando o item já existe. */
type EscolhaExistente = 'somar' | 'editar';

/** Item já interpretado, aguardando o botão Adicionar. */
interface ItemLote {
  id: number;
  name: string;
  quantity: number;
  unit: string;
}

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
  private readonly destroyRef = inject(DestroyRef);

  /** null = cadastro novo. Preenchido = edição. */
  readonly item = input<PantryItem | null>(null);

  readonly salvo = output<PantryItem>();
  readonly fechado = output<void>();

  protected readonly salvando = signal(false);
  protected readonly erro = signal('');

  /* NOVO (Duplicado): item do estoque com o mesmo nome e a escolha do usuário. */
  protected readonly existente = signal<PantryItem | null>(null);
  protected readonly escolha = signal<EscolhaExistente | null>(null);

  protected readonly locais = PANTRY_LOCATIONS;
  protected readonly rotuloLocal = LOCATION_LABEL;
  protected readonly unidades = UNIDADES_SUGERIDAS;
  protected readonly categorias = CATEGORIAS_SUGERIDAS;

  /* ALTERADO (Duplicado): também é edição quando o usuário escolhe "Editar o existente". */
  protected readonly editando = computed(
    () => this.item() !== null || this.escolha() === 'editar',
  );

  /* ---------- Forma de adicionar: texto livre ou um por um ---------- */

  protected readonly modoEntrada = signal<'texto' | 'item'>('texto');

  /* Modo texto livre */
  protected readonly itensTexto = signal('');
  protected readonly scrollTexto = signal(0);
  private readonly caretNoFim = signal(true);
  protected readonly localLote = signal<PantryLocation>('PANTRY');
  protected readonly itensLote = signal<ItemLote[]>([]);
  private proximoIdLote = 0;

  /**
   * Reaproveita as variantes globais do _ui.scss em vez de recriar
   * .badge-ok/.badge-low/.badge-critical aqui — mesmas cores, sem duplicação.
   */
  protected readonly badgeDoStatus: Record<PantryStatus, string> = {
    OK: 'badge badge-verde',
    LOW: 'badge badge-acafrao',
    CRITICAL: 'badge badge-terra',
    SUFFICIENT: 'badge badge-acafrao',
  };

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

  /* NOVO (Duplicado): quantidade digitada, já convertida para número. */
  protected readonly quantidadeDigitada = computed(
    () => Number((this.valores().quantity || '0').replace(',', '.')) || 0,
  );

  /**
   * Prévia do status que o item vai ter, com a mesma regra do backend.
   * ALTERADO (Duplicado): ao somar, a prévia usa a quantidade total.
   */
  protected readonly statusPrevisto = computed(() => {
    const ex = this.existente();

    if (this.escolha() === 'somar' && ex) {
      return calcularStatus(ex.quantity + this.quantidadeDigitada(), ex.minQuantity);
    }

    const minimo = Number((this.valores().minQuantity || '0').replace(',', '.')) || 0;
    return calcularStatus(this.quantidadeDigitada(), minimo);
  });

  /**
   * Autocomplete inline (estilo WhatsApp): sufixo em cinza depois da palavra
   * sendo digitada, com base nos itens que já existem na despensa.
   */
  protected readonly sufixoPalavra = computed(() => {
    if (!this.caretNoFim()) return '';

    const texto = this.itensTexto();
    const linhas = texto.split('\n');
    const linha = linhas[linhas.length - 1] ?? '';

    const palavra = linha.match(/[A-Za-zÀ-ÿ]+$/)?.[0] ?? '';
    if (palavra.length < 2) return '';

    const alvo = normalizarNome(palavra);
    const nomes = this.pantry.items().map((i) => i.name);

    const achado = nomes.find((nome) => {
      const n = normalizarNome(nome);
      return n.startsWith(alvo) && n.length > alvo.length;
    });

    if (!achado) return '';

    return achado.slice(palavra.length);
  });

  @ViewChild('campoNome')
  private set focarNome(ref: ElementRef<HTMLInputElement> | undefined) {
    ref?.nativeElement.focus();
  }

  constructor() {
    this.form.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.valores.set(this.form.getRawValue()));

    /* NOVO (Duplicado): ao digitar o nome, procura item com o mesmo nome no estoque. */
    this.form.controls.name.valueChanges
      .pipe(
        debounceTime(300),
        map((nome) => (nome ?? '').trim()),
        distinctUntilChanged(),
        switchMap((nome) =>
          this.deveBuscar(nome)
            ? this.pantry.buscarPorNome(nome).pipe(catchError(() => of(null)))
            : of(null),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((encontrado) => {
        this.existente.set(encontrado);
        this.escolha.set(null);
      });
  }

  /**
   * O componente é criado a cada abertura (o pai usa @if), então o formulário
   * nasce limpo. Aqui só preenchemos quando é edição.
   */
  ngOnInit(): void {
    const item = this.item();

    if (!item) return;

    this.modoEntrada.set('item');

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

  /* NOVO (Duplicado): busca só faz sentido ao cadastrar um item novo. */
  private deveBuscar(nome: string): boolean {
    return this.item() === null && nome.length >= 2;
  }

  /* ---------- Abas ---------- */

  protected mudarModo(modo: 'texto' | 'item'): void {
    this.erro.set('');
    this.modoEntrada.set(modo);
  }

  protected aoEscolherLocal(event: Event): void {
    this.localLote.set((event.target as HTMLSelectElement).value as PantryLocation);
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

  protected aceitarSugestao(): void {
    const sufixo = this.sufixoPalavra();
    if (!sufixo) return;
    this.itensTexto.set(this.itensTexto() + sufixo);
    this.caretNoFim.set(true);
  }

  /** Seta: interpreta o texto, põe na prévia e limpa o campo. */
  protected confirmarTexto(): void {
    const interpretados = interpretarItens(this.itensTexto());

    if (interpretados.length === 0) {
      this.erro.set('Escreva ao menos um item — um por linha.');
      return;
    }

    this.itensLote.update((atuais) => {
      const lista = [...atuais];

      for (const novo of interpretados) {
        const alvo = normalizarNome(novo.name);
        const indice = lista.findIndex((i) => normalizarNome(i.name) === alvo);

        if (indice >= 0) {
          if (lista[indice].unit === novo.unit) {
            lista[indice] = {
              ...lista[indice],
              quantity: Number((lista[indice].quantity + novo.quantity).toFixed(2)),
            };
          }
          continue;
        }

        lista.push({ id: ++this.proximoIdLote, ...novo });
      }

      return lista;
    });

    this.itensTexto.set('');
    this.scrollTexto.set(0);
    this.caretNoFim.set(true);
    this.erro.set('');
  }

  protected removerDoLote(id: number): void {
    this.itensLote.update((itens) => itens.filter((item) => item.id !== id));
  }

  /** Item do estoque com o mesmo nome, para avisar na prévia que vai somar. */
  protected existeNoEstoque(name: string): PantryItem | null {
    const alvo = normalizarNome(name);
    return this.pantry.items().find((i) => normalizarNome(i.name) === alvo) ?? null;
  }

  /* ---------- Duplicado (modo um por um) ---------- */

  protected escolherExistente(opcao: EscolhaExistente): void {
    const ex = this.existente();
    if (!ex) return;
    this.escolha.set(opcao);
    this.erro.set('');

    if (opcao === 'editar') {
      this.form.patchValue(
        {
          name: ex.name,
          quantity: String(ex.quantity),
          unit: ex.unit,
          category: ex.category ?? '',
          location: ex.location,
          minQuantity: String(ex.minQuantity),
        },
        { emitEvent: false },
      );
      this.valores.set(this.form.getRawValue());
    }
  }

  /* ---------- Salvar ---------- */

  protected salvar(): void {
    if (this.salvando()) return;

    /* Modo texto livre: adiciona todos os itens de uma vez. */
    if (!this.editando() && this.modoEntrada() === 'texto') {
      this.salvarLote();
      return;
    }

    this.form.markAllAsTouched();
    this.erro.set('');

    const v = this.form.getRawValue();
    const nome = v.name.trim();
    const unidade = v.unit.trim();
    /* Aceita vírgula decimal, que é como o usuário brasileiro digita. */
    const quantidade = Number(v.quantity.replace(',', '.'));
    const minimo = Number((v.minQuantity || '0').replace(',', '.'));

    const ex = this.existente();
    const escolha = this.escolha();
    const somar = !this.item() && ex !== null && escolha === 'somar';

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

    if (somar && quantidade <= 0) {
      this.erro.set('Informe a quantidade a somar, maior que zero.');
      return;
    }

    if (!Number.isFinite(minimo) || minimo < 0) {
      this.erro.set('O mínimo precisa ser um número igual ou maior que zero.');
      return;
    }

    /* NOVO (Duplicado): não cria item repetido sem uma escolha explícita. */
    if (!this.item() && ex && !escolha) {
      this.erro.set(
        `"${ex.name}" já está no estoque. Escolha somar à quantidade ou editar o item existente.`,
      );
      return;
    }

    /* Item que será atualizado: o da edição, ou o existente escolhido. */
    const alvo = this.item() ?? (ex && escolha ? ex : null);

    const body: CreatePantryRequest =
      somar && ex
        ? {
            name: ex.name,
            quantity: ex.quantity + quantidade,
            unit: ex.unit,
            category: ex.category ?? '',
            location: ex.location,
            minQuantity: ex.minQuantity,
          }
        : {
            name: nome,
            quantity: quantidade,
            unit: unidade,
            category: v.category.trim(),
            location: v.location,
            minQuantity: minimo,
          };

    const requisicao = alvo
      ? this.pantry.atualizar(alvo.id, body)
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

  /**
   * Modo texto livre: cria os itens novos e soma a quantidade dos que já
   * existem no estoque (mantendo unidade, local e mínimo do item atual).
   *
   * As chamadas vão EM SEQUÊNCIA: a checagem de duplicado e a gravação de cada
   * item dependem do resultado anterior.
   */
  private salvarLote(): void {
    /* Absorve o que ainda estiver digitado no campo. */
    if (this.itensTexto().trim()) {
      const antes = this.itensLote().length;
      this.confirmarTexto();
      if (this.itensLote().length === antes) return; // texto não gerou item novo
    }

    const itens = this.itensLote();

    if (itens.length === 0) {
      this.erro.set('Escreva ao menos um item — um por linha.');
      return;
    }

    const local = this.localLote();
    let ultimo: PantryItem | null = null;
    let processados = 0;

    this.salvando.set(true);
    this.erro.set('');

    from(itens)
      .pipe(
        concatMap((item) =>
          this.pantry.buscarPorNome(item.name).pipe(
            catchError(() => of(null)),
            concatMap((ex) => {
              if (ex) {
                return this.pantry.atualizar(ex.id, {
                  name: ex.name,
                  quantity: Number((ex.quantity + item.quantity).toFixed(2)),
                  unit: ex.unit,
                  category: ex.category ?? '',
                  location: ex.location,
                  minQuantity: ex.minQuantity,
                });
              }

              return this.pantry.criar({
                name: item.name,
                quantity: item.quantity,
                unit: item.unit,
                category: '',
                location: local,
                minQuantity: 0,
              });
            }),
          ),
        ),
        finalize(() => this.salvando.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (salvo) => {
          ultimo = salvo;
          processados++;
        },
        error: (err) => {
          this.erro.set(mensagemDeErro(err));

          /* Os já gravados saem da prévia para não serem somados de novo. */
          if (processados > 0) {
            this.itensLote.set(itens.slice(processados));
          }
        },
        complete: () => {
          this.itensLote.set([]);

          if (ultimo) {
            this.salvo.emit(ultimo);
          } else {
            this.erro.set('Não foi possível adicionar os itens.');
          }
        },
      });
  }
}