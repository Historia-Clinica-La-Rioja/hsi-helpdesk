import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { interval } from 'rxjs';
import {
  OwnerAgentActivityResponse,
  OwnerAgentMonitor,
  OwnerService,
  PeriodQuery
} from '../../../../core/services/owner.service';
import {
  formatDuration,
  getEventTypeLabel,
  getStatusLabel,
  shortId
} from '../../owner-format.utils';

@Component({
  selector: 'app-owner-agents',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <div class="page-container">
      <div class="page-header">
        <div>
          <h1>Monitoreo de Agentes</h1>
          <p class="subtitle">Presencia real en línea (heartbeat), carga de trabajo y detalle de actividad por agente</p>
        </div>

        <div class="header-actions">
          <span class="online-summary">
            <span class="dot online"></span>
            {{ onlineCount() }} online · {{ agents().length - onlineCount() }} offline
          </span>

          <div class="period-pills">
            <button type="button" [class.active]="period() === 'all'" (click)="selectPeriod('all')">Histórico</button>
            <button type="button" [class.active]="period() === 'day'" (click)="selectPeriod('day')">Hoy</button>
            <button type="button" [class.active]="period() === 'week'" (click)="selectPeriod('week')">7 días</button>
            <button type="button" [class.active]="period() === 'month'" (click)="selectPeriod('month')">30 días</button>
          </div>
        </div>
      </div>

      @if (errorMessage()) {
        <div class="error-banner">{{ errorMessage() }}</div>
      }

      <div class="table-card">
        @if (loading() && agents().length === 0) {
          <div class="state-box">
            <span class="material-icons spin">sync</span>
            <p>Cargando monitoreo de agentes...</p>
          </div>
        } @else if (agents().length === 0) {
          <div class="state-box">
            <span class="material-icons">support_agent</span>
            <p>No hay agentes registrados en el sistema.</p>
          </div>
        } @else {
          <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Agente</th>
                  <th>Estado conexión</th>
                  <th>Última actividad</th>
                  <th class="center">Asignados</th>
                  <th class="center">Atendidos</th>
                  <th class="center">Resueltos</th>
                  <th class="center">Reabiertos</th>
                  <th class="center">Transf. enviadas</th>
                  <th class="center">Transf. recibidas</th>
                  <th>Tiempo prom. res.</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (a of agents(); track a.id) {
                  <tr>
                    <td>
                      <div class="agent-cell">
                        <strong>{{ a.name }}</strong>
                        <span>{{ a.username }}</span>
                        @if (a.specialization) {
                          <span class="spec-chip">{{ a.specialization }}</span>
                        }
                      </div>
                    </td>
                    <td>
                      <span class="presence-badge" [class.online]="a.is_online">
                        <span class="dot" [class.online]="a.is_online"></span>
                        {{ a.is_online ? 'Online' : 'Offline' }}
                      </span>
                    </td>
                    <td class="nowrap">
                      @if (a.last_activity_at) {
                        {{ a.last_activity_at | date:'dd/MM/yyyy HH:mm:ss' }}
                      } @else {
                        <span class="muted">Sin actividad</span>
                      }
                    </td>
                    <td class="center">{{ a.assigned_tickets }}</td>
                    <td class="center">{{ a.attended_tickets }}</td>
                    <td class="center"><strong class="green-num">{{ a.resolved_tickets }}</strong></td>
                    <td class="center">
                      <span class="reopened-num" [class.has-value]="a.reopened_tickets > 0">{{ a.reopened_tickets }}</span>
                    </td>
                    <td class="center">{{ a.transferred_out_tickets }}</td>
                    <td class="center">{{ a.transferred_in_tickets }}</td>
                    <td class="nowrap">{{ formatDuration(a.avg_resolution_seconds) }}</td>
                    <td>
                      <button type="button" class="btn-detail" (click)="openActivity(a.id)">
                        Ver actividad
                      </button>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </div>
    </div>

    @if (showActivityModal()) {
      <div class="modal-overlay" (click)="closeActivity()">
        <div class="modal-shell" (click)="$event.stopPropagation()">
          <div class="modal-header">
            <div>
              @if (activity(); as act) {
                <h2>{{ act.agent.name }}</h2>
                <span class="sub">{{ act.agent.username }} · {{ act.agent.is_online ? 'Conectado ahora' : 'Desconectado' }}</span>
              } @else {
                <h2>Actividad del agente</h2>
              }
            </div>
            <button type="button" class="close-btn" (click)="closeActivity()">
              <span class="material-icons">close</span>
            </button>
          </div>

          @if (loadingActivity()) {
            <div class="state-box">
              <span class="material-icons spin">sync</span>
              <p>Cargando historial de actividad...</p>
            </div>
          } @else if (activity(); as act) {
            <div class="modal-body">
              <div class="mini-kpis">
                <div><label>Asignados</label><strong>{{ act.agent.assigned_tickets }}</strong></div>
                <div><label>Atendidos</label><strong>{{ act.agent.attended_tickets }}</strong></div>
                <div><label>Resueltos</label><strong>{{ act.agent.resolved_tickets }}</strong></div>
                <div><label>Reabiertos</label><strong class="pink-val">{{ act.agent.reopened_tickets }}</strong></div>
                <div><label>Enviadas</label><strong>{{ act.agent.transferred_out_tickets }}</strong></div>
                <div><label>Recibidas</label><strong>{{ act.agent.transferred_in_tickets }}</strong></div>
                <div><label>Promedio res.</label><strong>{{ formatDuration(act.agent.avg_resolution_seconds) }}</strong></div>
              </div>

              <h3>Tickets recientes ({{ act.recent_tickets.length }})</h3>
              @if (act.recent_tickets.length === 0) {
                <p class="muted">Sin tickets registrados en el período.</p>
              } @else {
                <div class="table-scroll">
                  <table class="data-table compact">
                    <thead>
                      <tr>
                        <th>ID</th>
                        <th>Título</th>
                        <th>Estado</th>
                        <th>Resolución</th>
                      </tr>
                    </thead>
                    <tbody>
                      @for (t of act.recent_tickets; track t.id) {
                        <tr>
                          <td>
                            <a class="ticket-link" [routerLink]="['/owner/tickets']" [queryParams]="{ ticketId: t.id }" (click)="closeActivity()">
                              {{ shortId(t.id) }}
                            </a>
                          </td>
                          <td>{{ t.title }}</td>
                          <td><span class="status-badge" [ngClass]="t.status">{{ getStatusLabel(t.status) }}</span></td>
                          <td>{{ formatDuration(t.resolution_seconds) }}</td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
              }

              <h3>Eventos recientes ({{ act.recent_events.length }})</h3>
              <div class="events-list">
                @for (ev of act.recent_events; track ev.id) {
                  <div class="event-item">
                    <span class="ev-date">{{ ev.created_at | date:'dd/MM/yy HH:mm' }}</span>
                    <div>
                      <strong>{{ getEventTypeLabel(ev.event_type) }}</strong>
                      @if (ev.from_agent && ev.to_agent) {
                        <span class="ev-extra"> ({{ ev.from_agent.name }} → {{ ev.to_agent.name }})</span>
                      }
                      @if (ev.reason) {
                        <div class="ev-extra">Motivo: "{{ ev.reason }}"</div>
                      }
                    </div>
                  </div>
                } @empty {
                  <p class="muted">Sin eventos registrados.</p>
                }
              </div>
            </div>
          }
        </div>
      </div>
    }
  `,
  styles: [`
    .page-container { display: flex; flex-direction: column; gap: 18px; }
    .page-header { display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 12px; }
    h1 { margin: 0; font-family: var(--font-heading, sans-serif); font-size: 24px; color: #1e293b; }
    .subtitle { margin: 4px 0 0; font-size: 13.5px; color: #64748b; }

    .header-actions { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .online-summary { display: inline-flex; align-items: center; gap: 8px; background: #fff; border: 1px solid #e2e8f0; border-radius: 999px; padding: 6px 14px; font-size: 12.5px; font-weight: 600; color: #334155; }

    .period-pills { display: inline-flex; background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 3px; gap: 2px; }
    .period-pills button { border: none; background: transparent; padding: 6px 12px; border-radius: 7px; font-size: 12.5px; font-weight: 600; color: #475569; cursor: pointer; }
    .period-pills button.active { background: #1e293b; color: #fff; }

    .table-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; overflow: hidden; }
    .table-scroll { overflow-x: auto; }
    .data-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .data-table th { text-align: left; padding: 12px 14px; background: #f8fafc; color: #475569; font-size: 11.5px; text-transform: uppercase; border-bottom: 1px solid #e2e8f0; white-space: nowrap; }
    .data-table td { padding: 12px 14px; border-bottom: 1px solid #f1f5f9; vertical-align: middle; }
    .center { text-align: center; }
    .nowrap { white-space: nowrap; }
    .muted { color: #94a3b8; font-size: 12.5px; }
    .green-num { color: #15803d; }
    .reopened-num { color: #94a3b8; font-weight: 600; }
    .reopened-num.has-value { display: inline-flex; min-width: 24px; justify-content: center; padding: 2px 8px; border-radius: 999px; background: #fce7f3; color: #9d174d; font-weight: 700; }
    .pink-val { color: #be185d !important; }

    .agent-cell { display: flex; flex-direction: column; gap: 2px; }
    .agent-cell span { font-size: 11.5px; color: #64748b; }
    .spec-chip { display: inline-block; width: fit-content; background: #f1f5f9; color: #334155 !important; padding: 1px 7px; border-radius: 5px; font-size: 10.5px !important; margin-top: 2px; }

    .presence-badge { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: #f1f5f9; color: #64748b; }
    .presence-badge.online { background: #dcfce7; color: #15803d; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #94a3b8; }
    .dot.online { background: #16a34a; box-shadow: 0 0 0 3px rgba(22, 163, 74, 0.2); }

    .btn-detail { border: 1px solid #cbd5e1; background: #fff; color: #0f172a; border-radius: 8px; padding: 6px 10px; font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap; }
    .btn-detail:hover { border-color: #0f766e; color: #0f766e; }

    .state-box { padding: 48px; display: flex; flex-direction: column; align-items: center; gap: 10px; color: #64748b; }
    .spin { animation: spin 1s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .error-banner { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; padding: 12px; border-radius: 10px; font-size: 13px; }

    .modal-overlay { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.55); backdrop-filter: blur(3px); z-index: 1500; display: flex; align-items: center; justify-content: center; padding: 16px; }
    .modal-shell { background: #fff; border-radius: 16px; width: 840px; max-width: 100%; max-height: 90vh; display: flex; flex-direction: column; overflow: hidden; }
    .modal-header { display: flex; justify-content: space-between; align-items: flex-start; padding: 18px 22px; border-bottom: 1px solid #e2e8f0; }
    .modal-header h2 { margin: 0; font-size: 19px; color: #0f172a; }
    .sub { font-size: 12.5px; color: #64748b; }
    .close-btn { border: none; background: transparent; cursor: pointer; color: #64748b; }
    .modal-body { padding: 20px 22px; overflow-y: auto; display: flex; flex-direction: column; gap: 16px; }
    .modal-body h3 { margin: 4px 0 0; font-size: 14.5px; color: #1e293b; }

    .mini-kpis { display: grid; grid-template-columns: repeat(auto-fill, minmax(115px, 1fr)); gap: 10px; }
    .mini-kpis > div { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px; }
    .mini-kpis label { font-size: 11px; color: #64748b; text-transform: uppercase; font-weight: 600; }
    .mini-kpis strong { font-size: 18px; color: #0f172a; }

    .status-badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; }
    .status-badge.abierto { background: #dcfce7; color: #166534; }
    .status-badge.en_progreso { background: #fef3c7; color: #92400e; }
    .status-badge.transferido { background: #dbeafe; color: #1e40af; }
    .status-badge.reabierto { background: #fce7f3; color: #9d174d; }
    .status-badge.resuelto { background: #e2e8f0; color: #334155; }
    .ticket-link { color: #0f766e; font-weight: 700; font-family: monospace; text-decoration: none; }

    .events-list { display: flex; flex-direction: column; gap: 8px; }
    .event-item { display: flex; gap: 12px; padding: 8px 12px; background: #f8fafc; border-radius: 8px; font-size: 13px; border-left: 3px solid #2563eb; }
    .ev-date { font-family: monospace; font-size: 11.5px; color: #64748b; white-space: nowrap; }
    .ev-extra { font-size: 12px; color: #475569; }
  `]
})
export class OwnerAgentsComponent implements OnInit {
  private readonly ownerService = inject(OwnerService);
  private readonly destroyRef = inject(DestroyRef);

  readonly formatDuration = formatDuration;
  readonly getStatusLabel = getStatusLabel;
  readonly getEventTypeLabel = getEventTypeLabel;
  readonly shortId = shortId;

  period = signal<NonNullable<PeriodQuery['period']>>('all');
  agents = signal<OwnerAgentMonitor[]>([]);
  loading = signal(false);
  errorMessage = signal<string | null>(null);

  onlineCount = computed(() => this.agents().filter(a => a.is_online).length);

  showActivityModal = signal(false);
  loadingActivity = signal(false);
  activity = signal<OwnerAgentActivityResponse | null>(null);

  ngOnInit(): void {
    this.loadAgents();
    interval(20000)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadAgents(true));
  }

  selectPeriod(p: NonNullable<PeriodQuery['period']>): void {
    this.period.set(p);
    this.loadAgents();
  }

  loadAgents(silent = false): void {
    if (!silent) this.loading.set(true);
    this.errorMessage.set(null);

    this.ownerService
      .listAgents({ period: this.period() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: data => {
          this.agents.set(data || []);
          this.loading.set(false);
        },
        error: err => {
          this.loading.set(false);
          this.errorMessage.set(err.error?.error || 'Error cargando monitoreo de agentes.');
        }
      });
  }

  openActivity(agentId: string): void {
    this.showActivityModal.set(true);
    this.loadingActivity.set(true);
    this.activity.set(null);

    this.ownerService
      .getAgentActivity(agentId, { period: this.period() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          this.activity.set(res);
          this.loadingActivity.set(false);
        },
        error: () => {
          this.loadingActivity.set(false);
          this.closeActivity();
        }
      });
  }

  closeActivity(): void {
    this.showActivityModal.set(false);
    this.activity.set(null);
  }
}