import { Injectable, signal } from '@angular/core';

import type {
  ErrorNotification
} from '../models/api-error.models';

@Injectable({
  providedIn: 'root'
})
export class NotificationService {

  private readonly currentNotification =
    signal<ErrorNotification | null>(null);

  readonly notification =
    this.currentNotification.asReadonly();

  showError(notification: ErrorNotification): void {
    this.currentNotification.set(
      Object.freeze({
        message: notification.message,
        traceId: notification.traceId
      })
    );
  }

  dismiss(): void {
    this.currentNotification.set(null);
  }
}
