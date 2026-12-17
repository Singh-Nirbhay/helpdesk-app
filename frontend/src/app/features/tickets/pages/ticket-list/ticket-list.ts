import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject
} from '@angular/core';

import {
  isGlobalHttpError,
  parseApiError
} from '../../../../core/utils/api-error.utils';
import { RevealNoticeDirective } from '../../../../shared/directives/reveal-notice.directive';
import { DatePipe } from '@angular/common';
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

type TicketListFailureState =
  | { kind: 'unavailable' }
  | { kind: 'error'; message: string };

type TicketListState =
  | { kind: 'loading' }
  | { kind: 'empty' }
  | { kind: 'success'; tickets: TicketListItemDto[] }
  | TicketListFailureState;

@Component({
  selector: 'app-ticket-list',
  standalone: true,
  imports: [
  RouterLink,
  DatePipe,
  RevealNoticeDirective
],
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
        of(this.getLoadFailure(error))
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

  private getLoadFailure(
    error: unknown
  ): TicketListFailureState {
    if (isGlobalHttpError(error)) {
      return { kind: 'unavailable' };
    }

    const parsed = parseApiError(error);

    switch (parsed.status) {
      case 401:
        return { kind: 'unavailable' };

      case 403:
        return {
          kind: 'error',
          message: 'You do not have permission to view tickets.'
        };

      case 404:
        return {
          kind: 'error',
          message: 'The ticket list is unavailable.'
        };

      case 409:
        return {
          kind: 'error',
          message: 'Unable to retrieve the current ticket list. Refresh and try again.'
        };

      case null:
        return {
          kind: 'error',
          message: 'Unable to load tickets. Please try again.'
        };

      default:
        return {
          kind: 'error',
          message: parsed.message
        };
    }
  }
}
