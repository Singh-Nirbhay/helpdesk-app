import {
  HttpClient,
  HttpErrorResponse,
  HttpRequest,
  provideHttpClient,
  withInterceptors
} from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting
} from '@angular/common/http/testing';

import { TestBed } from '@angular/core/testing';
import { Component, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { firstValueFrom, throwError } from 'rxjs';
import type { AuthResponse } from '../models/auth.models';

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { environment } from '../../../environments/environment';

import { AuthService } from '../services/auth.service';
import { NotificationService } from '../services/notification.service';

import { authInterceptor } from './auth.interceptor';
import { errorInterceptor } from './error.interceptor';

const apiUrl = environment.apiUrl.replace(/\/+$/, '');
const ticketsUrl = `${apiUrl}/tickets`;

describe('errorInterceptor', () => {
  let http: HttpClient;
  let httpTesting: HttpTestingController;
  let notifications: NotificationService;

  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),

        provideHttpClient(
          withInterceptors([errorInterceptor])
        ),

        provideHttpClientTesting()
      ]
    });

    http = TestBed.inject(HttpClient);

    httpTesting = TestBed.inject(
      HttpTestingController
    );

    notifications = TestBed.inject(
      NotificationService
    );
  });

  afterEach(() => {
    try {
      httpTesting.verify();
    } finally {
      try {
        TestBed.resetTestingModule();
      } finally {
        sessionStorage.clear();
        vi.restoreAllMocks();
      }
    }
  });

  it.each([500, 502, 503, 599])(
    'publishes a safe global notification for status %i',
    status => {
      const publish = vi.spyOn(notifications, 'showError');
      const onError = vi.fn();

      http.get(ticketsUrl).subscribe({
        error: onError
      });

      httpTesting.expectOne(ticketsUrl).flush(
        {
          title: 'Internal server failure',
          detail: 'Private database exception',
          traceId: 'trace-123'
        },
        {
          status,
          statusText: 'Server Error'
        }
      );

      const expectedNotification = {
        message: 'An unexpected server error occurred. Please try again or contact support.',
        traceId: 'trace-123'
      };

      expect(publish).toHaveBeenCalledExactlyOnceWith(expectedNotification);
      expect(notifications.notification()).toEqual(expectedNotification);

      expect(onError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ status })
      );
    }
  );

  it('handles a server failure without a structured body', () => {
    const onError = vi.fn();

    http.get(ticketsUrl).subscribe({
      error: onError
    });

    httpTesting.expectOne(ticketsUrl).flush(
      '<html>Proxy failure</html>',
      {
        status: 502,
        statusText: 'Bad Gateway'
      }
    );

    expect(notifications.notification()).toEqual({
      message: 'An unexpected server error occurred. Please try again or contact support.',
      traceId: null
    });

    expect(onError).toHaveBeenCalledOnce();
  });

  it('publishes a notification for a network failure', () => {
    const publish = vi.spyOn(notifications, 'showError');
    const onError = vi.fn();

    http.get(ticketsUrl).subscribe({
      error: onError
    });

    httpTesting.expectOne(ticketsUrl).error(
      new ProgressEvent('error')
    );

    const expectedNotification = {
      message: 'Unable to connect to the server. Check your connection and try again.',
      traceId: null
    };

    expect(publish).toHaveBeenCalledExactlyOnceWith(expectedNotification);
    expect(notifications.notification()).toEqual(expectedNotification);

    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ status: 0 })
    );
  });

  it.each([400, 401, 403, 404, 409, 422, 429])(
    'remains silent for status %i',
    status => {
      const publish = vi.spyOn(notifications, 'showError');
      const onError = vi.fn();

      http.get(ticketsUrl).subscribe({
        error: onError
      });

      httpTesting.expectOne(ticketsUrl).flush(
        {
          title: 'Request failed',
          traceId: 'trace-123'
        },
        {
          status,
          statusText: 'Request Error'
        }
      );

      expect(publish).not.toHaveBeenCalled();
      expect(notifications.notification()).toBeNull();

      expect(onError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ status })
      );
    }
  );

  it.each([
    'https://example.invalid/api/tickets',
    `${apiUrl}-other/tickets`
  ])(
    'ignores server failures outside the API boundary: %s',
    url => {
      const onError = vi.fn();

      http.get(url).subscribe({
        error: onError
      });

      httpTesting.expectOne(url).flush(
        null,
        {
          status: 500,
          statusText: 'Server Error'
        }
      );

      expect(notifications.notification()).toBeNull();
      expect(onError).toHaveBeenCalledOnce();
    }
  );

  it('does not notify on a successful request', () => {
    const onSuccess = vi.fn();

    http.get(ticketsUrl).subscribe(onSuccess);

    httpTesting.expectOne(ticketsUrl).flush([]);

    expect(onSuccess).toHaveBeenCalledExactlyOnceWith([]);

    expect(notifications.notification()).toBeNull();
  });

  it('rethrows the original HTTP error without replacing it', () => {
    const originalError = new HttpErrorResponse({
      status: 500,
      error: {
        traceId: 'trace-original'
      }
    });

    const onError = vi.fn();

    TestBed.runInInjectionContext(() => {
      errorInterceptor(
        new HttpRequest('GET', ticketsUrl),
        () => throwError(() => originalError)
      ).subscribe({
        error: onError
      });
    });

    expect(onError).toHaveBeenCalledOnce();

    expect(onError.mock.calls[0][0]).toBe(originalError);

    expect(notifications.notification()?.traceId)
      .toBe('trace-original');
  });

  it('propagates non-HTTP exceptions without a notification', () => {
    const originalError = new Error(
      'Unexpected application exception'
    );

    const onError = vi.fn();

    TestBed.runInInjectionContext(() => {
      errorInterceptor(
        new HttpRequest('GET', ticketsUrl),
        () => throwError(() => originalError)
      ).subscribe({
        error: onError
      });
    });

    expect(onError).toHaveBeenCalledOnce();

    expect(onError.mock.calls[0][0]).toBe(originalError);

    expect(notifications.notification()).toBeNull();
  });

  it('replaces an existing global notification', () => {
    const onError = vi.fn();

    http.get(ticketsUrl).subscribe({
      error: onError
    });

    httpTesting.expectOne(ticketsUrl).flush(
      { traceId: 'trace-first' },
      { status: 500, statusText: 'Server Error' }
    );

    expect(notifications.notification()?.traceId)
      .toBe('trace-first');

    http.get(ticketsUrl).subscribe({
      error: onError
    });

    httpTesting.expectOne(ticketsUrl).flush(
      { traceId: 'trace-second' },
      { status: 503, statusText: 'Service Unavailable' }
    );

    expect(notifications.notification()?.traceId)
      .toBe('trace-second');

    expect(onError).toHaveBeenCalledTimes(2);
  });

  it('does not clear a notification after an unrelated success', () => {
    notifications.showError({
      message: 'Earlier server failure.',
      traceId: 'trace-earlier'
    });

    http.get(ticketsUrl).subscribe();

    httpTesting.expectOne(ticketsUrl).flush([]);

    expect(notifications.notification()).toEqual({
      message: 'Earlier server failure.',
      traceId: 'trace-earlier'
    });
  });

  it('does not retry a failed POST request', () => {
    const onError = vi.fn();

    http.post(ticketsUrl, {
      title: 'VPN issue',
      description: 'Unable to connect.',
      categoryId: 2,
      priorityId: 3
    }).subscribe({
      error: onError
    });

    httpTesting.expectOne({
      method: 'POST',
      url: ticketsUrl
    }).flush(
      null,
      {
        status: 503,
        statusText: 'Service Unavailable'
      }
    );

    expect(onError).toHaveBeenCalledOnce();

    httpTesting.expectNone(ticketsUrl);
  });

  it('does not notify when a pending request is unsubscribed', () => {
    const subscription = http.get(ticketsUrl).subscribe();

    const request = httpTesting.expectOne(ticketsUrl);

    subscription.unsubscribe();

    expect(request.cancelled).toBe(true);
    expect(notifications.notification()).toBeNull();
  });
});

describe('authInterceptor and errorInterceptor integration', () => {
  let http: HttpClient;
  let httpTesting: HttpTestingController;
  let notifications: NotificationService;

  const session = signal({
    accessToken: 'test-access-token'
  });

  const logout = vi.fn().mockResolvedValue(true);

  beforeEach(() => {
    sessionStorage.clear();
    logout.mockClear();

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),

        {
          provide: AuthService,
          useValue: {
            session,
            getToken: () => session().accessToken,
            logout
          }
        },

        provideHttpClient(
          withInterceptors([
            authInterceptor,
            errorInterceptor
          ])
        ),

        provideHttpClientTesting()
      ]
    });

    http = TestBed.inject(HttpClient);

    httpTesting = TestBed.inject(
      HttpTestingController
    );

    notifications = TestBed.inject(
      NotificationService
    );
  });

  afterEach(() => {
    try {
      httpTesting.verify();
    } finally {
      try {
        TestBed.resetTestingModule();
      } finally {
        sessionStorage.clear();
        vi.restoreAllMocks();
      }
    }
  });

  it('delegates protected-request 401 handling to authInterceptor', () => {
    const onError = vi.fn();

    http.get(ticketsUrl).subscribe({
      error: onError
    });

    const request = httpTesting.expectOne(ticketsUrl);

    expect(
      request.request.headers.get('Authorization')
    ).toBe('Bearer test-access-token');

    request.flush(
      { title: 'Unauthorized' },
      { status: 401, statusText: 'Unauthorized' }
    );

    expect(logout).toHaveBeenCalledOnce();
    expect(notifications.notification()).toBeNull();
    expect(onError).toHaveBeenCalledOnce();
  });

  it.each(['login', 'register'])(
    'leaves authentication endpoint 401 errors local: %s',
    endpoint => {
      const url = `${apiUrl}/auth/${endpoint}`;
      const onError = vi.fn();

      http.post(url, {}).subscribe({
        error: onError
      });

      const request = httpTesting.expectOne({
        method: 'POST',
        url
      });

      request.flush(
        { detail: 'Invalid credentials.' },
        { status: 401, statusText: 'Unauthorized' }
      );

      expect(request.request.headers.has('Authorization')).toBe(false);
      expect(logout).not.toHaveBeenCalled();
      expect(notifications.notification()).toBeNull();
      expect(onError).toHaveBeenCalledOnce();
    }
  );

  it('publishes a server failure without logging out', () => {
    const onError = vi.fn();

    http.get(ticketsUrl).subscribe({
      error: onError
    });

    httpTesting.expectOne(ticketsUrl).flush(
      { traceId: 'trace-server' },
      { status: 500, statusText: 'Server Error' }
    );

    expect(logout).not.toHaveBeenCalled();

    expect(notifications.notification()?.traceId)
      .toBe('trace-server');

    expect(onError).toHaveBeenCalledOnce();
  });
});

  @Component({ standalone: true, template: '' })
class NotificationTestRoute {}

describe('errorInterceptor session lifecycle', () => {
  let auth: AuthService;
  let http: HttpClient;
  let httpTesting: HttpTestingController;
  let notifications: NotificationService;

  const loginUrl = `${apiUrl}/auth/login`;
  const ticketUrl = `${ticketsUrl}/1`;

  const initialSession: AuthResponse = {
    accessToken: 'session-test-token',
    expiresAtUtc: '2099-01-01T00:00:00Z',
    email: 'agent@example.test',
    fullName: 'Test Agent',
    role: 'Agent',
    userId: 'agent-test-1'
  };

  beforeEach(async () => {
    sessionStorage.clear();

    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'tickets', component: NotificationTestRoute },
          { path: 'login', component: NotificationTestRoute }
        ]),
        provideHttpClient(
          withInterceptors([authInterceptor, errorInterceptor])
        ),
        provideHttpClientTesting()
      ]
    });

    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpClient);
    httpTesting = TestBed.inject(HttpTestingController);
    notifications = TestBed.inject(NotificationService);

    await RouterTestingHarness.create('/tickets');
  });

  afterEach(() => {
    try {
      httpTesting.verify();
    } finally {
      try {
        TestBed.resetTestingModule();
      } finally {
        sessionStorage.clear();
        vi.restoreAllMocks();
      }
    }
  });

  async function signIn(
    response: AuthResponse = initialSession
  ): Promise<void> {
    const result = firstValueFrom(auth.login({
      email: response.email,
      password: 'TestPassword!2026'
    }));

    httpTesting.expectOne({
      method: 'POST',
      url: loginUrl
    }).flush(response);

    await result;
    expect(auth.session()).toEqual(response);
  }

  it.each([
    {
      scenario: 'same-account reauthentication',
      replacement: { ...initialSession }
    },
    {
      scenario: 'a same-role account switch',
      replacement: {
        ...initialSession,
        accessToken: 'second-session-token',
        email: 'second@example.test',
        fullName: 'Second Agent',
        userId: 'agent-test-2'
      }
    }
  ])(
    'preserves the current notification after $scenario',
    async ({ replacement }) => {
      await signIn();

      const originalSession = auth.session();
      const onOldError = vi.fn();

      http.patch(ticketUrl, {
        priorityId: 2,
        rowVersion: 'AAAAAAAAAAE='
      }).subscribe({ error: onOldError });

      const oldRequest = httpTesting.expectOne({
        method: 'PATCH',
        url: ticketUrl
      });

      await signIn(replacement);

      const currentSession = auth.session();
      expect(currentSession).not.toBe(originalSession);

      const onCurrentError = vi.fn();

      http.get(ticketsUrl).subscribe({
        error: onCurrentError
      });

      httpTesting.expectOne(ticketsUrl).flush(
        { traceId: 'trace-current' },
        { status: 503, statusText: 'Service Unavailable' }
      );

      const currentNotification = notifications.notification();

      expect(currentNotification?.traceId).toBe('trace-current');

      expect(onCurrentError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ status: 503 })
      );

      oldRequest.flush(
        { traceId: 'trace-obsolete' },
        { status: 500, statusText: 'Server Error' }
      );

      expect(onOldError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ status: 500 })
      );

      expect(notifications.notification()).toBe(currentNotification);
      expect(auth.session()).toBe(currentSession);

      httpTesting.expectNone(ticketUrl);
    }
  );

  it('does not publish an obsolete network failure after logout', async () => {
    await signIn();

    const onError = vi.fn();

    http.get(ticketUrl).subscribe({ error: onError });

    const request = httpTesting.expectOne(ticketUrl);

    expect(await auth.logout()).toBe(true);
    expect(auth.session()).toBeNull();
    expect(notifications.notification()).toBeNull();

    request.error(new ProgressEvent('error'));

    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ status: 0 })
    );

    expect(notifications.notification()).toBeNull();
  });

  it('does not publish from an expired session before timer cleanup', async () => {
    vi.useFakeTimers();

    try {
      const expiresAt = Date.now() + 1_000;

      await signIn({
        ...initialSession,
        expiresAtUtc: new Date(expiresAt).toISOString()
      });

      const requestSession = auth.session();
      const onError = vi.fn();

      http.get(ticketUrl).subscribe({ error: onError });

      const request = httpTesting.expectOne(ticketUrl);

      vi.setSystemTime(expiresAt);

      expect(auth.session()).toBe(requestSession);
      expect(auth.getToken()).toBeNull();

      request.flush(null, {
        status: 500,
        statusText: 'Server Error'
      });

      expect(onError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ status: 500 })
      );

      expect(notifications.notification()).toBeNull();
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
});
