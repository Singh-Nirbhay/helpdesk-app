import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal
} from '@angular/core';

import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators
} from '@angular/forms';

import { Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RevealNoticeDirective } from '../../../../shared/directives/reveal-notice.directive';
import { TicketService } from '../../services/ticket.service';

import type {
  CreateTicketRequestDto,
  LookupsResponseDto,
  TicketDetailDto
} from '../../models/ticket.models';

import {
  isGlobalHttpError,
  parseApiError
} from '../../../../core/utils/api-error.utils';

import {
  resolveFormError
} from '../../../../core/utils/form-validation.utils';

type LookupState =
  | { kind: 'loading' }
  | { kind: 'ready'; lookups: LookupsResponseDto }
  | { kind: 'error'; message: string }
  | { kind: 'unavailable' };

type SubmissionState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'error'; message: string }
  | { kind: 'created'; ticketId: number }
  | { kind: 'uncertain'; message: string | null };

@Component({
  selector: 'app-ticket-create',
  standalone: true,
  imports: [
   ReactiveFormsModule,
   RouterLink,
   RevealNoticeDirective
  ],
  templateUrl: './ticket-create.html',
  styleUrl: './ticket-create.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TicketCreate {
  private readonly ticketService = inject(TicketService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly lookupState =
    signal<LookupState>({ kind: 'loading' });

  protected readonly submissionState =
    signal<SubmissionState>({ kind: 'idle' });

  protected readonly isSaving = computed(() =>
    this.submissionState().kind === 'saving'
  );

  protected readonly isSubmissionLocked = computed(() => {
    const kind = this.submissionState().kind;

    return kind === 'saving'
      || kind === 'created'
      || kind === 'uncertain';
  });

  protected readonly form = new FormGroup({
    title: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.pattern(/\S/),
        Validators.maxLength(200)
      ]
    }),

    description: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.pattern(/\S/),
        Validators.maxLength(4000)
      ]
    }),

    categoryId: new FormControl<number | null>(null, {
      validators: [
        Validators.required,
        Validators.min(1)
      ]
    }),

    priorityId: new FormControl<number | null>(null, {
      validators: [
        Validators.required,
        Validators.min(1)
      ]
    })
  });

  constructor() {
    this.loadLookups();
  }

  protected retryLookups(): void {
    const kind = this.lookupState().kind;

    if (kind === 'error' || kind === 'unavailable') {
      this.loadLookups();
    }
  }

  protected submit(): void {
    if (!this.canSubmit()) {
      return;
    }

    this.submissionState.set({ kind: 'idle' });

    this.form.markAllAsTouched();

    if (!this.form.valid) {
      return;
    }

    const payload = this.buildCreateRequest();

    if (payload === null) {
      return;
    }

    this.createTicket(payload);
  }

  private canSubmit(): boolean {
    return this.lookupState().kind === 'ready'
      && !this.isSubmissionLocked();
  }

  private loadLookups(): void {
    this.lookupState.set({ kind: 'loading' });

    this.ticketService.getLookups()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: lookups => {
          this.lookupState.set({
            kind: 'ready',
            lookups
          });
        },

        error: (error: unknown) => {
          this.lookupState.set(
            this.getLookupFailure(error)
          );
        }
      });
  }

  private getLookupFailure(error: unknown): LookupState {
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
          message: 'You do not have permission to load ticket options.'
        };

      case null:
        return {
          kind: 'error',
          message: 'Unable to load ticket options. Please try again.'
        };

      default:
        return {
          kind: 'error',
          message: parsed.message
        };
    }
  }

  private buildCreateRequest(): CreateTicketRequestDto | null {
    const {
      title,
      description,
      categoryId,
      priorityId
    } = this.form.getRawValue();

    if (categoryId === null || priorityId === null) {
      return null;
    }

    return {
      title: title.trim(),
      description: description.trim(),
      categoryId,
      priorityId
    };
  }

  private createTicket(payload: CreateTicketRequestDto): void {
    this.submissionState.set({ kind: 'saving' });

    this.ticketService.create(payload)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ticket => {
          this.handleCreatedTicket(ticket);
        },

        error: (error: unknown) => {
          this.submissionState.set(
            this.getSubmissionFailure(error)
          );
        }
      });
  }

  private handleCreatedTicket(ticket: TicketDetailDto): void {
    if (!Number.isInteger(ticket?.id) || ticket.id <= 0) {
      this.submissionState.set({
        kind: 'uncertain',
        message: 'The server returned an unexpected creation response.'
      });

      return;
    }

    this.submissionState.set({
      kind: 'created',
      ticketId: ticket.id
    });

    // Keep the confirmed-created state even if navigation fails.
    void this.router.navigate(
      ['/tickets', ticket.id],
      { replaceUrl: true }
    ).catch(() => false);
  }

  private getSubmissionFailure(
    error: unknown
  ): SubmissionState {
    if (isGlobalHttpError(error)) {
      return {
        kind: 'uncertain',
        message: null
      };
    }

    const parsed = parseApiError(error);

    switch (parsed.status) {
      case 400:
        return this.getValidationFailure(parsed);

      case 401:
        return { kind: 'idle' };

      case 403:
        return {
          kind: 'error',
          message: 'You do not have permission to create tickets.'
        };
    }

    if (this.isUncertainOutcome(parsed.status)) {
      return {
        kind: 'uncertain',
        message: 'Ticket creation could not be confirmed.'
      };
    }

    return {
      kind: 'error',
      message: parsed.message
    };
  }

  private getValidationFailure(
    error: ReturnType<typeof parseApiError>
  ): SubmissionState {
    const message = resolveFormError(
      this.form,
      error,
      ['title', 'description', 'categoryId', 'priorityId']
    );

    return message === null
      ? { kind: 'idle' }
      : { kind: 'error', message };
  }

  private isUncertainOutcome(status: number | null): boolean {
    return status === null
      || status === 408
      || status < 400
      || status >= 500;
  }
}
