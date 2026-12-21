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

          <div class="chart-card span-3">
            <h3>Instituciones / CAPS con mayor volumen de solicitudes</h3>
            @if (dashboard()!.top_institutions.length === 0) {
              <p class="empty-note">Sin datos de instituciones para el período seleccionado.</p>
            } @else {
              <div class="chart-wrap bar-wrap">
                <canvas #institutionsChart></canvas>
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
    .doughnut-wrap { height: 260px; }
    .bar-wrap { height: 280px; }
    .empty-note { color: #64748b; font-size: 13px; margin: 12px 0; }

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
      .charts-grid { grid-template-columns: 1fr; }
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

  dashboard = signal<OwnerDashboard | null>(null);
  loading = signal(false);
  errorMessage = signal<string | null>(null);
  period = signal<NonNullable<PeriodQuery['period']>>('all');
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
          setTimeout(() => this.renderCharts(data), 0);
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
              backgroundColor: '#0284c7',
              borderRadius: 6
            }
          ]
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            x: { beginAtZero: true, ticks: { precision: 0 } }
          }
        }
      });
    }
  }

  private destroyCharts(): void {
    this.statusChart?.destroy();
    this.timelineChart?.destroy();
    this.institutionsChart?.destroy();
    this.statusChart = undefined;
    this.timelineChart = undefined;
    this.institutionsChart = undefined;
  }
}
