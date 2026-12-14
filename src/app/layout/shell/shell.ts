import { Component, computed, inject } from '@angular/core';
import {
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { finalize } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { PantryService } from '../../features/pantry/pantry.service';
import { SessionService } from '../../core/session.service';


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
 private readonly pantry = inject(PantryService); // se ainda não adicionou
  private readonly session = inject(SessionService);
  

  protected readonly nav: NavItem[] = [
    { path: '/inicio', label: 'Início', icon: 'home' },
    { path: '/estoque', label: 'Estoque', icon: 'box' },
    { path: '/receitas', label: 'Receitas', icon: 'book' },
    { path: '/listas', label: 'Listas', icon: 'list' },
    { path: '/perfil', label: 'Perfil', icon: 'user' },
  ];

  constructor() {
    this.pantry.resumo().subscribe({ error: () => {} });
  }

  protected readonly stockTotal = computed(
    () => this.pantry.summary()?.total ?? null,
  );
  protected logout(): void {
    this.auth
      .logout()
      .pipe(
        finalize(() => {
          this.session.limparEstado();
          void this.router.navigate(['/login']);
        }),
      )
      .subscribe({ error: () => {} });
  }
}