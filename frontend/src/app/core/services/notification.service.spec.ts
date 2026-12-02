import { TestBed } from '@angular/core/testing';

import {
  beforeEach,
  describe,
  expect,
  it
} from 'vitest';

import {
  NavigationEnd,
  NavigationStart,
  Router,
  type Event as RouterEvent
} from '@angular/router';

import { Subject } from 'rxjs';

import { NotificationService } from './notification.service';

describe('NotificationService', () => {

  let service: NotificationService;
  let routerEvents: Subject<RouterEvent>;

  beforeEach(() => {
    routerEvents = new Subject<RouterEvent>();

    TestBed.configureTestingModule({
      providers: [
        {
          provide: Router,
          useValue: {
            events: routerEvents.asObservable()
          }
        }
      ]
    });

    service = TestBed.inject(NotificationService);
  });

  it('starts without a notification', () => {
    expect(service.notification()).toBeNull();
  });

  it('publishes an error with its trace ID', () => {
    service.showError({
      message: 'An unexpected server error occurred.',
      traceId: 'trace-123'
    });

    expect(service.notification()).toEqual({
      message: 'An unexpected server error occurred.',
      traceId: 'trace-123'
    });
  });

  it('replaces the previous notification', () => {
    service.showError({
      message: 'First error.',
      traceId: 'trace-001'
    });

    service.showError({
      message: 'Connection failed.',
      traceId: null
    });

    expect(service.notification()).toEqual({
      message: 'Connection failed.',
      traceId: null
    });
  });

  it('stores an immutable notification snapshot', () => {
    const notification = {
      message: 'Original message.',
      traceId: 'trace-original'
    };

    service.showError(notification);

    notification.message = 'Modified message.';
    notification.traceId = 'trace-modified';

    expect(service.notification()).toEqual({
      message: 'Original message.',
      traceId: 'trace-original'
    });

    expect(
      Object.isFrozen(service.notification())
    ).toBe(true);
  });

  it('dismisses the notification and allows another error', () => {
    service.showError({
      message: 'First error.',
      traceId: 'trace-001'
    });

    service.dismiss();

    expect(service.notification()).toBeNull();

    service.showError({
      message: 'Second error.',
      traceId: 'trace-002'
    });

    expect(service.notification()).toEqual({
      message: 'Second error.',
      traceId: 'trace-002'
    });
  });

  it('safely handles repeated dismissal', () => {
    service.dismiss();
    service.dismiss();

    expect(service.notification()).toBeNull();
  });

  it('clears the active notification when navigation starts', () => {
    service.showError({
      message: 'Previous page error.',
      traceId: 'trace-previous'
    });

    routerEvents.next(
      new NavigationStart(1, '/tickets')
    );

    expect(service.notification()).toBeNull();
  });

  it('does not clear a new notification on navigation end', () => {
    routerEvents.next(
      new NavigationStart(1, '/tickets')
    );

    service.showError({
      message: 'Current page error.',
      traceId: 'trace-current'
    });

    routerEvents.next(
      new NavigationEnd(1, '/tickets', '/tickets')
    );

    expect(service.notification()).toEqual({
      message: 'Current page error.',
      traceId: 'trace-current'
    });
  });

});
