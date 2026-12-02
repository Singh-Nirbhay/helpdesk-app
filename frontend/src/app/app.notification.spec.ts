import { signal } from '@angular/core';

import {
  TestBed,
  type ComponentFixture
} from '@angular/core/testing';

import { provideRouter } from '@angular/router';

import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { App } from './app';

import { AuthService } from './core/services/auth.service';
import {
  NotificationService
} from './core/services/notification.service';

describe('App global error notification', () => {

  let fixture: ComponentFixture<App>;
  let notifications: NotificationService;

  function element(): HTMLElement {
    return fixture.nativeElement;
  }

  function banner(): HTMLElement | null {
    return element().querySelector(
      '.global-error-banner'
    );
  }

  beforeEach(async () => {
    const authService = {
      session: signal(null),
      isAuthenticated: signal(false),
      userRole: signal(null),
      getToken: vi.fn().mockReturnValue(null),
      logout: vi.fn().mockResolvedValue(true)
    };

    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: authService
        }
      ]
    }).compileComponents();

    notifications = TestBed.inject(
      NotificationService
    );

    fixture = TestBed.createComponent(App);

    await fixture.whenStable();
  });

  it('does not render a banner when no error exists', () => {
    expect(banner()).toBeNull();

    expect(
      element().querySelector('router-outlet')
    ).not.toBeNull();
  });

  it('renders an error message and trace ID while signed out', async () => {
    notifications.showError({
      message: 'An unexpected server error occurred.',
      traceId: 'trace-123'
    });

    await fixture.whenStable();

    expect(banner()).not.toBeNull();

    const alert = banner()?.querySelector(
      '[role="alert"]'
    );

    expect(alert?.textContent).toContain(
      'An unexpected server error occurred.'
    );

    expect(
      banner()?.querySelector('.global-error-trace')
        ?.textContent
    ).toContain('trace-123');
  });

  it('omits the trace ID section when no trace ID exists', async () => {
    notifications.showError({
      message: 'Unable to connect to the server.',
      traceId: null
    });

    await fixture.whenStable();

    expect(banner()?.textContent).toContain(
      'Unable to connect to the server.'
    );

    expect(
      banner()?.querySelector('.global-error-trace')
    ).toBeNull();
  });

  it('replaces the visible error without creating another banner', async () => {
    notifications.showError({
      message: 'First error.',
      traceId: 'trace-001'
    });

    await fixture.whenStable();

    notifications.showError({
      message: 'Second error.',
      traceId: 'trace-002'
    });

    await fixture.whenStable();

    expect(
      element().querySelectorAll('.global-error-banner')
    ).toHaveLength(1);

    expect(banner()?.textContent)
      .toContain('Second error.');

    expect(banner()?.textContent)
      .not.toContain('First error.');

    expect(banner()?.textContent)
      .toContain('trace-002');
  });

  it('dismisses the banner without removing the router outlet', async () => {
    const routerOutlet = element().querySelector(
      'router-outlet'
    );

    expect(routerOutlet).not.toBeNull();

    notifications.showError({
      message: 'Server unavailable.',
      traceId: null
    });

    await fixture.whenStable();

    const dismissButton =
      banner()?.querySelector<HTMLButtonElement>(
        '.notification-dismiss'
      );

    expect(dismissButton).not.toBeNull();
    expect(dismissButton).not.toBeUndefined();

    dismissButton?.click();

    await fixture.whenStable();

    expect(notifications.notification()).toBeNull();
    expect(banner()).toBeNull();

    expect(
      element().querySelector('router-outlet')
    ).toBe(routerOutlet);
  });
});
