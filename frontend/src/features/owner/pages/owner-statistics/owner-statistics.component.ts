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
  OwnerFaqStatsResponse,
  OwnerService,
  PeriodQuery
} from '../../../../core/services/owner.service';

Chart.register(...registerables);

@Component({
  selector: 'app-owner-statistics',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="page-container">
      <div class="page-header">
        <div>
          <h1>Estadísticas de Preguntas Frecuentes</h1>
          <p class="subtitle">Análisis independiente de consultas del chat en vivo de tickets y del chatbot estático</p>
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
              <button type="button" class="btn-primary" (click)="loadCurrentSource()">Aplicar</button>
            </div>
          }
        </div>
      </div>

      <!-- Pestañas estrictamente separadas -->
      <div class="source-tabs">
        <button
          type="button"
          class="source-tab"
          [class.active]="activeSource() === 'tickets'"
          (click)="switchSource('tickets')"
        >
          <span class="material-icons">forum</span>
          <div>
            <strong>A. Chat en vivo (Tickets)</strong>
            <span>Consultas que originan tickets de soporte</span>
          </div>
        </button>

        <button
          type="button"
          class="source-tab"
          [class.active]="activeSource() === 'chatbot'"
          (click)="switchSource('chatbot')"
        >
          <span class="material-icons">smart_toy</span>
          <div>
            <strong>B. Chatbot estático</strong>
            <span>Interacciones directas y opciones FAQ del asistente</span>
          </div>
        </button>
      </div>

      @if (errorMessage()) {
        <div class="error-banner">{{ errorMessage() }}</div>
      }

      @if (loading()) {
        <div class="state-box">
          <span class="material-icons spin">sync</span>
          <p>Analizando consultas...</p>
        </div>
      } @else if (stats(); as s) {
        <div class="summary-row">
          <div class="summary-card">
            <span class="label">Total de consultas ({{ activeSource() === 'tickets' ? 'Tickets' : 'Chatbot' }})</span>
            <strong>{{ s.total_queries }}</strong>
          </div>
          <div class="summary-card">
            <span class="label">Temas / preguntas agrupadas</span>
            <strong>{{ s.unique_groups }}</strong>
          </div>
          <div class="summary-card">
            <span class="label">Consulta líder</span>
            <strong class="lead-q">{{ s.ranking[0]?.display_question || 'Sin datos aún' }}</strong>
          </div>
        </div>

        <div class="panel-card">
          <h3>Evolución por día</h3>
          @if (s.evolution_by_day.length === 0) {
            <p class="empty-note">Sin actividad registrada en el período seleccionado.</p>
          } @else {
            <div class="chart-wrap">
              <canvas #evolutionChart></canvas>
            </div>
          }
        </div>

        <div class="panel-card">
          <h3>
            {{
              activeSource() === 'tickets'
                ? 'Ranking de consultas más frecuentes en tickets'
                : 'Ranking de preguntas más consultadas en el chatbot estático'
            }}
          </h3>

          @if (s.ranking.length === 0) {
            <p class="empty-note">No existen registros suficientes para el período elegido.</p>
          } @else {
            <div class="table-scroll">
              <table class="data-table">
                <thead>
                  <tr>
                    <th class="center">#</th>
                    <th>Consulta / Tema</th>
                    @if (activeSource() === 'chatbot') {
                      <th>Categoría</th>
                    }
                    <th class="center">Cantidad</th>
                    <th>Porcentaje</th>
                    @if (activeSource() === 'tickets') {
                      <th class="center">Tickets generados</th>
                    } @else {
                      <th class="center">Resueltas / Escaladas</th>
                    }
                    <th>Variantes originales</th>
                  </tr>
                </thead>
                <tbody>
                  @for (item of s.ranking; track item.key; let idx = $index) {
                    <tr>
                      <td class="center"><span class="rank-num">{{ idx + 1 }}</span></td>
                      <td><strong>{{ item.display_question }}</strong></td>
                      @if (activeSource() === 'chatbot') {
                        <td><span class="cat-tag">{{ item.category || 'Texto libre' }}</span></td>
                      }
                      <td class="center"><strong>{{ item.count }}</strong></td>
                      <td class="pct-cell">
                        <div class="pct-row">
                          <span>{{ item.percentage }}%</span>
                          <div class="pct-bar">
                            <div class="pct-fill" [style.width.%]="item.percentage"></div>
                          </div>
                        </div>
                      </td>
                      @if (activeSource() === 'tickets') {
                        <td class="center">{{ item.tickets_generated || item.count }}</td>
                      } @else {
                        <td class="center">
                          <span class="ok-num">{{ item.resolved_count || 0 }}</span>
                          /
                          <span class="esc-num">{{ item.escalated_count || 0 }}</span>
                        </td>
                      }
                      <td>
                        <button type="button" class="link-btn" (click)="toggleOriginals(item.key)">
                          {{ isExpanded(item.key) ? 'Ocultar' : 'Ver originales (' + item.original_questions.length + ')' }}
                        </button>
                        @if (isExpanded(item.key)) {
                          <ul class="originals-list">
                            @for (orig of item.original_questions; track orig) {
                              <li>{{ orig }}</li>
                            }
                          </ul>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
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

    .source-tabs { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
    .source-tab {
      display: flex;
      align-items: center;
      gap: 14px;
      padding: 16px 18px;
      border-radius: 14px;
      border: 2px solid #e2e8f0;
      background: #ffffff;
      text-align: left;
      cursor: pointer;
      transition: all 0.18s ease;
    }
    .source-tab .material-icons { font-size: 28px; color: #64748b; }
    .source-tab strong { display: block; font-size: 15px; color: #0f172a; }
    .source-tab span { font-size: 12px; color: #64748b; }
    .source-tab.active { border-color: #0f766e; background: #f0fdfa; }
    .source-tab.active .material-icons { color: #0f766e; }

    .summary-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; }
    .summary-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px 16px; display: flex; flex-direction: column; gap: 4px; }
    .summary-card .label { font-size: 12px; color: #64748b; font-weight: 600; }
    .summary-card strong { font-size: 24px; color: #0f172a; font-family: var(--font-heading, sans-serif); }
    .summary-card strong.lead-q { font-size: 15px; line-height: 1.35; }

    .panel-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 18px 20px; display: flex; flex-direction: column; gap: 12px; }
    .panel-card h3 { margin: 0; font-size: 15px; color: #1e293b; }
    .chart-wrap { position: relative; height: 230px; width: 100%; }

    .table-scroll { overflow-x: auto; }
    .data-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .data-table th { text-align: left; padding: 10px 12px; background: #f8fafc; color: #475569; font-size: 11.5px; text-transform: uppercase; border-bottom: 1px solid #e2e8f0; white-space: nowrap; }
    .data-table td { padding: 10px 12px; border-bottom: 1px solid #f1f5f9; vertical-align: top; }
    .center { text-align: center; }

    .rank-num { display: inline-flex; width: 24px; height: 24px; border-radius: 50%; background: #f1f5f9; align-items: center; justify-content: center; font-weight: 700; font-size: 12px; }
    .cat-tag { background: #eff6ff; color: #1d4ed8; padding: 2px 8px; border-radius: 6px; font-size: 11.5px; }
    .pct-cell { min-width: 150px; }
    .pct-row { display: flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 600; }
    .pct-bar { flex: 1; height: 8px; background: #e2e8f0; border-radius: 999px; overflow: hidden; }
    .pct-fill { height: 100%; background: #0f766e; border-radius: 999px; }

    .ok-num { color: #15803d; font-weight: 700; }
    .esc-num { color: #b45309; font-weight: 700; }

    .link-btn { border: none; background: transparent; color: #0f766e; font-weight: 600; font-size: 12px; cursor: pointer; padding: 0; }
    .link-btn:hover { text-decoration: underline; }
    .originals-list { margin: 6px 0 0; padding-left: 16px; font-size: 12px; color: #475569; display: flex; flex-direction: column; gap: 3px; }

    .empty-note { color: #64748b; font-size: 13px; text-align: center; padding: 18px; }
    .state-box { padding: 48px; display: flex; flex-direction: column; align-items: center; gap: 10px; color: #64748b; background: #fff; border-radius: 14px; }
    .spin { animation: spin 1s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .error-banner { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; padding: 12px; border-radius: 10px; font-size: 13px; }

    @media (max-width: 820px) {
      .source-tabs, .summary-row { grid-template-columns: 1fr; }
    }
  `]
})
export class OwnerStatisticsComponent implements OnInit, OnDestroy {
  private readonly ownerService = inject(OwnerService);
  private readonly destroyRef = inject(DestroyRef);

  @ViewChild('evolutionChart') evolutionChartRef?: ElementRef<HTMLCanvasElement>;

  activeSource = signal<'tickets' | 'chatbot'>('tickets');
  period = signal<NonNullable<PeriodQuery['period']>>('all');
  customFrom = '';
  customTo = '';

  loading = signal(false);
  errorMessage = signal<string | null>(null);
  stats = signal<OwnerFaqStatsResponse | null>(null);
  expandedKeys = signal<Set<string>>(new Set());

  private chart?: Chart;

  ngOnInit(): void {
    this.loadCurrentSource();
  }

  ngOnDestroy(): void {
    this.chart?.destroy();
  }

  switchSource(src: 'tickets' | 'chatbot'): void {
    if (this.activeSource() === src) return;
    this.activeSource.set(src);
    this.expandedKeys.set(new Set());
    this.loadCurrentSource();
  }

  selectPeriod(p: NonNullable<PeriodQuery['period']>): void {
    this.period.set(p);
    if (p !== 'custom') {
      this.loadCurrentSource();
    }
  }

  isExpanded(key: string): boolean {
    return this.expandedKeys().has(key);
  }

  toggleOriginals(key: string): void {
    this.expandedKeys.update(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  loadCurrentSource(): void {
    this.loading.set(true);
    this.errorMessage.set(null);

    const query: PeriodQuery = { period: this.period() };
    if (this.period() === 'custom') {
      if (this.customFrom) query.from = this.customFrom;
      if (this.customTo) query.to = this.customTo;
    }

    const req$ =
      this.activeSource() === 'tickets'
        ? this.ownerService.getTicketsFaqStats(query, 25)
        : this.ownerService.getChatbotFaqStats(query, 25);

    req$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        this.stats.set(res);
        this.loading.set(false);
        setTimeout(() => this.renderChart(res), 0);
      },
      error: err => {
        this.loading.set(false);
        this.errorMessage.set(err.error?.error || 'Error cargando estadísticas de preguntas frecuentes.');
      }
    });
  }

  private renderChart(res: OwnerFaqStatsResponse): void {
    this.chart?.destroy();
    if (!this.evolutionChartRef?.nativeElement || res.evolution_by_day.length === 0) return;

    const color = this.activeSource() === 'tickets' ? '#0f766e' : '#2563eb';
    this.chart = new Chart(this.evolutionChartRef.nativeElement, {
      type: 'line',
      data: {
        labels: res.evolution_by_day.map(d => d.date),
        datasets: [
          {
            label: this.activeSource() === 'tickets' ? 'Consultas en tickets' : 'Consultas en chatbot',
            data: res.evolution_by_day.map(d => d.count),
            borderColor: color,
            backgroundColor: this.activeSource() === 'tickets' ? 'rgba(15, 118, 110, 0.15)' : 'rgba(37, 99, 235, 0.15)',
            fill: true,
            tension: 0.3
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { beginAtZero: true, ticks: { precision: 0 } } }
      }
    });
  }
}