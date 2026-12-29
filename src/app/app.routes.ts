import { Routes } from '@angular/router';
import { authGuard } from './core/auth.guard';
import { Login } from './features/auth/login/login';
import { Shell } from './layout/shell/shell';

export const routes: Routes = [
  { path: '', redirectTo: 'login', pathMatch: 'full' },
  { path: 'login', component: Login },
   {
    path: 'convite',
    loadComponent: () =>
      import('./features/profile/convite/convite').then((m) => m.Convite),
  },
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

      // NOVO: leitura de cupom fiscal pelo QR code (NFC-e).
      // Fica na barra inferior, no centro, para ser o caminho mais curto
      // a partir de qualquer tela.
      {
        path: 'nota',
        loadComponent: () =>
          import('./features/nota-fiscal/nota-fiscal').then((m) => m.NotaFiscal),
      },

      {
        path: 'listas',
        loadComponent: () =>
          import('./features/list/lists').then((m) => m.Lists),
      },

      // NOVO: tela de edição da lista (renomear, adicionar e remover itens).
      // Acessada pelo botão "Editar" na tela de listas.
      {
        path: 'listas/:id',
        loadComponent: () =>
          import('./features/list/list-edit/list-edit').then((m) => m.ListEdit),
      },

      // NOVO: modo compra (marcar itens, finalizar compra).
      // Acessada pelo botão "Ir às compras" na tela de listas.
      {
        path: 'listas/:id/compras',
        loadComponent: () =>
          import('./features/list/list-shop/list-shop').then((m) => m.ListShop),
      },

      {
        path: 'receitas',
        loadComponent: () =>
          import('./features/em-breve/em-breve').then((m) => m.EmBreve),
        data: { titulo: 'Receitas' },
      },
       {
        path: 'perfil',
        loadComponent: () =>
          import('./features/profile/profile').then((m) => m.Profile),
      },
    ],
  },
  { path: '**', redirectTo: 'inicio' },
];
