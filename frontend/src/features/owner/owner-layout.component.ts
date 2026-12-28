import { Component, DestroyRef, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import { PresenceService } from '../../core/services/presence.service';
import { TicketService } from '../../core/services/ticket.service';
import {
  EmailModalMode,
  EmailVerificationModalComponent
} from '../../shared/components/email-verification-modal/email-verification-modal.component';

interface OwnerNavItem {
  label: string;
  route: string;
  icon: string;
}

@Component({
  selector: 'app-owner-layout',
  standalone: true,
  imports: [
    CommonModule,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    EmailVerificationModalComponent
  ],
  template: `
    <div class="owner-shell">
      <!-- Overlay móvil -->
      @if (mobileMenuOpen()) {
        <div class="mobile-backdrop" (click)="mobileMenuOpen.set(false)"></div>
      }

      <aside class="owner-sidebar" [class.open]="mobileMenuOpen()" [class.collapsed]="isCompactLayout()">
        <div class="brand-header">
          <div class="brand-badge" title="HSI Soporte · Panel Propietario">
            <span class="material-icons">admin_panel_settings</span>
          </div>
          @if (!isCompactLayout()) {
            <div class="brand-text">
              <span class="brand-title">HSI Soporte</span>
              <span class="brand-sub">Panel Propietario</span>
            </div>
          }
          <button
            type="button"
            class="collapse-toggle-btn"
            [title]="isCompactLayout() ? 'Expandir barra lateral' : 'Colapsar barra lateral'"
            (click)="toggleSidebarCollapse()"
          >
            <span class="material-icons">{{ isCompactLayout() ? 'chevron_right' : 'chevron_left' }}</span>
          </button>
          <button type="button" class="mobile-close-btn" (click)="mobileMenuOpen.set(false)">
            <span class="material-icons">close</span>
          </button>
        </div>

        <nav class="owner-nav">
          @for (item of navItems; track item.route) {
            <a
              class="nav-link"
              [routerLink]="item.route"
              routerLinkActive="active"
              [title]="item.label"
              (click)="mobileMenuOpen.set(false)"
            >
              <span class="material-icons">{{ item.icon }}</span>
              @if (!isCompactLayout()) {
                <span>{{ item.label }}</span>
              }
            </a>
          }
        </nav>

        <div class="sidebar-footer">
          <a class="nav-link secondary-link" routerLink="/home/tickets" title="Ir a Panel Agente" (click)="mobileMenuOpen.set(false)">
            <span class="material-icons">support_agent</span>
            @if (!isCompactLayout()) {
              <span>Ir a Panel Agente</span>
            }
          </a>

          <div class="owner-profile-card" [title]="userDisplayName() + ' (OWNER · En línea)'">
            <div class="profile-avatar">{{ userInitials() }}</div>
            @if (!isCompactLayout()) {
              <div class="profile-meta">
                <span class="profile-name">{{ userDisplayName() }}</span>
                <span class="profile-role">OWNER · En línea</span>
              </div>
              <button
                type="button"
                class="email-icon-btn"
                [class.email-verified]="hasVerifiedEmail()"
                [title]="emailButtonTooltip()"
                (click)="openManageEmailModal()"
              >
                <span class="material-icons">{{ hasVerifiedEmail() ? 'mark_email_read' : 'mail_outline' }}</span>
              </button>
              <button
                type="button"
                class="logout-icon-btn"
                title="Cerrar sesión"
                (click)="showLogoutConfirm.set(true)"
              >
                <span class="material-icons">logout</span>
              </button>
            }
          </div>
          @if (isCompactLayout()) {
            <button
              type="button"
              class="nav-link secondary-link compact-email-btn"
              [class.email-verified]="hasVerifiedEmail()"
              [title]="emailButtonTooltip()"
              (click)="openManageEmailModal()"
            >
              <span class="material-icons">{{ hasVerifiedEmail() ? 'mark_email_read' : 'mail_outline' }}</span>
            </button>
            <button
              type="button"
              class="nav-link secondary-link compact-logout-btn"
              title="Cerrar sesión"
              (click)="showLogoutConfirm.set(true)"
            >
              <span class="material-icons">logout</span>
            </button>
          }
        </div>
      </aside>

      <div class="owner-main">
        <header class="mobile-topbar">
          <button type="button" class="menu-toggle-btn" (click)="mobileMenuOpen.set(true)">
            <span class="material-icons">menu</span>
          </button>
          <span class="topbar-title">Panel de Administración · /owner</span>
        </header>

        <main class="owner-content" [class.full-bleed]="isShiftsRoute()">
          <router-outlet></router-outlet>
        </main>
      </div>
    </div>

    @if (showEmailModal()) {
      <app-email-verification-modal
        [mode]="emailModalMode()"
        (closed)="showEmailModal.set(false)"
      ></app-email-verification-modal>
    }

    @if (showLogoutConfirm()) {
      <div class="confirm-overlay" (click)="showLogoutConfirm.set(false)">
        <div class="confirm-card" (click)="$event.stopPropagation()">
          <span class="material-icons confirm-icon">logout</span>
          <h3>Cerrar sesión</h3>
          <p>¿Confirmás que deseas salir del panel de propietario?</p>
          <div class="confirm-actions">
            <button type="button" class="btn-secondary" (click)="showLogoutConfirm.set(false)">
              Cancelar
            </button>
            <button type="button" class="btn-danger" (click)="confirmLogout()">
              Cerrar sesión
            </button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    .owner-shell {
      display: flex;
      min-height: 100vh;
      width: 100%;
      background-color: #f4f7f9;
      color: var(--color-text-primary, #26374e);
      font-family: var(--font-body, sans-serif);
    }

    .owner-sidebar {
      width: 260px;
      background-color: #262535;
      color: #e2e8f0;
      display: flex;
      flex-direction: column;
      flex-shrink: 0;
      position: sticky;
      top: 0;
      height: 100vh;
      z-index: 40;
      box-shadow: 4px 0 18px rgba(15, 23, 42, 0.12);
      transition: width 0.2s ease;
    }

    .owner-sidebar.collapsed {
      width: 68px;
    }

    .owner-sidebar.collapsed .brand-header {
      padding: 16px 10px;
      flex-direction: column;
      gap: 8px;
      justify-content: center;
    }

    .owner-sidebar.collapsed .owner-nav {
      padding: 14px 10px;
      align-items: center;
    }

    .owner-sidebar.collapsed .nav-link {
      width: 44px;
      height: 44px;
      padding: 0;
      justify-content: center;
      border-left: none;
    }

    .owner-sidebar.collapsed .nav-link.active {
      background: rgba(56, 189, 248, 0.16);
      border-left: none;
    }

    .owner-sidebar.collapsed .sidebar-footer {
      padding: 10px;
      align-items: center;
    }

    .owner-sidebar.collapsed .owner-profile-card {
      padding: 4px;
      justify-content: center;
      background: transparent;
    }

    .collapse-toggle-btn {
      margin-left: auto;
      background: rgba(255, 255, 255, 0.06);
      border: none;
      color: #94a3b8;
      width: 26px;
      height: 26px;
      border-radius: 7px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      flex-shrink: 0;
    }

    .owner-sidebar.collapsed .collapse-toggle-btn {
      margin-left: 0;
    }

    .collapse-toggle-btn:hover {
      background: rgba(255, 255, 255, 0.14);
      color: #ffffff;
    }

    .collapse-toggle-btn .material-icons {
      font-size: 18px;
    }

    .compact-email-btn,
    .compact-logout-btn {
      border: none;
      cursor: pointer;
    }

    .compact-email-btn {
      color: #fbbf24;
    }

    .compact-email-btn.email-verified {
      color: #4ade80;
    }

    .brand-header {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 20px 18px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }

    .brand-badge {
      width: 40px;
      height: 40px;
      border-radius: 12px;
      background: linear-gradient(135deg, #2e9e7a 0%, #3b82f6 100%);
      display: flex;
      align-items: center;
      justify-content: center;
      color: #ffffff;
      flex-shrink: 0;
    }

    .brand-text {
      display: flex;
      flex-direction: column;
      line-height: 1.2;
    }

    .brand-title {
      font-family: var(--font-heading, sans-serif);
      font-weight: 700;
      font-size: 16px;
      color: #ffffff;
    }

    .brand-sub {
      font-size: 11px;
      color: #94a3b8;
      text-transform: uppercase;
      letter-spacing: 0.6px;
    }

    .mobile-close-btn {
      display: none;
      margin-left: auto;
      background: transparent;
      border: none;
      color: #cbd5e1;
      cursor: pointer;
    }

    .owner-nav {
      flex: 1;
      padding: 16px 12px;
      display: flex;
      flex-direction: column;
      gap: 4px;
      overflow-y: auto;
    }

    .nav-link {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 11px 14px;
      border-radius: 10px;
      color: #cbd5e1;
      text-decoration: none;
      font-size: 14px;
      font-weight: 500;
      transition: background-color 0.18s ease, color 0.18s ease;
    }

    .nav-link .material-icons {
      font-size: 20px;
      opacity: 0.85;
    }

    .nav-link:hover {
      background-color: rgba(255, 255, 255, 0.07);
      color: #ffffff;
    }

    .nav-link.active {
      background: linear-gradient(90deg, rgba(46, 158, 122, 0.22), rgba(59, 130, 246, 0.18));
      color: #ffffff;
      font-weight: 600;
      border-left: 3px solid #38bdf8;
    }

    .nav-link.active .material-icons {
      color: #38bdf8;
      opacity: 1;
    }

    .sidebar-footer {
      padding: 12px;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .secondary-link {
      font-size: 13px;
      color: #94a3b8;
      background-color: rgba(255, 255, 255, 0.04);
    }

    .owner-profile-card {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 10px;
      border-radius: 10px;
      background-color: rgba(255, 255, 255, 0.05);
    }

    .profile-avatar {
      width: 34px;
      height: 34px;
      border-radius: 50%;
      background: linear-gradient(135deg, #f59e0b 0%, #ef4444 100%);
      color: #ffffff;
      font-weight: 700;
      font-size: 13px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .profile-meta {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
    }

    .profile-name {
      font-size: 13px;
      font-weight: 600;
      color: #ffffff;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .profile-role {
      font-size: 11px;
      color: #4ade80;
    }

    .email-icon-btn,
    .logout-icon-btn {
      background: transparent;
      border: none;
      color: #94a3b8;
      cursor: pointer;
      padding: 4px;
      border-radius: 8px;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .email-icon-btn {
      color: #fbbf24;
    }

    .email-icon-btn.email-verified {
      color: #4ade80;
    }

    .email-icon-btn:hover {
      background-color: rgba(255, 255, 255, 0.1);
    }

    .logout-icon-btn:hover {
      background-color: rgba(239, 68, 68, 0.16);
      color: #fca5a5;
    }

    .owner-main {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
    }

    .mobile-topbar {
      display: none;
      align-items: center;
      gap: 12px;
      padding: 12px 16px;
      background-color: #262535;
      color: #ffffff;
      position: sticky;
      top: 0;
      z-index: 30;
    }

    .menu-toggle-btn {
      background: transparent;
      border: none;
      color: #ffffff;
      cursor: pointer;
      display: flex;
      align-items: center;
    }

    .topbar-title {
      font-family: var(--font-heading, sans-serif);
      font-weight: 600;
      font-size: 15px;
    }

    .owner-content {
      flex: 1;
      padding: 24px 28px;
      max-width: 1520px;
      width: 100%;
      margin: 0 auto;
      box-sizing: border-box;
    }

    .owner-content.full-bleed {
      padding: 0;
      max-width: none;
      margin: 0;
      height: 100vh;
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }

    .mobile-backdrop {
      display: none;
    }

    .confirm-overlay {
      position: fixed;
      inset: 0;
      background-color: rgba(15, 23, 42, 0.55);
      backdrop-filter: blur(4px);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 2000;
    }

    .confirm-card {
      background: #ffffff;
      border-radius: 16px;
      padding: 28px;
      width: 380px;
      max-width: 92vw;
      text-align: center;
      box-shadow: 0 18px 40px rgba(15, 23, 42, 0.22);
    }

    .confirm-icon {
      font-size: 42px;
      color: #ea580c;
      background: #fff7ed;
      padding: 10px;
      border-radius: 50%;
    }

    .confirm-card h3 {
      margin: 12px 0 6px;
      font-size: 19px;
      font-family: var(--font-heading, sans-serif);
    }

    .confirm-card p {
      margin: 0 0 20px;
      font-size: 14px;
      color: #64748b;
    }

    .confirm-actions {
      display: flex;
      gap: 10px;
    }

    .confirm-actions button {
      flex: 1;
      padding: 10px 16px;
      border-radius: 10px;
      font-weight: 600;
      font-size: 14px;
      cursor: pointer;
      border: none;
    }

    .btn-secondary {
      background: #f1f5f9;
      color: #334155;
    }

    .btn-danger {
      background: #dc2626;
      color: #ffffff;
    }

    @media (max-width: 960px) {
      .owner-sidebar {
        position: fixed;
        left: 0;
        top: 0;
        bottom: 0;
        transform: translateX(-100%);
        transition: transform 0.22s ease;
      }

      .owner-sidebar.open {
        transform: translateX(0);
      }

      .mobile-close-btn {
        display: inline-flex;
      }

      .mobile-topbar {
        display: flex;
      }

      .mobile-backdrop {
        display: block;
        position: fixed;
        inset: 0;
        background: rgba(15, 23, 42, 0.5);
        z-index: 35;
      }

      .owner-content {
        padding: 16px;
      }

      .owner-content.full-bleed {
        padding: 0;
        height: calc(100vh - 48px);
      }

      .collapse-toggle-btn {
        display: none;
      }

      .owner-sidebar.collapsed {
        width: 260px;
      }
    }
  `]
})
export class OwnerLayoutComponent implements OnInit, OnDestroy {
  private readonly authService = inject(AuthService);
  private readonly presenceService = inject(PresenceService);
  private readonly ticketService = inject(TicketService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  mobileMenuOpen = signal(false);
  showLogoutConfirm = signal(false);
  showEmailModal = signal(false);
  emailModalMode = signal<EmailModalMode>('onboarding');
  isShiftsRoute = signal(false);
  manualCollapse = signal<boolean | null>(null);

  isCompactLayout = computed(() => {
    const manual = this.manualCollapse();
    if (manual !== null) return manual;
    return this.isShiftsRoute();
  });

  readonly navItems: OwnerNavItem[] = [
    { label: 'Dashboard', route: '/owner/dashboard', icon: 'dashboard' },
    { label: 'Tickets', route: '/owner/tickets', icon: 'confirmation_number' },
    { label: 'Transferencias', route: '/owner/transfers', icon: 'swap_horiz' },
    { label: 'Agentes', route: '/owner/agents', icon: 'support_agent' },
    { label: 'Agenda de Guardias', route: '/owner/shifts', icon: 'calendar_month' },
    { label: 'Usuarios', route: '/owner/users', icon: 'manage_accounts' },
    { label: 'Estadísticas', route: '/owner/statistics', icon: 'insights' },
    { label: 'Rendimiento de agentes', route: '/owner/performance', icon: 'emoji_events' }
  ];

  userDisplayName = computed(() => {
    const u = this.authService.currentUser();
    if (!u) return 'Propietario';
    return u.fullName || `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.username;
  });

  userInitials = computed(() => {
    const name = this.userDisplayName();
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }
    return name.slice(0, 2).toUpperCase() || 'OW';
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

  ngOnInit(): void {
    this.presenceService.start();
    this.syncRouteState(this.router.url);
    this.router.events
      .pipe(
        filter((e): e is NavigationEnd => e instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(e => this.syncRouteState(e.urlAfterRedirects));

    if (this.authService.currentUser()?.shouldPromptEmail) {
      this.emailModalMode.set('onboarding');
      this.showEmailModal.set(true);
    } else {
      this.authService
        .refreshEmailStatus()
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: res => {
            if (res.data?.should_prompt_email && !this.showEmailModal()) {
              this.emailModalMode.set('onboarding');
              this.showEmailModal.set(true);
            }
          },
          error: () => {
            // Silencioso: no interrumpe la carga del panel
          }
        });
    }
  }

  private syncRouteState(url: string): void {
    const onShifts = url.startsWith('/owner/shifts');
    if (onShifts !== this.isShiftsRoute()) {
      this.manualCollapse.set(null);
    }
    this.isShiftsRoute.set(onShifts);
  }

  toggleSidebarCollapse(): void {
    this.manualCollapse.set(!this.isCompactLayout());
  }

  openManageEmailModal(): void {
    this.emailModalMode.set('manage');
    this.showEmailModal.set(true);
  }

  ngOnDestroy(): void {
  }

  confirmLogout(): void {
    this.showLogoutConfirm.set(false);
    this.presenceService.stop(true);
    this.ticketService.clearTickets();
    this.authService.logout().subscribe({
      next: () => this.router.navigate(['/login/admin']),
      error: () => this.router.navigate(['/login/admin'])
    });
  }
}