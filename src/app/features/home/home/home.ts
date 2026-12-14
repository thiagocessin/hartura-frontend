import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { AuthService } from '../../../core/auth.service';
import { RouterLink } from '@angular/router';


interface StockSummary {
  total: number;
  ok: number;
  low: number;
  critical: number;
  locations: { name: string; total: number }[];
}

@Component({
  selector: 'app-home',
  imports: [RouterLink],
  templateUrl: './home.html',
  styleUrl: './home.scss',
})
export class Home implements OnInit {
  private readonly auth = inject(AuthService);

  protected readonly user = this.auth.user;
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly greeting = signal(buildGreeting());

  // NOVO: antes era um objeto fixo; agora é signal para poder reagir a dados reais
  // TODO: trocar pelo retorno de um EstoqueService quando a tela de estoque existir
  protected readonly stock = signal<StockSummary>({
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
  });

  // NOVO: "6 itens precisam de atenção" era texto fixo no HTML; agora é calculado
  protected readonly attention = computed(() => {
    const stock = this.stock();
    return stock.low + stock.critical;
  });

  // NOVO: as larguras da barra eram 70% / 20% / 10% no CSS; agora vêm dos dados
  protected readonly segments = computed(() => {
    const stock = this.stock();
    const total = Math.max(stock.total, 1); // evita divisão por zero

    return {
      ok: (stock.ok / total) * 100,
      low: (stock.low / total) * 100,
      critical: (stock.critical / total) * 100,
    };
  });

  // NOVO: "2 itens estão críticos e 4 estão acabando" era texto fixo; agora é frase montada
  // com plural correto para 1 item
  protected readonly alertText = computed(() => {
    const stock = this.stock();
    const criticos =
      stock.critical === 1 ? 'item está crítico' : 'itens estão críticos';
    const acabando = stock.low === 1 ? 'está acabando' : 'estão acabando';

    return `${stock.critical} ${criticos} e ${stock.low} ${acabando}.`;
  });

  // ALTERADO: antes sempre chamava getMe(); agora só chama se o perfil ainda não estiver
  // carregado, aproveitando o cache do AuthService e evitando request redundante
  ngOnInit(): void {
    if (this.auth.user()) {
      this.loading.set(false);
      return;
    }

    this.auth.getMe().subscribe({
      next: () => this.loading.set(false),
      error: () => {
        this.error.set('Não foi possível carregar seus dados.');
        this.loading.set(false);
      },
    });
  }

  // NOVO: extrai o primeiro nome de forma segura
  // (antes era `profile.name.split(' ')[0]` direto no template)
  protected firstName(name: string): string {
    return name.trim().split(/\s+/)[0] ?? name;
  }
}

// ALTERADO: era método privado da classe; virou função pura fora da classe
function buildGreeting(): string {
  const hour = new Date().getHours();

  if (hour < 12) return 'Bom dia';
  if (hour < 18) return 'Boa tarde';
  return 'Boa noite';
}