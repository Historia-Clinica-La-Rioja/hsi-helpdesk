import { Component, DestroyRef, ElementRef, OnDestroy, OnInit, effect, inject, signal, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Chart, registerables } from 'chart.js';
import {
  DailyStatusCount,
  OwnerService,
  OwnerTicketDetail,
  OwnerTicketSummary
} from '../../../../core/services/owner.service';
import { TagOption, TicketService } from '../../../../core/services/ticket.service';
import {
  formatDuration,
  getEventTypeLabel,
  getStatusLabel,
  shortId
} from '../../owner-format.utils';

Chart.register(...registerables);

interface StackedStatusSeries {
  key: keyof Omit<DailyStatusCount, 'date'>;
  label: string;
  color: string;
}

const STACKED_STATUS_SERIES: StackedStatusSeries[] = [
  { key: 'resuelto', label: 'Resuelto', color: '#129b6f' },
  { key: 'transferido', label: 'Transferido', color: '#e07b24' },
  { key: 'reabierto', label: 'Reabierto', color: '#c0392b' },
  { key: 'en_progreso', label: 'En progreso', color: '#1d5fa7' },
  { key: 'abierto', label: 'Abierto', color: '#8b8b8b' }
];

@Component({
  selector: 'app-owner-tickets',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="page-container">
      <div class="page-header">
        <div>
          <h1>Gestión y Supervisión de Tickets</h1>
          <p class="subtitle">Control completo de tickets, tiempos de resolución, agentes participantes y conversaciones</p>
        </div>
        <div class="header-right-stack">
          <span class="total-pill">Total encontrados: {{ total() }}</span>
          <div class="filter-icon-actions">
            <button
              type="button"
              class="icon-filter-btn clear"
              (click)="resetFilters()"
              title="Limpiar filtros"
              aria-label="Limpiar filtros"
            >
              <span class="material-icons">filter_alt_off</span>
            </button>
          </div>
        </div>
      </div>

      <!-- Barra de filtros -->
      <div class="filters-card">
        <div class="search-field">
          <span class="material-icons">search</span>
          <input
            type="text"
            [(ngModel)]="search"
            (keyup.enter)="applyFilters()"
            placeholder="Buscar por ID, título, usuario, agente o institución..."
          />
        </div>

        <select [(ngModel)]="status" (change)="applyFilters()">
          <option value="">Todos los estados</option>
          <option value="abierto">Abierto</option>
          <option value="en_progreso">En progreso</option>
          <option value="transferido">Transferido</option>
          <option value="reabierto">Reabierto</option>
          <option value="resuelto">Resuelto</option>
        </select>

        <select [(ngModel)]="tag" (change)="applyFilters()" aria-label="Filtrar por etiqueta">
          <option value="">Todas las etiquetas</option>
          @for (tg of availableTags(); track tg.id) {
            <option [value]="tg.name">{{ tg.name }}</option>
          }
          <option value="__none__">Sin etiqueta</option>
        </select>

        <label class="toggle-chip" [class.active]="unanswered">
          <input type="checkbox" [(ngModel)]="unanswered" (change)="applyFilters()" />
          <span>Sin respuesta</span>
        </label>

        <label class="toggle-chip" [class.active]="unassigned">
          <input type="checkbox" [(ngModel)]="unassigned" (change)="applyFilters()" />
          <span>Sin asignar</span>
        </label>

        <input type="date" [(ngModel)]="fromDate" (change)="applyFilters()" title="Desde" />
        <input type="date" [(ngModel)]="toDate" (change)="applyFilters()" title="Hasta" />
      </div>

      @if (errorMessage()) {
        <div class="error-banner">{{ errorMessage() }}</div>
      }

      <!-- Tabla paginada -->
      <div class="table-card">
        @if (loading()) {
          <div class="state-box">
            <span class="material-icons spin">sync</span>
            <p>Cargando tickets...</p>
          </div>
        } @else if (tickets().length === 0) {
          <div class="state-box">
            <span class="material-icons">inbox</span>
            <p>No se encontraron tickets con los filtros seleccionados.</p>
          </div>
        } @else {
          <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>ID / Solicitud</th>
                  <th>Etiquetas</th>
                  <th>Usuario</th>
                  <th>Creación</th>
                  <th>Estado</th>
                  <th>Agente asignado</th>
                  <th>Resuelto por</th>
                  <th>Resolución</th>
                  <th>Transf.</th>
                  <th>Participantes</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (t of tickets(); track t.id) {
                  <tr>
                    <td>
                      <div class="ticket-main-cell">
                        <span class="code-badge" [title]="t.id">{{ shortId(t.id) }}</span>
                        <span class="ticket-title">{{ t.title }}</span>
                        <span class="inst-tag">{{ t.institution || 'Sin institución' }}</span>
                      </div>
                    </td>
                    <td>
                      <div class="tags-list">
                        @for (tg of t.tags; track tg) {
                          <button
                            type="button"
                            class="ticket-tag-chip"
                            (click)="filterByTag(tg)"
                            [title]="'Filtrar por etiqueta: ' + tg"
                          >
                            {{ tg }}
                          </button>
                        } @empty {
                          <span class="muted">Sin etiqueta</span>
                        }
                      </div>
                    </td>
                    <td>
                      <div class="person-cell">
                        <strong>{{ t.creator_name }}</strong>
                        <span>{{ t.creator_username }}</span>
                      </div>
                    </td>
                    <td class="nowrap">{{ t.created_at | date:'dd/MM/yy HH:mm' }}</td>
                    <td>
                      <div class="status-stack">
                        <span class="status-badge" [ngClass]="t.status">{{ getStatusLabel(t.status) }}</span>
                        @if (t.reopened_at) {
                          <span class="mini-reopened" [title]="'Reabierto el ' + (t.reopened_at | date:'dd/MM/yyyy HH:mm')">
                            Reabierto {{ t.reopened_at | date:'dd/MM HH:mm' }}
                          </span>
                        }
                        @if (!t.has_agent_response && t.status !== 'resuelto') {
                          <span class="mini-warn">Sin respuesta</span>
                        }
                      </div>
                    </td>
                    <td>
                      @if (t.assigned_agent) {
                        <span>{{ t.assigned_agent.name }}</span>
                      } @else {
                        <span class="muted">Sin asignar</span>
                      }
                    </td>
                    <td>
                      @if (t.resolved_by_agent) {
                        <strong>{{ t.resolved_by_agent.name }}</strong>
                        @if (t.resolved_at) {
                          <div class="sub-date">{{ t.resolved_at | date:'dd/MM/yy HH:mm' }}</div>
                        }
                      } @else {
                        <span class="muted">—</span>
                      }
                    </td>
                    <td class="nowrap">{{ formatDuration(t.resolution_seconds) }}</td>
                    <td class="center">
                      <span class="transfer-pill" [class.high]="t.transfer_count >= 2">
                        {{ t.transfer_count }}
                      </span>
                    </td>
                    <td>
                      <div class="participants-list">
                        @for (p of t.participating_agents; track p.id) {
                          <span class="participant-chip">{{ p.name }}</span>
                        } @empty {
                          <span class="muted">—</span>
                        }
                      </div>
                    </td>
                    <td>
                      <button type="button" class="btn-detail" (click)="openDetail(t.id)">
                        Ver detalle
                      </button>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>

          <div class="pagination-bar">
            <span>Página {{ page() }} de {{ totalPages() }} ({{ total() }} tickets)</span>
            <div class="pagination-btns">
              <button type="button" [disabled]="page() <= 1" (click)="goToPage(page() - 1)">Anterior</button>
              <button type="button" [disabled]="page() >= totalPages()" (click)="goToPage(page() + 1)">Siguiente</button>
            </div>
          </div>
        }
      </div>

      <!-- Estadística: Tickets por día apilado por estado -->
      <div class="daily-status-card">
        <div class="daily-status-head">
          <h3>Tickets por día</h3>
          <span class="daily-limit-badge">
            {{ fromDate || toDate ? 'Máx. 30 días' : 'Últimos 30 días' }}
          </span>
        </div>
        @if (dailyByStatus().length === 0) {
          <p class="chart-empty-note">Sin movimientos registrados para los filtros seleccionados.</p>
        } @else {
          <div class="daily-chart-wrap">
            <canvas #dailyStatusChart></canvas>
          </div>
          <div class="stacked-legend">
            @for (series of statusSeries; track series.key) {
              <button
                type="button"
                class="legend-item"
                [class.hidden-series]="hiddenSeries().has(series.key)"
                (click)="toggleSeries(series.key)"
              >
                <span class="legend-swatch" [style.background-color]="series.color"></span>
                <span [style.color]="series.color">{{ series.label }}</span>
              </button>
            }
          </div>
        }
      </div>
    </div>

    <!-- Modal de detalle completo -->
    @if (showDetailModal()) {
      <div class="modal-overlay" (click)="closeDetail()">
        <div class="modal-shell" (click)="$event.stopPropagation()">
          <div class="modal-header">
            <div>
              @if (detail(); as d) {
                <span class="code-badge">{{ shortId(d.id) }}</span>
                <h2>{{ d.title }}</h2>
              } @else {
                <h2>Cargando detalle del ticket...</h2>
              }
            </div>
            <button type="button" class="close-btn" (click)="closeDetail()">
              <span class="material-icons">close</span>
            </button>
          </div>

          @if (loadingDetail()) {
            <div class="state-box">
              <span class="material-icons spin">sync</span>
              <p>Recuperando historial completo...</p>
            </div>
          } @else if (detail(); as d) {
            <div class="modal-body">
              <div class="detail-meta-grid">
                <div><label>Creador</label><span>{{ d.creator_name }} ({{ d.creator_username }})</span></div>
                <div><label>Institución / CAPS</label><span>{{ d.institution || '—' }}</span></div>
                <div><label>Estado actual</label><span class="status-badge" [ngClass]="d.status">{{ getStatusLabel(d.status) }}</span></div>
                <div><label>Prioridad</label><span>{{ d.priority }}</span></div>
                <div>
                  <label>Etiquetas</label>
                  <div class="tags-list">
                    @for (tg of d.tags; track tg) {
                      <span class="ticket-tag-chip static">{{ tg }}</span>
                    } @empty {
                      <span class="muted">Sin etiqueta</span>
                    }
                  </div>
                </div>
                <div><label>Creado</label><span>{{ d.created_at | date:'dd/MM/yyyy HH:mm' }}</span></div>
                @if (d.reopened_at) {
                  <div><label>Reabierto</label><span class="reopened-date-val">{{ d.reopened_at | date:'dd/MM/yyyy HH:mm' }}</span></div>
                }
                <div><label>Asignado actualmente</label><span>{{ d.assigned_agent?.name || 'Sin asignar' }}</span></div>
                <div><label>Resuelto por</label><span>{{ d.resolved_by_agent?.name || 'Pendiente' }}</span></div>
                <div><label>Tiempo de resolución</label><span>{{ formatDuration(d.resolution_seconds) }}</span></div>
              </div>

              <div class="detail-description">
                <h4>Descripción inicial</h4>
                <p>{{ d.description }}</p>
              </div>

              <div class="detail-tabs">
                <button type="button" [class.active]="detailTab() === 'chat'" (click)="detailTab.set('chat')">
                  Conversación ({{ d.messages.length }})
                </button>
                <button type="button" [class.active]="detailTab() === 'transfers'" (click)="detailTab.set('transfers')">
                  Transferencias ({{ d.transfers.length }})
                </button>
                <button type="button" [class.active]="detailTab() === 'events'" (click)="detailTab.set('events')">
                  Auditoría completa ({{ d.events.length }})
                </button>
              </div>

              @if (detailTab() === 'chat') {
                <div class="chat-thread">
                  @for (m of d.messages; track m.id) {
                    <div class="chat-msg" [ngClass]="m.role">
                      <div class="msg-head">
                        <strong>
                          {{ m.sender_name }}
                          @if (m.is_auto_generated) {
                            <span class="auto-tag">Automático</span>
                          }
                        </strong>
                        <span>{{ m.created_at | date:'dd/MM/yyyy HH:mm:ss' }}</span>
                      </div>
                      <p>{{ m.content }}</p>
                    </div>
                  } @empty {
                    <p class="muted">Este ticket todavía no tiene mensajes en la conversación.</p>
                  }
                </div>
              } @else if (detailTab() === 'transfers') {
                @if (d.transfers.length === 0) {
                  <p class="muted">Este ticket no registra transferencias entre agentes.</p>
                } @else {
                  <table class="data-table compact">
                    <thead>
                      <tr>
                        <th>Fecha y hora</th>
                        <th>Agente origen</th>
                        <th>Agente destino</th>
                        <th>Motivo</th>
                      </tr>
                    </thead>
                    <tbody>
                      @for (tr of d.transfers; track tr.id) {
                        <tr>
                          <td class="nowrap">{{ tr.created_at | date:'dd/MM/yyyy HH:mm' }}</td>
                          <td>{{ tr.from_agent?.name || '—' }}</td>
                          <td>{{ tr.to_agent?.name || '—' }}</td>
                          <td>{{ tr.reason || 'Sin motivo registrado' }}</td>
                        </tr>
                      }
                    </tbody>
                  </table>
                }
              } @else {
                <div class="events-timeline">
                  @for (ev of d.events; track ev.id) {
                    <div class="event-row">
                      <div class="event-time">{{ ev.created_at | date:'dd/MM/yyyy HH:mm:ss' }}</div>
                      <div class="event-info">
                        <strong>{{ getEventTypeLabel(ev.event_type) }}</strong>
                        <span>por {{ ev.actor_name }} ({{ ev.actor_role }})</span>
                        @if (ev.from_agent && ev.to_agent) {
                          <div class="event-detail">De {{ ev.from_agent.name }} → {{ ev.to_agent.name }}</div>
                        }
                        @if (ev.reason) {
                          <div class="event-detail">Motivo: "{{ ev.reason }}"</div>
                        }
                        @if (ev.from_state || ev.to_state) {
                          <div class="event-detail">Estado: {{ ev.from_state || '—' }} → {{ ev.to_state || '—' }}</div>
                        }
                      </div>
                    </div>
                  } @empty {
                    <p class="muted">No hay eventos registrados para este ticket.</p>
                  }
                </div>
              }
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
    .header-right-stack { display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }
    .total-pill { background: #e2e8f0; color: #1e293b; padding: 6px 12px; border-radius: 999px; font-size: 12.5px; font-weight: 600; }
    .filter-icon-actions { display: inline-flex; align-items: center; gap: 6px; }
    .icon-filter-btn {
      width: 32px;
      height: 32px;
      border-radius: 8px;
      border: 1px solid #e2e8f0;
      background: #ffffff;
      color: #64748b;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
    }
    .icon-filter-btn .material-icons { font-size: 18px; }
    .icon-filter-btn.clear:hover {
      background: #f8fafc;
      border-color: #cbd5e1;
      color: #334155;
    }

    .filters-card {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      padding: 14px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
    }

    .search-field {
      flex: 1;
      min-width: 240px;
      display: flex;
      align-items: center;
      gap: 8px;
      border: 1px solid #cbd5e1;
      border-radius: 9px;
      padding: 0 10px;
      height: 38px;
      background: #f8fafc;
    }

    .search-field input {
      border: none;
      background: transparent;
      outline: none;
      width: 100%;
      font-size: 13px;
    }

    .filters-card select,
    .filters-card input[type="date"] {
      height: 38px;
      border: 1px solid #cbd5e1;
      border-radius: 9px;
      padding: 0 10px;
      font-size: 13px;
      background: #ffffff;
    }

    .toggle-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 38px;
      padding: 0 12px;
      border-radius: 9px;
      border: 1px solid #cbd5e1;
      font-size: 13px;
      cursor: pointer;
      user-select: none;
      background: #ffffff;
    }

    .toggle-chip.active {
      border-color: #0f766e;
      background: #f0fdfa;
      color: #0f766e;
      font-weight: 600;
    }

    .table-card {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      overflow: hidden;
    }

    .table-scroll { overflow-x: auto; }
    .data-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .data-table th {
      text-align: left;
      padding: 12px 14px;
      background: #f8fafc;
      color: #475569;
      font-size: 11.5px;
      text-transform: uppercase;
      letter-spacing: 0.4px;
      border-bottom: 1px solid #e2e8f0;
      white-space: nowrap;
    }
    .data-table td {
      padding: 12px 14px;
      border-bottom: 1px solid #f1f5f9;
      vertical-align: top;
    }
    .data-table tbody tr:hover { background: #f8fafc; }

    .ticket-main-cell { display: flex; flex-direction: column; gap: 3px; min-width: 190px; }
    .code-badge {
      display: inline-block;
      width: fit-content;
      font-family: monospace;
      font-size: 11px;
      font-weight: 700;
      background: #e2e8f0;
      color: #334155;
      padding: 2px 6px;
      border-radius: 5px;
    }
    .ticket-title { font-weight: 600; color: #0f172a; }
    .inst-tag { font-size: 11.5px; color: #0f766e; }

    .person-cell { display: flex; flex-direction: column; gap: 2px; }
    .person-cell span { font-size: 11.5px; color: #64748b; }
    .sub-date { font-size: 11px; color: #64748b; margin-top: 2px; }
    .nowrap { white-space: nowrap; }
    .center { text-align: center; }
    .muted { color: #94a3b8; }

    .status-stack { display: flex; flex-direction: column; gap: 4px; align-items: flex-start; }
    .status-badge {
      display: inline-block;
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      white-space: nowrap;
    }
    .status-badge.abierto { background: #dcfce7; color: #166534; }
    .status-badge.en_progreso { background: #fef3c7; color: #92400e; }
    .status-badge.transferido { background: #dbeafe; color: #1e40af; }
    .status-badge.reabierto { background: #fce7f3; color: #9d174d; }
    .status-badge.resuelto { background: #e2e8f0; color: #334155; }
    .mini-reopened { font-size: 10.5px; color: #9d174d; font-weight: 600; }
    .reopened-date-val { color: #9d174d !important; }
    .mini-warn { font-size: 10.5px; font-weight: 700; color: #b91c1c; background: #fee2e2; padding: 1px 6px; border-radius: 4px; }

    .transfer-pill {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 24px;
      height: 24px;
      border-radius: 999px;
      background: #f1f5f9;
      font-weight: 700;
      font-size: 12px;
    }
    .transfer-pill.high { background: #fef3c7; color: #b45309; }

    .participants-list { display: flex; flex-wrap: wrap; gap: 4px; max-width: 180px; }
    .participant-chip { background: #eff6ff; color: #1d4ed8; padding: 2px 7px; border-radius: 6px; font-size: 11px; font-weight: 500; }

    .tags-list { display: flex; flex-wrap: wrap; gap: 4px; max-width: 180px; }
    .ticket-tag-chip {
      display: inline-flex;
      align-items: center;
      background: #f0fdfa;
      color: #0f766e;
      border: 1px solid #99f6e4;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 0.14s ease, color 0.14s ease;
    }
    .ticket-tag-chip:hover:not(.static) {
      background: #0f766e;
      color: #ffffff;
      border-color: #0f766e;
    }
    .ticket-tag-chip.static { cursor: default; }

    .btn-detail {
      border: 1px solid #cbd5e1;
      background: #ffffff;
      color: #0f172a;
      border-radius: 8px;
      padding: 6px 10px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
    }
    .btn-detail:hover { border-color: #0f766e; color: #0f766e; }

    .pagination-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 12px 16px;
      font-size: 13px;
      color: #475569;
    }
    .pagination-btns { display: flex; gap: 8px; }
    .pagination-btns button {
      border: 1px solid #cbd5e1;
      background: #ffffff;
      padding: 6px 12px;
      border-radius: 8px;
      cursor: pointer;
      font-weight: 600;
    }
    .pagination-btns button:disabled { opacity: 0.45; cursor: not-allowed; }

    .daily-status-card {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      padding: 20px 22px 18px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .daily-status-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .daily-status-card h3 {
      margin: 0;
      font-family: var(--font-heading, sans-serif);
      font-size: 16px;
      font-weight: 700;
      color: #1e293b;
    }
    .daily-limit-badge {
      font-size: 11.5px;
      font-weight: 600;
      color: #64748b;
      background: #f1f5f9;
      padding: 3px 9px;
      border-radius: 999px;
    }
    .daily-chart-wrap {
      position: relative;
      height: 230px;
      width: 100%;
    }
    .chart-empty-note {
      margin: 6px 0;
      font-size: 13px;
      color: #64748b;
      text-align: center;
      padding: 20px 0;
    }
    .stacked-legend {
      display: flex;
      align-items: center;
      justify-content: center;
      flex-wrap: wrap;
      gap: 14px;
      padding-top: 2px;
    }
    .legend-item {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: transparent;
      border: none;
      padding: 2px 4px;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      transition: opacity 0.15s ease;
    }
    .legend-item.hidden-series {
      opacity: 0.35;
      text-decoration: line-through;
    }
    .legend-swatch {
      width: 10px;
      height: 8px;
      border-radius: 1.5px;
      display: inline-block;
      flex-shrink: 0;
    }

    .state-box {
      padding: 48px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
      color: #64748b;
    }
    .spin { animation: spin 1s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .error-banner { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; padding: 12px; border-radius: 10px; font-size: 13px; }

    /* Modal de detalle */
    .modal-overlay {
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.55);
      backdrop-filter: blur(3px);
      z-index: 1500;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }

    .modal-shell {
      background: #ffffff;
      border-radius: 16px;
      width: 920px;
      max-width: 100%;
      max-height: 90vh;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      box-shadow: 0 24px 48px rgba(15, 23, 42, 0.25);
    }

    .modal-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      padding: 18px 22px;
      border-bottom: 1px solid #e2e8f0;
    }
    .modal-header h2 { margin: 6px 0 0; font-size: 19px; color: #0f172a; }
    .close-btn { border: none; background: transparent; cursor: pointer; color: #64748b; }

    .modal-body {
      padding: 20px 22px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 18px;
    }

    .detail-meta-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
      gap: 12px;
      background: #f8fafc;
      padding: 14px;
      border-radius: 12px;
      border: 1px solid #e2e8f0;
    }
    .detail-meta-grid label {
      display: block;
      font-size: 11px;
      text-transform: uppercase;
      color: #64748b;
      font-weight: 700;
      margin-bottom: 4px;
    }
    .detail-meta-grid span { font-size: 13px; color: #0f172a; font-weight: 500; }

    .detail-description h4 { margin: 0 0 6px; font-size: 14px; color: #334155; }
    .detail-description p {
      margin: 0;
      background: #f8fafc;
      padding: 12px;
      border-radius: 10px;
      font-size: 13.5px;
      white-space: pre-wrap;
      border: 1px solid #e2e8f0;
    }

    .detail-tabs { display: flex; gap: 8px; border-bottom: 1px solid #e2e8f0; padding-bottom: 10px; }
    .detail-tabs button {
      border: 1px solid #e2e8f0;
      background: #ffffff;
      padding: 7px 14px;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 600;
      color: #475569;
      cursor: pointer;
    }
    .detail-tabs button.active { background: #1e293b; color: #ffffff; border-color: #1e293b; }

    .chat-thread { display: flex; flex-direction: column; gap: 10px; }
    .chat-msg {
      padding: 10px 14px;
      border-radius: 10px;
      border: 1px solid #e2e8f0;
      background: #f8fafc;
    }
    .chat-msg.agent, .chat-msg.owner, .chat-msg.admin {
      background: #eff6ff;
      border-color: #bfdbfe;
    }
    .chat-msg.system {
      background: #fefce8;
      border-color: #fde68a;
      font-size: 12.5px;
    }
    .msg-head { display: flex; justify-content: space-between; font-size: 11.5px; color: #64748b; margin-bottom: 4px; gap: 12px; }
    .chat-msg p { margin: 0; font-size: 13.5px; white-space: pre-wrap; color: #0f172a; }
    .auto-tag { margin-left: 6px; font-size: 10px; background: #e2e8f0; color: #475569; padding: 1px 5px; border-radius: 4px; }

    .events-timeline { display: flex; flex-direction: column; gap: 10px; }
    .event-row {
      display: flex;
      gap: 14px;
      padding: 10px 12px;
      border-left: 3px solid #0f766e;
      background: #f8fafc;
      border-radius: 0 8px 8px 0;
      font-size: 13px;
    }
    .event-time { font-family: monospace; font-size: 12px; color: #64748b; white-space: nowrap; }
    .event-info { display: flex; flex-direction: column; gap: 2px; }
    .event-detail { font-size: 12px; color: #475569; }
  `]
})
export class OwnerTicketsComponent implements OnInit, OnDestroy {
  private readonly ownerService = inject(OwnerService);
  private readonly ticketService = inject(TicketService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly dailyStatusChartRef = viewChild<ElementRef<HTMLCanvasElement>>('dailyStatusChart');

  readonly formatDuration = formatDuration;
  readonly getStatusLabel = getStatusLabel;
  readonly getEventTypeLabel = getEventTypeLabel;
  readonly shortId = shortId;
  readonly statusSeries = STACKED_STATUS_SERIES;

  tickets = signal<OwnerTicketSummary[]>([]);
  dailyByStatus = signal<DailyStatusCount[]>([]);
  hiddenSeries = signal<Set<string>>(new Set());
  availableTags = signal<TagOption[]>([]);
  total = signal(0);
  page = signal(1);
  totalPages = signal(1);
  loading = signal(false);
  errorMessage = signal<string | null>(null);

  private dailyChart?: Chart;
  private loadRequestSeq = 0;

  search = '';
  status = '';
  tag = '';
  unassigned = false;
  unanswered = false;
  fromDate = '';
  toDate = '';

  showDetailModal = signal(false);
  loadingDetail = signal(false);
  detail = signal<OwnerTicketDetail | null>(null);
  detailTab = signal<'chat' | 'transfers' | 'events'>('chat');

  constructor() {
    effect(() => {
      const canvasRef = this.dailyStatusChartRef();
      const rows = this.dailyByStatus();
      const hidden = this.hiddenSeries();
      this.renderDailyStatusChart(canvasRef?.nativeElement, rows, hidden);
    });
  }

  ngOnInit(): void {
    this.ticketService
      .getTags()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: tags => this.availableTags.set((tags || []).filter(t => t.name && !/^[a-f0-9]{24}$/i.test(t.name))),
        error: () => { }
      });

    this.route.queryParams
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(qp => {
        this.status = qp['status'] || '';
        this.tag = qp['tag'] || '';
        this.search = qp['search'] || '';
        this.unassigned = qp['unassigned'] === 'true';
        this.unanswered = qp['unanswered'] === 'true';
        this.page.set(1);
        if (qp['ticketId']) {
          this.openDetail(qp['ticketId']);
        }
        this.loadTickets();
      });
  }

  ngOnDestroy(): void {
    this.dailyChart?.destroy();
    this.dailyChart = undefined;
  }

  toggleSeries(key: string): void {
    this.hiddenSeries.update(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  filterByTag(tagName: string): void {
    this.tag = tagName;
    this.applyFilters();
  }

  applyFilters(): void {
    this.page.set(1);
    this.loadTickets();
  }

  resetFilters(): void {
    this.search = '';
    this.status = '';
    this.tag = '';
    this.unassigned = false;
    this.unanswered = false;
    this.fromDate = '';
    this.toDate = '';
    this.page.set(1);

    const hasQueryParams = Object.keys(this.route.snapshot.queryParams || {}).length > 0;
    if (hasQueryParams) {
      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: {},
        replaceUrl: true
      });
    } else {
      this.loadTickets();
    }
  }

  goToPage(p: number): void {
    this.page.set(p);
    this.loadTickets();
  }

  loadTickets(): void {
    const seq = ++this.loadRequestSeq;
    this.loading.set(true);
    this.errorMessage.set(null);

    this.ownerService
      .listTickets({
        page: this.page(),
        limit: 20,
        status: this.status || undefined,
        tag: this.tag || undefined,
        search: this.search.trim() || undefined,
        unassigned: this.unassigned || undefined,
        unanswered: this.unanswered || undefined,
        from: this.fromDate || undefined,
        to: this.toDate || undefined
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          if (seq !== this.loadRequestSeq) return;
          this.tickets.set(res.items || []);
          this.dailyByStatus.set(res.daily_by_status || []);
          this.total.set(res.total || 0);
          this.totalPages.set(res.total_pages || 1);
          this.loading.set(false);
        },
        error: err => {
          if (seq !== this.loadRequestSeq) return;
          this.loading.set(false);
          this.errorMessage.set(err.error?.error || 'Error cargando listado de tickets.');
        }
      });
  }

  openDetail(ticketId: string): void {
    this.showDetailModal.set(true);
    this.loadingDetail.set(true);
    this.detail.set(null);
    this.detailTab.set('chat');

    this.ownerService
      .getTicketDetail(ticketId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          this.detail.set(res);
          this.loadingDetail.set(false);
        },
        error: () => {
          this.loadingDetail.set(false);
          this.closeDetail();
        }
      });
  }

  closeDetail(): void {
    this.showDetailModal.set(false);
    this.detail.set(null);
  }

  private renderDailyStatusChart(
    canvas: HTMLCanvasElement | undefined,
    rows: DailyStatusCount[],
    hidden: Set<string>
  ): void {
    this.dailyChart?.destroy();
    this.dailyChart = undefined;
    if (!canvas || rows.length === 0) {
      return;
    }

    const visibleRows = rows.slice(-30);
    const labels = visibleRows.map(r => this.formatShortDayMonth(r.date));

    this.dailyChart = new Chart(canvas, {
      type: 'bar',
      data: {
        labels,
        datasets: this.statusSeries.map(series => ({
          label: series.label,
          data: visibleRows.map(r => r[series.key] || 0),
          backgroundColor: series.color,
          maxBarThickness: 28,
          borderSkipped: false,
          hidden: hidden.has(series.key)
        }))
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: {
          mode: 'index',
          intersect: false
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: items => {
                const idx = items[0]?.dataIndex ?? 0;
                const rawDate = visibleRows[idx]?.date;
                if (!rawDate) return '';
                const [y, m, d] = rawDate.split('-');
                return `${d}/${m}/${y}`;
              },
              footer: items => {
                const sum = items.reduce((acc, it) => acc + (Number(it.parsed.y) || 0), 0);
                return `Tickets del día: ${sum}`;
              }
            }
          }
        },
        scales: {
          x: {
            stacked: true,
            grid: { display: false },
            border: { color: '#e2e8f0' },
            ticks: { color: '#64748b', font: { size: 12 } }
          },
          y: {
            stacked: true,
            beginAtZero: true,
            border: { display: false },
            grid: { color: '#e2e8f0' },
            ticks: {
              precision: 0,
              color: '#64748b',
              font: { size: 12 }
            }
          }
        }
      }
    });
  }

  private formatShortDayMonth(dateStr: string): string {
    const parts = (dateStr || '').split('-');
    if (parts.length !== 3) return dateStr;
    return `${parts[2]}/${parts[1]}`;
  }
}