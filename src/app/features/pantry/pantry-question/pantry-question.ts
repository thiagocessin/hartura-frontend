import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';

import { PantryService, mensagemDeErro } from '../pantry.service';
import {
  LOCATION_LABEL,
  PantryItem,
  STATUS_LABEL,
  descreverPrevisao,
} from '../pantry.model';

/* Três por abertura. Quem abriu o app para outra coisa responde uma e sai;
   cinco seguidas viram pedágio na entrada. Quem quer mutirão usa o botão. */
const PERGUNTAS_POR_ABERTURA = 3;
const PERGUNTAS_EXTRAS = 5;

/* Tempo que a faixa de confirmação fica na tela antes de sumir. */
const DURACAO_CONFIRMACAO = 4000;

/**
 * Cartão de conferência de estoque da home.
 *
 * Uma pergunta por vez, com fila vinda de GET /api/pantry/review. A regra que
 * impede repetição não está aqui: o servidor não devolve item já confirmado
 * hoje, e cada resposta reancora confirmedAt. Um item por dia, no máximo.
 */
@Component({
  selector: 'app-pantry-question',
  imports: [RouterLink],
  templateUrl: './pantry-question.html',
  styleUrl: './pantry-question.scss',
})
export class PantryQuestion implements OnInit {
  private readonly pantry = inject(PantryService);

  protected readonly fila = signal<PantryItem[]>([]);
  protected readonly indice = signal(0);
  protected readonly respondidos = signal(0);
  protected readonly recolhido = signal(false);
  protected readonly enviando = signal(false);
  protected readonly aviso = signal('');
  protected readonly confirmacao = signal('');

  /* 'pronto' só depois da primeira resposta: sem skeleton, o bloco não reserva
     espaço que talvez nunca seja usado. 'falhou' não renderiza nada — a home
     não deve quebrar por causa de uma pergunta. */
  protected readonly estado = signal<'carregando' | 'pronto' | 'falhou'>('carregando');

  protected readonly rotuloStatus = STATUS_LABEL;

  private limparConfirmacao = 0;

  protected readonly atual = computed<PantryItem | null>(
    () => this.fila()[this.indice()] ?? null,
  );

  protected readonly posicao = computed(() => this.indice() + 1);
  protected readonly total = computed(() => this.fila().length);
  protected readonly pendentes = computed(() =>
    Math.max(this.total() - this.indice(), 0),
  );

  /**
   * A frase abaixo da pergunta.
   *
   * Com taxa calibrada (Fase 2) sai "Pela nossa conta, acaba em 2 dias".
   * Sem taxa, cai no texto por status — é o que existe hoje, porque
   * consumptionRate ainda é null em todo item.
   */
  /* ALTERADO: com SUFFICIENT na régua, "está acabando" deixou de servir como
     texto padrão para tudo que não é crítico. Item no mínimo agora diz que
     está no mínimo — e é o caso mais comum do cartão, já que é justamente
     ele o gatilho de compra.
     O ramo LOW fica até a migração: item ainda gravado com o status antigo
     pode chegar na fila e não deve cair em texto errado. */
  protected readonly explicacao = computed(() => {
    const item = this.atual();
    if (!item) return '';

    const previsao = descreverPrevisao(item, new Date());

    if (previsao?.rotulo) {
      return `Pela nossa conta, ${previsao.rotulo}.`;
    }

    const texto =
      item.status === 'CRITICAL'
        ? 'está abaixo do mínimo'
        : item.status === 'LOW'
          ? 'está acabando'
          : 'está no mínimo';

    return `Pela nossa conta, ${texto}.`;
  });

  /** "0,3 kg no estoque · mín 0,2 kg · Despensa" */
  protected readonly linhaDados = computed(() => {
    const item = this.atual();
    if (!item) return '';

    const partes = [`${this.comUnidade(item.quantity, item.unit)} no estoque`];

    if (Number(item.minQuantity ?? 0) > 0) {
      partes.push(`mín ${this.comUnidade(item.minQuantity, item.unit)}`);
    }

    partes.push(LOCATION_LABEL[item.location]);

    return partes.join(' · ');
  });

  ngOnInit(): void {
    this.buscar(PERGUNTAS_POR_ABERTURA);
  }

  /* ---------- Respostas ---------- */

  protected responderTem(): void {
    this.responder({ tem: true });
  }

  protected responderAcabou(): void {
    this.responder({ tem: false });
  }

  protected responderComQuantidade(valorTexto: string): void {
    const valor = Number(String(valorTexto ?? '').replace(',', '.'));

    /* Rejeita aqui e não no servidor: o usuário vê na hora, sem ida e volta. */
    if (!Number.isFinite(valor) || valor < 0) {
      this.aviso.set('Informe uma quantidade válida.');
      return;
    }

    this.responder({ quantity: valor });
  }

  /* ---------- Fila ---------- */

  protected deixarParaDepois(): void {
    if (this.pendentes() === 0) return;

    /* Não esconde: colapsa em uma faixa com o que ficou pendente. Voltar depois
       é um clique, e o convite continua visível. */
    this.recolhido.set(true);
  }

  protected retomar(): void {
    this.recolhido.set(false);
  }

  protected sugerirMais(): void {
    this.buscar(PERGUNTAS_EXTRAS, true);
  }

  /* ---------- Privados ---------- */

  private responder(resposta: { tem?: boolean; quantity?: number }): void {
    const item = this.atual();

    if (!item || this.enviando()) return;

    this.enviando.set(true);
    this.aviso.set('');

    this.pantry
      .confirmar(item.id, resposta)
      .pipe(finalize(() => this.enviando.set(false)))
      .subscribe({
        next: (atualizado) => {
          this.respondidos.update((n) => n + 1);
          this.anunciar(this.mensagem(item, atualizado));
          this.indice.update((i) => i + 1);

          /* O resumo alimenta os contadores da home e da despensa. "Acabou"
             muda status, então sem isto o card verde fica defasado. */
          this.pantry.resumo().subscribe({ error: () => {} });
        },
        error: (err) => this.aviso.set(mensagemDeErro(err)),
      });
  }

  private buscar(limite: number, acumular = false): void {
    if (!acumular) this.estado.set('carregando');

    this.pantry.revisao(limite).subscribe({
      next: (itens) => {
        if (acumular) {
          const conhecidos = new Set(this.fila().map((i) => i.id));
          const novos = itens.filter((i) => !conhecidos.has(i.id));

          if (novos.length === 0) {
            this.aviso.set('Nada novo para conferir agora.');
            return;
          }

          this.fila.update((atual) => [...atual, ...novos]);
          this.recolhido.set(false);
          this.aviso.set('');
          return;
        }

        this.fila.set(itens);
        this.indice.set(0);
        this.estado.set('pronto');
      },
      error: () => {
        if (!acumular) this.estado.set('falhou');
      },
    });
  }

  private anunciar(texto: string): void {
    this.confirmacao.set(texto);

    window.clearTimeout(this.limparConfirmacao);
    this.limparConfirmacao = window.setTimeout(
      () => this.confirmacao.set(''),
      DURACAO_CONFIRMACAO,
    );
  }

  private mensagem(anterior: PantryItem, atual: PantryItem): string {
    const quantidadeAtual = Number(atual.quantity ?? 0);

    if (quantidadeAtual === 0) {
      return `${anterior.name} saiu do estoque. Use Repor quando comprar.`;
    }

    if (quantidadeAtual !== Number(anterior.quantity ?? 0)) {
      return `${anterior.name}: agora ${this.comUnidade(quantidadeAtual, atual.unit)}.`;
    }

    return `${anterior.name}: contagem reiniciada.`;
  }

  private comUnidade(valor: number | null | undefined, unidade: string | null | undefined): string {
    const numero = new Intl.NumberFormat('pt-BR', {
      maximumFractionDigits: 2,
    }).format(Number(valor ?? 0));

    return unidade ? `${numero} ${unidade}` : `${numero} un`;
  }
}