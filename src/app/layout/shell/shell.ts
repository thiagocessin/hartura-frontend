import { Component, inject, signal } from '@angular/core';
import {
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { finalize } from 'rxjs';
import { AuthService } from '../../core/auth.service';

export interface NavItem {
  path: string;
  label: string;
  icon: 'home' | 'box' | 'book' | 'list' | 'user';
}

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './shell.html',
  styleUrl: './shell.scss',
})
export class Shell {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly nav: NavItem[] = [
    { path: '/inicio', label: 'Início', icon: 'home' },
    { path: '/estoque', label: 'Estoque', icon: 'box' },
    { path: '/receitas', label: 'Receitas', icon: 'book' },
    { path: '/listas', label: 'Listas', icon: 'list' },
    { path: '/perfil', label: 'Perfil', icon: 'user' },
  ];

  // TODO: trocar por EstoqueService.total() quando a tela de estoque existir.
  // null = não mostra o badge no header mobile.
  protected readonly stockTotal = signal<number | null>(20);

  protected logout(): void {
    this.auth
      .logout()
      .pipe(finalize(() => void this.router.navigate(['/login'])))
      .subscribe({ error: () => {} });
  }
}