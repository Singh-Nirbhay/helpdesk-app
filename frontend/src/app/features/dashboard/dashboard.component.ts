import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  signal
} from '@angular/core';

import type { OnInit } from '@angular/core';

import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RevealNoticeDirective } from '../../shared/directives/reveal-notice.directive';
import { AuthService } from '../../core/services/auth.service';

import type {
  CurrentUser
} from '../../core/models/auth.models';

import {
  isGlobalHttpError,
  parseApiError
} from '../../core/utils/api-error.utils';

type ProfileFailureState =
  | {
    kind: 'error';
    message: string;
    retryable: boolean;
  }
  | {
    kind: 'unavailable';
    retryable: boolean;
  };

type ProfileState =
  | { kind: 'loading' }
  | { kind: 'ready'; user: CurrentUser }
  | ProfileFailureState;

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [RevealNoticeDirective],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class DashboardComponent implements OnInit {

  private readonly authService = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly profileState =
    signal<ProfileState>({ kind: 'loading' });

  ngOnInit(): void {
    this.loadProfile();
  }

  protected reloadProfile(): void {
    const state = this.profileState();

    if (state.kind === 'loading') {
      return;
    }

    if (
      (state.kind === 'error' ||
        state.kind === 'unavailable') &&
      !state.retryable
    ) {
      return;
    }

    this.loadProfile();
  }

  private loadProfile(): void {
    this.profileState.set({ kind: 'loading' });

    this.authService.getMe()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: user => {
          this.profileState.set({
            kind: 'ready',
            user
          });
        },

        error: (error: unknown) => {
          this.profileState.set(
            this.getProfileFailure(error)
          );
        }
      });
  }

  private getProfileFailure(
    error: unknown
  ): ProfileFailureState {
    if (isGlobalHttpError(error)) {
      return {
        kind: 'unavailable',
        retryable: true
      };
    }

    const parsed = parseApiError(error);

    switch (parsed.status) {
      case 401:
        return {
          kind: 'unavailable',
          retryable: false
        };

      case 403:
        return {
          kind: 'error',
          message: 'You do not have permission to access this profile information.',
          retryable: false
        };

      case 404:
        return {
          kind: 'error',
          message: 'Your profile information is unavailable.',
          retryable: false
        };

      case null:
        return {
          kind: 'error',
          message: 'Unable to load your profile. Please try again.',
          retryable: true
        };

      default:
        return {
          kind: 'error',
          message: parsed.message,
          retryable: true
        };
    }
  }
}
