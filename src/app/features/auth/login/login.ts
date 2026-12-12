import { Component, ElementRef, OnInit, ViewChild, signal } from '@angular/core';
import { GOOGLE_CLIENT_ID } from '../../../core/app-config';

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

        this.message.set('Conta selecionada. Vamos conectar ao backend na próxima etapa.');
      },
    });

    googleId.renderButton(this.googleButton.nativeElement, {
      theme: 'outline',
      size: 'large',
      text: 'signin_with',
    });
  }
}