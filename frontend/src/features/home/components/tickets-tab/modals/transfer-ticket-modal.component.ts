import { Component, computed, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AgentSummary, TagOption } from '../../../../../core/services/ticket.service';

@Component({
  selector: 'app-transfer-ticket-modal',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="transfer-modal-overlay" (click)="close.emit()">
      <div class="transfer-modal-container" (click)="$event.stopPropagation()">
        <div class="transfer-modal-header">
          <h3>Transferir ticket</h3>
          <button type="button" class="close-modal-btn" (click)="close.emit()">
            <span class="material-icons">close</span>
          </button>
        </div>

        <p class="transfer-modal-subtitle">Seleccioná el agente destino y el motivo</p>

        <div class="transfer-search-container">
          <span class="material-icons search-icon">search</span>
          <input
            type="text"
            placeholder="Buscar agente o especialización..."
            [ngModel]="searchQuery()"
            (ngModelChange)="searchQuery.set($event)"
          />
        </div>

        <div class="transfer-tags-container">
          <button
            type="button"
            class="tag-chip-btn"
            [class.active]="selectedSpecialization() === 'Todos'"
            (click)="selectedSpecialization.set('Todos')"
          >
            Todos
          </button>
          @for (spec of availableSpecializations(); track spec) {
            <button
              type="button"
              class="tag-chip-btn"
              [class.active]="selectedSpecialization() === spec"
              (click)="selectedSpecialization.set(spec)"
            >
              {{ spec }}
            </button>
          }
        </div>

        <div class="status-filters-container">
          <button
            type="button"
            class="status-filter-btn"
            [class.active]="onlineStatusFilter() === 'online'"
            (click)="toggleOnlineFilter('online')"
          >
            <span class="status-dot green"></span>
            En línea
          </button>
          <button
            type="button"
            class="status-filter-btn"
            [class.active]="onlineStatusFilter() === 'offline'"
            (click)="toggleOnlineFilter('offline')"
          >
            <span class="status-dot gray"></span>
            Fuera de línea
          </button>
        </div>

        <div class="transfer-agents-list">
          @for (agent of filteredAgents(); track agent.id) {
            <div
              class="agent-transfer-row"
              [class.selected]="selectedAgentId() === agent.id"
              [class.disabled]="!agent.is_active"
              (click)="selectAgent(agent)"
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

        <div class="transfer-reason-container">
          <label class="reason-label">Motivo de la transferencia (Obligatorio)</label>
          <textarea
            placeholder="Escribe el motivo detallado de la transferencia aquí..."
            [ngModel]="reason()"
            (ngModelChange)="reason.set($event)"
            rows="3"
            required
          ></textarea>
        </div>

        <div class="transfer-modal-actions">
          <span class="selected-agent-indicator">
            @if (selectedAgentName()) {
              Transferir a: <strong>{{ selectedAgentName() }}</strong>
            } @else {
              Selecciona un agente disponible
            }
          </span>

          <div class="modal-buttons-group">
            <button type="button" class="cancel-modal-btn" (click)="close.emit()">
              Cancelar
            </button>
            <button
              type="button"
              class="confirm-transfer-btn"
              [disabled]="isTransferDisabled()"
              (click)="onConfirm()"
            >
              <span class="material-icons">trending_flat</span>
              {{ isTransferring() ? 'Transfiriendo...' : 'Transferir' }}
            </button>
          </div>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .transfer-modal-overlay {
      position: fixed;
      top: 0;
      left: 0;
      width: 100vw;
      height: 100vh;
      background-color: rgba(0, 0, 0, 0.4);
      display: flex;
      justify-content: center;
      align-items: center;
      z-index: 1000;
      backdrop-filter: blur(4px);
    }

    .transfer-modal-container {
      background-color: #ffffff;
      width: 600px;
      max-width: 95%;
      max-height: 95vh;
      border-radius: 16px;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.15);
      padding: 20px;
      display: flex;
      flex-direction: column;
      font-family: 'DM Sans', sans-serif;
      box-sizing: border-box;
    }

    .transfer-modal-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 8px;
    }

    .transfer-modal-header h3 {
      font-size: 20px;
      font-weight: 700;
      color: #1a202c;
      margin: 0;
    }

    .close-modal-btn {
      background: none;
      border: none;
      cursor: pointer;
      color: #718096;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 4px;
      border-radius: 50%;
      transition: background-color 0.2s;
    }

    .close-modal-btn:hover {
      background-color: #f7fafc;
      color: #2d3748;
    }

    .transfer-modal-subtitle {
      color: #718096;
      font-size: 14px;
      margin-top: 0;
      margin-bottom: 12px;
      text-align: left;
    }

    .transfer-search-container {
      position: relative;
      margin-bottom: 12px;
    }

    .transfer-search-container .search-icon {
      position: absolute;
      left: 12px;
      top: 50%;
      transform: translateY(-50%);
      color: #a0aec0;
      font-size: 18px;
    }

    .transfer-search-container input {
      width: 100%;
      padding: 8px 12px 8px 36px;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      font-size: 14px;
      outline: none;
      transition: border-color 0.2s, box-shadow 0.2s;
      box-sizing: border-box;
    }

    .transfer-search-container input:focus {
      border-color: #3182ce;
      box-shadow: 0 0 0 3px rgba(66, 153, 225, 0.15);
    }

    .transfer-tags-container {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
      margin-bottom: 10px;
    }

    .tag-chip-btn {
      background-color: #f7fafc;
      border: 1px solid #e2e8f0;
      border-radius: 16px;
      padding: 5px 12px;
      font-size: 12px;
      font-weight: 500;
      color: #4a5568;
      cursor: pointer;
      transition: all 0.2s;
    }

    .tag-chip-btn:hover {
      background-color: #edf2f7;
      color: #2d3748;
    }

    .tag-chip-btn.active {
      background-color: #1a202c;
      color: #ffffff;
      border-color: #1a202c;
    }

    .status-filters-container {
      display: flex;
      gap: 12px;
      margin-bottom: 12px;
      font-size: 13px;
    }

    .status-filter-btn {
      background: none;
      border: none;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 4px 8px;
      border-radius: 6px;
      color: #718096;
      font-weight: 500;
      transition: background-color 0.2s;
    }

    .status-filter-btn:hover {
      background-color: #f7fafc;
    }

    .status-filter-btn.active {
      background-color: #edf2f7;
      color: #2d3748;
    }

    .status-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      display: inline-block;
    }

    .status-dot.green { background-color: #48bb78; }
    .status-dot.gray { background-color: #a0aec0; }

    .transfer-agents-list {
      flex: 1;
      overflow-y: auto;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      margin-bottom: 12px;
      max-height: 150px;
      min-height: 90px;
    }

    .agent-transfer-row {
      display: flex;
      align-items: center;
      padding: 8px 16px;
      cursor: pointer;
      border-bottom: 1px solid #f7fafc;
      transition: background-color 0.2s;
    }

    .agent-transfer-row:last-child { border-bottom: none; }
    .agent-transfer-row:hover { background-color: #f7fafc; }
    .agent-transfer-row.selected { background-color: #ebf8ff; }
    .agent-transfer-row.disabled {
      cursor: not-allowed;
      opacity: 0.65;
    }

    .agent-avatar-circle {
      width: 34px;
      height: 34px;
      border-radius: 50%;
      background-color: #2d3748;
      color: #ffffff;
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: bold;
      font-size: 14px;
      position: relative;
      margin-right: 12px;
    }

    .avatar-status-dot {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      border: 2px solid #ffffff;
      position: absolute;
      bottom: 0;
      right: 0;
      background-color: #a0aec0;
    }

    .avatar-status-dot.online { background-color: #48bb78; }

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

    .active-chats-badge .chat-icon { font-size: 18px; }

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
      margin-bottom: 16px;
      text-align: left;
    }

    .reason-label {
      font-size: 14px;
      font-weight: 600;
      color: #4a5568;
    }

    .transfer-reason-container textarea {
      width: 100%;
      padding: 10px 12px;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      font-family: inherit;
      font-size: 14px;
      outline: none;
      resize: none;
      height: 70px;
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
      margin-top: 10px;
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

    .cancel-modal-btn:hover { background-color: #f7fafc; }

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

    .confirm-transfer-btn:hover:not(:disabled) { background-color: #2b6cb0; }

    .confirm-transfer-btn:disabled {
      background-color: #cbd5e0;
      cursor: not-allowed;
    }
  `]
})
export class TransferTicketModalComponent {
  agents = input.required<AgentSummary[]>();
  systemTags = input<TagOption[]>([]);
  currentUserId = input<string>('');
  assignedAgentId = input<string>('');
  isTransferring = input<boolean>(false);

  close = output<void>();
  confirm = output<{ agentId: string; reason: string }>();

  searchQuery = signal('');
  selectedSpecialization = signal('Todos');
  onlineStatusFilter = signal<'todos' | 'online' | 'offline'>('todos');
  selectedAgentId = signal('');
  reason = signal('');

  availableSpecializations = computed(() => {
    const names = this.systemTags().map(t => t.name);
    const hasAcceso = names.some(n => n.toLowerCase() === 'acceso');
    const hasAuth = names.some(n => n.toLowerCase() === 'autenticación' || n.toLowerCase() === 'autenticacion');

    const filtered = names.filter(
      n => !['acceso', 'autenticación', 'autenticacion'].includes(n.toLowerCase())
    );
    return hasAcceso || hasAuth ? ['Acceso y Autenticación', ...filtered] : filtered;
  });

  filteredAgents = computed(() => {
    const query = this.searchQuery().toLowerCase().trim();
    const specFilter = this.selectedSpecialization();
    const statusFilter = this.onlineStatusFilter();
    const currentId = this.currentUserId();
    const assignedId = this.assignedAgentId();

    return this.agents().filter(agent => {
      if ((currentId && agent.id === currentId) || (assignedId && agent.id === assignedId)) {
        return false;
      }

      const name = `${agent.first_name} ${agent.last_name}`.toLowerCase();
      const spec = (agent.specialization || '').toLowerCase();
      const matchesSearch = !query || name.includes(query) || spec.includes(query);

      let matchesSpec = true;
      if (specFilter !== 'Todos') {
        matchesSpec =
          specFilter === 'Acceso y Autenticación'
            ? ['Acceso', 'Autenticación', 'Acceso y Autenticación'].includes(agent.specialization)
            : agent.specialization === specFilter;
      }

      let matchesStatus = true;
      if (statusFilter === 'online') matchesStatus = agent.is_active;
      else if (statusFilter === 'offline') matchesStatus = !agent.is_active;

      return matchesSearch && matchesSpec && matchesStatus;
    });
  });

  selectedAgentName = computed(() => {
    const agent = this.agents().find(a => a.id === this.selectedAgentId());
    return agent ? `${agent.first_name} ${agent.last_name}`.trim() : '';
  });

  isTransferDisabled = computed(() => {
    if (this.isTransferring()) return true;
    const agentId = this.selectedAgentId();
    const currentId = this.currentUserId();
    const assignedId = this.assignedAgentId();
    if (!agentId || (currentId && agentId === currentId) || (assignedId && agentId === assignedId)) {
      return true;
    }
    if (this.reason().trim().length < 4) return true;
    const agent = this.agents().find(a => a.id === agentId);
    return !agent || !agent.is_active;
  });

  toggleOnlineFilter(status: 'online' | 'offline'): void {
    this.onlineStatusFilter.set(this.onlineStatusFilter() === status ? 'todos' : status);
  }

  selectAgent(agent: AgentSummary): void {
    const currentId = this.currentUserId();
    const assignedId = this.assignedAgentId();
    if (!agent.is_active || (currentId && agent.id === currentId) || (assignedId && agent.id === assignedId)) {
      return;
    }
    this.selectedAgentId.set(agent.id);
  }

  getAgentInitials(agent: AgentSummary): string {
    const fn = agent.first_name || '';
    const ln = agent.last_name || '';
    return (fn.charAt(0) + ln.charAt(0)).toUpperCase() || agent.username.charAt(0).toUpperCase();
  }

  onConfirm(): void {
    if (this.isTransferDisabled()) return;
    this.confirm.emit({
      agentId: this.selectedAgentId(),
      reason: this.reason().trim()
    });
  }
}