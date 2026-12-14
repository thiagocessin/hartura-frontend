import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError } from 'rxjs';
import { API_BASE_URL } from './app-config';
import { AuthService } from './auth.service';
import { SessionService } from './session.service';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const session = inject(SessionService);

  /*
   * Login, refresh e logout ficam fora do ciclo. Sem essa guarda, um 401 no
   * próprio refresh entraria no tratamento, tentaria renovar de novo e
   * entraria em loop infinito.
   */
  if (req.url.startsWith(`${API_BASE_URL}/auth/`)) {
    return next(req);
  }

  const token = auth.accessToken();

  if (!token || !req.url.startsWith(API_BASE_URL)) {
    return next(req);
  }

  const comToken = (accessToken: string) =>
    req.clone({ setHeaders: { Authorization: `Bearer ${accessToken}` } });

  return next(comToken(token)).pipe(
    catchError((erro: HttpErrorResponse) => {
      if (erro.status !== 401) {
        return throwError(() => erro);
      }

      // 401: tenta renovar e repetir a requisição original, uma única vez.
      return auth.renovar().pipe(
        switchMap((tokens) => next(comToken(tokens.accessToken))),
        catchError((falha) => {
          // Renovação falhou ou o retry também deu 401: encerra a sessão.
          session.encerrar();
          return throwError(() => falha);
        }),
      );
    }),
  );
};