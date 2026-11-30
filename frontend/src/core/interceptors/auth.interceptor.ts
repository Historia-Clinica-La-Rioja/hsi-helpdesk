import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { AuthService } from '../services/auth.service';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const authService = inject(AuthService);

  const isApiRequest = req.url.startsWith('/api');
  const isPublicAuthEndpoint = req.url.startsWith('/api/auth/login');

  let authReq = req;
  if (isApiRequest && !isPublicAuthEndpoint && !req.headers.has('Authorization')) {
    const token = authService.token();
    if (token && authService.isLoggedIn()) {
      authReq = req.clone({
        setHeaders: {
          Authorization: `Bearer ${token}`
        }
      });
    }
  }

  return next(authReq).pipe(
    catchError((error: unknown) => {
      if (
        error instanceof HttpErrorResponse &&
        error.status === 401 &&
        isApiRequest &&
        !req.url.startsWith('/api/auth/')
      ) {
        authService.forceLogout();
      }
      return throwError(() => error);
    })
  );
};