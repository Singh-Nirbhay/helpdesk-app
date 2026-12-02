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
import { isGlobalHttpError, parseApiError } from '../../../../core/utils/api-error.utils';
import { resolveFormError } from '../../../../core/utils/form-validation.utils';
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
  | { kind: 'unavailable'; retryable: boolean }
  | { kind: 'error'; message: string; retryable: boolean }
  | ReadyState;

type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved' }
  | { kind: 'unchanged' }
  | { kind: 'conflict'; message: string }
  | { kind: 'uncertain'; message: string | null }
  | { kind: 'error'; message: string };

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
  protected readonly isSaveLocked = computed(() => {
    const kind = this.saveState().kind;
    return kind === 'saving' || kind === 'conflict' || kind === 'uncertain';
  });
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
    return view.permissions.classification &&
      view.lookups !== null &&
      this.authService.userRole() === view.role &&
      !this.isSaveLocked();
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
      return of<DetailState>({ kind: 'unavailable', retryable: false });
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
      catchError((error: unknown) => of<DetailState>({
        kind: 'ready', ticket, role, permissions, lookups: null, assignees: [],
        optionsError: this.getOptionsError(error)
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

        if (!this.hasUsableUpdateResponse(ticket, view.ticket.id)) {
          this.saveState.set({
            kind: 'uncertain',
            message: 'The server returned an unexpected update response.'
          });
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
          this.saveState.set(this.getSaveError(error, payload));
        }
      }
    });
  }

  private isCurrentView(view: ReadyState): boolean {
    return this.state() === view && this.authService.userRole() === view.role;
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
        return { kind: 'error', message: 'Ticket not found or unavailable.', retryable: false };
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

  private hasUsableUpdateResponse(ticket: TicketDetailDto, expectedId: number): boolean {
    // SQL Server rowversion is eight bytes, encoded as canonical Base64.
    return ticket?.id === expectedId &&
      typeof ticket.rowVersion === 'string' &&
      /^[A-Za-z0-9+/]{10}[AEIMQUYcgkosw048]=$/.test(ticket.rowVersion);
  }
}
