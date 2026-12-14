import { Routes } from '@angular/router';
import { authGuard } from './core/auth.guard';
import { Login } from './features/auth/login/login';
import { Shell } from './layout/shell/shell';

export const routes: Routes = [
  { path: '', redirectTo: 'login', pathMatch: 'full' },
  { path: 'login', component: Login },
  {
    path: '',
    component: Shell,
    canActivate: [authGuard],
    children: [
      {
        path: 'inicio',
        loadComponent: () =>
          import('./features/home/home/home').then((m) => m.Home),
      },
      {
        path: 'estoque',
        loadComponent: () =>
          import('./features/pantry/pantry').then((m) => m.Pantry),
      },
    ],
  },
  { path: '**', redirectTo: 'inicio' },
];