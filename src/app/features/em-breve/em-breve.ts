import { Component, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';

/**
 * Placeholder das telas que ainda não existem (Receitas, Listas, Perfil).
 *
 * O rail e a bottom-nav já linkam para elas. Sem esta rota, o clique caía
 * no wildcard `**` e redirecionava para /inicio — o usuário tocava no menu
 * e voltava para a home sem entender por quê.
 *
 * O título vem de `data.titulo` na configuração da rota, para um componente
 * só servir às três telas. É lido no construtor, não em computed: cada rota
 * cria sua própria instância.
 */
@Component({
  selector: 'app-em-breve',
  imports: [RouterLink],
  template: `
    <main class="em-breve-page">
      <section class="page-head">
        <span class="eyebrow">✦ {{ titulo }}</span>
        <h1>{{ titulo }}</h1>
        <p>Esta tela ainda não foi construída.</p>
      </section>

      <div class="card em-breve-card">
        <h2>Em breve</h2>
        <p>
          O Estoque já está funcionando. Quando {{ titulo }} entrar no ar, ela
          aparece aqui e este link do menu passa a levar direto para ela.
        </p>
        <a class="button" routerLink="/estoque">Ir para o estoque</a>
      </div>
    </main>
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
      max-width: 100%;
    }

    .em-breve-page {
      width: min(100%, 1120px);
      margin: 0 auto;
      padding: 24px 16px 96px;
    }

    .em-breve-card {
      display: grid;
      justify-items: start;
      gap: 10px;
      padding: 28px 20px;
    }

    .em-breve-card h2 {
      margin: 0;
      font-family: var(--serif);
      font-size: 20px;
      font-weight: 600;
    }

    .em-breve-card p {
      max-width: 46ch;
      margin: 0 0 6px;
      color: var(--grafite-suave);
      font-size: 14px;
      line-height: 1.5;
    }

    /* O .button global nasce para <button>; no <a> precisa virar flex
       e perder o sublinhado. */
    .em-breve-card .button {
      display: inline-flex;
      min-height: 44px;
      align-items: center;
      justify-content: center;
      text-decoration: none;
    }

    @media (max-width: 639px) {
      .em-breve-page {
        padding-right: 12px;
        padding-left: 12px;
      }
    }

    @media (min-width: 1024px) {
      .em-breve-page {
        padding: 28px 32px 64px;
      }
    }
  `,
})
export class EmBreve {
  private readonly rota = inject(ActivatedRoute);

  protected readonly titulo: string =
    (this.rota.snapshot.data['titulo'] as string | undefined) ?? 'Em breve';
}