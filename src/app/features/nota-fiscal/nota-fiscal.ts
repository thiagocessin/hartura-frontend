import { Component, ElementRef, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';

import { NotaFiscalService } from './nota-fiscal.service';
import { ScannerService } from './scanner';
import { ItemTela, dataCurta, moeda, quantidade, totalMarcado } from './nota-fiscal.model';

/**
 * Leitura de cupom fiscal pelo QR code.
 *
 * Dois estados numa tela só, de propósito: a câmera e a conferência são o
 * mesmo fluxo, e uma rota intermediária só acrescentaria um toque. A tela
 * troca de modo quando a leitura chega.
 */
@Component({
  selector: 'app-nota-fiscal',
  templateUrl: './nota-fiscal.html',
  styleUrl: './nota-fiscal.scss',
})
export class NotaFiscal implements OnInit {
  private readonly service = inject(NotaFiscalService);
  private readonly scanner = inject(ScannerService);
  private readonly router = inject(Router);

  @ViewChild('video') private video?: ElementRef<HTMLVideoElement>;

  /* ---------- Estado da tela ---------- */

  protected readonly leitura = this.service.leitura;
  protected readonly itens = this.service.itens;
  protected readonly lendo = this.service.lendo;
  protected readonly aplicando = this.service.aplicando;
  protected readonly erro = this.service.erro;
  protected readonly marcados = this.service.marcados;
  protected readonly total = this.service.total;
  protected readonly podeAplicar = this.service.podeAplicar;

  /** 'camera' | 'manual' | 'conferencia' | 'aplicada' */
  protected readonly modo = signal<'camera' | 'manual' | 'conferencia' | 'aplicada'>('camera');

  protected readonly cameraAtiva = signal(false);
  protected readonly cameraErro = signal('');
  protected readonly chaveDigitada = signal('');
  protected readonly aplicados = signal(0);

  /* Funções do model para o template. */
  protected readonly moeda = moeda;
  protected readonly quantidade = quantidade;
  protected readonly dataCurta = dataCurta;

  protected readonly totalEscolhido = computed(() => totalMarcado(this.itens()));

  private lacoLeitura = 0;

  ngOnInit(): void {
    // Se a pessoa já tinha lido uma nota e voltou para a tela, retoma nela.
    if (this.leitura()) {
      this.modo.set('conferencia');
    }
  }

  /* ---------- Câmera ---------- */

  protected async abrirCamera(): Promise<void> {
    this.cameraErro.set('');

    if (!this.scanner.disponivel()) {
      this.cameraErro.set(
        'A câmera não está disponível aqui. Você pode digitar a chave do cupom abaixo.',
      );
      return;
    }

    try {
      const elemento = this.video?.nativeElement;
      if (!elemento) return;

      await this.scanner.iniciar(elemento);
      this.cameraAtiva.set(true);
      this.agendarLeitura(elemento);
    } catch (erro) {
      this.cameraAtiva.set(false);
      this.cameraErro.set(
        (erro as Error)?.message === 'SEM_CAMERA'
          ? 'Não foi possível abrir a câmera. Digite a chave do cupom abaixo.'
          : 'Permissão da câmera negada. Você pode digitar a chave do cupom abaixo.',
      );
    }
  }

  protected fecharCamera(): void {
    cancelAnimationFrame(this.lacoLeitura);
    this.scanner.parar();
    this.cameraAtiva.set(false);
  }

  /**
   * Laço de leitura.
   *
   * requestAnimationFrame e não setInterval: só procura QR quando a tela está
   * desenhando, e para sozinho em aba oculta. Uma leitura a cada ~300ms evita
   * gastar bateria detectando o mesmo quadro 60 vezes por segundo.
   */
  private agendarLeitura(video: HTMLVideoElement): void {
    let ultima = 0;

    const passo = async (agora: number) => {
      if (!this.cameraAtiva()) return;

      if (agora - ultima > 300) {
        ultima = agora;

        try {
          const texto = await this.scanner.ler(video);

          if (texto) {
            this.fecharCamera();
            this.enviar(texto);
            return;
          }
        } catch {
          /* quadro ruim é esperado; segue tentando */
        }
      }

      this.lacoLeitura = requestAnimationFrame(passo);
    };

    this.lacoLeitura = requestAnimationFrame(passo);
  }

  /* ---------- Leitura ---------- */

  protected enviar(texto: string): void {
    this.service.ler(texto).subscribe({
      next: (leitura) => {
        /*
         * Nota já aplicada: o backend devolve jaAplicada e nenhum item. Ir para
         * a conferência com lista vazia faria a pessoa achar que a nota veio
         * sem itens — então mostramos o aviso e ficamos aqui.
         */
        if (leitura.jaAplicada) {
          this.erro.set('Esta nota já foi aplicada ao estoque desta casa.');
          return;
        }

        this.modo.set('conferencia');
      },
      error: () => {
        /* a mensagem já está em service.erro */
      },
    });
  }

  protected aoDigitarChave(event: Event): void {
    const valor = (event.target as HTMLInputElement).value;
    this.chaveDigitada.set(valor);
  }

  protected enviarChave(): void {
    const texto = this.chaveDigitada().trim();

    if (texto.length < 44) {
      this.erro.set('A chave do cupom tem 44 números.');
      return;
    }

    this.enviar(texto);
  }

  /* ---------- Conferência ---------- */

  protected alternar(index: number): void {
    this.service.alternar(index);
  }

  protected marcarTodos(): void {
    this.service.marcarTodos();
  }

  protected desmarcarTodos(): void {
    this.service.desmarcarTodos();
  }

  protected marcarPereciveis(): void {
    this.service.marcarPerceveis();
  }

  protected aplicar(): void {
    if (!this.podeAplicar()) return;

    this.service.aplicar().subscribe({
      next: (resultado) => {
        this.aplicados.set(resultado.itensAplicados);
        this.modo.set('aplicada');
      },
      error: () => {
        /* a mensagem já está em service.erro */
      },
    });
  }

  protected descartar(): void {
    this.service.descartar();
    this.chaveDigitada.set('');
    this.modo.set('camera');
  }

  protected irParaEstoque(): void {
    this.service.descartar();
    void this.router.navigate(['/estoque']);
  }

  protected lerOutra(): void {
    this.service.descartar();
    this.aplicados.set(0);
    this.modo.set('camera');
    void this.abrirCamera();
  }

  protected abrirManual(): void {
    this.fecharCamera();
    this.modo.set('manual');
  }

  protected fecharErro(): void {
    this.erro.set('');
  }

  /* ---------- Auxiliares ---------- */

  protected itemRisco(item: ItemTela): boolean {
    return !item.jaNoEstoque && item.marcado;
  }
}
