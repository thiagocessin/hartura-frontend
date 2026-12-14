import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from './auth.service';

type ResetFn = () => void;

/**
 * Centraliza o encerramento de sessão. Sem isso, cada lugar que detecta 401
 * inventa seu próprio redirect — e a despensa dispara duas requisições,
 * o que resultaria em dois navigate.
 */
@Injectable({ providedIn: 'root' })
export class SessionService {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  private readonly resetters = new Set<ResetFn>();
  private encerrando = false;

  /**
   * Serviços com estado em memória se registram aqui, uma única vez.
   * O callback NÃO é removido após rodar: o serviço continua vivo e precisa
   * ser zerado de novo no próximo logout.
   */
  registrarReset(fn: ResetFn): void {
    this.resetters.add(fn);
  }

  /** Zera o estado da sessão sem navegar. Usado no logout explícito. */
  limparEstado(): void {
    this.resetters.forEach((fn) => {
      try {
        fn();
      } catch {
        // um reset com defeito não deve impedir os outros
      }
    });

    this.auth.clearSession();
  }

  /** Sessão expirada: limpa o estado e leva para o login guardando a rota. */
  encerrar(): void {
    if (this.encerrando) return;

    this.encerrando = true;

    const origem = this.router.url;

    this.limparEstado();

    if (origem.startsWith('/login')) {
      this.encerrando = false;
      return;
    }

    void this.router
      .navigate(['/login'], {
        queryParams: { redirect: origem },
        replaceUrl: true,
      })
      .finally(() => {
        this.encerrando = false;
      });
  }
}