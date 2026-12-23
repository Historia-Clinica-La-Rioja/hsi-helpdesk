import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Subscription, interval } from 'rxjs';
import { AuthService } from './auth.service';

const SUPPORT_ROLES = new Set(['agent', 'admin', 'owner']);

@Injectable({ providedIn: 'root' })
export class PresenceService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  private heartbeatSub?: Subscription;
  private isListeningUnload = false;
  private readonly unloadHandler = () => this.sendOfflineBeacon();

  start(): void {
    const role = (this.auth.currentUser()?.role || '').toLowerCase();
    if (!this.auth.isLoggedIn() || !SUPPORT_ROLES.has(role)) {
      return;
    }

    if (this.heartbeatSub) {
      return;
    }

    this.ping();
    this.heartbeatSub = interval(25000).subscribe(() => {
      if (!this.auth.isLoggedIn()) {
        this.stop(false);
        return;
      }
      this.ping();
    });

    if (!this.isListeningUnload && typeof window !== 'undefined') {
      window.addEventListener('beforeunload', this.unloadHandler);
      this.isListeningUnload = true;
    }
  }

  stop(notifyOffline = true): void {
    if (this.heartbeatSub) {
      this.heartbeatSub.unsubscribe();
      this.heartbeatSub = undefined;
    }
    if (this.isListeningUnload && typeof window !== 'undefined') {
      window.removeEventListener('beforeunload', this.unloadHandler);
      this.isListeningUnload = false;
    }
    if (notifyOffline) {
      this.sendOfflineBeacon();
    }
  }

  private ping(): void {
    this.http.post('/api/presence/heartbeat', {}).subscribe({
      error: () => {}
    });
  }

  private sendOfflineBeacon(): void {
    const token = this.auth.token();
    if (!token || typeof fetch === 'undefined') {
      return;
    }
    try {
      fetch('/api/presence/offline', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: '{}',
        keepalive: true
      }).catch(() => {});
    } catch {
      // Ignorar errores de red al cerrar pestaña
    }
  }
}