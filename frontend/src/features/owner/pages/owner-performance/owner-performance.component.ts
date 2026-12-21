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
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Chart, registerables } from 'chart.js';
import {
  OwnerAgentRankingResponse,
  OwnerService,
  PeriodQuery
} from '../../../../core/services/owner.service';
import { formatDuration } from '../../owner-format.utils';

Chart.register(...registerables);

@Component({
  selector: 'app-owner-performance',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="page-container">
      <div class="page-header">
        <div>
          <h1>Rendimiento y Ranking de Agentes</h1>
          <p class="subtitle">Resolución atribuida al agente que concretó el cierre (incluye agentes con 0 resoluciones)</p>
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
              <button type="button" class="btn-primary" (click)="loadRanking()">Aplicar</button>
            </div>
          }
        </div>
      </div>

      @if (errorMessage()) {
        <div class="error-banner">{{ errorMessage() }}</div>
      }

      @if (loading()) {
        <div class="state-box">
          <span class="material-icons spin">sync</span>
          <p>Calculando rendimiento de agentes...</p>
        </div>
      } @else if (ranking(); as r) {
        <div class="highlights-grid">
          <div class="highlight-card gold">
            <span class="material-icons">emoji_events</span>
            <div>
              <label>Mayor cantidad de resoluciones</label>
              <strong>{{ r.top_resolver?.name || '—' }}</strong>
              <span>{{ r.top_resolver?.resolved_tickets || 0 }} tickets resueltos</span>
            </div>
          </div>

          <div class="highlight-card low">
            <span class="material-icons">trending_down</span>
            <div>
              <label>Menor cantidad de resoluciones</label>
              <strong>{{ r.lowest_resolver?.name || '—' }}</strong>
              <span>{{ r.lowest_resolver?.resolved_tickets || 0 }} tickets resueltos</span>
            </div>
          </div>
        </div>

        @if (r.top_three.length > 0) {
          <div class="podium-grid">
            @for (a of r.top_three; track a.id; let idx = $index) {
              <div class="podium-card" [class.first]="idx === 0" [class.second]="idx === 1" [class.third]="idx === 2">
                <div class="medal">#{{ idx + 1 }}</div>
                <h3>{{ a.name }}</h3>
                <span class="user-sub">{{ a.username }}</span>
                <div class="podium-score">{{ a.resolved_tickets }} <span>resueltos</span></div>
                <div class="podium-meta">
                  <span>Atendidos: {{ a.attended_tickets }}</span>
                  <span>Prom.: {{ formatDuration(a.avg_resolution_seconds) }}</span>
                </div>
              </div>
            }
          </div>
        }

        <div class="panel-card">
          <h3>Comparativa de productividad por agente</h3>
          @if (r.all_agents.length === 0) {
            <p class="empty-note">No hay agentes registrados para comparar.</p>
          } @else {
            <div class="chart-wrap">
              <canvas #performanceChart></canvas>
            </div>
          }
        </div>

        <div class="panel-card">
          <h3>Listado completo de rendimiento ({{ r.all_agents.length }} agentes)</h3>
          <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th class="center">Pos.</th>
                  <th>Agente</th>
                  <th class="center">Asignados</th>
                  <th class="center">Atendidos</th>
                  <th class="center">Resueltos</th>
                  <th class="center">Reabiertos</th>
                  <th class="center">Transf. enviadas</th>
                  <th class="center">Usos botón Transf.</th>
                  <th class="center">Transf. recibidas</th>
                  <th>Tiempo prom. res.</th>
                  <th>Última actividad</th>
                </tr>
              </thead>
              <tbody>
                @for (a of r.all_agents; track a.id; let idx = $index) {
                  <tr>
                    <td class="center"><strong>#{{ idx + 1 }}</strong></td>
                    <td>
                      <strong>{{ a.name }}</strong>
                      <div class="sub">{{ a.username }}</div>
                    </td>
                    <td class="center">{{ a.assigned_tickets }}</td>
                    <td class="center">{{ a.attended_tickets }}</td>
                    <td class="center"><span class="resolved-pill">{{ a.resolved_tickets }}</span></td>
                    <td class="center">
                      <span class="reopened-pill" [class.zero]="a.reopened_tickets === 0">{{ a.reopened_tickets }}</span>
                    </td>
                    <td class="center">{{ a.transferred_out_tickets }}</td>
                    <td class="center">{{ a.transfer_button_uses }}</td>
                    <td class="center">{{ a.transferred_in_tickets }}</td>
                    <td class="nowrap">{{ formatDuration(a.avg_resolution_seconds) }}</td>
                    <td class="nowrap">
                      @if (a.last_activity_at) {
                        {{ a.last_activity_at | date:'dd/MM/yyyy HH:mm' }}
                      } @else {
                        <span class="muted">Sin actividad</span>
                      }
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="11" class="empty-note">Sin agentes registrados.</td></tr>
                }
              </tbody>
            </table>
          </div>
        </div>
      }
    </div>
  `,
  styles: [`
    .page-container { display: flex; flex-direction: column; gap: 18px; }
    .page-header { display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 12px; }
    h1 { margin: 0; font-family: var(--font-heading, sans-serif); font-size: 24px; color: #1e293b; }
    .subtitle { margin: 4px 0 0; font-size: 13.5px; color: #64748b; }

    .period-controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .period-pills { display: inline-flex; background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 3px; gap: 2px; }
    .period-pills button { border: none; background: transparent; padding: 6px 12px; border-radius: 7px; font-size: 12.5px; font-weight: 600; color: #475569; cursor: pointer; }
    .period-pills button.active { background: #1e293b; color: #fff; }
    .custom-dates { display: flex; align-items: center; gap: 6px; background: #fff; padding: 4px 8px; border-radius: 10px; border: 1px solid #e2e8f0; font-size: 12px; }
    .custom-dates input { border: 1px solid #cbd5e1; border-radius: 6px; padding: 4px 6px; font-size: 12px; }
    .btn-primary { background: #0f766e; color: #fff; border: none; border-radius: 6px; padding: 5px 10px; font-size: 12px; font-weight: 600; cursor: pointer; }

    .highlights-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
    .highlight-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 16px 20px; display: flex; align-items: center; gap: 14px; }
    .highlight-card.gold { border-left: 4px solid #f59e0b; }
    .highlight-card.gold .material-icons { font-size: 34px; color: #d97706; background: #fef3c7; padding: 10px; border-radius: 12px; }
    .highlight-card.low { border-left: 4px solid #64748b; }
    .highlight-card.low .material-icons { font-size: 34px; color: #475569; background: #f1f5f9; padding: 10px; border-radius: 12px; }
    .highlight-card label { display: block; font-size: 11.5px; color: #64748b; text-transform: uppercase; font-weight: 700; }
    .highlight-card strong { display: block; font-size: 18px; color: #0f172a; margin: 2px 0; }
    .highlight-card span { font-size: 12.5px; color: #475569; }

    .podium-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; }
    .podium-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 18px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 6px; }
    .podium-card.first { border-color: #fcd34d; background: linear-gradient(180deg, #fffbeb 0%, #ffffff 70%); }
    .podium-card.second { border-color: #cbd5e1; }
    .podium-card.third { border-color: #fed7aa; }
    .medal { font-weight: 800; font-size: 13px; padding: 4px 12px; border-radius: 999px; background: #1e293b; color: #fff; }
    .podium-card.first .medal { background: #d97706; }
    .podium-card h3 { margin: 4px 0 0; font-size: 16px; color: #0f172a; }
    .user-sub { font-size: 12px; color: #64748b; }
    .podium-score { font-size: 28px; font-weight: 800; color: #0f766e; margin: 6px 0; }
    .podium-score span { font-size: 13px; font-weight: 600; color: #64748b; }
    .podium-meta { display: flex; gap: 12px; font-size: 12px; color: #475569; }

    .panel-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 18px 20px; display: flex; flex-direction: column; gap: 12px; }
    .panel-card h3 { margin: 0; font-size: 15px; color: #1e293b; }
    .chart-wrap { position: relative; height: 280px; width: 100%; }

    .table-scroll { overflow-x: auto; }
    .data-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .data-table th { text-align: left; padding: 10px 12px; background: #f8fafc; color: #475569; font-size: 11.5px; text-transform: uppercase; border-bottom: 1px solid #e2e8f0; white-space: nowrap; }
    .data-table td { padding: 10px 12px; border-bottom: 1px solid #f1f5f9; vertical-align: middle; }
    .center { text-align: center; }
    .nowrap { white-space: nowrap; }
    .sub { font-size: 11.5px; color: #64748b; }
    .muted { color: #94a3b8; font-size: 12px; }
    .resolved-pill { display: inline-flex; min-width: 28px; justify-content: center; padding: 2px 8px; border-radius: 999px; background: #dcfce7; color: #15803d; font-weight: 700; }
    .reopened-pill { display: inline-flex; min-width: 28px; justify-content: center; padding: 2px 8px; border-radius: 999px; background: #fce7f3; color: #9d174d; font-weight: 700; }
    .reopened-pill.zero { background: #f1f5f9; color: #94a3b8; font-weight: 600; }

    .empty-note { color: #64748b; font-size: 13px; text-align: center; padding: 18px; }
    .state-box { padding: 48px; display: flex; flex-direction: column; align-items: center; gap: 10px; color: #64748b; background: #fff; border-radius: 14px; }
    .spin { animation: spin 1s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .error-banner { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; padding: 12px; border-radius: 10px; font-size: 13px; }

    @media (max-width: 860px) {
      .highlights-grid, .podium-grid { grid-template-columns: 1fr; }
    }
  `]
})
export class OwnerPerformanceComponent implements OnInit, OnDestroy {
  private readonly ownerService = inject(OwnerService);
  private readonly destroyRef = inject(DestroyRef);

  @ViewChild('performanceChart') performanceChartRef?: ElementRef<HTMLCanvasElement>;

  readonly formatDuration = formatDuration;

  period = signal<NonNullable<PeriodQuery['period']>>('all');
  customFrom = '';
  customTo = '';

  loading = signal(false);
  errorMessage = signal<string | null>(null);
  ranking = signal<OwnerAgentRankingResponse | null>(null);

  private chart?: Chart;

  ngOnInit(): void {
    this.loadRanking();
  }

  ngOnDestroy(): void {
    this.chart?.destroy();
  }

  selectPeriod(p: NonNullable<PeriodQuery['period']>): void {
    this.period.set(p);
    if (p !== 'custom') {
      this.loadRanking();
    }
  }

  loadRanking(): void {
    this.loading.set(true);
    this.errorMessage.set(null);

    const query: PeriodQuery = { period: this.period() };
    if (this.period() === 'custom') {
      if (this.customFrom) query.from = this.customFrom;
      if (this.customTo) query.to = this.customTo;
    }

    this.ownerService
      .getAgentRanking(query)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          this.ranking.set(res);
          this.loading.set(false);
          setTimeout(() => this.renderChart(res), 0);
        },
        error: err => {
          this.loading.set(false);
          this.errorMessage.set(err.error?.error || 'Error cargando el ranking de agentes.');
        }
      });
  }

  private renderChart(res: OwnerAgentRankingResponse): void {
    this.chart?.destroy();
    if (!this.performanceChartRef?.nativeElement || res.all_agents.length === 0) return;

    this.chart = new Chart(this.performanceChartRef.nativeElement, {
      type: 'bar',
      data: {
        labels: res.all_agents.map(a => a.name),
        datasets: [
          {
            label: 'Resueltos',
            data: res.all_agents.map(a => a.resolved_tickets),
            backgroundColor: '#16a34a',
            borderRadius: 5
          },
          {
            label: 'Atendidos',
            data: res.all_agents.map(a => a.attended_tickets),
            backgroundColor: '#0284c7',
            borderRadius: 5
          },
          {
            label: 'Transferidos',
            data: res.all_agents.map(a => a.transferred_out_tickets),
            backgroundColor: '#f59e0b',
            borderRadius: 5
          },
          {
            label: 'Reabiertos',
            data: res.all_agents.map(a => a.reopened_tickets),
            backgroundColor: '#ec4899',
            borderRadius: 5
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: { y: { beginAtZero: true, ticks: { precision: 0 } } }
      }
    });
  }
}