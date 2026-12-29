import { Component, DestroyRef, inject, signal, computed, effect } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterOutlet, Router, NavigationEnd } from '@angular/router';
import { filter } from 'rxjs';
import { AuthService, UserProfile } from '../../core/services/auth.service';
import { TicketService } from '../../core/services/ticket.service';
import { PresenceService } from '../../core/services/presence.service';
import { ChatbotWidgetComponent } from '../chatbot/chatbot-widget.component';
import { HsiRobotLogoComponent } from '../../shared/components/hsi-robot-logo/hsi-robot-logo.component';
import {
  EmailModalMode,
  EmailVerificationModalComponent
} from '../../shared/components/email-verification-modal/email-verification-modal.component';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [
    ChatbotWidgetComponent,
    HsiRobotLogoComponent,
    EmailVerificationModalComponent,
    RouterOutlet
  ],
  template: `
    <div class="home-layout">
      <aside class="sidebar">
        <div class="sidebar-top">
          <div
            class="user-avatar-circle"
            (click)="openManageEmailModal()"
            [attr.data-tooltip]="(isUserRole() ? 'Perfil de usuario' : isOwnerRole() ? 'Perfil de propietario' : 'Perfil de agente') + ': ' + currentUserDisplayName() + ' · Gestionar correo'"
          >
            {{ currentUserInitials() }}
          </div>
        </div>

        <div class="sidebar-middle">
          @if (isUserRole()) {
            <div
              class="sidebar-item"
              [class.active]="isRouteActive('list')"
              [class.inactive]="!hasTickets()"
              (click)="onHistoryIconClick()"
              [title]="hasTickets() ? 'Ver mis tickets (' + activeCount() + ' activos)' : 'Aún no tenés tickets enviados'"
            >
              <span class="material-icons">chat</span>
              @if (activeCount() > 0) {
                <span class="notification-badge">{{ activeCount() }}</span>
              }
            </div>

            <div
              class="sidebar-item"
              [class.active]="isRouteActive('create')"
              (click)="onCreateTicketClick()"
              title="Crear un nuevo ticket"
            >
              <span class="material-icons">add_box</span>
            </div>

            <div
              class="sidebar-item"
              [class.active]="isTrainingActive()"
              (click)="onTrainingClick()"
              title="Capacitación"
            >
              <span class="material-icons">school</span>
            </div>

            <div
              class="sidebar-item"
              [class.active]="isRouteActive('archived')"
              (click)="onArchivedTicketsClick()"
              title="Tickets archivados"
            >
              <span class="material-icons">archive</span>
            </div>
          } @else {
            @if (isOwnerRole()) {
              <div
                class="sidebar-item owner-shortcut"
                (click)="onOwnerPanelClick()"
                title="Panel de Propietario (/owner)"
              >
                <span class="material-icons">admin_panel_settings</span>
              </div>
            }

            <div
              class="sidebar-item"
              [class.active]="isRouteActive('list')"
              (click)="onHistoryIconClick()"
              [title]="'Ver tickets de soporte (' + activeCount() + ' activos)'"
            >
              <span class="material-icons">local_activity</span>
              @if (activeCount() > 0) {
                <span class="notification-badge">{{ activeCount() }}</span>
              }
            </div>

            <div
              class="sidebar-item"
              [class.active]="isKnowledgeBaseActive()"
              (click)="onKnowledgeBaseClick()"
              title="Base de Conocimiento"
            >
              <span class="material-icons">menu_book</span>
            </div>

            <div
              class="sidebar-item"
              [class.active]="isShiftsActive()"
              (click)="onShiftsClick()"
              title="Agenda de Guardias"
            >
              <span class="material-icons">calendar_month</span>
            </div>

            <div
              class="sidebar-item"
              [class.active]="isRouteActive('archived')"
              (click)="onArchivedTicketsClick()"
              title="Tickets archivados"
            >
              <span class="material-icons">archive</span>
            </div>
          }
        </div>

        <div class="sidebar-bottom">
          <div
            class="sidebar-item email-btn"
            [class.email-verified]="hasVerifiedEmail()"
            (click)="openManageEmailModal()"
            [title]="emailButtonTooltip()"
          >
            <span class="material-icons">{{ hasVerifiedEmail() ? 'mark_email_read' : 'mail_outline' }}</span>
          </div>

          <div class="sidebar-item profile-btn" (click)="onLogout()" title="Cerrar sesión">
            <span class="material-icons">logout</span>
          </div>
        </div>
      </aside>

      <main class="main-content" [class.full-bleed]="isShiftsActive()">
        @if (!isShiftsActive()) {
          <div class="top-spacer"></div>
        }

        <div class="content-area" [class.full-bleed]="isShiftsActive()">
          <div class="content-card" [class.full-bleed]="isShiftsActive()">
            <router-outlet></router-outlet>
          </div>
        </div>

        @if (isUserRole()) {
          <app-chatbot-widget></app-chatbot-widget>
        }
      </main>
    </div>

    @if (showEmailModal()) {
      <app-email-verification-modal
        [mode]="emailModalMode()"
        (closed)="onEmailModalClosed()"
      ></app-email-verification-modal>
    }

    @if (showLogoutConfirm()) {
      <div class="logout-overlay">
        <div class="logout-dialog">
          <span class="material-icons logout-icon">logout</span>
          <h4>Cerrar sesión</h4>

          @if (hasActiveChat()) {
            <p class="logout-text">
              Tenés una conversación activa con el Asistente Virtual. Si cerrás sesión, perderás el progreso de tu consulta y el historial del chat.
            </p>
          } @else {
            <p class="logout-text">
              ¿Estás seguro de que deseas cerrar sesión en el sistema?
            </p>
          }

          <div class="logout-actions">
            <button class="cancel-btn" (click)="cancelLogout()">Cancelar</button>
            <button class="accept-btn" (click)="confirmLogout()">Cerrar sesión</button>
          </div>
        </div>
      </div>
    }

    @if (showAboutModal()) {
      <div class="about-modal-overlay">
        <div class="about-modal-dialog">
          <div class="about-modal-header">
            <span class="material-icons info-logo-icon">info</span>
            <h3>¿Qué es el Sistema de Soporte de HSI?</h3>
          </div>

          <div class="about-modal-body">
            <p class="intro-text">
              El Sistema de Soporte de HSI es la plataforma oficial para la gestión de consultas, reclamos e incidentes relacionados con la Historia de Salud Integrada en la Provincia de La Rioja. Permite reportar errores, solicitar asistencia técnica y hacer un seguimiento del estado de tus solicitudes de forma trazable y eficiente.
            </p>

            <div class="about-separator"></div>

            <div class="chatbot-highlight-box">
              <div class="box-header">
                <h4>Asistente Virtual 24/7</h4>
                <div class="mini-bot-icon">
                  <hsi-robot-logo size="32px" [followMouse]="false"></hsi-robot-logo>
                </div>
              </div>
              <p class="box-description">
                El chatbot está disponible las 24 horas para responder preguntas frecuentes, orientarte en el sistema y guiarte en la carga de tickets. Si tu consulta lo requiere, el asistente escalará automáticamente el caso a un agente de soporte.
              </p>

              <ul class="capabilities-list">
                <li>
                  <span class="material-icons check-icon">check</span>
                  <span>Respuestas a preguntas frecuentes</span>
                </li>
                <li>
                  <span class="material-icons check-icon">check</span>
                  <span>Guía de carga de tickets</span>
                </li>
                <li>
                  <span class="material-icons check-icon">check</span>
                  <span>Escalamiento a agente humano</span>
                </li>
                <li>
                  <span class="material-icons check-icon">check</span>
                  <span>Disponible sin necesidad de login</span>
                </li>
              </ul>
            </div>
          </div>

          <div class="about-modal-actions">
            <button class="accept-btn" (click)="closeAboutModal()">Comenzar</button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    .home-layout {
      display: flex;
      height: 100vh;
      width: 100%;
      overflow: hidden;
    }

    .sidebar {
      width: 64px;
      height: 100vh;
      box-sizing: border-box;
      background-color: #333143;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: space-between;
      padding: 20px 0;
      flex-shrink: 0;
      z-index: 10;
    }

    .sidebar-top {
      margin-top: 8px;
    }

    .user-avatar-circle {
      width: 40px;
      height: 40px;
      border-radius: 50%;
      background: linear-gradient(135deg, var(--color-accent-teal) 0%, #4a9ebe 100%);
      color: white;
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: var(--font-heading);
      font-weight: 700;
      font-size: 14px;
      letter-spacing: 0.5px;
      flex-shrink: 0;
      position: relative;
      cursor: pointer;
      box-shadow: 0 2px 8px rgba(119, 194, 216, 0.35);
      transition: box-shadow 0.2s ease, transform 0.2s ease;
    }

    .user-avatar-circle:hover {
      box-shadow: 0 4px 14px rgba(119, 194, 216, 0.5);
      transform: scale(1.05);
    }

    .user-avatar-circle::after {
      content: attr(data-tooltip);
      position: absolute;
      left: calc(100% + 12px);
      top: 50%;
      background-color: #1e1d2e;
      color: white;
      padding: 6px 12px;
      border-radius: 8px;
      font-family: var(--font-body);
      font-size: 12px;
      font-weight: 500;
      white-space: nowrap;
      pointer-events: none;
      opacity: 0;
      transition: opacity 0.2s ease, transform 0.2s ease;
      transform: translateY(-50%) translateX(-4px);
      box-shadow: 0 4px 12px rgba(0,0,0,0.2);
      border: 1px solid rgba(255,255,255,0.08);
      z-index: 100;
    }

    .user-avatar-circle:hover::after {
      opacity: 1;
      transform: translateY(-50%) translateX(0);
    }

    .sidebar-middle {
      display: flex;
      flex-direction: column;
      gap: 16px;
      align-items: center;
    }

    .sidebar-bottom {
      display: flex;
      flex-direction: column;
      gap: 12px;
      align-items: center;
    }

    .sidebar-item {
      width: 44px;
      height: 44px;
      border-radius: var(--radius-input);
      display: flex;
      align-items: center;
      justify-content: center;
      position: relative;
      cursor: pointer;
      color: var(--color-text-muted);
      transition: all 0.2s ease;
    }

    .sidebar-item:hover:not(.inactive):not(.active) {
      color: white;
      background-color: rgba(255,255,255,0.08);
    }

    .sidebar-item.owner-shortcut {
      color: #FFB547;
      background-color: rgba(255, 181, 71, 0.12);
    }

    .sidebar-item.owner-shortcut:hover {
      background-color: rgba(255, 181, 71, 0.22);
      color: #FFD180;
    }

    .sidebar-item .material-icons {
      font-size: 24px;
    }

    .sidebar-item.active {
      color: var(--color-accent-mint);
    }

    .sidebar-item.active:hover {
      background-color: rgba(119, 194, 216, 0.15);
    }

    .sidebar-item.inactive {
      color: var(--color-text-muted);
      cursor: not-allowed;
      opacity: 0.6;
    }

    .sidebar-item.email-btn {
      color: #fbbf24;
    }

    .sidebar-item.email-btn.email-verified {
      color: #4ade80;
    }

    .sidebar-item.email-btn:hover {
      background-color: rgba(255, 255, 255, 0.08);
      color: #fde68a;
    }

    .sidebar-item.email-btn.email-verified:hover {
      color: #86efac;
    }

    .notification-badge {
      position: absolute;
      top: -4px;
      right: -4px;
      background-color: var(--bot-yellow);
      color: var(--color-text-primary);
      font-family: var(--font-heading);
      font-size: 10px;
      font-weight: 700;
      min-width: 16px;
      height: 16px;
      border-radius: 8px;
      display: flex;
      align-items: center;
      justify-content: center;
      border: 1.5px solid #333143;
      padding: 0 4px;
    }

    .profile-btn {
      color: var(--color-text-muted);
    }

    .profile-btn:hover {
      color: white;
      background-color: rgba(255,255,255,0.08);
    }

    .main-content {
      flex: 1;
      background-color: var(--color-bg-secondary);
      display: flex;
      flex-direction: column;
      overflow-y: auto;
    }

    .main-content.full-bleed {
      overflow: hidden;
    }

    .top-spacer {
      height: 24px;
      flex-shrink: 0;
    }

    .content-area {
      flex: 1;
      padding: 0 24px 24px 24px;
      display: flex;
    }

    .content-area.full-bleed {
      padding: 0;
      min-height: 0;
      height: 100%;
    }

    .content-card {
      width: 100%;
      background-color: var(--color-bg-primary);
      border-radius: 16px;
      box-shadow: var(--shadow-card);
      border: 1px solid var(--color-border);
      overflow: hidden;
      min-height: 520px;
    }

    .content-card.full-bleed {
      border-radius: 0;
      border: none;
      box-shadow: none;
      min-height: 0;
      height: 100%;
      display: flex;
      flex-direction: column;
    }

    .logout-overlay {
      position: fixed;
      top: 0;
      left: 0;
      width: 100vw;
      height: 100vh;
      background-color: rgba(51, 49, 67, 0.4);
      backdrop-filter: blur(4px);
      z-index: 1000;
      display: flex;
      align-items: center;
      justify-content: center;
      animation: modalFadeIn 0.2s ease-out;
    }

    @keyframes modalFadeIn {
      from { opacity: 0; }
      to { opacity: 1; }
    }

    .logout-dialog {
      background-color: var(--color-bg-primary);
      padding: 32px;
      border-radius: 16px;
      width: 400px;
      max-width: 90%;
      text-align: center;
      box-shadow: var(--shadow-bot-chat);
      border: 1px solid var(--color-border);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 16px;
      animation: modalScaleIn 0.3s cubic-bezier(0.16, 1, 0.3, 1);
    }

    @keyframes modalScaleIn {
      from {
        opacity: 0;
        transform: scale(0.92) translateY(12px);
      }
      to {
        opacity: 1;
        transform: scale(1) translateY(0);
      }
    }

    .logout-icon {
      font-size: 48px;
      color: var(--bot-orange);
      background-color: rgba(243, 153, 64, 0.1);
      padding: 12px;
      border-radius: 50%;
    }

    .logout-dialog h4 {
      margin: 0;
      font-size: 20px;
      font-family: var(--font-heading);
      color: var(--color-text-primary);
      font-weight: 600;
    }

    .logout-text {
      margin: 0;
      font-size: 14px;
      line-height: 1.6;
      color: var(--color-text-muted);
      font-family: var(--font-body);
    }

    .logout-actions {
      display: flex;
      gap: 12px;
      width: 100%;
      margin-top: 8px;
      justify-content: center;
    }

    .logout-actions button {
      flex: 1;
      padding: 12px 24px;
      border-radius: 24px;
      border: none;
      font-weight: 600;
      cursor: pointer;
      font-family: var(--font-heading);
      font-size: 14px;
      transition: all 0.2s ease;
    }

    .logout-actions .cancel-btn {
      background-color: var(--color-bg-secondary);
      border: 1px solid var(--color-border);
      color: var(--color-text-primary);
    }

    .logout-actions .cancel-btn:hover {
      background-color: var(--color-border);
      border-color: #d1e2e6;
    }

    .logout-actions .accept-btn {
      background-color: var(--bot-orange);
      color: white;
      box-shadow: 0 4px 12px rgba(243, 153, 64, 0.3);
    }

    .logout-actions .accept-btn:hover {
      background-color: #e28e3b;
      box-shadow: 0 6px 16px rgba(243, 153, 64, 0.4);
      transform: translateY(-1px);
    }

    .logout-actions .accept-btn:active {
      transform: translateY(0);
    }

    .about-modal-overlay {
      position: fixed;
      top: 0;
      left: 0;
      width: 100vw;
      height: 100vh;
      background-color: rgba(51, 49, 67, 0.45);
      backdrop-filter: blur(6px);
      z-index: 2000;
      display: flex;
      align-items: center;
      justify-content: center;
      animation: modalFadeIn 0.25s ease-out;
    }

    .about-modal-dialog {
      background-color: var(--color-bg-primary);
      padding: 36px;
      border-radius: 20px;
      width: 550px;
      max-width: 90%;
      box-shadow: 0 20px 40px rgba(0, 0, 0, 0.15);
      border: 1px solid var(--color-border);
      display: flex;
      flex-direction: column;
      gap: 20px;
      animation: modalScaleIn 0.35s cubic-bezier(0.16, 1, 0.3, 1);
    }

    .about-modal-header {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .info-logo-icon {
      font-size: 32px;
      color: var(--color-accent-teal);
    }

    .about-modal-header h3 {
      margin: 0;
      font-size: 22px;
      font-family: var(--font-heading);
      color: var(--color-text-primary);
      font-weight: 700;
    }

    .about-modal-body {
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    .about-modal-body .intro-text {
      margin: 0;
      font-family: var(--font-body);
      font-size: 14.5px;
      line-height: 1.6;
      color: var(--color-text-primary);
    }

    .about-separator {
      height: 1px;
      background-color: var(--color-border);
      margin: 8px 0;
    }

    .about-modal-body .chatbot-highlight-box {
      background-color: var(--color-bg-secondary);
      border-radius: 12px;
      padding: 20px;
      border-left: 4px solid var(--bot-blue);
      position: relative;
    }

    .about-modal-body .box-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 8px;
    }

    .about-modal-body .box-header h4 {
      margin: 0;
      font-family: var(--font-heading);
      font-size: 15px;
      font-weight: 600;
      color: var(--color-text-primary);
    }

    .about-modal-body .mini-bot-icon {
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .about-modal-body .box-description {
      margin: 0 0 14px 0;
      font-family: var(--font-body);
      font-size: 13px;
      line-height: 1.5;
      color: var(--color-text-muted);
    }

    .about-modal-body .capabilities-list {
      list-style: none;
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      padding: 0;
      margin: 0;
    }

    .about-modal-body .capabilities-list li {
      display: flex;
      align-items: center;
      gap: 6px;
      font-family: var(--font-body);
      font-size: 12.5px;
      color: var(--color-text-primary);
    }

    .about-modal-body .check-icon {
      color: var(--color-accent-teal);
      font-size: 16px;
      font-weight: bold;
    }

    .about-modal-actions {
      display: flex;
      justify-content: flex-end;
      margin-top: 8px;
    }

    .about-modal-actions .accept-btn {
      padding: 12px 32px;
      border-radius: 24px;
      border: none;
      font-weight: 600;
      cursor: pointer;
      font-family: var(--font-heading);
      font-size: 14.5px;
      background-color: var(--color-accent-teal);
      color: white;
      box-shadow: 0 4px 12px rgba(119, 194, 216, 0.3);
      transition: all 0.2s ease;
    }

    .about-modal-actions .accept-btn:hover {
      background-color: var(--color-accent-teal-hover);
      box-shadow: 0 6px 16px rgba(119, 194, 216, 0.4);
      transform: translateY(-1px);
    }

    .about-modal-actions .accept-btn:active {
      transform: translateY(0);
    }
  `]
})
export class HomeComponent {
  private readonly authService = inject(AuthService);
  private readonly ticketService = inject(TicketService);
  private readonly presenceService = inject(PresenceService);
  private readonly destroyRef = inject(DestroyRef);
  public readonly router = inject(Router);

  currentUserRole = computed(() => (this.authService.currentUser()?.role || '').toLowerCase());
  isUserRole = computed(() => this.currentUserRole() === 'user');
  isOwnerRole = computed(() => this.currentUserRole() === 'owner');
  hasTickets = computed(() => this.ticketService.hasTickets());
  activeCount = computed(() => this.ticketService.activeCount());

  currentUserInitials = computed(() => {
    const user = this.authService.currentUser();
    if (!user) return '?';
    const firstName = user.firstName || '';
    const lastName = user.lastName || '';
    if (firstName && lastName) {
      return (firstName.charAt(0) + lastName.charAt(0)).toUpperCase();
    }
    const name = firstName || user.username || '';
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
    }
    return name.substring(0, 2).toUpperCase() || '?';
  });

  currentUserDisplayName = computed(() => {
    const user = this.authService.currentUser();
    if (!user) return '';
    if (user.fullName) return user.fullName;
    if (user.firstName && user.lastName) return `${user.firstName} ${user.lastName}`;
    return user.firstName || user.username || 'Usuario';
  });

  userEmail = computed(() => this.authService.currentUser()?.email || '');
  hasVerifiedEmail = computed(
    () => !!this.authService.currentUser()?.emailVerified && !!this.userEmail()
  );
  emailButtonTooltip = computed(() =>
    this.hasVerifiedEmail()
      ? `Correo verificado: ${this.userEmail()} (clic para cambiar)`
      : 'Agregar correo para notificaciones'
  );

  showLogoutConfirm = signal(false);
  showAboutModal = signal(false);
  showEmailModal = signal(false);
  emailModalMode = signal<EmailModalMode>('onboarding');

  private initializedUserId: string | null = null;

  constructor() {
    effect(() => {
      const user = this.authService.currentUser();
      if (!user) {
        this.initializedUserId = null;
        return;
      }

      if (this.initializedUserId === user.id) {
        return;
      }
      this.initializedUserId = user.id;

      this.presenceService.start();
      this.ticketService.loadTicketsForUser(user.username);
      this.checkAgentRedirect();

      if (user.shouldPromptEmail) {
        this.emailModalMode.set('onboarding');
        this.showEmailModal.set(true);
        return;
      }

      if (user.shouldPromptEmail === undefined) {
        this.authService
          .refreshEmailStatus()
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe({
            next: res => {
              if (res.data?.should_prompt_email) {
                this.emailModalMode.set('onboarding');
                this.showEmailModal.set(true);
              } else {
                this.maybeShowAboutModal(user);
              }
            },
            error: () => this.maybeShowAboutModal(user)
          });
        return;
      }

      this.maybeShowAboutModal(user);
      this.authService
        .refreshEmailStatus()
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({ error: () => {} });
    });

    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed()
      )
      .subscribe(() => this.checkAgentRedirect());
  }

  checkAgentRedirect(): void {
    const role = this.currentUserRole();
    if (role === 'agent' || role === 'owner' || role === 'admin') {
      const basePath = this.router.url.split('?')[0];
      if (basePath === '/home' || basePath === '/home/' || basePath === '/home/about') {
        this.router.navigate(['/home/tickets']);
      }
    }
  }

  onOwnerPanelClick(): void {
    this.router.navigate(['/owner/dashboard']);
  }

  onHistoryIconClick(): void {
    if (!this.isUserRole() || this.hasTickets()) {
      this.router.navigate(['/home/tickets'], { queryParams: { view: 'list' } });
    }
  }

  onCreateTicketClick(): void {
    this.router.navigate(['/home/tickets'], { queryParams: { view: 'create' } });
  }

  onArchivedTicketsClick(): void {
    this.router.navigate(['/home/tickets'], { queryParams: { view: 'archived' } });
  }

  onTrainingClick(): void {
    this.router.navigate(['/home/training']);
  }

  isTrainingActive(): boolean {
    return this.router.url.includes('/home/training');
  }

  onKnowledgeBaseClick(): void {
    this.router.navigate(['/home/knowledge-base']);
  }

  isKnowledgeBaseActive(): boolean {
    return this.router.url.includes('/home/knowledge-base');
  }

  onShiftsClick(): void {
    this.router.navigate(['/home/shifts']);
  }

  isShiftsActive(): boolean {
    return this.router.url.includes('/home/shifts');
  }

  isRouteActive(viewParam: 'list' | 'create' | 'archived'): boolean {
    if (!this.router.url.includes('/home/tickets')) return false;

    const urlTree = this.router.parseUrl(this.router.url);
    const view = urlTree.queryParams['view'];

    if (viewParam === 'list') {
      return !view || view === 'list';
    }
    return view === viewParam;
  }

  openManageEmailModal(): void {
    this.emailModalMode.set('manage');
    this.showEmailModal.set(true);
  }

  onEmailModalClosed(): void {
    const wasOnboarding = this.emailModalMode() === 'onboarding';
    this.showEmailModal.set(false);
    if (wasOnboarding) {
      const user = this.authService.currentUser();
      if (user) {
        this.maybeShowAboutModal(user);
      }
    }
  }

  private maybeShowAboutModal(user: UserProfile): void {
    if (typeof localStorage !== 'undefined' && user.role?.toLowerCase() === 'user') {
      const aboutShownKey = `hsi_about_shown_${user.id}`;
      if (!localStorage.getItem(aboutShownKey)) {
        this.showAboutModal.set(true);
      }
    }
  }

  closeAboutModal(): void {
    const user = this.authService.currentUser();
    if (user && typeof localStorage !== 'undefined') {
      localStorage.setItem(`hsi_about_shown_${user.id}`, 'true');
    }
    this.showAboutModal.set(false);
  }

  onLogout(): void {
    this.showLogoutConfirm.set(true);
  }

  cancelLogout(): void {
    this.showLogoutConfirm.set(false);
  }

  confirmLogout(): void {
    this.showLogoutConfirm.set(false);
    this.presenceService.stop(true);
    this.ticketService.clearTickets();
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem('hsi_chat_messages');
      sessionStorage.removeItem('hsi_chat_open');
    }
    this.authService.logout().subscribe({ error: () => {} });
  }

  hasActiveChat(): boolean {
    if (typeof sessionStorage === 'undefined') return false;
    const saved = sessionStorage.getItem('hsi_chat_messages');
    if (!saved) return false;
    try {
      const parsed = JSON.parse(saved);
      return Array.isArray(parsed) && parsed.length > 1;
    } catch {
      return false;
    }
  }
}