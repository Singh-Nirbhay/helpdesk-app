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

import { environment } from '../../../environments/environment';

import { AuthService } from '../../core/services/auth.service';

import {
  NotificationService
} from '../../core/services/notification.service';

import {
  authInterceptor
} from '../../core/interceptors/auth.interceptor';

import {
  errorInterceptor
} from '../../core/interceptors/error.interceptor';

import type {
  AuthResponse,
  AppRole,
  CurrentUser
} from '../../core/models/auth.models';

import { DashboardComponent } from './dashboard.component';

const profileUrl =
  `${environment.apiUrl}/auth/me`;

const currentUser: CurrentUser = {
  id: 'customer-id',
  email: 'customer@example.test',
  role: 'Customer'
};

describe('Dashboard error ownership', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let httpTesting: HttpTestingController;
  let notifications: NotificationService;

  const logout = vi.fn();

  function element(): HTMLElement {
    return fixture.nativeElement;
  }

  function localError(): HTMLElement | null {
    return element().querySelector(
      '.dashboard-profile-error'
    );
  }

  function recoveryPanel(): HTMLElement | null {
    return element().querySelector(
      '.dashboard-profile-recovery'
    );
  }

  function loadingPanel(): HTMLElement | null {
    return element().querySelector(
      '.dashboard-profile-loading'
    );
  }

  function readyPanel(): HTMLElement | null {
    return element().querySelector(
      '#dashboard-profile-ready'
    );
  }

  function failProfileRequest(
    status: number,
    body: object | null = null
  ): void {
    httpTesting.expectOne({
      method: 'GET',
      url: profileUrl
    }).flush(body, {
      status,
      statusText: 'Request failed'
    });

    fixture.detectChanges();
  }

  function retryProfile(): void {
    const button = recoveryPanel()
      ?.querySelector<HTMLButtonElement>('button');

    if (!button) {
      throw new Error(
        'Profile Retry button was not rendered.'
      );
    }

    button.click();

    fixture.detectChanges();
  }

  beforeEach(async () => {
    logout.mockReset();
    logout.mockResolvedValue(true);

    await TestBed.configureTestingModule({
      imports: [DashboardComponent],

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

            const session = signal<AuthResponse | null>({
                    accessToken: 'test-token',
                    email: currentUser.email,
                    fullName: 'Test Customer',
                    role: 'Customer',
                    expiresAtUtc: new Date(
                      Date.now() + 60 * 60 * 1000
                    ).toISOString(),
                    userId: currentUser.id
                  });

            return {
              session: session.asReadonly(),

              isAuthenticated: signal(true),

              userRole: signal<AppRole | null>(
                'Customer'
              ),

              getToken: () => 'test-token',

              logout,

              getMe: () =>
                http.get<CurrentUser>(profileUrl)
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

    fixture = TestBed.createComponent(
      DashboardComponent
    );

    fixture.detectChanges();
  });

  afterEach(() => {
    httpTesting.verify();
  });

  it.each([500, 503])(
    'delegates status %i to the global notification system',
    status => {
      failProfileRequest(status, {
        detail: 'Private server exception',
        traceId: 'trace-dashboard'
      });

      expect(notifications.notification()).toEqual({
        message: 'An unexpected server error occurred. Please try again or contact support.',
        traceId: 'trace-dashboard'
      });

      expect(localError()).toBeNull();
      expect(recoveryPanel()).not.toBeNull();
      expect(loadingPanel()).toBeNull();
      expect(readyPanel()).toBeNull();

      expect(logout).not.toHaveBeenCalled();

      httpTesting.expectNone(profileUrl);
    }
  );

  it('delegates network failures without a duplicate alert', () => {
    httpTesting.expectOne(profileUrl).error(
      new ProgressEvent('error')
    );

    fixture.detectChanges();

    expect(notifications.notification()).toEqual({
      message: 'Unable to connect to the server. Check your connection and try again.',
      traceId: null
    });

    expect(localError()).toBeNull();
    expect(recoveryPanel()).not.toBeNull();
    expect(loadingPanel()).toBeNull();

    httpTesting.expectNone(profileUrl);
  });

  it('leaves 401 handling to authInterceptor without offering retry', () => {
    failProfileRequest(401, {
      title: 'Unauthorized'
    });

    expect(logout).toHaveBeenCalledOnce();

    expect(notifications.notification()).toBeNull();
    expect(localError()).toBeNull();
    expect(loadingPanel()).toBeNull();
    expect(readyPanel()).toBeNull();

    expect(recoveryPanel()).not.toBeNull();

    expect(
      recoveryPanel()?.querySelector('button')
    ).toBeNull();
  });

  it.each([
    [
      403,
      'You do not have permission to access this profile information.'
    ],
    [
      404,
      'Your profile information is unavailable.'
    ]
  ] as const)(
    'displays status %i locally',
    (status, expectedMessage) => {
      failProfileRequest(status);

      expect(localError()?.textContent)
        .toContain(expectedMessage);

      expect(
        localError()?.getAttribute('role')
      ).toBe('alert');

      expect(
        localError()?.querySelector('button')
      ).toBeNull();

      expect(recoveryPanel()).toBeNull();
      expect(loadingPanel()).toBeNull();
      expect(notifications.notification()).toBeNull();

      expect(logout).not.toHaveBeenCalled();
    }
  );

  it('displays an ordinary 400 ProblemDetails message locally', () => {
    failProfileRequest(400, {
      title: 'Bad Request',
      detail: 'The profile request is invalid.'
    });

    expect(localError()?.textContent)
      .toContain('The profile request is invalid.');

    expect(
      localError()?.querySelector('button')
    ).not.toBeNull();

    expect(recoveryPanel()).toBeNull();
    expect(notifications.notification()).toBeNull();
  });

  it('recovers through manual retry after a server failure', () => {
    failProfileRequest(500, {
      traceId: 'trace-retry'
    });

    expect(recoveryPanel()).not.toBeNull();

    // Represents dismissal through the application shell.
    notifications.dismiss();

    retryProfile();

    expect(loadingPanel()).not.toBeNull();
    expect(recoveryPanel()).toBeNull();

    httpTesting.expectOne({
      method: 'GET',
      url: profileUrl
    }).flush(currentUser);

    fixture.detectChanges();

    expect(readyPanel()).not.toBeNull();

    expect(readyPanel()?.textContent)
      .toContain(currentUser.email);

    expect(readyPanel()?.textContent)
      .toContain(currentUser.role);

    expect(loadingPanel()).toBeNull();
    expect(localError()).toBeNull();
    expect(recoveryPanel()).toBeNull();
    expect(notifications.notification()).toBeNull();

    httpTesting.expectNone(profileUrl);
  });

  it('cancels a pending profile request when destroyed', () => {
    const request = httpTesting.expectOne({
      method: 'GET',
      url: profileUrl
    });

    fixture.destroy();

    expect(request.cancelled).toBe(true);
    expect(notifications.notification()).toBeNull();
  });
});
