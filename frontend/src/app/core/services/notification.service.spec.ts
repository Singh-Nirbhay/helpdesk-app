import { TestBed } from '@angular/core/testing';

import {
  beforeEach,
  describe,
  expect,
  it
} from 'vitest';

import { NotificationService } from './notification.service';

describe('NotificationService', () => {

  let service: NotificationService;

  beforeEach(() => {
    TestBed.configureTestingModule({});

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
});
