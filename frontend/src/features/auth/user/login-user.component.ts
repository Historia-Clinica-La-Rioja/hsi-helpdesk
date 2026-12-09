import { Component, inject, signal, OnInit, DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule, Location } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, ActivatedRoute } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { HsiRobotLogoComponent } from '../../../shared/components/hsi-robot-logo/hsi-robot-logo.component';
import { HsiHalftoneComponent } from '../../../shared/components/hsi-halftone/hsi-halftone.component';

@Component({
  selector: 'app-login-user',
  standalone: true,
  imports: [CommonModule, FormsModule, HsiRobotLogoComponent, HsiHalftoneComponent],
  templateUrl: './login-user.component.html',
  styleUrl: './login.component.scss'
})
export class LoginUserComponent implements OnInit {
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly location = inject(Location);
  private readonly destroyRef = inject(DestroyRef);

  hsiEmail = '';
  hsiDni = '';
  isLoading = signal(false);
  errorMessage = signal<string | null>(null);

  showSsoModal = signal(false);
  ssoUsername = signal('');
  ssoDni = '';
  pendingSsoToken = '';

  ngOnInit(): void {
    const navState = history.state as {
      sso_token?: string;
      sso_username?: string;
      sso_dni?: string;
    } | null;

    if (navState?.sso_token) {
      this.openSsoModal(navState.sso_username, navState.sso_token, navState.sso_dni);
      history.replaceState({}, '', '/login/user');
      return;
    }

    const directToken = this.route.snapshot.queryParamMap.get('token');
    if (directToken) {
      this.location.replaceState('/login/user');
      this.handleSSOLogin(directToken);
    }
  }

  handleSSOLogin(token: string): void {
    this.isLoading.set(true);
    this.authService
      .loginSSO(token)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res: any) => {
          this.isLoading.set(false);
          if (res?.status === 'requires_registration') {
            this.openSsoModal(res.data?.username, token, res.data?.dni);
          } else {
            this.router.navigate(['/home/tickets']);
          }
        },
        error: err => {
          this.isLoading.set(false);
          this.errorMessage.set(err.message);
        }
      });
  }

  onCompleteSSO(): void {
    this.errorMessage.set(null);
    if (!this.ssoUsername().trim() || !this.ssoDni.trim()) {
      this.errorMessage.set('El correo institucional y el DNI son obligatorios.');
      return;
    }

    this.isLoading.set(true);
    this.authService
      .completeSSORegistration(this.ssoUsername().trim(), this.ssoDni.trim(), this.pendingSsoToken)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.isLoading.set(false);
          this.showSsoModal.set(false);
          this.pendingSsoToken = '';
          this.router.navigate(['/home/tickets']);
        },
        error: err => {
          this.isLoading.set(false);
          this.errorMessage.set(err.message);
        }
      });
  }

  onSubmit(event: Event): void {
    event.preventDefault();
    this.isLoading.set(true);
    this.errorMessage.set(null);

    if (!this.hsiEmail.trim() || !this.hsiDni.trim()) {
      this.isLoading.set(false);
      this.errorMessage.set('Usuario (Email) y DNI son obligatorios.');
      return;
    }

    this.authService
      .loginHSI(this.hsiEmail, this.hsiDni)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.isLoading.set(false);
          this.router.navigate(['/home']);
        },
        error: err => {
          this.isLoading.set(false);
          this.errorMessage.set(err.message);
        }
      });
  }

  private openSsoModal(username: string | undefined, token: string, dni?: string): void {
    const cleanUser = username && !username.endsWith('@hsi.local') ? username : '';
    this.ssoUsername.set(cleanUser);
    if (dni) {
      this.ssoDni = dni;
    }
    this.pendingSsoToken = token;
    this.showSsoModal.set(true);
  }
}