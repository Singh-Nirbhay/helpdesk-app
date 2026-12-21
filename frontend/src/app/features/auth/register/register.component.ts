import { HttpErrorResponse } from '@angular/common/http';

import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  signal
} from '@angular/core';

import {
  isGlobalHttpError,
  parseApiError
} from '../../../core/utils/api-error.utils';

import {
  resolveFormError
} from '../../../core/utils/form-validation.utils';

import {
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators
} from '@angular/forms';

import type { ValidatorFn } from '@angular/forms';

import { Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RevealNoticeDirective } from '../../../shared/directives/reveal-notice.directive';
import { finalize, switchMap } from 'rxjs';

import { AuthService } from '../../../core/services/auth.service';

import type {
  RegisterRequest
} from '../../../core/models/auth.models';

const passwordComplexityValidator: ValidatorFn = control => {
  const password: unknown = control.value;

  // Empty values are handled by Validators.required.
  if (password === '') {
    return null;
  }

  if (typeof password !== 'string') {
    return { passwordComplexity: true };
  }

  const hasUppercase = /[A-Z]/.test(password);
  const hasLowercase = /[a-z]/.test(password);
  const hasDigit = /[0-9]/.test(password);
  const hasNonAlphanumeric = /[^A-Za-z0-9]/.test(password);

  return (
    hasUppercase &&
    hasLowercase &&
    hasDigit &&
    hasNonAlphanumeric
  )
    ? null
    : { passwordComplexity: true };
};

const passwordsMatchValidator: ValidatorFn = control => {
  const password: unknown =
    control.get('password')?.value;

  const confirmation: unknown =
    control.get('confirmPassword')?.value;

  // Required validators handle empty fields independently.
  if (
    typeof password !== 'string' ||
    typeof confirmation !== 'string' ||
    password === '' ||
    confirmation === ''
  ) {
    return null;
  }

  return password === confirmation
    ? null
    : { passwordMismatch: true };
};

@Component({
  selector: 'app-register',
  standalone: true,
  imports: [
   ReactiveFormsModule,
   RouterLink,
   RevealNoticeDirective
  ],
  templateUrl: './register.component.html',
  styleUrl: '../auth-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class RegisterComponent {

  private readonly fb = inject(NonNullableFormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly isSubmitting = signal(false);

  protected readonly errorMessage = signal<string | null>(null);

  protected readonly form = this.fb.group({
    fullName: ['', [
      Validators.required,
      Validators.minLength(2),
      Validators.maxLength(150),
      Validators.pattern(/\S[\s\S]*\S/)
    ]],

    email: ['', [
      Validators.required,
      Validators.email,
      Validators.maxLength(256)
    ]],

    password: ['', [
      Validators.required,
      Validators.minLength(12),
      Validators.maxLength(128),
      passwordComplexityValidator
    ]],

    confirmPassword: ['', [
      Validators.required
    ]]
  }, {
    validators: passwordsMatchValidator
  });

  protected shouldShowConfirmPasswordError(): boolean {
    const confirmation = this.form.controls.confirmPassword;

    return confirmation.touched && (
      confirmation.invalid ||
      this.form.hasError('passwordMismatch')
    );
  }


  protected submit(): void {
    if (this.isSubmitting()) {
      return;
    }

    this.errorMessage.set(null);

    this.form.controls.fullName.setValue(
      this.form.controls.fullName.value.trim()
    );

    this.form.controls.email.setValue(
      this.form.controls.email.value.trim()
    );

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const { fullName, email, password } = this.form.getRawValue();

    const payload: RegisterRequest = {
      fullName,
      email,
      password
    };

    this.isSubmitting.set(true);

    this.authService.register(payload)
      .pipe(
        switchMap(() =>
          this.router.navigateByUrl('/dashboard', {
            replaceUrl: true
          }).catch(() => false)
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
              'Account created successfully, but unable to open the dashboard.'
            );
          }
        },

        error: (error: unknown) => {
          this.errorMessage.set(
            this.getRegisterError(error)
          );
        }
      });
  }

  private getRegisterError(error: unknown): string | null {
    if (isGlobalHttpError(error)) {
      return null;
    }

    const parsed = parseApiError(error);

    switch (parsed.status) {
      case 400:
        return resolveFormError(
          this.form,
          parsed,
          ['fullName', 'email', 'password']
        );

      case 429:
        return 'Too many attempts. Please try again later.';

      case null:
        return 'Unable to complete registration. Please try again.';

      default:
        return parsed.message;
    }
  }
}
