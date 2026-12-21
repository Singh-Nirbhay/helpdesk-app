import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import {
  HttpClient,
  HttpErrorResponse,
  HttpRequest,
  provideHttpClient,
  withInterceptors,
  type HttpEvent
} from '@angular/common/http';

import {
  HttpTestingController,
  provideHttpClientTesting
} from '@angular/common/http/testing';

import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { firstValueFrom, Subject } from 'rxjs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { authInterceptor } from './auth.interceptor';
import { errorInterceptor } from './error.interceptor';
import { AuthService } from '../services/auth.service';
import type { AuthResponse } from '../models/auth.models';
import { environment } from '../../../environments/environment';

describe('authInterceptor', () => {
  let http: HttpClient;
  let httpTesting: HttpTestingController;
  let currentSession: AuthResponse | null;

  const apiUrl = environment.apiUrl;

  const session: AuthResponse = {
    accessToken: 'test-token',
    expiresAtUtc: '2099-01-01T00:00:00Z',
    email: 'agent@helpdesk.local',
    fullName: 'Demo Agent',
    role: 'Agent',
    userId: 'agent-1'
  };

  const authMock = {
    session: vi.fn(() => currentSession),

    getToken: vi.fn(() => currentSession?.accessToken ?? null),

    logout: vi.fn(async () => {
      currentSession = null;
      return true;
    })
  };

  beforeEach(() => {
    sessionStorage.clear();
    vi.clearAllMocks();

    currentSession = session;

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),

        provideHttpClient(withInterceptors([authInterceptor])),

        provideHttpClientTesting(),

        {
          provide: AuthService,
          useValue: authMock
        }
      ]
    });

    http = TestBed.inject(HttpClient);

    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    try {
      httpTesting.verify();
    } finally {
      TestBed.resetTestingModule();
      sessionStorage.clear();
      vi.restoreAllMocks();
    }
  });

  it.each(['/auth/me', '/tickets'])(
    'attaches the token to protected API endpoint %s',
    async (endpoint) => {
      // Arrange
      const url = `${apiUrl}${endpoint}`;

      // Act
      const result = firstValueFrom(http.get(url));

      const request = httpTesting.expectOne({
        method: 'GET',
        url
      });

      // Assert
      expect(request.request.headers.get('Authorization')).toBe('Bearer test-token');

      request.flush({});

      await result;
    }
  );

  it('does not attach a token without a session', async () => {
    currentSession = null;

    const url = `${apiUrl}/lookups`;

    const result = firstValueFrom(http.get(url));

    const request = httpTesting.expectOne(url);

    expect(request.request.headers.has('Authorization')).toBe(false);

    request.flush({});

    await result;
  });

  it.each(['https://example.com/data', `${apiUrl}-other/data`])(
    'leaves unrelated requests untouched: %s',
    async (url) => {
      const result = firstValueFrom(http.get(url));

      const assertion = expect(result).rejects.toMatchObject({ status: 401 });

      const request = httpTesting.expectOne(url);

      expect(request.request.headers.has('Authorization')).toBe(false);

      request.flush(null, {
        status: 401,
        statusText: 'Unauthorized'
      });

      await assertion;

      expect(authMock.logout).not.toHaveBeenCalled();
    }
  );

  it('logs out when a protected API returns 401', async () => {
    const url = `${apiUrl}/auth/me`;

    const result = firstValueFrom(http.get(url));

    const assertion = expect(result).rejects.toMatchObject({ status: 401 });

    httpTesting.expectOne(url).flush(null, {
      status: 401,
      statusText: 'Unauthorized'
    });

    await assertion;

    expect(authMock.logout).toHaveBeenCalledTimes(1);
    expect(currentSession).toBeNull();
  });

  it.each(['/auth/login', '/auth/register?source=test'])(
    'omits the token and preserves the session for 401 from %s',
    async (endpoint) => {
      // Arrange
      const url = `${apiUrl}${endpoint}`;

      // Act
      const result = firstValueFrom(http.post(url, {}));

      const assertion = expect(result).rejects.toMatchObject({ status: 401 });

      const request = httpTesting.expectOne({
        method: 'POST',
        url
      });

      request.flush(null, {
        status: 401,
        statusText: 'Unauthorized'
      });

      await assertion;

      // Assert
      expect(request.request.headers.has('Authorization')).toBe(false);

      expect(authMock.logout).not.toHaveBeenCalled();

      expect(currentSession).toBe(session);
    }
  );

  it('preserves the session when the API returns 403', async () => {
    const url = `${apiUrl}/tickets`;

    const result = firstValueFrom(http.get(url));

    const assertion = expect(result).rejects.toMatchObject({ status: 403 });

    httpTesting.expectOne(url).flush(null, {
      status: 403,
      statusText: 'Forbidden'
    });

    await assertion;

    expect(authMock.logout).not.toHaveBeenCalled();
    expect(currentSession).toBe(session);
  });

  it.each([
    {
      name: 'same user after reauthentication',
      accessToken: 'new-test-token',
      userId: 'agent-1',
      email: 'agent@helpdesk.local',
      fullName: 'Demo Agent'
    },
    {
      name: 'same user after reauthentication with identical response values',
      accessToken: 'test-token',
      userId: 'agent-1',
      email: 'agent@helpdesk.local',
      fullName: 'Demo Agent'
    },
    {
      name: 'different user with the same role',
      accessToken: 'new-test-token',
      userId: 'agent-2',
      email: 'second-agent@example.test',
      fullName: 'Second Agent'
    }
  ])(
    'preserves the newer session for an older 401: $name',
    async ({ accessToken, userId, email, fullName }) => {
      const url = `${apiUrl}/tickets`;

      const result = firstValueFrom(http.get(url));

      const assertion = expect(result).rejects.toMatchObject({ status: 401 });

      const request = httpTesting.expectOne({
        method: 'GET',
        url
      });

      expect(request.request.headers.get('Authorization')).toBe('Bearer test-token');

      const newSession: AuthResponse = {
        ...session,
        accessToken,
        userId,
        email,
        fullName
      };

      currentSession = newSession;

      // The original request now returns Unauthorized.
      request.flush(null, {
        status: 401,
        statusText: 'Unauthorized'
      });

      await assertion;

      expect(authMock.logout).not.toHaveBeenCalled();
      expect(currentSession).toBe(newSession);
      expect(currentSession?.userId).toBe(userId);
      expect(currentSession?.role).toBe('Agent');
      expect(authMock.getToken()).toBe(accessToken);
    }
  );

  it('propagates the original 401 without logging out an already cleared session', async () => {
    const responses = new Subject<HttpEvent<unknown>>();
    const originalError = new HttpErrorResponse({
      status: 401,
      statusText: 'Unauthorized',
      url: `${apiUrl}/tickets`
    });

    const result = TestBed.runInInjectionContext(() =>
      firstValueFrom(authInterceptor(
        new HttpRequest('GET', `${apiUrl}/tickets`),
        () => responses
      ))
    );
    const assertion = expect(result).rejects.toBe(originalError);

    currentSession = null;
    responses.error(originalError);

    await assertion;
    expect(authMock.logout).not.toHaveBeenCalled();
    expect(currentSession).toBeNull();
  });

  it('logs out only once when concurrent requests from the same session return 401', async () => {
    const first = firstValueFrom(http.get(`${apiUrl}/auth/me`));
    const second = firstValueFrom(http.get(`${apiUrl}/tickets`));

    const firstAssertion = expect(first).rejects.toMatchObject({ status: 401 });
    const secondAssertion = expect(second).rejects.toMatchObject({ status: 401 });

    httpTesting.expectOne(`${apiUrl}/auth/me`).flush(null, {
      status: 401,
      statusText: 'Unauthorized'
    });

    // The real service clears its session synchronously before navigation.
    expect(currentSession).toBeNull();
    expect(authMock.logout).toHaveBeenCalledOnce();

    httpTesting.expectOne(`${apiUrl}/tickets`).flush(null, {
      status: 401,
      statusText: 'Unauthorized'
    });

    await Promise.all([firstAssertion, secondAssertion]);
    expect(authMock.logout).toHaveBeenCalledOnce();
  });

  it('preserves a session established after an anonymous request was sent', async () => {
    currentSession = null;

    const result = firstValueFrom(http.get(`${apiUrl}/tickets`));
    const assertion = expect(result).rejects.toMatchObject({ status: 401 });
    const request = httpTesting.expectOne(`${apiUrl}/tickets`);
    expect(request.request.headers.has('Authorization')).toBe(false);

    currentSession = session;
    request.flush(null, { status: 401, statusText: 'Unauthorized' });

    await assertion;
    expect(authMock.logout).not.toHaveBeenCalled();
    expect(currentSession).toBe(session);
  });

  it('retains the login redirect for a current anonymous 401 outside the login route', async () => {
    currentSession = null;
    expect(TestBed.inject(Router).url).not.toBe('/login');

    const result = firstValueFrom(http.get(`${apiUrl}/tickets`));
    const assertion = expect(result).rejects.toMatchObject({ status: 401 });
    httpTesting.expectOne(`${apiUrl}/tickets`).flush(null, {
      status: 401,
      statusText: 'Unauthorized'
    });

    await assertion;
    expect(authMock.logout).toHaveBeenCalledOnce();
  });
});

@Component({ standalone: true, template: '' })
class SessionTestRoute {}

describe('authInterceptor session lifecycle integration', () => {
  let auth: AuthService;
  let http: HttpClient;
  let httpTesting: HttpTestingController;
  let router: Router;
  let harness: RouterTestingHarness;

  const apiUrl = environment.apiUrl;
  const ticketUrl = `${apiUrl}/tickets/1`;
  const password = 'AuditPassword!2026';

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
          { path: 'tickets', component: SessionTestRoute },
          { path: 'login', component: SessionTestRoute },
          { path: 'register', component: SessionTestRoute }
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
    router = TestBed.inject(Router);
    harness = await RouterTestingHarness.create('/tickets');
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

  it('preserves pending registration when a request from the logged-out session returns 401', async () => {
    const loginResult = firstValueFrom(auth.login({
      email: initialSession.email,
      password
    }));
    httpTesting.expectOne({
      method: 'POST',
      url: `${apiUrl}/auth/login`
    }).flush(initialSession);
    await loginResult;
    expect(auth.session()).toEqual(initialSession);

    const oldResult = firstValueFrom(http.get(ticketUrl));
    const oldAssertion = expect(oldResult).rejects.toMatchObject({ status: 401 });
    const oldRequest = httpTesting.expectOne({ method: 'GET', url: ticketUrl });
    expect(oldRequest.request.headers.get('Authorization'))
      .toBe(`Bearer ${initialSession.accessToken}`);

    await auth.logout();
    await harness.navigateByUrl('/register');
    expect(auth.session()).toBeNull();
    expect(router.url).toBe('/register');

    const logoutAgain = vi.spyOn(auth, 'logout');
    const registeredCustomer: AuthResponse = {
      ...initialSession,
      accessToken: 'customer-test-token',
      email: 'customer@example.test',
      fullName: 'Test Customer',
      role: 'Customer',
      userId: 'customer-test-1'
    };

    const registration = firstValueFrom(auth.register({
      email: registeredCustomer.email,
      fullName: registeredCustomer.fullName,
      password
    }));
    const registrationAssertion = expect(registration).resolves.toEqual(registeredCustomer);
    const registrationRequest = httpTesting.expectOne({
      method: 'POST',
      url: `${apiUrl}/auth/register`
    });
    expect(registrationRequest.request.headers.has('Authorization')).toBe(false);

    oldRequest.flush(null, { status: 401, statusText: 'Unauthorized' });
    registrationRequest.flush(registeredCustomer);

    await Promise.all([oldAssertion, registrationAssertion]);
    await harness.fixture.whenStable();

    expect(logoutAgain).not.toHaveBeenCalled();
    expect(router.url).toBe('/register');
    expect(auth.session()).toEqual(registeredCustomer);
    expect(auth.sessionContext()).toStrictEqual({
      userId: registeredCustomer.userId,
      role: registeredCustomer.role
    });
    expect(auth.isAuthenticated()).toBe(true);
    expect(auth.getToken()).toBe(registeredCustomer.accessToken);
    expect(sessionStorage.getItem('helpdesk.auth.session'))
      .toBe(JSON.stringify(registeredCustomer));
  });

  it('does not trigger another logout for a current anonymous 401 on the login route', async () => {
    await harness.navigateByUrl('/login');
    expect(auth.session()).toBeNull();
    const logout = vi.spyOn(auth, 'logout');

    const result = firstValueFrom(http.get(ticketUrl));
    const assertion = expect(result).rejects.toMatchObject({ status: 401 });
    httpTesting.expectOne(ticketUrl).flush(null, {
      status: 401,
      statusText: 'Unauthorized'
    });

    await assertion;
    await harness.fixture.whenStable();
    expect(logout).not.toHaveBeenCalled();
    expect(router.url).toBe('/login');
  });
});
