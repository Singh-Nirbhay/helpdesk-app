import {
  Injectable,
  inject,
  signal
} from '@angular/core';

import {
  NavigationStart,
  Router
} from '@angular/router';

import {
  takeUntilDestroyed
} from '@angular/core/rxjs-interop';

import { filter } from 'rxjs';

import type {
  ErrorNotification
} from '../models/api-error.models';

@Injectable({
  providedIn: 'root'
})
export class NotificationService {

  private readonly router = inject(Router);

  private readonly currentNotification =
    signal<ErrorNotification | null>(null);

  readonly notification =
    this.currentNotification.asReadonly();

  constructor() {
    this.router.events.pipe(
      filter(event => event instanceof NavigationStart),
      takeUntilDestroyed()
    ).subscribe(() => {
      this.dismiss();
    });
  }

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
