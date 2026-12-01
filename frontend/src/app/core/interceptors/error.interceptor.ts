import type { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';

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

  const notifications = inject(NotificationService);

  return next(request).pipe(
    catchError((error: unknown) => {
      if (isGlobalHttpError(error)) {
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
