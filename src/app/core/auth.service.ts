import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, finalize, of, shareReplay, tap, throwError } from 'rxjs';
import { API_BASE_URL } from './app-config';

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
}

const STORAGE_KEY = 'hartura.session';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);

  private readonly tokens = signal<AuthTokens | null>(readSession());

  /* NOVO: guarda a renovação em andamento para que 401 simultâneos
     compartilhem uma única requisição. */
  private renovando: Observable<AuthTokens> | null = null;

  readonly user = signal<UserProfile | null>(null);
  readonly isAuthenticated = computed(() => this.tokens() !== null);
  readonly accessToken = computed(() => this.tokens()?.accessToken ?? null);

  loginWithGoogle(idToken: string): Observable<AuthTokens> {
    return this.http
      .post<AuthTokens>(`${API_BASE_URL}/auth/google`, { idToken })
      .pipe(tap((tokens) => this.persist(tokens)));
  }

  hasSession(): boolean {
    return this.tokens() !== null;
  }

  getMe(): Observable<UserProfile> {
    return this.http
      .get<UserProfile>(`${API_BASE_URL}/api/me`)
      .pipe(tap((profile) => this.user.set(profile)));
  }

  /**
   * NOVO: troca o refresh token por um par novo.
   * O shareReplay é o que impede a renovação dupla: a primeira chamada cria
   * a requisição, as seguintes (que chegam no mesmo tick) se penduram nela.
   * O finalize anula `renovando` para que um 401 futuro dispare uma nova.
   */
  renovar(): Observable<AuthTokens> {
    if (this.renovando) return this.renovando;

    const atual = this.tokens();

    if (!atual) {
      return throwError(() => new Error('Sem sessão para renovar.'));
    }

    this.renovando = this.http
      .post<AuthTokens>(`${API_BASE_URL}/auth/refresh`, {
        refreshToken: atual.refreshToken,
      })
      .pipe(
        tap((tokens) => this.persist(tokens)),
        finalize(() => {
          this.renovando = null;
        }),
        shareReplay({ bufferSize: 1, refCount: true }),
      );

    return this.renovando;
  }

  logout(): Observable<void> {
    const current = this.tokens();

    if (!current) {
      this.clearSession();
      return of(void 0);
    }

    return this.http
      .post<void>(`${API_BASE_URL}/auth/logout`, {
        refreshToken: current.refreshToken,
      })
      .pipe(finalize(() => this.clearSession()));
  }

  /** ALTERADO: era `private clear()`. O SessionService também precisa limpar. */
  clearSession(): void {
    this.tokens.set(null);
    this.user.set(null);
    this.renovando = null;

    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignorado
    }
  }

  private persist(tokens: AuthTokens): void {
    this.tokens.set(tokens);

    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(tokens));
    } catch {
      // storage indisponível (modo privado): segue apenas em memória
    }
  }
}

function readSession(): AuthTokens | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Partial<AuthTokens>;

    return parsed.accessToken && parsed.refreshToken
      ? { accessToken: parsed.accessToken, refreshToken: parsed.refreshToken }
      : null;
  } catch {
    return null;
  }
}