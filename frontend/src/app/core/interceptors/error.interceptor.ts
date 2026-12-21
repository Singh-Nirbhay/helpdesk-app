import type { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { NotificationService } from '../services/notification.service';

import {
  isGlobalHttpError,
  parseApiError
} from '../utils/api-error.utils';

import { getApiPath } from '../utils/api-url.utils';

export const errorInterceptor: HttpInterceptorFn = (request, next) => {
  if (getApiPath(request.url) === null) {
    return next(request);
  }

const authService = inject(AuthService);
const notifications = inject(NotificationService);
const requestSession = authService.session();

// Check session identity and validity when the HTTP response arrives.
const canPublishForRequestSession = (): boolean =>
  authService.session() === requestSession &&
  (requestSession === null || authService.getToken() !== null);

  return next(request).pipe(
    catchError((error: unknown) => {
      if (isGlobalHttpError(error) && canPublishForRequestSession()) {
        const parsed = parseApiError(error);

        notifications.showError({
          message: parsed.message,
          traceId: parsed.traceId
        });
      }

      return throwError(() => error);
    })
  );
};
