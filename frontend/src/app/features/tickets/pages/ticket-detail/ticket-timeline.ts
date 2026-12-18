import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnChanges
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, first, map, of, startWith, Subject, switchMap } from 'rxjs';

import { AuthService } from '../../../../core/services/auth.service';
import type { AuthenticatedSessionContext } from '../../../../core/models/auth.models';
import { isGlobalHttpError, parseApiError } from '../../../../core/utils/api-error.utils';
import type {
  TicketAuditEventDto,
  TicketAuditEventType,
  TicketDetailDto
} from '../../models/ticket.models';
import { TicketService } from '../../services/ticket.service';
import { canViewTicket } from '../../ticket.permissions';

const EVENT_TITLES: Readonly<Record<TicketAuditEventType, string>> = {
  TicketCreated: 'Ticket created',
  MetadataChanged: 'Ticket details updated',
  StatusChanged: 'Status changed',
  AssignmentChanged: 'Assignment changed'
};

const NULLABLE_TEXT_FIELDS = [
  'actorName', 'actorRole', 'fieldName', 'oldValue', 'newValue', 'note'
] as const;

type TimelineState =
  | { kind: 'loading' }
  | { kind: 'ready'; events: readonly TicketAuditEventDto[] }
  | { kind: 'error'; message: string };

interface TimelineContext {
  readonly ticket: TicketDetailDto;
  readonly session: AuthenticatedSessionContext;
}

const LOADING: TimelineState = { kind: 'loading' };

@Component({
  selector: 'app-ticket-timeline',
  standalone: true,
  imports: [DatePipe],
  templateUrl: './ticket-timeline.html',
  styleUrl: './ticket-timeline.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TicketTimeline implements OnChanges {
  readonly context = input.required<TimelineContext>();

  private readonly service = inject(TicketService);
  private readonly auth = inject(AuthService);
  private readonly requests = new Subject<TimelineContext>();

  private readonly loaded = toSignal(this.requests.pipe(
    switchMap(context => this.service.getTimeline(context.ticket.id).pipe(
      first(),
      map((events): TimelineState => ({
        kind: 'ready',
        events: this.projectEvents(events, context)
      })),
      catchError((error: unknown) => of<TimelineState>({
        kind: 'error',
        message: this.loadErrorMessage(error)
      })),
      startWith(LOADING),
      map(state => ({ context, state }))
    ))
  ), { initialValue: null });

  protected readonly state = computed<TimelineState>(() => {
    const loaded = this.loaded();
    // Never expose events from an obsolete ticket snapshot or authentication session.
    return loaded &&
      loaded.context === this.context() &&
      this.auth.isCurrentSession(loaded.context.session)
      ? loaded.state
      : LOADING;
  });

  ngOnChanges(): void {
    this.refresh();
  }

  protected refresh(): void {
    const context = this.context();
    const { ticket, session } = context;

    if (this.auth.isCurrentSession(session) && canViewTicket(session, ticket.createdById)) {
      this.requests.next(context);
    }
  }

  protected eventTitle(event: TicketAuditEventDto): string {
    return event.eventType === 'MetadataChanged' && event.fieldName
      ? event.fieldName + ' updated'
      : EVENT_TITLES[event.eventType];
  }

  protected displayValue(value: string | null, event: TicketAuditEventDto): string {
    if (value === null) return 'Not recorded';
    const isStatus = event.eventType === 'StatusChanged' || event.eventType === 'TicketCreated';
    return isStatus && value === 'InProgress' ? 'In progress' : value;
  }

  private projectEvents(
    events: TicketAuditEventDto[],
    context: TimelineContext
  ): readonly TicketAuditEventDto[] {
    if (!Array.isArray(events) ||
        !events.every(event => this.isUsableEvent(event, context.ticket.id))) {
      throw new Error('Unexpected timeline response.');
    }

    if (context.session.role !== 'Customer') {
      return events;
    }

    // The API owns authorization. Mirror its customer projection before rendering.
    return events
      .filter(event => event.isPublic)
      .map(event => event.eventType === 'AssignmentChanged'
        ? { ...event, note: null }
        : event);
  }

  private isUsableEvent(event: TicketAuditEventDto, ticketId: number): boolean {
    return event?.ticketId === ticketId &&
      Number.isSafeInteger(event.id) && event.id > 0 &&
      Object.hasOwn(EVENT_TITLES, event.eventType) &&
      typeof event.isPublic === 'boolean' &&
      typeof event.occurredAt === 'string' &&
      Number.isFinite(Date.parse(event.occurredAt)) &&
      NULLABLE_TEXT_FIELDS.every(field =>
        event[field] === null || typeof event[field] === 'string'
      );
  }

  private loadErrorMessage(error: unknown): string {
    if (isGlobalHttpError(error)) {
      // The interceptor announces the network/server error. Keep local recovery available.
      return 'Activity is not currently loaded. Refresh activity to try again.';
    }

    const { status } = parseApiError(error);
    if (status === 401 || status === 403 || status === 404) {
      return 'Activity is not available for this ticket.';
    }

    return 'Unable to load ticket activity. Refresh activity to try again.';
  }
}
