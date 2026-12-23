
import { Component, EventEmitter, Input, OnDestroy, Output, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AccountEmailError, AuthService } from '../../../core/services/auth.service';

export type EmailModalMode = 'onboarding' | 'manage';
type ModalStep = 'email' | 'code' | 'success';

const STRICT_EMAIL_REGEX =
  /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,63}$/;

@Component({
  selector: 'app-email-verification-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="evm-backdrop" (click)="onBackdropClick()">
      <div class="evm-card" role="dialog" aria-modal="true" (click)="$event.stopPropagation()">
        <button
          type="button"
          class="evm-close-btn"
          [disabled]="isBusy()"
          aria-label="Cerrar"
          (click)="onCloseOrSkip()"
        >
          <span class="material-icons">close</span>
        </button>

        @if (step() === 'email') {
          <div class="evm-header">
            <div class="evm-icon-badge">
              <span class="material-icons">mark_email_read</span>
            </div>
            <h3>
              @if (mode === 'onboarding') {
                ¡Hola, {{ displayFirstName() }}! Registrá tu correo
              } @else if (hasVerifiedEmail()) {
                Cambiar correo electrónico
              } @else {
                Agregar correo electrónico
              }
            </h3>
            <p class="evm-subtitle">
              Asociá una dirección de correo válida a tu cuenta para recibir avisos de asignación,
              transferencia, resolución y respuestas pendientes en tus tickets.
            </p>
          </div>

          @if (mode === 'onboarding') {
            <div class="evm-warning-box">
              <span class="material-icons">warning_amber</span>
              <p>
                Podés omitir este paso y usar el sistema normalmente, pero
                <strong>no recibirás notificaciones por correo electrónico</strong> sobre tus
                tickets ni mensajes del chat. Podrás configurarlo más adelante cuando quieras.
              </p>
            </div>
          } @else if (hasVerifiedEmail()) {
            <div class="evm-current-box">
              <span class="material-icons">verified</span>
              <span>Correo actual verificado: <strong>{{ currentEmail() }}</strong></span>
            </div>
          }

          <form class="evm-form" (submit)="onRequestCode($event)" novalidate>
            <label for="evm-email-input">Correo electrónico</label>
            <input
              id="evm-email-input"
              type="email"
              name="email"
              [(ngModel)]="emailInput"
              (ngModelChange)="clearError()"
              [disabled]="isSending()"
              placeholder="nombre@dominio.com"
              autocomplete="email"
              maxlength="254"
              required
            />

            @if (errorMessage()) {
              <div class="evm-error">
                <span class="material-icons">error_outline</span>
                <span>{{ errorMessage() }}</span>
              </div>
            }

            <div class="evm-actions">
              <button
                type="submit"
                class="evm-btn evm-btn-primary"
                [disabled]="isSending() || cooldownSeconds() > 0"
              >
                @if (isSending()) {
                  <span class="material-icons evm-spin">sync</span>
                  Enviando código...
                } @else if (cooldownSeconds() > 0) {
                  Esperá {{ cooldownSeconds() }} s
                } @else {
                  Enviar código de 6 dígitos
                }
              </button>

              <button
                type="button"
                class="evm-btn evm-btn-secondary"
                [disabled]="isBusy()"
                (click)="onCloseOrSkip()"
              >
                {{ mode === 'onboarding' ? 'Omitir por ahora' : 'Cancelar' }}
              </button>
            </div>
          </form>
        } @else if (step() === 'code') {
          <div class="evm-header">
            <div class="evm-icon-badge">
              <span class="material-icons">pin</span>
            </div>
            <h3>Ingresá el código de verificación</h3>
            <p class="evm-subtitle">
              Enviamos un código de 6 dígitos a <strong>{{ pendingEmail() }}</strong>.
              Revisá tu bandeja de entrada (y Spam o Correo no deseado). El código vence en 15 minutos.
            </p>
          </div>

          <form class="evm-form" (submit)="onVerifyCode($event)" novalidate>
            <label for="evm-code-input">Código de 6 dígitos</label>
            <input
              id="evm-code-input"
              class="evm-code-input"
              type="text"
              name="code"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="6"
              [ngModel]="codeInput"
              (ngModelChange)="onCodeInputChange($event)"
              [disabled]="isVerifying()"
              placeholder="000000"
              required
            />

            @if (errorMessage()) {
              <div class="evm-error">
                <span class="material-icons">error_outline</span>
                <span>{{ errorMessage() }}</span>
              </div>
            }

            @if (infoMessage()) {
              <div class="evm-info">
                <span class="material-icons">check_circle_outline</span>
                <span>{{ infoMessage() }}</span>
              </div>
            }

            <div class="evm-actions">
              <button
                type="submit"
                class="evm-btn evm-btn-primary"
                [disabled]="isVerifying() || codeInput.length !== 6"
              >
                @if (isVerifying()) {
                  <span class="material-icons evm-spin">sync</span>
                  Verificando...
                } @else {
                  Verificar correo
                }
              </button>

              <div class="evm-secondary-row">
                <button
                  type="button"
                  class="evm-link-btn"
                  [disabled]="isBusy() || cooldownSeconds() > 0"
                  (click)="onResendCode()"
                >
                  @if (cooldownSeconds() > 0) {
                    Reenviar en {{ cooldownSeconds() }} s
                  } @else {
                    Reenviar código
                  }
                </button>
                <span class="evm-dot">·</span>
                <button
                  type="button"
                  class="evm-link-btn"
                  [disabled]="isBusy()"
                  (click)="onChangeEmailStep()"
                >
                  Corregir correo
                </button>
              </div>

              @if (mode === 'onboarding') {
                <button
                  type="button"
                  class="evm-btn evm-btn-secondary"
                  [disabled]="isBusy()"
                  (click)="onCloseOrSkip()"
                >
                  Omitir por ahora
                </button>
              }
            </div>
          </form>
        } @else {
          <div class="evm-header evm-success-state">
            <div class="evm-icon-badge evm-icon-success">
              <span class="material-icons">verified</span>
            </div>
            <h3>¡Correo verificado!</h3>
            <p class="evm-subtitle">
              Tu cuenta quedó vinculada a <strong>{{ pendingEmail() }}</strong>.
              A partir de ahora vas a recibir las notificaciones de tus tickets y del chat en esa dirección.
            </p>
            <button type="button" class="evm-btn evm-btn-primary evm-continue-btn" (click)="closed.emit()">
              Continuar
            </button>
          </div>
        }
      </div>
    </div>
  `,
  styles: [`
    .evm-backdrop {
      position: fixed;
      inset: 0;
      background-color: rgba(15, 23, 42, 0.58);
      backdrop-filter: blur(4px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
      z-index: 2500;
    }

    .evm-card {
      position: relative;
      width: 100%;
      max-width: 460px;
      background: #ffffff;
      border-radius: 16px;
      padding: 28px 26px 24px;
      box-shadow: 0 22px 48px rgba(15, 23, 42, 0.25);
      color: var(--color-text-primary, #26374e);
      font-family: var(--font-body, sans-serif);
      box-sizing: border-box;
    }

    .evm-close-btn {
      position: absolute;
      top: 14px;
      right: 14px;
      background: transparent;
      border: none;
      color: #64748b;
      cursor: pointer;
      width: 32px;
      height: 32px;
      border-radius: 8px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: background-color 0.15s ease, color 0.15s ease;
    }

    .evm-close-btn:hover:not(:disabled) {
      background-color: #f1f5f9;
      color: #0f172a;
    }

    .evm-close-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    .evm-header {
      text-align: center;
      margin-bottom: 18px;
    }

    .evm-icon-badge {
      width: 52px;
      height: 52px;
      margin: 0 auto 12px;
      border-radius: 14px;
      background-color: #f0fdfa;
      border: 1px solid #99f6e4;
      color: #0f766e;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .evm-icon-badge .material-icons {
      font-size: 28px;
    }

    .evm-icon-success {
      background-color: #ecfdf5;
      border-color: #6ee7b7;
      color: #059669;
    }

    .evm-header h3 {
      margin: 0 0 8px;
      font-size: 20px;
      font-weight: 700;
      font-family: var(--font-heading, sans-serif);
      color: #0f172a;
    }

    .evm-subtitle {
      margin: 0;
      font-size: 13.5px;
      line-height: 1.5;
      color: #475569;
      word-break: break-word;
    }

    .evm-warning-box {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      background-color: #fffbeb;
      border: 1px solid #fde68a;
      border-radius: 10px;
      padding: 12px 13px;
      margin-bottom: 18px;
      color: #92400e;
      font-size: 12.5px;
      line-height: 1.45;
    }

    .evm-warning-box .material-icons {
      font-size: 20px;
      color: #d97706;
      flex-shrink: 0;
      margin-top: 1px;
    }

    .evm-warning-box p {
      margin: 0;
    }

    .evm-current-box {
      display: flex;
      align-items: center;
      gap: 8px;
      background-color: #f0fdfa;
      border: 1px solid #99f6e4;
      border-radius: 10px;
      padding: 10px 12px;
      margin-bottom: 16px;
      font-size: 12.5px;
      color: #115e59;
      word-break: break-all;
    }

    .evm-current-box .material-icons {
      font-size: 18px;
      color: #0f766e;
      flex-shrink: 0;
    }

    .evm-form {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .evm-form label {
      font-size: 13px;
      font-weight: 600;
      color: #334155;
    }

    .evm-form input {
      width: 100%;
      padding: 11px 13px;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      font-size: 14.5px;
      color: #0f172a;
      background-color: #ffffff;
      box-sizing: border-box;
      outline: none;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }

    .evm-form input:focus {
      border-color: #0f766e;
      box-shadow: 0 0 0 3px rgba(15, 118, 110, 0.15);
    }

    .evm-form input:disabled {
      background-color: #f8fafc;
      color: #94a3b8;
    }

    .evm-code-input {
      text-align: center;
      font-family: monospace;
      font-size: 26px !important;
      font-weight: 700;
      letter-spacing: 10px;
      padding-left: 20px !important;
    }

    .evm-error,
    .evm-info {
      display: flex;
      align-items: flex-start;
      gap: 7px;
      border-radius: 8px;
      padding: 9px 11px;
      font-size: 12.5px;
      line-height: 1.4;
      margin-top: 2px;
    }

    .evm-error {
      background-color: #fef2f2;
      border: 1px solid #fecaca;
      color: #b91c1c;
    }

    .evm-info {
      background-color: #ecfdf5;
      border: 1px solid #a7f3d0;
      color: #047857;
    }

    .evm-error .material-icons,
    .evm-info .material-icons {
      font-size: 17px;
      flex-shrink: 0;
      margin-top: 1px;
    }

    .evm-actions {
      display: flex;
      flex-direction: column;
      gap: 9px;
      margin-top: 10px;
    }

    .evm-btn {
      width: 100%;
      padding: 11px 16px;
      border-radius: 10px;
      border: none;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      transition: background-color 0.15s ease, opacity 0.15s ease;
    }

    .evm-btn:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }

    .evm-btn-primary {
      background-color: #0f766e;
      color: #ffffff;
    }

    .evm-btn-primary:hover:not(:disabled) {
      background-color: #0d625b;
    }

    .evm-btn-secondary {
      background-color: #f1f5f9;
      color: #334155;
    }

    .evm-btn-secondary:hover:not(:disabled) {
      background-color: #e2e8f0;
    }

    .evm-secondary-row {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 4px 0;
    }

    .evm-link-btn {
      background: transparent;
      border: none;
      color: #0f766e;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      padding: 2px 4px;
    }

    .evm-link-btn:hover:not(:disabled) {
      text-decoration: underline;
    }

    .evm-link-btn:disabled {
      color: #94a3b8;
      cursor: not-allowed;
    }

    .evm-dot {
      color: #cbd5e1;
    }

    .evm-success-state {
      margin-bottom: 0;
    }

    .evm-continue-btn {
      margin-top: 20px;
    }

    .evm-spin {
      font-size: 18px;
      animation: evm-rotate 1s linear infinite;
    }

    @keyframes evm-rotate {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }

    @media (max-width: 480px) {
      .evm-card {
        padding: 24px 18px 20px;
      }

      .evm-code-input {
        font-size: 22px !important;
        letter-spacing: 8px;
      }
    }
  `]
})
export class EmailVerificationModalComponent implements OnDestroy {
  @Input() mode: EmailModalMode = 'onboarding';
  @Output() closed = new EventEmitter<void>();
  @Output() verified = new EventEmitter<string>();

  private readonly authService = inject(AuthService);
  private cooldownTimer: ReturnType<typeof setInterval> | null = null;

  emailInput = '';
  codeInput = '';

  readonly step = signal<ModalStep>('email');
  readonly pendingEmail = signal('');
  readonly isSending = signal(false);
  readonly isVerifying = signal(false);
  readonly isDismissing = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly infoMessage = signal<string | null>(null);
  readonly cooldownSeconds = signal(0);

  readonly isBusy = computed(() => this.isSending() || this.isVerifying() || this.isDismissing());

  readonly displayFirstName = computed(() => {
    const user = this.authService.currentUser();
    return user?.firstName || user?.username || 'usuario';
  });

  readonly currentEmail = computed(() => this.authService.currentUser()?.email || '');
  readonly hasVerifiedEmail = computed(() => !!this.authService.currentUser()?.emailVerified && !!this.currentEmail());

  ngOnDestroy(): void {
    this.stopCooldown();
  }

  onBackdropClick(): void {
    // En primer ingreso evitamos cerrar por clic accidental fuera del modal
    if (this.mode === 'manage' && !this.isBusy()) {
      this.closed.emit();
    }
  }

  clearError(): void {
    this.errorMessage.set(null);
  }

  onCodeInputChange(value: string): void {
    const digitsOnly = (value || '').replace(/\D/g, '').slice(0, 6);
    this.codeInput = digitsOnly;
    this.errorMessage.set(null);
  }

  onRequestCode(event: Event): void {
    event.preventDefault();
    const normalized = this.emailInput.trim().toLowerCase();

    if (!normalized) {
      this.errorMessage.set('Ingresá tu dirección de correo electrónico.');
      return;
    }
    if (!STRICT_EMAIL_REGEX.test(normalized) || normalized.length > 254) {
      this.errorMessage.set('Ingresá un correo válido con dominio completo (ej: nombre@dominio.com).');
      return;
    }

    this.sendCode(normalized, false);
  }

  onResendCode(): void {
    const target = this.pendingEmail();
    if (!target || this.cooldownSeconds() > 0 || this.isBusy()) return;
    this.sendCode(target, true);
  }

  onChangeEmailStep(): void {
    this.errorMessage.set(null);
    this.infoMessage.set(null);
    this.codeInput = '';
    this.emailInput = this.pendingEmail() || this.emailInput;
    this.step.set('email');
  }

  onVerifyCode(event: Event): void {
    event.preventDefault();
    const code = this.codeInput.trim();
    if (code.length !== 6) {
      this.errorMessage.set('Ingresá los 6 dígitos del código recibido.');
      return;
    }

    this.isVerifying.set(true);
    this.errorMessage.set(null);
    this.infoMessage.set(null);

    this.authService.verifyEmailCode(code).subscribe({
      next: res => {
        this.isVerifying.set(false);
        this.stopCooldown();
        const verifiedEmail = res.data?.email || this.pendingEmail();
        this.pendingEmail.set(verifiedEmail);
        this.step.set('success');
        this.verified.emit(verifiedEmail);
      },
      error: (err: Error) => {
        this.isVerifying.set(false);
        this.errorMessage.set(err.message || 'Código inválido o vencido.');
      }
    });
  }

  onCloseOrSkip(): void {
    if (this.isBusy()) return;

    if (this.mode === 'onboarding' && this.step() !== 'success') {
      this.isDismissing.set(true);
      this.authService.dismissEmailPrompt().subscribe({
        next: () => {
          this.isDismissing.set(false);
          this.closed.emit();
        },
        error: () => {
          this.isDismissing.set(false);
          this.closed.emit();
        }
      });
      return;
    }

    this.closed.emit();
  }

  private sendCode(normalizedEmail: string, isResend: boolean): void {
    this.isSending.set(true);
    this.errorMessage.set(null);
    this.infoMessage.set(null);

    this.authService.requestEmailVerificationCode(normalizedEmail).subscribe({
      next: res => {
        this.isSending.set(false);
        this.pendingEmail.set(res.email || normalizedEmail);
        this.codeInput = '';
        this.step.set('code');
        this.startCooldown(res.cooldown_seconds ?? 60);
        if (isResend) {
          this.infoMessage.set('Reenviamos un nuevo código de 6 dígitos a tu correo.');
        }
      },
      error: (err: AccountEmailError) => {
        this.isSending.set(false);
        this.errorMessage.set(err.message || 'No se pudo enviar el código de verificación.');
        if (err.cooldownSeconds && err.cooldownSeconds > 0) {
          this.startCooldown(err.cooldownSeconds);
        }
      }
    });
  }

  private startCooldown(seconds: number): void {
    this.stopCooldown();
    const initial = Math.max(0, Math.floor(seconds));
    this.cooldownSeconds.set(initial);
    if (initial === 0) return;

    this.cooldownTimer = setInterval(() => {
      const next = this.cooldownSeconds() - 1;
      if (next <= 0) {
        this.cooldownSeconds.set(0);
        this.stopCooldown();
      } else {
        this.cooldownSeconds.set(next);
      }
    }, 1000);
  }

  private stopCooldown(): void {
    if (this.cooldownTimer !== null) {
      clearInterval(this.cooldownTimer);
      this.cooldownTimer = null;
    }
  }
}