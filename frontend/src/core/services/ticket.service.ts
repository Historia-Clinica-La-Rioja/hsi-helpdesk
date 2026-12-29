import { Injectable, inject, signal, computed } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, finalize, map, tap } from 'rxjs';
import { AuthService } from './auth.service';

export interface TicketMessage {
  id: string;
  sender_id: string;
  role: 'bot' | 'user' | 'agent' | 'system' | 'admin' | 'owner';
  content: string;
  attachments?: string[];
  created_at: Date;
}

export interface UploadedAttachment {
  id: string;
  url: string;
  file_name: string;
  content_type: string;
  size: number;
}

export interface Ticket {
  id: string;
  title: string;
  description: string;
  user_id: string;
  institution: string;
  priority: string;
  status: 'abierto' | 'en_progreso' | 'resuelto' | 'transferido' | 'reabierto';
  tags: string[];
  attachments: string[];
  created_at: Date;
  updated_at: Date;
  messages?: TicketMessage[];
  editCount?: number;
  assigned_to?: string;
  closed_at?: Date;
  resolved_at?: Date;
  reopened_at?: Date;
  transfer_reason?: string;
  close_requested?: boolean;
  close_requested_by?: string;
  close_rejected_at?: Date;
  resolved_by?: string;
  creator_name?: string;
  creator_email?: string;
  agent_name?: string;
  contact_email?: string;
}

export interface AgentSummary {
  id: string;
  username: string;
  role: string;
  is_active: boolean;
  first_name: string;
  last_name: string;
  specialization: string;
  active_chats: number;
}

export interface TagOption {
  id: string;
  name: string;
}

export interface InstitutionOption {
  id: string;
  hsi_id?: number;
  name: string;
  email: string;
}

export interface PriorityOption {
  id: string;
  name: string;
}

export interface CreateTicketResponse {
  message: string;
  ticket: Ticket;
}

const ACTIVE_STATUSES = new Set<Ticket['status']>([
  'abierto',
  'en_progreso',
  'reabierto',
  'transferido'
]);

@Injectable({
  providedIn: 'root'
})
export class TicketService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly apiUrl = '/api';

  private readonly allTickets = signal<Ticket[]>([]);
  private isFetchingTickets = false;

  toastMessage = signal<string | null>(null);
  toastTicketId = signal<string | null>(null);
  toastTitle = signal<string>('Nueva respuesta');
  isChatOpen = signal<boolean>(false);
  ticketsLoaded = signal<boolean>(false);

  tickets = computed(() => this.allTickets());
  hasTickets = computed(() => this.allTickets().length > 0);
  activeCount = computed(
    () => this.allTickets().filter(t => ACTIVE_STATUSES.has(t.status)).length
  );

  loadTicketsForUser(_username?: string): void {
    if (!this.auth.isLoggedIn()) {
      this.clearTickets();
      return;
    }

    if (this.isFetchingTickets) {
      return;
    }

    this.isFetchingTickets = true;
    this.http
      .get<any[]>(`${this.apiUrl}/tickets`)
      .pipe(
        map(res => (res || []).map(raw => this.normalizeTicket(raw))),
        finalize(() => {
          this.isFetchingTickets = false;
        })
      )
      .subscribe({
        next: parsed => {
          this.allTickets.set(parsed);
          this.ticketsLoaded.set(true);
        },
        error: err => {
          console.error('Error loading tickets from backend:', err);
          if (!this.ticketsLoaded()) {
            this.allTickets.set([]);
            this.ticketsLoaded.set(true);
          }
        }
      });
  }

  clearTickets(): void {
    this.isFetchingTickets = false;
    this.allTickets.set([]);
    this.ticketsLoaded.set(false);
  }

  getTicketDetails(id: string): Observable<Ticket> {
    return this.http.get<any>(`${this.apiUrl}/tickets/${id}`).pipe(
      map(raw => this.normalizeTicket(raw)),
      tap(parsed => this.replaceTicketInState(parsed))
    );
  }

  createTicket(
  email: string,
  institution: string,
  priority: string,
  title: string,
  description: string,
  tags: string[],
  attachments: string[]
): Observable<CreateTicketResponse> {
  return this.http
    .post<any>(`${this.apiUrl}/tickets`, {
      email: email.trim().toLowerCase(),
      title,
      description,
      institution,
      priority,
      tags,
      attachments
    })
    .pipe(
      map(res => ({
        message: res.message,
        ticket: this.normalizeTicket(res.ticket)
      })),
      tap(res => {
        if (res.ticket?.id) {
          this.allTickets.update(list =>
            list.some(t => t.id === res.ticket.id) ? list : [res.ticket, ...list]
          );
        }
      })
    );
}

  updateTicket(
    id: string,
    description: string,
    priority: string,
    isUserEdit: boolean = false
  ): Observable<Ticket> {
    return this.http
      .put<any>(`${this.apiUrl}/tickets/${id}`, { description, priority })
      .pipe(
        map(raw => this.normalizeTicket(raw)),
        tap(parsed => {
          this.allTickets.update(list =>
            list.map(t =>
              t.id === id
                ? {
                    ...t,
                    ...parsed,
                    description: parsed.description || description,
                    priority: parsed.priority || priority,
                    editCount: parsed.editCount ?? (t.editCount || 0) + (isUserEdit ? 1 : 0)
                  }
                : t
            )
          );
        })
      );
  }

  uploadAttachment(file: File): Observable<UploadedAttachment> {
    const formData = new FormData();
    formData.append('file', file);
    return this.http.post<UploadedAttachment>(`${this.apiUrl}/attachments`, formData);
  }

  addComment(ticketId: string, content: string, attachments: string[] = []): Observable<TicketMessage> {
    return this.http
      .post<any>(`${this.apiUrl}/tickets/${ticketId}/messages`, {
        content,
        attachments
      })
      .pipe(map(raw => this.normalizeMessage(raw)));
  }

  updateTicketStatus(id: string, status: string): Observable<Ticket> {
    return this.http.put<any>(`${this.apiUrl}/tickets/${id}/status`, { status }).pipe(
      map(raw => this.normalizeTicket(raw)),
      tap(parsed => this.replaceTicketInState(parsed))
    );
  }

  confirmClose(id: string): Observable<Ticket> {
    return this.http.post<any>(`${this.apiUrl}/tickets/${id}/close/confirm`, {}).pipe(
      map(raw => this.normalizeTicket(raw)),
      tap(parsed => this.replaceTicketInState(parsed))
    );
  }

  rejectClose(id: string): Observable<Ticket> {
    return this.http.post<any>(`${this.apiUrl}/tickets/${id}/close/reject`, {}).pipe(
      map(raw => this.normalizeTicket(raw)),
      tap(parsed => this.replaceTicketInState(parsed))
    );
  }

  changePriority(id: string, priority: string): Observable<Ticket> {
    return this.http.put<any>(`${this.apiUrl}/tickets/${id}/priority`, { priority }).pipe(
      map(raw => this.normalizeTicket(raw)),
      tap(parsed => this.replaceTicketInState(parsed))
    );
  }

  assignTicket(id: string, agentId: string, reason?: string): Observable<Ticket> {
    return this.http
      .put<any>(`${this.apiUrl}/tickets/${id}/assign`, {
        assigned_to: agentId,
        reason: reason || ''
      })
      .pipe(
        map(raw => this.normalizeTicket(raw)),
        tap(parsed => {
          this.replaceTicketInState({
            ...parsed,
            assigned_to: parsed.assigned_to || agentId
          });
        })
      );
  }

  recordTransferAttempt(
    ticketId: string,
    status: 'failed',
    reason = '',
    assignedTo = ''
  ): Observable<unknown> {
    return this.http.post(`${this.apiUrl}/tickets/${ticketId}/transfer-attempt`, {
      status,
      reason,
      assigned_to: assignedTo
    });
  }

  getAgents(): Observable<AgentSummary[]> {
    return this.http.get<AgentSummary[]>(`${this.apiUrl}/agents`);
  }

  getTags(): Observable<TagOption[]> {
    return this.http.get<TagOption[]>(`${this.apiUrl}/tags`);
  }

  getInstitutions(): Observable<InstitutionOption[]> {
    return this.http.get<InstitutionOption[]>(`${this.apiUrl}/institutions`);
  }

  getPriorities(): Observable<PriorityOption[]> {
    return this.http.get<PriorityOption[]>(`${this.apiUrl}/priorities`);
  }

  // --- Helpers internos ---

  private replaceTicketInState(updatedTicket: Ticket): void {
    this.allTickets.update(list =>
      list.map(t => (t.id === updatedTicket.id ? { ...t, ...updatedTicket } : t))
    );
  }

  private normalizeTicket(raw: any): Ticket {
    const createdAt = this.parseDate(raw.created_at) ?? new Date();
    return {
      ...raw,
      tags: Array.isArray(raw.tags) ? raw.tags : [],
      attachments: Array.isArray(raw.attachments) ? raw.attachments : [],
      created_at: createdAt,
      updated_at: this.parseDate(raw.updated_at) ?? createdAt,
      closed_at: this.parseDate(raw.closed_at),
      resolved_at: this.parseDate(raw.resolved_at),
      reopened_at: this.parseDate(raw.reopened_at),
      close_rejected_at: this.parseDate(raw.close_rejected_at),
      messages: Array.isArray(raw.messages)
        ? raw.messages.map((m: any) => this.normalizeMessage(m))
        : []
    };
  }

  private normalizeMessage(raw: any): TicketMessage {
    return {
      id: raw.id,
      sender_id: raw.sender_id,
      role: raw.role,
      content: raw.content || '',
      attachments: Array.isArray(raw.attachments) ? raw.attachments : [],
      created_at: this.parseDate(raw.created_at) ?? new Date()
    };
  }

  private parseDate(value: unknown): Date | undefined {
    if (!value) return undefined;
    const date = value instanceof Date ? value : new Date(value as string | number);
    return Number.isNaN(date.getTime()) ? undefined : date;
  }
}