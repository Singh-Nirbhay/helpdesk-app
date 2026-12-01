import {
  HttpErrorResponse,
  HttpInterceptorFn
} from '@angular/common/http';

import { getApiPath } from '../utils/api-url.utils';

import { inject } from '@angular/core';
import { isActive, Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';

import { AuthService } from '../services/auth.service';
import { environment } from '../../../environments/environment';




export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const apiPath = getApiPath(req.url);

  // Never attach authentication headers to unrelated requests.
  if (apiPath === null) {
    return next(req);
  }

  const authService = inject(AuthService);
  const router = inject(Router);

  const requestSession = authService.session();
  const token = authService.getToken();

  const isAuthEndpoint =
    apiPath === '/auth/login' ||
    apiPath === '/auth/register';

  const authReq = token
    ? req.clone({
      setHeaders: {
        Authorization: `Bearer ${token}`
      }
    })
    : req;

  return next(authReq).pipe(
    catchError((error: unknown) => {
      if (
        error instanceof HttpErrorResponse &&
        error.status === 401 &&
        !isAuthEndpoint
      ) {
        const currentSession = authService.session();

        // An older request must not clear a newer session.
        const hasNewSession =
          currentSession !== null &&
          currentSession !== requestSession;

        const alreadyOnLogin =
          currentSession === null &&
          isActive('/login', router, {
            paths: 'exact',
            queryParams: 'ignored'
          })();

        if (!hasNewSession && !alreadyOnLogin) {
          void authService.logout().catch(() => {
            console.error(
              'Unable to navigate to login after session cleanup.'
            );
          });
        }
      }

      return throwError(() => error);
    })
  );
};
