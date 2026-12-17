import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';

import {
  HttpTestingController,
  provideHttpClientTesting
} from '@angular/common/http/testing';

import { provideRouter, Router } from '@angular/router';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { firstValueFrom } from 'rxjs';

import { AuthService } from './auth.service';
import { environment } from '../../../environments/environment';
import type { AuthResponse } from '../models/auth.models';

describe('AuthService', () => {
  let service: AuthService;
  let httpTesting: HttpTestingController;

  const authUrl = `${environment.apiUrl}/auth`;
  const storageKey = 'helpdesk.auth.session';

  const credentials = {
    email: 'agent@helpdesk.local',
    password: 'test-password'
  };

  function createResponse(): AuthResponse {
    return {
      accessToken: 'test-token',
      expiresAtUtc: new Date(Date.now() + 60_000).toISOString(),
      email: credentials.email,
      fullName: 'Demo Agent',
      role: 'Agent',
      userId: 'agent-1'
    };
  }

  const invalidUserIds = [
    { name: 'missing user ID', userId: undefined },
    { name: 'null user ID', userId: null },
    { name: 'numeric user ID', userId: 42 },
    { name: 'empty user ID', userId: '' },
    { name: 'blank user ID', userId: '   ' },
    { name: 'padded user ID', userId: ' agent-1 ' }
  ];

  function createInvalidIdentityResponse(userId: unknown): Record<string, unknown> {
    const response: Record<string, unknown> = {
      ...createResponse()
    };

    if (userId === undefined) {
      delete response['userId'];
    } else {
      response['userId'] = userId;
    }

    return response;
  }

  beforeEach(() => {
    sessionStorage.clear();

    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])]
    });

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

  describe('session restoration', () => {
    it('restores a valid stored session on initialization', () => {
      // Arrange
      const response = createResponse();
      sessionStorage.setItem(storageKey, JSON.stringify(response));

      // Act
      const restoredService = TestBed.inject(AuthService);

      // Assert
      expect(restoredService.session()).toEqual(response);
      expect(restoredService.isAuthenticated()).toBe(true);
      expect(restoredService.userRole()).toBe(response.role);
      expect(restoredService.getToken()).toBe(response.accessToken);
      expect(sessionStorage.getItem(storageKey)).toBe(JSON.stringify(response));
      expect(restoredService.userId()).toBe(response.userId);
      expect(Object.isFrozen(restoredService.session())).toBe(true);

      const context = restoredService.sessionContext();

      expect(context).toStrictEqual({
        userId: response.userId,
        role: response.role
      });
      expect(Object.isFrozen(context)).toBe(true);
      expect(restoredService.sessionContext()).toBe(context);
    });

    it('discards an expired stored session on initialization', () => {
      // Arrange
      const expiredResponse: AuthResponse = {
        ...createResponse(),
        expiresAtUtc: new Date(Date.now() - 60_000).toISOString()
      };
      sessionStorage.setItem(storageKey, JSON.stringify(expiredResponse));

      // Act
      const restoredService = TestBed.inject(AuthService);

      // Assert
      expect(restoredService.session()).toBeNull();
      expect(restoredService.isAuthenticated()).toBe(false);
      expect(restoredService.userRole()).toBeNull();
      expect(restoredService.userId()).toBeNull();
      expect(restoredService.sessionContext()).toBeNull();
      expect(restoredService.getToken()).toBeNull();
      expect(sessionStorage.getItem(storageKey)).toBeNull();
    });

    it('recovers safely from corrupted session JSON on initialization', () => {
      // Arrange
      sessionStorage.setItem(storageKey, '{invalid-json');

      // Act
      const restoredService = TestBed.inject(AuthService);

      // Assert
      expect(restoredService.session()).toBeNull();
      expect(restoredService.isAuthenticated()).toBe(false);
      expect(restoredService.userRole()).toBeNull();
      expect(restoredService.userId()).toBeNull();
      expect(restoredService.sessionContext()).toBeNull();
      expect(restoredService.getToken()).toBeNull();
      expect(sessionStorage.getItem(storageKey)).toBeNull();
    });

    const invalidSessions = [
      { name: 'unsupported role', overrides: { role: 'SuperAdmin' } },
      { name: 'blank access token', overrides: { accessToken: '   ' } },
      { name: 'invalid expiration date', overrides: { expiresAtUtc: 'not-a-date' } }
    ];

    it.each(invalidSessions)('discards a stored session with $name', ({ overrides }) => {
      // Arrange
      const invalidResponse = { ...createResponse(), ...overrides };
      sessionStorage.setItem(storageKey, JSON.stringify(invalidResponse));

      // Act
      const restoredService = TestBed.inject(AuthService);

      // Assert
      expect(restoredService.session()).toBeNull();
      expect(restoredService.isAuthenticated()).toBe(false);
      expect(restoredService.userRole()).toBeNull();
      expect(restoredService.userId()).toBeNull();
      expect(restoredService.sessionContext()).toBeNull();
      expect(restoredService.getToken()).toBeNull();
      expect(sessionStorage.getItem(storageKey)).toBeNull();
    });

    it.each(invalidUserIds)('discards a stored session with $name', ({ userId }) => {
      const response = createInvalidIdentityResponse(userId);

      sessionStorage.setItem(storageKey, JSON.stringify(response));

      const restoredService = TestBed.inject(AuthService);

      expect(restoredService.session()).toBeNull();
      expect(restoredService.isAuthenticated()).toBe(false);
      expect(restoredService.userRole()).toBeNull();
      expect(restoredService.userId()).toBeNull();
      expect(restoredService.sessionContext()).toBeNull();
      expect(restoredService.getToken()).toBeNull();

      expect(sessionStorage.getItem(storageKey)).toBeNull();
    });
  });

  describe('authentication operations', () => {
    beforeEach(() => {
      service = TestBed.inject(AuthService);
    });

    it('establishes a session after successful login', async () => {
      const response = createResponse();

      const result = firstValueFrom(service.login(credentials));

      const request = httpTesting.expectOne(`${authUrl}/login`);

      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual(credentials);

      request.flush(response);

      const authenticated = await result;

      expect(authenticated).toEqual(response);
      expect(authenticated).toBe(service.session());
      expect(Object.isFrozen(authenticated)).toBe(true);
      expect(service.userId()).toBe(response.userId);
      expect(service.isAuthenticated()).toBe(true);
      expect(service.userRole()).toBe('Agent');
      expect(service.getToken()).toBe(response.accessToken);

      expect(sessionStorage.getItem(storageKey)).toBe(JSON.stringify(response));
    });

    it('does not establish a session after failed login', async () => {
      const result = firstValueFrom(service.login(credentials));

      const assertion = expect(result).rejects.toMatchObject({ status: 401 });

      httpTesting
        .expectOne(`${authUrl}/login`)
        .flush(
          { message: 'Invalid email or password' },
          { status: 401, statusText: 'Unauthorized' }
        );

      await assertion;

      expect(service.session()).toBeNull();
      expect(service.isAuthenticated()).toBe(false);
      expect(service.userRole()).toBeNull();
      expect(service.userId()).toBeNull();
      expect(service.getToken()).toBeNull();
    });

    it('preserves the active session and context when a new login fails', async () => {
      const initial = createResponse();

      const firstResult = firstValueFrom(
        service.login(credentials)
      );

      httpTesting
        .expectOne(`${authUrl}/login`)
        .flush(initial);

      await firstResult;

      const activeSession = service.session();
      const activeContext = service.sessionContext();
      const storedSession = sessionStorage.getItem(storageKey);

      expect(activeSession).toStrictEqual(initial);

      expect(activeContext).toStrictEqual({
        userId: initial.userId,
        role: initial.role
      });

      expect(storedSession).toBe(JSON.stringify(initial));

      const secondResult = firstValueFrom(
        service.login({
          ...credentials,
          email: 'another-agent@example.test'
        })
      );

      const assertion = expect(secondResult)
        .rejects.toMatchObject({ status: 401 });

      const request = httpTesting.expectOne({
        method: 'POST',
        url: `${authUrl}/login`
      });

      // A pending login must preserve the current session.
      expect(service.session()).toBe(activeSession);
      expect(service.sessionContext()).toBe(activeContext);

      request.flush(
        { message: 'Invalid email or password' },
        { status: 401, statusText: 'Unauthorized' }
      );

      await assertion;

      expect(service.session()).toBe(activeSession);
      expect(service.sessionContext()).toBe(activeContext);
      expect(service.isAuthenticated()).toBe(true);
      expect(service.userId()).toBe(initial.userId);
      expect(service.userRole()).toBe(initial.role);
      expect(service.getToken()).toBe(initial.accessToken);

      expect(sessionStorage.getItem(storageKey)).toBe(storedSession);
    });

    it('rejects an already expired authentication response', async () => {
      const response: AuthResponse = {
        ...createResponse(),
        expiresAtUtc: new Date(Date.now() - 1000).toISOString()
      };

      const result = firstValueFrom(service.login(credentials));

      const assertion = expect(result).rejects.toThrow(
        'Invalid authentication response from the server.'
      );

      httpTesting.expectOne(`${authUrl}/login`).flush(response);

      await assertion;

      expect(service.session()).toBeNull();
      expect(service.userId()).toBeNull();
      expect(sessionStorage.getItem(storageKey)).toBeNull();
    });

    it('clears authentication state during logout', async () => {
      const result = firstValueFrom(service.login(credentials));

      httpTesting.expectOne(`${authUrl}/login`).flush(createResponse());

      await result;

      const router = TestBed.inject(Router);

      const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);

      expect(service.sessionContext()).toStrictEqual({
        userId: 'agent-1',
        role: 'Agent'
      });

      const activeContext = service.sessionContext();

      expect(service.isCurrentSession(activeContext)).toBe(true);

      const logoutResult = service.logout();

      expect(service.sessionContext()).toBeNull();
      expect(service.isCurrentSession(activeContext)).toBe(false);

      await logoutResult;

      expect(service.session()).toBeNull();
      expect(service.sessionContext()).toBeNull();
      expect(service.isAuthenticated()).toBe(false);
      expect(service.userRole()).toBeNull();
      expect(service.userId()).toBeNull();
      expect(service.getToken()).toBeNull();

      expect(sessionStorage.getItem(storageKey)).toBeNull();

      expect(navigate).toHaveBeenCalledWith(['/login'], { replaceUrl: true });
    });

it('rejects an expired session context before the expiration timer runs', async () => {
  vi.useFakeTimers();

  try {
    const now = Date.UTC(2026, 11, 17, 10, 0, 0);
    const expiresAt = now + 1_000;

    vi.setSystemTime(now);

    const response: AuthResponse = {
      ...createResponse(),
      expiresAtUtc: new Date(expiresAt).toISOString()
    };

    const result = firstValueFrom(
      service.login(credentials)
    );

    httpTesting
      .expectOne(`${authUrl}/login`)
      .flush(response);

    await result;

    const context = service.sessionContext();

    expect(context).not.toBeNull();
    expect(service.isCurrentSession(context)).toBe(true);

    vi.setSystemTime(expiresAt - 1);

    expect(service.isCurrentSession(context)).toBe(true);

    // Move the clock without executing the expiration timer.
    vi.setSystemTime(expiresAt);

    expect(service.session()).toEqual(response);
    expect(service.getToken()).toBeNull();
    expect(service.isCurrentSession(context)).toBe(false);

    vi.setSystemTime(expiresAt + 1);

    expect(service.isCurrentSession(context)).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

    it('clears the session and redirects when the token expires', async () => {
      vi.useFakeTimers();

      try {
        const router = TestBed.inject(Router);

        const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);

        const payload = {
          email: 'agent@helpdesk.local',
          password: 'test-password'
        };

        const response: AuthResponse = {
          accessToken: 'test-token',
          expiresAtUtc: new Date(Date.now() + 1000).toISOString(),
          email: payload.email,
          fullName: 'Demo Agent',
          role: 'Agent',
          userId: 'agent-1'
        };

        const result = firstValueFrom(service.login(payload));

        httpTesting.expectOne(`${authUrl}/login`).flush(response);

        await result;

        expect(service.isAuthenticated()).toBe(true);

        const context = service.sessionContext();

        expect(context).toStrictEqual({
          userId: response.userId,
          role: response.role
        });

        await vi.advanceTimersByTimeAsync(999);

        expect(service.sessionContext()).toBe(context);
        expect(navigate).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(1);

        expect(service.session()).toBeNull();
        expect(service.sessionContext()).toBeNull();
        expect(service.isAuthenticated()).toBe(false);
        expect(service.getToken()).toBeNull();
        expect(service.userId()).toBeNull();

        expect(sessionStorage.getItem(storageKey)).toBeNull();

        expect(navigate).toHaveBeenCalledWith(['/login'], { replaceUrl: true });
      } finally {
        vi.useRealTimers();
      }
    });

    it('reuses an in-progress logout navigation', async () => {
      const router = TestBed.inject(Router);

      let completeNavigation!: (value: boolean) => void;

      const pendingNavigation = new Promise<boolean>((resolve) => {
        completeNavigation = resolve;
      });

      const navigate = vi.spyOn(router, 'navigate').mockReturnValue(pendingNavigation);

      const firstLogout = service.logout();
      const secondLogout = service.logout();

      expect(firstLogout).toBe(secondLogout);

      expect(navigate).toHaveBeenCalledTimes(1);

      completeNavigation(true);

      await expect(firstLogout).resolves.toBe(true);
      await expect(secondLogout).resolves.toBe(true);
    });

    it.each(['login', 'register'] as const)(
      'does not restore a session from a late %s response after logout',
      async (endpoint) => {
        const router = TestBed.inject(Router);

        vi.spyOn(router, 'navigate').mockResolvedValue(true);

        const credentials = {
          email: 'verification@example.com',
          password: 'TestPassword!2026'
        };

        const operation =
          endpoint === 'login'
            ? service.login(credentials)
            : service.register({
                ...credentials,
                fullName: 'Verification User'
              });

        const result = firstValueFrom(operation);

        const assertion = expect(result).rejects.toThrow(
          'Authentication operation is no longer active.'
        );

        const request = httpTesting.expectOne(`${authUrl}/${endpoint}`);

        await service.logout();

        expect(service.session()).toBeNull();
        expect(service.sessionContext()).toBeNull();

        const response: AuthResponse = {
          accessToken: 'late-response-token',
          expiresAtUtc: new Date(Date.now() + 60_000).toISOString(),
          email: credentials.email,
          fullName: 'Verification User',
          role: 'Customer',
          userId: 'verification-user-1'
        };

        request.flush(response);

        await assertion;

        expect(service.session()).toBeNull();
        expect(service.sessionContext()).toBeNull();
        expect(service.isAuthenticated()).toBe(false);
        expect(service.userId()).toBeNull();
        expect(service.userRole()).toBeNull();
        expect(service.getToken()).toBeNull();

        expect(sessionStorage.getItem(storageKey)).toBeNull();
      }
    );

    it.each(['Agent', 'Manager'] as const)(
      'preserves the latest %s session when an older login completes late',
      async (role) => {
        const first = createResponse();

        const second: AuthResponse = {
          ...first,
          accessToken: 'new-session-token',
          email: 'new-account@example.test',
          fullName: 'New Account',
          role,
          userId: 'new-user-1'
        };

        const firstResult = firstValueFrom(service.login(credentials));

        const firstAssertion = expect(firstResult).rejects.toThrow(
          'Authentication operation is no longer active.'
        );

        const firstRequest = httpTesting.expectOne(`${authUrl}/login`);

        const secondResult = firstValueFrom(
          service.login({
            email: second.email,
            password: credentials.password
          })
        );

        const secondRequest = httpTesting.expectOne(`${authUrl}/login`);

        // The newer authentication finishes first.
        secondRequest.flush(second);

        await secondResult;

        const latestSession = service.session();
        const latestContext = service.sessionContext();

        expect(latestContext).toStrictEqual({
          userId: second.userId,
          role: second.role
        });

        // The older authentication finishes afterwards.
        firstRequest.flush(first);

        await firstAssertion;

        expect(service.session()).toBe(latestSession);
        expect(service.sessionContext()).toBe(latestContext);

        expect(service.session()).toEqual(second);
        expect(service.isAuthenticated()).toBe(true);
        expect(service.userRole()).toBe(second.role);
        expect(service.userId()).toBe(second.userId);
        expect(service.getToken()).toBe(second.accessToken);

        expect(sessionStorage.getItem(storageKey)).toBe(JSON.stringify(second));
      }
    );

    describe.each(['login', 'register'] as const)(
      'invalid %s identity responses',
      (endpoint) => {
        it.each(invalidUserIds)('rejects a response with $name', async ({ userId }) => {
          const operation =
            endpoint === 'login'
              ? service.login(credentials)
              : service.register({
                  ...credentials,
                  fullName: 'Demo Agent'
                });

          const result = firstValueFrom(operation);

          const assertion = expect(result).rejects.toThrow(
            'Invalid authentication response from the server.'
          );

          httpTesting
            .expectOne({
              method: 'POST',
              url: `${authUrl}/${endpoint}`
            })
            .flush(createInvalidIdentityResponse(userId));

          await assertion;

          expect(service.session()).toBeNull();
          expect(service.isAuthenticated()).toBe(false);
          expect(service.userRole()).toBeNull();
          expect(service.userId()).toBeNull();
          expect(service.getToken()).toBeNull();

          expect(sessionStorage.getItem(storageKey)).toBeNull();
        });
      }
    );

    it('establishes the registered customer identity', async () => {
      const payload = {
        fullName: 'New Customer',
        email: 'customer@example.test',
        password: 'RegistrationTest!2026'
      };

      const response: AuthResponse = {
        ...createResponse(),
        accessToken: 'customer-token',
        email: payload.email,
        fullName: payload.fullName,
        role: 'Customer',
        userId: 'customer-1'
      };

      const result = firstValueFrom(service.register(payload));

      const request = httpTesting.expectOne({
        method: 'POST',
        url: `${authUrl}/register`
      });

      expect(request.request.body).toEqual(payload);

      request.flush(response);

      const authenticated = await result;

      expect(authenticated).toEqual(response);
      expect(authenticated).toBe(service.session());
      expect(Object.isFrozen(authenticated)).toBe(true);

      expect(service.isAuthenticated()).toBe(true);
      expect(service.userRole()).toBe('Customer');
      expect(service.userId()).toBe('customer-1');
      expect(service.getToken()).toBe('customer-token');
      expect(service.sessionContext()).toStrictEqual({
        userId: response.userId,
        role: response.role
      });

      expect(sessionStorage.getItem(storageKey)).toBe(JSON.stringify(response));
    });

    it('preserves an active session when a new response has an invalid identity', async () => {
      const initial = createResponse();

      const firstResult = firstValueFrom(service.login(credentials));

      httpTesting.expectOne(`${authUrl}/login`).flush(initial);

      await firstResult;

      const activeSession = service.session();
      const activeContext = service.sessionContext();
      const storedSession = sessionStorage.getItem(storageKey);

      expect(activeContext).toStrictEqual({
        userId: initial.userId,
        role: initial.role
      });

      const secondResult = firstValueFrom(
        service.login({
          ...credentials,
          email: 'another-agent@example.test'
        })
      );

      const assertion = expect(secondResult).rejects.toThrow(
        'Invalid authentication response from the server.'
      );

      httpTesting.expectOne(`${authUrl}/login`).flush({
        ...createResponse(),
        accessToken: 'invalid-replacement-token',
        email: 'another-agent@example.test',
        userId: null
      });

      await assertion;

      expect(service.session()).toBe(activeSession);
      expect(service.sessionContext()).toBe(activeContext);
      expect(service.isAuthenticated()).toBe(true);
      expect(service.userRole()).toBe(initial.role);
      expect(service.userId()).toBe(initial.userId);
      expect(service.getToken()).toBe(initial.accessToken);

      expect(sessionStorage.getItem(storageKey)).toBe(storedSession);
    });

    it('updates identity when switching between accounts with the same role', async () => {
      const first = createResponse();

      const firstResult = firstValueFrom(service.login(credentials));

      httpTesting.expectOne(`${authUrl}/login`).flush(first);

      await firstResult;

      const firstSession = service.session();

      const firstContext = service.sessionContext();

      expect(firstContext).toStrictEqual({
        userId: first.userId,
        role: first.role
      });

      expect(service.userRole()).toBe('Agent');
      expect(service.userId()).toBe('agent-1');

      const second: AuthResponse = {
        ...first,
        accessToken: 'second-agent-token',
        email: 'second-agent@example.test',
        fullName: 'Second Agent',
        userId: 'agent-2'
      };

      const secondResult = firstValueFrom(
        service.login({
          email: second.email,
          password: credentials.password
        })
      );

      httpTesting.expectOne(`${authUrl}/login`).flush(second);

      await secondResult;

      expect(service.isAuthenticated()).toBe(true);
      expect(service.userRole()).toBe('Agent');
      expect(service.userId()).toBe('agent-2');
      expect(service.getToken()).toBe(second.accessToken);

      expect(service.session()).toEqual(second);
      expect(service.session()).not.toBe(firstSession);

      const secondContext = service.sessionContext();

      expect(secondContext).toStrictEqual({
        userId: second.userId,
        role: second.role
      });

      expect(secondContext).not.toBe(firstContext);

      expect(service.isCurrentSession(firstContext)).toBe(false);
      expect(service.isCurrentSession(secondContext)).toBe(true);

      expect(sessionStorage.getItem(storageKey)).toBe(JSON.stringify(second));
    });

    it('creates a new session context when the same account reauthenticates', async () => {
      expect(service.sessionContext()).toBeNull();
      expect(service.isCurrentSession(null)).toBe(false);

      const response = createResponse();

      const firstResult = firstValueFrom(
        service.login(credentials)
      );

      httpTesting
        .expectOne(`${authUrl}/login`)
        .flush(response);

      await firstResult;

      const firstContext = service.sessionContext();

      expect(firstContext).toStrictEqual({
        userId: response.userId,
        role: response.role
      });

      expect(Object.isFrozen(firstContext)).toBe(true);
      expect(service.sessionContext()).toBe(firstContext);
      expect(service.isCurrentSession(firstContext)).toBe(true);

      const secondResult = firstValueFrom(
        service.login(credentials)
      );

      // Starting a login must not invalidate the current session.
      expect(service.sessionContext()).toBe(firstContext);

      httpTesting
        .expectOne(`${authUrl}/login`)
        .flush(response);

      await secondResult;

      const secondContext = service.sessionContext();

      // Identity fields are unchanged, but the session is new.
      expect(secondContext).toStrictEqual(firstContext);
      expect(secondContext).not.toBe(firstContext);

      expect(service.sessionContext()).toBe(secondContext);
      expect(service.isCurrentSession(firstContext)).toBe(false);
      expect(service.isCurrentSession(secondContext)).toBe(true);
    });
  });
});
