import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

import { environment } from '../../../../environments/environment';

import type {
  TicketListItemDto,
  TicketDetailDto,
  CreateTicketRequestDto,
  UpdateTicketRequestDto,
  HandoverTicketRequestDto,
  TicketHandoverDto,
  TicketAuditEventDto,
  LookupsResponseDto,
  AssigneeLookupItemDto
} from '../models/ticket.models';

@Injectable({
  providedIn: 'root'
})
export class TicketService {
  private readonly http = inject(HttpClient);

  private readonly ticketsUrl = `${environment.apiUrl}/tickets`;
  private readonly lookupsUrl = `${environment.apiUrl}/lookups`;

  list(): Observable<TicketListItemDto[]> {
    return this.http.get<TicketListItemDto[]>(
      this.ticketsUrl
    );
  }

  getById(id: number): Observable<TicketDetailDto> {
    return this.http.get<TicketDetailDto>(
      `${this.ticketsUrl}/${id}`
    );
  }

  create(
    payload: CreateTicketRequestDto
  ): Observable<TicketDetailDto> {
    return this.http.post<TicketDetailDto>(
      this.ticketsUrl,
      payload
    );
  }

  update(
    id: number,
    payload: UpdateTicketRequestDto
  ): Observable<TicketDetailDto> {
    return this.http.patch<TicketDetailDto>(
      `${this.ticketsUrl}/${id}`,
      payload
    );
  }

  handover(
    id: number,
    payload: HandoverTicketRequestDto
  ): Observable<TicketHandoverDto> {
    return this.http.post<TicketHandoverDto>(
      `${this.ticketsUrl}/${id}/handover`,
      payload
    );
  }

  getTimeline(id: number): Observable<TicketAuditEventDto[]> {
    return this.http.get<TicketAuditEventDto[]>(
      `${this.ticketsUrl}/${id}/timeline`
    );
  }

  getLookups(): Observable<LookupsResponseDto> {
    return this.http.get<LookupsResponseDto>(
      this.lookupsUrl
    );
  }

  getAssignees(): Observable<AssigneeLookupItemDto[]> {
    return this.http.get<AssigneeLookupItemDto[]>(
      `${this.lookupsUrl}/assignees`
    );
  }
}
