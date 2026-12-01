import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal
} from '@angular/core';



import { HttpErrorResponse } from '@angular/common/http';

import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators
} from '@angular/forms';

import { Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { TicketService } from '../../services/ticket.service';

import type {
  CreateTicketRequestDto,
  LookupsResponseDto
} from '../../models/ticket.models';

type LookupState =
  | { kind: 'loading' }
  | { kind: 'ready'; data: LookupsResponseDto }
  | { kind: 'error'; message: string };

type SubmissionState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'error'; message: string }
  | { kind: 'created'; ticketId: number }
  | { kind: 'uncertain' };

@Component({
  selector: 'app-ticket-create',
  standalone: true,
  imports: [ReactiveFormsModule, RouterLink],
  templateUrl: './ticket-create.html',
  styleUrl: './ticket-create.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TicketCreate {

  private readonly ticketService = inject(TicketService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly lookupState = signal<LookupState>({
    kind: 'loading'
  });

  protected readonly submissionState = signal<SubmissionState>({
    kind: 'idle'
  });

  protected readonly isSaving = computed(() =>
    this.submissionState().kind === 'saving'
  );

  private readonly isSubmissionLocked = computed(() => {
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

    categoryId: new FormControl<number | null>(null, [
      Validators.required,
      Validators.min(1)
    ]),

    priorityId: new FormControl<number | null>(null, [
      Validators.required,
      Validators.min(1)
    ])
  });

  constructor() {
    this.loadLookups();
  }

  protected retryLookups(): void {
    if (this.lookupState().kind === 'error') {
      this.loadLookups();
    }
  }

  protected submit(): void {
    if (
      this.isSubmissionLocked() ||
      this.lookupState().kind !== 'ready'
    ) {
      return;
    }

    this.submissionState.set({ kind: 'idle' });
    this.form.markAllAsTouched();

    if (this.form.invalid) {
      return;
    }

    const payload = this.buildCreatePayload();

    if (payload === null) {
      return;
    }

    this.createTicket(payload);
  }

  private loadLookups(): void {
    this.lookupState.set({ kind: 'loading' });

    this.ticketService.getLookups()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: data => {
          this.lookupState.set({
            kind: 'ready',
            data
          });
        },

        error: () => {
          this.lookupState.set({
            kind: 'error',
            message: 'Unable to load categories and priorities. Please try again.'
          });
        }
      });
  }

  private buildCreatePayload(): CreateTicketRequestDto | null {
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

  private createTicket(
    payload: CreateTicketRequestDto
  ): void {
    this.submissionState.set({ kind: 'saving' });

    this.ticketService.create(payload)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ticket => {
          this.submissionState.set({
            kind: 'created',
            ticketId: ticket.id
          });

          void this.navigateToCreatedTicket(ticket.id);
        },

        error: (error: unknown) => {
          this.submissionState.set({
            kind: 'error',
            message: this.getSubmissionErrorMessage(error)
          });
        }
      });
  }

  private async navigateToCreatedTicket(
    ticketId: number
  ): Promise<void> {
    try {
      await this.router.navigate(
        ['/tickets', ticketId],
        { replaceUrl: true }
      );
    } catch {
      // The success state provides a fallback ticket link.
      // Do not turn a successful creation into a failed submission.
    }
  }

  private getSubmissionErrorMessage(
    error: unknown
  ): string {
    if (error instanceof HttpErrorResponse) {
      switch (error.status) {
        case 400:
          return 'The ticket details are invalid. Check your fields, category and priority.';

        case 401:
          return 'Your session has expired. Please sign in again.';

        case 403:
          return 'You do not have permission to create tickets.';

        case 0:
          return 'The connection was interrupted. Check your ticket list before submitting again.';
      }
    }

    return 'Creation could not be confirmed. Check your ticket list before trying again.';
  }
}
