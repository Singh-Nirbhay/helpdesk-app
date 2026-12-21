import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal
} from '@angular/core';
import { DatePipe } from '@angular/common';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators
} from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import {
  catchError,
  combineLatest,
  distinctUntilChanged,
  defer,
  first,
  map,
  Observable,
  of,
  startWith,
  Subject,
  switchMap,
  takeUntil,
  tap
} from 'rxjs';
import { RevealNoticeDirective } from '../../../../shared/directives/reveal-notice.directive';
import { AuthService } from '../../../../core/services/auth.service';
import type { AuthenticatedSessionContext } from '../../../../core/models/auth.models';
import { isGlobalHttpError, parseApiError } from '../../../../core/utils/api-error.utils';
import { resolveFormError } from '../../../../core/utils/form-validation.utils';
import { TicketHandover } from './ticket-handover';
import { TicketTimeline } from './ticket-timeline';
import { TicketService } from '../../services/ticket.service';
import {
  TICKET_STATUSES,
  type HandoverTicketRequestDto,
  type TicketHandoverDto,
  type LookupsResponseDto,
  type TicketDetailDto,
  type UpdateTicketRequestDto
} from '../../models/ticket.models';
import {
  canHandoverTicket,
  canTransitionViaPatch,
  canViewTicket,
  getTicketEditPermissionsForSession,
  type TicketEditPermissions
} from '../../ticket.permissions';

import { buildTicketUpdate } from '../../ticket-update';

interface ReadyState {
  kind: 'ready';
  ticket: TicketDetailDto;
  permissions: TicketEditPermissions;
  lookups: LookupsResponseDto | null;
  optionsError: string | null;
}
type DetailState =
  | { kind: 'loading' }
  | { kind: 'unavailable'; retryable: boolean }
  | { kind: 'error'; message: string; retryable: boolean }
  | ReadyState;

interface ScopedDetailState {
  readonly session: AuthenticatedSessionContext | null;
  readonly view: DetailState;
}

const SESSION_UNAVAILABLE: DetailState = {
  kind: 'unavailable',
  retryable: false
};

const TICKET_NOT_AVAILABLE: DetailState = {
  kind: 'error',
  message: 'Ticket not found or unavailable.',
  retryable: false
};

type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved' }
  | { kind: 'starting' }
  | { kind: 'started' }
  | { kind: 'transferring' }
  | { kind: 'transferred'; message: string }
  | { kind: 'handover-error'; message: string }
  | { kind: 'unchanged' }
  | { kind: 'conflict'; message: string }
  | { kind: 'uncertain'; message: string | null }
  | { kind: 'error'; message: string };


type PendingCommand = 'saving' | 'starting' | 'transferring';

@Component({
  selector: 'app-ticket-detail',
  standalone: true,
  imports: [
   RouterLink,
   DatePipe,
   ReactiveFormsModule,
   RevealNoticeDirective,
   TicketHandover,
   TicketTimeline
 ],
  templateUrl: './ticket-detail.html',
  styleUrl: './ticket-detail.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TicketDetail {
  private readonly ticketService = inject(TicketService);
  private readonly authService = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  private readonly reloadRequests = new Subject<void>();
  private readonly cancelSave = new Subject<void>();

  private readonly loadedState = signal<ScopedDetailState>({
    session: null,
    view: { kind: 'loading' }
  });

  protected readonly state = computed<DetailState>(() => {
    const { session, view } = this.loadedState();

    // Invalidate the displayed view even before the session observable emits.
    const isCurrentContext = session === null
      ? this.authService.sessionContext() === null
      : this.authService.isCurrentSession(session);

    return isCurrentContext ? view : SESSION_UNAVAILABLE;
  });
  protected readonly saveState = signal<SaveState>({ kind: 'idle' });
  protected readonly handoverOpen = signal(false);
  protected readonly readySession = computed(() => {
    const { session, view } = this.loadedState();
    return session && view.kind === 'ready' && this.state() === view
      ? session
      : null;
  });
  protected readonly workflowRestriction = computed(() => {
    const view = this.state();
    const session = this.readySession();

    if (view.kind !== 'ready' || !session || session.role === 'Customer' ||
        view.permissions.workflow ||
        !canTransitionViaPatch(view.ticket.status, 'InProgress')) {
      return null;
    }

    if (view.ticket.assignedToId === null) {
      return session.role === 'Agent'
        ? 'A manager or administrator must assign this ticket before work can begin.'
        : 'Assign this ticket to the responsible staff member before work begins.';
    }

    return 'Only the assigned staff member can start work on this ticket.';
  });
  protected readonly handoverSession = computed(() => {
    const session = this.readySession();
    const view = this.state();
    return session && view.kind === 'ready' && canHandoverTicket(session, view.ticket)
      ? session
      : null;
  });
  protected readonly timelineContext = computed(() => {
    const session = this.readySession();
    const view = this.state();
    // Each accepted view (including an explicit reload) gives activity a fresh scope.
    return session && view.kind === 'ready' ? { ticket: view.ticket, session } : null;
  });
  protected readonly commandPending = computed(() => {
    const kind = this.saveState().kind;
    return kind === 'saving' || kind === 'starting' || kind === 'transferring';
  });
  protected readonly isSaveLocked = computed(() => {
    const kind = this.saveState().kind;
    return this.commandPending() || kind === 'conflict' || kind === 'uncertain';
  });

  protected readonly form = new FormGroup({
    title: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/\S/), Validators.maxLength(200)]
    }),
    description: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/\S/), Validators.maxLength(4000)]
    }),
    categoryId: new FormControl(0, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(1)]
    }),
    priorityId: new FormControl(0, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(1)]
    })
  });

  constructor() {
    const ticketId$ = this.route.paramMap.pipe(
      map(params => params.get('id')),
      distinctUntilChanged()
    );

    const session$ = toObservable(this.authService.sessionContext).pipe(
      startWith(this.authService.sessionContext()),
      distinctUntilChanged()
    );

    combineLatest([ticketId$, session$]).pipe(
      switchMap(([id, session]) => this.reloadRequests.pipe(
        startWith(void 0),
        tap(() => this.beginLoad(session)),
        switchMap(() => this.loadTicket(id, session)),
        map(view => ({ session, view }))
      )),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(loaded => this.applyView(loaded));
  }

  protected reload(): void {
    if (!this.commandPending()) {
      this.reloadRequests.next();
    }
  }


  protected hasDraft(ticket: TicketDetailDto): boolean {
    const values = this.form.getRawValue();
    return values.title !== ticket.title || values.description !== ticket.description ||
      values.categoryId !== ticket.categoryId || values.priorityId !== ticket.priorityId;
  }

  protected discardChanges(): void {
    const { view, session } = this.loadedState();
    if (view.kind !== 'ready' || !session || !this.canSubmit(view, session)) return;

    this.resetForm(view);
    this.saveState.set({ kind: 'idle' });
  }

  protected startWork(): void {
    const { view, session } = this.loadedState();
    if (view.kind !== 'ready' || !session || !this.isCurrentView(view, session) ||
        !view.permissions.workflow ||
        !canTransitionViaPatch(view.ticket.status, 'InProgress') ||
        this.handoverOpen() || this.isSaveLocked() || this.hasDraft(view.ticket)) return;

    this.saveTicket(view, session, {
      rowVersion: view.ticket.rowVersion,
      status: 'InProgress'
    }, 'starting');
  }

  protected openHandover(): void {
    const { session, view } = this.loadedState();
    if (!session || view.kind !== 'ready' || this.handoverOpen() ||
        !this.isCurrentView(view, session) || !canHandoverTicket(session, view.ticket) ||
        this.isSaveLocked() || this.hasDraft(view.ticket)) return;

    this.saveState.set({ kind: 'idle' });
    this.handoverOpen.set(true);
  }

  protected cancelHandover(): void {
    if (this.isSaveLocked()) return;
    this.handoverOpen.set(false);
    this.saveState.set({ kind: 'idle' });
  }

  protected submitHandover(
    input: Pick<HandoverTicketRequestDto, 'toUserId' | 'reason'>
  ): void {
    const { session, view } = this.loadedState();
    if (!session || view.kind !== 'ready' || !this.handoverOpen() ||
        !this.isCurrentView(view, session) || !canHandoverTicket(session, view.ticket) ||
        this.isSaveLocked() || this.hasDraft(view.ticket)) return;

    const payload: HandoverTicketRequestDto = {
      toUserId: input.toUserId,
      reason: input.reason,
      rowVersion: view.ticket.rowVersion
    };

    this.runCommand(view, session, 'transferring',
      () => this.ticketService.handover(view.ticket.id, payload),
      response => {
        if (!this.acceptsHandover(response, view.ticket, session, payload)) {
          this.saveState.set({
            kind: 'uncertain',
            message: 'The server returned an unexpected handover response.'
          });
          return;
        }

        this.handoverOpen.set(false);
        this.acceptTicket(view, session, response.ticket);
        this.saveState.set({
          kind: 'transferred',
          message: 'Ticket assigned to ' + response.ticket.assignedToName + '.'
        });
      },
      error => this.getHandoverError(error)
    );
  }

  private acceptsHandover(
    response: TicketHandoverDto,
    original: TicketDetailDto,
    session: AuthenticatedSessionContext,
    payload: HandoverTicketRequestDto
  ): boolean {
    const ticket = response?.ticket;
    return this.hasUsableTicketSnapshot(ticket, original.id) &&
      ticket.createdById === original.createdById &&
      canViewTicket(session, ticket.createdById) &&
      response.performedByUserId === session.userId &&
      response.fromUserId === original.assignedToId &&
      response.toUserId === payload.toUserId &&
      ticket.assignedToId === payload.toUserId &&
      typeof ticket.assignedToName === 'string' && ticket.assignedToName.trim().length > 0 &&
      ticket.rowVersion !== original.rowVersion;
  }

  private getHandoverError(error: unknown): SaveState {
    const { status, message } = parseApiError(error);

    if (status === 401) {
      return { kind: 'idle' };
    }

    if (isGlobalHttpError(error) || this.isUncertainOutcome(status)) {
      return {
        kind: 'uncertain',
        message: 'The handover could not be confirmed.'
      };
    }

    if (status === 409 || status === 403 || status === 404) {
      return {
        kind: 'conflict',
        message: 'The assignment or your access may have changed. Reload to check the ticket. Reloading discards the handover draft.'
      };
    }

    return { kind: 'handover-error', message };
  }

  protected submit(): void {
    const { view, session } = this.loadedState();

    if (view.kind !== 'ready' || session === null || !this.canSubmit(view, session)) {
      return;
    }

    this.saveState.set({ kind: 'idle' });
    this.form.markAllAsTouched();

    if (this.form.invalid) {
      return;
    }

    const result = buildTicketUpdate(
      view.ticket,
      this.form.getRawValue(),
      view.permissions
    );

    switch (result.kind) {
      case 'ready':
        this.saveTicket(view, session, result.payload);
        return;

      case 'unchanged':
        this.saveState.set({ kind: 'unchanged' });
        return;

      case 'rejected':
        this.saveState.set({
          kind: 'error',
          message: 'This ticket cannot be edited. Refresh the ticket to check its current state.'
        });
        return;
    }
  }
  protected hasOption(
    options: readonly { id: string | number }[],
    id: string | number
  ): boolean {
    return options.some(option => option.id === id);
  }

  private canSubmit(view: ReadyState, session: AuthenticatedSessionContext): boolean {
    return !this.handoverOpen() && view.permissions.classification &&
      view.lookups !== null &&
      this.isCurrentView(view, session) &&
      !this.isSaveLocked();
  }

  private beginLoad(session: AuthenticatedSessionContext | null): void {
    // A reused component must not apply a previous ticket's save response.
    this.cancelSave.next();
    this.handoverOpen.set(false);
    this.loadedState.set({ session, view: { kind: 'loading' } });
    this.saveState.set({ kind: 'idle' });
    this.clearForm();
  }

  private clearForm(): void {
    this.form.reset({
      title: { value: '', disabled: true },
      description: { value: '', disabled: true },
      categoryId: { value: 0, disabled: true },
      priorityId: { value: 0, disabled: true }
    });
  }

  private loadTicket(
    rawId: string | null,
    session: AuthenticatedSessionContext | null
  ): Observable<DetailState> {
    const id = this.parseTicketId(rawId);

    if (id === null) {
      return of<DetailState>({
        kind: 'error',
        message: 'Invalid ticket ID.',
        retryable: false
      });
    }

    if (!session || !this.authService.isCurrentSession(session)) {
      return of(SESSION_UNAVAILABLE);
    }

    return this.ticketService.getById(id).pipe(
      switchMap(ticket => {
        // The session signal may change before toObservable emits.
        if (!this.authService.isCurrentSession(session)) {
          return of(SESSION_UNAVAILABLE);
        }

        if (!this.hasUsableTicketSnapshot(ticket, id)) {
          return of<DetailState>({
            kind: 'error',
            message: 'The server returned an unexpected ticket response. Reload the ticket to try again.',
            retryable: true
          });
        }

        if (!canViewTicket(session, ticket.createdById)) {
          return of(TICKET_NOT_AVAILABLE);
        }

        return this.loadEditOptions(ticket, session);
      }),
      catchError((error: unknown) => of(this.getLoadError(error))),
      map(view => this.authService.isCurrentSession(session)
        ? view
        : SESSION_UNAVAILABLE
      )
    );
  }

  private parseTicketId(rawId: string | null): number | null {
    if (rawId === null || !/^[1-9]\d*$/.test(rawId)) {
      return null;
    }

    const id = Number(rawId);
    return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : null;
  }


  private loadEditOptions(
    ticket: TicketDetailDto,
    session: AuthenticatedSessionContext
  ): Observable<DetailState> {
    const permissions = getTicketEditPermissionsForSession(session, ticket);

    if (!permissions.classification) {
      return of<DetailState>({
        kind: 'ready',
        ticket,
        permissions,
        lookups: null,
        optionsError: null
      });
    }

    return this.ticketService.getLookups().pipe(
      map((lookups): ReadyState => ({
        kind: 'ready',
        ticket,
        permissions,
        lookups,
        optionsError: null
      })),

      catchError((error: unknown) =>
        of<DetailState>({
          kind: 'ready',
          ticket,
          permissions,
          lookups: null,
          optionsError: this.getOptionsError(error)
        })
      )
    );
  }


  private applyView(loaded: ScopedDetailState): void {
    if (loaded.view.kind === 'ready') {
      this.resetForm(loaded.view);
    }

    this.loadedState.set(loaded);
  }

  private resetForm(view: ReadyState): void {
    const { ticket, permissions, lookups } = view;

    const canEditClassification =
      permissions.classification && lookups !== null;

    const canEditContent =
      canEditClassification && permissions.content;

    this.form.reset({
      title: {
        value: ticket.title,
        disabled: !canEditContent
      },

      description: {
        value: ticket.description,
        disabled: !canEditContent
      },

      categoryId: {
        value: ticket.categoryId,
        disabled: !canEditClassification
      },

      priorityId: {
        value: ticket.priorityId,
        disabled: !canEditClassification
      }
    });
  }

  private acceptTicket(
    view: ReadyState,
    session: AuthenticatedSessionContext,
    ticket: TicketDetailDto
  ): void {
    this.applyView({
      session,
      view: {
        ...view,
        ticket,
        permissions: getTicketEditPermissionsForSession(session, ticket)
      }
    });
  }

  private saveTicket(
    view: ReadyState,
    session: AuthenticatedSessionContext,
    payload: UpdateTicketRequestDto,
    command: 'saving' | 'starting' = 'saving'
  ): void {
    this.runCommand(view, session, command,
      () => this.ticketService.update(view.ticket.id, payload),
      ticket => {
        const canAcceptResponse =
          this.hasUsableTicketSnapshot(ticket, view.ticket.id) &&
          canViewTicket(session, ticket.createdById) &&
          (command !== 'starting' || (
            ticket.status === 'InProgress' &&
            ticket.createdById === view.ticket.createdById &&
            ticket.assignedToId === session.userId &&
            ticket.rowVersion !== view.ticket.rowVersion
          ));

        if (!canAcceptResponse) {
          this.saveState.set({
            kind: 'uncertain',
            message: 'The server returned an unexpected update response.'
          });
          return;
        }

        this.acceptTicket(view, session, ticket);
        this.saveState.set({ kind: command === 'starting' ? 'started' : 'saved' });
      },
      error => this.getSaveError(error, payload)
    );
  }

  private runCommand<T>(
    view: ReadyState,
    session: AuthenticatedSessionContext,
    command: PendingCommand,
    request: () => Observable<T>,
    accept: (response: T) => void,
    failure: (error: unknown) => SaveState
  ): void {
    if (this.isSaveLocked() || !this.isCurrentView(view, session)) return;

    // Acquire the shared lock before creating or subscribing to the request.
    this.saveState.set({ kind: command });
    defer(request).pipe(
      first(),
      takeUntil(this.cancelSave),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: response => {
        if (this.isCurrentView(view, session)) accept(response);
      },
      error: (error: unknown) => {
        if (this.isCurrentView(view, session)) this.saveState.set(failure(error));
      }
    });
  }

  private isCurrentView(view: ReadyState, session: AuthenticatedSessionContext): boolean {
    const loaded = this.loadedState();

    return loaded.view === view &&
      loaded.session === session &&
      this.authService.isCurrentSession(session);
  }

  private getLoadError(error: unknown): DetailState {
    if (isGlobalHttpError(error)) {
      return { kind: 'unavailable', retryable: true };
    }

    const parsed = parseApiError(error);

    switch (parsed.status) {
      case 401:
        return { kind: 'unavailable', retryable: false };
      case 404:
        return TICKET_NOT_AVAILABLE;
      case 403:
        return { kind: 'error', message: 'You cannot access this ticket. Check your permissions.', retryable: false };
      case null:
        return { kind: 'error', message: 'Unable to load the ticket. Please try again.', retryable: true };
      default:
        return { kind: 'error', message: parsed.message, retryable: true };
    }
  }

  private getOptionsError(error: unknown): string | null {
    if (isGlobalHttpError(error)) {
      return null;
    }

    const parsed = parseApiError(error);

    if (parsed.status === 401) {
      return null;
    }

    if (parsed.status === 403) {
      return 'You do not have permission to load ticket edit options.';
    }

    return 'Unable to load ticket edit options. Reload the ticket to try again.';
  }

  private getSaveError(error: unknown, payload: UpdateTicketRequestDto): SaveState {
    if (isGlobalHttpError(error)) {
      return { kind: 'uncertain', message: null };
    }

    const parsed = parseApiError(error);

    switch (parsed.status) {
      case 409:
        return {
          kind: 'conflict',
          message: 'This ticket has changed or is no longer editable. Reload the ticket before making further changes. Reloading discards your unsaved edits.'
        };
      case 400: {
        const submittedFields = Object.keys(payload).filter(field => field !== 'rowVersion');
        const message = resolveFormError(this.form, parsed, submittedFields);
        return message === null ? { kind: 'idle' } : { kind: 'error', message };
      }
      case 401:
        return { kind: 'idle' };
      case 403:
        return { kind: 'error', message: 'You do not have permission to update this ticket.' };
      case 404:
        return { kind: 'error', message: 'This ticket is no longer available. Reload it to check.' };
    }

    if (this.isUncertainOutcome(parsed.status)) {
      return { kind: 'uncertain', message: 'The update could not be confirmed.' };
    }

    return { kind: 'error', message: parsed.message };
  }

  private isUncertainOutcome(status: number | null): boolean {
    return status === null || status === 408 || status < 400 || status >= 500;
  }

  private hasUsableTicketSnapshot(
    ticket: TicketDetailDto,
    expectedId: number
  ): boolean {
    // SQL Server rowversion is eight bytes, encoded as canonical Base64.
    return ticket?.id === expectedId &&
    TICKET_STATUSES.includes(ticket.status) &&
    typeof ticket.rowVersion === 'string' &&
     /^[A-Za-z0-9+/]{10}[AEIMQUYcgkosw048]=$/.test(ticket.rowVersion);
  }
}
