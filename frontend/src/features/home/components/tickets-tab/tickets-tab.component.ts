import {
  Component,
  Output,
  EventEmitter,
  inject,
  signal,
  computed,
  effect,
  OnInit,
  DestroyRef,
  ViewChild,
  ElementRef
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule, FormBuilder, FormGroup, Validators } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatChipsModule } from '@angular/material/chips';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, Router } from '@angular/router';
import { interval } from 'rxjs';
import {
  TicketService,
  Ticket,
  TicketMessage,
  AgentSummary,
  TagOption,
  InstitutionOption,
  PriorityOption
} from '../../../../core/services/ticket.service';
import { AuthService } from '../../../../core/services/auth.service';
import { TransferTicketModalComponent } from './modals/transfer-ticket-modal.component';
import { KbShortcutModalComponent } from './modals/kb-shortcut-modal.component';

type ViewMode = 'create' | 'list' | 'detail' | 'archived';
type StatusFilter = 'todos' | 'abierto' | 'en_progreso' | 'reabierto' | 'transferido' | 'resuelto';
type UserSortOption = 'recent' | 'oldest' | 'priority' | 'alphabetical';

const PRIORITY_WEIGHTS: Record<string, number> = {
  Crítica: 4,
  Alta: 3,
  Media: 2,
  Baja: 1
};

@Component({
  selector: 'app-tickets-tab',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    MatAutocompleteModule,
    MatChipsModule,
    MatIconModule,
    TransferTicketModalComponent,
    KbShortcutModalComponent
  ],
  template: `
    <div class="tickets-container">
      @if (showInitialLoading()) {
        <div class="lazy-placeholder">
          <span class="material-icons loading-spin">sync</span>
          <p>Cargando información...</p>
        </div>
      } @else if (innerViewMode() === 'create') {
        <!-- Create Form View -->
        <div class="ticket-form-card">
          <h2>Nuevo Ticket de Soporte</h2>
          <p class="subtitle">Los campos marcados con * son obligatorios</p>
          <div class="separator"></div>

          <form [formGroup]="ticketForm" (submit)="onSubmit($event)">
            <div class="form-columns">
              <!-- Left Column -->
              <div class="form-col">
                <div class="form-group">
                  <div class="label-row">
                    <label>Título del error o solicitud *</label>
                    <span class="char-counter">
                      {{ ticketForm.get('title')?.value?.length || 0 }}/100
                    </span>
                  </div>
                  <div class="input-container">
                    <span class="material-icons input-icon">title</span>
                    <input
                      type="text"
                      formControlName="title"
                      maxlength="100"
                      placeholder="Ej: Error al firmar documento / cargar Historia Clínica"
                    />
                  </div>
                  @if (showError('title')) {
                    <span class="error-text">
                      @if (ticketForm.get('title')?.hasError('required')) {
                        El título es obligatorio
                      } @else if (ticketForm.get('title')?.hasError('maxlength')) {
                        El título no debe superar los 100 caracteres
                      }
                    </span>
                  }
                </div>

                <div class="form-group">
                  <label>Email institucional *</label>
                  <div class="input-container">
                    <span class="material-icons input-icon">email</span>
                    <input
                      type="email"
                      formControlName="email"
                      placeholder="usuario@salud.larioja.gob.ar"
                    />
                  </div>
                  @if (showError('email')) {
                    <span class="error-text">Email inválido u obligatorio</span>
                  }
                </div>

                <div class="form-group">
                  <label>Institución *</label>
                  <div class="input-container">
                    <span class="material-icons input-icon">search</span>
                    <input
                      type="text"
                      formControlName="institution"
                      placeholder="Buscá tu institución..."
                      [matAutocomplete]="auto"
                      (input)="onInstitutionInput($event)"
                    />
                    <mat-autocomplete #auto="matAutocomplete" (optionSelected)="onInstitutionSelect($event.option.value)">
                      @for (inst of filteredInstitutions(); track inst.name) {
                        <mat-option [value]="inst.name">{{ inst.name }}</mat-option>
                      }
                    </mat-autocomplete>
                  </div>
                  @if (showError('institution')) {
                    <span class="error-text">Selecciona una institución</span>
                  }
                </div>

                <div class="form-group">
                  <label>Prioridad *</label>
                  <div class="priority-chips-row">
                    @for (prio of priorities(); track prio.id) {
                      <button
                        type="button"
                        class="priority-chip"
                        [ngClass]="getPriorityChipClass(prio.name)"
                        [class.active]="selectedPriority() === prio.name"
                        (click)="setPriority(prio.name)"
                      >
                        {{ getPriorityEmoji(prio.name) }} {{ prio.name }}
                      </button>
                    }
                  </div>
                </div>
              </div>

              <!-- Right Column -->
              <div class="form-col">
                <div class="form-group">
                  <label>Descripción del error o solicitud *</label>
                  <textarea
                    formControlName="description"
                    placeholder="Describí el error o solicitud con el mayor detalle posible. Podés incluir pasos para reproducirlo, mensaje de error exacto, etc."
                  ></textarea>
                  @if (showError('description')) {
                    <span class="error-text">La descripción es obligatoria</span>
                  }
                </div>

                <div class="form-group">
                  <div class="label-with-tooltip">
                    <label>Etiquetas</label>
                    <span
                      class="material-icons info-icon"
                      title="Las etiquetas son definidas por el administrador del sistema y ayudan a clasificar tu consulta"
                    >
                      info
                    </span>
                  </div>

                  <mat-chip-listbox multiple class="tags-chip-list">
                    @for (tag of systemTags(); track tag.id) {
                      <mat-chip-option
                        [selected]="selectedTags().includes(tag.id)"
                        [disabled]="!selectedTags().includes(tag.id) && selectedTags().length >= 5"
                        (selectionChange)="toggleTag(tag.id, $event.selected)"
                      >
                        {{ tag.name }}
                      </mat-chip-option>
                    }
                  </mat-chip-listbox>
                  @if (selectedTags().length === 0) {
                    <span class="error-text tag-error">Debes seleccionar al menos 1 etiqueta</span>
                  } @else if (selectedTags().length >= 5) {
                    <span class="error-text tag-error">Máximo 5 etiquetas permitidas</span>
                  }
                </div>
              </div>
            </div>

            <!-- File Attachment Zone -->
            <div class="form-group full-width">
              <label>Adjuntar archivos</label>
              <div
                class="drag-drop-zone"
                [class.drag-over]="isDragOver()"
                (dragover)="onDragOver($event)"
                (dragleave)="onDragLeave()"
                (drop)="onDrop($event)"
                (click)="fileInput.click()"
              >
                <input
                  type="file"
                  #fileInput
                  class="hidden-file-input"
                  multiple
                  (change)="onFileSelected($event)"
                />
                <span class="material-icons clip-icon">attachment</span>
                @if (attachments().length === 0) {
                  <p>Arrastrá archivos o hacé click para adjuntar</p>
                } @else {
                  <p class="attachments-list">
                    {{ attachments().length }} archivo(s) seleccionado(s): {{ attachments().join(', ') }}
                  </p>
                }
              </div>
            </div>

            <div class="separator"></div>

            <div class="form-actions">
              <button type="button" class="cancel-btn" (click)="onCancel()" [disabled]="isSubmitting()">
                Cancelar
              </button>
              <button
                type="submit"
                class="send-btn"
                [disabled]="isSubmitting() || ticketForm.invalid || selectedTags().length < 1 || selectedTags().length > 5"
              >
                @if (isSubmitting()) {
                  Cargando...
                } @else {
                  Enviar ticket →
                }
              </button>
            </div>
          </form>
        </div>
      } @else if (innerViewMode() === 'list' || innerViewMode() === 'archived') {
        <!-- List / Archived View -->
        <div class="ticket-history-card">
          <div class="history-header">
            <h2>
              {{
                innerViewMode() === 'archived'
                  ? 'Tickets Archivados'
                  : (isUserRole() ? 'Mis tickets' : 'Panel de Agente')
              }}
            </h2>
            @if (isUserRole() && innerViewMode() !== 'archived') {
              <button class="new-ticket-btn" (click)="setViewMode('create')">
                + Nuevo ticket
              </button>
            }
          </div>

          @if (isUserRole()) {
            <div class="user-filters-container">
              <div class="user-search-bar">
                <span class="material-icons search-icon">search</span>
                <input
                  type="text"
                  placeholder="Buscar tus tickets por palabra clave en el título..."
                  (input)="onSearchInput($event)"
                  [value]="searchQuery()"
                />
                @if (searchQuery()) {
                  <button class="clear-search-btn" (click)="clearSearch()" title="Limpiar búsqueda">
                    <span class="material-icons">close</span>
                  </button>
                }
              </div>

              <div class="user-filter-controls">
                <div class="filter-group">
                  <label for="user-sort-select">Ordenar por</label>
                  <div class="select-wrapper">
                    <span class="material-icons select-icon">sort</span>
                    <select id="user-sort-select" [ngModel]="userSort()" (ngModelChange)="userSort.set($event)">
                      <option value="recent">Más recientes</option>
                      <option value="oldest">Más antiguos</option>
                      <option value="priority">Mayor prioridad</option>
                    </select>
                  </div>
                </div>

                @if (innerViewMode() !== 'archived') {
                  <div class="filter-group">
                    <label for="user-status-select">Estado</label>
                    <div class="select-wrapper">
                      <span class="material-icons select-icon">filter_alt</span>
                      <select
                        id="user-status-select"
                        [ngModel]="userStatusFilter()"
                        (ngModelChange)="userStatusFilter.set($event)"
                      >
                        <option value="all">Todos los estados</option>
                        <option value="open">Abiertos</option>
                        <option value="in_progress">En progreso</option>
                        <option value="resolved">Resueltos</option>
                      </select>
                    </div>
                  </div>
                }

                <div class="filter-group">
                  <label for="user-tag-select">Etiqueta</label>
                  <div class="select-wrapper">
                    <span class="material-icons select-icon">label</span>
                    <select
                      id="user-tag-select"
                      [ngModel]="userTagFilter()"
                      (ngModelChange)="userTagFilter.set($event)"
                    >
                      <option value="all">Todas las etiquetas</option>
                      @for (tag of userTags(); track tag) {
                        <option [value]="tag">{{ tag }}</option>
                      }
                    </select>
                  </div>
                </div>

                @if (hasActiveUserFilters()) {
                  <button class="clear-filters-btn" (click)="clearUserFilters()">
                    <span class="material-icons">filter_alt_off</span>
                    Restablecer
                  </button>
                }
              </div>
            </div>
          }

          @if (!isUserRole() && innerViewMode() !== 'archived') {
            <div class="agent-stats-row">
              <div class="stat-card total" (click)="setStatusFilter('todos')">
                <span class="stat-label">Total</span>
                <span class="stat-value">{{ statsTotal() }}</span>
              </div>
              <div class="stat-card abiertos" (click)="setStatusFilter('abierto')">
                <span class="stat-label">Abiertos</span>
                <span class="stat-value">{{ statsAbiertos() }}</span>
              </div>
              <div class="stat-card progreso" (click)="setStatusFilter('en_progreso')">
                <span class="stat-label">En progreso</span>
                <span class="stat-value">{{ statsProgreso() }}</span>
              </div>
              <div class="stat-card reabiertos" (click)="setStatusFilter('reabierto')">
                <span class="stat-label">Reabiertos</span>
                <span class="stat-value">{{ statsReabiertos() }}</span>
              </div>
              <div class="stat-card transferidos" (click)="setStatusFilter('transferido')">
                <span class="stat-label">Transferidos</span>
                <span class="stat-value">{{ statsTransferidos() }}</span>
              </div>
              <div class="stat-card resueltos" (click)="setStatusFilter('resuelto')">
                <span class="stat-label">Resueltos</span>
                <span class="stat-value">{{ statsResueltos() }}</span>
              </div>
            </div>

            <div class="agent-tabs-container">
              <div class="agent-search-bar">
                <span class="material-icons search-icon">search</span>
                <input
                  type="text"
                  placeholder="Buscar por usuario, institución o ID..."
                  [value]="searchQuery()"
                  (input)="onSearchInput($event)"
                />
              </div>

              <span class="material-icons funnel-icon">filter_alt</span>

              <div class="agent-tabs">
                <button class="agent-tab-btn" [class.active]="selectedStatusFilter() === 'todos'" (click)="setStatusFilter('todos')">
                  Todos
                </button>
                <button class="agent-tab-btn" [class.active]="selectedStatusFilter() === 'abierto'" (click)="setStatusFilter('abierto')">
                  Abierto
                </button>
                <button class="agent-tab-btn" [class.active]="selectedStatusFilter() === 'en_progreso'" (click)="setStatusFilter('en_progreso')">
                  En progreso
                </button>
                <button class="agent-tab-btn" [class.active]="selectedStatusFilter() === 'reabierto'" (click)="setStatusFilter('reabierto')">
                  Reabierto
                </button>
                <button class="agent-tab-btn" [class.active]="selectedStatusFilter() === 'transferido'" (click)="setStatusFilter('transferido')">
                  Transferido
                </button>
                <button class="agent-tab-btn" [class.active]="selectedStatusFilter() === 'resuelto'" (click)="setStatusFilter('resuelto')">
                  Resuelto
                </button>
              </div>
            </div>
          }

          <div class="separator"></div>

          <div class="tickets-list" [class.agent-list]="!isUserRole() && innerViewMode() !== 'archived'">
            @if (ticketsList().length === 0) {
              <div class="empty-state">
                <span class="material-icons">{{ innerViewMode() === 'archived' ? 'archive' : 'confirmation_number' }}</span>
                <p>
                  @if (innerViewMode() === 'archived') {
                    No se encontraron tickets archivados.
                  } @else {
                    {{ isUserRole() ? 'Aún no tenés tickets enviados.' : 'No se encontraron tickets de soporte.' }}
                  }
                </p>
              </div>
            } @else {
              @for (ticket of ticketsList(); track ticket.id) {
                <div class="ticket-item" (click)="onSelectTicket(ticket)">
                  <div class="item-avatar">
                    {{ getTicketUserInitials(ticket.user_id) }}
                  </div>

                  <div class="item-content">
                    <div class="item-top-row">
                      <div class="top-row-left">
                        <span class="user-display-name">
                          {{ isUserRole() ? ticket.title : getTicketUserFirstName(ticket.user_id) }}
                        </span>
                        <span class="institution-name-card">{{ ticket.institution }}</span>
                        <span class="separator-dot">•</span>
                        <span class="card-priority-dot-indicator" [ngClass]="getPriorityClass(ticket.priority)">
                          <span class="priority-bullet">•</span>
                          <span>{{ ticket.priority }}</span>
                        </span>
                        <span class="separator-dot">•</span>
                        <span class="card-date-timestamp">{{ ticket.created_at | date:'dd/MM/yyyy HH:mm' }}</span>
                      </div>

                      <div class="top-row-right">
                        @if (hasUnreadResponse(ticket)) {
                          <span class="status-badge unread-response-badge" title="Nueva respuesta">
                            <span class="material-icons icon-xs">chat</span>
                          </span>
                        }

                        <span class="status-badge" [ngClass]="ticket.status">
                          {{ getStatusLabel(ticket.status) }}
                        </span>
                        @if (ticket.status === 'transferido' || ticket.status === 'reabierto') {
                          <span class="status-badge en_progreso">En progreso</span>
                        }

                        @if (!isUserRole() && isTicketNew(ticket)) {
                          <span class="new-ticket-badge">Nuevo</span>
                        }

                        <span class="time-elapsed-pill">{{ getElapsedText(ticket.created_at) }}</span>

                        @if (ticket.status === 'resuelto' && (isUserRole() || ticket.assigned_to === currentUserId())) {
                          @if (isTicketArchived(ticket)) {
                            <button
                              type="button"
                              class="archive-action-btn"
                              (click)="unarchiveTicket(ticket.id); $event.stopPropagation()"
                              title="Desarchivar ticket"
                            >
                              <span class="material-icons">unarchive</span>
                            </button>
                          } @else {
                            <button
                              type="button"
                              class="archive-action-btn"
                              (click)="archiveTicket(ticket.id); $event.stopPropagation()"
                              title="Archivar ticket"
                            >
                              <span class="material-icons">archive</span>
                            </button>
                          }
                        }
                      </div>
                    </div>

                    @if (isUserRole()) {
                      <p class="body-preview">{{ ticket.description }}</p>
                    } @else {
                      <p class="body-preview">
                        <strong class="body-preview-title">{{ ticket.title }}</strong> - {{ ticket.description }}
                      </p>
                    }

                    @if (!isUserRole() && ticket.assigned_to) {
                      <div class="card-timestamp-info-row assigned">
                        <span class="material-icons icon-sm">assignment_ind</span>
                        <span>Asignado a: {{ ticket.agent_name || getAgentName(ticket.assigned_to) }}</span>
                      </div>
                    }

                    @if (!isUserRole()) {
                      <div class="agent-card-timestamps">
                        @if (ticket.status === 'reabierto' && ticket.reopened_at) {
                          <div class="card-timestamp-info-row reopened">
                            <span class="material-icons icon-sm">history</span>
                            <span>Reabierto el {{ ticket.reopened_at | date:'dd/MM/yyyy HH:mm' }}</span>
                          </div>
                        }
                        @if (ticket.status === 'resuelto' && ticket.resolved_at) {
                          <div class="card-timestamp-info-row closed">
                            <span class="material-icons icon-sm">check_circle</span>
                            <span>Resuelto el {{ ticket.resolved_at | date:'dd/MM/yyyy HH:mm' }}</span>
                          </div>
                        }
                        @if (ticket.editCount && ticket.editCount >= 1) {
                          <div class="card-timestamp-info-row edited">
                            <span class="material-icons icon-sm">edit_note</span>
                            <span>Modificado el {{ (ticket.updated_at || ticket.created_at) | date:'dd/MM/yyyy HH:mm' }}</span>
                          </div>
                        }
                      </div>
                    }

                    <div class="item-tags-row">
                      @for (t of ticket.tags; track t) {
                        <span class="item-tag-chip">{{ t }}</span>
                      }
                      @if (ticket.attachments.length > 0) {
                        <span class="attachment-indicator">Archivo adjunto</span>
                      }
                    </div>

                    @if (!isUserRole() && ticket.status === 'transferido' && ticket.assigned_to === currentUserId()) {
                      <div class="agent-specialist-badge-row">
                        <span class="material-icons icon-sm">star</span>
                        <span>Te han reasignado este ticket por ser agente especializado</span>
                      </div>
                    }

                    @if (isUserRole() && ticket.status === 'transferido' && ticket.assigned_to) {
                      <div class="user-specialist-badge-row">
                        <span class="material-icons icon-sm">support_agent</span>
                        <span>
                          Este ticket ha sido reasignado a un agente especializado -> {{ ticket.agent_name || getAgentName(ticket.assigned_to) }}
                        </span>
                      </div>
                    }
                  </div>
                </div>
              }
            }
          </div>
        </div>
      } @else if (innerViewMode() === 'detail') {
        <!-- Detail View -->
        <div class="ticket-detail-card">
          <div class="detail-header">
            <button class="back-btn" (click)="setViewMode(previousListMode())">
              <span class="material-icons">arrow_back</span> Volver
            </button>
            <div class="detail-actions">
              @if (!isEditing()) {
                @if (selectedTicket(); as ticket) {
                  @if (canEditTicket(ticket)) {
                    <button class="edit-btn" (click)="onEditStart()">
                      <span class="material-icons">edit</span> Editar
                    </button>
                  } @else if (isUserRole()) {
                    @if (ticket.editCount && ticket.editCount >= 1) {
                      <div class="edit-limit-badge">
                        <span class="material-icons info-icon">info</span> Límite de 1 edición alcanzado
                      </div>
                    } @else if (ticket.status !== 'abierto' || hasAgentResponse(ticket)) {
                      <div class="edit-limit-badge">
                        <span class="material-icons info-icon">info</span> No es posible editar el ticket después de la respuesta de un agente
                      </div>
                    }
                  }
                }
              }
            </div>
          </div>

          <div class="separator"></div>

          @if (selectedTicket(); as ticket) {
            <div class="detail-body">
              <div class="detail-title-section">
                <h2 class="detail-main-title">{{ ticket.title }}</h2>
                @if (!isUserRole()) {
                  <div class="ticket-creator-subtitle">
                    <span class="material-icons creator-icon">person</span>
                    <span class="creator-name">{{ formatDisplayName(ticket.creator_name || ticket.user_id) }}</span>
                  </div>
                }
              </div>

              @if (!isEditing()) {
                <div class="detail-info-row">
                  <div class="info-block">
                    <span class="info-label">Institución</span>
                    <span class="info-value">{{ ticket.institution }}</span>
                  </div>
                  <div class="info-block">
                    <span class="info-label">Prioridad</span>
                    @if (!isUserRole()) {
                      <select
                        [ngModel]="ticket.priority"
                        (change)="onAgentChangePriority(ticket.id, $event)"
                        class="priority-select-agent"
                        [ngClass]="getPriorityClass(ticket.priority)"
                        [disabled]="ticket.status === 'resuelto' || !!(ticket.assigned_to && ticket.assigned_to !== currentUserId())"
                        [title]="ticket.status === 'resuelto' ? 'No se puede cambiar la prioridad de un ticket resuelto hasta que sea reabierto' : (ticket.assigned_to && ticket.assigned_to !== currentUserId() ? 'Solo el agente asignado puede cambiar la prioridad' : 'Cambiar prioridad')"
                      >
                        <option value="Baja">Baja</option>
                        <option value="Media">Media</option>
                        <option value="Alta">Alta</option>
                        <option value="Crítica">Crítica</option>
                      </select>
                    } @else {
                      <span class="priority-badge" [ngClass]="getPriorityClass(ticket.priority)">
                        {{ ticket.priority }}
                      </span>
                    }
                  </div>
                  <div class="info-block">
                    <span class="info-label">Estado</span>
                    <div class="status-badges-inline">
                      <span class="status-badge" [ngClass]="ticket.status">
                        {{ getStatusLabel(ticket.status) }}
                      </span>
                      @if (ticket.status === 'transferido' || ticket.status === 'reabierto') {
                        <span class="status-badge en_progreso">En progreso</span>
                      }
                    </div>
                  </div>
                  <div class="info-block">
                    <span class="info-label">Creado</span>
                    <span class="info-value">{{ ticket.created_at | date:'dd/MM/yyyy HH:mm' }}</span>
                  </div>
                  @if (ticket.assigned_to) {
                    <div class="info-block">
                      <span class="info-label">Asignado a</span>
                      <span class="info-value info-value-assigned">
                        {{ ticket.agent_name || getAgentName(ticket.assigned_to) }}
                      </span>
                    </div>
                  }
                  @if (ticket.status === 'reabierto' && ticket.reopened_at) {
                    <div class="info-block">
                      <span class="info-label">Reabierto</span>
                      <span class="info-value info-value-reopened">{{ ticket.reopened_at | date:'dd/MM/yyyy HH:mm' }}</span>
                    </div>
                  }
                  @if (ticket.status === 'resuelto' && ticket.resolved_at) {
                    <div class="info-block">
                      <span class="info-label">Resuelto</span>
                      <span class="info-value info-value-resolved">{{ ticket.resolved_at | date:'dd/MM/yyyy HH:mm' }}</span>
                    </div>
                  }
                  @if (ticket.editCount && ticket.editCount >= 1) {
                    <div class="info-block">
                      <span class="info-label">Última Edición</span>
                      <span class="info-value info-value-edited">{{ (ticket.updated_at || ticket.created_at) | date:'dd/MM/yyyy HH:mm' }}</span>
                    </div>
                  }
                </div>

                @if (!isUserRole() && ticket.status === 'transferido' && ticket.assigned_to === currentUserId()) {
                  <div class="detail-specialist-badge agent-variant">
                    <span class="material-icons">star</span>
                    <span>Te han reasignado este ticket por ser agente especializado</span>
                  </div>
                }

                @if (isUserRole() && ticket.status === 'transferido' && ticket.assigned_to) {
                  <div class="detail-specialist-badge user-variant">
                    <span class="material-icons">support_agent</span>
                    <span>
                      Se ha asignado a un agente especializado para tu consulta -> {{ ticket.agent_name || getAgentName(ticket.assigned_to) }}
                    </span>
                  </div>
                }

                <div class="detail-description-section">
                  <h4>Descripción del incidente</h4>
                  <p class="description-text">{{ ticket.description }}</p>
                </div>

                @if (!isUserRole() && ticket.transfer_reason) {
                  <div class="transfer-reason-card">
                    <div class="transfer-reason-title">
                      <span class="material-icons">swap_horiz</span>
                      <span>Motivo de la transferencia</span>
                    </div>
                    <p class="transfer-reason-text">"{{ ticket.transfer_reason }}"</p>
                  </div>
                }

                @if (!isUserRole()) {
                  @if (!ticket.assigned_to || ticket.assigned_to === currentUserId()) {
                    <div class="admin-controls-card">
                      <h4>Acciones de Soporte Técnico</h4>
                      <div class="admin-actions-toolbar">
                        <div class="status-buttons-group">
                          @if (ticket.status !== 'resuelto') {
                            <button
                              type="button"
                              class="resolve-action-btn"
                              [disabled]="!hasAgentCommented(ticket) || ticket.close_requested || getCloseCooldownSeconds(ticket) > 0"
                              (click)="openResolveConfirmation(ticket.id)"
                              [title]="getResolveButtonTooltip(ticket)"
                            >
                              <span class="material-icons" style="font-size: 16px; vertical-align: middle;">
                                {{ getCloseCooldownSeconds(ticket) > 0 ? 'hourglass_top' : 'task_alt' }}
                              </span>
                              @if (ticket.close_requested) {
                                Esperando Usuario
                              } @else if (getCloseCooldownSeconds(ticket) > 0) {
                                Reintentar en {{ formatCooldown(getCloseCooldownSeconds(ticket)) }}
                              } @else {
                                Resolver Ticket
                              }
                            </button>
                          } @else {
                            <div class="ticket-resolved-badge-large">
                              <span class="material-icons icon-md">check_circle</span>
                              Ticket Resuelto
                            </div>
                          }
                        </div>

                        <div class="separator-v"></div>

                        <div class="status-buttons-group">
                          <button 
                            type="button" 
                            class="transfer-action-btn"
                            [disabled]="ticket.status === 'resuelto'"
                            [title]="ticket.status === 'resuelto' ? 'No se puede transferir un ticket resuelto hasta que sea reabierto' : 'Transferir Ticket'"
                            (click)="openTransferModal(ticket)"
                          >
                            <span class="material-icons" style="font-size: 16px; vertical-align: middle;">swap_horiz</span>
                            Transferir Ticket
                          </button>
                        </div>
                      </div>
                    </div>
                  } @else {
                    <div class="admin-controls-card info-only">
                      <span class="material-icons">info</span>
                      <span>
                        Este ticket está asignado a <strong>{{ ticket.agent_name || getAgentName(ticket.assigned_to) }}</strong>. Solo el agente asignado puede responder o resolver este ticket.
                      </span>
                    </div>
                  }
                }

                @if (ticket.attachments.length > 0) {
                  <div class="detail-attachments-section">
                    <h4>Archivos Adjuntos</h4>
                    <div class="attachments-grid">
                      @for (file of ticket.attachments; track file) {
                        <div class="attachment-file-card">
                          <span class="material-icons">insert_drive_file</span>
                          <span class="file-name" [title]="file">{{ file }}</span>
                        </div>
                      }
                    </div>
                  </div>
                }
              } @else {
                <!-- Inline Edit Mode -->
                <div class="edit-form">
                  <div class="form-group">
                    <label>Prioridad</label>
                    <div class="priority-chips-row">
                      @for (prio of priorities(); track prio.id) {
                        <button
                          type="button"
                          class="priority-chip"
                          [ngClass]="getPriorityChipClass(prio.name)"
                          [class.active]="editPriority === prio.name"
                          (click)="editPriority = prio.name"
                        >
                          {{ getPriorityEmoji(prio.name) }} {{ prio.name }}
                        </button>
                      }
                    </div>
                  </div>

                  <div class="form-group">
                    <label>Descripción del error o solicitud</label>
                    <textarea [(ngModel)]="editDescription" class="edit-textarea"></textarea>
                  </div>

                  <div class="edit-actions">
                    <button class="cancel-btn-edit" (click)="onEditCancel()">Cancelar</button>
                    <button class="save-btn" (click)="onEditSave()" [disabled]="!editDescription.trim()">
                      Guardar Cambios
                    </button>
                  </div>
                </div>
              }

              <!-- Comments / Message History Thread -->
              <div class="comments-section">
                <h3>Historial de Mensajes y Respuestas</h3>

                <div class="comments-list" #commentsList>
                  @for (comment of ticketComments(); track comment.id) {
                    @if (comment.role === 'system') {
                      <div class="system-comment-notice">
                        <span class="material-icons">info</span>
                        <span>{{ comment.content }}</span>
                        <span class="comment-time-system">{{ comment.created_at | date:'dd/MM/yyyy HH:mm' }}</span>
                      </div>
                    } @else {
                      <div class="comment-item" [ngClass]="comment.role">
                        <div class="comment-header">
                          <span class="comment-sender">{{ getCommentSender(comment) }}</span>
                          <span class="comment-time">{{ comment.created_at | date:'dd/MM/yyyy HH:mm' }}</span>
                        </div>
                        <p class="comment-body">{{ comment.content }}</p>
                      </div>
                    }
                  }
                </div>

                @if (isUserRole() && ticket.close_requested) {
                  <div class="close-requested-banner">
                    <span class="material-icons info-icon">info</span>
                    <div class="banner-content">
                      <p class="banner-title">El agente de soporte desea resolver este ticket</p>
                      <p class="banner-text">¿Estás de acuerdo o tu consulta fue solucionada?</p>
                    </div>
                    <div class="banner-actions">
                      <button type="button" class="reject-btn" (click)="onRejectClose(ticket.id)">
                        No, mantener abierto
                      </button>
                      <button type="button" class="confirm-btn" (click)="onConfirmClose(ticket.id)">
                        Sí, cerrar ticket
                      </button>
                    </div>
                  </div>
                }

                @if (isUserRole() || !ticket.assigned_to || ticket.assigned_to === currentUserId()) {
                  <form class="add-comment-form" (submit)="onSubmitComment($event)">
                    <textarea
                      [(ngModel)]="newCommentText"
                      name="newCommentText"
                      [placeholder]="ticket.status === 'resuelto' ? 'Escribí un comentario para reabrir este ticket...' : (currentUserRole() === 'user' ? 'Escribí un comentario o respuesta para el equipo de soporte...' : 'Escribí una respuesta o comentario para el usuario...')"
                      required
                    ></textarea>
                    <div class="comment-actions-row">
                      <div class="comment-actions-left">
                        @if (!isUserRole()) {
                          <button
                            type="button"
                            class="kb-shortcut-btn"
                            (click)="showKbPopup.set(true)"
                            title="Respuestas Rápidas"
                          >
                            <span class="material-icons">menu_book</span>
                            <span>Respuestas Rápidas</span>
                          </button>
                        }
                      </div>
                      <button
                        type="submit"
                        class="comment-submit-btn"
                        [disabled]="!newCommentText.trim() || isSendingComment()"
                      >
                        Enviar Comentario
                      </button>
                    </div>
                  </form>
                } @else {
                  <div class="comment-blocked-message">
                    <span class="material-icons">lock</span>
                    <span>Solo el agente asignado puede responder a este ticket.</span>
                  </div>
                }
              </div>
            </div>
          }
        </div>
      }

      <!-- Extracted Standalone Modals -->
      @if (showTransferModal()) {
        <div class="transfer-modal-overlay">
          <div class="transfer-modal-container">
            <div class="transfer-modal-header">
              <h3>Transferir ticket</h3>
              <button type="button" class="close-modal-btn" (click)="closeTransferModal()">
                <span class="material-icons">close</span>
              </button>
            </div>
            
            <p class="transfer-modal-subtitle">Seleccioná el agente destino y el motivo</p>
            
            <!-- Search bar -->
            <div class="transfer-search-container">
              <span class="material-icons search-icon">search</span>
              <input 
                type="text" 
                placeholder="Buscar agente o especialización..." 
                [ngModel]="transferSearchQuery()"
                (ngModelChange)="transferSearchQuery.set($event)"
              />
            </div>
            
            <!-- Tags (Specializations) -->
            <div class="transfer-tags-container">
              <button 
                type="button" 
                class="tag-chip-btn" 
                [class.active]="selectedSpecializationFilter() === 'Todos'"
                (click)="selectedSpecializationFilter.set('Todos')"
              >
                Todos
              </button>
              @for (spec of availableSpecializations(); track spec) {
                <button 
                  type="button" 
                  class="tag-chip-btn" 
                  [class.active]="selectedSpecializationFilter() === spec"
                  (click)="selectedSpecializationFilter.set(spec)"
                >
                  {{ spec }}
                </button>
              }
            </div>
            
            <!-- Online / Offline status toggle -->
            <div class="status-filters-container">
              <button 
                type="button" 
                class="status-filter-btn" 
                [class.active]="onlineStatusFilter() === 'online'"
                (click)="onlineStatusFilter.set('online')"
              >
                <span class="status-dot green"></span>
                En línea
              </button>
              <button 
                type="button" 
                class="status-filter-btn" 
                [class.active]="onlineStatusFilter() === 'offline'"
                (click)="onlineStatusFilter.set('offline')"
              >
                <span class="status-dot gray"></span>
                Fuera de línea
              </button>
            </div>
            
            <!-- Agents List -->
            <div class="transfer-agents-list">
              @for (agent of filteredAgentsForTransfer(); track agent.id) {
                <div 
                  class="agent-transfer-row"
                  [class.selected]="selectedTransferAgentId() === agent.id"
                  [class.disabled]="!agent.is_active"
                  (click)="selectAgentForTransfer(agent)"
                >
                  <div class="agent-avatar-circle">
                    {{ getAgentInitials(agent) }}
                    <span class="avatar-status-dot" [class.online]="agent.is_active"></span>
                  </div>
                  
                  <div class="agent-info-col">
                    <span class="agent-name-text">{{ agent.first_name }} {{ agent.last_name }}</span>
                    <span class="agent-spec-text">{{ agent.specialization }}</span>
                  </div>
                  
                  <div class="agent-chats-col">
                    @if (agent.is_active) {
                      <div class="active-chats-badge">
                        <span class="material-icons chat-icon">chat_bubble_outline</span>
                        <span>{{ agent.active_chats }} {{ agent.active_chats === 1 ? 'chat' : 'chats' }}</span>
                      </div>
                    } @else {
                      <span class="no-available-text">No disponible</span>
                    }
                  </div>
                </div>
              } @empty {
                <div class="empty-agents-message">
                  No se encontraron agentes que coincidan con los filtros.
                </div>
              }
            </div>
            
            <!-- Reason Textarea -->
            <div class="transfer-reason-container">
              <label class="reason-label">Motivo de la transferencia (Obligatorio)</label>
              <textarea 
                placeholder="Escribe el motivo detallado de la transferencia aquí..."
                [ngModel]="transferReason()"
                (ngModelChange)="transferReason.set($event)"
                rows="3"
                required
              ></textarea>
            </div>
            
            <!-- Modal Actions -->
            <div class="transfer-modal-actions">
              <span class="selected-agent-indicator">
                @if (selectedTransferAgentId()) {
                  Transferir a: <strong>{{ getSelectedAgentName() }}</strong>
                } @else {
                  Selecciona un agente disponible
                }
              </span>
              
              <div class="modal-buttons-group">
                <button type="button" class="cancel-modal-btn" (click)="closeTransferModal()">
                  Cancelar
                </button>
                <button 
                  type="button" 
                  class="confirm-transfer-btn" 
                  [disabled]="isTransferDisabled()"
                  (click)="confirmTransfer()"
                >
                  <span class="material-icons">trending_flat</span>
                  {{ isTransferring() ? 'Transfiriendo...' : 'Transferir' }}
                </button>
              </div>
            </div>
          </div>
        </div>
      }

      <!-- Resolve Confirmation Modal -->
      @if (showResolveConfirmModal()) {
        <div class="confirm-modal-overlay">
          <div class="confirm-modal-container">
            <div class="confirm-modal-content">
              <span class="material-icons confirm-modal-icon">task_alt</span>
              <h3>¿Todo Listo?</h3>
              <p>Al confirmar, el estado de este ticket cambiará a "Resuelto".</p>
            </div>

            <div class="confirm-modal-actions">
              <button type="button" class="cancel-confirm-btn" (click)="closeResolveConfirmation()">
                Cancelar
              </button>
              <button type="button" class="accept-confirm-btn" (click)="confirmResolve()">
                Confirmar
              </button>
            </div>
          </div>
        </div>
      }

      <!-- Priority Change Confirmation Modal -->
      @if (showPriorityConfirmModal()) {
        <div class="confirm-modal-overlay">
          <div class="confirm-modal-container">
            <div class="confirm-modal-content">
              <span class="material-icons confirm-modal-icon blue-icon">low_priority</span>
              <h3>¿Cambiar Prioridad?</h3>
              <p>
                Al confirmar, la prioridad cambiará a "{{ pendingPriorityChange()?.newPriority }}" y el ticket se autoasignará a tu usuario.
              </p>
            </div>

            <div class="confirm-modal-actions">
              <button type="button" class="cancel-confirm-btn" (click)="closePriorityConfirmModal()">
                Cancelar
              </button>
              <button type="button" class="accept-confirm-btn blue-btn" (click)="confirmPriorityChange()">
                Confirmar
              </button>
            </div>
          </div>
        </div>
      }

      <!-- Info / Success Dialogs -->
      @if (showCreateSuccess()) {
        <div class="success-overlay">
          <div class="success-dialog">
            <span class="material-icons success-icon">check_circle</span>
            <h4>Ticket creado correctamente</h4>
            <p class="clarification-text">
              Es posible editar un ticket solo una vez, antes de que un agente responda. Luego de que se inicie la conversación con el agente, el contenido del mismo no podrá ser modificado.
            </p>
            <div class="success-actions">
              <button class="accept-btn" (click)="showCreateSuccess.set(false)">Entendido</button>
            </div>
          </div>
        </div>
      }

      @if (showTransferSuccess()) {
        <div class="success-overlay">
          <div class="success-dialog">
            <span class="material-icons success-icon">check_circle</span>
            <h4>Ticket transferido correctamente</h4>
            <p class="clarification-text">
              El ticket ha sido asignado al nuevo agente y se ha registrado el motivo en el historial del ticket.
            </p>
            <div class="success-actions">
              <button class="accept-btn" (click)="showTransferSuccess.set(false)">Entendido</button>
            </div>
          </div>
        </div>
      }

      @if (showReopenInfo()) {
        <div class="success-overlay">
          <div class="success-dialog">
            <span class="material-icons info-dialog-icon">info</span>
            <h4>Ticket Resuelto</h4>
            <p class="clarification-text">
              Este ticket ha sido marcado como resuelto por el equipo de soporte. Si considerás que el problema aún no fue solucionado, podés reabrirlo automáticamente enviando un nuevo comentario en el historial de mensajes de abajo.
            </p>
            <div class="success-actions">
              <button class="accept-btn blue-btn" (click)="showReopenInfo.set(false)">Entendido</button>
            </div>
          </div>
        </div>
      }

      <!-- Floating Toast Notification -->
      @if (toastMessage(); as message) {
        <div class="toast-notification" [class.chatbot-open]="isChatOpen()" (click)="goToTicketFromToast()">
          <span class="material-icons toast-icon">notifications_active</span>
          <div class="toast-content">
            <span class="toast-title">{{ toastTitle() }}</span>
            <span class="toast-text">{{ message }}</span>
          </div>
          <button class="toast-close" (click)="closeToast($event)">
            <span class="material-icons">close</span>
          </button>
        </div>
      }
    </div>
  `,
  styles: [`
    .icon-xs { font-size: 12px; vertical-align: middle; }
    .icon-sm { font-size: 14px; vertical-align: middle; }
    .icon-md { font-size: 16px; vertical-align: middle; }
    .hidden-file-input { display: none; }
    .tag-error { display: block; margin-top: 4px; }

    .label-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
    }

    .char-counter {
      font-size: 11px;
      color: #90A4AE;
    }

    .close-requested-banner {
      display: flex;
      align-items: center;
      gap: 16px;
      padding: 16px 20px;
      background: #E8F5E9;
      border: 1px solid #C8E6C9;
      border-radius: 12px;
      margin: 15px 0;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.03);
    }

    .close-requested-banner .info-icon { color: #2E7D32; font-size: 24px; }
    .close-requested-banner .banner-content { flex: 1; }
    .close-requested-banner .banner-title {
      font-family: var(--font-heading);
      font-weight: 600;
      color: #1B5E20;
      margin: 0 0 4px 0;
      font-size: 14px;
    }
    .close-requested-banner .banner-text {
      font-family: var(--font-body);
      color: #388E3C;
      margin: 0;
      font-size: 13px;
    }
    .close-requested-banner .banner-actions { display: flex; gap: 10px; }
    .close-requested-banner button {
      padding: 8px 14px;
      font-size: 13px;
      font-weight: 600;
      border-radius: 8px;
      cursor: pointer;
      font-family: var(--font-body);
      transition: all 0.2s ease;
    }
    .close-requested-banner .reject-btn {
      background: transparent;
      border: 1px solid #81C784;
      color: #2E7D32;
    }
    .close-requested-banner .reject-btn:hover {
      background: rgba(46, 125, 50, 0.05);
      border-color: #2E7D32;
    }
    .close-requested-banner .confirm-btn {
      background: #2E7D32;
      border: 1px solid #2E7D32;
      color: #ffffff;
    }
    .close-requested-banner .confirm-btn:hover {
      background: #1B5E20;
      border-color: #1B5E20;
    }

    .lazy-placeholder {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      height: 400px;
      color: var(--color-text-muted);
      gap: 16px;
    }

    .loading-spin {
      font-size: 32px;
      animation: spin 1.2s linear infinite;
    }

    @keyframes spin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }

    .lazy-placeholder p { font-family: var(--font-body); font-size: 14px; }
    .tickets-container { width: 100%; height: 100%; }
    .ticket-form-card, .ticket-history-card, .ticket-detail-card { padding: 40px; }

    h2 {
      font-family: var(--font-heading);
      font-size: 22px;
      font-weight: 700;
      color: var(--color-text-primary);
      margin-bottom: 4px;
    }

    .subtitle { font-family: var(--font-body); font-size: 12px; color: var(--color-text-muted); }
    .separator { height: 1px; background-color: var(--color-border); margin: 20px 0; }
    .form-columns { display: flex; gap: 32px; }
    .form-col { flex: 1; display: flex; flex-direction: column; gap: 20px; }
    .form-group { display: flex; flex-direction: column; gap: 8px; }
    .form-group label { font-family: var(--font-body); font-size: 12px; font-weight: 600; color: var(--color-text-primary); }
    .label-with-tooltip { display: flex; align-items: center; gap: 6px; }
    .info-icon { font-size: 14px; color: var(--color-text-muted); cursor: help; }

    .input-container { position: relative; display: flex; align-items: center; }
    .input-icon { position: absolute; left: 12px; color: var(--color-accent-teal); font-size: 18px; }
    .input-container input {
      width: 100%;
      height: 44px;
      padding: 0 12px 0 40px;
      border: 1.5px solid var(--color-border);
      border-radius: var(--radius-input);
      font-family: var(--font-body);
      font-size: 14px;
      color: var(--color-text-primary);
      outline: none;
      transition: border-color 0.2s ease;
      background: var(--color-bg-primary);
    }
    .input-container input:focus { border-color: var(--color-accent-teal); }

    textarea {
      width: 100%;
      height: 160px;
      padding: 12px;
      border: 1.5px solid var(--color-border);
      border-radius: var(--radius-input);
      font-family: var(--font-body);
      font-size: 14px;
      color: var(--color-text-primary);
      outline: none;
      resize: vertical;
      transition: border-color 0.2s ease;
      background: var(--color-bg-primary);
    }
    textarea:focus { border-color: var(--color-accent-teal); }

    .priority-chips-row { display: flex; gap: 12px; }
    .priority-chip {
      flex: 1;
      height: 38px;
      border: 1px solid var(--color-border);
      background-color: var(--color-bg-secondary);
      border-radius: 20px;
      font-family: var(--font-body);
      font-size: 13px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.2s ease;
      color: var(--color-text-primary);
    }
    .priority-chip.active { font-weight: bold; }
    .priority-chip.low.active { background-color: #EDF8F6; border-color: var(--color-success); color: #2E9E7A; }
    .priority-chip.medium.active { background-color: #FFF8E6; border-color: var(--bot-yellow); color: #9A7A00; }
    .priority-chip.high.active { background-color: #FFF3E0; border-color: #FB8C00; color: #E65100; }
    .priority-chip.critica.active { background-color: #FDF2F2; border-color: var(--color-error); color: var(--color-error); }

    .tags-chip-list { margin-top: 4px; }
    ::ng-deep .mdc-evolution-chip-set__chips { gap: 8px !important; }
    ::ng-deep .mat-mdc-standard-chip {
      background-color: var(--color-bg-secondary) !important;
      border: 1px solid var(--color-border) !important;
      border-radius: 16px !important;
      font-family: var(--font-body) !important;
      font-size: 13px !important;
      color: var(--color-text-muted) !important;
      padding: 6px 12px !important;
      min-height: 32px !important;
    }
    ::ng-deep .mat-mdc-standard-chip.mdc-evolution-chip--selected {
      background-color: var(--color-accent-mint) !important;
      border-color: var(--color-accent-teal) !important;
      color: var(--color-text-primary) !important;
    }

    .drag-drop-zone {
      border: 2px dashed var(--color-accent-mint);
      background-color: var(--color-bg-secondary);
      border-radius: 12px;
      height: 80px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 4px;
      cursor: pointer;
      transition: background-color 0.2s ease, border-color 0.2s ease;
      text-align: center;
      padding: 8px;
    }
    .drag-drop-zone:hover, .drag-drop-zone.drag-over {
      background-color: #EEFBF9;
      border-color: var(--color-accent-teal);
    }
    .clip-icon { color: var(--color-accent-teal); font-size: 20px; }
    .drag-drop-zone p { font-family: var(--font-body); font-size: 13px; color: var(--color-text-muted); }
    .attachments-list {
      color: var(--color-text-primary) !important;
      font-weight: 500;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 90%;
    }
    .full-width { grid-column: span 2; margin-top: 16px; }

    .form-actions { display: flex; justify-content: flex-end; gap: 16px; }
    .cancel-btn {
      height: 48px;
      background: transparent;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-button);
      color: var(--color-text-muted);
      font-family: var(--font-body);
      font-size: 14px;
      padding: 0 24px;
      cursor: pointer;
      transition: background-color 0.2s ease;
    }
    .cancel-btn:hover { background-color: var(--color-bg-secondary); }
    .send-btn {
      height: 48px;
      background-color: var(--color-accent-teal);
      color: white;
      border: none;
      border-radius: var(--radius-button);
      font-family: var(--font-heading);
      font-size: 15px;
      font-weight: 600;
      padding: 0 32px;
      cursor: pointer;
      transition: background-color 0.2s;
    }
    .send-btn:hover:not(:disabled) { background-color: var(--color-accent-teal-hover); }
    .send-btn:disabled { opacity: 0.6; cursor: not-allowed; }
    .error-text { color: var(--color-error); font-size: 11px; margin-top: -4px; }

    .history-header { display: flex; justify-content: space-between; align-items: center; }
    .new-ticket-btn {
      height: 38px;
      background: transparent;
      border: 1.5px solid var(--color-accent-teal);
      border-radius: var(--radius-button);
      color: var(--color-accent-teal);
      font-family: var(--font-heading);
      font-weight: 600;
      font-size: 13px;
      padding: 0 20px;
      cursor: pointer;
      transition: all 0.2s ease;
    }
    .new-ticket-btn:hover {
      background-color: var(--color-accent-mint);
      border-color: var(--color-accent-teal);
      color: var(--color-text-primary);
    }

    .tickets-list {
      display: flex;
      flex-direction: column;
      gap: 16px;
      max-height: calc(100vh - 310px);
      overflow-y: auto;
      padding-right: 4px;
    }
    .tickets-list.agent-list { max-height: calc(100vh - 380px); }

    .ticket-item {
      background-color: var(--color-bg-secondary);
      border-radius: 10px;
      padding: 16px;
      display: flex;
      gap: 16px;
      cursor: pointer;
      transition: transform 0.15s ease, box-shadow 0.15s ease;
      border: 1px solid transparent;
    }
    .ticket-item:hover {
      transform: translateY(-2px);
      box-shadow: 0 4px 10px rgba(51, 49, 67, 0.05);
      border-color: var(--color-border);
    }

    .item-avatar {
      width: 36px;
      height: 36px;
      border-radius: 50%;
      background-color: var(--color-accent-mint);
      color: var(--color-text-primary);
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: var(--font-heading);
      font-weight: bold;
      font-size: 15px;
      flex-shrink: 0;
    }

    .item-content { flex: 1; display: flex; flex-direction: column; gap: 4px; }
    .item-top-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      width: 100%;
    }
    .top-row-left {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      color: var(--color-text-muted);
      font-size: 12px;
    }
    .top-row-right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    .user-display-name {
      font-family: var(--font-heading);
      font-size: 15px;
      font-weight: 700;
      color: var(--color-text-primary);
      margin-right: 4px;
    }
    .institution-name-card, .card-date-timestamp { font-weight: 500; }
    .separator-dot { color: var(--color-border); margin: 0 2px; }

    .archive-action-btn {
      background: transparent;
      border: none;
      cursor: pointer;
      color: #78909C;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 4px;
      border-radius: 4px;
      transition: color 0.2s;
    }
    .archive-action-btn:hover { color: #00796B; }
    .archive-action-btn .material-icons { font-size: 20px; }

    .status-badge {
      font-family: var(--font-body);
      font-size: 11px;
      font-weight: 700;
      padding: 4px 10px;
      border-radius: 12px;
      text-transform: capitalize;
      border: 1px solid transparent;
      display: inline-flex;
      align-items: center;
    }
    .status-badge.abierto { background-color: #EDF8F6; color: #2E9E7A; border-color: #C2EDE0; }
    .status-badge.en_progreso { background-color: #FFF3E0; color: #E07B00; border-color: #FFE0B2; }
    .status-badge.transferido { background-color: #E3F2FD; color: #1565C0; border-color: #BBDEFB; }
    .status-badge.reabierto { background-color: #FCE4EC; color: #C2185B; border-color: #F8BBD0; }
    .status-badge.resuelto { background-color: #F5F5F5; color: #616161; border-color: #E0E0E0; }
    .status-badge.cerrado { background-color: #ECEFF1; color: #37474F; border-color: #CFD8DC; }

    .card-priority-dot-indicator {
      font-family: var(--font-body);
      font-size: 11px;
      font-weight: 700;
      padding: 2px 8px;
      border-radius: 12px;
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .card-priority-dot-indicator .priority-bullet { font-size: 14px; line-height: 1; }
    .card-priority-dot-indicator.baja { background-color: #F1F8E9; color: #558B2F; border: 1px solid #DCEDC8; }
    .card-priority-dot-indicator.baja .priority-bullet { color: #7CB342; }
    .card-priority-dot-indicator.media { background-color: #FFFDE7; color: #F57F17; border: 1px solid #FFF9C4; }
    .card-priority-dot-indicator.media .priority-bullet { color: #FBC02D; }
    .card-priority-dot-indicator.alta { background-color: #FFF3E0; color: #E65100; border: 1px solid #FFE0B2; }
    .card-priority-dot-indicator.alta .priority-bullet { color: #FB8C00; }
    .card-priority-dot-indicator.critica { background-color: #FFEBEE; color: #C62828; border: 1px solid #FFCDD2; }
    .card-priority-dot-indicator.critica .priority-bullet { color: #E53935; }

    .time-elapsed-pill {
      font-family: var(--font-body);
      font-size: 11px;
      font-weight: 600;
      background-color: var(--color-accent-teal);
      color: white;
      padding: 2px 8px;
      border-radius: 12px;
    }

    .body-preview {
      font-family: var(--font-body);
      font-size: 13px;
      line-height: 1.45;
      color: var(--color-text-secondary);
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      margin: 6px 0;
    }
    .body-preview-title { color: var(--color-text-primary); font-weight: 600; }

    .agent-card-timestamps {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-bottom: 6px;
    }

    .card-timestamp-info-row {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 12px;
      font-weight: 500;
      padding: 2px 8px;
      border-radius: 6px;
      font-family: var(--font-body);
      width: fit-content;
    }
    .card-timestamp-info-row.assigned { background-color: #EBF4FD; color: #1565C0; margin-bottom: 4px; }
    .card-timestamp-info-row.reopened { background-color: #FFF0F5; color: #C71585; }
    .card-timestamp-info-row.closed { background-color: #E8F5E9; color: #2E7D32; }
    .card-timestamp-info-row.edited { background-color: #ECEFF1; color: #455A64; }

    .agent-specialist-badge-row {
      margin-top: 8px;
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 11px;
      font-weight: 600;
      color: #E65100;
      background-color: #FFF3E0;
      border: 1px solid #FFE0B2;
      padding: 4px 10px;
      border-radius: 8px;
      width: fit-content;
    }

    .user-specialist-badge-row {
      margin-top: 8px;
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 11px;
      font-weight: 600;
      color: #0288D1;
      background-color: #E1F5FE;
      border: 1px solid #B3E5FC;
      padding: 4px 10px;
      border-radius: 8px;
      width: fit-content;
    }

    .item-tags-row {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      margin-top: 6px;
    }
    .item-tag-chip {
      background-color: var(--color-bg-primary);
      border: 1px solid var(--color-border);
      border-radius: 12px;
      padding: 2px 8px;
      font-family: var(--font-body);
      font-size: 11px;
      color: var(--color-text-muted);
    }
    .attachment-indicator {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-family: var(--font-body);
      font-size: 11px;
      font-weight: 600;
      color: #0288D1;
      background-color: #E1F5FE;
      border: 1px solid #B3E5FC;
      padding: 2px 10px;
      border-radius: 12px;
    }

    .empty-state {
      padding: 48px;
      text-align: center;
      color: var(--color-text-muted);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 12px;
    }
    .empty-state .material-icons { font-size: 48px; color: var(--color-border); }
    .empty-state p { font-family: var(--font-body); font-size: 14px; }

    /* Ticket Detail */
    .detail-header { display: flex; justify-content: space-between; align-items: center; }
    .back-btn {
      display: flex;
      align-items: center;
      gap: 6px;
      background: transparent;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-button);
      padding: 8px 16px;
      font-family: var(--font-heading);
      font-weight: 600;
      color: var(--color-text-primary);
      cursor: pointer;
      transition: background-color 0.2s ease;
    }
    .back-btn:hover { background-color: var(--color-bg-secondary); }
    .detail-actions { display: flex; gap: 12px; }
    .edit-btn {
      background: transparent;
      border: 1px solid var(--color-accent-teal);
      color: var(--color-accent-teal);
      border-radius: var(--radius-button);
      padding: 8px 16px;
      font-family: var(--font-heading);
      font-weight: 600;
      display: flex;
      align-items: center;
      gap: 6px;
      cursor: pointer;
      transition: background-color 0.2s;
    }
    .edit-btn:hover { background-color: var(--color-accent-mint); }

    .edit-limit-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background-color: var(--color-bg-secondary);
      border: 1px solid var(--color-border);
      color: var(--color-text-muted);
      padding: 8px 16px;
      border-radius: var(--radius-button);
      font-family: var(--font-heading);
      font-weight: 600;
      font-size: 13px;
    }
    .edit-limit-badge .info-icon { font-size: 18px; color: var(--color-accent-teal); }

    .detail-body { margin-top: 24px; display: flex; flex-direction: column; gap: 24px; }
    .detail-title-section { margin-bottom: 4px; }
    .detail-main-title { font-size: 22px; font-weight: 700; color: var(--color-text-primary); margin: 0; line-height: 1.3; }
    .ticket-creator-subtitle {
      font-size: 14px;
      color: #5f7d8a;
      margin-top: 6px;
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .creator-icon { font-size: 18px; color: #7b95a0; }
    .creator-name { font-weight: 600; color: #26374e; }

    .detail-info-row { display: flex; gap: 32px; flex-wrap: wrap; }
    .info-block { display: flex; flex-direction: column; gap: 6px; }
    .info-label { font-family: var(--font-body); font-size: 11px; color: var(--color-text-muted); text-transform: uppercase; font-weight: 600; }
    .info-value { font-family: var(--font-body); font-size: 14px; font-weight: bold; color: var(--color-text-primary); }
    .info-value-assigned { color: var(--bot-blue); }
    .info-value-reopened { color: #C71585; font-weight: 600; }
    .info-value-resolved { color: #2E7D32; font-weight: 600; }
    .info-value-edited { color: #455A64; font-weight: 600; }
    .status-badges-inline { display: inline-flex; gap: 4px; align-items: center; }

    .detail-specialist-badge {
      padding: 12px 16px;
      border-radius: 8px;
      font-family: var(--font-body);
      font-size: 13px;
      display: flex;
      align-items: center;
      gap: 8px;
      font-weight: 600;
      width: fit-content;
    }
    .detail-specialist-badge .material-icons { font-size: 18px; }
    .detail-specialist-badge.agent-variant { background: #FFF3E0; border: 1px solid #FFE0B2; color: #E65100; }
    .detail-specialist-badge.user-variant { background: #E1F5FE; border: 1px solid #B3E5FC; color: #0288D1; }

    .transfer-reason-card {
      background: #FFF9C4;
      border: 1px solid #FFF59D;
      padding: 15px;
      border-radius: 8px;
      color: #5D4037;
      font-family: var(--font-body);
      font-size: 13px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .transfer-reason-title { display: flex; align-items: center; gap: 6px; font-weight: 700; }
    .transfer-reason-title .material-icons { font-size: 18px; color: #F57F17; }
    .transfer-reason-text { margin: 0; line-height: 1.5; font-style: italic; }

    .priority-badge {
      font-family: var(--font-body);
      font-size: 13px;
      font-weight: bold;
      padding: 4px 12px;
      border-radius: 12px;
      width: fit-content;
      text-transform: capitalize;
    }
    .priority-badge.baja { background-color: #EDF8F6; color: #2E9E7A; }
    .priority-badge.media { background-color: #FFF8E6; color: #9A7A00; }
    .priority-badge.alta { background-color: #FFF3E0; color: #E65100; }
    .priority-badge.critica { background-color: #FDF2F2; color: var(--color-error); }

    .priority-select-agent {
      font-family: var(--font-body);
      font-size: 13px;
      font-weight: 700;
      padding: 6px 28px 6px 12px;
      border-radius: 20px;
      width: fit-content;
      text-transform: capitalize;
      border: 1px solid transparent;
      outline: none;
      cursor: pointer;
      appearance: none;
      transition: all 0.2s ease;
      box-shadow: 0 2px 4px rgba(0, 0, 0, 0.05);
      background-repeat: no-repeat;
      background-position: right 10px center;
      background-size: 12px;
    }
    .priority-select-agent:hover:not(:disabled) {
      box-shadow: 0 4px 8px rgba(0, 0, 0, 0.08);
      transform: translateY(-1px);
    }
    .priority-select-agent:disabled {
      opacity: 0.6;
      cursor: not-allowed;
      box-shadow: none;
      transform: none;
    }
    .priority-select-agent.baja { 
      background-color: #EDF8F6; 
      color: #2E9E7A; 
      border-color: #2E9E7A80; 
      background-image: url("data:image/svg+xml;charset=UTF-8,%3csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%232E9E7A' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3e%3cpolyline points='6 9 12 15 18 9'%3e%3c/polyline%3e%3c/svg%3e");
    }
    .priority-select-agent.media {
      background-color: #FFF8E6;
      color: #9A7A00;
      border-color: #9A7A0080;
      background-image: url("data:image/svg+xml;charset=UTF-8,%3csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%239A7A00' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3e%3cpolyline points='6 9 12 15 18 9'%3e%3c/polyline%3e%3c/svg%3e");
    }
    .priority-select-agent.alta {
      background-color: #FFF3E0;
      color: #E65100;
      border-color: #E6510080;
      background-image: url("data:image/svg+xml;charset=UTF-8,%3csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23E65100' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3e%3cpolyline points='6 9 12 15 18 9'%3e%3c/polyline%3e%3c/svg%3e");
    }
    .priority-select-agent.critica {
      background-color: #FDF2F2;
      color: var(--color-error);
      border-color: var(--color-error);
      background-image: url("data:image/svg+xml;charset=UTF-8,%3csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23e05858' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3e%3cpolyline points='6 9 12 15 18 9'%3e%3c/polyline%3e%3c/svg%3e");
    }

    .detail-description-section h4, .detail-attachments-section h4 {
      font-family: var(--font-heading);
      font-size: 15px;
      font-weight: 700;
      color: var(--color-text-primary);
      margin-bottom: 8px;
    }
    .description-text {
      font-family: var(--font-body);
      font-size: 14px;
      line-height: 1.6;
      color: var(--color-text-primary);
      background-color: var(--color-bg-secondary);
      padding: 16px;
      border-radius: var(--radius-input);
      border: 1px solid var(--color-border);
      white-space: pre-wrap;
    }

    .attachments-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 12px; }
    .attachment-file-card {
      background-color: var(--color-bg-primary);
      border: 1.5px solid var(--color-border);
      border-radius: 8px;
      padding: 10px;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .attachment-file-card .material-icons { color: var(--color-accent-teal); }
    .attachment-file-card .file-name {
      font-family: var(--font-body);
      font-size: 12px;
      color: var(--color-text-primary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .edit-form {
      display: flex;
      flex-direction: column;
      gap: 20px;
      background-color: var(--color-bg-secondary);
      padding: 24px;
      border-radius: var(--radius-card);
      border: 1px solid var(--color-border);
    }
    .edit-textarea { height: 140px; background: white; }
    .edit-actions { display: flex; gap: 12px; justify-content: flex-end; }
    .cancel-btn-edit {
      height: 40px;
      background: transparent;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-button);
      color: var(--color-text-muted);
      font-family: var(--font-body);
      padding: 0 20px;
      cursor: pointer;
    }
    .cancel-btn-edit:hover { background-color: rgba(0, 0, 0, 0.03); }
    .save-btn {
      height: 40px;
      background-color: var(--color-success);
      color: white;
      border: none;
      border-radius: var(--radius-button);
      font-family: var(--font-heading);
      font-weight: 600;
      padding: 0 24px;
      cursor: pointer;
    }
    .save-btn:disabled { opacity: 0.6; cursor: not-allowed; }

    /* Comments Thread */
    .comments-section { margin-top: 32px; border-top: 1px solid var(--color-border); padding-top: 24px; }
    .comments-section h3 { font-family: var(--font-heading); font-size: 16px; color: var(--color-text-primary); margin-bottom: 16px; }
    .comments-list {
      display: flex;
      flex-direction: column;
      gap: 16px;
      max-height: 300px;
      overflow-y: auto;
      margin-bottom: 24px;
      padding-right: 8px;
    }
    .comment-item {
      background-color: var(--color-bg-secondary);
      border-radius: var(--radius-input);
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      border: 1px solid var(--color-border);
      max-width: 85%;
    }
    .comment-item.user { align-self: flex-start; border-left: 3px solid var(--color-accent-teal); }
    .comment-item.agent, .comment-item.owner, .comment-item.admin {
      align-self: flex-end;
      background-color: #EBF4FD;
      border-color: #B2D4FC;
      border-right: 3px solid var(--bot-blue);
    }
    .comment-header { display: flex; justify-content: space-between; font-size: 11px; color: var(--color-text-muted); gap: 16px; }
    .comment-sender { font-weight: bold; font-family: var(--font-heading); }
    .comment-body { font-family: var(--font-body); font-size: 13px; color: var(--color-text-primary); line-height: 1.5; white-space: pre-wrap; margin: 0; }

    .add-comment-form { display: flex; flex-direction: column; gap: 12px; }
    .add-comment-form textarea { height: 120px; padding: 10px; }
    .comment-actions-row { display: flex; justify-content: space-between; align-items: center; width: 100%; margin-top: 8px; }
    .comment-submit-btn {
      align-self: flex-end;
      height: 38px;
      background-color: var(--color-accent-teal);
      color: white;
      border: none;
      border-radius: var(--radius-button);
      padding: 0 20px;
      font-family: var(--font-heading);
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .comment-submit-btn:hover:not(:disabled) { background-color: var(--color-accent-teal-hover); }
    .comment-submit-btn:disabled { opacity: 0.6; cursor: not-allowed; }

    .comment-blocked-message {
      margin-top: 15px;
      padding: 15px;
      background: #FFF9C4;
      border-radius: 8px;
      color: #5D4037;
      font-weight: 500;
      text-align: center;
      border: 1px solid #FFF59D;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
    }

    .kb-shortcut-btn {
      display: flex;
      align-items: center;
      gap: 6px;
      height: 36px;
      padding: 0 16px;
      border-radius: 18px;
      border: 1px solid var(--color-border);
      background-color: var(--color-bg-primary);
      color: var(--color-text-muted);
      cursor: pointer;
      transition: all 0.2s ease;
      box-shadow: 0 2px 5px rgba(0, 0, 0, 0.05);
      font-family: var(--font-heading);
      font-size: 13px;
      font-weight: 600;
    }
    .kb-shortcut-btn:hover {
      background-color: var(--color-bg-secondary);
      border-color: var(--color-accent-teal);
      color: var(--color-accent-teal);
      transform: translateY(-1px);
    }

    /* Admin Controls */
    .admin-controls-card {
      background-color: var(--color-bg-secondary);
      border: 1.5px solid var(--color-border);
      border-radius: var(--radius-card);
      padding: 20px;
    }
    .admin-controls-card.info-only {
      display: flex;
      align-items: center;
      gap: 10px;
      background-color: #EBF4FD;
      border-color: #B2D4FC;
      color: #1565C0;
      font-size: 13.5px;
    }
    .admin-controls-card h4 {
      font-family: var(--font-heading);
      font-size: 15px;
      font-weight: 700;
      color: var(--color-text-primary);
      margin: 0 0 12px 0;
    }
    .admin-actions-toolbar { display: flex; align-items: center; gap: 24px; flex-wrap: wrap; }
    .status-buttons-group { display: flex; flex-direction: column; gap: 6px; }
    .separator-v { width: 1px; height: 40px; background-color: var(--color-border); align-self: center; }

    .resolve-action-btn {
      background-color: var(--color-success);
      color: white;
      border: none;
      border-radius: 8px;
      padding: 8px 16px;
      font-family: var(--font-heading);
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: background-color 0.2s, transform 0.1s;
    }
    .resolve-action-btn:hover:not(:disabled) { background-color: #2E7D32; }
    .resolve-action-btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .ticket-resolved-badge-large {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--color-success);
      font-family: var(--font-heading);
      font-size: 14px;
      font-weight: 600;
    }
    .transfer-action-btn {
      background-color: #0288D1;
      color: white;
      border: none;
      border-radius: 8px;
      padding: 8px 16px;
      font-family: var(--font-heading);
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: background-color 0.2s, transform 0.1s;
    }
    .transfer-action-btn:hover { background-color: #0277BD; }

    /* Agent Stats & Tabs */
    .agent-stats-row {
      display: grid;
      grid-template-columns: repeat(6, 1fr);
      gap: 16px;
      margin: 12px 0 24px 0;
    }
    .stat-card {
      background: white;
      border: 1px solid var(--color-border);
      border-radius: 12px;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      cursor: pointer;
      box-shadow: 0 2px 4px rgba(0, 0, 0, 0.02);
      transition: transform 0.2s ease, box-shadow 0.2s ease;
    }
    .stat-card:hover { transform: translateY(-2px); box-shadow: 0 4px 8px rgba(0, 0, 0, 0.04); }
    .stat-card .stat-label { font-family: var(--font-body); font-size: 13px; color: var(--color-text-muted); font-weight: 500; }
    .stat-card .stat-value { font-family: var(--font-heading); font-size: 28px; font-weight: 700; line-height: 1; }
    .stat-card.total .stat-value { color: #37474F; }
    .stat-card.abiertos .stat-value { color: #2E9E7A; }
    .stat-card.progreso .stat-value { color: #E07B00; }
    .stat-card.reabiertos .stat-value { color: #C2185B; }
    .stat-card.transferidos .stat-value { color: #1565C0; }
    .stat-card.resueltos .stat-value { color: #455A64; }

    .agent-tabs-container {
      display: flex;
      align-items: center;
      gap: 16px;
      margin-bottom: 16px;
      padding: 0 4px;
      width: 100%;
    }
    .funnel-icon { color: #90A4AE; font-size: 20px; flex-shrink: 0; margin-left: 4px; }
    .agent-tabs { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    .agent-tab-btn {
      padding: 6px 16px;
      border: 1px solid #E0E0E0;
      background: white;
      font-family: var(--font-body);
      font-size: 13px;
      font-weight: 500;
      color: #546E7A;
      cursor: pointer;
      border-radius: 20px;
      transition: all 0.2s ease;
    }
    .agent-tab-btn:hover { border-color: #B0BEC5; color: #37474F; background-color: #F5F7F8; }
    .agent-tab-btn.active { background-color: #2C2A38; color: white; border-color: #2C2A38; font-weight: 600; }

    .agent-search-bar {
      display: flex;
      align-items: center;
      background-color: #FAFAFA;
      border: 1.5px solid var(--color-border);
      border-radius: 20px;
      padding: 0 16px;
      height: 40px;
      gap: 8px;
      width: 320px;
      flex-shrink: 0;
    }
    .agent-search-bar:focus-within { border-color: var(--color-accent-teal); }
    .agent-search-bar input {
      border: none;
      background: transparent;
      outline: none;
      font-family: var(--font-body);
      font-size: 14px;
      color: var(--color-text-primary);
      width: 100%;
    }
    .agent-search-bar .search-icon { color: var(--color-text-secondary); font-size: 20px; }

    /* User Filters */
    .user-filters-container {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
      margin: 16px 0;
      background-color: var(--color-bg-secondary);
      padding: 10px 14px;
      border-radius: var(--radius-card);
      border: 1px solid var(--color-border);
    }
    .user-search-bar {
      display: flex;
      align-items: center;
      background-color: var(--color-bg-primary);
      border: 1.5px solid var(--color-border);
      border-radius: 20px;
      padding: 0 12px;
      height: 34px;
      gap: 6px;
      flex: 2;
      min-width: 250px;
    }
    .user-search-bar:focus-within { border-color: var(--color-accent-teal); }
    .user-search-bar input {
      border: none;
      background: transparent;
      outline: none;
      font-family: var(--font-body);
      font-size: 13px;
      color: var(--color-text-primary);
      width: 100%;
    }
    .user-search-bar .search-icon { color: var(--color-text-muted); font-size: 18px; }
    .user-search-bar .clear-search-btn {
      background: transparent;
      border: none;
      color: var(--color-text-muted);
      cursor: pointer;
      display: flex;
      align-items: center;
      padding: 2px;
      border-radius: 50%;
    }
    .user-filter-controls { display: flex; align-items: center; gap: 12px; flex: 3; flex-wrap: wrap; }
    .user-filter-controls .filter-group { display: flex; align-items: center; gap: 6px; flex: 1; min-width: 160px; }
    .user-filter-controls label { font-size: 10px; font-weight: 700; color: var(--color-text-muted); text-transform: uppercase; white-space: nowrap; }
    .user-filter-controls .select-wrapper {
      position: relative;
      display: flex;
      align-items: center;
      background-color: var(--color-bg-primary);
      border: 1.5px solid var(--color-border);
      border-radius: 6px;
      height: 32px;
      padding: 0 8px;
      flex: 1;
    }
    .user-filter-controls .select-icon { color: var(--color-text-muted); font-size: 16px; margin-right: 4px; pointer-events: none; }
    .user-filter-controls select {
      border: none;
      background: transparent;
      outline: none;
      font-family: var(--font-body);
      font-size: 12.5px;
      color: var(--color-text-primary);
      width: 100%;
      cursor: pointer;
      appearance: none;
      padding-right: 20px;
    }
    .user-filter-controls .select-wrapper::after {
      content: 'expand_more';
      font-family: 'Material Icons';
      position: absolute;
      right: 8px;
      color: var(--color-text-muted);
      font-size: 16px;
      pointer-events: none;
    }
    .user-filter-controls .clear-filters-btn {
      display: flex;
      align-items: center;
      gap: 4px;
      background-color: transparent;
      border: 1.5px solid var(--color-error);
      color: var(--color-error);
      padding: 0 12px;
      height: 32px;
      border-radius: 6px;
      font-weight: 600;
      font-size: 12px;
      cursor: pointer;
      white-space: nowrap;
    }
    .user-filter-controls .clear-filters-btn:hover { background-color: var(--color-error); color: white; }

    .new-ticket-badge {
      background-color: var(--bot-orange);
      color: white;
      font-size: 10px;
      font-weight: 700;
      padding: 2px 8px;
      border-radius: 12px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }

    .system-comment-notice {
      align-self: center;
      background-color: #E3F2FD;
      border: 1px solid #BBDEFB;
      border-radius: 8px;
      padding: 10px 16px;
      color: #0D47A1;
      font-family: var(--font-body);
      font-size: 13px;
      font-weight: 500;
      display: flex;
      align-items: center;
      gap: 6px;
      transition: background-color 0.2s, transform 0.1s;
      outline: none;
    }
    .resolve-action-btn:hover:not(:disabled) {
      background-color: #2E7D32;
    }
    .resolve-action-btn:active:not(:disabled) {
      transform: scale(0.97);
    }
    .resolve-action-btn:disabled {
      opacity: 0.55;
      cursor: not-allowed;
      background-color: #90A4AE;
    }
    .ticket-resolved-badge-large {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--color-success);
      font-family: var(--font-heading);
      font-size: 14px;
      font-weight: 600;
    }

    /* Confirm & Success Modals */
    .confirm-modal-overlay, .success-overlay {
      position: fixed;
      top: 0;
      left: 0;
      width: 100vw;
      height: 100vh;
      background-color: rgba(51, 49, 67, 0.5);
      backdrop-filter: blur(4px);
      z-index: 9999;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .confirm-modal-container {
      background-color: #ffffff;
      width: 380px;
      max-width: 90%;
      border-radius: 16px;
      box-shadow: 0 10px 30px rgba(51, 49, 67, 0.15);
      padding: 24px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 16px;
      border: 1px solid var(--color-border);
    }
    .confirm-modal-content { text-align: center; display: flex; flex-direction: column; align-items: center; gap: 12px; }
    .confirm-modal-icon { font-size: 48px; color: var(--color-success); background-color: rgba(76, 175, 130, 0.1); padding: 12px; border-radius: 50%; }
    .confirm-modal-icon.blue-icon { color: var(--bot-blue); background-color: rgba(64, 141, 243, 0.1); }
    .confirm-modal-content h3 { font-size: 20px; font-weight: 700; color: var(--color-text-primary); margin: 0; font-family: var(--font-heading); }
    .confirm-modal-content p { font-size: 13.5px; color: var(--color-text-muted); line-height: 1.5; margin: 0; font-family: var(--font-body); }
    .confirm-modal-actions { display: flex; gap: 12px; width: 100%; margin-top: 8px; }
    .confirm-modal-actions button {
      flex: 1;
      height: 40px;
      border-radius: 20px;
      font-weight: 600;
      font-size: 13.5px;
      font-family: var(--font-heading);
      cursor: pointer;
      border: none;
    }
    .cancel-confirm-btn { background-color: var(--color-bg-secondary); border: 1px solid var(--color-border) !important; color: var(--color-text-primary); }
    .accept-confirm-btn { background-color: var(--color-success); color: white; }
    .accept-confirm-btn.blue-btn, .success-actions .accept-btn.blue-btn { background-color: var(--bot-blue); }

    .success-dialog {
      background-color: var(--color-bg-primary, #fff);
      padding: 32px;
      border-radius: 16px;
      width: 90%;
      max-width: 450px;
      text-align: center;
      box-shadow: 0 10px 25px rgba(0, 0, 0, 0.2);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 16px;
    }
    .success-icon { font-size: 54px; color: var(--color-success, #2E9E7A); }
    .info-dialog-icon { font-size: 54px; color: var(--bot-blue); }
    .success-dialog h4 { margin: 0; font-family: var(--font-heading); font-size: 20px; font-weight: 700; color: var(--color-text-primary); }
    .clarification-text { margin: 0; font-family: var(--font-body); font-size: 14px; line-height: 1.6; color: var(--color-text-secondary); }
    .success-actions { margin-top: 8px; width: 100%; }
    .success-actions .accept-btn {
      width: 100%;
      height: 44px;
      background-color: var(--color-accent-teal);
      color: white;
      border: none;
      border-radius: var(--radius-button, 8px);
      font-family: var(--font-heading);
      font-weight: 600;
      font-size: 15px;
      cursor: pointer;
    }

    /* Toast */
    .toast-notification {
      position: fixed;
      bottom: 24px;
      right: 24px;
      background-color: var(--color-bg-primary);
      border: 1px solid var(--color-border);
      border-left: 4px solid var(--bot-blue);
      border-radius: 12px;
      padding: 16px;
      box-shadow: var(--shadow-bot-chat);
      z-index: 10000;
      display: flex;
      align-items: center;
      gap: 12px;
      cursor: pointer;
      max-width: 380px;
      transition: all 0.2s ease;
    }
    .toast-notification.chatbot-open { bottom: 600px; }
    .toast-icon { color: var(--bot-blue); font-size: 24px; background-color: rgba(64, 141, 243, 0.1); padding: 8px; border-radius: 50%; }
    .toast-content { display: flex; flex-direction: column; gap: 4px; padding-right: 8px; }
    .toast-title { font-family: var(--font-heading); font-weight: 700; font-size: 13px; color: var(--color-text-primary); }
    .toast-text { font-family: var(--font-body); font-size: 12px; color: var(--color-text-muted); line-height: 1.4; }
    .toast-close {
      background: none;
      border: none;
      cursor: pointer;
      color: var(--color-text-muted);
      padding: 4px;
      display: flex;
      align-items: center;
      border-radius: 50%;
      border: 2px solid #ffffff;
      position: absolute;
      bottom: 0px;
      right: 0px;
      background-color: #a0aec0;
    }
    
    .avatar-status-dot.online {
      background-color: #48bb78;
    }
    
    .agent-info-col {
      display: flex;
      flex-direction: column;
      flex: 1;
      text-align: left;
    }
    
    .agent-name-text {
      font-size: 15px;
      font-weight: 600;
      color: #2d3748;
    }
    
    .agent-spec-text {
      font-size: 13px;
      color: #718096;
      margin-top: 2px;
    }
    
    .agent-chats-col {
      display: flex;
      align-items: center;
    }
    
    .active-chats-badge {
      display: flex;
      align-items: center;
      gap: 6px;
      color: #718096;
      font-size: 14px;
    }
    
    .active-chats-badge .chat-icon {
      font-size: 18px;
    }
    
    .no-available-text {
      color: #a0aec0;
      font-size: 14px;
      font-style: italic;
    }
    
    .empty-agents-message {
      padding: 30px;
      text-align: center;
      color: #718096;
      font-size: 15px;
    }
    
    .transfer-reason-container {
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin-bottom: 24px;
      text-align: left;
    }
    
    .reason-label {
      font-size: 14px;
      font-weight: 600;
      color: #4a5568;
    }
    
    .transfer-reason-container textarea {
      padding: 10px 12px;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      font-family: inherit;
      font-size: 14px;
      outline: none;
      resize: none;
      height: 65px;
      box-sizing: border-box;
      transition: border-color 0.2s;
    }
    
    .transfer-reason-container textarea:focus {
      border-color: #3182ce;
    }
    
    .transfer-modal-actions {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-top: 15px;
      padding-top: 15px;
      border-top: 1px solid #edf2f7;
    }
    
    .selected-agent-indicator {
      font-size: 14px;
      color: #718096;
    }
    
    .modal-buttons-group {
      display: flex;
      gap: 12px;
    }
    
    .cancel-modal-btn {
      background-color: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      padding: 10px 20px;
      font-size: 14px;
      font-weight: 600;
      color: #4a5568;
      cursor: pointer;
      transition: background-color 0.2s;
    }
    
    .cancel-modal-btn:hover {
      background-color: #f7fafc;
    }
    
    .confirm-transfer-btn {
      background-color: #3182ce;
      border: none;
      border-radius: 12px;
      padding: 10px 20px;
      font-size: 14px;
      font-weight: 600;
      color: #ffffff;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 8px;
      transition: background-color 0.2s;
    }
    
    .confirm-transfer-btn:hover {
      background-color: #2b6cb0;
    }
    
    .confirm-transfer-btn:disabled {
      background-color: #cbd5e0;
      cursor: not-allowed;
    }
    
    .transfer-modal-btn {
      display: flex;
      align-items: center;
      gap: 6px;
      background-color: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 8px 14px;
      font-size: 14px;
      font-weight: 500;
      color: #4a5568;
      cursor: pointer;
      transition: background-color 0.2s;
    }

    .transfer-action-btn {
      background-color: #0288D1;
      color: white;
      border: none;
      border-radius: 8px;
      padding: 8px 16px;
      font-family: var(--font-heading);
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: background-color 0.2s, transform 0.1s;
      outline: none;
    }
    .transfer-action-btn:hover:not(:disabled) {
      background-color: #0277BD;
    }
    .transfer-action-btn:active:not(:disabled) {
      transform: scale(0.97);
    }
    .transfer-action-btn:disabled {
      opacity: 0.55;
      cursor: not-allowed;
      background-color: #90A4AE;
    }
    
    .transfer-modal-btn:hover {
      background-color: #f7fafc;
      border-color: #cbd5e0;
    }
    
    .transfer-modal-btn .material-icons {
      font-size: 18px;
    }

    /* Popups and distinct alerts styles */
    .success-overlay {
      position: fixed;
      top: 0;
      left: 0;
      width: 100vw;
      height: 100vh;
      background-color: rgba(51, 49, 67, 0.6);
      backdrop-filter: blur(4px);
      z-index: 9999;
      display: flex;
      align-items: center;
      justify-content: center;
      animation: fadeIn 0.25s ease-out;
    }

    .success-dialog {
      background-color: var(--color-bg-primary, #fff);
      padding: 32px;
      border-radius: 16px;
      width: 90%;
      max-width: 450px;
      text-align: center;
      box-shadow: 0 10px 25px rgba(0,0,0,0.2);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 16px;
      animation: scaleIn 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
    }

    .success-icon {
      font-size: 54px;
      color: var(--color-success, #2E9E7A);
    }

    .success-dialog h4 {
      margin: 0;
      font-family: var(--font-heading);
      font-size: 20px;
      font-weight: 700;
      color: var(--color-text-primary);
    }

    .clarification-text {
      margin: 0;
      font-family: var(--font-body);
      font-size: 14px;
      line-height: 1.6;
      color: var(--color-text-secondary);
    }

    .success-actions {
      margin-top: 8px;
      width: 100%;
    }

    .success-actions .accept-btn {
      width: 100%;
      height: 44px;
      background-color: var(--color-accent-teal);
      color: white;
      border: none;
      border-radius: var(--radius-button, 8px);
      font-family: var(--font-heading);
      font-weight: 600;
      font-size: 15px;
      cursor: pointer;
      transition: background-color 0.2s ease;
    }

    .success-actions .accept-btn:hover {
      background-color: var(--color-accent-teal-hover);
    }

    /* System notifications in message history thread */
    .system-comment-notice {
      align-self: center;
      background-color: #E3F2FD;
      border: 1px solid #BBDEFB;
      border-radius: 8px;
      padding: 10px 16px;
      color: #0D47A1;
      font-family: var(--font-body);
      font-size: 13px;
      font-weight: 500;
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      max-width: 90%;
      box-shadow: 0 2px 4px rgba(0,0,0,0.02);
      box-sizing: border-box;
    }

    .comment-time-system {
      font-size: 10px;
      color: #1565C0;
      margin-left: auto;
      flex-shrink: 0;
    }

    @keyframes fadeIn {
      from { opacity: 0; }
      to { opacity: 1; }
    }

    @keyframes scaleIn {
      from { transform: scale(0.9); opacity: 0; }
      to { transform: scale(1); opacity: 1; }
    }

    .status-badge.unread-response-badge {
      background-color: rgba(64, 141, 243, 0.15) !important;
      color: var(--bot-blue) !important;
      border: 1.5px solid rgba(64, 141, 243, 0.3) !important;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0 !important;
      width: 22px;
      height: 22px;
      border-radius: 50% !important;
      animation: heartbeat 1.5s infinite ease-in-out;
    }

    @keyframes heartbeat {
      0% {
        transform: scale(1);
      }
      14% {
        transform: scale(1.2);
      }
      28% {
        transform: scale(1);
      }
      42% {
        transform: scale(1.2);
      }
      70% {
        transform: scale(1);
      }
    }

    .toast-notification {
      position: fixed;
      bottom: 24px;
      right: 24px;
      background-color: var(--color-bg-primary);
      border: 1px solid var(--color-border);
      border-left: 4px solid var(--bot-blue);
      border-radius: 12px;
      padding: 16px;
      box-shadow: var(--shadow-bot-chat);
      z-index: 10000;
      display: flex;
      align-items: center;
      gap: 12px;
      cursor: pointer;
      animation: slideInRight 0.35s cubic-bezier(0.16, 1, 0.3, 1);
      max-width: 380px;
      transition: all 0.2s ease;
    }

    .toast-notification.chatbot-open {
      bottom: 600px;
    }

    .toast-notification:hover {
      transform: translateY(-2px);
      box-shadow: 0 20px 40px rgba(51, 49, 67, 0.25);
    }

    .toast-icon {
      color: var(--bot-blue);
      font-size: 24px;
      background-color: rgba(64, 141, 243, 0.1);
      padding: 8px;
      border-radius: 50%;
    }

    .toast-content {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding-right: 8px;
    }

    .toast-title {
      font-family: var(--font-heading);
      font-weight: 700;
      font-size: 13px;
      color: var(--color-text-primary);
    }

    .toast-text {
      font-family: var(--font-body);
      font-size: 12px;
      color: var(--color-text-muted);
      line-height: 1.4;
    }

    .toast-close {
      background: none;
      border: none;
      cursor: pointer;
      color: var(--color-text-muted);
      padding: 4px;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: 50%;
      transition: background-color 0.2s;
      margin-left: auto;
      flex-shrink: 0;
    }

    .toast-close:hover {
      background-color: var(--color-bg-secondary);
      color: var(--color-text-primary);
    }

    @keyframes slideInRight {
      from {
        transform: translateX(100%);
        opacity: 0;
      }
      to {
        transform: translateX(0);
        opacity: 1;
      }
    }

    /* Resolve Confirmation Modal Styles */
    .confirm-modal-overlay {
      position: fixed;
      top: 0;
      left: 0;
      width: 100vw;
      height: 100vh;
      background-color: rgba(51, 49, 67, 0.4);
      display: flex;
      justify-content: center;
      align-items: center;
      z-index: 1001;
      backdrop-filter: blur(4px);
      animation: modalFadeIn 0.2s ease-out;
    }
    
    @keyframes modalFadeIn {
      from { opacity: 0; }
      to { opacity: 1; }
    }
    
    .confirm-modal-container {
      background-color: #ffffff;
      width: 380px;
      max-width: 90%;
      border-radius: 16px;
      box-shadow: 0 10px 30px rgba(51, 49, 67, 0.15);
      padding: 24px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 16px;
      animation: modalScaleIn 0.25s cubic-bezier(0.16, 1, 0.3, 1);
      border: 1px solid var(--color-border);
    }
    
    @keyframes modalScaleIn {
      from {
        opacity: 0;
        transform: scale(0.95) translateY(10px);
      }
      to {
        opacity: 1;
        transform: scale(1) translateY(0);
      }
    }
    
    .confirm-modal-content {
      text-align: center;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 12px;
    }
    
    .confirm-modal-icon {
      font-size: 48px;
      color: var(--color-success);
      background-color: rgba(76, 175, 130, 0.1);
      padding: 12px;
      border-radius: 50%;
    }
    
    .confirm-modal-content h3 {
      font-size: 20px;
      font-weight: 700;
      color: var(--color-text-primary);
      margin: 0;
      font-family: var(--font-heading);
    }
    
    .confirm-modal-content p {
      font-size: 13.5px;
      color: var(--color-text-muted);
      line-height: 1.5;
      margin: 0;
      font-family: var(--font-body);
    }
    
    .confirm-modal-actions {
      display: flex;
      gap: 12px;
      width: 100%;
      margin-top: 8px;
    }
    
    .confirm-modal-actions button {
      flex: 1;
      height: 40px;
      border-radius: 20px;
      font-weight: 600;
      font-size: 13.5px;
      font-family: var(--font-heading);
      cursor: pointer;
      transition: all 0.2s ease;
      border: none;
      outline: none;
    }
    
    .confirm-modal-actions .cancel-confirm-btn {
      background-color: var(--color-bg-secondary);
      border: 1px solid var(--color-border);
      color: var(--color-text-primary);
    }
    
    .confirm-modal-actions .cancel-confirm-btn:hover {
      background-color: var(--color-border);
    }
    
    .confirm-modal-actions .accept-confirm-btn {
      background-color: var(--color-success);
      color: white;
      box-shadow: 0 4px 12px rgba(76, 175, 130, 0.25);
    }
    
    .confirm-modal-actions .accept-confirm-btn:hover {
      background-color: #3e966e;
      box-shadow: 0 6px 16px rgba(76, 175, 130, 0.35);
      transform: translateY(-1px);
    }
    
    .confirm-modal-actions .accept-confirm-btn:active {
      transform: translateY(0);
    }

    /* KB Shortcut button and action row */
    .comment-actions-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      width: 100%;
      margin-top: 8px;
    }

    .kb-shortcut-btn {
      display: flex;
      align-items: center;
      gap: 6px;
      height: 36px;
      padding: 0 16px;
      border-radius: 18px;
      border: 1px solid var(--color-border);
      background-color: var(--color-bg-primary);
      color: var(--color-text-muted);
      cursor: pointer;
      transition: all 0.2s ease;
      box-shadow: 0 2px 5px rgba(0,0,0,0.05);
      font-family: var(--font-heading);
      font-size: 13px;
      font-weight: 600;
    }

    .kb-shortcut-btn:hover {
      background-color: var(--color-bg-secondary);
      border-color: var(--color-accent-teal);
      color: var(--color-accent-teal);
      transform: translateY(-1px);
      box-shadow: 0 4px 8px rgba(0,0,0,0.08);
    }

    .kb-shortcut-btn:active {
      transform: translateY(0);
    }

    /* KB Popup Styles */
    .kb-popup-overlay {
      position: fixed;
      top: 0;
      left: 0;
      width: 100vw;
      height: 100vh;
      background-color: rgba(51, 49, 67, 0.45);
      backdrop-filter: blur(6px);
      z-index: 9999;
      display: flex;
      align-items: center;
      justify-content: center;
      animation: modalFadeIn 0.2s ease-out;
    }

    .kb-popup-container {
      background-color: var(--color-bg-primary);
      border-radius: var(--radius-card);
      width: 850px;
      max-width: 95%;
      height: 550px;
      max-height: 90vh;
      box-shadow: 0 20px 40px rgba(0, 0, 0, 0.15);
      border: 1px solid var(--color-border);
      display: flex;
      flex-direction: column;
      overflow: hidden;
      animation: modalScaleIn 0.3s cubic-bezier(0.16, 1, 0.3, 1);
    }

    .kb-popup-header {
      padding: 16px 24px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 1px solid var(--color-border);
    }

    .kb-popup-header h3 {
      font-family: var(--font-heading);
      font-size: 16px;
      font-weight: 700;
      color: var(--color-text-primary);
      margin: 0;
    }

    .kb-popup-body-split {
      display: grid;
      grid-template-columns: 350px 1fr;
      flex: 1;
      overflow: hidden;
    }

    .kb-popup-left-panel {
      border-right: 1px solid var(--color-border);
      display: flex;
      flex-direction: column;
      background-color: var(--color-bg-secondary);
      overflow: hidden;
    }

    .kb-popup-search-wrapper {
      padding: 16px;
      position: relative;
      display: flex;
      align-items: center;
      background-color: var(--color-bg-primary);
      border-bottom: 1px solid var(--color-border);
    }

    .kb-popup-search-wrapper .search-icon {
      position: absolute;
      left: 28px;
      color: var(--color-text-muted);
      font-size: 18px;
    }

    .kb-popup-search-wrapper input {
      width: 100%;
      height: 38px;
      padding: 0 12px 0 36px;
      border: 1.5px solid var(--color-border);
      border-radius: var(--radius-input);
      font-family: var(--font-body);
      font-size: 13px;
      color: var(--color-text-primary);
      background-color: var(--color-bg-secondary);
      outline: none;
      transition: all 0.2s ease;
    }

    .kb-popup-search-wrapper input:focus {
      border-color: var(--color-accent-teal);
      background-color: var(--color-bg-primary);
      box-shadow: 0 0 0 3px rgba(119, 194, 216, 0.1);
    }

    .kb-popup-navigation-content {
      flex: 1;
      overflow-y: auto;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .kb-popup-right-panel {
      display: flex;
      flex-direction: column;
      background-color: var(--color-bg-primary);
      overflow: hidden;
    }

    /* FAQ Preview Card inside popup */
    .kb-faq-preview-card {
      padding: 24px;
      display: flex;
      flex-direction: column;
      height: 100%;
      box-sizing: border-box;
    }

    .kb-faq-preview-card .preview-header {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-bottom: 12px;
      text-align: left;
    }

    .kb-faq-preview-card .preview-header h4 {
      font-family: var(--font-heading);
      font-size: 17px;
      font-weight: 700;
      color: var(--color-text-primary);
      margin: 0;
      line-height: 1.4;
      text-align: left;
    }

    .kb-faq-preview-card .preview-category-path {
      font-family: var(--font-body);
      font-size: 11px;
      color: var(--color-text-muted);
      text-align: left;
    }

    .kb-faq-preview-card .preview-tags-row {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      margin-bottom: 16px;
    }

    .kb-faq-preview-card .preview-divider {
      height: 1px;
      background-color: var(--color-border);
      margin-bottom: 16px;
    }

    .kb-faq-preview-card .preview-content-scroll {
      flex: 1;
      overflow-y: auto;
      margin-bottom: 20px;
      padding-right: 8px;
    }

    .kb-faq-preview-card .preview-answer-text {
      font-family: var(--font-body);
      font-size: 13.5px;
      line-height: 1.6;
      color: var(--color-text-primary);
      white-space: pre-wrap;
      margin: 0;
      text-align: left;
    }

    .kb-faq-preview-card .preview-footer-actions {
      display: flex;
      justify-content: flex-end;
      border-top: 1px solid var(--color-border);
      padding-top: 16px;
    }

    .insert-response-btn {
      display: flex;
      align-items: center;
      gap: 8px;
      height: 40px;
      padding: 0 20px;
      background-color: var(--color-accent-teal);
      color: white;
      border: none;
      border-radius: 20px;
      font-family: var(--font-heading);
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      box-shadow: 0 4px 12px rgba(119, 194, 216, 0.25);
      transition: all 0.25s cubic-bezier(0.4, 0, 0.2, 1);
    }

    .insert-response-btn:hover {
      background-color: var(--color-accent-teal-hover);
      box-shadow: 0 6px 16px rgba(119, 194, 216, 0.35);
      transform: translateY(-1px);
    }

    .insert-response-btn:active {
      transform: translateY(0);
    }

    .kb-faq-preview-empty {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      flex: 1;
      gap: 12px;
      color: var(--color-text-muted);
      padding: 40px;
      text-align: center;
    }

    .kb-faq-preview-empty .empty-icon {
      font-size: 44px;
      color: var(--color-accent-teal);
      opacity: 0.5;
    }

    .kb-faq-preview-empty p {
      font-family: var(--font-body);
      font-size: 13.5px;
      font-weight: 500;
      margin: 0;
    }

    /* KB tree styles inside popup */
    .kb-popup-left-panel .category-node {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .kb-popup-left-panel .category-item-row {
      display: flex;
      align-items: center;
      height: 34px;
      padding: 0 8px;
      border-radius: var(--radius-input);
      cursor: pointer;
      transition: background-color 0.15s ease;
      user-select: none;
    }

    .kb-popup-left-panel .category-item-row:hover {
      background-color: var(--color-bg-primary);
    }

    .kb-popup-left-panel .expand-arrow {
      font-size: 18px;
      color: var(--color-text-muted);
      transition: transform 0.2s ease;
      margin-right: 4px;
    }

    .kb-popup-left-panel .expand-arrow.rotated {
      transform: rotate(90deg);
    }

    .kb-popup-left-panel .folder-icon {
      font-size: 18px;
      color: var(--color-accent-teal);
      margin-right: 8px;
    }

    .kb-popup-left-panel .category-name-text {
      font-family: var(--font-body);
      font-size: 13px;
      font-weight: 600;
      color: var(--color-text-primary);
      flex: 1;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      text-align: left;
    }

    .kb-popup-left-panel .category-count-badge {
      font-family: var(--font-heading);
      font-size: 10px;
      font-weight: 600;
      color: var(--color-text-muted);
      margin-left: 8px;
    }

    .kb-popup-left-panel .faq-leaf-row {
      display: flex;
      align-items: center;
      height: 32px;
      padding: 0 10px;
      border-radius: var(--radius-input);
      cursor: pointer;
      transition: all 0.15s ease;
    }

    .kb-popup-left-panel .faq-leaf-row:hover {
      background-color: var(--color-bg-primary);
    }

    .kb-popup-left-panel .faq-leaf-row.active {
      background-color: rgba(119, 194, 216, 0.12);
    }

    .kb-popup-left-panel .leaf-doc-icon {
      font-size: 16px;
      color: var(--color-text-muted);
      opacity: 0.6;
      margin-right: 8px;
    }

    .kb-popup-left-panel .faq-leaf-row.active .leaf-doc-icon {
      color: var(--color-accent-teal-hover);
      opacity: 1;
    }

    .kb-popup-left-panel .faq-leaf-title {
      font-family: var(--font-body);
      font-size: 12.5px;
      color: var(--color-text-muted);
      flex: 1;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      text-align: left;
    }

    .kb-popup-left-panel .faq-leaf-row.active .faq-leaf-title {
      color: var(--color-text-primary);
      font-weight: 500;
    }

    /* Flat Search Results List styling in popup */
    .kb-popup-left-panel .search-results-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-bottom: 8px;
      border-bottom: 1px solid var(--color-border);
    }

    .kb-popup-left-panel .results-title {
      font-family: var(--font-heading);
      font-size: 12px;
      font-weight: 600;
      color: var(--color-text-primary);
    }

    .kb-popup-left-panel .results-count {
      font-family: var(--font-body);
      font-size: 11px;
      color: var(--color-text-muted);
    }

    .kb-popup-left-panel .search-results-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-top: 8px;
    }

    .kb-popup-left-panel .search-faq-item {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 8px 10px;
      border-radius: var(--radius-input);
      cursor: pointer;
      transition: all 0.15s ease;
      background-color: var(--color-bg-primary);
    }

    .kb-popup-left-panel .search-faq-item:hover {
      background-color: rgba(119, 194, 216, 0.05);
    }

    .kb-popup-left-panel .search-faq-item.active {
      background-color: rgba(119, 194, 216, 0.12);
    }

    .kb-popup-left-panel .doc-icon {
      font-size: 18px;
      color: var(--color-text-muted);
      margin-top: 2px;
    }

    .kb-popup-left-panel .search-faq-item.active .doc-icon {
      color: var(--color-accent-teal);
    }

    .kb-popup-left-panel .search-faq-info {
      display: flex;
      flex-direction: column;
      gap: 2px;
      flex: 1;
      min-width: 0;
      text-align: left;
    }

    .kb-popup-left-panel .search-faq-title {
      font-family: var(--font-body);
      font-size: 12.5px;
      font-weight: 500;
      color: var(--color-text-primary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .kb-popup-left-panel .search-faq-path {
      font-family: var(--font-body);
      font-size: 11px;
      color: var(--color-text-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .kb-popup-left-panel .empty-search-state {
      padding: 30px 10px;
      text-align: center;
      color: var(--color-text-muted);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
    }

    .kb-popup-left-panel .empty-search-state .material-icons {
      font-size: 28px;
      opacity: 0.5;
    }

    .kb-popup-left-panel .empty-search-state p {
      font-size: 12px;
      margin: 0;
    }
  `]
})
export class TicketsTabComponent implements OnInit {
  private ticketService = inject(TicketService);
  private authService = inject(AuthService);
  private fb = inject(FormBuilder);
  private destroyRef = inject(DestroyRef);
  private http = inject(HttpClient);
  private pollingSub?: Subscription;
  private cooldownSub?: Subscription;
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private initialViewDecided = signal(false);

  nowTick = signal<number>(Date.now());
  isTransferring = signal<boolean>(false);

  @ViewChild('commentsList') commentsList?: ElementRef<HTMLDivElement>;
  @Output() ticketSelected = new EventEmitter<Ticket>();

  scrollToBottom(): void {
    setTimeout(() => {
      if (this.commentsList) {
        try {
          const element = this.commentsList.nativeElement;
          element.scrollTop = element.scrollHeight;
        } catch (err) {
          console.error('Error scrolling to bottom:', err);
        }
      }
    }, 100);
  }

  previousListMode = signal<'list' | 'archived'>('list');
  isChatOpen = computed(() => this.ticketService.isChatOpen());

  // KB shortcut popup state & methods
  showKbPopup = signal<boolean>(false);
  kbFaqs = signal<Faq[]>([]);
  kbSearchQuery = signal<string>('');
  kbSelectedFaq = signal<Faq | null>(null);

  kbCategoryTree = computed<any[]>(() => {
    return this.buildKbCategoryTree(this.kbFaqs());
  });

  kbFilteredFaqs = computed<Faq[]>(() => {
    const query = this.kbSearchQuery().toLowerCase().trim();
    const all = this.kbFaqs();
    if (!query) return [];

    return all.filter(faq => {
      const matchQuestion = faq.questions.toLowerCase().includes(query);
      const matchAnswer = faq.answers.toLowerCase().includes(query);
      const matchLabel = faq.label.toLowerCase().includes(query);
      const matchTags = faq.tags && faq.tags.some(tag => tag.toLowerCase().includes(query));
      return matchQuestion || matchAnswer || matchLabel || matchTags;
    });
  });

  openKbPopup(): void {
    const token = sessionStorage.getItem('hsi_token');
    const headers = new HttpHeaders().set('Authorization', `Bearer ${token}`);

    this.http.get<Faq[]>('/api/faqs', { headers }).subscribe({
      next: (data) => {
        this.kbFaqs.set(data);
        this.kbSearchQuery.set('');
        this.kbSelectedFaq.set(null);
        this.showKbPopup.set(true);
      },
      error: (err) => {
        console.error('Error loading FAQs for ticket reply shortcut:', err);
      }
    });
  }

  closeKbPopup(): void {
    this.showKbPopup.set(false);
    this.kbSelectedFaq.set(null);
    this.kbSearchQuery.set('');
  }

  selectKbFaq(faq: Faq): void {
    this.kbSelectedFaq.set(faq);
  }

  insertKbAnswer(faq: Faq): void {
    const textToInsert = faq.questions + '\n' + faq.answers;
    if (this.newCommentText.trim()) {
      this.newCommentText += '\n\n' + textToInsert;
    } else {
      this.newCommentText = textToInsert;
    }
    this.closeKbPopup();
  }

  toggleKbNode(node: any): void {
    node.isExpanded = !node.isExpanded;
  }

  private buildKbCategoryTree(faqs: Faq[]): any[] {
    const root: any[] = [];

    faqs.forEach(faq => {
      const parts = faq.label.split('/').map(s => s.trim()).filter(Boolean);
      if (parts.length === 0) return;

      let currentLevel = root;
      let pathAccumulator = '';

      parts.forEach((part, index) => {
        pathAccumulator = pathAccumulator ? `${pathAccumulator} / ${part}` : part;
        const isLast = index === parts.length - 1;

        let node = currentLevel.find(n => n.name === part);
        if (!node) {
          node = {
            name: part,
            fullName: pathAccumulator,
            subcategories: [],
            faqs: [],
            isExpanded: false,
            totalCount: 0
          };
          currentLevel.push(node);
        }

        if (isLast) {
          node.faqs.push(faq);
        }

        currentLevel = node.subcategories;
      });
    });

    const calculateCounts = (nodes: any[]): number => {
      let count = 0;
      nodes.forEach(node => {
        const subCount = calculateCounts(node.subcategories);
        node.totalCount = node.faqs.length + subCount;
        count += node.totalCount;
      });
      return count;
    };

    calculateCounts(root);
    return root;
  }
  archivedTicketIds = signal<string[]>([]);
  showResolveConfirmModal = signal(false);
  ticketToResolveId = signal('');
  showPriorityConfirmModal = signal(false);
  pendingPriorityChange = signal<{ ticketId: string, newPriority: string, selectEl: any } | null>(null);

  activeTickets = computed(() => {
    const all = this.ticketService.tickets();
    const role = this.currentUserRole();
    const currentUserId = this.currentUserId();
    return all.filter(t => {
      if (t.status === 'resuelto' && this.isTicketArchived(t)) {
        if (role !== 'user') {
          return t.assigned_to !== currentUserId;
        }
        return false;
      }
      return true;
    });
  });

  readTicketIds = signal<string[]>([]);
  selectedStatusFilter = signal<'todos' | 'abierto' | 'en_progreso' | 'reabierto' | 'transferido' | 'resuelto'>('todos');
  searchQuery = signal<string>('');

  // User filter signals
  userSort = signal<'recent' | 'oldest' | 'priority' | 'alphabetical'>('recent');
  userStatusFilter = signal<'all' | 'no_response' | 'in_progress' | 'open' | 'resolved'>('all');
  userTagFilter = signal<string>('all');

  userTags = computed(() => {
    const role = this.currentUserRole();
    if (role !== 'user') return [];

    const all = this.ticketService.tickets();
    const isArchivedMode = this.innerViewMode() === 'archived';

    // Collect tags from tickets that belong to the current list view (active vs archived)
    const relevantTickets = all.filter(t => {
      const isArchived = t.status === 'resuelto' && this.isTicketArchived(t);
      return isArchivedMode ? isArchived : !isArchived;
    });

    const tagsSet = new Set<string>();
    for (const t of relevantTickets) {
      if (t.tags) {
        for (const tag of t.tags) {
          tagsSet.add(tag);
        }
      }
    }

    const uniqueTags: string[] = [];
    const seen = new Set<string>();
    for (const tag of tagsSet) {
      const cleaned = this.cleanTagName(tag);
      if (!seen.has(cleaned)) {
        seen.add(cleaned);
        uniqueTags.push(tag);
      } else {
        const index = uniqueTags.findIndex(t => this.cleanTagName(t) === cleaned);
        if (index !== -1 && tag.includes('ó') && !uniqueTags[index].includes('ó')) {
          uniqueTags[index] = tag;
        }
      }
    }
    return uniqueTags.sort((a, b) => a.localeCompare(b));
  });

  hasActiveUserFilters = computed(() => {
    const isArchived = this.innerViewMode() === 'archived';
    return this.searchQuery() !== '' ||
      this.userSort() !== 'recent' ||
      (!isArchived && this.userStatusFilter() !== 'all') ||
      this.userTagFilter() !== 'all';
  });

  clearUserFilters(): void {
    this.searchQuery.set('');
    this.userSort.set('recent');
    this.userStatusFilter.set('all');
    this.userTagFilter.set('all');
  }

  clearSearch(): void {
    this.searchQuery.set('');
  }

  lastSeenMessageTimes = signal<{ [ticketId: string]: string }>({});
  get toastMessage() { return this.ticketService.toastMessage; }
  get toastTicketId() { return this.ticketService.toastTicketId; }
  get toastTitle() { return this.ticketService.toastTitle; }
  notifiedMessageIds = new Set<string>();
  previousTicketsMap = new Map<string, { priority: string; status: string; assigned_to?: string; close_requested?: boolean }>();
  isFirstLoad = true;
  lastUserId: string | null = null;

  systemTags = signal<any[]>([]);

  // Transfer modal signals
  showTransferModal = signal(false);
  ticketToTransfer = signal<Ticket | null>(null);
  transferSearchQuery = signal('');
  selectedSpecializationFilter = signal('Todos');
  onlineStatusFilter = signal<'todos' | 'online' | 'offline'>('todos');
  selectedTransferAgentId = signal('');
  transferReason = signal('');

  availableSpecializations = computed(() => {
    const list = this.systemTags().map(t => t.name);
    // Combine 'Acceso' and 'Autenticación' if both are in list to match screenshot
    const hasAcceso = list.some(t => t.toLowerCase() === 'acceso');
    const hasAutenticacion = list.some(t => t.toLowerCase() === 'autenticación' || t.toLowerCase() === 'autenticacion');
    let filtered = list.filter(t => t.toLowerCase() !== 'acceso' && t.toLowerCase() !== 'autenticación' && t.toLowerCase() !== 'autenticacion');
    if (hasAcceso || hasAutenticacion) {
      filtered = ['Acceso y Autenticación', ...filtered];
    }
    return filtered;
  });

  filteredAgentsForTransfer = computed(() => {
    const query = this.transferSearchQuery().toLowerCase().trim();
    const specFilter = this.selectedSpecializationFilter();
    const statusFilter = this.onlineStatusFilter();
    const currentUserId = this.currentUserId();
    const assignedTo = this.ticketToTransfer()?.assigned_to;

    return this.agentsList().filter(agent => {
      // 0. Exclude self and currently assigned agent (prevent self-transfer)
      if (agent.id === currentUserId || (assignedTo && agent.id === assignedTo)) {
        return false;
      }

      // 1. Text Search Filter
      const name = `${agent.first_name} ${agent.last_name}`.toLowerCase();
      const spec = (agent.specialization || '').toLowerCase();
      const matchesSearch = !query || name.includes(query) || spec.includes(query);

      // 2. Specialization Chip Filter
      let matchesSpec = true;
      if (specFilter !== 'Todos') {
        if (specFilter === 'Acceso y Autenticación') {
          matchesSpec = agent.specialization === 'Acceso' || agent.specialization === 'Autenticación' || agent.specialization === 'Acceso y Autenticación';
        } else {
          matchesSpec = agent.specialization === specFilter;
        }
      }

      // 3. Online/Offline Status Filter
      let matchesStatus = true;
      if (statusFilter === 'online') {
        matchesStatus = agent.is_active === true;
      } else if (statusFilter === 'offline') {
        matchesStatus = agent.is_active === false;
      }

      return matchesSearch && matchesSpec && matchesStatus;
    });
  });

  isTransferDisabled = computed(() => {
    if (this.isTransferring()) {
      return true;
    }

    const ticket = this.ticketToTransfer();
    if (!ticket || ticket.status === 'resuelto') {
      return true;
    }

    const agentId = this.selectedTransferAgentId();
    const reason = this.transferReason().trim();

    // Disabled if no agent selected, self-transfer, or reason is less than 4 chars
    if (!agentId || agentId === this.currentUserId() || reason.length < 4) {
      return true;
    }

    // Also disable if the selected agent is not active (offline)
    const agent = this.agentsList().find(a => a.id === agentId);
    return !agent || !agent.is_active;
  });

  // Agent dynamic statistics cards
  statsTotal = computed(() => this.activeTickets().length);
  statsAbiertos = computed(() => this.activeTickets().filter(t => t.status === 'abierto' && !t.assigned_to).length);
  statsProgreso = computed(() => {
    const currentUserId = this.currentUserId();
    return this.activeTickets().filter(t => t.status === 'en_progreso' && t.assigned_to === currentUserId).length;
  });
  statsReabiertos = computed(() => {
    const currentUserId = this.currentUserId();
    return this.activeTickets().filter(t => t.status === 'reabierto' && t.assigned_to === currentUserId).length;
  });
  statsTransferidos = computed(() => {
    const currentUserId = this.currentUserId();
    return this.activeTickets().filter(t => t.status === 'transferido' && t.assigned_to === currentUserId).length;
  });
  statsResueltos = computed(() => {
    const currentUserId = this.currentUserId();
    return this.activeTickets().filter(t => t.status === 'resuelto' && t.assigned_to === currentUserId).length;
  });


  innerViewMode = signal<ViewMode>('create');
  previousListMode = signal<'list' | 'archived'>('list');
  selectedTicket = signal<Ticket | null>(null);

  currentUserRole = computed(() => (this.authService.currentUser()?.role || '').toLowerCase());
  isUserRole = computed(() => this.currentUserRole() === 'user');
  currentUserId = computed(() => this.authService.currentUser()?.id || '');
  isChatOpen = computed(() => this.ticketService.isChatOpen());

  showInitialLoading = computed(() => {
    const user = this.authService.currentUser();
    const urlView = this.route.snapshot.queryParams['view'];
    return !!user && !urlView && !this.ticketService.ticketsLoaded() && !this.initialViewDecided();
  });

  // Catalogs & form state
  ticketForm!: FormGroup;
  isSubmitting = signal(false);
  isDragOver = signal(false);
  institutions = signal<InstitutionOption[]>([]);
  institutionQuery = signal('');
  priorities = signal<PriorityOption[]>([]);
  selectedPriority = signal<string>('Media');
  systemTags = signal<TagOption[]>([]);
  selectedTags = signal<string[]>([]);
  attachments = signal<string[]>([]);
  agentsList = signal<AgentSummary[]>([]);

  filteredInstitutions = computed(() => {
    const q = this.institutionQuery().toLowerCase();
    const list = this.institutions();
    return q ? list.filter(opt => opt.name.toLowerCase().includes(q)) : list;
  });

  // Filters & local tracking
  archivedTicketIds = signal<string[]>([]);
  readTicketIds = signal<string[]>([]);
  lastSeenMessageTimes = signal<Record<string, string>>({});
  selectedStatusFilter = signal<StatusFilter>('todos');
  searchQuery = signal('');
  userSort = signal<UserSortOption>('recent');
  userStatusFilter = signal<'all' | 'no_response' | 'in_progress' | 'open' | 'resolved'>('all');
  userTagFilter = signal<string>('all');

  // Modals & popups
  showKbPopup = signal(false);
  showTransferModal = signal(false);
  ticketToTransfer = signal<Ticket | null>(null);
  showResolveConfirmModal = signal(false);
  ticketToResolveId = signal('');
  showPriorityConfirmModal = signal(false);
  pendingPriorityChange = signal<{ ticketId: string; newPriority: string; selectEl: HTMLSelectElement } | null>(null);
  showCreateSuccess = signal(false);
  showReopenInfo = signal(false);
  showTransferSuccess = signal(false);

  // Inline editing & comments
  isEditing = signal(false);
  editDescription = '';
  editPriority = 'Media';
  newCommentText = '';
  isSendingComment = signal(false);
  ticketComments = computed(() => this.selectedTicket()?.messages || []);

  // Toast getters delegating to TicketService
  get toastMessage() { return this.ticketService.toastMessage; }
  get toastTicketId() { return this.ticketService.toastTicketId; }
  get toastTitle() { return this.ticketService.toastTitle; }

  private readonly notifiedMessageIds = new Set<string>();
  private readonly previousTicketsMap = new Map<
    string,
    { priority: string; status: string; assigned_to?: string; close_requested?: boolean }
  >();
  private isFirstLoad = true;
  private lastUserId: string | null = null;

  activeTickets = computed(() => {
    const all = this.ticketService.tickets();
    const isUser = this.isUserRole();
    const userId = this.currentUserId();
    return all.filter(t => {
      if (t.status === 'resuelto' && this.isTicketArchived(t)) {
        return isUser ? false : t.assigned_to !== userId;
      }
      return true;
    });
  });

  statsTotal = computed(() => this.activeTickets().length);
  statsAbiertos = computed(() => this.activeTickets().filter(t => t.status === 'abierto' && !t.assigned_to).length);
  statsProgreso = computed(() => this.activeTickets().filter(t => t.status === 'en_progreso' && t.assigned_to === this.currentUserId()).length);
  statsReabiertos = computed(() => this.activeTickets().filter(t => t.status === 'reabierto' && t.assigned_to === this.currentUserId()).length);
  statsTransferidos = computed(() => this.activeTickets().filter(t => t.status === 'transferido' && t.assigned_to === this.currentUserId()).length);
  statsResueltos = computed(() => this.activeTickets().filter(t => t.status === 'resuelto' && t.assigned_to === this.currentUserId()).length);

  userTags = computed(() => {
    if (!this.isUserRole()) return [];
    const isArchivedMode = this.innerViewMode() === 'archived';
    const relevant = this.ticketService.tickets().filter(t => {
      const archived = t.status === 'resuelto' && this.isTicketArchived(t);
      return isArchivedMode ? archived : !archived;
    });

    const unique: string[] = [];
    const seen = new Set<string>();
    for (const ticket of relevant) {
      for (const tag of ticket.tags || []) {
        const cleaned = this.cleanTagName(tag);
        if (!seen.has(cleaned)) {
          seen.add(cleaned);
          unique.push(tag);
        } else {
          const idx = unique.findIndex(existing => this.cleanTagName(existing) === cleaned);
          if (idx !== -1 && tag.includes('ó') && !unique[idx].includes('ó')) {
            unique[idx] = tag;
          }
        }
      }
    }
    return unique.sort((a, b) => a.localeCompare(b));
  });

  hasActiveUserFilters = computed(() => {
    const isArchived = this.innerViewMode() === 'archived';
    return (
      this.searchQuery() !== '' ||
      this.userSort() !== 'recent' ||
      (!isArchived && this.userStatusFilter() !== 'all') ||
      this.userTagFilter() !== 'all'
    );
  });

  ticketsList = computed(() => {
    const all = this.ticketService.tickets();
    const isUser = this.isUserRole();
    const query = this.searchQuery().toLowerCase().trim();
    const filter = this.selectedStatusFilter();
    const userId = this.currentUserId();

    if (this.innerViewMode() === 'archived') {
      let archived = all.filter(t => t.status === 'resuelto' && this.isTicketArchived(t));
      if (!isUser) {
        archived = archived.filter(t => t.assigned_to === userId);
      }
      if (isUser) {
        return this.filterAndSortUserTickets(archived, query, false);
      }
      if (query) {
        archived = archived.filter(
          t =>
            t.title.toLowerCase().includes(query) ||
            t.description.toLowerCase().includes(query) ||
            t.institution.toLowerCase().includes(query)
        );
      }
      return [...archived].sort((a, b) => b.updated_at.getTime() - a.updated_at.getTime());
    }

    let filtered = this.activeTickets();
    if (isUser) {
      return this.filterAndSortUserTickets(filtered, query, true);
    }

    if (filter === 'abierto') {
      filtered = filtered.filter(t => t.status === 'abierto' && !t.assigned_to);
    } else if (filter !== 'todos') {
      filtered = filtered.filter(t => t.assigned_to === userId && t.status === filter);
    }

    if (query) {
      filtered = filtered.filter(
        t =>
          t.title.toLowerCase().includes(query) ||
          t.description.toLowerCase().includes(query) ||
          t.institution.toLowerCase().includes(query) ||
          t.user_id.toLowerCase().includes(query)
      );
    }

    return [...filtered].sort((a, b) => {
      const scoreDiff = this.getAgentTicketSortScore(a) - this.getAgentTicketSortScore(b);
      if (scoreDiff !== 0) return scoreDiff;
      return b.updated_at.getTime() - a.updated_at.getTime();
    });
  });

  constructor() {
    this.initForm();

    const user = this.authService.currentUser();
    const urlView = this.route.snapshot.queryParams['view'];
    if (user && !urlView && user.role.toLowerCase() !== 'user') {
      this.innerViewMode.set('list');
      this.initialViewDecided.set(true);
    }

    effect(() => {
      this.selectedTicket();
      this.ticketComments();
      this.scrollToBottom();
    });

    effect(() => {
      const currentUser = this.authService.currentUser();
      if (!currentUser) return;
      this.initLastSeenTimes(currentUser.id);
      this.initReadTickets(currentUser.id);
      this.initArchivedTickets(currentUser.id, currentUser.username);
    });

    effect(() => {
      const tickets = this.ticketService.tickets();
      const user = this.authService.currentUser();
      if (!user) {
        this.previousTicketsMap.clear();
        this.isFirstLoad = true;
        this.lastUserId = null;
        return;
      }

      const role = this.currentUserRole();

      if (this.lastUserId !== user.id) {
        this.previousTicketsMap.clear();
        this.isFirstLoad = true;
        this.lastUserId = user.id;
      }

      if (tickets.length === 0) return;

      if (this.isFirstLoad) {
        for (const t of tickets) {
          this.previousTicketsMap.set(t.id, {
            priority: t.priority,
            status: t.status,
            assigned_to: t.assigned_to,
            close_requested: t.close_requested
          });
        }
        this.isFirstLoad = false;
        return;
      }

      let hasNewNotification = false;
      let toastMsg = '';
      let toastId = '';
      let toastType: 'mensaje' | 'prioridad' | 'agente' | 'estado' = 'mensaje';

      for (const t of tickets) {
        const prevState = this.previousTicketsMap.get(t.id);
        let changed = false;

        if (prevState) {
          if (role === 'user') {
            // --- USER NOTIFICATIONS ---
            if (prevState.priority !== t.priority) {
              toastMsg = `La prioridad del ticket "${t.title}" cambió de "${prevState.priority}" a "${t.priority}".`;
              toastId = t.id;
              toastType = 'prioridad';
              hasNewNotification = true;
              changed = true;
            } else if (prevState.assigned_to !== t.assigned_to) {
              const oldAgent = prevState.assigned_to ? this.getAgentName(prevState.assigned_to) : 'Ninguno';
              const newAgent = t.assigned_to ? this.getAgentName(t.assigned_to) : 'Ninguno';
              toastMsg = `El ticket "${t.title}" fue asignado a "${newAgent}".`;
              toastId = t.id;
              toastType = 'agente';
              hasNewNotification = true;
              changed = true;
            } else if (prevState.status !== t.status || prevState.close_requested !== t.close_requested) {
              if (t.status !== 'abierto') {
                const statusMap: { [key: string]: string } = {
                  'en_progreso': 'En progreso',
                  'resuelto': 'Resuelto',
                  'transferido': 'Transferido',
                  'reabierto': 'Reabierto'
                };
                const friendlyStatus = statusMap[t.status] || t.status;

                if (t.status === 'resuelto' && prevState.status !== 'resuelto') {
                  toastMsg = `El ticket "${t.title}" ha sido resuelto.`;
                } else if (t.close_requested && !prevState.close_requested) {
                  toastMsg = `Solicitud para resolver el ticket: "${t.title}".`;
                } else if (!t.close_requested && prevState.close_requested && t.status !== 'resuelto') {
                  toastMsg = `La propuesta de resolución para el ticket "${t.title}" fue rechazada.`;
                } else {
                  toastMsg = `El estado del ticket "${t.title}" cambió a "${friendlyStatus}".`;
                }
                toastId = t.id;
                toastType = 'estado';
                hasNewNotification = true;
                changed = true;
              }
            }
          } else {
            // --- AGENT/ADMIN/OWNER NOTIFICATIONS ---
            // 1. User approved closure (status changed to resolved)
            if (prevState.status !== 'resuelto' && t.status === 'resuelto') {
              toastMsg = `El usuario aprobó el cierre del ticket "${t.title}".`;
              toastId = t.id;
              toastType = 'estado';
              hasNewNotification = true;
              changed = true;
            }
            // 2. User rejected closure (close_requested changed from true to false and status is not resolved)
            else if (prevState.close_requested && !t.close_requested && t.status !== 'resuelto') {
              toastMsg = `El usuario rechazó la propuesta de resolución del ticket "${t.title}".`;
              toastId = t.id;
              toastType = 'estado';
              hasNewNotification = true;
              changed = true;
            }
          }

          if (changed && t.messages && t.messages.length > 0) {
            for (const msg of t.messages) {
              this.notifiedMessageIds.add(msg.id);
            }
          }

          // Update the tracked state
          this.previousTicketsMap.set(t.id, {
            priority: t.priority,
            status: t.status,
            assigned_to: t.assigned_to,
            close_requested: t.close_requested
          });
        } else {
          // Initialize tracking for newly arrived ticket
          this.previousTicketsMap.set(t.id, {
            priority: t.priority,
            status: t.status,
            assigned_to: t.assigned_to,
            close_requested: t.close_requested
          });
        }

        // If no state change occurred, check for new messages
        if (!changed && this.hasUnreadResponse(t)) {
          const lastMsg = t.messages![t.messages!.length - 1];
          const sel = this.selectedTicket();
          const isCurrentlyViewing = sel && sel.id === t.id && this.innerViewMode() === 'detail';

          if (isCurrentlyViewing) {
            this.markTicketMessagesAsSeen(t.id, new Date(lastMsg.created_at));
          } else if (!this.notifiedMessageIds.has(lastMsg.id)) {
            const canNotifyMessage = (role === 'user') || (role !== 'user' && lastMsg.role === 'user');
            if (canNotifyMessage) {
              this.notifiedMessageIds.add(lastMsg.id);
              if (lastMsg.role === 'system') {
                toastMsg = lastMsg.content;
              } else {
                toastMsg = `El ticket "${t.title}" tiene un nuevo mensaje.`;
              }
              toastId = t.id;
              toastType = 'mensaje';
              hasNewNotification = true;
            }
          }
        }
      }

      if (hasNewNotification) {
        const titleMap = {
          'mensaje': 'Nueva respuesta',
          'prioridad': 'Cambio de prioridad',
          'agente': 'Cambio de agente',
          'estado': 'Cambio de estado'
        };
        this.ticketService.toastTitle.set(titleMap[toastType]);
        this.toastMessage.set(toastMsg);
        this.toastTicketId.set(toastId);

        // Auto-close toast after 15 seconds
        setTimeout(() => {
          if (this.toastTicketId() === toastId) {
            this.toastMessage.set(null);
            this.toastTicketId.set(null);
          }
        }, 15000);
      }
    });

    effect(() => {
      if (this.currentUserRole() && this.agentsList().length === 0) {
        this.ticketService
          .getAgents()
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe({
            next: agents => this.agentsList.set(agents),
            error: err => console.error('Error loading agents:', err)
          });
      }
    });

    effect(() => {
      const currentUser = this.authService.currentUser();
      const loaded = this.ticketService.ticketsLoaded();
      const queryView = this.route.snapshot.queryParams['view'];

      if (currentUser && loaded && !queryView && !this.initialViewDecided()) {
        this.initialViewDecided.set(true);
        const defaultMode: ViewMode =
          currentUser.role.toLowerCase() !== 'user' || this.ticketService.tickets().length > 0
            ? 'list'
            : 'create';
        this.setViewMode(defaultMode);
      }
    });
  }

  ngOnInit(): void {
    this.loadInstitutions();
    this.loadPriorities();
    this.loadTags();

    this.route.queryParams.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      const view = params['view'];
      if (view === 'create' || view === 'archived' || view === 'list') {
        this.setViewMode(view);
      }
    });

    const user = this.authService.currentUser();
    if (user) {
      this.ticketService.loadTicketsForUser(user.username);
    }

    // 🕒 INICIO DEL POLLING SILENCIOSO (Cada 3 segundos)
    this.pollingSub = interval(3000).subscribe(() => {
      this.recargarMensajesSilencioso();
    });

    // ⏱️ Reloj de 1 segundo para actualizar el temporizador de cooldown tras rechazo de cierre
    this.cooldownSub = interval(1000).subscribe(() => {
      const sel = this.selectedTicket();
      if (this.innerViewMode() === 'detail' && sel?.close_rejected_at) {
        this.nowTick.set(Date.now());
      }
    });

    // 🧹 LIMPIEZA AUTOMÁTICA: Usamos tu destroyRef para apagar el reloj
    this.destroyRef.onDestroy(() => {
      if (this.pollingSub) {
        this.pollingSub.unsubscribe();
      }
      if (this.cooldownSub) {
        this.cooldownSub.unsubscribe();
      }
    });
  }

  private parseTicket(raw: any, fallbackMessages?: TicketMessage[]): Ticket {
    return {
      ...raw,
      created_at: new Date(raw.created_at),
      updated_at: new Date(raw.updated_at),
      closed_at: raw.closed_at ? new Date(raw.closed_at) : undefined,
      resolved_at: raw.resolved_at ? new Date(raw.resolved_at) : undefined,
      reopened_at: raw.reopened_at ? new Date(raw.reopened_at) : undefined,
      close_rejected_at: raw.close_rejected_at ? new Date(raw.close_rejected_at) : undefined,
      messages: raw.messages
        ? raw.messages.map((m: any) => ({
            ...m,
            created_at: new Date(m.created_at)
          }))
        : (fallbackMessages ?? [])
    };
  }

  recargarMensajesSilencioso() {
    const sel = this.selectedTicket();

    if (sel && this.innerViewMode() === 'detail' && !this.isEditing() && !this.isSendingComment()) {
      this.ticketService.getTicketDetails(sel.id).subscribe({
        next: (updatedTicket) => {
          const mensajesActuales = sel.messages?.length || 0;
          const mensajesNuevos = updatedTicket.messages?.length || 0;
          const prevRejectedAt = sel.close_rejected_at ? new Date(sel.close_rejected_at).getTime() : 0;
          const nextRejectedAt = updatedTicket.close_rejected_at ? new Date(updatedTicket.close_rejected_at).getTime() : 0;
          const prevReopenedAt = sel.reopened_at ? new Date(sel.reopened_at).getTime() : 0;
          const nextReopenedAt = updatedTicket.reopened_at ? new Date(updatedTicket.reopened_at).getTime() : 0;

          const hasChanged =
            mensajesNuevos !== mensajesActuales ||
            updatedTicket.status !== sel.status ||
            updatedTicket.priority !== sel.priority ||
            updatedTicket.assigned_to !== sel.assigned_to ||
            !!updatedTicket.close_requested !== !!sel.close_requested ||
            prevRejectedAt !== nextRejectedAt ||
            prevReopenedAt !== nextReopenedAt;

          if (hasChanged) {
            const parsed = this.parseTicket(updatedTicket);
            this.nowTick.set(Date.now());
            this.selectedTicket.set(parsed);

    const sel = this.selectedTicket();
    if (sel && this.innerViewMode() === 'detail' && !this.isEditing() && !this.isSendingComment()) {
      this.ticketService
        .getTicketDetails(sel.id)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: updated => {
            const currentCount = sel.messages?.length || 0;
            const nextCount = updated.messages?.length || 0;
            const hasChanges =
              nextCount !== currentCount ||
              updated.status !== sel.status ||
              updated.priority !== sel.priority ||
              updated.assigned_to !== sel.assigned_to ||
              updated.close_requested !== sel.close_requested;

            if (hasChanges) {
              this.selectedTicket.set(updated);
              const lastMsgTime =
                updated.messages && updated.messages.length > 0
                  ? updated.messages[updated.messages.length - 1].created_at
                  : new Date();
              this.markTicketMessagesAsSeen(updated.id, lastMsgTime);
            }
          },
          error: err => console.warn('Error en polling silencioso del chat:', err)
        });
    }

    const user = this.authService.currentUser();
    if (user) {
      this.ticketService.loadTicketsForUser(user.username);
    }
  }

  loadInstitutions(): void {
    this.ticketService
      .getInstitutions()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: data => this.institutions.set(data || []),
        error: err => console.error('Error al cargar las instituciones:', err)
      });
  }

  loadPriorities(): void {
    this.ticketService
      .getPriorities()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: data => this.priorities.set(data || []),
        error: err => console.error('Error al cargar las prioridades:', err)
      });
  }

  loadTags(): void {
    this.ticketService
      .getTags()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: tags => {
          if (!tags || tags.length === 0) {
            this.setMockSystemTags();
            return;
          }
          const seen = new Set<string>();
          const uniqueTags: TagOption[] = [];
          for (const tag of tags) {
            const cleaned = this.cleanTagName(tag.name);
            if (!seen.has(cleaned)) {
              seen.add(cleaned);
              uniqueTags.push(tag);
            } else {
              const idx = uniqueTags.findIndex(t => this.cleanTagName(t.name) === cleaned);
              if (idx !== -1 && tag.name.includes('ó') && !uniqueTags[idx].name.includes('ó')) {
                uniqueTags[idx] = tag;
              }
            }
          }
          this.systemTags.set(uniqueTags);
        },
        error: err => {
          console.error('Error loading tags from backend:', err);
          this.setMockSystemTags();
        }
      });
  }

  // --- Navigation & Filters ---

  setViewMode(mode: ViewMode): void {
    if (mode === 'list' || mode === 'archived') {
      this.previousListMode.set(mode);
    }
    this.innerViewMode.set(mode);
    if (mode !== 'detail') {
      this.isEditing.set(false);
      if (this.route.snapshot.queryParams['view'] !== mode) {
        this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { view: mode },
          queryParamsHandling: 'merge'
        });
      }
    }
  }

  setStatusFilter(filter: StatusFilter): void {
    this.selectedStatusFilter.set(filter);
  }

  onSearchInput(event: Event): void {
    this.searchQuery.set((event.target as HTMLInputElement).value);
  }

  clearSearch(): void {
    this.searchQuery.set('');
  }

  clearUserFilters(): void {
    this.searchQuery.set('');
    this.userSort.set('recent');
    this.userStatusFilter.set('all');
    this.userTagFilter.set('all');
  }

  // --- Create Form ---

  showError(field: string): boolean {
    const control = this.ticketForm.get(field);
    return !!(control && control.invalid && (control.dirty || control.touched));
  }

  onInstitutionInput(event: Event): void {
    this.institutionQuery.set((event.target as HTMLInputElement).value);
  }

  onInstitutionSelect(val: string): void {
    this.ticketForm.patchValue({ institution: val });
    this.institutionQuery.set(val);
  }

  setPriority(p: string): void {
    this.selectedPriority.set(p);
  }

  toggleTag(tagId: string, selected: boolean): void {
    const current = this.selectedTags();
    if (selected) {
      if (current.length < 5) {
        this.selectedTags.set([...current, tagId]);
      }
    } else {
      this.selectedTags.set(current.filter(t => t !== tagId));
    }
  }

  onFileSelected(event: Event): void {
    const files = (event.target as HTMLInputElement).files;
    if (files) this.processFiles(files);
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver.set(true);
  }

  onDragLeave(): void {
    this.isDragOver.set(false);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver.set(false);
    const files = event.dataTransfer?.files;
    if (files) this.processFiles(files);
  }

  onCancel(): void {
    this.resetCreateForm();
    this.setViewMode('list');
  }

  onSubmit(event: Event): void {
    event.preventDefault();
    if (this.ticketForm.invalid || this.selectedTags().length < 1 || this.selectedTags().length > 5) {
      return;
    }

    this.isSubmitting.set(true);
    const { email, institution, title, description } = this.ticketForm.value;

    this.ticketService
      .createTicket(email, institution, this.selectedPriority(), title, description, this.selectedTags(), this.attachments())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.isSubmitting.set(false);
          this.resetCreateForm();
          this.setViewMode('list');
          this.showCreateSuccess.set(true);
        },
        error: () => {
          this.isSubmitting.set(false);
          this.setViewMode('list');
        }
      });
  }

  // --- Ticket Detail, Edit & Comments ---

  onSelectTicket(ticket: Ticket): void {
    if (!this.isUserRole()) {
      this.markTicketAsRead(ticket.id);
    }

    this.ticketService
      .getTicketDetails(ticket.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: fullTicket => {
          this.selectedTicket.set(fullTicket);
          this.setViewMode('detail');
          this.ticketSelected.emit(fullTicket);

          const lastMsgTime =
            fullTicket.messages && fullTicket.messages.length > 0
              ? fullTicket.messages[fullTicket.messages.length - 1].created_at
              : new Date();
          this.markTicketMessagesAsSeen(fullTicket.id, lastMsgTime);

          if (this.isUserRole() && fullTicket.status === 'resuelto') {
            this.showReopenInfo.set(true);
          }
        },
        error: err => {
          console.error('Error fetching ticket details:', err);
          this.selectedTicket.set(ticket);
          this.setViewMode('detail');
          this.ticketSelected.emit(ticket);
        }
      });
  }

  canEditTicket(ticket: Ticket): boolean {
    return (
      this.isUserRole() &&
      ticket.status === 'abierto' &&
      (!ticket.editCount || ticket.editCount < 1) &&
      !this.hasAgentResponse(ticket)
    );
  }

  hasAgentResponse(ticket: Ticket): boolean {
    return (ticket.messages || []).some(
      m => m.role === 'agent' || m.role === 'admin' || m.role === 'owner'
    );
  }

  onEditStart(): void {
    const t = this.selectedTicket();
    if (!t) return;
    this.editDescription = t.description;
    this.editPriority = t.priority;
    this.isEditing.set(true);
  }

  onEditCancel(): void {
    this.isEditing.set(false);
  }

  onEditSave(): void {
    const t = this.selectedTicket();
    if (!t) return;

    this.ticketService
      .updateTicket(t.id, this.editDescription, this.editPriority, true)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: updated => {
          this.selectedTicket.set(updated);
          this.isEditing.set(false);
        },
        error: err => console.error('Error updating ticket:', err)
      });
  }

  onSubmitComment(event: Event): void {
    event.preventDefault();
    if (this.isSendingComment()) return;

    const ticket = this.selectedTicket();
    const txt = this.newCommentText.trim();
    if (!ticket || !txt) return;

    this.isSendingComment.set(true);
    this.ticketService
      .addComment(ticket.id, txt)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.newCommentText = '';
          this.ticketService
            .getTicketDetails(ticket.id)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
              next: updated => {
                this.selectedTicket.set(updated);
                this.isSendingComment.set(false);
              },
              error: () => this.isSendingComment.set(false)
            });
        },
        error: err => {
          console.error('Error adding comment:', err);
          this.isSendingComment.set(false);
        }
      });
  }

  insertKbAnswer(textToInsert: string): void {
    this.newCommentText = this.newCommentText.trim()
      ? `${this.newCommentText}\n\n${textToInsert}`
      : textToInsert;
    this.showKbPopup.set(false);
  }

  // --- Support Actions (Transfer, Resolve, Priority, Close) ---

  openTransferModal(ticket: Ticket): void {
    this.ticketToTransfer.set(ticket);
    this.showTransferModal.set(true);
  }

  closeTransferModal(): void {
    this.showTransferModal.set(false);
    this.ticketToTransfer.set(null);
  }

  onConfirmTransfer(payload: { agentId: string; reason: string }): void {
    const ticketId = this.ticketToTransfer()?.id;
    if (!ticketId) return;

    this.ticketService
      .assignTicket(ticketId, payload.agentId, payload.reason)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: updated => {
          this.selectedTicket.set(updated);
          this.closeTransferModal();
          this.showTransferSuccess.set(true);
        },
        error: err => console.error('Error transferring ticket:', err)
      });
  }

  openResolveConfirmation(ticketId: string): void {
    this.ticketToResolveId.set(ticketId);
    this.showResolveConfirmModal.set(true);
  }

  // Ticket Operations logic
  onSelectTicket(t: Ticket): void {
    if (this.currentUserRole() !== 'user') {
      this.markTicketAsRead(t.id);
    }
    this.ticketService.getTicketDetails(t.id).subscribe({
      next: (fullTicket) => {
        const parsed = this.parseTicket(fullTicket);
        this.nowTick.set(Date.now());
        this.selectedTicket.set(parsed);
        this.setViewMode('detail');
        this.ticketSelected.emit(parsed);

        const lastMsgTime = parsed.messages && parsed.messages.length > 0
          ? parsed.messages[parsed.messages.length - 1].created_at
          : new Date();
        this.markTicketMessagesAsSeen(parsed.id, lastMsgTime);

        if (this.currentUserRole() === 'user' && parsed.status === 'resuelto') {
          this.showReopenInfo.set(true);
        }
      });
  }

  // --- Archiving, Read Status & Toasts ---

  archiveTicket(ticketId: string): void {
    const ticket = this.ticketService.tickets().find(x => x.id === ticketId);
    const username = this.authService.currentUser()?.username;
    if (!ticket || !username) return;

    const archiveKey = this.getTicketArchiveKey(ticket);
    const current = this.archivedTicketIds();
    if (!current.includes(archiveKey)) {
      const updated = [...current, archiveKey];
      this.archivedTicketIds.set(updated);
      this.safeSetStorage(`hsi_archived_tickets_${username}`, updated);
    }
  }

  unarchiveTicket(ticketId: string): void {
    const ticket = this.ticketService.tickets().find(x => x.id === ticketId);
    const username = this.authService.currentUser()?.username;
    if (!ticket || !username) return;

    const archiveKey = this.getTicketArchiveKey(ticket);
    const updated = this.archivedTicketIds().filter(key => key !== archiveKey && key !== ticketId);
    this.archivedTicketIds.set(updated);
    this.safeSetStorage(`hsi_archived_tickets_${username}`, updated);
  }

  isTicketArchived(ticketOrId: Ticket | string): boolean {
    const archived = this.archivedTicketIds();
    if (typeof ticketOrId === 'string') {
      const ticket = this.ticketService.tickets().find(x => x.id === ticketOrId);
      if (!ticket) return archived.includes(ticketOrId);
      ticketOrId = ticket;
    }
    return archived.includes(this.getTicketArchiveKey(ticketOrId)) || archived.includes(ticketOrId.id);
  }

  hasUnreadResponse(ticket: Ticket): boolean {
    if (ticket.status === 'resuelto' || !ticket.messages || ticket.messages.length === 0) {
      return false;
    }

    const lastMsg = ticket.messages[ticket.messages.length - 1];
    if (this.isUserRole()) {
      if (lastMsg.role === 'user' || lastMsg.role === 'system') return false;
    } else {
      if (ticket.status === 'abierto') return false;
      if (!ticket.assigned_to || ticket.assigned_to !== this.currentUserId()) return false;
      if (lastMsg.role !== 'user') return false;
    }

    const lastSeen = this.lastSeenMessageTimes()[ticket.id];
    return !lastSeen || new Date(lastMsg.created_at).getTime() > new Date(lastSeen).getTime();
  }

  isTicketNew(ticket: Ticket): boolean {
    if (ticket.status !== 'abierto' || ticket.assigned_to || this.readTicketIds().includes(ticket.id)) {
      return false;
    }
    return !ticket.messages?.some(m => m.role === 'agent');
  }

  goToTicketFromToast(): void {
    const ticketId = this.toastTicketId();
    if (ticketId) {
      const ticket = this.ticketService.tickets().find(x => x.id === ticketId);
      if (ticket) this.onSelectTicket(ticket);
    }
    this.toastMessage.set(null);
    this.toastTicketId.set(null);
  }

  closeToast(event: Event): void {
    event.stopPropagation();
    this.toastMessage.set(null);
    this.toastTicketId.set(null);
  }

  // --- Display Formatting Helpers ---

  getPriorityClass(name: string): string {
    const n = (name || '').toLowerCase();
    if (n.includes('urgente') || n.includes('crit') || n.includes('crít')) return 'critica';
    if (n.includes('alta')) return 'alta';
    if (n.includes('media')) return 'media';
    return 'baja';
  }

  getPriorityChipClass(name: string): string {
    const n = (name || '').toLowerCase();
    if (n.includes('crit') || n.includes('crít')) return 'critica';
    if (n.includes('alta')) return 'high';
    if (n.includes('media')) return 'medium';
    return 'low';
  }

    this.ticketService.addComment(t.id, txt).subscribe({
      next: () => {
        this.newCommentText = '';
        this.ticketService.getTicketDetails(t.id).subscribe({
          next: (updatedTicket) => {
            const parsed = this.parseTicket(updatedTicket);
            this.nowTick.set(Date.now());
            this.selectedTicket.set(parsed);
            this.isSendingComment.set(false);
          },
          error: () => {
            this.isSendingComment.set(false);
          }
        });
      },
      error: (err) => {
        console.error('Error adding comment:', err);
        this.isSendingComment.set(false);
      }
    });
  }

  getTicketUserInitials(userId: string): string {
    if (!userId) return 'U';
    return userId.split('@')[0].substring(0, 1).toUpperCase();
  }

  formatDisplayName(name: string): string {
    if (!name) return '';
    return name
      .split('@')[0]
      .replace(/[._-]/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(' ');
  }

  getTicketUserFirstName(userId: string): string {
    return userId ? this.formatDisplayName(userId) : 'Usuario';
  }

  getCommentSender(comment: TicketMessage): string {
    if (comment.role === 'bot') return 'Asistente Virtual';
    if (comment.role === 'system') return 'Sistema';
    return this.formatDisplayName(comment.sender_id);
  }

  getAgentName(agentId: string): string {
    const agent = this.agentsList().find(a => a.id === agentId);
    if (agent) {
      return this.formatDisplayName(`${agent.first_name} ${agent.last_name}`);
    }
    return this.formatDisplayName(agentId);
  }

  getStatusLabel(status: string): string {
    return status === 'en_progreso' ? 'En progreso' : status;
  }

  getElapsedText(date: Date): string {
    const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
    if (seconds >= 31536000) return `${Math.floor(seconds / 31536000)}a`;
    if (seconds >= 2592000) return `${Math.floor(seconds / 2592000)}m`;
    if (seconds >= 86400) return `${Math.floor(seconds / 86400)}d`;
    if (seconds >= 3600) return `${Math.floor(seconds / 3600)}h`;
    if (seconds >= 60) return `${Math.floor(seconds / 60)}min`;
    return '1m';
  }

  // --- Internal Helpers ---

  private initForm(): void {
    this.ticketForm = this.fb.group({
      title: ['', [Validators.required, Validators.maxLength(100)]],
      email: ['', [Validators.required, Validators.email]],
      institution: ['', Validators.required],
      description: ['', Validators.required]
    });
  }

  onAssignChange(ticketId: string, event: Event): void {
    const select = event.target as HTMLSelectElement;
    const agentId = select.value;
    if (!agentId || agentId === this.currentUserId()) return;
    if (this.selectedTicket()?.status === 'resuelto') return;

    this.ticketService.assignTicket(ticketId, agentId).subscribe({
      next: (updatedTicket) => {
        const parsed = this.parseTicket(updatedTicket, this.selectedTicket()?.messages);
        this.selectedTicket.set(parsed);
      },
      error: (err) => {
        console.error('Error reassigning ticket:', err);
      }
    });
  }

  changeStatusQuick(ticketId: string, status: string): void {
    this.ticketService.updateTicketStatus(ticketId, status).subscribe({
      next: (updatedTicket) => {
        const parsed = this.parseTicket(updatedTicket, this.selectedTicket()?.messages);
        this.nowTick.set(Date.now());
        this.selectedTicket.set(parsed);
        this.ticketService.getTicketDetails(ticketId).subscribe({
          next: (fullTicket) => {
            this.nowTick.set(Date.now());
            this.selectedTicket.set(this.parseTicket(fullTicket));
          }
        });
      },
      error: (err) => {
        console.error('Error changing ticket status:', err);
        alert(err.error?.error || 'No se pudo actualizar el estado del ticket');
      }
    });
  }

  private scrollToBottom(): void {
    setTimeout(() => {
      const element = this.commentsList?.nativeElement;
      if (element) {
        element.scrollTop = element.scrollHeight;
      }
    }, 100);
  }

  private cleanTagName(str: string): string {
    return (str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  private getTicketArchiveKey(ticket: Ticket): string {
    const userPart = ticket.creator_email || ticket.user_id || '';
    return `key_${userPart}_${ticket.title || ''}_${ticket.institution || ''}`.replace(/\s+/g, '_');
  }

  private filterAndSortUserTickets(list: Ticket[], query: string, applyStatusFilter: boolean): Ticket[] {
    let filtered = list;

    if (query) {
      filtered = filtered.filter(
        t => t.title.toLowerCase().includes(query) || t.description.toLowerCase().includes(query)
      );
    }

    if (applyStatusFilter) {
      const statusFilter = this.userStatusFilter();
      if (statusFilter === 'open') {
        filtered = filtered.filter(t => t.status === 'abierto');
      } else if (statusFilter === 'in_progress') {
        filtered = filtered.filter(
          t => t.status === 'en_progreso' || t.status === 'transferido' || t.status === 'reabierto'
        );
      } else if (statusFilter === 'resolved') {
        filtered = filtered.filter(t => t.status === 'resuelto');
      }
    }

    const tagFilter = this.userTagFilter();
    if (tagFilter !== 'all') {
      const cleanFilter = this.cleanTagName(tagFilter);
      filtered = filtered.filter(t => t.tags.some(tag => this.cleanTagName(tag) === cleanFilter));
    }

    const sortVal = this.userSort();
    return [...filtered].sort((a, b) => {
      if (sortVal === 'oldest') {
        return a.created_at.getTime() - b.created_at.getTime();
      }
      if (sortVal === 'priority') {
        const diff = (PRIORITY_WEIGHTS[b.priority] || 0) - (PRIORITY_WEIGHTS[a.priority] || 0);
        if (diff !== 0) return diff;
      }
      return b.created_at.getTime() - a.created_at.getTime();
    });
  }

  private getAgentTicketSortScore(ticket: Ticket): number {
    if (this.isTicketNew(ticket)) return 1;
    if (this.hasUnreadResponse(ticket)) return 2;
    switch (ticket.status) {
      case 'abierto': return 3;
      case 'reabierto': return 4;
      case 'en_progreso':
      case 'transferido': return 5;
      case 'resuelto': return 6;
      default: return 7;
    }
  }

  openTransferModal(ticket: Ticket): void {
    if (ticket.status === 'resuelto') return;
    this.ticketToTransfer.set(ticket);
    this.selectedTransferAgentId.set('');
    this.transferReason.set('');
    this.transferSearchQuery.set('');
    this.selectedSpecializationFilter.set('Todos');
    this.onlineStatusFilter.set('todos');
    this.showTransferModal.set(true);
  }

  private initLastSeenTimes(userId: string): void {
    this.lastSeenMessageTimes.set(
      this.safeGetStorage<Record<string, string>>(`last_seen_message_times_${userId}`) || {}
    );
  }

  selectAgentForTransfer(agent: any): void {
    if (!agent.is_active || agent.id === this.currentUserId()) return; // Cannot select inactive agents or self
    this.selectedTransferAgentId.set(agent.id);
  }

  private markTicketAsRead(ticketId: string): void {
    const userId = this.currentUserId();
    if (!userId || this.readTicketIds().includes(ticketId)) return;

    const updated = [...this.readTicketIds(), ticketId];
    this.readTicketIds.set(updated);
    this.safeSetStorage(`read_ticket_ids_${userId}`, updated);
  }

  confirmTransfer(): void {
    if (this.isTransferring()) return;

    const ticket = this.ticketToTransfer();
    const ticketId = ticket?.id;
    const agentId = this.selectedTransferAgentId();
    const reason = this.transferReason().trim();

    if (!ticketId || !agentId || agentId === this.currentUserId() || reason.length < 4 || ticket?.status === 'resuelto') return;

    this.isTransferring.set(true);
    this.ticketService.assignTicket(ticketId, agentId, reason).subscribe({
      next: (updatedTicket) => {
        const parsed = this.parseTicket(updatedTicket, this.selectedTicket()?.messages);
        this.selectedTicket.set(parsed);
        this.ticketService.getTicketDetails(ticketId).subscribe({
          next: (fullTicket) => {
            this.selectedTicket.set(this.parseTicket(fullTicket));
          }
        });
        this.isTransferring.set(false);
        this.closeTransferModal();
        this.showTransferSuccess.set(true);
      },
      error: (err) => {
        console.error('Error transferring ticket:', err);
        this.isTransferring.set(false);
        alert('No se pudo transferir el ticket: ' + (err.error?.error || err.message));
      }
    });
  }

  openResolveConfirmation(ticketId: string): void {
    const ticket = this.selectedTicket();
    if (!ticket || ticket.status === 'resuelto' || ticket.close_requested) return;
    if (!this.hasAgentCommented(ticket) || this.getCloseCooldownSeconds(ticket) > 0) return;
    this.ticketToResolveId.set(ticketId);
    this.showResolveConfirmModal.set(true);
  }

    const times = { ...this.lastSeenMessageTimes(), [ticketId]: lastMsgTime.toISOString() };
    this.lastSeenMessageTimes.set(times);
    this.safeSetStorage(`last_seen_message_times_${user.id}`, times);

    if (this.toastTicketId() === ticketId) {
      this.toastMessage.set(null);
      this.toastTicketId.set(null);
    }
  }

  hasAgentCommented(ticket: Ticket): boolean {
    if (!ticket || !ticket.messages) return false;
    const reopenedAtMs = ticket.reopened_at ? new Date(ticket.reopened_at).getTime() : null;
    return ticket.messages.some(m => {
      const isAgentRole = m.role === 'agent' || m.role === 'admin' || m.role === 'owner';
      if (!isAgentRole) return false;
      if (reopenedAtMs !== null) {
        return new Date(m.created_at).getTime() > reopenedAtMs;
      }
      return true;
    });
  }

  getCloseCooldownSeconds(ticket: Ticket): number {
    if (!ticket || !ticket.close_rejected_at) return 0;
    const rejectedAtMs = new Date(ticket.close_rejected_at).getTime();

    // Si el usuario envió una respuesta luego de rechazar la solicitud, el timer queda obsoleto
    if (ticket.messages && ticket.messages.some(m => m.role === 'user' && new Date(m.created_at).getTime() > rejectedAtMs)) {
      return 0;
    }

    const totalCooldownMs = 5 * 60 * 1000;
    const remainingMs = totalCooldownMs - (this.nowTick() - rejectedAtMs);
    if (remainingMs <= 0) return 0;
    return Math.min(300, Math.ceil(remainingMs / 1000));
  }

  formatCooldown(totalSeconds: number): string {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  getResolveButtonTooltip(ticket: Ticket): string {
    if (!this.hasAgentCommented(ticket)) {
      return ticket.reopened_at
        ? 'Debes interactuar al menos una vez con el usuario luego de reabrir el ticket antes de poder solicitar su resolución'
        : 'Debes responder al ticket al menos una vez antes de poder proponer su resolución';
    }
    if (ticket.close_requested) {
      return 'Ya has solicitado el cierre del ticket';
    }
    const cooldown = this.getCloseCooldownSeconds(ticket);
    if (cooldown > 0) {
      return `El usuario rechazó la solicitud. Podrás reintentar en ${this.formatCooldown(cooldown)} o cuando el usuario envíe una respuesta.`;
    }
    return 'Resolver Ticket';
  }

  onConfirmClose(ticketId: string): void {
    this.ticketService.confirmClose(ticketId).subscribe({
      next: (updatedTicket) => {
        const parsed = this.parseTicket(updatedTicket, this.selectedTicket()?.messages);
        this.selectedTicket.set(parsed);
        this.ticketService.getTicketDetails(ticketId).subscribe({
          next: (fullTicket) => {
            this.selectedTicket.set(this.parseTicket(fullTicket));
          }
        });
      },
      error: (err) => {
        console.error('Error confirming ticket resolution:', err);
      }
      this.isFirstLoad = false;
      return;
    }

    const isUser = this.isUserRole();
    let hasNewNotification = false;
    let toastMsg = '';
    let toastId = '';
    let toastType: 'mensaje' | 'prioridad' | 'agente' | 'estado' = 'mensaje';

    for (const t of tickets) {
      const prev = this.previousTicketsMap.get(t.id);
      let changed = false;

      if (prev) {
        if (isUser) {
          if (prev.priority !== t.priority) {
            toastMsg = `La prioridad del ticket "${t.title}" cambió de "${prev.priority}" a "${t.priority}".`;
            toastId = t.id;
            toastType = 'prioridad';
            hasNewNotification = true;
            changed = true;
          } else if (prev.assigned_to !== t.assigned_to) {
            const oldAgent = prev.assigned_to ? this.getAgentName(prev.assigned_to) : 'Ninguno';
            const newAgent = t.assigned_to ? (t.agent_name || this.getAgentName(t.assigned_to)) : 'Ninguno';
            toastMsg = `El ticket "${t.title}" fue asignado a "${newAgent}" (antes: "${oldAgent}").`;
            toastId = t.id;
            toastType = 'agente';
            hasNewNotification = true;
            changed = true;
          } else if ((prev.status !== t.status || prev.close_requested !== t.close_requested) && t.status !== 'abierto') {
            const statusLabels: Record<string, string> = {
              en_progreso: 'En progreso',
              resuelto: 'Resuelto',
              transferido: 'Transferido',
              reabierto: 'Reabierto'
            };
            if (t.status === 'resuelto' && prev.status !== 'resuelto') {
              toastMsg = `El ticket "${t.title}" ha sido resuelto.`;
            } else if (t.close_requested && !prev.close_requested) {
              toastMsg = `Solicitud de ticket resuelto: El agente propuso resolver el ticket "${t.title}".`;
            } else if (!t.close_requested && prev.close_requested && t.status !== 'resuelto') {
              toastMsg = `La propuesta de resolución para el ticket "${t.title}" fue rechazada.`;
            } else {
              toastMsg = `El estado del ticket "${t.title}" cambió a "${statusLabels[t.status] || t.status}".`;
            }
            toastId = t.id;
            toastType = 'estado';
            hasNewNotification = true;
            changed = true;
          }
        } else {
          if (prev.status !== 'resuelto' && t.status === 'resuelto') {
            toastMsg = `El usuario aprobó el cierre del ticket "${t.title}".`;
            toastId = t.id;
            toastType = 'estado';
            hasNewNotification = true;
            changed = true;
          } else if (prev.close_requested && !t.close_requested && t.status !== 'resuelto') {
            toastMsg = `El usuario rechazó la propuesta de resolución del ticket "${t.title}".`;
            toastId = t.id;
            toastType = 'estado';
            hasNewNotification = true;
            changed = true;
          }
        }

  onRejectClose(ticketId: string): void {
    this.ticketService.rejectClose(ticketId).subscribe({
      next: (updatedTicket) => {
        const parsed = this.parseTicket(updatedTicket, this.selectedTicket()?.messages);
        this.nowTick.set(Date.now());
        this.selectedTicket.set(parsed);
        this.ticketService.getTicketDetails(ticketId).subscribe({
          next: (fullTicket) => {
            this.nowTick.set(Date.now());
            this.selectedTicket.set(this.parseTicket(fullTicket));
          }
        });
      },
      error: (err) => {
        console.error('Error rejecting ticket resolution:', err);
      }

      this.previousTicketsMap.set(t.id, {
        priority: t.priority,
        status: t.status,
        assigned_to: t.assigned_to,
        close_requested: t.close_requested
      });

      if (!changed && this.hasUnreadResponse(t) && t.messages?.length) {
        const lastMsg = t.messages[t.messages.length - 1];
        const isViewing = this.selectedTicket()?.id === t.id && this.innerViewMode() === 'detail';

        if (isViewing) {
          this.markTicketMessagesAsSeen(t.id, new Date(lastMsg.created_at));
        } else if (!this.notifiedMessageIds.has(lastMsg.id)) {
          if (isUser || lastMsg.role === 'user') {
            this.notifiedMessageIds.add(lastMsg.id);
            toastMsg = lastMsg.role === 'system' ? lastMsg.content : `El ticket "${t.title}" tiene un nuevo mensaje.`;
            toastId = t.id;
            toastType = 'mensaje';
            hasNewNotification = true;
          }
        }
      }
    }

    if (currentTicket?.status === 'resuelto') {
      selectEl.value = oldPriority;
      return;
    }

    if (newPriority === oldPriority) return;

  private setMockSystemTags(): void {
    this.systemTags.set([
      { id: '6a4bb000a9ad10c7c59df8a3', name: 'Acceso' },
      { id: '6a4bb000a9ad10c7c59df8a4', name: 'Autenticación' },
      { id: '6a4bb000a9ad10c7c59df8a5', name: 'Historia clínica' },
      { id: '6a4bb000a9ad10c7c59df8a6', name: 'Odontología' },
      { id: '6a4bb000a9ad10c7c59df8a7', name: 'Snomed CT' },
      { id: '6a4bb000a9ad10c7c59df8a8', name: 'Administración' },
      { id: '6a4cfe0a923044c942ffc27b', name: 'Facturación' },
      { id: '6a4bb000a9ad10c7c59df8aa', name: 'Turnos' }
    ]);
  }

  private safeGetStorage<T>(key: string): T | null {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }

  confirmPriorityChange(): void {
    const pending = this.pendingPriorityChange();
    if (!pending) return;

    if (this.selectedTicket()?.status === 'resuelto') {
      this.closePriorityConfirmModal();
      return;
    }

    this.showPriorityConfirmModal.set(false);

    this.ticketService.changePriority(pending.ticketId, pending.newPriority).subscribe({
      next: (updatedTicket) => {
        const parsed = this.parseTicket(updatedTicket, this.selectedTicket()?.messages);
        this.selectedTicket.set(parsed);
        this.ticketService.getTicketDetails(pending.ticketId).subscribe({
          next: (fullTicket) => {
            this.selectedTicket.set(this.parseTicket(fullTicket));
          }
        });
        this.pendingPriorityChange.set(null);
      },
      error: (err) => {
        console.error('Error changing ticket priority:', err);
        if (pending.selectEl) {
          const currentTicket = this.selectedTicket();
          pending.selectEl.value = currentTicket?.priority || 'Media';
        }
        this.pendingPriorityChange.set(null);
        alert('No se pudo cambiar la prioridad del ticket: ' + (err.error?.error || err.message));
      }
    });
  }
}