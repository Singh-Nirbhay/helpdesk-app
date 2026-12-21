import {
  HttpClient,
  provideHttpClient,
  withInterceptors
} from '@angular/common/http';

import {
  HttpTestingController,
  provideHttpClientTesting
} from '@angular/common/http/testing';

import { inject, signal } from '@angular/core';

import {
  TestBed,
  type ComponentFixture
} from '@angular/core/testing';

import { provideRouter } from '@angular/router';

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { environment } from '../../environments/environment';

import { LoginComponent } from './auth/login/login.component';
import { RegisterComponent } from './auth/register/register.component';

import { AuthService } from '../core/services/auth.service';
import { NotificationService } from '../core/services/notification.service';

import {
  authInterceptor
} from '../core/interceptors/auth.interceptor';

import {
  errorInterceptor
} from '../core/interceptors/error.interceptor';

import type {
  AuthResponse,
  LoginRequest,
  RegisterRequest
} from '../core/models/auth.models';

describe.each(['login', 'register'] as const)(
  '%s error handling',
  endpoint => {

    let fixture: ComponentFixture<
      LoginComponent | RegisterComponent
    >;

    let httpTesting: HttpTestingController;
    let notifications: NotificationService;

    const logout = vi.fn().mockResolvedValue(true);

    const url = `${environment.apiUrl}/auth/${endpoint}`;

    function element(): HTMLElement {
      return fixture.nativeElement;
    }

    function getInput(field: string): HTMLInputElement {
      const input = element().querySelector<HTMLInputElement>(
        `input[formControlName="${field}"]`
      );

      if (!input) {
        throw new Error(`Form input not found: ${field}`);
      }

      return input;
    }

    function enterValue(field: string, value: string): void {
      const input = getInput(field);

      input.value = value;

      input.dispatchEvent(
        new Event('input', { bubbles: true })
      );

      fixture.detectChanges();
    }

    function fillValidForm(): void {
      const password = 'ValidPassword1!';

      if (endpoint === 'register') {
        enterValue('fullName', 'Test Customer');
        enterValue('confirmPassword', password);
      }

      enterValue('email', 'customer@example.test');
      enterValue('password', password);
    }

    function submit(): void {
      const form = element().querySelector('form');

      if (!form) {
        throw new Error('Authentication form not found.');
      }

      form.dispatchEvent(
        new Event('submit', {
          bubbles: true,
          cancelable: true
        })
      );

      fixture.detectChanges();
    }

    function localAlert(): HTMLElement | null {
      return element().querySelector(
        `#${endpoint}-form-error`
      );
    }

    function fieldError(field: string): HTMLElement | null {
      const fieldId = field === 'fullName'
        ? 'full-name'
        : field;

      return element().querySelector(
        `#${endpoint}-${fieldId}-server-error`
      );
    }

    function expectSubmissionReleased(): void {
      expect(getInput('email').readOnly).toBe(false);
      expect(getInput('password').readOnly).toBe(false);

      if (endpoint === 'register') {
        expect(getInput('confirmPassword').readOnly).toBe(false);
      }
    }

    beforeEach(async () => {
      logout.mockClear();

      await TestBed.configureTestingModule({
        imports: [
          LoginComponent,
          RegisterComponent
        ],

        providers: [
          provideRouter([]),

          provideHttpClient(
            withInterceptors([
              authInterceptor,
              errorInterceptor
            ])
          ),

          provideHttpClientTesting(),

          {
            provide: AuthService,

            useFactory: () => {
              const http = inject(HttpClient);

              return {
                session: signal(null),
                getToken: () => null,
                logout,

                login: (payload: LoginRequest) =>
                  http.post<AuthResponse>(
                    `${environment.apiUrl}/auth/login`,
                    payload
                  ),

                register: (payload: RegisterRequest) =>
                  http.post<AuthResponse>(
                    `${environment.apiUrl}/auth/register`,
                    payload
                  )
              };
            }
          }
        ]
      }).compileComponents();

      httpTesting = TestBed.inject(
        HttpTestingController
      );

      notifications = TestBed.inject(
        NotificationService
      );

      fixture = TestBed.createComponent<
        LoginComponent | RegisterComponent
      >(
        endpoint === 'login'
          ? LoginComponent
          : RegisterComponent
      );

      fixture.detectChanges();

      await fixture.whenStable();

      fillValidForm();
    });

    afterEach(() => {
      httpTesting.verify();
    });

    it('maps validation errors without showing another form alert', async () => {
      submit();

      const errors = endpoint === 'register'
        ? {
          fullName: ['Full name was rejected.'],
          email: ['Email was rejected.'],
          password: ['Password was rejected.']
        }
        : {
          email: ['Email was rejected.'],
          password: ['Password was rejected.']
        };

      httpTesting.expectOne({
        method: 'POST',
        url
      }).flush(
        {
          title: 'Validation failed.',
          errors
        },
        {
          status: 400,
          statusText: 'Bad Request'
        }
      );

      await fixture.whenStable();

      expect(fieldError('email')?.textContent)
        .toContain('Email was rejected.');

      expect(fieldError('password')?.textContent)
        .toContain('Password was rejected.');

      if (endpoint === 'register') {
        expect(fieldError('fullName')?.textContent)
          .toContain('Full name was rejected.');
      }

      expect(localAlert()).toBeNull();
      expect(notifications.notification()).toBeNull();

      expect(getInput('email').value)
        .toBe('customer@example.test');

      expectSubmissionReleased();

      enterValue('email', 'updated@example.test');

      expect(fieldError('email')).toBeNull();

      // Editing email must not clear the password error.
      expect(fieldError('password')).not.toBeNull();
    });

    it('shows only unmatched messages in the form alert', async () => {
      submit();

      const unmatchedKey = endpoint === 'register'
        ? 'registration'
        : 'request';

      httpTesting.expectOne(url).flush(
        {
          title: 'Validation failed.',
          errors: {
            email: ['Email was rejected.'],
            [unmatchedKey]: [
              'The request could not be completed.'
            ]
          }
        },
        {
          status: 400,
          statusText: 'Bad Request'
        }
      );

      await fixture.whenStable();

      expect(fieldError('email')?.textContent)
        .toContain('Email was rejected.');

      expect(localAlert()?.textContent)
        .toContain('The request could not be completed.');

      expect(localAlert()?.textContent)
        .not.toContain('Email was rejected.');

      expect(localAlert()?.textContent)
        .not.toContain('Validation failed.');

      expect(notifications.notification()).toBeNull();
    });

    it('shows an ordinary 400 ProblemDetails message locally', async () => {
      submit();

      httpTesting.expectOne(url).flush(
        {
          title: 'Bad Request',
          detail: 'The request was rejected.'
        },
        {
          status: 400,
          statusText: 'Bad Request'
        }
      );

      await fixture.whenStable();

      expect(localAlert()?.textContent)
        .toContain('The request was rejected.');

      expect(fieldError('email')).toBeNull();
      expect(notifications.notification()).toBeNull();

      expectSubmissionReleased();
    });

    it('handles authentication endpoint 401 errors locally', async () => {
      submit();

      httpTesting.expectOne(url).flush(
        {
          title: 'Unauthorized',
          detail: endpoint === 'login'
            ? 'Invalid email or password.'
            : 'Registration is not authorized.'
        },
        {
          status: 401,
          statusText: 'Unauthorized'
        }
      );

      await fixture.whenStable();

      const expectedMessage = endpoint === 'login'
        ? 'Invalid email or password'
        : 'Registration is not authorized.';

      expect(localAlert()?.textContent)
        .toContain(expectedMessage);

      expect(logout).not.toHaveBeenCalled();
      expect(notifications.notification()).toBeNull();

      expectSubmissionReleased();
    });

    it('handles rate-limit failures locally', async () => {
      submit();

      httpTesting.expectOne(url).flush(
        null,
        {
          status: 429,
          statusText: 'Too Many Requests'
        }
      );

      await fixture.whenStable();

      expect(localAlert()?.textContent)
        .toContain('Too many attempts.');

      expect(notifications.notification()).toBeNull();

      expectSubmissionReleased();
    });

    it('delegates server failures to the global notification system', async () => {
      submit();

      httpTesting.expectOne(url).flush(
        {
          detail: 'Private database exception',
          traceId: 'trace-auth-500'
        },
        {
          status: 500,
          statusText: 'Internal Server Error'
        }
      );

      await fixture.whenStable();

      expect(notifications.notification()).toEqual({
        message: 'An unexpected server error occurred. Please try again or contact support.',
        traceId: 'trace-auth-500'
      });

      expect(localAlert()).toBeNull();
      expect(logout).not.toHaveBeenCalled();

      expect(getInput('email').value)
        .toBe('customer@example.test');

      expectSubmissionReleased();

      httpTesting.expectNone(url);
    });

    it('delegates network failures without displaying a local error', async () => {
      submit();

      httpTesting.expectOne(url).error(
        new ProgressEvent('error')
      );

      await fixture.whenStable();

      expect(notifications.notification()).toEqual({
        message: 'Unable to connect to the server. Check your connection and try again.',
        traceId: null
      });

      expect(localAlert()).toBeNull();
      expect(logout).not.toHaveBeenCalled();

      expect(getInput('email').value)
        .toBe('customer@example.test');

      expectSubmissionReleased();

      httpTesting.expectNone(url);
    });

    it('prevents duplicate submissions and locks editing while pending', async () => {
      submit();
      submit();

      const request = httpTesting.expectOne({
        method: 'POST',
        url
      });

      expect(getInput('email').readOnly).toBe(true);
      expect(getInput('password').readOnly).toBe(true);

      if (endpoint === 'register') {
        expect(getInput('fullName').readOnly).toBe(true);

        expect(getInput('confirmPassword').readOnly).toBe(true);

        expect(request.request.body).not.toHaveProperty(
          'confirmPassword'
        );
      }

      request.flush(
        {
          title: 'Bad Request',
          detail: 'The request was rejected.'
        },
        {
          status: 400,
          statusText: 'Bad Request'
        }
      );

      await fixture.whenStable();

      expectSubmissionReleased();

      if (endpoint === 'register') {
        expect(getInput('fullName').readOnly).toBe(false);
      }

      httpTesting.expectNone(url);
    });
  }
);
