import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '../../../../core/services/auth.service';
import {
  CreateOwnerUserPayload,
  OwnerService,
  OwnerUserDTO,
  UpdateOwnerUserPayload
} from '../../../../core/services/owner.service';
import { getRoleLabel } from '../../owner-format.utils';

@Component({
  selector: 'app-owner-users',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="page-container">
      <div class="page-header">
        <div>
          <h1>Gestión de Usuarios del Sistema</h1>
          <p class="subtitle">Alta, edición, asignación de roles y baja lógica preservando el historial de tickets</p>
        </div>

        <button type="button" class="btn-create" (click)="openCreateModal()">
          <span class="material-icons">person_add</span>
          <span>Nuevo usuario</span>
        </button>
      </div>

      <div class="filters-bar">
        <div class="search-field">
          <span class="material-icons">search</span>
          <input
            type="text"
            [(ngModel)]="search"
            (keyup.enter)="applyFilters()"
            placeholder="Buscar por nombre, apellido, usuario o DNI..."
          />
        </div>

        <select [(ngModel)]="roleFilter" (change)="applyFilters()">
          <option value="">Todos los roles</option>
          <option value="owner">Propietario (OWNER)</option>
          <option value="agent">Agente (AGENT)</option>
          <option value="user">Usuario (user)</option>
        </select>

        <button type="button" class="btn-primary" (click)="applyFilters()">Buscar</button>
      </div>

      @if (feedbackMessage()) {
        <div class="feedback-banner" [class.error]="feedbackError()">
          <span>{{ feedbackMessage() }}</span>
          <button type="button" (click)="feedbackMessage.set(null)">×</button>
        </div>
      }

      <div class="table-card">
        @if (loading()) {
          <div class="state-box">
            <span class="material-icons spin">sync</span>
            <p>Cargando cuentas...</p>
          </div>
        } @else if (users().length === 0) {
          <div class="state-box">
            <span class="material-icons">group_off</span>
            <p>No se encontraron cuentas con los filtros aplicados.</p>
          </div>
        } @else {
          <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Usuario</th>
                  <th>Rol</th>
                  <th>DNI</th>
                  <th>Especialización</th>
                  <th>Estado</th>
                  <th>Creación</th>
                  <th class="right">Acciones</th>
                </tr>
              </thead>
              <tbody>
                @for (u of users(); track u.id) {
                  <tr>
                    <td>
                      <div class="user-cell">
                        <strong>{{ u.full_name }}</strong>
                        <span>{{ u.username }}</span>
                      </div>
                    </td>
                    <td>
                      <span class="role-badge" [ngClass]="u.role.toLowerCase()">
                        {{ getRoleLabel(u.role) }}
                      </span>
                    </td>
                    <td>{{ u.dni || '—' }}</td>
                    <td>{{ u.specialization || '—' }}</td>
                    <td>
                      <span class="state-pill" [class.inactive]="!u.is_active">
                        {{ u.is_active ? 'Activa' : 'Deshabilitada' }}
                      </span>
                    </td>
                    <td class="nowrap">{{ u.created_at | date:'dd/MM/yyyy HH:mm' }}</td>
                    <td class="right nowrap">
                      <button type="button" class="action-btn" (click)="openEditModal(u)" title="Editar cuenta">
                        <span class="material-icons">edit</span>
                      </button>
                      <button
                        type="button"
                        class="action-btn danger"
                        [disabled]="u.id === currentUserId()"
                        [title]="u.id === currentUserId() ? 'No podés eliminar tu propia cuenta' : 'Eliminar cuenta'"
                        (click)="promptDelete(u)"
                      >
                        <span class="material-icons">delete</span>
                      </button>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>

          <div class="pagination-bar">
            <span>Página {{ page() }} de {{ totalPages() }} ({{ total() }} cuentas)</span>
            <div class="pagination-btns">
              <button type="button" [disabled]="page() <= 1" (click)="goToPage(page() - 1)">Anterior</button>
              <button type="button" [disabled]="page() >= totalPages()" (click)="goToPage(page() + 1)">Siguiente</button>
            </div>
          </div>
        }
      </div>
    </div>

    <!-- Modal Crear / Editar -->
    @if (showFormModal()) {
      <div class="modal-overlay" (click)="closeFormModal()">
        <div class="modal-card" (click)="$event.stopPropagation()">
          <div class="modal-header">
            <h3>{{ editingUser() ? 'Editar cuenta' : 'Crear nueva cuenta' }}</h3>
            <button type="button" class="close-btn" (click)="closeFormModal()">
              <span class="material-icons">close</span>
            </button>
          </div>

          <form class="form-body" (submit)="submitForm($event)" autocomplete="off">
            <div class="form-grid">
              <div class="field">
                <label>Nombre {{ editingUser() ? '' : '*' }}</label>
                <input type="text" [(ngModel)]="form.first_name" name="first_name" [required]="!editingUser()" />
              </div>
              <div class="field">
                <label>Apellido {{ editingUser() ? '' : '*' }}</label>
                <input type="text" [(ngModel)]="form.last_name" name="last_name" [required]="!editingUser()" />
              </div>
              <div class="field full">
                <label>Usuario / Email *</label>
                <input type="text" [(ngModel)]="form.username" name="username" autocomplete="off" required />
              </div>
              <div class="field">
                <label>Rol *</label>
                <select [(ngModel)]="form.role" name="role" required>
                  <option value="user">Usuario (user)</option>
                  <option value="AGENT">Agente de soporte (AGENT)</option>
                  <option value="OWNER">Propietario (OWNER)</option>
                </select>
              </div>
              <div class="field">
                <label>DNI</label>
                <input type="text" [(ngModel)]="form.dni" name="dni" placeholder="Opcional para agentes" />
              </div>
              <div class="field">
                <label>{{ editingUser() ? 'Nueva contraseña (opcional)' : 'Contraseña' }}</label>
                <div class="password-input-wrap">
                  <input
                    [type]="showPassword() ? 'text' : 'password'"
                    [(ngModel)]="form.password"
                    name="new_account_password"
                    autocomplete="new-password"
                    [placeholder]="form.role === 'user' ? 'Opcional para usuarios HSI' : 'Mínimo 6 caracteres'"
                  />
                  <button
                    type="button"
                    class="toggle-pwd-btn"
                    (click)="showPassword.set(!showPassword())"
                    [title]="showPassword() ? 'Ocultar contraseña' : 'Ver contraseña'"
                  >
                    <span class="material-icons">{{ showPassword() ? 'visibility_off' : 'visibility' }}</span>
                  </button>
                </div>
                @if (editingUser(); as eu) {
                  @if (eu.has_password !== undefined) {
                    <span class="pwd-hint" [class.configured]="eu.has_password">
                      {{ eu.has_password ? 'Contraseña configurada (ingresá una nueva para cambiarla)' : 'Sin contraseña configurada' }}
                    </span>
                  }
                }
              </div>
              <div class="field">
                <label>Especialización (solo agentes)</label>
                <input type="text" [(ngModel)]="form.specialization" name="specialization" placeholder="Ej: Historia clínica" />
              </div>
            </div>

            <label class="checkbox-row">
              <input type="checkbox" [(ngModel)]="form.is_active" name="is_active" />
              <span>Cuenta habilitada para iniciar sesión</span>
            </label>

            @if (formError()) {
              <div class="form-error">{{ formError() }}</div>
            }

            <div class="modal-actions">
              <button type="button" class="btn-secondary" (click)="closeFormModal()">Cancelar</button>
              <button type="submit" class="btn-primary" [disabled]="saving()">
                {{ saving() ? 'Guardando...' : (editingUser() ? 'Guardar cambios' : 'Crear usuario') }}
              </button>
            </div>
          </form>
        </div>
      </div>
    }

    <!-- Modal Confirmar Eliminación -->
    @if (userToDelete(); as target) {
      <div class="modal-overlay" (click)="userToDelete.set(null)">
        <div class="modal-card confirm-card" (click)="$event.stopPropagation()">
          <span class="material-icons warn-icon">warning</span>
          <h3>¿Eliminar cuenta de {{ target.full_name }}?</h3>
          <p>
            La cuenta <strong>{{ target.username }}</strong> quedará dada de baja y no podrá volver a iniciar sesión.
            Los tickets y conversaciones históricos asociados se conservarán íntegros para auditoría.
          </p>
          <div class="modal-actions">
            <button type="button" class="btn-secondary" (click)="userToDelete.set(null)">Cancelar</button>
            <button type="button" class="btn-danger" [disabled]="deleting()" (click)="confirmDelete()">
              {{ deleting() ? 'Eliminando...' : 'Confirmar eliminación' }}
            </button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    .page-container { display: flex; flex-direction: column; gap: 18px; }
    .page-header { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; }
    h1 { margin: 0; font-family: var(--font-heading, sans-serif); font-size: 24px; color: #1e293b; }
    .subtitle { margin: 4px 0 0; font-size: 13.5px; color: #64748b; }

    .btn-create { display: inline-flex; align-items: center; gap: 8px; height: 40px; padding: 0 18px; border: none; border-radius: 10px; background: #0f766e; color: #fff; font-weight: 600; font-size: 13.5px; cursor: pointer; }
    .btn-create:hover { background: #115e59; }

    .filters-bar { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 14px; display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    .search-field { flex: 1; min-width: 240px; display: flex; align-items: center; gap: 8px; border: 1px solid #cbd5e1; border-radius: 9px; padding: 0 10px; height: 38px; background: #f8fafc; }
    .search-field input { border: none; background: transparent; outline: none; width: 100%; font-size: 13px; }
    .filters-bar select { height: 38px; border: 1px solid #cbd5e1; border-radius: 9px; padding: 0 10px; font-size: 13px; background: #fff; }

    .feedback-banner { display: flex; justify-content: space-between; align-items: center; padding: 11px 16px; border-radius: 10px; font-size: 13.5px; background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; }
    .feedback-banner.error { background: #fef2f2; border-color: #fecaca; color: #b91c1c; }
    .feedback-banner button { border: none; background: transparent; font-size: 18px; cursor: pointer; color: inherit; }

    .table-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; overflow: hidden; }
    .table-scroll { overflow-x: auto; }
    .data-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .data-table th { text-align: left; padding: 12px 14px; background: #f8fafc; color: #475569; font-size: 11.5px; text-transform: uppercase; border-bottom: 1px solid #e2e8f0; white-space: nowrap; }
    .data-table td { padding: 12px 14px; border-bottom: 1px solid #f1f5f9; vertical-align: middle; }
    .right { text-align: right; }
    .nowrap { white-space: nowrap; }

    .user-cell { display: flex; flex-direction: column; gap: 2px; }
    .user-cell span { font-size: 11.5px; color: #64748b; }

    .role-badge { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 700; }
    .role-badge.owner { background: #fef3c7; color: #92400e; }
    .role-badge.agent, .role-badge.admin { background: #dbeafe; color: #1e40af; }
    .role-badge.user { background: #f1f5f9; color: #475569; }

    .state-pill { display: inline-block; padding: 3px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 600; background: #dcfce7; color: #166534; }
    .state-pill.inactive { background: #fee2e2; color: #991b1b; }

    .action-btn { border: 1px solid #e2e8f0; background: #fff; color: #334155; border-radius: 8px; padding: 5px 7px; margin-left: 6px; cursor: pointer; display: inline-flex; align-items: center; }
    .action-btn .material-icons { font-size: 18px; }
    .action-btn:hover:not(:disabled) { border-color: #0f766e; color: #0f766e; }
    .action-btn.danger:hover:not(:disabled) { border-color: #dc2626; color: #dc2626; background: #fef2f2; }
    .action-btn:disabled { opacity: 0.35; cursor: not-allowed; }

    .pagination-bar { display: flex; justify-content: space-between; align-items: center; padding: 12px 16px; font-size: 13px; color: #475569; }
    .pagination-btns { display: flex; gap: 8px; }
    .pagination-btns button { border: 1px solid #cbd5e1; background: #fff; padding: 6px 12px; border-radius: 8px; cursor: pointer; font-weight: 600; }
    .pagination-btns button:disabled { opacity: 0.45; cursor: not-allowed; }

    .state-box { padding: 48px; display: flex; flex-direction: column; align-items: center; gap: 10px; color: #64748b; }
    .spin { animation: spin 1s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }

    .modal-overlay { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.55); backdrop-filter: blur(3px); z-index: 1500; display: flex; align-items: center; justify-content: center; padding: 16px; }
    .modal-card { background: #fff; border-radius: 16px; width: 560px; max-width: 100%; overflow: hidden; box-shadow: 0 24px 48px rgba(15, 23, 42, 0.24); }
    .modal-header { display: flex; justify-content: space-between; align-items: center; padding: 16px 20px; border-bottom: 1px solid #e2e8f0; }
    .modal-header h3 { margin: 0; font-size: 18px; color: #0f172a; }
    .close-btn { border: none; background: transparent; cursor: pointer; color: #64748b; }

    .form-body { padding: 20px; display: flex; flex-direction: column; gap: 14px; }
    .form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .field { display: flex; flex-direction: column; gap: 5px; }
    .field.full { grid-column: span 2; }
    .field label { font-size: 12px; font-weight: 600; color: #334155; }
    .field input, .field select { height: 38px; border: 1px solid #cbd5e1; border-radius: 8px; padding: 0 10px; font-size: 13px; }
    .password-input-wrap { position: relative; display: flex; align-items: center; }
    .password-input-wrap input { width: 100%; padding-right: 36px; }
    .toggle-pwd-btn { position: absolute; right: 6px; border: none; background: transparent; color: #64748b; cursor: pointer; display: inline-flex; align-items: center; padding: 4px; }
    .toggle-pwd-btn:hover { color: #0f172a; }
    .toggle-pwd-btn .material-icons { font-size: 18px; }
    .pwd-hint { font-size: 11px; color: #b45309; }
    .pwd-hint.configured { color: #15803d; }
    .checkbox-row { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: #334155; cursor: pointer; }
    .form-error { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; padding: 10px 12px; border-radius: 8px; font-size: 12.5px; }

    .confirm-card { width: 420px; padding: 26px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 12px; }
    .warn-icon { font-size: 44px; color: #dc2626; background: #fee2e2; padding: 10px; border-radius: 50%; }
    .confirm-card h3 { margin: 0; font-size: 18px; }
    .confirm-card p { margin: 0; font-size: 13.5px; color: #475569; line-height: 1.5; }

    .modal-actions { display: flex; justify-content: flex-end; gap: 10px; width: 100%; margin-top: 6px; }
    .btn-primary { height: 38px; padding: 0 16px; border: none; border-radius: 9px; background: #0f766e; color: #fff; font-weight: 600; font-size: 13px; cursor: pointer; }
    .btn-secondary { height: 38px; padding: 0 16px; border: 1px solid #cbd5e1; border-radius: 9px; background: #fff; color: #334155; font-weight: 600; font-size: 13px; cursor: pointer; }
    .btn-danger { height: 38px; padding: 0 16px; border: none; border-radius: 9px; background: #dc2626; color: #fff; font-weight: 600; font-size: 13px; cursor: pointer; }
    .btn-primary:disabled, .btn-danger:disabled { opacity: 0.55; cursor: not-allowed; }
  `]
})
export class OwnerUsersComponent implements OnInit {
  private readonly ownerService = inject(OwnerService);
  private readonly authService = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);

  readonly getRoleLabel = getRoleLabel;
  currentUserId = signal(this.authService.currentUser()?.id || '');

  users = signal<OwnerUserDTO[]>([]);
  total = signal(0);
  page = signal(1);
  totalPages = signal(1);
  loading = signal(false);

  search = '';
  roleFilter = '';

  feedbackMessage = signal<string | null>(null);
  feedbackError = signal(false);

  showFormModal = signal(false);
  editingUser = signal<OwnerUserDTO | null>(null);
  showPassword = signal(false);
  saving = signal(false);
  formError = signal<string | null>(null);

  form = {
    first_name: '',
    last_name: '',
    username: '',
    role: 'AGENT',
    dni: '',
    password: '',
    specialization: '',
    is_active: true
  };

  userToDelete = signal<OwnerUserDTO | null>(null);
  deleting = signal(false);

  ngOnInit(): void {
    this.loadUsers();
  }

  applyFilters(): void {
    this.page.set(1);
    this.loadUsers();
  }

  goToPage(p: number): void {
    this.page.set(p);
    this.loadUsers();
  }

  loadUsers(): void {
    this.loading.set(true);
    this.ownerService
      .listUsers({
        page: this.page(),
        limit: 20,
        role: this.roleFilter || undefined,
        search: this.search.trim() || undefined
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          this.users.set(res.items || []);
          this.total.set(res.total || 0);
          this.totalPages.set(res.total_pages || 1);
          this.loading.set(false);
        },
        error: err => {
          this.loading.set(false);
          this.showFeedback(err.error?.error || 'Error obteniendo listado de usuarios.', true);
        }
      });
  }

  openCreateModal(): void {
    this.editingUser.set(null);
    this.showPassword.set(false);
    this.formError.set(null);
    this.form = {
      first_name: '',
      last_name: '',
      username: '',
      role: 'AGENT',
      dni: '',
      password: '',
      specialization: '',
      is_active: true
    };
    this.showFormModal.set(true);
  }

  openEditModal(user: OwnerUserDTO): void {
    this.editingUser.set(user);
    this.showPassword.set(false);
    this.formError.set(null);
    const normalizedRole =
      user.role.toLowerCase() === 'owner'
        ? 'OWNER'
        : user.role.toLowerCase() === 'user'
          ? 'user'
          : 'AGENT';

    this.form = {
      first_name: user.first_name || '',
      last_name: user.last_name || '',
      username: user.username || '',
      role: normalizedRole,
      dni: user.dni || '',
      password: '',
      specialization: user.specialization || '',
      is_active: user.is_active
    };
    this.showFormModal.set(true);
  }

  closeFormModal(): void {
    this.showFormModal.set(false);
    this.editingUser.set(null);
    this.showPassword.set(false);
    this.formError.set(null);
  }

  submitForm(event: Event): void {
    event.preventDefault();
    this.formError.set(null);

    const editing = this.editingUser();
    const rawPassword = (this.form.password || '').trim();

    if (!editing && (this.form.role === 'AGENT' || this.form.role === 'OWNER') && rawPassword.length < 6) {
      this.formError.set('La contraseña debe tener al menos 6 caracteres para agentes y propietarios.');
      return;
    }
    if (rawPassword && rawPassword.length < 6) {
      this.formError.set('La contraseña debe tener al menos 6 caracteres.');
      return;
    }

    this.saving.set(true);

    if (!editing) {
      const payload: CreateOwnerUserPayload = {
        username: this.form.username.trim(),
        first_name: this.form.first_name.trim(),
        last_name: this.form.last_name.trim(),
        role: this.form.role,
        dni: this.form.dni.trim() || undefined,
        password: rawPassword || undefined,
        specialization: this.form.specialization.trim() || undefined,
        is_active: this.form.is_active
      };

      this.ownerService
        .createUser(payload)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: () => {
            this.saving.set(false);
            this.closeFormModal();
            this.showFeedback('Usuario creado correctamente.', false);
            this.loadUsers();
          },
          error: err => {
            this.saving.set(false);
            this.formError.set(err.error?.error || 'No se pudo crear el usuario.');
          }
        });
      return;
    }

    const payload: UpdateOwnerUserPayload = {
      username: this.form.username.trim(),
      first_name: this.form.first_name.trim(),
      last_name: this.form.last_name.trim(),
      role: this.form.role,
      dni: this.form.dni.trim(),
      specialization: this.form.specialization.trim(),
      is_active: this.form.is_active
    };
    if (rawPassword) {
      payload.password = rawPassword;
    }

    this.ownerService
      .updateUser(editing.id, payload)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.closeFormModal();
          this.showFeedback(
            rawPassword
              ? 'Usuario y contraseña actualizados correctamente.'
              : 'Usuario actualizado correctamente.',
            false
          );
          this.loadUsers();
        },
        error: err => {
          this.saving.set(false);
          this.formError.set(err.error?.error || 'No se pudo actualizar el usuario.');
        }
      });
  }

  promptDelete(user: OwnerUserDTO): void {
    this.userToDelete.set(user);
  }

  confirmDelete(): void {
    const target = this.userToDelete();
    if (!target) return;

    this.deleting.set(true);
    this.ownerService
      .deleteUser(target.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.deleting.set(false);
          this.userToDelete.set(null);
          this.showFeedback(`Cuenta "${target.username}" eliminada correctamente.`, false);
          this.loadUsers();
        },
        error: err => {
          this.deleting.set(false);
          this.userToDelete.set(null);
          this.showFeedback(err.error?.error || 'No se pudo eliminar la cuenta.', true);
        }
      });
  }

  private showFeedback(msg: string, isError: boolean): void {
    this.feedbackError.set(isError);
    this.feedbackMessage.set(msg);
  }
}