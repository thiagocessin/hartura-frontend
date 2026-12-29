import { Injectable } from '@angular/core';

/**
 * Leitura do QR code pela câmera.
 *
 * Usa BarcodeDetector, que é nativo do Chrome/Android — o alvo do projeto,
 * que é Angular + Capacitor. Não adiciona biblioteca de terceiro: a única
 * alternativa madura exigiria ~300 kB de WASM para um caso que a plataforma
 * resolve.
 *
 * O tipo de retorno de `ler` é o texto bruto do QR. Nada aqui interpreta o
 * conteúdo — quem valida é o backend, que é onde a regra vive.
 */

/** BarcodeDetector ainda não está na tipagem do TypeScript. */
interface DetectorQr {
  detect(fonte: CanvasImageSource): Promise<{ rawValue: string }[]>;
}

type ConstrutorDetector = new (opcoes: { formats: string[] }) => DetectorQr;

@Injectable({ providedIn: 'root' })
export class ScannerService {
  /** Stream ativo da câmera, para poder desligar a luz e liberar o aparelho. */
  private stream: MediaStream | null = null;
  private detector: DetectorQr | null = null;

  /**
   * A câmera só existe em HTTPS ou localhost. Fora disso o navegador recusa
   * sem nem perguntar, e a mensagem dele ("NotFoundError") não ajuda o
   * usuário — por isso a checagem aqui.
   */
  disponivel(): boolean {
    const seguro = window.isSecureContext;
    const temCamera = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

    return seguro && temCamera;
  }

  suportaDeteccao(): boolean {
    const globo = window as unknown as { BarcodeDetector?: ConstrutorDetector };
    return typeof globo.BarcodeDetector === 'function';
  }

  async iniciar(video: HTMLVideoElement): Promise<void> {
    if (!this.disponivel()) {
      throw new Error('SEM_CAMERA');
    }

    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' },
      audio: false,
    });

    video.srcObject = this.stream;
    video.setAttribute('playsinline', 'true');
    await video.play();

    const globo = window as unknown as { BarcodeDetector?: ConstrutorDetector };

    if (globo.BarcodeDetector) {
      this.detector = new globo.BarcodeDetector({ formats: ['qr_code'] });
    }
  }

  /**
   * Uma tentativa de leitura. Devolve null quando o quadro atual não tem QR —
   * que é o caso normal, não um erro: é esperado enquanto a pessoa enquadra.
   */
  async ler(video: HTMLVideoElement): Promise<string | null> {
    if (!this.detector || video.readyState < 2) {
      return null;
    }

    const codigos = await this.detector.detect(video);
    return codigos.length > 0 ? codigos[0].rawValue : null;
  }

  parar(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.detector = null;
  }
}
