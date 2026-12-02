import { HttpClient } from '@angular/common/http';

import {
  HttpTestingController,
  provideHttpClientTesting
} from '@angular/common/http/testing';

import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { appConfig } from './app.config';

import { environment } from '../environments/environment';

import { AuthService } from './core/services/auth.service';
import { NotificationService } from './core/services/notification.service';

const apiUrl = environment.apiUrl.replace(/\/+$/, '');
const ticketsUrl = `${apiUrl}/tickets`;

describe('Application HTTP configuration', () => {
  let http: HttpClient;
  let httpTesting: HttpTestingController;
  let notifications: NotificationService;

  const logout = vi.fn();

  beforeEach(() => {
    logout.mockReset();
    logout.mockResolvedValue(true);

    TestBed.configureTestingModule({
      providers: [
        ...appConfig.providers,

        provideHttpClientTesting(),

        {
          provide: AuthService,
          useValue: {
            session: signal({
              accessToken: 'configuration-test-token'
            }),
            getToken: () => 'configuration-test-token',
            logout
          }
        }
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
    httpTesting.verify();
    vi.restoreAllMocks();
  });

  it('activates both interceptors through the application configuration', () => {
    const onError = vi.fn();

    const publish = vi.spyOn(
      notifications,
      'showError'
    );

    http.get(ticketsUrl).subscribe({
      error: onError
    });

    const request = httpTesting.expectOne({
      method: 'GET',
      url: ticketsUrl
    });

    expect(
      request.request.headers.get('Authorization')
    ).toBe('Bearer configuration-test-token');

    request.flush(
      {
        title: 'Internal Server Error',
        detail: 'Private database exception',
        traceId: 'trace-app-config'
      },
      {
        status: 500,
        statusText: 'Internal Server Error'
      }
    );

    expect(publish).toHaveBeenCalledOnce();

    expect(notifications.notification()).toEqual({
      message: 'An unexpected server error occurred. Please try again or contact support.',
      traceId: 'trace-app-config'
    });

    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ status: 500 })
    );

    expect(logout).not.toHaveBeenCalled();
  });

  it('publishes network failures through the configured interceptor', () => {
    const onError = vi.fn();

    http.get(ticketsUrl).subscribe({
      error: onError
    });

    httpTesting.expectOne(ticketsUrl).error(
      new ProgressEvent('error')
    );

    expect(notifications.notification()).toEqual({
      message: 'Unable to connect to the server. Check your connection and try again.',
      traceId: null
    });

    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ status: 0 })
    );

    expect(logout).not.toHaveBeenCalled();
  });

  it('delegates protected-request 401 errors to authentication handling', () => {
    const onError = vi.fn();

    http.get(ticketsUrl).subscribe({
      error: onError
    });

    httpTesting.expectOne(ticketsUrl).flush(
      { title: 'Unauthorized' },
      {
        status: 401,
        statusText: 'Unauthorized'
      }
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

      httpTesting.expectOne(url).flush(
        { detail: 'Authentication failed.' },
        {
          status: 401,
          statusText: 'Unauthorized'
        }
      );

      expect(logout).not.toHaveBeenCalled();

      expect(notifications.notification()).toBeNull();

      expect(onError).toHaveBeenCalledOnce();
    }
  );

  it.each([400, 403, 404, 409])(
    'does not publish globally owned alerts for status %i',
    status => {
      const onError = vi.fn();

      http.get(ticketsUrl).subscribe({
        error: onError
      });

      httpTesting.expectOne(ticketsUrl).flush(
        {
          title: 'Request rejected',
          traceId: 'trace-local'
        },
        {
          status,
          statusText: 'Request Error'
        }
      );

      expect(notifications.notification()).toBeNull();

      expect(logout).not.toHaveBeenCalled();

      expect(onError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ status })
      );
    }
  );

  it.each([
    'https://example.invalid/api/tickets',
    `${apiUrl}-other/tickets`
  ])(
    'does not intercept unrelated requests: %s',
    url => {
      const onError = vi.fn();

      http.get(url).subscribe({
        error: onError
      });

      const request = httpTesting.expectOne(url);

      expect(
        request.request.headers.has('Authorization')
      ).toBe(false);

      request.flush(
        null,
        {
          status: 500,
          statusText: 'Server Error'
        }
      );

      expect(notifications.notification()).toBeNull();

      expect(logout).not.toHaveBeenCalled();

      expect(onError).toHaveBeenCalledOnce();
    }
  );

  it('preserves successful HTTP responses', () => {
    const onSuccess = vi.fn();

    http.get(ticketsUrl).subscribe(onSuccess);

    httpTesting.expectOne(ticketsUrl).flush([]);

    expect(onSuccess).toHaveBeenCalledExactlyOnceWith([]);

    expect(notifications.notification()).toBeNull();

    expect(logout).not.toHaveBeenCalled();
  });
});
