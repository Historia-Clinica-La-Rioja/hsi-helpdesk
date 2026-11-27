import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { Observable, tap, catchError, throwError } from 'rxjs';

export interface UserProfile {
  id: string;
  username: string;
  firstName: string;
  lastName: string;
  fullName: string;
  role: string;
  dni?: string;
}

interface JwtPayload {
  user_id?: string;
  role?: string;
  exp?: number;
}

interface AuthLoginData {
  token: string;
  first_name?: string;
  last_name?: string;
  username?: string;
}

const TOKEN_STORAGE_KEY = 'hsi_token';
const USER_STORAGE_KEY = 'hsi_user';

@Injectable({
  providedIn: 'root'
})
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly apiUrl = '/api';

  currentUser = signal<UserProfile | null>(null);
  token = signal<string | null>(null);

  constructor() {
    this.restoreSession();
  }

  isLoggedIn(): boolean {
    const currentToken = this.token();
    if (!this.isNonEmptyToken(currentToken)) {
      return false;
    }

    if (this.isTokenExpired(currentToken)) {
      this.clearSessionStateOnly();
      return false;
    }

    return true;
  }

  loginSSO(hsiToken: string): Observable<any> {
    return this.http.post<any>(`${this.apiUrl}/auth/login/sso`, { token: hsiToken }).pipe(
      tap(res => {
        if (res?.status === 'success' && res?.data?.token) {
          this.processSuccessfulLogin(res.data, { fallbackRole: 'user' });
        }
      }),
      catchError(err =>
        throwError(() => new Error(err.error?.message || 'Error validando el token de HSI.'))
      )
    );
  }

  completeSSORegistration(username: string, dni: string, token: string): Observable<any> {
    return this.http
      .post<any>(`${this.apiUrl}/auth/login/sso/complete`, { username, dni, token })
      .pipe(
        tap(res => {
          if (res?.status === 'success' && res?.data?.token) {
            this.processSuccessfulLogin(res.data, { fallbackRole: 'user', dni: dni.trim() });
          }
        }),
        catchError(err =>
          throwError(() => new Error(err.error?.message || 'Error al completar el registro.'))
        )
      );
  }

  loginHSI(username: string, dni: string): Observable<any> {
    const trimmedUser = username.trim();
    const trimmedDni = dni.trim();

    return this.http
      .post<any>(`${this.apiUrl}/auth/login/hsi`, { username: trimmedUser, dni: trimmedDni })
      .pipe(
        tap(res => {
          if (res?.status === 'success' && res?.data?.token) {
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

  loginAgent(username: string, password: string): Observable<any> {
    const trimmedUser = username.trim();

    return this.http
      .post<any>(`${this.apiUrl}/auth/login/agent`, { username: trimmedUser, password })
      .pipe(
        tap(res => {
          if (res?.status === 'success' && res?.data?.token) {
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

  logout(): Observable<any> {
    return this.http.post<any>(`${this.apiUrl}/auth/logout`, {}).pipe(
      tap(() => this.clearSession()),
      catchError(err => {
        this.clearSession();
        return throwError(() => err);
      })
    );
  }

  forceLogout(): void {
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
    const userToken = data.token;
    const decoded = this.decodeToken(userToken);

    const firstName = data.first_name || opts.fallbackFirstName || 'Usuario';
    const lastName = data.last_name ?? opts.fallbackLastName ?? 'HSI';
    const fullName = `${firstName} ${lastName}`.trim();

    const userProfile: UserProfile = {
      id: decoded?.user_id || '',
      username: data.username || opts.fallbackUsername || 'usuario_sso',
      firstName,
      lastName,
      fullName,
      role: decoded?.role || opts.fallbackRole,
      ...(opts.dni ? { dni: opts.dni } : {})
    };

    sessionStorage.setItem(TOKEN_STORAGE_KEY, userToken);
    sessionStorage.setItem(USER_STORAGE_KEY, JSON.stringify(userProfile));

    this.token.set(userToken);
    this.currentUser.set(userProfile);
  }

  private restoreSession(): void {
    const savedToken = sessionStorage.getItem(TOKEN_STORAGE_KEY);
    const savedUser = sessionStorage.getItem(USER_STORAGE_KEY);

    const hasValidUser =
      !!savedUser && savedUser !== 'null' && savedUser !== 'undefined' && savedUser.trim() !== '';

    if (!this.isNonEmptyToken(savedToken) || !hasValidUser || this.isTokenExpired(savedToken)) {
      this.clearSessionStateOnly();
      return;
    }

    try {
      const userObj: UserProfile = JSON.parse(savedUser);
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
      return JSON.parse(atob(payload)) as JwtPayload;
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

  private getLoginRoute(): string {
    const currentRole = this.currentUser()?.role;
    if (this.isSupportRole(currentRole)) {
      return '/login/admin';
    }

    const storedUser = sessionStorage.getItem(USER_STORAGE_KEY);
    if (storedUser) {
      try {
        const parsed = JSON.parse(storedUser) as Partial<UserProfile>;
        if (this.isSupportRole(parsed.role)) {
          return '/login/admin';
        }
      } catch {
        // Ignorar JSON corrupto y usar ruta por defecto
      }
    }

    return '/login/user';
  }

  private clearSessionStateOnly(): void {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    sessionStorage.removeItem(USER_STORAGE_KEY);
    this.token.set(null);
    this.currentUser.set(null);
  }

  private clearSession(): void {
    const targetRoute = this.getLoginRoute();
    this.clearSessionStateOnly();
    this.router.navigate([targetRoute]);
  }
}