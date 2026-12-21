import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  signal
} from '@angular/core';

import {
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators
} from '@angular/forms';

import {
  ActivatedRoute,
  Router,
  RouterLink
} from '@angular/router';

import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize, switchMap } from 'rxjs';
import { RevealNoticeDirective } from '../../../shared/directives/reveal-notice.directive';
import { AuthService } from '../../../core/services/auth.service';

import type {
  LoginRequest
} from '../../../core/models/auth.models';

import {
  isGlobalHttpError,
  parseApiError
} from '../../../core/utils/api-error.utils';

import {
  resolveFormError
} from '../../../core/utils/form-validation.utils';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [
  ReactiveFormsModule,
  RouterLink,
  RevealNoticeDirective
],
  templateUrl: './login.component.html',
  styleUrl: '../auth-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class LoginComponent {

  private readonly fb = inject(NonNullableFormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly isSubmitting = signal(false);

  protected readonly errorMessage = signal<string | null>(null);

  protected readonly form = this.fb.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required]]
  });

  protected submit(): void {
    if (this.isSubmitting()) {
      return;
    }

    this.errorMessage.set(null);

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const payload: LoginRequest = this.form.getRawValue();

    this.isSubmitting.set(true);

    this.authService.login(payload)
      .pipe(
        switchMap(() =>
          this.router.navigateByUrl(
            this.getReturnUrl(),
            { replaceUrl: true }
          ).catch(() => false)
        ),

        takeUntilDestroyed(this.destroyRef),

        finalize(() => {
          this.isSubmitting.set(false);
        })
      )
      .subscribe({
        next: navigated => {
          if (!navigated) {
            this.errorMessage.set(
              'Signed in successfully, but unable to open the requested page.'
            );
          }
        },

        error: (error: unknown) => {
          this.errorMessage.set(
            this.getLoginError(error)
          );
        }
      });
  }

  private getReturnUrl(): string {
    const returnUrl =
      this.route.snapshot.queryParamMap.get('returnUrl');

    if (
      !returnUrl ||
      !returnUrl.startsWith('/') ||
      returnUrl.startsWith('//')
    ) {
      return '/dashboard';
    }

    try {
      const path = decodeURIComponent(
        returnUrl.split(/[?#]/, 1)[0]
      );

      if (
        path.startsWith('//') ||
        path.includes('\\') ||
        /^\/(login|register)(?:[;/]|$)/i.test(path)
      ) {
        return '/dashboard';
      }

      return returnUrl;

    } catch {
      return '/dashboard';
    }
  }

  private getLoginError(error: unknown): string | null {
    if (isGlobalHttpError(error)) {
      return null;
    }

    const parsed = parseApiError(error);

    switch (parsed.status) {
      case 400:
        return resolveFormError(this.form, parsed);

      case 401:
        return 'Invalid email or password';

      case 429:
        return 'Too many attempts. Please try again later.';

      case null:
        return 'Unable to sign in. Please try again.';

      default:
        return parsed.message;
    }
  }
}
