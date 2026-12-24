import { Component, OnInit, inject, signal } from '@angular/core';

import { AuthService } from '../../core/auth.service';
import { mensagemDeErro } from '../pantry/pantry.service';
import {
  HouseholdInvite,
  HouseholdMember,
  HouseholdService,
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
  protected readonly invite = signal<HouseholdInvite | null>(null);
  protected readonly loading = signal(true);
  protected readonly creatingInvite = signal(false);
  protected readonly error = signal('');
  protected readonly feedback = signal('');
  protected readonly paraRemover = signal<string | null>(null);
  protected readonly removendo = signal<string | null>(null);

  ngOnInit(): void {
    this.loadProfile();
  }

  protected inviteUrl(): string {
    const current = this.invite();

    if (!current) return '';

    return `${location.origin}/convite#token=${encodeURIComponent(current.token)}`;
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

    protected souDono(): boolean {
    return this.members().some((m) => m.eu && m.dono);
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
        this.recarregarMembros();
      },
      error: (err) => {
        this.removendo.set(null);
        this.error.set(mensagemDeErro(err));
      },
    });
  }

  private recarregarMembros(): void {
    this.household.members().subscribe({
      next: (membros) => this.members.set(membros),
      error: (err) => this.error.set(mensagemDeErro(err)),
    });
  }

  private loadProfile(): void {
    this.loading.set(true);
    this.error.set('');

    this.auth.getMe().subscribe({
      next: () => {
        this.household.members().subscribe({
          next: (members) => {
            this.members.set(members);
            this.loading.set(false);
          },
          error: (err) => {
            this.loading.set(false);
            this.error.set(mensagemDeErro(err));
          },
        });
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(mensagemDeErro(err));
      },
    });
  }
}