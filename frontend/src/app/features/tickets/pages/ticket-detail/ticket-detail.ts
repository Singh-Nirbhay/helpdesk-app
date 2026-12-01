import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  signal
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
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
  forkJoin,
  map,
  Observable,
  of,
  startWith,
  Subject,
  switchMap,
  takeUntil,
  tap
} from 'rxjs';

import { AuthService } from '../../../../core/services/auth.service';
import type { AppRole } from '../../../../core/models/auth.models';
import { TicketService } from '../../services/ticket.service';
import { TICKET_STATUSES } from '../../models/ticket.models';
import type {
  AssigneeLookupItemDto,
  LookupsResponseDto,
  TicketDetailDto,
  TicketStatus,
  UpdateTicketRequestDto
} from '../../models/ticket.models';
import { getTicketEditPermissions } from '../../ticket.permissions';
import type { TicketEditPermissions } from '../../ticket.permissions';
import { buildTicketUpdate } from '../../ticket-update';

interface ReadyState {
  kind: 'ready';
  ticket: TicketDetailDto;
  role: AppRole;
  permissions: TicketEditPermissions;
  lookups: LookupsResponseDto | null;
  assignees: AssigneeLookupItemDto[];
  optionsError: string | null;
}

type DetailState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string; retryable: boolean }
  | ReadyState;

type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved' }
  | { kind: 'unchanged' }
  | { kind: 'conflict'; message: string }
  | { kind: 'error'; message: string }
  | { kind: 'uncertain' }
  ;

@Component({
  selector: 'app-ticket-detail',
  standalone: true,
  imports: [RouterLink, DatePipe, ReactiveFormsModule],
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

  protected readonly state = signal<DetailState>({ kind: 'loading' });
  protected readonly saveState = signal<SaveState>({ kind: 'idle' });
  protected readonly statuses = TICKET_STATUSES;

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
    }),
    status: new FormControl<TicketStatus>('New', { nonNullable: true }),
    assignedToId: new FormControl<string | null>(null)
  });

  constructor() {
    const ticketId$ = this.route.paramMap.pipe(
      map(params => params.get('id')),
      distinctUntilChanged()
    );

    const role$ = toObservable(this.authService.userRole).pipe(
      startWith(this.authService.userRole()),
      distinctUntilChanged()
    );

    combineLatest([ticketId$, role$]).pipe(
      switchMap(([id, role]) => this.reloadRequests.pipe(
        startWith(void 0),
        tap(() => this.beginLoad()),
        switchMap(() => this.loadTicket(id, role))
      )),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(view => this.applyView(view));
  }

  protected reload(): void {
    if (this.saveState().kind !== 'saving') {
      this.reloadRequests.next();
    }
  }

  protected submit(): void {
    const view = this.state();

    if (view.kind !== 'ready' || !this.canSubmit(view)) {
      return;
    }

    this.saveState.set({ kind: 'idle' });
    this.form.markAllAsTouched();

    if (this.form.invalid) {
      return;
    }

    const payload = buildTicketUpdate(
      view.ticket,
      this.form.getRawValue(),
      view.permissions
    );

    if (payload === null) {
      this.saveState.set({ kind: 'unchanged' });
      return;
    }

    this.saveTicket(view, payload);
  }

  protected hasOption(
    options: readonly { id: string | number }[],
    id: string | number
  ): boolean {
    return options.some(option => option.id === id);
  }

  private canSubmit(view: ReadyState): boolean {
    const kind = this.saveState().kind;

    return view.permissions.classification &&
      view.lookups !== null &&
      this.authService.userRole() === view.role &&
      kind !== 'saving' && kind !== 'conflict';
  }

  private beginLoad(): void {
    // A reused component must not apply a previous ticket's save response.
    this.cancelSave.next();
    this.state.set({ kind: 'loading' });
    this.saveState.set({ kind: 'idle' });
  }

  private loadTicket(rawId: string | null, role: AppRole | null): Observable<DetailState> {
    const id = this.parseTicketId(rawId);

    if (id === null) {
      return of<DetailState>({ kind: 'error', message: 'Invalid ticket ID.', retryable: false });
    }

    if (role === null) {
      return of<DetailState>({ kind: 'error', message: 'Please sign in to view this ticket.', retryable: false });
    }

    return this.ticketService.getById(id).pipe(
      switchMap(ticket => this.loadEditOptions(ticket, role)),
      catchError((error: unknown) => of(this.getLoadError(error)))
    );
  }

  private parseTicketId(rawId: string | null): number | null {
    if (rawId === null || !/^[1-9]\d*$/.test(rawId)) {
      return null;
    }

    const id = Number(rawId);
    return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : null;
  }

  private loadEditOptions(ticket: TicketDetailDto, role: AppRole): Observable<DetailState> {
    const permissions = getTicketEditPermissions(role, ticket.status);

    if (!permissions.classification) {
      return of<DetailState>({ kind: 'ready', ticket, role, permissions, lookups: null, assignees: [], optionsError: null });
    }

    const assignees$ = permissions.workflow
      ? this.ticketService.getAssignees()
      : of<AssigneeLookupItemDto[]>([]);

    return forkJoin({
      lookups: this.ticketService.getLookups(),
      assignees: assignees$
    }).pipe(
      map(({ lookups, assignees }): ReadyState => ({
        kind: 'ready', ticket, role, permissions, lookups, assignees, optionsError: null
      })),
      catchError(() => of<DetailState>({
        kind: 'ready', ticket, role, permissions, lookups: null, assignees: [],
        optionsError: 'Unable to load ticket edit options. Reload the ticket to try again.'
      }))
    );
  }

  private applyView(view: DetailState): void {
    if (view.kind === 'ready') {
      this.resetForm(view.ticket);
    }

    this.state.set(view);
  }

  private resetForm(ticket: TicketDetailDto): void {
    this.form.reset({
      title: ticket.title,
      description: ticket.description,
      categoryId: ticket.categoryId,
      priorityId: ticket.priorityId,
      status: ticket.status,
      assignedToId: ticket.assignedToId
    });
  }

  private saveTicket(view: ReadyState, payload: UpdateTicketRequestDto): void {
    this.saveState.set({ kind: 'saving' });

    this.ticketService.update(view.ticket.id, payload).pipe(
      takeUntil(this.cancelSave),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: ticket => {
        if (!this.isCurrentView(view)) {
          return;
        }

        this.applyView({
          ...view,
          ticket,
          permissions: getTicketEditPermissions(view.role, ticket.status)
        });
        this.saveState.set({ kind: 'saved' });
      },
      error: (error: unknown) => {
        if (this.isCurrentView(view)) {
          this.saveState.set(this.getSaveError(error));
        }
      }
    });
  }

  private isCurrentView(view: ReadyState): boolean {
    return this.state() === view && this.authService.userRole() === view.role;
  }

  private getLoadError(error: unknown): DetailState {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 404) {
        return { kind: 'error', message: 'Ticket not found or unavailable.', retryable: false };
      }
      if (error.status === 403 || error.status === 401) {
        return { kind: 'error', message: 'You cannot access this ticket. Check your session and permissions.', retryable: false };
      }
    }

    return { kind: 'error', message: 'Unable to load the ticket. Please try again.', retryable: true };
  }

  private getSaveError(error: unknown): SaveState {
    if (error instanceof HttpErrorResponse) {
      switch (error.status) {
        case 409:
          return {
            kind: 'conflict',
            message: 'This ticket has changed or is no longer editable. Reload the ticket before making further changes. Reloading discards your unsaved edits.'
          };
        case 400:
          return { kind: 'error', message: 'The update was rejected. Check your fields and selected options.' };
        case 401:
          return { kind: 'error', message: 'Your session has expired. Please sign in again.' };
        case 403:
          return { kind: 'error', message: 'You do not have permission to update this ticket.' };
        case 404:
          return { kind: 'error', message: 'This ticket is no longer available. Reload it to check.' };
      }
    }

    return { kind: 'error', message: 'The update could not be confirmed. Reload the ticket to check its current state before retrying.' };
  }
}
