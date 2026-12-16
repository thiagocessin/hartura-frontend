import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../core/auth.service';
import { PantryService } from '../../pantry/pantry.service';
/* NOVO (Fase 1.5): cartão de conferência de estoque. */
import { PantryQuestion } from '../../pantry/pantry-question/pantry-question';

@Component({
  selector: 'app-home',
  /* ALTERADO (Fase 1.5): PantryQuestion entrou em imports. */
  imports: [RouterLink, PantryQuestion],
  templateUrl: './home.html',
  styleUrl: './home.scss',
})
export class Home implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly pantry = inject(PantryService);

  protected readonly user = this.auth.user;
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly greeting = signal(buildGreeting());

  /* REMOVIDO: o signal `stock` com total 20 / ok 14 / low 4 / critical 2.
     Agora tudo vem do PantryService, que é a mesma fonte da tela de despensa. */

  protected readonly total = this.pantry.totalItens;
  protected readonly emDia = this.pantry.emDia;

  /* ALTERADO: `acabando` virou `suficiente`. Lê SUFFICIENT + LOW enquanto a
     migração não reescrever os documentos antigos. */
  protected readonly suficiente = this.pantry.suficiente;

  protected readonly criticos = this.pantry.criticos;
  protected readonly attention = this.pantry.precisamAtencao;
  protected readonly porLocal = this.pantry.porLocal;

  /* O summary é null até a primeira resposta. Sem esta guarda, a home
     mostraria "0 itens" por um instante antes do valor real chegar. */
  protected readonly estoquePronto = computed(
    () => this.pantry.summary() !== null,
  );

  protected readonly locaisComItens = computed(
    () => this.porLocal().filter((local) => local.total > 0).length,
  );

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
        `${suficiente} ${suficiente === 1 ? 'está no mínimo' : 'estão no mínimo'}`,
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
  }

  protected firstName(name: string): string {
    return name.trim().split(/\s+/)[0] ?? name;
  }

  /**
   * Só busca se o resumo ainda não estiver em memória.
   * A shell já pede o resumo ao entrar na área logada, então na prática
   * esta chamada não sai: a home reaproveita o que já está no signal.
   */
  private carregarEstoque(): void {
    if (this.pantry.summary()) return;

    this.pantry.resumo().subscribe({ error: () => {} });
  }
}

function buildGreeting(): string {
  const hour = new Date().getHours();

  if (hour < 12) return 'Bom dia';
  if (hour < 18) return 'Boa tarde';
  return 'Boa noite';
}