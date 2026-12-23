import { Component, DestroyRef, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '../../../core/services/auth.service';
import { HsiHalftoneComponent } from '../../../shared/components/hsi-halftone/hsi-halftone.component';
import { HsiRobotLogoComponent } from '../../../shared/components/hsi-robot-logo/hsi-robot-logo.component';

@Component({
  selector: 'app-login-admin',
  standalone: true,
  imports: [CommonModule, FormsModule, HsiRobotLogoComponent, HsiHalftoneComponent],
  templateUrl: './login-admin.component.html',
  styleUrl: '../user/login.component.scss'
})
export class LoginAdminComponent {
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  adminUsername = '';
  adminPassword = '';
  isLoading = signal(false);
  errorMessage = signal<string | null>(null);

  onSubmit(event: Event): void {
    event.preventDefault();
    if (this.isLoading()) return;

    this.errorMessage.set(null);

    if (!this.adminUsername.trim() || !this.adminPassword.trim()) {
      this.errorMessage.set('Usuario y contraseña son obligatorios.');
      return;
    }

    this.isLoading.set(true);
    this.authService
      .loginAgent(this.adminUsername, this.adminPassword)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.isLoading.set(false);
          this.adminPassword = '';
          const role = (this.authService.currentUser()?.role || '').toLowerCase();
          this.router.navigate([role === 'owner' ? '/owner/dashboard' : '/home/tickets']);
        },
        error: err => {
          this.isLoading.set(false);
          this.errorMessage.set(err.message);
        }
      });
  }
}