import { Component, OnInit, inject, signal } from '@angular/core';
import { AuthService, UserProfile } from '../../../core/auth.service';

@Component({
  imports: [],
  selector: 'app-home',
  styleUrl: './home.scss',
  templateUrl: './home.html',
})
export class Home implements OnInit {
  private readonly auth = inject(AuthService);

  protected readonly user = signal<UserProfile | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly greeting = signal(this.getGreeting());

  protected readonly stock = {
  total: 20,
  ok: 14,
  low: 4,
  critical: 2,
  locations: [
    { name: 'Geladeira', total: 8 },
    { name: 'Freezer', total: 2 },
    { name: 'Despensa', total: 6 },
    { name: 'Higiene', total: 4 },
  ],
};

  ngOnInit(): void {
    this.auth.getMe().subscribe({
      next: (user) => {
        this.user.set(user);
        this.loading.set(false);
      },
      error: () => {
        this.error.set('Não foi possível carregar seus dados.');
        this.loading.set(false);
      },
    });
  }

  private getGreeting(): string {
    const hour = new Date().getHours();

    if (hour < 12) return 'Bom dia';
    if (hour < 18) return 'Boa tarde';
    return 'Boa noite';
  }
}