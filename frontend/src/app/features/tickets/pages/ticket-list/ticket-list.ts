import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject
} from '@angular/core';

import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';

import {
  catchError,
  map,
  Observable,
  of,
  startWith,
  Subject,
  switchMap
} from 'rxjs';

import { AuthService } from '../../../../core/services/auth.service';
import { TicketService } from '../../services/ticket.service';
import { canCreateTicket } from '../../ticket.permissions';

import type { TicketListItemDto } from '../../models/ticket.models';

type TicketListState =
  | { kind: 'loading' }
  | { kind: 'empty' }
  | { kind: 'error'; message: string }
  | { kind: 'success'; tickets: TicketListItemDto[] };

@Component({
  selector: 'app-ticket-list',
  standalone: true,
  imports: [RouterLink, DatePipe],
  templateUrl: './ticket-list.html',
  styleUrl: './ticket-list.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TicketList {

  private readonly ticketService = inject(TicketService);
  private readonly authService = inject(AuthService);

  private readonly reloadRequests = new Subject<void>();

  protected readonly canCreate = computed(() =>
    canCreateTicket(this.authService.userRole())
  );

  protected readonly state = toSignal(
    this.reloadRequests.pipe(
      startWith(void 0),
      switchMap(() => this.loadTickets())
    ),
    { requireSync: true }
  );

  protected reload(): void {
    this.reloadRequests.next();
  }

  private loadTickets(): Observable<TicketListState> {
    return this.ticketService.list().pipe(
      map(tickets => this.toListState(tickets)),

      catchError((error: unknown) =>
        of<TicketListState>({
          kind: 'error',
          message: this.getErrorMessage(error)
        })
      ),

      startWith({ kind: 'loading' } as const)
    );
  }

  private toListState(
    tickets: TicketListItemDto[]
  ): TicketListState {
    return tickets.length === 0
      ? { kind: 'empty' }
      : { kind: 'success', tickets };
  }

  private getErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      switch (error.status) {
        case 0:
          return 'Unable to connect to the server. Please check your connection.';

        case 401:
          return 'Your session has expired. Please sign in again.';

        case 403:
          return 'You do not have permission to view tickets.';
      }
    }

    return 'Unable to load tickets. Please try again.';
  }
}
