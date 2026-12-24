import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { API_BASE_URL } from '../../core/app-config';

export interface HouseholdMember {
  id: string;
  name: string;
  dono: boolean;
  eu: boolean;
}
export interface HouseholdInvite {
  token: string;
  expiraEm: string;
}

@Injectable({ providedIn: 'root' })
export class HouseholdService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_BASE_URL}/api/household`;

  members(): Observable<HouseholdMember[]> {
    return this.http.get<HouseholdMember[]>(`${this.baseUrl}/members`);
  }

  createInvite(): Observable<HouseholdInvite> {
    return this.http.post<HouseholdInvite>(`${this.baseUrl}/invites`, {});
  }

  join(token: string): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/join`, { token });
  }

   removeMember(id: string): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/members/${id}`);
  }
}