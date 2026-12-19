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
      /* NOVO: a tela de listas existe.
         Aqui estava o EmBreve, que era o marcador de "tela ainda não escrita".
         O backend do módulo já estava pronto desde dezembro — faltava só a
         interface. O menu do shell não precisou de alteração: o item 'Listas'
         já apontava para /listas, e o destino é que levava ao placeholder. */
      {
        path: 'listas',
        loadComponent: () =>
          import('./features/list/lists').then((m) => m.Lists),
      },
      /* NOVO: as três telas do menu que ainda não existem.
         Sem elas, o clique caía no wildcard `**` e voltava para /inicio —
         o usuário tocava em "Receitas" e era jogado na home.
         Um componente só serve às duas restantes; o título vem de `data`. */
      {
        path: 'receitas',
        loadComponent: () =>
          import('./features/em-breve/em-breve').then((m) => m.EmBreve),
        data: { titulo: 'Receitas' },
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