import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, tap, throwError } from 'rxjs';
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

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private tokens: AuthTokens | null = null;

  loginWithGoogle(idToken: string): Observable<AuthTokens> {
    return this.http
      .post<AuthTokens>(`${API_BASE_URL}/auth/google`, { idToken })
      .pipe(tap((tokens) => (this.tokens = tokens)));
  }

  hasSession(): boolean {
    return this.tokens !== null;
  }

  getMe(): Observable<UserProfile> {
    if (!this.tokens) {
      return throwError(() => new Error('Sessão não iniciada.'));
    }

    return this.http.get<UserProfile>(`${API_BASE_URL}/api/me`, {
      headers: { Authorization: `Bearer ${this.tokens.accessToken}` },
    });
  }

  logout(): Observable<void> {
    if (!this.tokens) {
      return throwError(() => new Error('Sessão não iniciada.'));
    }

    return this.http
      .post<void>(`${API_BASE_URL}/auth/logout`, {
        refreshToken: this.tokens.refreshToken,
      })
      .pipe(tap(() => (this.tokens = null)));
  }
}