import { Component, OnInit, computed, inject, signal } from '@angular/core';

import { ListService } from './list.service';
import {
  CompleteListResponse,
  LIST_TYPE_BADGE,
  LIST_TYPE_LABEL,
  LIST_TYPES,
  ListItem,
  ListType,
  ShoppingList,
  contarMarcados,
  formatarData,
  formatarMoeda,
  progresso,
  totalDoItem,
} from './list.model';
import { mensagemDeErro } from '../pantry/pantry.service';

@Component({
  selector: 'app-lists',
  templateUrl: './lists.html',
  styleUrl: './lists.scss',
})
export class Lists implements OnInit {
  private readonly lists = inject(ListService);

  /* Estado das duas seções, direto do service. */
  protected readonly ativas = this.lists.ativas;
  protected readonly historico = this.lists.historico;
  protected readonly totalHistorico = this.lists.totalHistorico;
  protected readonly loading = this.lists.loading;
  protected readonly error = this.lists.error;
  protected readonly emAndamento = this.lists.emAndamento;
  protected readonly gastoHistorico = this.lists.gastoHistorico;

  /* Rótulos e funções do model, expostos para o template. */
  protected readonly rotuloTipo = LIST_TYPE_LABEL;
  protected readonly badgeTipo = LIST_TYPE_BADGE;
  protected readonly tipos = LIST_TYPES;
  protected readonly progresso = progresso;
  protected readonly contarMarcados = contarMarcados;
  protected readonly formatarMoeda = formatarMoeda;
  protected readonly formatarData = formatarData;
  protected readonly totalDoItem = totalDoItem;

  /* ---------- Feedback ---------- */

  protected readonly aviso = signal('');
  protected readonly erroAcao = signal('');

  /* ---------- Nova lista ---------- */

  protected readonly novaAberta = signal(false);
  protected readonly criando = signal(false);
  protected readonly novoNome = signal('');
  protected readonly novoTipo = signal<ListType>('WEEKLY');

  /* ---------- Item em edição ---------- */

  /* Uma lista por vez com o painel aberto. Permitir vários abertos ao mesmo
     tempo numa tela de celular empurraria o resto para fora da vista. */
  protected readonly listaComPainel = signal<string | null>(null);
  protected readonly salvandoItem = signal(false);
  protected readonly itemNome = signal('');
  protected readonly itemQtd = signal('1');
  protected readonly itemUnidade = signal('un');

  /* ---------- Conclusão ---------- */

  protected readonly concluindo = signal<string | null>(null);
  protected readonly resumo = signal<CompleteListResponse | null>(null);

  /* ---------- Histórico ---------- */

  protected readonly carregandoMais = signal(false);
  protected readonly paginaHistorico = signal(0);

  protected readonly temMaisHistorico = computed(
    () => this.historico().length < this.totalHistorico(),
  );

  protected readonly vazio = computed(
    () => this.lists.carregado() && this.ativas().length === 0,
  );

  ngOnInit(): void {
    this.recarregarTudo();
  }

  /* ---------- Ações de lista ---------- */

  protected abrirNova(): void {
    this.aviso.set('');
    this.erroAcao.set('');
    this.novoNome.set('');
    this.novoTipo.set('WEEKLY');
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

  protected criar(): void {
    if (this.criando()) return;

    const nome = this.novoNome().trim();

    if (!nome) {
      this.erroAcao.set('Dê um nome à lista.');
      return;
    }

    this.criando.set(true);
    this.erroAcao.set('');

    this.lists.criar({ name: nome, type: this.novoTipo() }).subscribe({
      next: (lista) => {
        this.criando.set(false);
        this.novaAberta.set(false);
        this.aviso.set(`"${lista.name}" foi criada.`);
      },
      error: (err) => {
        this.criando.set(false);
        this.erroAcao.set(mensagemDeErro(err));
      },
    });
  }

  /** Marca ou desmarca. O objeto devolvido é a lista inteira, já atualizada. */
  protected alternarItem(lista: ShoppingList, item: ListItem): void {
    this.erroAcao.set('');

    this.lists
      .atualizarItem(lista.id, item.id, { checked: !item.checked })
      .subscribe({
        error: (err) => this.erroAcao.set(mensagemDeErro(err)),
      });
  }

  protected removerItem(lista: ShoppingList, item: ListItem): void {
    this.erroAcao.set('');

    this.lists.removerItem(lista.id, item.id).subscribe({
      next: () => this.aviso.set(`${item.name} saiu da lista.`),
      error: (err) => this.erroAcao.set(mensagemDeErro(err)),
    });
  }

  /* ---------- Painel de item ---------- */

  protected abrirPainel(lista: ShoppingList): void {
    this.listaComPainel.set(lista.id);
    this.itemNome.set('');
    this.itemQtd.set('1');
    this.itemUnidade.set('un');
    this.erroAcao.set('');
  }

  protected fecharPainel(): void {
    if (this.salvandoItem()) return;

    this.listaComPainel.set(null);
  }

  protected aoDigitarItem(campo: 'nome' | 'qtd' | 'unidade', event: Event): void {
    const valor = (event.target as HTMLInputElement).value;

    if (campo === 'nome') this.itemNome.set(valor);
    if (campo === 'qtd') this.itemQtd.set(valor);
    if (campo === 'unidade') this.itemUnidade.set(valor);
  }

  protected adicionarItem(lista: ShoppingList): void {
    if (this.salvandoItem()) return;

    const nome = this.itemNome().trim();

    if (!nome) {
      this.erroAcao.set('Informe o nome do item.');
      return;
    }

    /* Vírgula decimal, como o usuário brasileiro digita. */
    const quantidade = Number(this.itemQtd().replace(',', '.'));

    if (!Number.isFinite(quantidade) || quantidade <= 0) {
      this.erroAcao.set('A quantidade precisa ser maior que zero.');
      return;
    }

    this.salvandoItem.set(true);
    this.erroAcao.set('');

    this.lists
      .adicionarItem(lista.id, {
        name: nome,
        quantity: quantidade,
        unit: this.itemUnidade().trim() || 'un',
      })
      .subscribe({
        next: () => {
          this.salvandoItem.set(false);
          /* O painel continua aberto: quem está montando a lista adiciona
             vários itens seguidos, e fechar a cada um obrigaria a reabrir. */
          this.itemNome.set('');
          this.itemQtd.set('1');
        },
        error: (err) => {
          this.salvandoItem.set(false);
          this.erroAcao.set(mensagemDeErro(err));
        },
      });
  }

  /* ---------- Conclusão ---------- */

  /**
   * Conclui a lista. O backend aplica os itens marcados na despensa e, para
   * tipos recorrentes, cria a próxima lista — `nextListId` volta preenchido.
   *
   * Depois de concluir, recarrego tudo: a lista sai das ativas, entra no
   * histórico e a próxima (se houver) aparece no topo.
   */
  protected concluir(lista: ShoppingList): void {
    if (this.concluindo()) return;

    this.concluindo.set(lista.id);
    this.erroAcao.set('');

    this.lists.concluir(lista.id).subscribe({
      next: (resposta) => {
        this.concluindo.set(null);
        this.resumo.set(resposta);
        this.recarregarTudo();
      },
      error: (err) => {
        this.concluindo.set(null);
        this.erroAcao.set(mensagemDeErro(err));
      },
    });
  }

  protected fecharResumo(): void {
    this.resumo.set(null);
  }

  /* ---------- Histórico ---------- */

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

  /* ---------- Privados ---------- */

  private recarregarTudo(): void {
    this.paginaHistorico.set(0);

    this.lists.carregarTudo().subscribe({ error: () => {} });
  }
}