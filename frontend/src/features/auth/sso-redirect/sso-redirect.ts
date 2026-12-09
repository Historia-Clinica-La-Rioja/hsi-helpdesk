import { Component, OnInit, DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { Location } from '@angular/common';
import { AuthService } from '../../../core/services/auth.service';

@Component({
  selector: 'app-sso-redirect',
  standalone: true,
  template: `
    <div class="sso-loading">
      <div class="spinner"></div>
      <p>Verificando credenciales con HSI...</p>
    </div>
  `,
  styles: [`
    .sso-loading {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      height: 100vh;
      font-family: sans-serif;
      color: #555;
    }
    .sso-loading p {
      margin-top: 16px;
    }
    .spinner {
      width: 40px;
      height: 40px;
      border: 4px solid #f3f3f3;
      border-top: 4px solid #007bff;
      border-radius: 50%;
      animation: spin 1s linear infinite;
    }
    @keyframes spin {
      0% { transform: rotate(0deg); }
      100% { transform: rotate(360deg); }
    }
  `]
})
export class SsoRedirectComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly authService = inject(AuthService);
  private readonly location = inject(Location);
  private readonly destroyRef = inject(DestroyRef);

  ngOnInit(): void {
    const hsiToken = this.route.snapshot.queryParamMap.get('token');
    if (!hsiToken) {
      this.router.navigate(['/login/user']);
      return;
    }

    this.location.replaceState('/sso-redirect');

    this.authService
      .loginSSO(hsiToken)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res: any) => {
          if (res?.status === 'requires_registration') {
            this.router.navigate(['/login/user'], {
              state: {
                sso_username: res.data?.username || '',
                sso_dni: res.data?.dni || '',
                sso_token: hsiToken
              }
            });
          } else {
            this.router.navigate(['/home/tickets']);
          }
        },
        error: err => {
          console.error('Fallo el SSO:', err);
          this.router.navigate(['/login/user']);
        }
      });
  }
}