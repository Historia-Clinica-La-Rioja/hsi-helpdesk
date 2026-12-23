import {
  Component,
  DestroyRef,
  ElementRef,
  OnDestroy,
  OnInit,
  ViewChild,
  inject,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { interval } from 'rxjs';
import { Chart, registerables } from 'chart.js';
import { OwnerDashboard, OwnerService, PeriodQuery } from '../../../../core/services/owner.service';
import { getStatusLabel } from '../../owner-format.utils';

Chart.register(...registerables);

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

          <button type="button" class="refresh-btn" (click)="loadDashboard()" [disabled]="loading()">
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
      } @else if (dashboard(); as d) {
        <div class="kpi-grid">
          <a class="kpi-card" routerLink="/owner/tickets">
            <div class="kpi-icon slate"><span class="material-icons">confirmation_number</span></div>
            <div class="kpi-body">
              <span class="kpi-label">Total tickets creados</span>
              <span class="kpi-value">{{ d.total_tickets }}</span>
            </div>
          </a>

          <a class="kpi-card" routerLink="/owner/tickets" [queryParams]="{ status: 'resuelto' }">
            <div class="kpi-icon green"><span class="material-icons">task_alt</span></div>
            <div class="kpi-body">
              <span class="kpi-label">Tickets resueltos</span>
              <span class="kpi-value">{{ d.resolved_tickets }}</span>
            </div>
          </a>

          <a class="kpi-card" routerLink="/owner/tickets" [queryParams]="{ unanswered: 'true' }">
            <div class="kpi-icon red"><span class="material-icons">mark_email_unread</span></div>
            <div class="kpi-body">
              <span class="kpi-label">Pendientes de respuesta</span>
              <span class="kpi-value">{{ d.pending_reply_tickets }}</span>
            </div>
          </a>

          <a class="kpi-card" routerLink="/owner/tickets" [queryParams]="{ status: 'en_progreso' }">
            <div class="kpi-icon amber"><span class="material-icons">pending_actions</span></div>
            <div class="kpi-body">
              <span class="kpi-label">En proceso</span>
              <span class="kpi-value">{{ d.in_progress_tickets }}</span>
            </div>
          </a>

          <a class="kpi-card" routerLink="/owner/tickets" [queryParams]="{ status: 'transferido' }">
            <div class="kpi-icon blue"><span class="material-icons">forward_to_inbox</span></div>
            <div class="kpi-body">
              <span class="kpi-label">Tickets transferidos</span>
              <span class="kpi-value">{{ d.transferred_tickets }}</span>
            </div>
          </a>

          <a class="kpi-card" routerLink="/owner/transfers">
            <div class="kpi-icon indigo"><span class="material-icons">swap_horiz</span></div>
            <div class="kpi-body">
              <span class="kpi-label">Total transferencias</span>
              <span class="kpi-value">{{ d.total_transfers }}</span>
            </div>
          </a>

          <a class="kpi-card" routerLink="/owner/agents">
            <div class="kpi-icon teal"><span class="material-icons">support_agent</span></div>
            <div class="kpi-body">
              <span class="kpi-label">Agentes registrados</span>
              <span class="kpi-value">{{ d.total_agents }}</span>
            </div>
          </a>

          <a class="kpi-card highlight-online" routerLink="/owner/agents">
            <div class="kpi-icon emerald"><span class="material-icons">wifi</span></div>
            <div class="kpi-body">
              <span class="kpi-label">Agentes online</span>
              <span class="kpi-value">
                <span class="online-dot"></span>
                {{ d.online_agents }} / {{ d.total_agents }}
              </span>
            </div>
          </a>

          <a class="kpi-card" routerLink="/owner/users">
            <div class="kpi-icon purple"><span class="material-icons">people</span></div>
            <div class="kpi-body">
              <span class="kpi-label">Usuarios registrados</span>
              <span class="kpi-value">{{ d.total_users }}</span>
            </div>
          </a>

          <a class="kpi-card" routerLink="/owner/tickets" [queryParams]="{ unassigned: 'true' }">
            <div class="kpi-icon orange"><span class="material-icons">person_off</span></div>
            <div class="kpi-body">
              <span class="kpi-label">Sin agente asignado</span>
              <span class="kpi-value">{{ d.unassigned_tickets }}</span>
            </div>
          </a>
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
            @if (d.top_institutions.length === 0) {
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
    .page-container { display: flex; flex-direction: column; gap: 22px; }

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

    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
      gap: 14px;
    }

    .kpi-card {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      padding: 16px;
      display: flex;
      align-items: center;
      gap: 14px;
      text-decoration: none;
      color: inherit;
      transition: transform 0.16s ease, box-shadow 0.16s ease, border-color 0.16s ease;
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

    .kpi-icon {
      width: 44px;
      height: 44px;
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
    .kpi-icon.teal { background: #ccfbf1; color: #0f766e; }
    .kpi-icon.emerald { background: #d1fae5; color: #047857; }
    .kpi-icon.purple { background: #f3e8ff; color: #7e22ce; }
    .kpi-icon.orange { background: #ffedd5; color: #c2410c; }

    .kpi-body { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .kpi-label { font-size: 12px; color: #64748b; font-weight: 500; }
    .kpi-value {
      font-family: var(--font-heading, sans-serif);
      font-size: 24px;
      font-weight: 700;
      color: #0f172a;
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }

    .online-dot {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: #16a34a;
      box-shadow: 0 0 0 4px rgba(22, 163, 74, 0.18);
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

    @media (max-width: 1080px) {
      .charts-grid { grid-template-columns: 1fr; }
      .span-2, .span-3 { grid-column: span 1; }
    }
  `]
})
export class OwnerDashboardComponent implements OnInit, OnDestroy {
  private readonly ownerService = inject(OwnerService);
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

  private statusChart?: Chart;
  private timelineChart?: Chart;
  private institutionsChart?: Chart;

  ngOnInit(): void {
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