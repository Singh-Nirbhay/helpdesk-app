import {
  ChangeDetectionStrategy, Component, DestroyRef, inject, input, output, signal,
  type OnInit
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { first } from 'rxjs';
import { AuthService } from '../../../../core/services/auth.service';
import type { AuthenticatedSessionContext } from '../../../../core/models/auth.models';
import { RevealNoticeDirective } from '../../../../shared/directives/reveal-notice.directive';
import type {
  AssigneeLookupItemDto, HandoverTicketRequestDto, TicketDetailDto
} from '../../models/ticket.models';
import { TicketService } from '../../services/ticket.service';
import { canHandoverTicket } from '../../ticket.permissions';

type Recipients =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'ready'; users: AssigneeLookupItemDto[] };

@Component({
  selector: 'app-ticket-handover',
  standalone: true,
  imports: [ReactiveFormsModule, RevealNoticeDirective],
  templateUrl: './ticket-handover.html',
  styleUrl: './ticket-handover.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TicketHandover implements OnInit {
  readonly ticket = input.required<TicketDetailDto>();
  readonly session = input.required<AuthenticatedSessionContext>();
  readonly locked = input.required<boolean>();
  readonly pending = input.required<boolean>();
  readonly failure = input.required<string | null>();
  readonly cancelled = output<void>();
  readonly submitted = output<Pick<HandoverTicketRequestDto, 'toUserId' | 'reason'>>();

  private readonly service = inject(TicketService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly recipients = signal<Recipients>({ kind: 'loading' });
  protected readonly form = new FormGroup({
    toUserId: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(450)]
    }),
    reason: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/\S/), Validators.maxLength(500)]
    })
  });

  ngOnInit(): void {
    this.loadRecipients();
  }

  protected loadRecipients(): void {
    if (!this.canAct()) return;

    this.recipients.set({ kind: 'loading' });
    this.service.getAssignees().pipe(
      first(),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: users => {
        if (!this.canAct()) return;

        if (!Array.isArray(users)) {
          this.recipients.set({ kind: 'failed' });
          return;
        }

        const eligible = users.filter(user =>
          typeof user?.id === 'string' && user.id.length > 0 &&
          user.id.length <= 450 && user.id.trim() === user.id &&
          user.id !== this.ticket().assignedToId &&
          typeof user.name === 'string' && user.name.trim().length > 0
        );
        this.recipients.set({ kind: 'ready', users: eligible });
      },
      error: () => {
        if (this.canAct()) this.recipients.set({ kind: 'failed' });
      }
    });
  }

  protected submit(): void {
    const options = this.recipients();
    if (!this.canAct() || options.kind !== 'ready') return;

    this.form.markAllAsTouched();
    const { toUserId, reason } = this.form.getRawValue();

    if (!options.users.some(user => user.id === toUserId)) {
      this.form.controls.toUserId.setErrors({ unavailable: true });
    }
    if (this.form.invalid) return;

    this.submitted.emit({ toUserId, reason: reason.trim() });
  }

  private canAct(): boolean {
    return !this.locked() &&
      this.auth.isCurrentSession(this.session()) &&
      canHandoverTicket(this.session(), this.ticket());
  }
}
