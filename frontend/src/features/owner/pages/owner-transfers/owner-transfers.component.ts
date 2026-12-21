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
import { forkJoin } from 'rxjs';
import { Chart, registerables } from 'chart.js';
import {
  OwnerService,
  OwnerTransferRecord,
  OwnerTransferStatsResponse,
  PeriodQuery
} from '../../../../core/services/owner.service';
import { getStatusLabel, shortId } from '../../owner-format.utils';

Chart.register(...registerables);

@Component({
  selector: 'app-owner-transfers',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <div class="page-container">
      <div class="page-header">
        <div>
          <h1>Transferencias de Tickets</h1>
          <p class="subtitle">Auditoría completa de derivaciones efectivas, intentos cancelados/fallidos y rebotes entre agentes</p>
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
              <button type="button" class="btn-primary" (click)="reloadAll()">Aplicar</button>
            </div>
          }
        </div>
      </div>

      @if (errorMessage()) {
        <div class="error-banner">{{ errorMessage() }}</div>
      }

      @if (loading() && !stats()) {
        <div class="state-box">
          <span class="material-icons spin">sync</span>
          <p>Cargando auditoría de transferencias...</p>
        </div>
      } @else {
        @if (stats(); as s) {
          <div class="kpi-row">
            <div class="kpi-card effective">
              <span class="kpi-label">Transferencias efectivas</span>
              <span class="kpi-value">{{ s.total_effective_transfers }}</span>
              <span class="kpi-note">Movimientos concretados</span>
            </div>
            <div class="kpi-card cancelled">
              <span class="kpi-label">Intentos cancelados</span>
              <span class="kpi-value">{{ s.total_cancelled_attempts }}</span>
              <span class="kpi-note">Botón abierto sin confirmar</span>
            </div>
            <div class="kpi-card failed">
              <span class="kpi-label">Intentos fallidos</span>
              <span class="kpi-value">{{ s.total_failed_attempts }}</span>
              <span class="kpi-note">Errores de operación</span>
            </div>
            <div class="kpi-card highlight">
              <span class="kpi-label">Más transfirió</span>
              <span class="kpi-text">{{ s.most_using_agents[0]?.agent_name || '—' }}</span>
              <span class="kpi-note">{{ s.most_using_agents[0]?.transfers_sent || 0 }} efectivas</span>
            </div>
            <div class="kpi-card">
              <span class="kpi-label">Menos transfirió</span>
              <span class="kpi-text">{{ s.least_using_agents[0]?.agent_name || '—' }}</span>
              <span class="kpi-note">{{ s.least_using_agents[0]?.transfers_sent || 0 }} efectivas</span>
            </div>
          </div>

          <div class="two-col-grid">
            <div class="panel-card">
              <h3>Transferencias efectivas por día</h3>
              @if (s.transfers_by_day.length === 0) {
                <p class="empty-note">Sin transferencias en el período seleccionado.</p>
              } @else {
                <div class="chart-wrap">
                  <canvas #transfersChart></canvas>
                </div>
              }
            </div>

            <div class="panel-card">
              <h3>Frecuencia entre agentes (Origen → Destino)</h3>
              @if (s.pair_frequencies.length === 0) {
                <p class="empty-note">Todavía no hay pares de transferencia registrados.</p>
              } @else {
                <div class="table-scroll compact-scroll">
                  <table class="data-table">
                    <thead>
                      <tr>
                        <th>Desde</th>
                        <th>Hacia</th>
                        <th class="center">Veces</th>
                      </tr>
                    </thead>
                    <tbody>
                      @for (p of s.pair_frequencies; track p.from_agent.id + '_' + p.to_agent.id) {
                        <tr>
                          <td>{{ p.from_agent.name }}</td>
                          <td>{{ p.to_agent.name }}</td>
                          <td class="center"><strong>{{ p.count }}</strong></td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
              }
            </div>
          </div>

          <div class="panel-card">
            <h3>Uso de transferencia por agente (efectivas vs. intentos)</h3>
            <div class="table-scroll">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Agente</th>
                    <th class="center">Efectivas enviadas</th>
                    <th class="center">Recibidas</th>
                    <th class="center">Usos del botón</th>
                    <th class="center">Cancelados</th>
                    <th class="center">Fallidos</th>
                  </tr>
                </thead>
                <tbody>
                  @for (a of s.per_agent; track a.agent_id) {
                    <tr>
                      <td>
                        <strong>{{ a.agent_name }}</strong>
                        <div class="sub">{{ a.username }}</div>
                      </td>
                      <td class="center"><span class="pill blue">{{ a.transfers_sent }}</span></td>
                      <td class="center"><span class="pill teal">{{ a.transfers_received }}</span></td>
                      <td class="center">{{ a.button_uses_total }}</td>
                      <td class="center">{{ a.cancelled_attempts }}</td>
                      <td class="center">{{ a.failed_attempts }}</td>
                    </tr>
                  } @empty {
                    <tr><td colspan="6" class="empty-cell">No hay agentes registrados.</td></tr>
                  }
                </tbody>
              </table>
            </div>
          </div>

          <div class="panel-card">
            <h3>Tickets con mayor cantidad de transferencias (rebotes)</h3>
            <div class="table-scroll">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Ticket</th>
                    <th>Estado</th>
                    <th class="center">Transf.</th>
                    <th>Participantes</th>
                    <th>Asignado final</th>
                    <th>Resuelto por</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  @for (t of s.most_transferred_tickets; track t.ticket_id) {
                    <tr>
                      <td>
                        <span class="code-badge">{{ shortId(t.ticket_id) }}</span>
                        <div class="strong-text">{{ t.title }}</div>
                      </td>
                      <td><span class="status-badge" [ngClass]="t.status">{{ getStatusLabel(t.status) }}</span></td>
                      <td class="center"><span class="pill warn">{{ t.transfer_count }}</span></td>
                      <td>
                        <div class="chips-wrap">
                          @for (p of t.participating_agents; track p.id) {
                            <span class="chip">{{ p.name }}</span>
                          }
                        </div>
                      </td>
                      <td>{{ t.current_assigned?.name || 'Sin asignar' }}</td>
                      <td>{{ t.resolved_by?.name || 'Pendiente' }}</td>
                      <td>
                        <a class="link-btn" [routerLink]="['/owner/tickets']" [queryParams]="{ ticketId: t.ticket_id }">
                          Ver ticket
                        </a>
                      </td>
                    </tr>
                  } @empty {
                    <tr><td colspan="7" class="empty-cell">Ningún ticket fue transferido en este período.</td></tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        }

        <div class="panel-card">
          <div class="card-head">
            <h3>Historial cronológico completo de transferencias ({{ totalHistory() }})</h3>
          </div>
          @if (history().length === 0) {
            <p class="empty-note">No hay eventos de transferencia en el rango seleccionado.</p>
          } @else {
            <div class="table-scroll">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Fecha y hora</th>
                    <th>Ticket</th>
                    <th>Estado</th>
                    <th>Origen</th>
                    <th>Destino</th>
                    <th>Motivo</th>
                    <th class="center">Total ticket</th>
                    <th>Asignado / Resuelto</th>
                  </tr>
                </thead>
                <tbody>
                  @for (h of history(); track h.id) {
                    <tr>
                      <td class="nowrap">{{ h.created_at | date:'dd/MM/yyyy HH:mm' }}</td>
                      <td>
                        <a class="ticket-link" [routerLink]="['/owner/tickets']" [queryParams]="{ ticketId: h.ticket_id }">
                          {{ shortId(h.ticket_id) }}
                        </a>
                        <div class="sub">{{ h.ticket_title }}</div>
                      </td>
                      <td>
                        <span class="status-badge" [ngClass]="h.ticket_status">{{ getStatusLabel(h.ticket_status) }}</span>
                      </td>
                      <td>{{ h.from_agent?.name || '—' }}</td>
                      <td><strong>{{ h.to_agent?.name || '—' }}</strong></td>
                      <td class="reason-cell">{{ h.reason || 'Sin motivo' }}</td>
                      <td class="center">{{ h.ticket_transfer_total }}</td>
                      <td>
                        <div class="sub">Actual: {{ h.current_assigned?.name || '—' }}</div>
                        <div class="sub">Resolvió: {{ h.resolved_by?.name || 'Pendiente' }}</div>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>

            <div class="pagination-bar">
              <span>Página {{ page() }} de {{ totalPages() }}</span>
              <div class="pagination-btns">
                <button type="button" [disabled]="page() <= 1" (click)="goToPage(page() - 1)">Anterior</button>
                <button type="button" [disabled]="page() >= totalPages()" (click)="goToPage(page() + 1)">Siguiente</button>
              </div>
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

    .kpi-row { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; }
    .kpi-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px 16px; display: flex; flex-direction: column; gap: 4px; }
    .kpi-card.effective { border-left: 4px solid #2563eb; }
    .kpi-card.cancelled { border-left: 4px solid #f59e0b; }
    .kpi-card.failed { border-left: 4px solid #dc2626; }
    .kpi-card.highlight { border-left: 4px solid #0f766e; }
    .kpi-label { font-size: 12px; color: #64748b; font-weight: 600; }
    .kpi-value { font-size: 26px; font-weight: 700; color: #0f172a; font-family: var(--font-heading, sans-serif); }
    .kpi-text { font-size: 16px; font-weight: 700; color: #0f172a; }
    .kpi-note { font-size: 11.5px; color: #94a3b8; }

    .two-col-grid { display: grid; grid-template-columns: 1.4fr 1fr; gap: 16px; }
    .panel-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 18px 20px; display: flex; flex-direction: column; gap: 12px; }
    .panel-card h3 { margin: 0; font-size: 15px; font-family: var(--font-heading, sans-serif); color: #1e293b; }
    .chart-wrap { position: relative; height: 240px; width: 100%; }

    .table-scroll { overflow-x: auto; }
    .compact-scroll { max-height: 240px; overflow-y: auto; }
    .data-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .data-table th { text-align: left; padding: 10px 12px; background: #f8fafc; color: #475569; font-size: 11.5px; text-transform: uppercase; border-bottom: 1px solid #e2e8f0; white-space: nowrap; }
    .data-table td { padding: 10px 12px; border-bottom: 1px solid #f1f5f9; vertical-align: top; }
    .center { text-align: center; }
    .nowrap { white-space: nowrap; }
    .sub { font-size: 11.5px; color: #64748b; }
    .strong-text { font-weight: 600; color: #0f172a; margin-top: 2px; }
    .reason-cell { max-width: 240px; color: #334155; }

    .pill { display: inline-flex; min-width: 26px; justify-content: center; padding: 2px 8px; border-radius: 999px; font-weight: 700; font-size: 12px; }
    .pill.blue { background: #dbeafe; color: #1d4ed8; }
    .pill.teal { background: #ccfbf1; color: #0f766e; }
    .pill.warn { background: #fef3c7; color: #b45309; }

    .code-badge { font-family: monospace; font-size: 11px; font-weight: 700; background: #e2e8f0; color: #334155; padding: 2px 6px; border-radius: 5px; }
    .status-badge { display: inline-block; padding: 3px 9px; border-radius: 999px; font-size: 11px; font-weight: 700; }
    .status-badge.abierto { background: #dcfce7; color: #166534; }
    .status-badge.en_progreso { background: #fef3c7; color: #92400e; }
    .status-badge.transferido { background: #dbeafe; color: #1e40af; }
    .status-badge.reabierto { background: #fce7f3; color: #9d174d; }
    .status-badge.resuelto { background: #e2e8f0; color: #334155; }

    .chips-wrap { display: flex; flex-wrap: wrap; gap: 4px; }
    .chip { background: #eff6ff; color: #1d4ed8; padding: 2px 7px; border-radius: 6px; font-size: 11px; }
    .link-btn, .ticket-link { color: #0f766e; font-weight: 600; text-decoration: none; font-size: 12.5px; }
    .link-btn:hover, .ticket-link:hover { text-decoration: underline; }

    .pagination-bar { display: flex; justify-content: space-between; align-items: center; padding-top: 8px; font-size: 13px; color: #475569; }
    .pagination-btns { display: flex; gap: 8px; }
    .pagination-btns button { border: 1px solid #cbd5e1; background: #fff; padding: 6px 12px; border-radius: 8px; cursor: pointer; font-weight: 600; }
    .pagination-btns button:disabled { opacity: 0.45; cursor: not-allowed; }

    .empty-note, .empty-cell { color: #64748b; font-size: 13px; text-align: center; padding: 18px; }
    .state-box { padding: 48px; display: flex; flex-direction: column; align-items: center; gap: 10px; color: #64748b; background: #fff; border-radius: 14px; }
    .spin { animation: spin 1s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .error-banner { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; padding: 12px; border-radius: 10px; font-size: 13px; }

    @media (max-width: 980px) {
      .two-col-grid { grid-template-columns: 1fr; }
    }
  `]
})
export class OwnerTransfersComponent implements OnInit, OnDestroy {
  private readonly ownerService = inject(OwnerService);
  private readonly destroyRef = inject(DestroyRef);

  @ViewChild('transfersChart') transfersChartRef?: ElementRef<HTMLCanvasElement>;

  readonly getStatusLabel = getStatusLabel;
  readonly shortId = shortId;

  period = signal<NonNullable<PeriodQuery['period']>>('all');
  customFrom = '';
  customTo = '';

  loading = signal(false);
  errorMessage = signal<string | null>(null);
  stats = signal<OwnerTransferStatsResponse | null>(null);
  history = signal<OwnerTransferRecord[]>([]);
  totalHistory = signal(0);
  page = signal(1);
  totalPages = signal(1);

  private chart?: Chart;

  ngOnInit(): void {
    this.reloadAll();
  }

  ngOnDestroy(): void {
    this.chart?.destroy();
  }

  selectPeriod(p: NonNullable<PeriodQuery['period']>): void {
    this.period.set(p);
    this.page.set(1);
    if (p !== 'custom') {
      this.reloadAll();
    }
  }

  goToPage(p: number): void {
    this.page.set(p);
    this.loadHistoryOnly();
  }

  reloadAll(): void {
    this.loading.set(true);
    this.errorMessage.set(null);
    const query = this.buildPeriodQuery();

    forkJoin({
      stats: this.ownerService.getTransferStats(query),
      list: this.ownerService.listTransfers({ ...query, page: this.page(), limit: 20 })
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ stats, list }) => {
          this.stats.set(stats);
          this.history.set(list.items || []);
          this.totalHistory.set(list.total || 0);
          this.totalPages.set(list.total_pages || 1);
          this.loading.set(false);
          setTimeout(() => this.renderChart(stats), 0);
        },
        error: err => {
          this.loading.set(false);
          this.errorMessage.set(err.error?.error || 'Error cargando estadísticas de transferencias.');
        }
      });
  }

  private loadHistoryOnly(): void {
    const query = this.buildPeriodQuery();
    this.ownerService
      .listTransfers({ ...query, page: this.page(), limit: 20 })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: list => {
          this.history.set(list.items || []);
          this.totalHistory.set(list.total || 0);
          this.totalPages.set(list.total_pages || 1);
        }
      });
  }

  private buildPeriodQuery(): PeriodQuery {
    const query: PeriodQuery = { period: this.period() };
    if (this.period() === 'custom') {
      if (this.customFrom) query.from = this.customFrom;
      if (this.customTo) query.to = this.customTo;
    }
    return query;
  }

  private renderChart(stats: OwnerTransferStatsResponse): void {
    this.chart?.destroy();
    if (!this.transfersChartRef?.nativeElement || stats.transfers_by_day.length === 0) return;

    this.chart = new Chart(this.transfersChartRef.nativeElement, {
      type: 'bar',
      data: {
        labels: stats.transfers_by_day.map(d => d.date),
        datasets: [
          {
            label: 'Transferencias efectivas',
            data: stats.transfers_by_day.map(d => d.count),
            backgroundColor: '#2563eb',
            borderRadius: 6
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