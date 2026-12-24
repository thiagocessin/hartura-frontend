import { Component, OnInit, inject, signal } from '@angular/core';
import { forkJoin } from 'rxjs';

import { AuthService } from '../../core/auth.service';
import { mensagemDeErro } from '../pantry/pantry.service';
import {
  EmailInvite,
  HouseholdInvite,
  HouseholdMember,
  HouseholdService,
  PendingInvite,
} from './household.service';

@Component({
  selector: 'app-profile',
  templateUrl: './profile.html',
  styleUrl: './profile.scss',
})
export class Profile implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly household = inject(HouseholdService);

  protected readonly user = this.auth.user;
  protected readonly members = signal<HouseholdMember[]>([]);
  protected readonly pendingInvites = signal<PendingInvite[]>([]);
  protected readonly invite = signal<HouseholdInvite | null>(null);
  protected readonly emailConvite = signal('');
  protected readonly loading = signal(true);
  protected readonly creatingInvite = signal(false);
  protected readonly sendingEmailInvite = signal(false);
  protected readonly respondendoConvite = signal<string | null>(null);
  protected readonly paraRemover = signal<string | null>(null);
  protected readonly removendo = signal<string | null>(null);
  protected readonly error = signal('');
  protected readonly feedback = signal('');

  ngOnInit(): void {
    this.loadProfile();
  }

  protected souDono(): boolean {
    return this.members().some((m) => m.eu && m.dono);
  }

  protected inviteUrl(): string {
    const current = this.invite();

    if (!current) return '';

    return `${location.origin}/convite#token=${encodeURIComponent(current.token)}`;
  }

  protected onEmailInput(event: Event): void {
    this.emailConvite.set((event.target as HTMLInputElement).value);
  }

  protected enviarConviteEmail(): void {
    if (this.sendingEmailInvite()) return;

    const email = this.emailConvite().trim();
    if (!email) {
      this.error.set('Informe o e-mail da pessoa.');
      return;
    }

    this.sendingEmailInvite.set(true);
    this.error.set('');
    this.feedback.set('');

    this.household.inviteByEmail(email).subscribe({
      next: (convite: EmailInvite) => {
        this.sendingEmailInvite.set(false);
        this.emailConvite.set('');
        this.feedback.set(`Convite enviado para ${convite.email}. A pessoa verá no perfil dela.`);
      },
      error: (err) => {
        this.sendingEmailInvite.set(false);
        this.error.set(mensagemDeErro(err));
      },
    });
  }

  protected aceitarConvite(convite: PendingInvite): void {
    if (this.respondendoConvite()) return;

    this.respondendoConvite.set(convite.id);
    this.error.set('');
    this.feedback.set('');

    this.household.acceptInvite(convite.id).subscribe({
      next: () => {
        this.respondendoConvite.set(null);
        this.feedback.set(`Você entrou na casa de ${convite.nomeDaCasa}.`);
        this.carregarCasa();
      },
      error: (err) => {
        this.respondendoConvite.set(null);
        this.error.set(mensagemDeErro(err));
        this.carregarCasa();
      },
    });
  }

  protected recusarConvite(convite: PendingInvite): void {
    if (this.respondendoConvite()) return;

    this.respondendoConvite.set(convite.id);
    this.error.set('');
    this.feedback.set('');

    this.household.declineInvite(convite.id).subscribe({
      next: () => {
        this.respondendoConvite.set(null);
        this.feedback.set('Convite recusado.');
        this.carregarCasa();
      },
      error: (err) => {
        this.respondendoConvite.set(null);
        this.error.set(mensagemDeErro(err));
      },
    });
  }

  protected createInvite(): void {
    if (this.creatingInvite()) return;

    this.creatingInvite.set(true);
    this.error.set('');
    this.feedback.set('');

    this.household.createInvite().subscribe({
      next: (invite) => {
        this.invite.set(invite);
        this.creatingInvite.set(false);
      },
      error: (err) => {
        this.creatingInvite.set(false);
        this.error.set(mensagemDeErro(err));
      },
    });
  }

  protected async copyInvite(): Promise<void> {
    const url = this.inviteUrl();

    if (!url) return;

    try {
      await navigator.clipboard.writeText(url);
      this.feedback.set('Link copiado.');
    } catch {
      this.error.set('Não foi possível copiar o link automaticamente.');
    }
  }

  protected shareInvite(): void {
    const url = this.inviteUrl();

    if (!url) return;

    const message = `Entre na minha casa no Hartura: ${url}`;
    const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(message)}`;

    window.open(whatsappUrl, '_blank', 'noopener,noreferrer');
  }

  protected pedirRemocao(id: string): void {
    this.error.set('');
    this.feedback.set('');
    this.paraRemover.set(id);
  }

  protected cancelarRemocao(): void {
    this.paraRemover.set(null);
  }

  protected confirmarRemocao(membro: HouseholdMember): void {
    if (this.removendo()) return;

    this.removendo.set(membro.id);
    this.error.set('');
    this.feedback.set('');

    this.household.removeMember(membro.id).subscribe({
      next: () => {
        this.removendo.set(null);
        this.paraRemover.set(null);
        this.feedback.set(`${membro.name} foi removido da casa.`);
        this.carregarCasa();
      },
      error: (err) => {
        this.removendo.set(null);
        this.error.set(mensagemDeErro(err));
      },
    });
  }

  private loadProfile(): void {
    this.loading.set(true);
    this.error.set('');

    this.auth.getMe().subscribe({
      next: () => this.carregarCasa(() => this.loading.set(false)),
      error: (err) => {
        this.loading.set(false);
        this.error.set(mensagemDeErro(err));
      },
    });
  }

  private carregarCasa(aoFinal?: () => void): void {
    forkJoin({
      members: this.household.members(),
      pendentes: this.household.pendingInvites(),
    }).subscribe({
      next: ({ members, pendentes }) => {
        this.members.set(members);
        this.pendingInvites.set(pendentes);
        aoFinal?.();
      },
      error: (err) => {
        aoFinal?.();
        this.error.set(mensagemDeErro(err));
      },
    });
  }
}