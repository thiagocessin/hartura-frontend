import { Component, ElementRef, OnInit, ViewChild, signal, inject } from '@angular/core';
import { Router } from '@angular/router';import { GOOGLE_CLIENT_ID } from '../../../core/app-config';
import { HttpErrorResponse } from '@angular/common/http';
import { finalize, switchMap } from 'rxjs';
import { AuthService } from '../../../core/auth.service';

interface GoogleCredentialResponse {
  credential: string;
}

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize(config: {
            client_id: string;
            callback: (response: GoogleCredentialResponse) => void;
          }): void;
          renderButton(
            element: HTMLElement,
            options: {
              theme: 'outline';
              size: 'large';
              text: 'signin_with';
              width: number;
            },
          ): void;
        };
      };
    };
  }
}

@Component({
  selector: 'app-login',
  templateUrl: './login.html',
  styleUrl: './login.scss',
})
export class Login implements OnInit {
  @ViewChild('googleButton', { static: true })
  private googleButton!: ElementRef<HTMLDivElement>;

  protected readonly message = signal('');
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly loading = signal(false);

  private login(idToken: string): void {
  if (this.loading()) return;

  this.loading.set(true);
  this.message.set('Entrando...');

  this.auth.loginWithGoogle(idToken).pipe(
    switchMap(() => this.auth.getMe()),
    finalize(() => this.loading.set(false)),
  ).subscribe({
    next: (user) => {
      this.message.set(`Login confirmado. Olá, ${user.name}!`);
      void this.router.navigate(['/inicio']);
    },
    error: (error: unknown) => {
      if (error instanceof HttpErrorResponse && error.status === 0) {
        this.message.set('Não foi possível conectar ao backend. Verifique a conexão e o CORS.');
      } else {
        this.message.set('Não foi possível concluir o login. Tente novamente.');
      }
    },
  });
}

  ngOnInit(): void {
    const googleId = window.google?.accounts.id;

    if (!googleId) {
      this.message.set('Não foi possível carregar o login do Google. Atualize a página.');
      return;
    }

    googleId.initialize({
      client_id: GOOGLE_CLIENT_ID,
      callback: (response) => {
        if (!response.credential) {
          this.message.set('Não foi possível obter a credencial do Google.');
          return;
        }

        this.login(response.credential);
      },
    });

    googleId.renderButton(this.googleButton.nativeElement, {
      theme: 'outline',
      size: 'large',
      text: 'signin_with',
      width: 200,
    });
  }
}