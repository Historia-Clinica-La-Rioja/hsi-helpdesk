import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { Observable, tap, catchError, throwError, of } from 'rxjs';

export interface UserProfile {
  id: string;
  username: string;
  firstName: string;
  lastName: string;
  fullName: string;
  role: string;
  dni?: string;
}

export interface AuthLoginData {
  token?: string;
  first_name?: string;
  last_name?: string;
  username?: string;
  dni?: string;
}

export interface AuthApiResponse {
  status: 'success' | 'requires_registration' | 'error';
  data?: AuthLoginData;
  message?: string;
}

interface JwtPayload {
  user_id?: string;
  role?: string;
  exp?: number;
}

const TOKEN_STORAGE_KEY = 'hsi_token';
const USER_STORAGE_KEY = 'hsi_user';
const LOGIN_ROUTE_STORAGE_KEY = 'hsi_login_route';

@Injectable({
  providedIn: 'root'
})
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly apiUrl = '/api';
  private isRedirectingLogout = false;

  currentUser = signal<UserProfile | null>(null);
  token = signal<string | null>(null);

  constructor() {
    this.restoreSession();
  }

  isLoggedIn(): boolean {
    const currentToken = this.token();
    return this.isNonEmptyToken(currentToken) && !this.isTokenExpired(currentToken);
  }

  loginSSO(hsiToken: string): Observable<AuthApiResponse> {
    return this.http.post<AuthApiResponse>(`${this.apiUrl}/auth/login/sso`, { token: hsiToken }).pipe(
      tap(res => {
        if (res?.status === 'success' && res.data?.token) {
          this.processSuccessfulLogin(res.data, { fallbackRole: 'user' });
        }
      }),
      catchError(err =>
        throwError(() => new Error(err.error?.message || 'Error validando el token de HSI.'))
      )
    );
  }

  completeSSORegistration(username: string, dni: string, token: string): Observable<AuthApiResponse> {
    return this.http
      .post<AuthApiResponse>(`${this.apiUrl}/auth/login/sso/complete`, { username, dni, token })
      .pipe(
        tap(res => {
          if (res?.status === 'success' && res.data?.token) {
            this.processSuccessfulLogin(res.data, { fallbackRole: 'user', dni: dni.trim() });
          }
        }),
        catchError(err =>
          throwError(() => new Error(err.error?.message || 'Error al completar el registro.'))
        )
      );
  }

  loginHSI(username: string, dni: string): Observable<AuthApiResponse> {
    const trimmedUser = username.trim();
    const trimmedDni = dni.trim();

    return this.http
      .post<AuthApiResponse>(`${this.apiUrl}/auth/login/hsi`, { username: trimmedUser, dni: trimmedDni })
      .pipe(
        tap(res => {
          if (res?.status === 'success' && res.data?.token) {
            this.processSuccessfulLogin(res.data, {
              fallbackUsername: trimmedUser,
              fallbackFirstName: trimmedUser.split('@')[0],
              fallbackLastName: '',
              fallbackRole: 'user',
              dni: trimmedDni
            });
          }
        }),
        catchError(err =>
          throwError(
            () =>
              new Error(
                err.error?.message || 'Usuario no encontrado en el sistema. Verificá tus credenciales.'
              )
          )
        )
      );
  }

  loginAgent(username: string, password: string): Observable<AuthApiResponse> {
    const trimmedUser = username.trim();

    return this.http
      .post<AuthApiResponse>(`${this.apiUrl}/auth/login/agent`, { username: trimmedUser, password })
      .pipe(
        tap(res => {
          if (res?.status === 'success' && res.data?.token) {
            this.processSuccessfulLogin(res.data, {
              fallbackUsername: trimmedUser,
              fallbackFirstName: trimmedUser.split('@')[0],
              fallbackLastName: '',
              fallbackRole: 'agent'
            });
          }
        }),
        catchError(err =>
          throwError(
            () =>
              new Error(
                err.error?.message || 'Credenciales inválidas. Verificá tu usuario y contraseña.'
              )
          )
        )
      );
  }

  logout(): Observable<AuthApiResponse | null> {
    return this.http.post<AuthApiResponse>(`${this.apiUrl}/auth/logout`, {}).pipe(
      tap(() => this.clearSession()),
      catchError(() => {
        this.clearSession();
        return of(null);
      })
    );
  }

  forceLogout(): void {
    if (this.isRedirectingLogout) return;
    if (!this.token() && !this.getStorageItem(TOKEN_STORAGE_KEY)) return;
    this.clearSession();
  }

  // --- Helpers internos ---

  private processSuccessfulLogin(
    data: AuthLoginData,
    opts: {
      fallbackUsername?: string;
      fallbackFirstName?: string;
      fallbackLastName?: string;
      fallbackRole: string;
      dni?: string;
    }
  ): void {
    if (!data.token) return;

    this.isRedirectingLogout = false;
    const userToken = data.token;
    const decoded = this.decodeToken(userToken);

    const firstName = data.first_name || opts.fallbackFirstName || 'Usuario';
    const lastName = data.last_name ?? opts.fallbackLastName ?? 'HSI';
    const fullName = `${firstName} ${lastName}`.trim();
    const resolvedRole = decoded?.role || opts.fallbackRole;

    const userProfile: UserProfile = {
      id: decoded?.user_id || '',
      username: data.username || opts.fallbackUsername || 'usuario_sso',
      firstName,
      lastName,
      fullName,
      role: resolvedRole,
      ...(opts.dni ? { dni: opts.dni } : {})
    };

    const loginRoute =
      opts.fallbackRole === 'agent' || this.isSupportRole(resolvedRole)
        ? '/login/admin'
        : '/login/user';

    this.setStorageItem(TOKEN_STORAGE_KEY, userToken);
    this.setStorageItem(USER_STORAGE_KEY, JSON.stringify(userProfile));
    this.setStorageItem(LOGIN_ROUTE_STORAGE_KEY, loginRoute);

    this.token.set(userToken);
    this.currentUser.set(userProfile);
  }

  private restoreSession(): void {
    const savedToken = this.getStorageItem(TOKEN_STORAGE_KEY);
    const savedUser = this.getStorageItem(USER_STORAGE_KEY);

    const hasValidUser =
      !!savedUser && savedUser !== 'null' && savedUser !== 'undefined' && savedUser.trim() !== '';

    if (!this.isNonEmptyToken(savedToken) || !hasValidUser || this.isTokenExpired(savedToken)) {
      this.clearSessionStateOnly();
      return;
    }

    try {
      const userObj = JSON.parse(savedUser) as UserProfile;
      if (!userObj.id) {
        const decoded = this.decodeToken(savedToken);
        if (decoded?.user_id) {
          userObj.id = decoded.user_id;
        }
      }
      this.token.set(savedToken);
      this.currentUser.set(userObj);
    } catch {
      this.clearSessionStateOnly();
    }
  }

  private decodeToken(token: string): JwtPayload | null {
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return null;
      let payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      while (payload.length % 4) {
        payload += '=';
      }
      const bytes = Uint8Array.from(atob(payload), c => c.charCodeAt(0));
      const jsonStr = new TextDecoder().decode(bytes);
      return JSON.parse(jsonStr) as JwtPayload;
    } catch {
      return null;
    }
  }

  private isNonEmptyToken(token: string | null): token is string {
    return !!token && token !== 'null' && token !== 'undefined' && token.trim() !== '';
  }

  private isTokenExpired(token: string): boolean {
    const decoded = this.decodeToken(token);
    if (!decoded) return true;
    if (typeof decoded.exp !== 'number') return false;
    return decoded.exp * 1000 <= Date.now();
  }

  private isSupportRole(role?: string): boolean {
    const normalized = (role || '').toLowerCase();
    return normalized === 'agent' || normalized === 'owner' || normalized === 'admin';
  }

  getLoginRoute(): string {
    const currentRole = this.currentUser()?.role;
    if (this.isSupportRole(currentRole)) {
      return '/login/admin';
    }

    const storedUser = this.getStorageItem(USER_STORAGE_KEY);
    if (storedUser) {
      try {
        const parsed = JSON.parse(storedUser) as Partial<UserProfile>;
        if (this.isSupportRole(parsed.role)) {
          return '/login/admin';
        }
      } catch {
        // Ignorar JSON corrupto
      }
    }

    const savedPortal = this.getStorageItem(LOGIN_ROUTE_STORAGE_KEY);
    if (savedPortal === '/login/admin' || savedPortal === '/login/user') {
      return savedPortal;
    }

    return '/login/user';
  }

  private clearSessionStateOnly(): void {
    this.removeStorageItem(TOKEN_STORAGE_KEY);
    this.removeStorageItem(USER_STORAGE_KEY);
    this.token.set(null);
    this.currentUser.set(null);
  }

  private clearSession(): void {
    const targetRoute = this.getLoginRoute();
    this.isRedirectingLogout = true;
    this.clearSessionStateOnly();
    this.router.navigate([targetRoute]).finally(() => {
      this.isRedirectingLogout = false;
    });
  }

  private getStorageItem(key: string): string | null {
    try {
      return typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(key) : null;
    } catch {
      return null;
    }
  }

  private setStorageItem(key: string, value: string): void {
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(key, value);
      }
    } catch {
      // Ignorar errores de cuota o modo privado
    }
  }

  private removeStorageItem(key: string): void {
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem(key);
      }
    } catch {
      // Ignorar errores de almacenamiento
    }
  }
}