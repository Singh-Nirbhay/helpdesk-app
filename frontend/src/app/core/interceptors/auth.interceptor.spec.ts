import { TestBed } from '@angular/core/testing';

import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';

import {
  HttpTestingController,
  provideHttpClientTesting
} from '@angular/common/http/testing';

import { provideRouter } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { authInterceptor } from './auth.interceptor';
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
      userId: 'agent-1',
      email: 'agent@helpdesk.local',
      fullName: 'Demo Agent'
    },
    {
      name: 'different user with the same role',
      userId: 'agent-2',
      email: 'second-agent@example.test',
      fullName: 'Second Agent'
    }
  ])(
    'preserves the newer session for an older 401: $name',
    async ({ userId, email, fullName }) => {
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
        accessToken: 'new-test-token',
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
      expect(authMock.getToken()).toBe('new-test-token');
    }
  );
});
