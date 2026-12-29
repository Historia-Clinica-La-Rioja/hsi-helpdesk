import {
  Component,
  DestroyRef,
  ElementRef,
  OnDestroy,
  OnInit,
  ViewChild,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Params, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { interval } from 'rxjs';
import { Chart, registerables } from 'chart.js';
import { AuthService } from '../../../../core/services/auth.service';
import { OwnerDashboard, OwnerService, PeriodQuery } from '../../../../core/services/owner.service';
import { getStatusLabel } from '../../owner-format.utils';

Chart.register(...registerables);

type DashboardKpiId =
  | 'total_tickets'
  | 'resolved_tickets'
  | 'pending_reply_tickets'
  | 'in_progress_tickets'
  | 'transferred_tickets'
  | 'global_resolution_rate'
  | 'reopened_tickets'
  | 'online_agents'
  | 'avg_tickets_per_day'
  | 'unassigned_tickets';

interface DashboardKpiCard {
  id: DashboardKpiId;
  label: string;
  icon: string;
  tone: 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'indigo' | 'pink' | 'emerald' | 'purple' | 'orange';
  route: string;
  queryParams?: Params;
  value: string;
  highlightOnline?: boolean;
}

const DEFAULT_KPI_ORDER: DashboardKpiId[] = [
  'total_tickets',
  'resolved_tickets',
  'pending_reply_tickets',
  'in_progress_tickets',
  'transferred_tickets',
  'global_resolution_rate',
  'reopened_tickets',
  'online_agents',
  'avg_tickets_per_day',
  'unassigned_tickets'
];

@Component({
  selector: 'app-owner-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <div class="page-container">
      <div class="page-header">
        <div>
          <h1>Dashboard General</h1>
          <p class="subtitle">Estado integral en tiempo real del sistema de soporte HSI</p>
        </div>

        <div class="period-controls">
          <div class="period-pills">
            <button type="button" [class.active]="period() === 'all'" (click)="selectPeriod('all')">Histórico</button>
            <button type="button" [class.active]="period() === 'day'" (click)="selectPeriod('day')">Hoy</button>
            <button type="button" [class.active]="period() === 'week'" (click)="selectPeriod('week')">7 días</button>
            <button type="button" [class.active]="period() === 'month'" (click)="selectPeriod('month')">30 días</button>
            <button type="button" [class.active]="period() === 'custom'" (click)="selectPeriod('custom')">Personalizado</button>
          </div>

          @if (period() === 'custom') {
            <div class="custom-dates">
              <input type="date" [(ngModel)]="customFrom" />
              <span>a</span>
              <input type="date" [(ngModel)]="customTo" />
              <button type="button" class="apply-btn" (click)="loadDashboard()">Aplicar</button>
            </div>
          }

          <button type="button" class="refresh-btn" (click)="loadDashboard()" [disabled]="loading()" title="Actualizar indicadores">
            <span class="material-icons" [class.spin]="loading()">refresh</span>
          </button>
        </div>
      </div>

      @if (errorMessage()) {
        <div class="error-banner">
          <span class="material-icons">error_outline</span>
          <span>{{ errorMessage() }}</span>
        </div>
      }

      @if (loading() && !dashboard()) {
        <div class="loading-box">
          <span class="material-icons spin">sync</span>
          <p>Cargando métricas reales desde MongoDB...</p>
        </div>
      } @else if (dashboard()) {
        <div class="kpi-grid">
          @for (card of orderedKpiCards(); track card.id) {
            <a
              class="kpi-card"
              [class.highlight-online]="card.highlightOnline"
              [class.dragging]="draggingId() === card.id"
              [class.drag-over]="dragOverId() === card.id && draggingId() !== card.id"
              [routerLink]="card.route"
              [queryParams]="card.queryParams"
              draggable="true"
              (dragstart)="onDragStart($event, card.id)"
              (dragover)="onDragOver($event, card.id)"
              (dragleave)="onDragLeave(card.id)"
              (drop)="onDrop($event, card.id)"
              (dragend)="onDragEnd()"
              (click)="onCardClick($event)"
            >
              <span class="drag-grip" title="Arrastrar para mover">
                <span class="material-icons">drag_indicator</span>
              </span>
              <div class="kpi-icon" [ngClass]="card.tone">
                <span class="material-icons">{{ card.icon }}</span>
              </div>
              <div class="kpi-body">
                <span class="kpi-label">{{ card.label }}</span>
                <span class="kpi-value">
                  @if (card.highlightOnline) {
                    <span class="online-dot"></span>
                  }
                  {{ card.value }}
                </span>
              </div>
            </a>
          }
        </div>

        <div class="charts-grid">
          <div class="chart-card">
            <h3>Distribución de tickets por estado</h3>
            <div class="chart-wrap doughnut-wrap">
              <canvas #statusChart></canvas>
            </div>
          </div>

          <div class="chart-card span-2">
            <h3>Evolución diaria: Tickets creados vs. Transferencias</h3>
            <div class="chart-wrap">
              <canvas #timelineChart></canvas>
            </div>
          </div>

          <div class="chart-card span-2">
            <h3>Top 10 establecimientos por tickets</h3>
            @if (dashboard()!.top_institutions.length === 0) {
              <p class="empty-note">Sin datos de establecimientos para el período seleccionado.</p>
            } @else {
              <div class="chart-wrap bar-wrap">
                <canvas #institutionsChart></canvas>
              </div>
              <div class="type-dot-legend">
                <span><i class="legend-dot caps"></i>CAPS</span>
                <span><i class="legend-dot hospital"></i>Hospital</span>
                <span><i class="legend-dot otro"></i>Otro</span>
              </div>
            }
          </div>

          <div class="chart-card">
            <h3>Tipo de establecimiento</h3>
            @if (!hasInstitutionTypes(dashboard()!)) {
              <p class="empty-note">Sin datos de establecimientos para el período seleccionado.</p>
            } @else {
              <div class="chart-wrap doughnut-wrap">
                <canvas #institutionTypesChart></canvas>
              </div>
              <div class="type-square-legend">
                <span class="caps"><i class="legend-sq caps"></i>CAPS</span>
                <span class="hospital"><i class="legend-sq hospital"></i>Hospital</span>
                <span class="otro"><i class="legend-sq otro"></i>Otro</span>
              </div>
            }
          </div>
        </div>

        <div class="bottom-two-grid">
          <!-- Top 10 usuarios por tickets -->
          <div class="chart-card">
            <div class="card-head-row">
              <h3>Top 10 usuarios por tickets</h3>
              <button
                type="button"
                class="anonymize-btn"
                [class.active]="anonymizeUsers()"
                (click)="anonymizeUsers.set(!anonymizeUsers())"
              >
                <span class="material-icons">{{ anonymizeUsers() ? 'visibility' : 'visibility_off' }}</span>
                <span>{{ anonymizeUsers() ? 'Mostrar' : 'Anonimizar' }}</span>
              </button>
            </div>

            @if (!dashboard()!.top_users || dashboard()!.top_users.length === 0) {
              <p class="empty-note">Sin datos de usuarios para el período seleccionado.</p>
            } @else {
              <div class="table-scroll">
                <table class="top-users-table">
                  <thead>
                    <tr>
                      <th>USUARIO</th>
                      <th>ESTABLECIMIENTO</th>
                      <th>TICKETS</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (u of dashboard()!.top_users; track u.id; let idx = $index) {
                      <tr>
                        <td>
                          @if (anonymizeUsers()) {
                            <span class="user-name-text">Usuario #{{ idx + 1 }}</span>
                          } @else {
                            <a
                              class="user-name-link"
                              [routerLink]="['/owner/tickets']"
                              [queryParams]="{ search: u.username || u.name }"
                              title="Ver tickets de este usuario"
                            >
                              {{ u.name }}
                            </a>
                          }
                        </td>
                        <td class="inst-cell">{{ u.institution || 'Sin establecimiento' }}</td>
                        <td class="count-cell">{{ u.count }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          </div>

          <!-- Resolución desde la perspectiva del usuario -->
          <div class="chart-card">
            <h3>Resolución desde la perspectiva del usuario</h3>
            @if (dashboard()!.user_resolution; as ur) {
              <div class="perspective-list">
                <div class="perspective-row">
                  <span class="persp-label">Resueltos en primera respuesta</span>
                  <div class="persp-right">
                    <strong class="persp-num green">{{ ur.first_response_resolved }}</strong>
                    <span class="persp-pill green">{{ ur.first_response_resolved_pct }}%</span>
                  </div>
                </div>

                <div class="perspective-row">
                  <span class="persp-label">Requirieron reapertura</span>
                  <div class="persp-right">
                    <strong class="persp-num orange">{{ ur.required_reopen }}</strong>
                    <span class="persp-pill orange">{{ ur.required_reopen_pct }}%</span>
                  </div>
                </div>

                <div class="perspective-row">
                  <span class="persp-label">Cerrados sin respuesta del usuario</span>
                  <div class="persp-right">
                    <strong class="persp-num muted">{{ ur.closed_without_user_reply }}</strong>
                    <span class="persp-pill muted">{{ ur.closed_without_user_reply_pct }}%</span>
                  </div>
                </div>

                <div class="perspective-row">
                  <span class="persp-label">Prom. mensajes hasta resolución</span>
                  <div class="persp-right">
                    <strong class="persp-num blue">{{ ur.avg_messages_to_resolution.toFixed(1) }}</strong>
                  </div>
                </div>
              </div>
            }
          </div>
        </div>
      }
    </div>
  `,
  styles: [`
    .page-container { display: flex; flex-direction: column; gap: 20px; }

    .page-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      flex-wrap: wrap;
    }

    h1 {
      margin: 0;
      font-family: var(--font-heading, sans-serif);
      font-size: 24px;
      font-weight: 700;
      color: #1e293b;
    }

    .subtitle {
      margin: 4px 0 0;
      font-size: 13.5px;
      color: #64748b;
    }

    .period-controls {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }

    .period-pills {
      display: inline-flex;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 3px;
      gap: 2px;
    }

    .period-pills button {
      border: none;
      background: transparent;
      padding: 6px 12px;
      border-radius: 7px;
      font-size: 12.5px;
      font-weight: 600;
      color: #475569;
      cursor: pointer;
    }

    .period-pills button.active {
      background: #1e293b;
      color: #ffffff;
    }

    .custom-dates {
      display: flex;
      align-items: center;
      gap: 6px;
      background: #ffffff;
      padding: 4px 8px;
      border-radius: 10px;
      border: 1px solid #e2e8f0;
      font-size: 12px;
    }

    .custom-dates input {
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 4px 6px;
      font-size: 12px;
    }

    .apply-btn {
      background: #0f766e;
      color: #ffffff;
      border: none;
      border-radius: 6px;
      padding: 5px 10px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }

    .refresh-btn {
      width: 36px;
      height: 36px;
      border-radius: 10px;
      border: 1px solid #e2e8f0;
      background: #ffffff;
      color: #334155;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .spin { animation: spin 1s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }

    .error-banner {
      display: flex;
      align-items: center;
      gap: 8px;
      background: #fef2f2;
      border: 1px solid #fecaca;
      color: #b91c1c;
      padding: 12px 16px;
      border-radius: 10px;
      font-size: 13.5px;
    }

    .loading-box {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 64px;
      background: #ffffff;
      border-radius: 14px;
      color: #64748b;
      gap: 10px;
    }

    /* Siempre organizado en 5 arriba y 5 abajo en pantallas de escritorio */
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 14px;
    }

    .kpi-card {
      position: relative;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      padding: 15px 14px;
      display: flex;
      align-items: center;
      gap: 12px;
      text-decoration: none;
      color: inherit;
      cursor: grab;
      user-select: none;
      transition: transform 0.16s ease, box-shadow 0.16s ease, border-color 0.16s ease, opacity 0.16s ease;
    }

    .kpi-card:active {
      cursor: grabbing;
    }

    .kpi-card:hover {
      transform: translateY(-2px);
      border-color: #cbd5e1;
      box-shadow: 0 8px 20px rgba(15, 23, 42, 0.06);
    }

    .kpi-card.highlight-online {
      border-color: #a7f3d0;
      background: linear-gradient(135deg, #ffffff 0%, #f0fdf4 100%);
    }

    .kpi-card.dragging {
      opacity: 0.45;
      transform: scale(0.98);
    }

    .kpi-card.drag-over {
      border-color: #0f766e;
      box-shadow: 0 0 0 2px rgba(15, 118, 110, 0.22), 0 8px 20px rgba(15, 23, 42, 0.08);
      transform: translateY(-2px);
    }

    .drag-grip {
      position: absolute;
      top: 7px;
      right: 7px;
      color: #cbd5e1;
      display: inline-flex;
      opacity: 0.55;
      transition: opacity 0.15s ease, color 0.15s ease;
      pointer-events: none;
    }

    .kpi-card:hover .drag-grip {
      opacity: 1;
      color: #64748b;
    }

    .drag-grip .material-icons {
      font-size: 16px;
    }

    .kpi-icon {
      width: 42px;
      height: 42px;
      border-radius: 12px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .kpi-icon.slate { background: #f1f5f9; color: #334155; }
    .kpi-icon.green { background: #dcfce7; color: #15803d; }
    .kpi-icon.red { background: #fee2e2; color: #b91c1c; }
    .kpi-icon.amber { background: #fef3c7; color: #b45309; }
    .kpi-icon.blue { background: #dbeafe; color: #1d4ed8; }
    .kpi-icon.indigo { background: #e0e7ff; color: #4338ca; }
    .kpi-icon.pink { background: #fce7f3; color: #be185d; }
    .kpi-icon.emerald { background: #d1fae5; color: #047857; }
    .kpi-icon.purple { background: #f3e8ff; color: #7e22ce; }
    .kpi-icon.orange { background: #ffedd5; color: #c2410c; }

    .kpi-body { display: flex; flex-direction: column; gap: 3px; min-width: 0; padding-right: 12px; }
    .kpi-label {
      font-size: 11.5px;
      color: #64748b;
      font-weight: 500;
      line-height: 1.25;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .kpi-value {
      font-family: var(--font-heading, sans-serif);
      font-size: 22px;
      font-weight: 700;
      color: #0f172a;
      display: inline-flex;
      align-items: center;
      gap: 7px;
      white-space: nowrap;
    }

    .online-dot {
      width: 9px;
      height: 9px;
      border-radius: 50%;
      background: #16a34a;
      box-shadow: 0 0 0 3px rgba(22, 163, 74, 0.18);
      flex-shrink: 0;
    }

    .charts-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 16px;
    }

    .chart-card {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      padding: 18px 20px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .chart-card h3 {
      margin: 0;
      font-family: var(--font-heading, sans-serif);
      font-size: 15px;
      font-weight: 700;
      color: #1e293b;
    }

    .span-2 { grid-column: span 2; }
    .span-3 { grid-column: span 3; }

    .chart-wrap { position: relative; height: 260px; width: 100%; }
    .doughnut-wrap { height: 240px; }
    .bar-wrap { height: 290px; }
    .empty-note { color: #64748b; font-size: 13px; margin: 12px 0; }

    .type-dot-legend {
      display: flex;
      align-items: center;
      gap: 16px;
      font-size: 12px;
      color: #64748b;
      padding-top: 2px;
    }
    .type-dot-legend span { display: inline-flex; align-items: center; gap: 6px; }
    .legend-dot { width: 9px; height: 9px; border-radius: 50%; display: inline-block; }
    .legend-dot.caps, .legend-sq.caps { background: #129b6f; }
    .legend-dot.hospital, .legend-sq.hospital { background: #1d5fa7; }
    .legend-dot.otro, .legend-sq.otro { background: #8b8b8b; }

    .type-square-legend {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 14px;
      font-size: 12.5px;
      font-weight: 600;
      padding-top: 4px;
    }
    .type-square-legend span { display: inline-flex; align-items: center; gap: 6px; }
    .type-square-legend span.caps { color: #129b6f; }
    .type-square-legend span.hospital { color: #1d5fa7; }
    .type-square-legend span.otro { color: #8b8b8b; }
    .legend-sq { width: 10px; height: 8px; border-radius: 1.5px; display: inline-block; }

    .bottom-two-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 16px;
    }

    .card-head-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .anonymize-btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      border: 1px solid #cbd5e1;
      background: #ffffff;
      color: #64748b;
      border-radius: 8px;
      padding: 5px 10px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .anonymize-btn:hover { border-color: #94a3b8; color: #1e293b; }
    .anonymize-btn.active { border-color: #0f766e; background: #f0fdfa; color: #0f766e; }
    .anonymize-btn .material-icons { font-size: 15px; }

    .table-scroll { overflow-x: auto; }
    .top-users-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }
    .top-users-table th {
      text-align: left;
      padding: 10px 12px;
      background: #f1f5f9;
      color: #64748b;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }
    .top-users-table td {
      padding: 11px 12px;
      border-bottom: 1px solid #f1f5f9;
      vertical-align: middle;
    }
    .top-users-table tbody tr:nth-child(even) {
      background: #f8fafc;
    }
    .user-name-link {
      font-weight: 700;
      color: #1e293b;
      text-decoration: none;
    }
    .user-name-link:hover { color: #0f766e; text-decoration: underline; }
    .user-name-text { font-weight: 700; color: #475569; }
    .inst-cell { color: #64748b; font-size: 12.5px; }
    .count-cell { font-weight: 700; color: #129b6f; font-size: 14px; }

    .perspective-list {
      display: flex;
      flex-direction: column;
      gap: 12px;
      margin-top: 2px;
    }
    .perspective-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      background: #f8fafc;
      border: 1px solid #f1f5f9;
      border-radius: 10px;
      padding: 14px 16px;
    }
    .persp-label {
      font-size: 13.5px;
      color: #334155;
      font-weight: 500;
    }
    .persp-right {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }
    .persp-num {
      font-family: var(--font-heading, sans-serif);
      font-size: 20px;
      font-weight: 700;
      line-height: 1;
    }
    .persp-num.green { color: #129b6f; }
    .persp-num.orange { color: #e07b24; }
    .persp-num.muted { color: #64748b; }
    .persp-num.blue { color: #1d5fa7; }

    .persp-pill {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 38px;
      padding: 3px 8px;
      border-radius: 999px;
      font-size: 11.5px;
      font-weight: 700;
    }
    .persp-pill.green { background: #dcfce7; color: #129b6f; }
    .persp-pill.orange { background: #ffedd5; color: #e07b24; }
    .persp-pill.muted { background: #e2e8f0; color: #64748b; }

    @media (max-width: 1240px) {
      .kpi-grid {
        grid-template-columns: repeat(5, minmax(0, 1fr));
        gap: 10px;
      }
      .kpi-card {
        padding: 12px 10px;
        gap: 10px;
      }
      .kpi-value { font-size: 19px; }
    }

    @media (max-width: 1080px) {
      .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .charts-grid, .bottom-two-grid { grid-template-columns: 1fr; }
      .span-2, .span-3 { grid-column: span 1; }
    }
  `]
})
export class OwnerDashboardComponent implements OnInit, OnDestroy {
  private readonly ownerService = inject(OwnerService);
  private readonly authService = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);

  @ViewChild('statusChart') statusChartRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('timelineChart') timelineChartRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('institutionsChart') institutionsChartRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('institutionTypesChart') institutionTypesChartRef?: ElementRef<HTMLCanvasElement>;

  dashboard = signal<OwnerDashboard | null>(null);
  loading = signal(false);
  errorMessage = signal<string | null>(null);
  period = signal<NonNullable<PeriodQuery['period']>>('all');
  anonymizeUsers = signal(false);
  customFrom = '';
  customTo = '';

  // Orden personalizado de las 10 tarjetas (persistido por usuario)
  kpiOrder = signal<DashboardKpiId[]>([...DEFAULT_KPI_ORDER]);
  draggingId = signal<DashboardKpiId | null>(null);
  dragOverId = signal<DashboardKpiId | null>(null);
  private suppressClickUntil = 0;

  orderedKpiCards = computed<DashboardKpiCard[]>(() => {
    const d = this.dashboard();
    if (!d) return [];

    const cardMap: Record<DashboardKpiId, DashboardKpiCard> = {
      total_tickets: {
        id: 'total_tickets',
        label: 'Total tickets creados',
        icon: 'confirmation_number',
        tone: 'slate',
        route: '/owner/tickets',
        value: String(d.total_tickets)
      },
      resolved_tickets: {
        id: 'resolved_tickets',
        label: 'Tickets resueltos',
        icon: 'task_alt',
        tone: 'green',
        route: '/owner/tickets',
        queryParams: { status: 'resuelto' },
        value: String(d.resolved_tickets)
      },
      pending_reply_tickets: {
        id: 'pending_reply_tickets',
        label: 'Pendientes de respuesta',
        icon: 'mark_email_unread',
        tone: 'red',
        route: '/owner/tickets',
        queryParams: { unanswered: 'true' },
        value: String(d.pending_reply_tickets)
      },
      in_progress_tickets: {
        id: 'in_progress_tickets',
        label: 'En proceso',
        icon: 'pending_actions',
        tone: 'amber',
        route: '/owner/tickets',
        queryParams: { status: 'en_progreso' },
        value: String(d.in_progress_tickets)
      },
      transferred_tickets: {
        id: 'transferred_tickets',
        label: 'Tickets transferidos',
        icon: 'forward_to_inbox',
        tone: 'blue',
        route: '/owner/tickets',
        queryParams: { status: 'transferido' },
        value: String(d.transferred_tickets)
      },
      global_resolution_rate: {
        id: 'global_resolution_rate',
        label: 'Tasa de resolución global',
        icon: 'verified',
        tone: 'indigo',
        route: '/owner/performance',
        value: `${this.formatDecimal(d.global_resolution_rate)}%`
      },
      reopened_tickets: {
        id: 'reopened_tickets',
        label: 'Tickets reabiertos',
        icon: 'replay',
        tone: 'pink',
        route: '/owner/tickets',
        queryParams: { status: 'reabierto' },
        value: String(d.reopened_tickets)
      },
      online_agents: {
        id: 'online_agents',
        label: 'Agentes online',
        icon: 'wifi',
        tone: 'emerald',
        route: '/owner/agents',
        value: `${d.online_agents} / ${d.total_agents}`,
        highlightOnline: true
      },
      avg_tickets_per_day: {
        id: 'avg_tickets_per_day',
        label: 'Promedio tickets / día',
        icon: 'show_chart',
        tone: 'purple',
        route: '/owner/tickets',
        value: this.formatDecimal(d.avg_tickets_per_day)
      },
      unassigned_tickets: {
        id: 'unassigned_tickets',
        label: 'Sin agente asignado',
        icon: 'person_off',
        tone: 'orange',
        route: '/owner/tickets',
        queryParams: { unassigned: 'true' },
        value: String(d.unassigned_tickets)
      }
    };

    return this.kpiOrder().map(id => cardMap[id]);
  });

  private statusChart?: Chart;
  private timelineChart?: Chart;
  private institutionsChart?: Chart;
  private institutionTypesChart?: Chart;

  ngOnInit(): void {
    this.restoreKpiOrder();
    this.loadDashboard();

    // Actualización periódica para mantener online_agents y contadores al día
    interval(30000)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadDashboard(true));
  }

  ngOnDestroy(): void {
    this.destroyCharts();
  }

  selectPeriod(p: NonNullable<PeriodQuery['period']>): void {
    this.period.set(p);
    if (p !== 'custom') {
      this.loadDashboard();
    }
  }

  loadDashboard(silent = false): void {
    if (!silent) {
      this.loading.set(true);
    }
    this.errorMessage.set(null);

    const query: PeriodQuery = { period: this.period() };
    if (this.period() === 'custom') {
      if (this.customFrom) query.from = this.customFrom;
      if (this.customTo) query.to = this.customTo;
    }

    this.ownerService
      .getDashboard(query)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: data => {
          this.dashboard.set(data);
          this.loading.set(false);
          requestAnimationFrame(() => requestAnimationFrame(() => this.renderCharts(data)));
        },
        error: err => {
          this.loading.set(false);
          this.errorMessage.set(err.error?.error || 'No se pudieron cargar los indicadores del dashboard.');
        }
      });
  }

  // --- Drag & drop para reordenar las 10 pastillas (siempre 5 arriba y 5 abajo) ---

  onDragStart(event: DragEvent, id: DashboardKpiId): void {
    this.draggingId.set(id);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', id);
    }
  }

  onDragOver(event: DragEvent, targetId: DashboardKpiId): void {
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
    if (this.draggingId() && this.draggingId() !== targetId) {
      this.dragOverId.set(targetId);
    }
  }

  onDragLeave(targetId: DashboardKpiId): void {
    if (this.dragOverId() === targetId) {
      this.dragOverId.set(null);
    }
  }

  onDrop(event: DragEvent, targetId: DashboardKpiId): void {
    event.preventDefault();
    const sourceId = this.draggingId() || (event.dataTransfer?.getData('text/plain') as DashboardKpiId | null);
    this.dragOverId.set(null);
    this.draggingId.set(null);
    this.suppressClickUntil = Date.now() + 250;

    if (!sourceId || sourceId === targetId) return;

    const current = [...this.kpiOrder()];
    const fromIdx = current.indexOf(sourceId);
    const toIdx = current.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;

    const [moved] = current.splice(fromIdx, 1);
    current.splice(toIdx, 0, moved);
    this.kpiOrder.set(current);
    this.saveKpiOrder(current);
  }

  onDragEnd(): void {
    this.draggingId.set(null);
    this.dragOverId.set(null);
    this.suppressClickUntil = Date.now() + 200;
  }

  onCardClick(event: MouseEvent): void {
    if (Date.now() < this.suppressClickUntil) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  private getStorageKey(): string {
    const u = this.authService.currentUser();
    const userKey = u?.id || u?.username || 'default';
    return `hsi_owner_dashboard_kpi_order_${userKey}`;
  }

  private restoreKpiOrder(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(this.getStorageKey());
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;

      const validSet = new Set<DashboardKpiId>(DEFAULT_KPI_ORDER);
      const cleaned: DashboardKpiId[] = [];
      for (const item of parsed) {
        if (typeof item === 'string' && validSet.has(item as DashboardKpiId) && !cleaned.includes(item as DashboardKpiId)) {
          cleaned.push(item as DashboardKpiId);
        }
      }
      for (const fallbackId of DEFAULT_KPI_ORDER) {
        if (!cleaned.includes(fallbackId)) {
          cleaned.push(fallbackId);
        }
      }
      this.kpiOrder.set(cleaned);
    } catch {
      this.kpiOrder.set([...DEFAULT_KPI_ORDER]);
    }
  }

  private saveKpiOrder(order: DashboardKpiId[]): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(this.getStorageKey(), JSON.stringify(order));
    } catch {
      // Ignorar errores de cuota de almacenamiento
    }
  }

  hasInstitutionTypes(d: OwnerDashboard): boolean {
    return (d.institution_types || []).some(t => t.count > 0);
  }

  private getInstitutionTypeColor(type?: string): string {
    switch (type) {
      case 'CAPS':
        return '#129b6f';
      case 'Hospital':
        return '#1d5fa7';
      default:
        return '#8b8b8b';
    }
  }

  private formatDecimal(value?: number | null): string {
    const n = Number(value || 0);
    return Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ',');
  }

  private renderCharts(data: OwnerDashboard): void {
    this.destroyCharts();

    if (this.statusChartRef?.nativeElement) {
      const labels = data.tickets_by_status.map(s => getStatusLabel(s.name));
      const values = data.tickets_by_status.map(s => s.count);
      this.statusChart = new Chart(this.statusChartRef.nativeElement, {
        type: 'doughnut',
        data: {
          labels,
          datasets: [
            {
              data: values,
              backgroundColor: ['#10b981', '#f59e0b', '#3b82f6', '#ec4899', '#64748b'],
              borderWidth: 2,
              borderColor: '#ffffff'
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { position: 'bottom' }
          }
        }
      });
    }

    if (this.timelineChartRef?.nativeElement) {
      const dateSet = new Set<string>();
      data.tickets_by_day.forEach(x => dateSet.add(x.date));
      data.transfers_by_day.forEach(x => dateSet.add(x.date));
      const sortedDates = Array.from(dateSet).sort();

      const ticketsMap = new Map(data.tickets_by_day.map(x => [x.date, x.count]));
      const transfersMap = new Map(data.transfers_by_day.map(x => [x.date, x.count]));

      this.timelineChart = new Chart(this.timelineChartRef.nativeElement, {
        type: 'line',
        data: {
          labels: sortedDates,
          datasets: [
            {
              label: 'Tickets creados',
              data: sortedDates.map(d => ticketsMap.get(d) || 0),
              borderColor: '#0f766e',
              backgroundColor: 'rgba(15, 118, 110, 0.14)',
              fill: true,
              tension: 0.3
            },
            {
              label: 'Transferencias',
              data: sortedDates.map(d => transfersMap.get(d) || 0),
              borderColor: '#3b82f6',
              backgroundColor: 'rgba(59, 130, 246, 0.12)',
              fill: true,
              tension: 0.3
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            y: { beginAtZero: true, ticks: { precision: 0 } }
          }
        }
      });
    }

    if (this.institutionsChartRef?.nativeElement && data.top_institutions.length > 0) {
      this.institutionsChart = new Chart(this.institutionsChartRef.nativeElement, {
        type: 'bar',
        data: {
          labels: data.top_institutions.map(i => i.name),
          datasets: [
            {
              label: 'Tickets',
              data: data.top_institutions.map(i => i.count),
              backgroundColor: data.top_institutions.map(i => this.getInstitutionTypeColor(i.type)),
              borderRadius: 4,
              maxBarThickness: 18
            }
          ]
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            x: {
              beginAtZero: true,
              grid: { color: '#e2e8f0' },
              border: { display: false },
              ticks: { precision: 0, color: '#64748b' }
            },
            y: {
              grid: { display: false },
              border: { color: '#e2e8f0' },
              ticks: { color: '#475569', font: { size: 12 } }
            }
          }
        }
      });
    }

    if (this.institutionTypesChartRef?.nativeElement && this.hasInstitutionTypes(data)) {
      const types = data.institution_types || [];
      this.institutionTypesChart = new Chart(this.institutionTypesChartRef.nativeElement, {
        type: 'doughnut',
        data: {
          labels: types.map(t => t.name),
          datasets: [
            {
              data: types.map(t => t.count),
              backgroundColor: types.map(t => this.getInstitutionTypeColor(t.type || t.name)),
              borderWidth: 3,
              borderColor: '#ffffff'
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '58%',
          plugins: {
            legend: { display: false }
          }
        }
      });
    }
  }

  private destroyCharts(): void {
    this.statusChart?.destroy();
    this.timelineChart?.destroy();
    this.institutionsChart?.destroy();
    this.institutionTypesChart?.destroy();
    this.statusChart = undefined;
    this.timelineChart = undefined;
    this.institutionsChart = undefined;
    this.institutionTypesChart = undefined;
  }
}
