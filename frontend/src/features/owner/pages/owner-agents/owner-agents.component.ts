import {
  Component,
  DestroyRef,
  ElementRef,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  viewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { interval } from 'rxjs';
import { Chart, registerables } from 'chart.js';
import {
  HourlyActivityBucket,
  InactivityPeriod,
  OwnerAgentActivityResponse,
  OwnerAgentMonitor,
  OwnerService,
  PeriodQuery,
  TimeSlotActivityStat
} from '../../../../core/services/owner.service';
import { InstitutionOption, TicketService } from '../../../../core/services/ticket.service';
import {
  formatDuration,
  getEventTypeLabel,
  getStatusLabel,
  shortId
} from '../../owner-format.utils';

Chart.register(...registerables);

@Component({
  selector: 'app-owner-agents',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <div class="page-container">
      <div class="page-header">
        <div>
          <h1>Monitoreo de Agentes</h1>
          <p class="subtitle">Presencia real en línea, carga de trabajo y detalle de actividad por agente</p>
        </div>

        <div class="header-actions">
          <span class="online-summary">
            <span class="dot online"></span>
            {{ onlineCount() }} online · {{ filteredAgents().length - onlineCount() }} offline
          </span>

          <div class="period-pills">
            <button type="button" [class.active]="period() === 'all'" (click)="selectPeriod('all')">Histórico</button>
            <button type="button" [class.active]="period() === 'day'" (click)="selectPeriod('day')">Hoy</button>
            <button type="button" [class.active]="period() === 'week'" (click)="selectPeriod('week')">7 días</button>
            <button type="button" [class.active]="period() === 'month'" (click)="selectPeriod('month')">30 días</button>
          </div>
        </div>
      </div>

      <!-- Barra de filtros -->
      <div class="filters-card">
        <div class="search-field">
          <span class="material-icons">search</span>
          <input
            type="text"
            [ngModel]="searchTerm()"
            (ngModelChange)="searchTerm.set($event)"
            placeholder="Buscar agente por nombre o usuario..."
          />
        </div>

        <select
          [ngModel]="selectedAgentId()"
          (ngModelChange)="selectedAgentId.set($event)"
          aria-label="Filtrar por agente"
        >
          <option value="">Todos los agentes</option>
          @for (a of agents(); track a.id) {
            <option [value]="a.id">{{ a.name }}</option>
          }
        </select>

        <select
          [ngModel]="selectedSpecialty()"
          (ngModelChange)="selectedSpecialty.set($event)"
          aria-label="Filtrar por especialidad"
        >
          <option value="">Todas las especialidades</option>
          @for (spec of availableSpecialties(); track spec) {
            <option [value]="spec">{{ spec }}</option>
          }
          @if (hasAgentsWithoutSpecialty()) {
            <option value="__none__">Sin especialidad</option>
          }
        </select>

        <select
          [ngModel]="selectedInstitutionId()"
          (ngModelChange)="onInstitutionChange($event)"
          aria-label="Filtrar por establecimiento"
        >
          <option value="">Todos los establecimientos</option>
          @for (inst of institutions(); track inst.id) {
            <option [value]="inst.id">{{ inst.name }}</option>
          }
        </select>

        @if (hasActiveFilters()) {
          <button
            type="button"
            class="icon-filter-btn clear"
            (click)="resetFilters()"
            title="Limpiar filtros"
            aria-label="Limpiar filtros"
          >
            <span class="material-icons">filter_alt_off</span>
          </button>
        }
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
        } @else if (filteredAgents().length === 0) {
          <div class="state-box">
            <span class="material-icons">support_agent</span>
            <p>
              @if (hasActiveFilters()) {
                No se encontraron agentes que coincidan con los filtros seleccionados.
              } @else {
                No hay agentes registrados en el sistema.
              }
            </p>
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
                  <th class="center">Transf. env.</th>
                  <th class="center">Transf. rec.</th>
                  <th class="center">% Transf.</th>
                  <th>Tiempo prom. res.</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (a of filteredAgents(); track a.id) {
                  <tr class="clickable-row" (click)="openActivity(a.id)">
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
                    <td class="center">
                      <span
                        class="transfer-rate-pill"
                        [class.high]="getTransferRate(a) >= 30"
                        [class.medium]="getTransferRate(a) > 0 && getTransferRate(a) < 30"
                      >
                        {{ getTransferRate(a) | number:'1.0-1' }}%
                      </span>
                    </td>
                    <td class="nowrap">{{ formatDuration(a.avg_resolution_seconds) }}</td>
                    <td class="nowrap">
                      <button
                        type="button"
                        class="btn-activity"
                        (click)="$event.stopPropagation(); openActivity(a.id)"
                      >
                        <span class="material-icons">insights</span>
                        <span>Ver actividad</span>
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
            <div class="modal-title-block">
              @if (activity(); as act) {
                <div class="modal-title-row">
                  <h2>{{ act.agent.name }}</h2>
                  <span class="presence-badge" [class.online]="act.agent.is_online">
                    <span class="dot" [class.online]="act.agent.is_online"></span>
                    {{ act.agent.is_online ? 'Online' : 'Offline' }}
                  </span>
                  @if (act.agent.specialization) {
                    <span class="spec-chip header-spec">{{ act.agent.specialization }}</span>
                  }
                </div>
                <span class="sub">
                  {{ act.agent.username }}
                  @if (selectedInstitutionName()) {
                    · Filtrado por {{ selectedInstitutionName() }}
                  }
                </span>
              } @else {
                <h2>Actividad del agente</h2>
              }
            </div>
            <button type="button" class="close-btn" (click)="closeActivity()" aria-label="Cerrar">
              <span class="material-icons">close</span>
            </button>
          </div>

          @if (loadingActivity()) {
            <div class="state-box">
              <span class="material-icons spin">sync</span>
              <p>Cargando historial y métricas de actividad...</p>
            </div>
          } @else if (activity(); as act) {
            <div class="modal-body">
              <!-- Mini KPIs -->
              <div class="mini-kpis">
                <div><label>Asignados</label><strong>{{ act.agent.assigned_tickets }}</strong></div>
                <div><label>Atendidos</label><strong>{{ act.agent.attended_tickets }}</strong></div>
                <div><label>Resueltos</label><strong class="green-num">{{ act.agent.resolved_tickets }}</strong></div>
                <div><label>Reabiertos</label><strong class="pink-val">{{ act.agent.reopened_tickets }}</strong></div>
                <div><label>Enviadas</label><strong>{{ act.agent.transferred_out_tickets }}</strong></div>
                <div><label>Recibidas</label><strong>{{ act.agent.transferred_in_tickets }}</strong></div>
                <div>
                  <label>% Transf.</label>
                  <strong [class.amber-val]="getTransferRate(act.agent) >= 30">
                    {{ getTransferRate(act.agent) | number:'1.0-1' }}%
                  </strong>
                </div>
                <div><label>Promedio res.</label><strong>{{ formatDuration(act.agent.avg_resolution_seconds) }}</strong></div>
              </div>

              <!-- Visualización gráfica de desempeño + franja horaria -->
              <div class="charts-grid">
                <div class="analytics-card">
                  <div class="analytics-head">
                    <div>
                      <h4>Desempeño del agente</h4>
                      <span class="analytics-sub">
                        @if ((act.daily_performance?.length || 0) > 0) {
                          Evolución diaria de tickets atendidos, resueltos y transferidos
                        } @else {
                          Resumen comparativo de gestión en el período
                        }
                      </span>
                    </div>
                  </div>
                  <div class="chart-canvas-wrap">
                    <canvas #performanceChart></canvas>
                  </div>
                </div>

                <div class="analytics-card">
                  <div class="analytics-head">
                    <div>
                      <h4>Distribución de actividad por franja horaria</h4>
                      <span class="analytics-sub">Acciones reales por hora del día (hora local ART)</span>
                    </div>
                  </div>
                  <div class="chart-canvas-wrap">
                    <canvas #hourlyChart></canvas>
                  </div>
                  <div class="time-slots-row">
                    @for (slot of resolvedTimeSlots(); track slot.slot) {
                      <div class="slot-pill" [attr.data-slot]="$index">
                        <span class="slot-name">{{ slot.slot }}</span>
                        <span class="slot-val">{{ slot.count }} <small>({{ slot.percentage | number:'1.0-1' }}%)</small></span>
                      </div>
                    }
                  </div>
                </div>
              </div>

              <!-- Períodos de inactividad -->
              <div class="analytics-card">
                <div class="analytics-head">
                  <div>
                    <h4>Períodos de inactividad</h4>
                    <span class="analytics-sub">Intervalos sin actividad registrada de al menos 30 minutos</span>
                  </div>
                </div>

                <div class="inactivity-summary">
                  <div class="inact-stat">
                    <span class="inact-label">Inactividad actual</span>
                    <strong class="inact-value">
                      @if (act.agent.is_online && resolvedInactivity().currentIdle < 300) {
                        Activo ahora
                      } @else if (resolvedInactivity().currentIdle > 0) {
                        {{ formatDuration(resolvedInactivity().currentIdle) }}
                      } @else {
                        Sin datos
                      }
                    </strong>
                  </div>
                  <div class="inact-stat">
                    <span class="inact-label">Mayor período sin actividad</span>
                    <strong class="inact-value">
                      {{ resolvedInactivity().longestGap > 0 ? formatDuration(resolvedInactivity().longestGap) : '—' }}
                    </strong>
                  </div>
                  <div class="inact-stat">
                    <span class="inact-label">Períodos detectados (≥ 30 min)</span>
                    <strong class="inact-value">{{ resolvedInactivity().periods.length }}</strong>
                  </div>
                </div>

                @if (resolvedInactivity().periods.length === 0) {
                  <p class="muted empty-inact">No se detectaron períodos de inactividad mayores a 30 minutos en el rango seleccionado.</p>
                } @else {
                  <div class="inactivity-list">
                    @for (p of resolvedInactivity().periods; track p.start_at + '_' + p.end_at) {
                      <div class="inactivity-item" [class.current]="p.is_current">
                        <div class="inact-range">
                          <span class="material-icons">schedule</span>
                          <span>
                            {{ p.start_at | date:'dd/MM/yyyy HH:mm' }}
                            <span class="arrow">→</span>
                            @if (p.is_current) {
                              Ahora
                            } @else {
                              {{ p.end_at | date:'dd/MM/yyyy HH:mm' }}
                            }
                          </span>
                          @if (p.is_current) {
                            <span class="current-tag">En curso</span>
                          }
                        </div>
                        <strong class="inact-duration">{{ formatDuration(p.duration_seconds) }}</strong>
                      </div>
                    }
                  </div>
                }
              </div>

              <!-- Sección desplegable: Tickets recientes -->
              <div class="accordion-card">
                <button
                  type="button"
                  class="accordion-header"
                  (click)="ticketsExpanded.set(!ticketsExpanded())"
                  [attr.aria-expanded]="ticketsExpanded()"
                >
                  <div class="accordion-title">
                    <span class="material-icons">confirmation_number</span>
                    <span>Tickets recientes</span>
                    <span class="count-pill">{{ act.recent_tickets.length }}</span>
                  </div>
                  <div class="accordion-toggle">
                    <span>{{ ticketsExpanded() ? 'Contraer' : 'Desplegar' }}</span>
                    <span class="material-icons chevron" [class.open]="ticketsExpanded()">expand_more</span>
                  </div>
                </button>

                @if (ticketsExpanded()) {
                  <div class="accordion-body">
                    @if (act.recent_tickets.length === 0) {
                      <p class="muted">Sin tickets registrados en el período.</p>
                    } @else {
                      <div class="table-scroll section-scroll">
                        <table class="data-table compact">
                          <thead>
                            <tr>
                              <th>ID</th>
                              <th>Título</th>
                              <th>Establecimiento</th>
                              <th>Estado</th>
                              <th>Resolución</th>
                            </tr>
                          </thead>
                          <tbody>
                            @for (t of act.recent_tickets; track t.id) {
                              <tr>
                                <td class="nowrap">
                                  <a class="ticket-link" [routerLink]="['/owner/tickets']" [queryParams]="{ ticketId: t.id }" (click)="closeActivity()">
                                    {{ shortId(t.id) }}
                                  </a>
                                </td>
                                <td>{{ t.title }}</td>
                                <td class="sub">{{ t.institution || '—' }}</td>
                                <td><span class="status-badge" [ngClass]="t.status">{{ getStatusLabel(t.status) }}</span></td>
                                <td class="nowrap">{{ formatDuration(t.resolution_seconds) }}</td>
                              </tr>
                            }
                          </tbody>
                        </table>
                      </div>
                    }
                  </div>
                }
              </div>

              <!-- Sección desplegable: Eventos recientes -->
              <div class="accordion-card">
                <button
                  type="button"
                  class="accordion-header"
                  (click)="eventsExpanded.set(!eventsExpanded())"
                  [attr.aria-expanded]="eventsExpanded()"
                >
                  <div class="accordion-title">
                    <span class="material-icons">history</span>
                    <span>Eventos recientes</span>
                    <span class="count-pill">{{ act.recent_events.length }}</span>
                  </div>
                  <div class="accordion-toggle">
                    <span>{{ eventsExpanded() ? 'Contraer' : 'Desplegar' }}</span>
                    <span class="material-icons chevron" [class.open]="eventsExpanded()">expand_more</span>
                  </div>
                </button>

                @if (eventsExpanded()) {
                  <div class="accordion-body">
                    <div class="events-list section-scroll">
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
        </div>
      </div>
    }
  `,
  styles: [`
    .page-container { display: flex; flex-direction: column; gap: 16px; }
    .page-header { display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 12px; }
    h1 { margin: 0; font-family: var(--font-heading, sans-serif); font-size: 24px; color: #1e293b; }
    .subtitle { margin: 4px 0 0; font-size: 13.5px; color: #64748b; }

    .header-actions { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .online-summary { display: inline-flex; align-items: center; gap: 8px; background: #fff; border: 1px solid #e2e8f0; border-radius: 999px; padding: 6px 14px; font-size: 12.5px; font-weight: 600; color: #334155; }

    .period-pills { display: inline-flex; background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 3px; gap: 2px; }
    .period-pills button { border: none; background: transparent; padding: 6px 12px; border-radius: 7px; font-size: 12.5px; font-weight: 600; color: #475569; cursor: pointer; }
    .period-pills button.active { background: #1e293b; color: #fff; }

    /* Barra de filtros */
    .filters-card {
      background: #fff;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      padding: 12px 14px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
    }
    .search-field {
      flex: 1 1 220px;
      display: flex;
      align-items: center;
      gap: 8px;
      border: 1px solid #cbd5e1;
      border-radius: 9px;
      padding: 0 10px;
      background: #fff;
      height: 38px;
    }
    .search-field .material-icons { font-size: 18px; color: #64748b; }
    .search-field input { border: none; outline: none; width: 100%; font-size: 13px; color: #0f172a; background: transparent; }
    .filters-card select {
      height: 38px;
      border: 1px solid #cbd5e1;
      border-radius: 9px;
      padding: 0 10px;
      font-size: 13px;
      color: #0f172a;
      background: #fff;
      min-width: 175px;
      max-width: 240px;
      cursor: pointer;
    }
    .icon-filter-btn {
      width: 36px;
      height: 36px;
      border-radius: 9px;
      border: 1px solid #cbd5e1;
      background: #fff;
      color: #475569;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .icon-filter-btn:hover { border-color: #ef4444; color: #dc2626; background: #fef2f2; }
    .icon-filter-btn .material-icons { font-size: 18px; }

    .table-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; overflow: hidden; }
    .table-scroll { overflow-x: auto; }
    .data-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .data-table th { text-align: left; padding: 12px 14px; background: #f8fafc; color: #475569; font-size: 11.5px; text-transform: uppercase; border-bottom: 1px solid #e2e8f0; white-space: nowrap; }
    .data-table td { padding: 12px 14px; border-bottom: 1px solid #f1f5f9; vertical-align: middle; }
    .data-table.compact td, .data-table.compact th { padding: 9px 12px; }
    .clickable-row { cursor: pointer; transition: background-color 0.15s ease; }
    .clickable-row:hover { background: #f8fafc; }
    .center { text-align: center; }
    .nowrap { white-space: nowrap; }
    .muted { color: #94a3b8; font-size: 12.5px; }
    .green-num { color: #15803d; }
    .amber-val { color: #b45309 !important; }
    .reopened-num { color: #94a3b8; font-weight: 600; }
    .reopened-num.has-value { display: inline-flex; min-width: 24px; justify-content: center; padding: 2px 8px; border-radius: 999px; background: #fce7f3; color: #9d174d; font-weight: 700; }
    .pink-val { color: #be185d !important; }

    .transfer-rate-pill {
      display: inline-flex;
      min-width: 48px;
      justify-content: center;
      padding: 3px 8px;
      border-radius: 999px;
      font-size: 11.5px;
      font-weight: 700;
      background: #f1f5f9;
      color: #64748b;
    }
    .transfer-rate-pill.medium { background: #dbeafe; color: #1d4ed8; }
    .transfer-rate-pill.high { background: #fef3c7; color: #b45309; }

    .agent-cell { display: flex; flex-direction: column; gap: 2px; }
    .agent-cell span { font-size: 11.5px; color: #64748b; }
    .spec-chip { display: inline-block; width: fit-content; background: #f1f5f9; color: #334155 !important; padding: 1px 7px; border-radius: 5px; font-size: 10.5px !important; margin-top: 2px; font-weight: 600; }
    .header-spec { margin-top: 0; padding: 3px 8px; font-size: 11px !important; }

    .presence-badge { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: #f1f5f9; color: #64748b; }
    .presence-badge.online { background: #dcfce7; color: #15803d; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #94a3b8; }
    .dot.online { background: #16a34a; box-shadow: 0 0 0 3px rgba(22, 163, 74, 0.2); }

    /* Botón Ver actividad mejorado */
    .btn-activity {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      border: 1px solid #99f6e4;
      background: #f0fdfa;
      color: #0f766e;
      border-radius: 9px;
      padding: 6px 12px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
      white-space: nowrap;
      transition: all 0.16s ease;
    }
    .btn-activity .material-icons { font-size: 16px; }
    .btn-activity:hover {
      background: #0f766e;
      border-color: #0f766e;
      color: #fff;
      box-shadow: 0 3px 10px rgba(15, 118, 110, 0.22);
      transform: translateY(-1px);
    }

    .state-box { padding: 48px; display: flex; flex-direction: column; align-items: center; gap: 10px; color: #64748b; }
    .spin { animation: spin 1s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .error-banner { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; padding: 12px; border-radius: 10px; font-size: 13px; }

    /* Modal de actividad */
    .modal-overlay { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.55); backdrop-filter: blur(3px); z-index: 1500; display: flex; align-items: center; justify-content: center; padding: 16px; }
    .modal-shell { background: #fff; border-radius: 16px; width: 980px; max-width: 96vw; max-height: 92vh; display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 24px 50px rgba(15, 23, 42, 0.24); }
    .modal-header { display: flex; justify-content: space-between; align-items: flex-start; padding: 18px 22px; border-bottom: 1px solid #e2e8f0; background: #fff; }
    .modal-title-block { display: flex; flex-direction: column; gap: 4px; }
    .modal-title-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .modal-header h2 { margin: 0; font-size: 19px; color: #0f172a; }
    .sub { font-size: 12.5px; color: #64748b; }
    .close-btn { border: none; background: transparent; cursor: pointer; color: #64748b; padding: 4px; border-radius: 8px; display: inline-flex; }
    .close-btn:hover { background: #f1f5f9; color: #0f172a; }
    .modal-body { padding: 20px 22px; overflow-y: auto; display: flex; flex-direction: column; gap: 16px; background: #f8fafc; }

    .mini-kpis { display: grid; grid-template-columns: repeat(auto-fill, minmax(105px, 1fr)); gap: 10px; }
    .mini-kpis > div { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px; }
    .mini-kpis label { font-size: 10.5px; color: #64748b; text-transform: uppercase; font-weight: 700; }
    .mini-kpis strong { font-size: 17px; color: #0f172a; }

    /* Gráficos */
    .charts-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(380px, 1fr)); gap: 14px; }
    .analytics-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px 16px; display: flex; flex-direction: column; gap: 12px; }
    .analytics-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
    .analytics-head h4 { margin: 0; font-size: 14px; color: #0f172a; font-weight: 700; }
    .analytics-sub { font-size: 11.5px; color: #64748b; }
    .chart-canvas-wrap { position: relative; height: 210px; width: 100%; }

    .time-slots-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    .slot-pill {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 6px 10px;
      border-radius: 8px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-left: 3px solid #64748b;
      font-size: 11.5px;
    }
    .slot-pill[data-slot="0"] { border-left-color: #6366f1; }
    .slot-pill[data-slot="1"] { border-left-color: #129b6f; }
    .slot-pill[data-slot="2"] { border-left-color: #e07b24; }
    .slot-pill[data-slot="3"] { border-left-color: #1d5fa7; }
    .slot-name { color: #475569; font-weight: 600; }
    .slot-val { color: #0f172a; font-weight: 700; }
    .slot-val small { color: #64748b; font-weight: 500; }

    /* Inactividad */
    .inactivity-summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; }
    .inact-stat { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 9px; padding: 9px 12px; display: flex; flex-direction: column; gap: 3px; }
    .inact-label { font-size: 11px; color: #64748b; font-weight: 600; }
    .inact-value { font-size: 15px; color: #0f172a; }
    .empty-inact { margin: 0; }
    .inactivity-list { display: flex; flex-direction: column; gap: 6px; max-height: 190px; overflow-y: auto; }
    .inactivity-item {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      padding: 8px 12px;
      border-radius: 8px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      font-size: 12.5px;
    }
    .inactivity-item.current { background: #fffbeb; border-color: #fde68a; }
    .inact-range { display: inline-flex; align-items: center; gap: 6px; color: #334155; flex-wrap: wrap; }
    .inact-range .material-icons { font-size: 16px; color: #64748b; }
    .inact-range .arrow { color: #94a3b8; margin: 0 3px; }
    .current-tag { background: #fef3c7; color: #b45309; padding: 1px 7px; border-radius: 999px; font-size: 10.5px; font-weight: 700; }
    .inact-duration { color: #0f172a; font-family: monospace; font-size: 12.5px; white-space: nowrap; }

    /* Acordeones contraíbles */
    .accordion-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; }
    .accordion-header {
      width: 100%;
      border: none;
      background: #fff;
      padding: 13px 16px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      cursor: pointer;
      transition: background-color 0.15s ease;
    }
    .accordion-header:hover { background: #f8fafc; }
    .accordion-title { display: inline-flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 700; color: #1e293b; }
    .accordion-title .material-icons { font-size: 19px; color: #0f766e; }
    .count-pill { background: #e2e8f0; color: #334155; font-size: 11.5px; font-weight: 700; padding: 2px 8px; border-radius: 999px; }
    .accordion-toggle { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 600; color: #64748b; }
    .chevron { font-size: 20px; transition: transform 0.2s ease; }
    .chevron.open { transform: rotate(180deg); }
    .accordion-body { padding: 0 16px 16px; border-top: 1px solid #f1f5f9; }
    .section-scroll { max-height: 290px; overflow-y: auto; margin-top: 10px; }

    .status-badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; }
    .status-badge.abierto { background: #dcfce7; color: #166534; }
    .status-badge.en_progreso { background: #fef3c7; color: #92400e; }
    .status-badge.transferido { background: #dbeafe; color: #1e40af; }
    .status-badge.reabierto { background: #fce7f3; color: #9d174d; }
    .status-badge.resuelto { background: #e2e8f0; color: #334155; }
    .ticket-link { color: #0f766e; font-weight: 700; font-family: monospace; text-decoration: none; }
    .ticket-link:hover { text-decoration: underline; }

    .events-list { display: flex; flex-direction: column; gap: 8px; }
    .event-item { display: flex; gap: 12px; padding: 8px 12px; background: #f8fafc; border-radius: 8px; font-size: 13px; border-left: 3px solid #2563eb; }
    .ev-date { font-family: monospace; font-size: 11.5px; color: #64748b; white-space: nowrap; }
    .ev-extra { font-size: 12px; color: #475569; }
  `]
})
export class OwnerAgentsComponent implements OnInit, OnDestroy {
  private readonly ownerService = inject(OwnerService);
  private readonly ticketService = inject(TicketService);
  private readonly destroyRef = inject(DestroyRef);

  readonly formatDuration = formatDuration;
  readonly getStatusLabel = getStatusLabel;
  readonly getEventTypeLabel = getEventTypeLabel;
  readonly shortId = shortId;

  readonly performanceChartRef = viewChild<ElementRef<HTMLCanvasElement>>('performanceChart');
  readonly hourlyChartRef = viewChild<ElementRef<HTMLCanvasElement>>('hourlyChart');

  private perfChart: Chart | null = null;
  private hourlyChart: Chart | null = null;

  period = signal<NonNullable<PeriodQuery['period']>>('all');
  agents = signal<OwnerAgentMonitor[]>([]);
  institutions = signal<InstitutionOption[]>([]);
  loading = signal(false);
  errorMessage = signal<string | null>(null);

  // Filtros
  searchTerm = signal('');
  selectedAgentId = signal('');
  selectedSpecialty = signal('');
  selectedInstitutionId = signal('');

  availableSpecialties = computed(() => {
    const set = new Set<string>();
    for (const a of this.agents()) {
      const spec = (a.specialization || '').trim();
      if (spec) set.add(spec);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  });

  hasAgentsWithoutSpecialty = computed(() =>
    this.agents().some(a => !(a.specialization || '').trim())
  );

  selectedInstitutionName = computed(() => {
    const id = this.selectedInstitutionId();
    if (!id) return '';
    return this.institutions().find(i => i.id === id)?.name || '';
  });

  hasActiveFilters = computed(
    () =>
      !!this.searchTerm().trim() ||
      !!this.selectedAgentId() ||
      !!this.selectedSpecialty() ||
      !!this.selectedInstitutionId()
  );

  filteredAgents = computed(() => {
    const term = this.searchTerm().trim().toLowerCase();
    const agentId = this.selectedAgentId();
    const spec = this.selectedSpecialty();

    return this.agents().filter(a => {
      if (agentId && a.id !== agentId) return false;
      if (spec === '__none__' && (a.specialization || '').trim() !== '') return false;
      if (spec && spec !== '__none__' && (a.specialization || '').trim() !== spec) return false;
      if (term) {
        const hay = `${a.name} ${a.username} ${a.specialization || ''}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  });

  onlineCount = computed(() => this.filteredAgents().filter(a => a.is_online).length);

  // Modal de actividad
  showActivityModal = signal(false);
  loadingActivity = signal(false);
  activity = signal<OwnerAgentActivityResponse | null>(null);

  // Acordeones contraíbles
  ticketsExpanded = signal(true);
  eventsExpanded = signal(false);

  // Analítica con fallback si el backend todavía no devolvió los campos nuevos
  resolvedHourly = computed<HourlyActivityBucket[]>(() => {
    const act = this.activity();
    if (!act) return [];
    if (act.hourly_distribution && act.hourly_distribution.length === 24) {
      return act.hourly_distribution;
    }
    const counts = new Array<number>(24).fill(0);
    for (const ev of act.recent_events || []) {
      const dt = new Date(ev.created_at);
      if (!isNaN(dt.getTime())) {
        counts[dt.getHours()]++;
      }
    }
    return counts.map((count, hour) => ({
      hour,
      label: `${String(hour).padStart(2, '0')}:00`,
      count
    }));
  });

  resolvedTimeSlots = computed<TimeSlotActivityStat[]>(() => {
    const act = this.activity();
    if (!act) return [];
    if (act.time_slots && act.time_slots.length === 4) {
      return act.time_slots;
    }
    const hourly = this.resolvedHourly();
    const slotCounts = [0, 0, 0, 0];
    let total = 0;
    for (const b of hourly) {
      total += b.count;
      if (b.hour < 6) slotCounts[0] += b.count;
      else if (b.hour < 12) slotCounts[1] += b.count;
      else if (b.hour < 18) slotCounts[2] += b.count;
      else slotCounts[3] += b.count;
    }
    const labels = [
      'Madrugada (00-06)',
      'Mañana (06-12)',
      'Tarde (12-18)',
      'Noche (18-24)'
    ];
    return labels.map((slot, i) => ({
      slot,
      count: slotCounts[i],
      percentage: total > 0 ? Math.round((slotCounts[i] / total) * 1000) / 10 : 0
    }));
  });

  resolvedInactivity = computed(() => {
    const act = this.activity();
    if (!act) {
      return { periods: [] as InactivityPeriod[], currentIdle: 0, longestGap: 0 };
    }
    if (act.inactivity_periods !== undefined) {
      return {
        periods: act.inactivity_periods || [],
        currentIdle: act.current_idle_seconds || 0,
        longestGap: act.longest_gap_seconds || 0
      };
    }

    // Fallback cliente a partir de recent_events + last_activity_at
    const timestamps = (act.recent_events || [])
      .map(e => new Date(e.created_at).getTime())
      .filter(ms => !isNaN(ms))
      .sort((a, b) => a - b);
    const periods: InactivityPeriod[] = [];
    let longestGap = 0;
    for (let i = 1; i < timestamps.length; i++) {
      const gap = Math.floor((timestamps[i] - timestamps[i - 1]) / 1000);
      if (gap >= 1800) {
        periods.push({
          start_at: new Date(timestamps[i - 1]).toISOString(),
          end_at: new Date(timestamps[i]).toISOString(),
          duration_seconds: gap
        });
        if (gap > longestGap) longestGap = gap;
      }
    }
    const lastTs = Math.max(
      timestamps.length > 0 ? timestamps[timestamps.length - 1] : 0,
      act.agent.last_activity_at ? new Date(act.agent.last_activity_at).getTime() : 0
    );
    const now = Date.now();
    const currentIdle = lastTs > 0 && now > lastTs ? Math.floor((now - lastTs) / 1000) : 0;
    if (currentIdle >= 1800) {
      periods.unshift({
        start_at: new Date(lastTs).toISOString(),
        end_at: new Date(now).toISOString(),
        duration_seconds: currentIdle,
        is_current: true
      });
      if (currentIdle > longestGap) longestGap = currentIdle;
    }
    return { periods: periods.slice(0, 15), currentIdle, longestGap };
  });

  constructor() {
    effect(() => {
      const act = this.activity();
      const perfCanvas = this.performanceChartRef()?.nativeElement;
      const hourlyCanvas = this.hourlyChartRef()?.nativeElement;

      if (!act || !this.showActivityModal()) {
        this.destroyCharts();
        return;
      }
      if (perfCanvas) {
        this.renderPerformanceChart(perfCanvas, act);
      }
      if (hourlyCanvas) {
        this.renderHourlyChart(hourlyCanvas, this.resolvedHourly());
      }
    });
  }

  ngOnInit(): void {
    this.loadInstitutions();
    this.loadAgents();
    interval(20000)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadAgents(true));
  }

  ngOnDestroy(): void {
    this.destroyCharts();
  }

  getTransferRate(a: OwnerAgentMonitor): number {
    if (typeof a.transfer_rate === 'number') {
      return a.transfer_rate;
    }
    if (!a.attended_tickets || !a.transferred_out_tickets) return 0;
    const pct = Math.round((a.transferred_out_tickets / a.attended_tickets) * 1000) / 10;
    return Math.min(100, pct);
  }

  selectPeriod(p: NonNullable<PeriodQuery['period']>): void {
    this.period.set(p);
    this.loadAgents();
  }

  onInstitutionChange(instId: string): void {
    this.selectedInstitutionId.set(instId);
    this.loadAgents();
  }

  resetFilters(): void {
    const hadInst = !!this.selectedInstitutionId();
    this.searchTerm.set('');
    this.selectedAgentId.set('');
    this.selectedSpecialty.set('');
    this.selectedInstitutionId.set('');
    if (hadInst) {
      this.loadAgents();
    }
  }

  private loadInstitutions(): void {
    this.ticketService
      .getInstitutions()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: list => {
          const sorted = [...(list || [])].sort((a, b) => a.name.localeCompare(b.name, 'es'));
          this.institutions.set(sorted);
        },
        error: () => {
          this.institutions.set([]);
        }
      });
  }

  loadAgents(silent = false): void {
    if (!silent) this.loading.set(true);
    this.errorMessage.set(null);

    this.ownerService
      .listAgents({
        period: this.period(),
        institution: this.selectedInstitutionId() || undefined
      })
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
    this.ticketsExpanded.set(true);
    this.eventsExpanded.set(false);

    this.ownerService
      .getAgentActivity(agentId, {
        period: this.period(),
        institution: this.selectedInstitutionId() || undefined
      })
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
    this.destroyCharts();
    this.showActivityModal.set(false);
    this.activity.set(null);
  }

  private destroyCharts(): void {
    if (this.perfChart) {
      this.perfChart.destroy();
      this.perfChart = null;
    }
    if (this.hourlyChart) {
      this.hourlyChart.destroy();
      this.hourlyChart = null;
    }
  }

  private renderPerformanceChart(canvas: HTMLCanvasElement, act: OwnerAgentActivityResponse): void {
    if (this.perfChart) {
      this.perfChart.destroy();
      this.perfChart = null;
    }

    const daily = act.daily_performance || [];
    if (daily.length > 0) {
      const labels = daily.map(d => {
        const parts = d.date.split('-');
        return parts.length === 3 ? `${parts[2]}/${parts[1]}` : d.date;
      });
      this.perfChart = new Chart(canvas, {
        type: 'bar',
        data: {
          labels,
          datasets: [
            {
              label: 'Atendidos',
              data: daily.map(d => d.attended),
              backgroundColor: '#2563eb',
              borderRadius: 4,
              maxBarThickness: 18
            },
            {
              label: 'Resueltos',
              data: daily.map(d => d.resolved),
              backgroundColor: '#129b6f',
              borderRadius: 4,
              maxBarThickness: 18
            },
            {
              label: 'Transferidos',
              data: daily.map(d => d.transferred_out),
              backgroundColor: '#e07b24',
              borderRadius: 4,
              maxBarThickness: 18
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: {
              position: 'bottom',
              labels: { boxWidth: 10, usePointStyle: true, font: { size: 11 } }
            }
          },
          scales: {
            y: { beginAtZero: true, ticks: { precision: 0 } },
            x: { grid: { display: false } }
          }
        }
      });
      return;
    }

    // Fallback: barras resumen de desempeño del período
    const a = act.agent;
    this.perfChart = new Chart(canvas, {
      type: 'bar',
      data: {
        labels: ['Asignados', 'Atendidos', 'Resueltos', 'Reabiertos', 'Transf. env.', 'Transf. rec.'],
        datasets: [
          {
            label: 'Tickets',
            data: [
              a.assigned_tickets,
              a.attended_tickets,
              a.resolved_tickets,
              a.reopened_tickets,
              a.transferred_out_tickets,
              a.transferred_in_tickets
            ],
            backgroundColor: ['#64748b', '#2563eb', '#129b6f', '#be185d', '#e07b24', '#0891b2'],
            borderRadius: 6,
            maxBarThickness: 28
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          y: { beginAtZero: true, ticks: { precision: 0 } },
          x: { grid: { display: false } }
        }
      }
    });
  }

  private renderHourlyChart(canvas: HTMLCanvasElement, hourly: HourlyActivityBucket[]): void {
    if (this.hourlyChart) {
      this.hourlyChart.destroy();
      this.hourlyChart = null;
    }

    const colors = hourly.map(b => {
      if (b.hour < 6) return '#6366f1';
      if (b.hour < 12) return '#129b6f';
      if (b.hour < 18) return '#e07b24';
      return '#1d5fa7';
    });

    this.hourlyChart = new Chart(canvas, {
      type: 'bar',
      data: {
        labels: hourly.map(b => `${String(b.hour).padStart(2, '0')}h`),
        datasets: [
          {
            label: 'Acciones',
            data: hourly.map(b => b.count),
            backgroundColor: colors,
            borderRadius: 4,
            maxBarThickness: 16
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: items => {
                const idx = items[0]?.dataIndex ?? 0;
                const h = hourly[idx];
                return h ? `Franja ${h.label}` : '';
              }
            }
          }
        },
        scales: {
          y: { beginAtZero: true, ticks: { precision: 0 } },
          x: {
            grid: { display: false },
            ticks: { font: { size: 10 }, maxRotation: 0, autoSkip: true, maxTicksLimit: 12 }
          }
        }
      }
    });
  }
}
