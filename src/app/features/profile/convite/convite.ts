import { Component, OnInit, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { AuthService } from '../../../core/auth.service';
import { mensagemDeErro } from '../../pantry/pantry.service';
import { HouseholdService } from '../household.service';

const CHAVE_CONVITE = 'hartura.convite';

@Component({
  selector: 'app-convite',
  imports: [RouterLink],
  templateUrl: './convite.html',
  styleUrl: './convite.scss',
})
export class Convite implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly household = inject(HouseholdService);
  private readonly router = inject(Router);

  protected readonly estado = signal<'carregando' | 'ok' | 'erro'>('carregando');
  protected readonly mensagem = signal('');

  ngOnInit(): void {
    const token = this.lerToken();

    if (!token) {
      this.falhar('Este link de convite é inválido.');
      return;
    }

    /* Sem sessão, guarda o token e manda para o login. Depois do login, a
       rota /convite lê o token de volta do sessionStorage. */
    if (!this.auth.hasSession()) {
      sessionStorage.setItem(CHAVE_CONVITE, token);
      this.router.navigate(['/login'], { queryParams: { redirect: '/convite' } });
      return;
    }

    this.household.join(token).subscribe({
      next: () => {
        sessionStorage.removeItem(CHAVE_CONVITE);
        history.replaceState(null, '', '/convite');
        this.estado.set('ok');
      },
      error: (err) => this.falhar(mensagemDeErro(err)),
    });
  }

  /** Lê o token do fragmento (#token=...) ou da sessão, se o login interrompeu o fluxo. */
  private lerToken(): string | null {
    const doFragmento = new URLSearchParams(window.location.hash.slice(1)).get('token');

    if (doFragmento) {
      sessionStorage.setItem(CHAVE_CONVITE, doFragmento);
      history.replaceState(null, '', '/convite');
      return doFragmento;
    }

    return sessionStorage.getItem(CHAVE_CONVITE);
  }

  private falhar(texto: string): void {
    sessionStorage.removeItem(CHAVE_CONVITE);
    this.mensagem.set(texto);
    this.estado.set('erro');
  }
}