import {
  Component,
  Output,
  EventEmitter,
  HostListener,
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
import { AttachmentViewerComponent } from '../../../../shared/components/attachment-viewer/attachment-viewer.component';
import { EmailVerificationModalComponent } from '../../../../shared/components/email-verification-modal/email-verification-modal.component';

type ViewMode = 'create' | 'list' | 'detail' | 'archived';
type StatusFilter = 'todos' | 'abierto' | 'en_progreso' | 'reabierto' | 'transferido' | 'resuelto';
type UserSortOption = 'recent' | 'oldest' | 'priority' | 'alphabetical';

const PRIORITY_WEIGHTS: Record<string, number> = {
  Crítica: 4,
  Alta: 3,
  Media: 2,
  Baja: 1
};

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const ALLOWED_UPLOAD_EXTS = new Set([
  'jpg', 'jpeg', 'png', 'webp', 'gif',
  'mp4', 'webm', 'mov',
  'mp3',
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'txt', 'csv'
]);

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
    KbShortcutModalComponent,
    AttachmentViewerComponent,
    EmailVerificationModalComponent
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
                  <label>Correo electrónico para notificaciones</label>
                  <div class="email-readonly-row">
                    <div class="input-container email-readonly-container">
                      <span
                        class="material-icons input-icon"
                        [class.email-verified-icon]="hasVerifiedEmail()"
                      >
                        {{ hasVerifiedEmail() ? 'mark_email_read' : 'mail_outline' }}
                      </span>
                      <input
                        type="email"
                        class="readonly-email-input"
                        [value]="verifiedAccountEmail()"
                        placeholder="Sin correo electrónico verificado"
                        readonly
                        tabindex="-1"
                      />
                    </div>
                    <button
                      type="button"
                      class="email-manage-btn"
                      (click)="showEmailModal.set(true)"
                    >
                      {{ hasVerifiedEmail() ? 'Cambiar' : 'Agregar correo' }}
                    </button>
                  </div>
                  @if (hasVerifiedEmail()) {
                    <span class="field-hint">
                      Recibirás avisos en este correo verificado cuando tu ticket sea asignado, transferido o resuelto.
                    </span>
                  } @else {
                    <span class="field-hint field-hint-warning">
                      Podés enviar el ticket sin correo, pero no recibirás notificaciones por email hasta verificar uno.
                    </span>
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
                  accept="image/*,video/mp4,video/webm,video/quicktime,audio/mpeg,.mp3,.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv"
                  (change)="onFileSelected($event)"
                />
                <span class="material-icons clip-icon">attachment</span>
                <p>
                  {{ isUploadingFiles() ? 'Subiendo archivos...' : 'Arrastrá archivos o hacé click para adjuntar (máx. 25 MB)' }}
                </p>
              </div>

              @if (uploadError()) {
                <p class="upload-error-text">{{ uploadError() }}</p>
              }

              @if (attachments().length > 0) {
                <div class="uploaded-chips-row">
                  @for (att of attachments(); track att) {
                    <span class="uploaded-chip">
                      <span class="material-icons">attach_file</span>
                      <span>{{ getAttachmentLabel(att) }}</span>
                      <button type="button" (click)="removeAttachment(att)" title="Quitar archivo">×</button>
                    </span>
                  }
                </div>
              }
            </div>

            <div class="separator"></div>

            @if (submitError(); as errMsg) {
              <div class="submit-error-banner" role="alert">
                <span class="material-icons">error_outline</span>
                <span>{{ errMsg }}</span>
              </div>
            }

            <div class="form-actions">
              <button
                type="button"
                class="cancel-btn"
                (click)="onCancel()"
                [disabled]="isSubmitting() || isUploadingFiles()"
              >
                Cancelar
              </button>
              <button
                type="submit"
                class="send-btn"
                [disabled]="isSubmitting() || isUploadingFiles() || ticketForm.invalid || selectedTags().length < 1 || selectedTags().length > 5"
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
              <div class="stat-card total" [class.active]="selectedStatusFilter() === 'todos'" (click)="setStatusFilter('todos')">
                <span class="stat-label">Total</span>
                <span class="stat-value">{{ statsTotal() }}</span>
              </div>
              <div class="stat-card abiertos" [class.active]="selectedStatusFilter() === 'abierto'" (click)="setStatusFilter('abierto')">
                <span class="stat-label">Abiertos</span>
                <span class="stat-value">{{ statsAbiertos() }}</span>
              </div>
              <div class="stat-card progreso" [class.active]="selectedStatusFilter() === 'en_progreso'" (click)="setStatusFilter('en_progreso')">
                <span class="stat-label">En progreso</span>
                <span class="stat-value">{{ statsProgreso() }}</span>
              </div>
              <div class="stat-card reabiertos" [class.active]="selectedStatusFilter() === 'reabierto'" (click)="setStatusFilter('reabierto')">
                <span class="stat-label">Reabiertos</span>
                <span class="stat-value">{{ statsReabiertos() }}</span>
              </div>
              <div class="stat-card transferidos" [class.active]="selectedStatusFilter() === 'transferido'" (click)="setStatusFilter('transferido')">
                <span class="stat-label">Transferidos</span>
                <span class="stat-value">{{ statsTransferidos() }}</span>
              </div>
              <div class="stat-card resueltos" [class.active]="selectedStatusFilter() === 'resuelto'" (click)="setStatusFilter('resuelto')">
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

              <div class="institution-filter-dropdown">
                <button
                  type="button"
                  class="institution-filter-btn"
                  [class.active]="selectedInstitutions().length > 0"
                  (click)="toggleInstitutionDropdown()"
                >
                  <span class="material-icons icon-md">local_hospital</span>
                  <span class="institution-btn-label">
                    @if (selectedInstitutions().length === 0) {
                      Instituciones / CAPS
                    } @else if (selectedInstitutions().length === 1) {
                      {{ selectedInstitutions()[0] }}
                    } @else {
                      Instituciones ({{ selectedInstitutions().length }})
                    }
                  </span>
                  <span class="material-icons icon-md">
                    {{ showInstitutionDropdown() ? 'expand_less' : 'expand_more' }}
                  </span>
                </button>

                @if (showInstitutionDropdown()) {
                  <div class="institution-dropdown-panel">
                    <div class="institution-dropdown-header">
                      <span class="dropdown-title">Filtrar Institución</span>
                      <div class="dropdown-quick-actions">
                        <button type="button" class="quick-filter-link" (click)="toggleOnlyCaps()">
                          {{ areOnlyCapsSelected() ? 'Quitar CAPS' : 'Solo CAPS' }}
                        </button>
                        @if (selectedInstitutions().length > 0) {
                          <button type="button" class="quick-filter-link clear" (click)="clearInstitutionFilter()">
                            Limpiar
                          </button>
                        }
                      </div>
                    </div>
                    <div class="institution-checkbox-list">
                      @for (inst of availableInstitutionsForFilter(); track inst.name) {
                        <label class="institution-checkbox-item">
                          <input
                            type="checkbox"
                            [checked]="isInstitutionSelected(inst.name)"
                            (change)="toggleInstitutionFilter(inst.name)"
                          />
                          <span class="inst-label-text" [title]="inst.name">{{ inst.name }}</span>
                          @if (inst.count > 0) {
                            <span class="inst-ticket-count">{{ inst.count }}</span>
                          }
                        </label>
                      } @empty {
                        <div class="institution-empty">No hay instituciones cargadas.</div>
                      }
                    </div>
                  </div>
                }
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
                        <span class="institution-name-card" title="Institución / CAPS de origen">
                          <span class="material-icons icon-xs">local_hospital</span>
                          {{ ticket.institution }}
                        </span>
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
                    <span class="info-label">Institución / CAPS</span>
                    <span class="info-value">{{ ticket.institution }}</span>
                  </div>
                  @if (ticket.contact_email) {
                    <div class="info-block">
                      <span class="info-label">Correo de contacto</span>
                      <span class="info-value">{{ ticket.contact_email }}</span>
                    </div>
                  }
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
                              <span class="material-icons icon-md">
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
                            <span class="material-icons icon-md">swap_horiz</span>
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
                    <div class="attachments-section-header">
                      <h4>Archivos Adjuntos</h4>
                      <button
                        type="button"
                        class="attachments-info-btn"
                        [class.active]="showAttachmentsInfo()"
                        (click)="showAttachmentsInfo.set(!showAttachmentsInfo())"
                        title="Política de retención de archivos"
                        aria-label="Política de retención de archivos"
                      >
                        <span class="material-icons">info_outline</span>
                      </button>
                    </div>

                    @if (showAttachmentsInfo()) {
                      <div class="attachments-retention-banner" role="note">
                        <span class="material-icons banner-icon">schedule</span>
                        <p>
                          Todos los archivos multimedia y documentos adjuntos —tanto fuera como dentro de la ventana de chat— serán eliminados automáticamente a las <strong>72 horas</strong> de resolverse el ticket. Se recomienda descargarlos.
                        </p>
                        <button
                          type="button"
                          class="close-retention-banner-btn"
                          (click)="showAttachmentsInfo.set(false)"
                          title="Cerrar"
                          aria-label="Cerrar aviso"
                        >
                          <span class="material-icons">close</span>
                        </button>
                      </div>
                    }

                    <app-attachment-viewer [attachments]="ticket.attachments"></app-attachment-viewer>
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
                        @if (comment.content) {
                          <p class="comment-body">{{ comment.content }}</p>
                        }
                        @if (comment.attachments && comment.attachments.length > 0) {
                          <app-attachment-viewer [attachments]="comment.attachments"></app-attachment-viewer>
                        }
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
                      [placeholder]="ticket.status === 'resuelto' ? 'Escribí un comentario para reabrir este ticket...' : (isUserRole() ? 'Escribí un comentario o respuesta para el equipo de soporte...' : 'Escribí una respuesta o comentario para el usuario...')"
                    ></textarea>

                    @if (commentUploadError()) {
                      <p class="upload-error-text">{{ commentUploadError() }}</p>
                    }

                    @if (commentAttachments().length > 0) {
                      <div class="uploaded-chips-row">
                        @for (att of commentAttachments(); track att) {
                          <span class="uploaded-chip">
                            <span class="material-icons">attach_file</span>
                            <span>{{ getAttachmentLabel(att) }}</span>
                            <button type="button" (click)="removeCommentAttachment(att)" title="Quitar archivo">×</button>
                          </span>
                        }
                      </div>
                    }

                    <div class="comment-actions-row">
                      <div class="comment-actions-left">
                        <input
                          #chatFileInput
                          type="file"
                          class="hidden-file-input"
                          multiple
                          accept="image/*,video/mp4,video/webm,video/quicktime,audio/mpeg,.mp3,.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv"
                          (change)="onCommentFileSelected($event)"
                        />
                        <button
                          type="button"
                          class="kb-shortcut-btn"
                          (click)="chatFileInput.click()"
                          [disabled]="isUploadingCommentFiles()"
                          title="Adjuntar foto, video o documento (máx. 25 MB)"
                        >
                          <span class="material-icons">attach_file</span>
                          <span>{{ isUploadingCommentFiles() ? 'Subiendo...' : 'Adjuntar' }}</span>
                        </button>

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
                        [disabled]="(!newCommentText.trim() && commentAttachments().length === 0) || isSendingComment() || isUploadingCommentFiles()"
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
        <app-transfer-ticket-modal
          [agents]="agentsList()"
          [systemTags]="systemTags()"
          [currentUserId]="currentUserId()"
          [assignedAgentId]="ticketToTransfer()?.assigned_to || ''"
          [isTransferring]="isTransferring()"
          (close)="onCancelTransferModal()"
          (confirm)="onConfirmTransfer($event)"
        ></app-transfer-ticket-modal>
      }

      @if (showKbPopup()) {
        <app-kb-shortcut-modal
          (close)="showKbPopup.set(false)"
          (insert)="insertKbAnswer($event)"
        ></app-kb-shortcut-modal>
      }

      @if (showEmailModal()) {
        <app-email-verification-modal
          mode="manage"
          (closed)="showEmailModal.set(false)"
        ></app-email-verification-modal>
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
              @if (hasVerifiedEmail()) {
                Recibirás avisos en <strong>{{ verifiedAccountEmail() }}</strong> cuando un agente tome tu solicitud, si es derivada o cuando sea resuelta. Recordá que podés editar el ticket solo una vez antes de que un agente responda.
              } @else {
                Tu ticket fue registrado correctamente. Recordá que podés editarlo solo una vez antes de que un agente responda. Si querés recibir notificaciones por correo, podés configurar uno desde el ícono de correo en la barra lateral.
              }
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

    .field-hint {
      font-family: var(--font-body);
      font-size: 11px;
      color: var(--color-text-muted);
      margin-top: -4px;
    }

    .field-hint-warning {
      color: #b45309;
    }

    .email-readonly-row {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .email-readonly-container {
      flex: 1;
      min-width: 0;
    }

    .input-container input.readonly-email-input {
      background-color: #f8fafc;
      color: #475569;
      cursor: default;
    }

    .input-icon.email-verified-icon {
      color: #059669;
    }

    .email-manage-btn {
      height: 44px;
      padding: 0 14px;
      border-radius: var(--radius-input);
      border: 1.5px solid var(--color-accent-teal);
      background-color: #ffffff;
      color: var(--color-accent-teal);
      font-family: var(--font-heading);
      font-size: 12.5px;
      font-weight: 600;
      white-space: nowrap;
      cursor: pointer;
      transition: background-color 0.2s ease, color 0.2s ease;
      flex-shrink: 0;
    }

    .email-manage-btn:hover {
      background-color: #f0fdfa;
    }

    .submit-error-banner {
      display: flex;
      align-items: center;
      gap: 8px;
      background-color: #fef2f2;
      border: 1px solid #fecaca;
      color: #b91c1c;
      border-radius: 8px;
      padding: 10px 14px;
      margin-bottom: 16px;
      font-family: var(--font-body);
      font-size: 13px;
      font-weight: 500;
    }

    .submit-error-banner .material-icons {
      font-size: 18px;
      flex-shrink: 0;
    }

    .upload-error-text {
      color: #dc2626;
      font-family: var(--font-body);
      font-size: 12.5px;
      font-weight: 500;
      margin: 6px 0 0;
    }

    .uploaded-chips-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 8px;
    }

    .uploaded-chip {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 5px 10px;
      border-radius: 999px;
      background: #e6f4f1;
      border: 1px solid #99f6e4;
      color: #0f766e;
      font-family: var(--font-body);
      font-size: 12.5px;
      font-weight: 500;
      max-width: 100%;
    }

    .uploaded-chip .material-icons {
      font-size: 15px;
      flex-shrink: 0;
    }

    .uploaded-chip button {
      border: none;
      background: transparent;
      color: #0f766e;
      font-size: 15px;
      font-weight: 700;
      line-height: 1;
      cursor: pointer;
      padding: 0 2px;
    }

    .label-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
    }

    .char-counter {
      font-size: 11px;
      color: #90A4AE;
    }

    .attachments-section-header {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-bottom: 8px;
    }

    .detail-attachments-section .attachments-section-header h4 {
      margin: 0;
      line-height: 1.2;
    }

    .attachments-section-header h4 {
      margin-bottom: 0;
    }

    .attachments-info-btn:hover,
    .attachments-info-btn.active {
      color: #475569;
    }

    .attachments-info-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      margin: 0;
      line-height: 1;
      border: none;
      background: transparent;
      color: #94a3b8;
      cursor: pointer;
      transition: color 0.15s ease;
    }

    .attachments-info-btn .material-icons {
      font-size: 17px;
      line-height: 1;
      display: block;
    }

    .attachments-retention-banner {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 10px 14px;
      margin-bottom: 12px;
      background-color: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      color: #475569;
      font-family: var(--font-body);
      font-size: 12.5px;
      line-height: 1.5;
      box-sizing: border-box;
      max-width: 100%;
    }

    .attachments-retention-banner p {
      margin: 0;
      flex: 1;
    }

    .close-retention-banner-btn {
      background: transparent;
      border: none;
      color: #94a3b8;
      cursor: pointer;
      padding: 2px;
      display: inline-flex;
      align-items: center;
      transition: color 0.15s ease;
    }

    .close-retention-banner-btn:hover {
      background-color: rgba(180, 83, 9, 0.1);
    }

    .close-retention-banner-btn .material-icons {
      font-size: 17px;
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
    .drag-drop-zone p { font-family: var(--font-body); font-size: 13px; color: var(--color-text-muted); margin: 0; }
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
    .institution-name-card {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-weight: 600;
      font-size: 11.5px;
      color: #00695C;
      background-color: #E0F2F1;
      border: 1px solid #B2DFDB;
      padding: 2px 8px;
      border-radius: 12px;
    }
    .card-date-timestamp { font-weight: 500; }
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
    .priority-select-agent:hover:not(:disabled) { box-shadow: 0 4px 8px rgba(0, 0, 0, 0.08); transform: translateY(-1px); }
    .priority-select-agent:disabled { opacity: 0.7; cursor: not-allowed; }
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
      max-height: 360px;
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
    .comment-actions-row { display: flex; justify-content: space-between; align-items: center; width: 100%; margin-top: 8px; gap: 12px; flex-wrap: wrap; }
    .comment-actions-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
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
    .kb-shortcut-btn:hover:not(:disabled) {
      background-color: var(--color-bg-secondary);
      border-color: var(--color-accent-teal);
      color: var(--color-accent-teal);
      transform: translateY(-1px);
    }
    .kb-shortcut-btn:disabled {
      opacity: 0.6;
      cursor: not-allowed;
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
    .transfer-action-btn:hover:not(:disabled) { background-color: #0277BD; }
    .transfer-action-btn:disabled { opacity: 0.55; cursor: not-allowed; }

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

    .stat-card.active {
      border-color: var(--color-accent-teal);
      background-color: #F4FBF9;
      box-shadow: 0 4px 10px rgba(0, 105, 92, 0.1);
    }

    .agent-tabs-container {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px;
      margin-bottom: 16px;
      padding: 0 4px;
      width: 100%;
    }
    .funnel-icon { color: #90A4AE; font-size: 20px; flex-shrink: 0; margin-left: 4px; }

    /* Institution / CAPS Dropdown Filter */
    .institution-filter-dropdown {
      position: relative;
      flex-shrink: 0;
    }
    .institution-filter-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 14px;
      border: 1px solid #E0E0E0;
      background: white;
      font-family: var(--font-body);
      font-size: 13px;
      font-weight: 500;
      color: #37474F;
      cursor: pointer;
      border-radius: 20px;
      transition: all 0.2s ease;
      max-width: 240px;
    }
    .institution-btn-label {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .institution-filter-btn:hover {
      border-color: var(--color-accent-teal);
      background-color: #F5F7F8;
    }
    .institution-filter-btn.active {
      background-color: #E0F2F1;
      border-color: var(--color-accent-teal);
      color: #00695C;
      font-weight: 600;
    }
    .institution-dropdown-panel {
      position: absolute;
      top: calc(100% + 8px);
      left: 0;
      width: 320px;
      background: #ffffff;
      border: 1px solid var(--color-border);
      border-radius: 12px;
      box-shadow: 0 10px 28px rgba(38, 55, 78, 0.14);
      z-index: 200;
      overflow: hidden;
    }
    .institution-dropdown-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 10px 14px;
      border-bottom: 1px solid var(--color-border);
      background-color: var(--color-bg-secondary);
      gap: 8px;
    }
    .dropdown-title {
      font-family: var(--font-heading);
      font-size: 12px;
      font-weight: 700;
      color: var(--color-text-primary);
    }
    .dropdown-quick-actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .quick-filter-link {
      background: none;
      border: none;
      padding: 0;
      font-family: var(--font-body);
      font-size: 12px;
      font-weight: 600;
      color: var(--color-accent-teal);
      cursor: pointer;
    }
    .quick-filter-link:hover { text-decoration: underline; }
    .quick-filter-link.clear { color: var(--color-error); }
    .institution-checkbox-list {
      max-height: 260px;
      overflow-y: auto;
      padding: 6px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .institution-checkbox-item {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 10px;
      border-radius: 8px;
      cursor: pointer;
      font-family: var(--font-body);
      font-size: 13px;
      color: var(--color-text-primary);
      transition: background-color 0.15s ease;
    }
    .institution-checkbox-item:hover { background-color: var(--color-bg-secondary); }
    .institution-checkbox-item input[type='checkbox'] {
      width: 15px;
      height: 15px;
      accent-color: var(--color-accent-teal);
      cursor: pointer;
      flex-shrink: 0;
    }
    .inst-label-text {
      flex: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .inst-ticket-count {
      font-size: 11px;
      font-weight: 700;
      background-color: #EDF8F6;
      color: #00695C;
      padding: 2px 7px;
      border-radius: 10px;
      flex-shrink: 0;
    }
    .institution-empty {
      padding: 16px;
      text-align: center;
      font-size: 13px;
      color: var(--color-text-muted);
    }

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
      gap: 8px;
      width: 100%;
      max-width: 90%;
      box-sizing: border-box;
    }
    .comment-time-system { font-size: 10px; color: #1565C0; margin-left: auto; flex-shrink: 0; }

    .status-badge.unread-response-badge {
      background-color: rgba(64, 141, 243, 0.15) !important;
      color: var(--bot-blue) !important;
      border: 1.5px solid rgba(64, 141, 243, 0.3) !important;
      justify-content: center;
      padding: 0 !important;
      width: 22px;
      height: 22px;
      border-radius: 50% !important;
      animation: heartbeat 1.5s infinite ease-in-out;
    }
    @keyframes heartbeat {
      0%, 28%, 70% { transform: scale(1); }
      14%, 42% { transform: scale(1.2); }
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
      margin-left: auto;
    }
  `]
})
export class TicketsTabComponent implements OnInit {
  private readonly ticketService = inject(TicketService);
  private readonly authService = inject(AuthService);
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  @ViewChild('commentsList') commentsList?: ElementRef<HTMLDivElement>;
  @Output() ticketSelected = new EventEmitter<Ticket>();

  private readonly initialViewDecided = signal(false);
  showAttachmentsInfo = signal(false);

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
  submitError = signal<string | null>(null);
  isDragOver = signal(false);
  isUploadingFiles = signal(false);
  uploadError = signal<string | null>(null);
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
  showInstitutionDropdown = signal(false);
  selectedInstitutions = signal<string[]>([]);
  userSort = signal<UserSortOption>('recent');
  userStatusFilter = signal<'all' | 'no_response' | 'in_progress' | 'open' | 'resolved'>('all');
  userTagFilter = signal<string>('all');

  // Modals & popups
  showKbPopup = signal(false);
  showEmailModal = signal(false);
  verifiedAccountEmail = computed(() => {
    const user = this.authService.currentUser();
    return user?.emailVerified && user.email ? user.email : '';
  });
  hasVerifiedEmail = computed(() => !!this.verifiedAccountEmail());

  showTransferModal = signal(false);
  ticketToTransfer = signal<Ticket | null>(null);
  isTransferring = signal(false);
  nowTick = signal<number>(Date.now());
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
  isUploadingCommentFiles = signal(false);
  commentAttachments = signal<string[]>([]);
  commentUploadError = signal<string | null>(null);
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

  availableInstitutionsForFilter = computed(() => {
    const counts = new Map<string, { name: string; count: number }>();

    for (const inst of this.institutions()) {
      const key = this.cleanTagName(inst.name);
      if (key && !counts.has(key)) {
        counts.set(key, { name: inst.name, count: 0 });
      }
    }

    for (const t of this.activeTickets()) {
      const key = this.cleanTagName(t.institution);
      if (!key) continue;
      const existing = counts.get(key);
      if (existing) {
        existing.count++;
      } else {
        counts.set(key, { name: t.institution, count: 1 });
      }
    }

    return Array.from(counts.values()).sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.name.localeCompare(b.name, 'es');
    });
  });

  agentBaseTickets = computed(() => {
    const base = this.activeTickets();
    const selected = this.selectedInstitutions();
    if (selected.length === 0) return base;
    const selectedKeys = new Set(selected.map(name => this.cleanTagName(name)));
    return base.filter(t => selectedKeys.has(this.cleanTagName(t.institution)));
  });

  statsTotal = computed(() => this.agentBaseTickets().length);
  statsAbiertos = computed(() => this.agentBaseTickets().filter(t => t.status === 'abierto' && !t.assigned_to).length);
  statsProgreso = computed(() => this.agentBaseTickets().filter(t => t.status === 'en_progreso' && t.assigned_to === this.currentUserId()).length);
  statsReabiertos = computed(() => this.agentBaseTickets().filter(t => t.status === 'reabierto' && t.assigned_to === this.currentUserId()).length);
  statsTransferidos = computed(() => this.agentBaseTickets().filter(t => t.status === 'transferido' && t.assigned_to === this.currentUserId()).length);
  statsResueltos = computed(() => this.agentBaseTickets().filter(t => t.status === 'resuelto' && t.assigned_to === this.currentUserId()).length);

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

    if (isUser) {
      return this.filterAndSortUserTickets(this.activeTickets(), query, true);
    }

    let filtered = this.agentBaseTickets();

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
      this.initInstitutionFilter(currentUser.id);
    });

    effect(() => {
      this.evaluateTicketNotifications();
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

    interval(3000)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.recargarMensajesSilencioso());

    interval(1000)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (this.innerViewMode() === 'detail' && this.selectedTicket()?.close_rejected_at) {
          this.nowTick.set(Date.now());
        }
      });
  }

  // --- Polling & Catalogs ---

  recargarMensajesSilencioso(): void {
    if (!this.authService.isLoggedIn()) return;

    const sel = this.selectedTicket();
    if (sel && this.innerViewMode() === 'detail' && !this.isEditing() && !this.isSendingComment()) {
      this.ticketService
        .getTicketDetails(sel.id)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: updated => {
            const currentCount = sel.messages?.length || 0;
            const nextCount = updated.messages?.length || 0;
            const prevRejectedAt = sel.close_rejected_at ? new Date(sel.close_rejected_at).getTime() : 0;
            const nextRejectedAt = updated.close_rejected_at ? new Date(updated.close_rejected_at).getTime() : 0;
            const prevReopenedAt = sel.reopened_at ? new Date(sel.reopened_at).getTime() : 0;
            const nextReopenedAt = updated.reopened_at ? new Date(updated.reopened_at).getTime() : 0;

            const hasChanges =
              nextCount !== currentCount ||
              updated.status !== sel.status ||
              updated.priority !== sel.priority ||
              updated.assigned_to !== sel.assigned_to ||
              updated.close_requested !== sel.close_requested ||
              prevRejectedAt !== nextRejectedAt ||
              prevReopenedAt !== nextReopenedAt;

            if (hasChanges) {
              this.nowTick.set(Date.now());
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

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (!this.showInstitutionDropdown()) return;
    const target = event.target as HTMLElement | null;
    if (target && !target.closest('.institution-filter-dropdown')) {
      this.showInstitutionDropdown.set(false);
    }
  }

  toggleInstitutionDropdown(): void {
    this.showInstitutionDropdown.update(open => !open);
  }

  isInstitutionSelected(name: string): boolean {
    const key = this.cleanTagName(name);
    return this.selectedInstitutions().some(s => this.cleanTagName(s) === key);
  }

  toggleInstitutionFilter(name: string): void {
    const key = this.cleanTagName(name);
    const current = this.selectedInstitutions();
    const updated = current.some(s => this.cleanTagName(s) === key)
      ? current.filter(s => this.cleanTagName(s) !== key)
      : [...current, name];
    this.saveInstitutionFilter(updated);
  }

  clearInstitutionFilter(): void {
    this.saveInstitutionFilter([]);
  }

  areOnlyCapsSelected(): boolean {
    const capsNames = this.availableInstitutionsForFilter()
      .filter(i => this.isCapsInstitution(i.name))
      .map(i => this.cleanTagName(i.name));
    if (capsNames.length === 0) return false;
    const selectedKeys = this.selectedInstitutions().map(s => this.cleanTagName(s));
    return selectedKeys.length === capsNames.length && capsNames.every(k => selectedKeys.includes(k));
  }

  toggleOnlyCaps(): void {
    if (this.areOnlyCapsSelected()) {
      this.saveInstitutionFilter([]);
      return;
    }
    const capsNames = this.availableInstitutionsForFilter()
      .filter(i => this.isCapsInstitution(i.name))
      .map(i => i.name);
    this.saveInstitutionFilter(capsNames);
  }

  setViewMode(mode: ViewMode): void {
    this.showInstitutionDropdown.set(false);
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

  // --- Create Form & Attachments ---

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
    const input = event.target as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      this.processFiles(input.files);
      input.value = '';
    }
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
    if (files && files.length > 0) {
      this.processFiles(files);
    }
  }

  removeAttachment(url: string): void {
    this.attachments.update(curr => curr.filter(a => a !== url));
  }

  onCommentFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;

    this.commentUploadError.set(null);
    const validFiles: File[] = [];

    for (const file of Array.from(input.files)) {
      const err = this.validateFile(file);
      if (err) {
        this.commentUploadError.set(err);
        continue;
      }
      validFiles.push(file);
    }

    input.value = '';
    if (validFiles.length === 0) return;

    this.isUploadingCommentFiles.set(true);
    let pending = validFiles.length;

    for (const file of validFiles) {
      this.ticketService
        .uploadAttachment(file)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: res => {
            this.commentAttachments.update(curr => [...curr, res.url]);
            if (--pending === 0) this.isUploadingCommentFiles.set(false);
          },
          error: err => {
            this.commentUploadError.set(err.error?.error || `No se pudo subir "${file.name}".`);
            if (--pending === 0) this.isUploadingCommentFiles.set(false);
          }
        });
    }
  }

  removeCommentAttachment(url: string): void {
    this.commentAttachments.update(curr => curr.filter(a => a !== url));
  }

  getAttachmentLabel(raw: string): string {
    return decodeURIComponent(raw.split('/').pop() || raw);
  }

  onCancel(): void {
    this.resetCreateForm();
    this.setViewMode('list');
  }

  onSubmit(event: Event): void {
    event.preventDefault();
    this.ticketForm.markAllAsTouched();

    if (
      this.isUploadingFiles() ||
      this.ticketForm.invalid ||
      this.selectedTags().length < 1 ||
      this.selectedTags().length > 5
    ) {
      return;
    }

    this.isSubmitting.set(true);
    this.submitError.set(null);
    const { institution, title, description } = this.ticketForm.value;

    this.ticketService
      .createTicket(
        this.verifiedAccountEmail(),
        institution,
        this.selectedPriority(),
        title,
        description,
        this.selectedTags(),
        this.attachments()
      )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.isSubmitting.set(false);
          this.resetCreateForm();
          this.setViewMode('list');
          this.showCreateSuccess.set(true);
        },
        error: err => {
          this.isSubmitting.set(false);
          this.submitError.set(
            err?.error?.error || 'No se pudo crear el ticket. Revisá los datos e intentá nuevamente.'
          );
        }
      });
  }

  // --- Ticket Detail, Edit & Comments ---

  onSelectTicket(ticket: Ticket): void {
    this.showAttachmentsInfo.set(false);
    this.commentAttachments.set([]);
    this.commentUploadError.set(null);

    if (!this.isUserRole()) {
      this.markTicketAsRead(ticket.id);
    }

    this.ticketService
      .getTicketDetails(ticket.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: fullTicket => {
          this.nowTick.set(Date.now());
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
    if (!ticket?.close_rejected_at) return 0;
    const rejectedAtMs = new Date(ticket.close_rejected_at).getTime();

    if (ticket.messages?.some(m => m.role === 'user' && new Date(m.created_at).getTime() > rejectedAtMs)) {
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
    if (this.isSendingComment() || this.isUploadingCommentFiles()) return;

    const ticket = this.selectedTicket();
    const txt = this.newCommentText.trim();
    const files = this.commentAttachments();
    if (!ticket || (!txt && files.length === 0)) return;

    this.isSendingComment.set(true);
    this.ticketService
      .addComment(ticket.id, txt, files)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.newCommentText = '';
          this.commentAttachments.set([]);
          this.commentUploadError.set(null);
          this.ticketService
            .getTicketDetails(ticket.id)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
              next: updated => {
                this.nowTick.set(Date.now());
                this.selectedTicket.set(updated);
                this.isSendingComment.set(false);
              },
              error: () => this.isSendingComment.set(false)
            });
        },
        error: err => {
          console.error('Error adding comment:', err);
          this.commentUploadError.set(err.error?.error || 'No se pudo enviar el comentario.');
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
    if (ticket.status === 'resuelto') return;
    this.ticketToTransfer.set(ticket);
    this.showTransferModal.set(true);
  }

  closeTransferModal(): void {
    this.showTransferModal.set(false);
    this.ticketToTransfer.set(null);
  }

  onCancelTransferModal(): void {
    const ticket = this.ticketToTransfer();
    if (ticket && !this.isTransferring()) {
      this.ticketService
        .recordTransferAttempt(ticket.id, 'cancelled')
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({ error: () => {} });
    }
    this.closeTransferModal();
  }

  onConfirmTransfer(payload: { agentId: string; reason: string }): void {
    if (this.isTransferring()) return;

    const ticket = this.ticketToTransfer();
    if (!ticket || ticket.status === 'resuelto' || payload.agentId === this.currentUserId()) return;

    this.isTransferring.set(true);
    this.ticketService
      .assignTicket(ticket.id, payload.agentId, payload.reason)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: updated => {
          this.isTransferring.set(false);
          this.selectedTicket.set(updated);
          this.closeTransferModal();
          this.showTransferSuccess.set(true);
        },
        error: err => {
          this.ticketService
            .recordTransferAttempt(ticket.id, 'failed', payload.reason, payload.agentId)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({ error: () => {} });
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

  closeResolveConfirmation(): void {
    this.showResolveConfirmModal.set(false);
    this.ticketToResolveId.set('');
  }

  confirmResolve(): void {
    const id = this.ticketToResolveId();
    this.closeResolveConfirmation();
    if (!id) return;

    this.ticketService
      .updateTicketStatus(id, 'resuelto')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: updated => {
          this.nowTick.set(Date.now());
          this.selectedTicket.set(updated);
        },
        error: err => {
          console.error('Error changing ticket status:', err);
          alert(err.error?.error || 'No se pudo actualizar el estado del ticket');
        }
      });
  }

  onConfirmClose(ticketId: string): void {
    this.ticketService
      .confirmClose(ticketId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: updated => this.selectedTicket.set(updated),
        error: err => console.error('Error confirming ticket resolution:', err)
      });
  }

  onRejectClose(ticketId: string): void {
    this.ticketService
      .rejectClose(ticketId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: updated => {
          this.nowTick.set(Date.now());
          this.selectedTicket.set(updated);
        },
        error: err => console.error('Error rejecting ticket resolution:', err)
      });
  }

  onAgentChangePriority(ticketId: string, event: Event): void {
    const selectEl = event.target as HTMLSelectElement;
    if (!selectEl) return;
    const newPriority = selectEl.value;
    const currentTicket = this.selectedTicket();
    const oldPriority = currentTicket?.priority || 'Media';

    if (currentTicket?.status === 'resuelto') {
      selectEl.value = oldPriority;
      return;
    }

    if (newPriority === oldPriority) return;

    this.pendingPriorityChange.set({ ticketId, newPriority, selectEl });
    this.showPriorityConfirmModal.set(true);
  }

  closePriorityConfirmModal(): void {
    const pending = this.pendingPriorityChange();
    if (pending?.selectEl) {
      pending.selectEl.value = this.selectedTicket()?.priority || 'Media';
    }
    this.showPriorityConfirmModal.set(false);
    this.pendingPriorityChange.set(null);
  }

  confirmPriorityChange(): void {
    const pending = this.pendingPriorityChange();
    if (!pending) return;

    if (this.selectedTicket()?.status === 'resuelto') {
      this.closePriorityConfirmModal();
      return;
    }

    this.showPriorityConfirmModal.set(false);
    this.ticketService
      .changePriority(pending.ticketId, pending.newPriority)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: updated => {
          this.selectedTicket.set(updated);
          this.pendingPriorityChange.set(null);
        },
        error: err => {
          console.error('Error changing ticket priority:', err);
          if (pending.selectEl) {
            pending.selectEl.value = this.selectedTicket()?.priority || 'Media';
          }
          this.pendingPriorityChange.set(null);
          alert('No se pudo cambiar la prioridad del ticket: ' + (err.error?.error || err.message));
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

  getPriorityEmoji(name: string): string {
    const n = (name || '').toLowerCase();
    if (n.includes('crit') || n.includes('crít')) return '🔴';
    if (n.includes('alta')) return '🟠';
    if (n.includes('media')) return '🟡';
    return '🟢';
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

  private initInstitutionFilter(userId: string): void {
    const stored = this.safeGetStorage<string[]>(`agent_inst_filter_${userId}`);
    this.selectedInstitutions.set(Array.isArray(stored) ? stored : []);
  }

  private saveInstitutionFilter(institutions: string[]): void {
    this.selectedInstitutions.set(institutions);
    const userId = this.currentUserId();
    if (!userId) return;
    this.safeSetStorage(`agent_inst_filter_${userId}`, institutions);
  }

  private isCapsInstitution(name: string): boolean {
    const clean = this.cleanTagName(name);
    return /\bcaps\b|c\.a\.p\.s|centro.*primari/.test(clean);
  }

  private initForm(): void {
    this.ticketForm = this.fb.group({
      title: ['', [Validators.required, Validators.maxLength(100)]],
      institution: ['', Validators.required],
      description: ['', Validators.required]
    });
  }

  private resetCreateForm(): void {
    this.ticketForm.reset();
    this.institutionQuery.set('');
    this.selectedTags.set([]);
    this.attachments.set([]);
    this.uploadError.set(null);
    this.submitError.set(null);
    this.selectedPriority.set('Media');
  }

  private validateFile(file: File): string | null {
    if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
      return `"${file.name}" supera el límite permitido de 25 MB.`;
    }
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!ALLOWED_UPLOAD_EXTS.has(ext)) {
      return `Formato no permitido para "${file.name}". Usá imágenes, videos (MP4/WEBM/MOV), audio (MP3), PDF, Word, Excel o TXT.`;
    }
    return null;
  }

  private processFiles(files: FileList): void {
    this.uploadError.set(null);
    const validFiles: File[] = [];

    for (const file of Array.from(files)) {
      const err = this.validateFile(file);
      if (err) {
        this.uploadError.set(err);
        continue;
      }
      validFiles.push(file);
    }

    if (validFiles.length === 0) return;

    this.isUploadingFiles.set(true);
    let pending = validFiles.length;

    for (const file of validFiles) {
      this.ticketService
        .uploadAttachment(file)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: res => {
            this.attachments.update(prev => [...prev, res.url]);
            if (--pending === 0) this.isUploadingFiles.set(false);
          },
          error: err => {
            this.uploadError.set(err.error?.error || `No se pudo subir "${file.name}".`);
            if (--pending === 0) this.isUploadingFiles.set(false);
          }
        });
    }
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

  private initReadTickets(userId: string): void {
    const stored = this.safeGetStorage<string[]>(`read_ticket_ids_${userId}`);
    if (stored) {
      this.readTicketIds.set(stored);
      return;
    }
    this.readTicketIds.set(this.safeGetStorage<string[]>('read_ticket_ids') || []);
  }

  private initLastSeenTimes(userId: string): void {
    this.lastSeenMessageTimes.set(
      this.safeGetStorage<Record<string, string>>(`last_seen_message_times_${userId}`) || {}
    );
  }

  private initArchivedTickets(userId: string, username: string): void {
    const usernameKey = `hsi_archived_tickets_${username}`;
    const byUsername = this.safeGetStorage<string[]>(usernameKey);
    if (byUsername) {
      this.archivedTicketIds.set(byUsername);
      return;
    }
    const migrated =
      this.safeGetStorage<string[]>(`hsi_archived_tickets_${userId}`) ||
      this.safeGetStorage<string[]>('hsi_archived_tickets');
    if (migrated) {
      this.archivedTicketIds.set(migrated);
      this.safeSetStorage(usernameKey, migrated);
    } else {
      this.archivedTicketIds.set([]);
    }
  }

  private markTicketAsRead(ticketId: string): void {
    const userId = this.currentUserId();
    if (!userId || this.readTicketIds().includes(ticketId)) return;

    const updated = [...this.readTicketIds(), ticketId];
    this.readTicketIds.set(updated);
    this.safeSetStorage(`read_ticket_ids_${userId}`, updated);
  }

  private markTicketMessagesAsSeen(ticketId: string, lastMsgTime: Date): void {
    const user = this.authService.currentUser();
    if (!user) return;

    const ticket = this.ticketService.tickets().find(t => t.id === ticketId);
    if (ticket && !this.isUserRole() && ticket.assigned_to !== user.id) {
      return;
    }

    const times = { ...this.lastSeenMessageTimes(), [ticketId]: lastMsgTime.toISOString() };
    this.lastSeenMessageTimes.set(times);
    this.safeSetStorage(`last_seen_message_times_${user.id}`, times);

    if (this.toastTicketId() === ticketId) {
      this.toastMessage.set(null);
      this.toastTicketId.set(null);
    }
  }

  private evaluateTicketNotifications(): void {
    const tickets = this.ticketService.tickets();
    const user = this.authService.currentUser();
    if (!user) {
      this.previousTicketsMap.clear();
      this.isFirstLoad = true;
      this.lastUserId = null;
      return;
    }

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

        if (changed && t.messages) {
          t.messages.forEach(m => this.notifiedMessageIds.add(m.id));
        }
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

    if (hasNewNotification) {
      const titles = {
        mensaje: 'Nueva respuesta',
        prioridad: 'Cambio de prioridad',
        agente: 'Cambio de agente',
        estado: 'Cambio de estado'
      };
      this.toastTitle.set(titles[toastType]);
      this.toastMessage.set(toastMsg);
      this.toastTicketId.set(toastId);

      setTimeout(() => {
        if (this.toastTicketId() === toastId) {
          this.toastMessage.set(null);
          this.toastTicketId.set(null);
        }
      }, 15000);
    }
  }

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

  private safeSetStorage(key: string, value: unknown): void {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      console.error(`Error saving ${key}:`, e);
    }
  }
}