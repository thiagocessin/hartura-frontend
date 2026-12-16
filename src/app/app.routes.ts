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
      /* NOVO: as três telas do menu que ainda não existem.
         Sem elas, o clique caía no wildcard `**` e voltava para /inicio —
         o usuário tocava em "Receitas" e era jogado na home.
         Um componente só serve às três; o título vem de `data`. */
      {
        path: 'receitas',
        loadComponent: () =>
          import('./features/em-breve/em-breve').then((m) => m.EmBreve),
        data: { titulo: 'Receitas' },
      },
      {
        path: 'listas',
        loadComponent: () =>
          import('./features/em-breve/em-breve').then((m) => m.EmBreve),
        data: { titulo: 'Listas' },
      },
      {
        path: 'perfil',
        loadComponent: () =>
          import('./features/em-breve/em-breve').then((m) => m.EmBreve),
        data: { titulo: 'Perfil' },
      },
    ],
  },
  { path: '**', redirectTo: 'inicio' },
];