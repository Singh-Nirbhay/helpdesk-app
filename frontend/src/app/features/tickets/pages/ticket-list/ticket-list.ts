import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';

import {
  catchError,
  distinctUntilChanged,
  map,
  Observable,
  of,
  startWith,
  Subject,
  switchMap
} from 'rxjs';

import { AuthService } from '../../../../core/services/auth.service';
import type { AuthenticatedSessionContext } from '../../../../core/models/auth.models';
import {
  isGlobalHttpError,
  parseApiError
} from '../../../../core/utils/api-error.utils';
import { RevealNoticeDirective } from '../../../../shared/directives/reveal-notice.directive';
import { TicketService } from '../../services/ticket.service';
import { canCreateTicket } from '../../ticket.permissions';
import {
  TICKET_STATUSES,
  type TicketListItemDto,
  type TicketStatus
} from '../../models/ticket.models';

type TicketListFailureState =
  | { kind: 'unavailable' }
  | { kind: 'error'; message: string };

type TicketListState =
  | { kind: 'signed-out' }
  | { kind: 'loading' }
  | { kind: 'empty' }
  | { kind: 'success'; tickets: TicketListItemDto[] }
  | TicketListFailureState;

interface ScopedListState {
  readonly session: AuthenticatedSessionContext | null;
  readonly view: TicketListState;
}

interface TicketListFilters {
  readonly search: string;
  readonly status: TicketStatus | 'all';
}

interface ScopedFilters {
  readonly session: AuthenticatedSessionContext;
  readonly filters: TicketListFilters;
}

const SIGNED_OUT: TicketListState = { kind: 'signed-out' };
const LOADING: TicketListState = { kind: 'loading' };
const DEFAULT_FILTERS: TicketListFilters = { search: '', status: 'all' };

@Component({
  selector: 'app-ticket-list',
  standalone: true,
  imports: [RouterLink, DatePipe, RevealNoticeDirective],
  templateUrl: './ticket-list.html',
  styleUrl: './ticket-list.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TicketList {
  private readonly ticketService = inject(TicketService);
  private readonly authService = inject(AuthService);
  private readonly reloadRequests = new Subject<void>();
  private readonly scopedFilters = signal<ScopedFilters | null>(null);

  protected readonly statuses = TICKET_STATUSES;
  protected readonly canCreate = computed(() => {
    const session = this.authService.sessionContext();
    return this.authService.isCurrentSession(session) &&
      canCreateTicket(session?.role ?? null);
  });

  private readonly loadedState = toSignal(
    toObservable(this.authService.sessionContext).pipe(
      startWith(this.authService.sessionContext()),
      distinctUntilChanged(),
      switchMap(session => this.observeSession(session))
    ),
    { requireSync: true }
  );

  protected readonly state = computed<TicketListState>(() => {
    const session = this.authService.sessionContext();

    if (!this.authService.isCurrentSession(session)) {
      return SIGNED_OUT;
    }

    const loaded = this.loadedState();

    // Hide the earlier session's rows before toObservable emits the change.
    return loaded.session === session ? loaded.view : LOADING;
  });

  protected readonly filters = computed(() => {
    const scoped = this.scopedFilters();

    return scoped && scoped.session === this.authService.sessionContext()
      ? scoped.filters
      : DEFAULT_FILTERS;
  });

  protected readonly hasFilters = computed(() => {
    const { search, status } = this.filters();
    return search.length > 0 || status !== 'all';
  });

  protected readonly visibleTickets = computed(() => {
    const view = this.state();

    if (view.kind !== 'success') {
      return [];
    }

    const { search, status } = this.filters();
    const query = search.trim().toLowerCase();

    return view.tickets.filter(ticket =>
      (status === 'all' || ticket.status === status) &&
      (ticket.ticketNumber.toLowerCase().includes(query) ||
        ticket.title.toLowerCase().includes(query))
    );
  });

  protected reload(): void {
    const view = this.state();

    if (view.kind !== 'loading' && view.kind !== 'signed-out') {
      this.reloadRequests.next();
    }
  }

  protected setSearch(search: string): void {
    this.updateFilters({ search });
  }

  protected setStatus(value: string): void {
    const status = this.statuses.find(status => status === value) ?? 'all';
    this.updateFilters({ status });
  }

  protected clearFilters(): void {
    this.updateFilters(DEFAULT_FILTERS);
  }

  protected statusLabel(status: TicketStatus): string {
    return status === 'InProgress' ? 'In progress' : status;
  }

  private updateFilters(changes: Partial<TicketListFilters>): void {
    const session = this.authService.sessionContext();

    if (!session || this.state().kind !== 'success') {
      return;
    }

    this.scopedFilters.set({
      session,
      filters: { ...this.filters(), ...changes }
    });
  }

  private observeSession(
    session: AuthenticatedSessionContext | null
  ): Observable<ScopedListState> {
    if (!session) {
      return of({ session, view: SIGNED_OUT });
    }

    return this.reloadRequests.pipe(
      startWith(void 0),
      switchMap(() => this.loadTickets(session)),
      map(view => ({ session, view }))
    );
  }

  private loadTickets(
    session: AuthenticatedSessionContext
  ): Observable<TicketListState> {
    // A reload must not start a request for an obsolete session.
    if (!this.authService.isCurrentSession(session)) {
      return of(SIGNED_OUT);
    }

    return this.ticketService.list().pipe(
      map(tickets => this.toListState(tickets)),
      catchError((error: unknown) => of(this.getLoadFailure(error))),
      startWith(LOADING)
    );
  }

  private toListState(tickets: TicketListItemDto[]): TicketListState {
    return tickets.length === 0
      ? { kind: 'empty' }
      : { kind: 'success', tickets };
  }

  private getLoadFailure(error: unknown): TicketListFailureState {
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
