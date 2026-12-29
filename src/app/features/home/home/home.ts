import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../core/auth.service';
import { PantryService } from '../../pantry/pantry.service';
/* NOVO (Fase 1.5): cartão de conferência de estoque. */
import { PantryQuestion } from '../../pantry/pantry-question/pantry-question';
/* NOVO: o formulário entra na home. Antes ele existia só na despensa. */
import { PantryForm } from '../../pantry/pantry-form/pantry-form';
import { PantryItem } from '../../pantry/pantry.model';
import { ListService } from '../../list/list.service';
import { contarMarcados, progresso } from '../../list/list.model';

@Component({
  selector: 'app-home',
  /* ALTERADO (Fase 1.5): PantryQuestion entrou em imports.
     ALTERADO: PantryForm entrou em imports — sem isso o <app-pantry-form>
     no template não seria reconhecido e o botão continuaria sem destino. */
  imports: [RouterLink, PantryQuestion, PantryForm],
  templateUrl: './home.html',
  styleUrl: './home.scss',
})
export class Home implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly pantry = inject(PantryService);
  private readonly lists = inject(ListService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly user = this.auth.user;
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly greeting = signal(buildGreeting());
  protected readonly listasCarregando = signal(true);
  protected readonly listasErro = signal(false);
  protected readonly estoqueErro = signal(false);
  protected readonly estoqueCarregando = signal(true);
  protected readonly listasAtivas = this.lists.ativas;
  protected readonly listaPrincipal = computed(() => this.listasAtivas()[0] ?? null);
  protected readonly contarMarcados = contarMarcados;
  protected readonly progressoLista = progresso;

  /* REMOVIDO: o signal `stock` com total 20 / ok 14 / low 4 / critical 2.
     Agora tudo vem do PantryService, que é a mesma fonte da tela de despensa. */

  protected readonly total = this.pantry.totalItens;
  protected readonly emDia = this.pantry.emDia;

  /* ALTERADO: `acabando` virou `suficiente`.
     O comentário anterior dizia que lia SUFFICIENT + LOW enquanto a migração
     não rodava. A migração rodou e o service não soma mais LOW — este sinal
     reflete apenas SUFFICIENT. */
  protected readonly suficiente = this.pantry.suficiente;

  protected readonly criticos = this.pantry.criticos;
  protected readonly attention = this.pantry.precisamAtencao;
  protected readonly estoquePronto = computed(
    () => this.pantry.summary() !== null && !this.estoqueCarregando() && !this.estoqueErro(),
  );

  /* NOVO: estado do formulário de item.
     A home ganhou o mesmo par de signals que a despensa já tinha. O botão
     "+ Adicionar item" do card de estoque não tinha handler nenhum — clicar
     nele não fazia nada porque não havia para onde ir. */
  protected readonly formAberto = signal(false);
  protected readonly itemEmEdicao = signal<PantryItem | null>(null);

  /* Mesma lógica de antes, mas lendo os sinais derivados do summary. */
  /* ALTERADO: a chave `low` virou `sufficient`, para casar com a classe
     .bar-sufficient usada no home.html. */
  protected readonly segments = computed(() => {
    const total = Math.max(this.total(), 1); // evita divisão por zero

    return {
      ok: (this.emDia() / total) * 100,
      sufficient: (this.suficiente() / total) * 100,
      critical: (this.criticos() / total) * 100,
    };
  });

  /* Monta a frase só com as partes que têm item. */
  /* ALTERADO: o segundo trecho dizia "estão acabando" e passou a "estão no
     mínimo", que é o que SUFFICIENT significa na régua nova. */
  protected readonly alertText = computed(() => {
    const criticos = this.criticos();
    const suficiente = this.suficiente();
    const partes: string[] = [];

    if (criticos > 0) {
      partes.push(
        `${criticos} ${criticos === 1 ? 'item está crítico' : 'itens estão críticos'}`,
      );
    }

    if (suficiente > 0) {
      partes.push(
        `${suficiente} ${criticos === 0 ? (suficiente === 1 ? 'item ' : 'itens ') : ''}${suficiente === 1 ? 'está no mínimo' : 'estão no mínimo'}`,
      );
    }

    return `${partes.join(' e ')}.`;
  });

  /* ALTERADO: o carregamento do estoque agora acontece sempre,
     independente de o perfil já estar em cache. */
  ngOnInit(): void {
    if (this.auth.user()) {
      this.loading.set(false);
    } else {
      this.auth.getMe().subscribe({
        next: () => this.loading.set(false),
        error: () => {
          this.error.set('Não foi possível carregar seus dados.');
          this.loading.set(false);
        },
      });
    }

    this.carregarEstoque();
    this.lists.carregarAtivas().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => this.listasCarregando.set(false),
      error: () => {
        this.listasErro.set(true);
        this.listasCarregando.set(false);
      },
    });
  }

  protected firstName(name: string): string {
    return name.trim().split(/\s+/)[0] ?? name;
  }

  /* ---------- Formulário de item ---------- */

  /** Abre o formulário em modo cadastro. */
  protected abrirNovo(): void {
    this.itemEmEdicao.set(null);
    this.formAberto.set(true);
  }

  protected fecharForm(): void {
    this.formAberto.set(false);
    this.itemEmEdicao.set(null);
  }

  /**
   * O PantryForm já criou o item e o inseriu localmente em `pantry.items`.
   * Falta o resumo, que é a fonte dos contadores desta tela — e ele não é
   * atualizado por `criar()`, só por `resumo()`.
   *
   * Chamada sem filtro de propósito: a home mostra sempre o panorama completo.
   * Enquanto o modal está aberto a tela de despensa não está visível, então
   * sobrescrever o summary com o total global não atrapalha nenhum recorte
   * ativo lá.
   *
   * Não recebe o item como parâmetro: os contadores vêm do servidor, não do
   * objeto emitido. O que o usuário vê ao fechar o modal é o número do card
   * verde mudando.
   */
  protected aoSalvar(): void {
    this.formAberto.set(false);
    this.itemEmEdicao.set(null);

    this.carregarEstoque();
  }

  protected carregarEstoque(): void {
    this.estoqueErro.set(false);
    this.estoqueCarregando.set(true);
    this.pantry.resumo().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => this.estoqueCarregando.set(false),
      error: () => {
        this.estoqueErro.set(true);
        this.estoqueCarregando.set(false);
      },
    });
  }
}

function buildGreeting(): string {
  const hour = new Date().getHours();

  if (hour < 12) return 'Bom dia';
  if (hour < 18) return 'Boa tarde';
  return 'Boa noite';
}