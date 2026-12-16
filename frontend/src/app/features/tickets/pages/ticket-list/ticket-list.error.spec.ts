import {
  provideHttpClient,
  withInterceptors
} from '@angular/common/http';

import {
  HttpTestingController,
  provideHttpClientTesting
} from '@angular/common/http/testing';

import { signal } from '@angular/core';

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

import { environment } from '../../../../../environments/environment';

import { AuthService } from '../../../../core/services/auth.service';

import {
  NotificationService
} from '../../../../core/services/notification.service';

import {
  authInterceptor
} from '../../../../core/interceptors/auth.interceptor';

import {
  errorInterceptor
} from '../../../../core/interceptors/error.interceptor';

import type {
  AppRole
} from '../../../../core/models/auth.models';

import type {
  TicketListItemDto
} from '../../models/ticket.models';

import { TicketList } from './ticket-list';

const ticketsUrl = `${environment.apiUrl}/tickets`;

const ticket: TicketListItemDto = {
  id: 1,
  ticketNumber: 'HD-0001',
  title: 'VPN connection issue',
  categoryName: 'Technical',
  priorityName: 'High',
  status: 'New',
  createdByName: 'Test Customer',
  assignedToName: null,
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  closureType: null,
  handoverCount: 0
};

describe('TicketList error ownership', () => {
  let fixture: ComponentFixture<TicketList>;
  let httpTesting: HttpTestingController;
  let notifications: NotificationService;

  const logout = vi.fn();

  function element(): HTMLElement {
    return fixture.nativeElement;
  }

  function localError(): HTMLElement | null {
    return element().querySelector(
      '.ticket-list-local-error'
    );
  }

  function recoveryPanel(): HTMLElement | null {
    return element().querySelector(
      '.ticket-list-recovery'
    );
  }

  function retry(): void {
    const button = recoveryPanel()
      ?.querySelector<HTMLButtonElement>('button');

    if (!button) {
      throw new Error('Retry button was not rendered.');
    }

    expect(button.disabled).toBe(false);

    button.click();

    fixture.detectChanges();
  }

  function failRequest(
    status: number,
    body: object | null = null
  ): void {
    httpTesting.expectOne({
      method: 'GET',
      url: ticketsUrl
    }).flush(body, {
      status,
      statusText: 'Request failed'
    });

    fixture.detectChanges();
  }

  beforeEach(async () => {
    logout.mockReset();
    logout.mockResolvedValue(true);

    await TestBed.configureTestingModule({
      imports: [TicketList],

      providers: [
        provideRouter([]),

        {
          provide: AuthService,
          useValue: {
            session: signal({
              accessToken: 'test-token'
            }),
            userRole: signal<AppRole | null>('Customer'),
            isAuthenticated: signal(true),
            getToken: () => 'test-token',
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
    }).compileComponents();

    httpTesting = TestBed.inject(
      HttpTestingController
    );

    notifications = TestBed.inject(
      NotificationService
    );

    fixture = TestBed.createComponent(TicketList);

    fixture.detectChanges();
  });

  afterEach(() => {
    httpTesting.verify();
  });

  it.each([500, 503])(
    'delegates status %i to the global notification system',
    status => {
      failRequest(status, {
        title: 'Server Error',
        detail: 'Private database exception',
        traceId: 'trace-ticket-list'
      });

      expect(notifications.notification()).toEqual({
        message: 'An unexpected server error occurred. Please try again or contact support.',
        traceId: 'trace-ticket-list'
      });

      expect(localError()).toBeNull();
      expect(recoveryPanel()).not.toBeNull();

      expect(element().querySelector('tbody tr'))
        .toBeNull();

      expect(logout).not.toHaveBeenCalled();

      // No automatic retry.
      httpTesting.expectNone(ticketsUrl);
    }
  );

  it('shows a neutral recovery state for network failures', () => {
    httpTesting.expectOne({
      method: 'GET',
      url: ticketsUrl
    }).error(new ProgressEvent('error'));

    fixture.detectChanges();

    expect(notifications.notification()).toEqual({
      message: 'Unable to connect to the server. Check your connection and try again.',
      traceId: null
    });

    expect(localError()).toBeNull();
    expect(recoveryPanel()).not.toBeNull();

    expect(
      recoveryPanel()?.getAttribute('role')
    ).toBe('status');

    httpTesting.expectNone(ticketsUrl);
  });

  it('leaves protected-request 401 handling to authInterceptor', () => {
    failRequest(401, {
      title: 'Unauthorized'
    });

    expect(logout).toHaveBeenCalledOnce();

    expect(notifications.notification()).toBeNull();
    expect(localError()).toBeNull();
    expect(recoveryPanel()).not.toBeNull();
  });

  it.each([
    [
      403,
      'You do not have permission to view tickets.'
    ],
    [
      404,
      'The ticket list is unavailable.'
    ],
    [
      409,
      'Unable to retrieve the current ticket list.'
    ]
  ] as const)(
    'handles status %i locally',
    (status, expectedMessage) => {
      failRequest(status, {
        title: 'Request failed'
      });

      expect(localError()?.textContent)
        .toContain(expectedMessage);

      expect(recoveryPanel()).toBeNull();
      expect(notifications.notification()).toBeNull();

      expect(logout).not.toHaveBeenCalled();
    }
  );

  it('displays an ordinary 400 ProblemDetails message locally', () => {
    failRequest(400, {
      title: 'Bad Request',
      detail: 'The ticket query is invalid.'
    });

    expect(localError()?.textContent)
      .toContain('The ticket query is invalid.');

    expect(recoveryPanel()).toBeNull();
    expect(notifications.notification()).toBeNull();
  });

  it('recovers from a server failure through a manual retry', () => {
    failRequest(500, {
      traceId: 'trace-retry'
    });

    expect(recoveryPanel()).not.toBeNull();

    // Simulates the user dismissing the global banner.
    notifications.dismiss();

    retry();

    expect(recoveryPanel()).toBeNull();

    httpTesting.expectOne({
      method: 'GET',
      url: ticketsUrl
    }).flush([ticket]);

    fixture.detectChanges();

    expect(element().textContent)
      .toContain('HD-0001');

    expect(element().textContent)
      .toContain('VPN connection issue');

    expect(localError()).toBeNull();
    expect(recoveryPanel()).toBeNull();
    expect(notifications.notification()).toBeNull();

    httpTesting.expectNone(ticketsUrl);
  });

  it('remains recoverable after repeated failures', () => {
    failRequest(503, {
      traceId: 'trace-first'
    });

    retry();

    failRequest(500, {
      traceId: 'trace-second'
    });

    expect(localError()).toBeNull();
    expect(recoveryPanel()).not.toBeNull();

    expect(notifications.notification()?.traceId)
      .toBe('trace-second');

    retry();

    httpTesting.expectOne({
      method: 'GET',
      url: ticketsUrl
    }).flush([ticket]);

    fixture.detectChanges();

    expect(element().textContent)
      .toContain('HD-0001');

    expect(recoveryPanel()).toBeNull();
    expect(localError()).toBeNull();
  });
});
