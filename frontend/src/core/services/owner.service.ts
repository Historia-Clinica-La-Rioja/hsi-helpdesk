import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';

export interface DailyCount {
  date: string;
  count: number;
}

export interface NamedCount {
  name: string;
  count: number;
  type?: 'CAPS' | 'Hospital' | 'Otro' | string;
}

export interface OwnerTopUserStat {
  id: string;
  name: string;
  username: string;
  institution: string;
  count: number;
}

export interface UserResolutionPerspective {
  first_response_resolved: number;
  first_response_resolved_pct: number;
  required_reopen: number;
  required_reopen_pct: number;
  closed_without_user_reply: number;
  closed_without_user_reply_pct: number;
  avg_messages_to_resolution: number;
}

export interface OwnerAgentRef {
  id: string;
  name: string;
  username: string;
}

export interface OwnerDashboard {
  total_tickets: number;
  resolved_tickets: number;
  pending_reply_tickets: number;
  in_progress_tickets: number;
  transferred_tickets: number;
  reopened_tickets: number;
  global_resolution_rate: number;
  avg_tickets_per_day: number;
  total_transfers: number;
  total_agents: number;
  online_agents: number;
  total_users: number;
  unassigned_tickets: number;
  tickets_by_status: NamedCount[];
  tickets_by_day: DailyCount[];
  transfers_by_day: DailyCount[];
  top_institutions: NamedCount[];
  institution_types: NamedCount[];
  top_users: OwnerTopUserStat[];
  user_resolution: UserResolutionPerspective;
}

export interface OwnerTicketSummary {
  id: string;
  title: string;
  institution: string;
  priority: string;
  status: string;
  tags: string[];
  creator_id: string;
  creator_name: string;
  creator_username: string;
  created_at: string;
  updated_at: string;
  assigned_agent?: OwnerAgentRef;
  resolved_by_agent?: OwnerAgentRef;
  resolved_at?: string;
  reopened_at?: string;
  resolution_seconds?: number;
  transfer_count: number;
  has_agent_response: boolean;
  participating_agents: OwnerAgentRef[];
}

export interface DailyStatusCount {
  date: string;
  resuelto: number;
  transferido: number;
  reabierto: number;
  en_progreso: number;
  abierto: number;
}

export interface OwnerTicketListResponse {
  items: OwnerTicketSummary[];
  total: number;
  page: number;
  limit: number;
  total_pages: number;
  daily_by_status?: DailyStatusCount[];
}

export interface OwnerTicketMessage {
  id: string;
  sender_id: string;
  sender_name: string;
  role: string;
  content: string;
  is_auto_generated: boolean;
  created_at: string;
}

export interface OwnerTicketEventView {
  id: string;
  event_type: string;
  actor_id: string;
  actor_name: string;
  actor_role: string;
  from_agent?: OwnerAgentRef;
  to_agent?: OwnerAgentRef;
  resolved_by?: OwnerAgentRef;
  from_state?: string;
  to_state?: string;
  reason?: string;
  resolution_seconds?: number;
  created_at: string;
}

export interface OwnerTransferRecord {
  id: string;
  ticket_id: string;
  ticket_title: string;
  ticket_status: string;
  ticket_transfer_total: number;
  from_agent?: OwnerAgentRef;
  to_agent?: OwnerAgentRef;
  current_assigned?: OwnerAgentRef;
  resolved_by?: OwnerAgentRef;
  participating_agents?: OwnerAgentRef[];
  reason?: string;
  created_at: string;
}

export interface OwnerTicketDetail extends OwnerTicketSummary {
  description: string;
  attachments: string[];
  transfer_reason?: string;
  messages: OwnerTicketMessage[];
  events: OwnerTicketEventView[];
  transfers: OwnerTransferRecord[];
}

export interface OwnerTransferListResponse {
  items: OwnerTransferRecord[];
  total: number;
  page: number;
  limit: number;
  total_pages: number;
}

export interface AgentTransferStat {
  agent_id: string;
  agent_name: string;
  username: string;
  transfers_sent: number;
  transfers_received: number;
  button_uses_total: number;
  failed_attempts: number;
}

export interface TicketTransferStat {
  ticket_id: string;
  title: string;
  status: string;
  transfer_count: number;
  current_assigned?: OwnerAgentRef;
  resolved_by?: OwnerAgentRef;
  participating_agents: OwnerAgentRef[];
}

export interface TransferPairStat {
  from_agent: OwnerAgentRef;
  to_agent: OwnerAgentRef;
  count: number;
}

export interface OwnerTransferStatsResponse {
  total_effective_transfers: number;
  total_failed_attempts: number;
  most_using_agents: AgentTransferStat[];
  least_using_agents: AgentTransferStat[];
  per_agent: AgentTransferStat[];
  most_transferred_tickets: TicketTransferStat[];
  pair_frequencies: TransferPairStat[];
  transfers_by_day: DailyCount[];
}

export interface OwnerAgentMonitor {
  id: string;
  name: string;
  username: string;
  role: string;
  specialization: string;
  institutions?: string[];
  is_active: boolean;
  is_online: boolean;
  last_activity_at?: string;
  assigned_tickets: number;
  attended_tickets: number;
  resolved_tickets: number;
  reopened_tickets: number;
  transferred_out_tickets: number;
  transferred_in_tickets: number;
  transfer_rate?: number;
  transfer_button_uses: number;
  transfer_failed: number;
  avg_resolution_seconds: number;
}

export interface HourlyActivityBucket {
  hour: number;
  label: string;
  count: number;
}

export interface TimeSlotActivityStat {
  slot: string;
  count: number;
  percentage: number;
}

export interface InactivityPeriod {
  start_at: string;
  end_at: string;
  duration_seconds: number;
  is_current?: boolean;
}

export interface AgentDailyPerformance {
  date: string;
  attended: number;
  resolved: number;
  transferred_out: number;
}

export interface OwnerAgentActivityResponse {
  agent: OwnerAgentMonitor;
  recent_tickets: OwnerTicketSummary[];
  recent_events: OwnerTicketEventView[];
  daily_performance?: AgentDailyPerformance[];
  hourly_distribution?: HourlyActivityBucket[];
  time_slots?: TimeSlotActivityStat[];
  inactivity_periods?: InactivityPeriod[];
  total_inactive_seconds?: number;
  longest_gap_seconds?: number;
  current_idle_seconds?: number;
}

export interface OwnerAgentRankingResponse {
  top_resolver?: OwnerAgentMonitor;
  lowest_resolver?: OwnerAgentMonitor;
  top_three: OwnerAgentMonitor[];
  all_agents: OwnerAgentMonitor[];
}

export interface OwnerUserDTO {
  id: string;
  username: string;
  first_name: string;
  last_name: string;
  full_name: string;
  role: string;
  dni?: string;
  specialization?: string;
  has_password?: boolean;
  is_active: boolean;
  is_online: boolean;
  last_seen_at?: string;
  created_at: string;
}

export interface OwnerUserListResponse {
  items: OwnerUserDTO[];
  total: number;
  page: number;
  limit: number;
  total_pages: number;
}

export interface CreateOwnerUserPayload {
  username: string;
  password?: string;
  role: string;
  first_name: string;
  last_name: string;
  dni?: string;
  specialization?: string;
  is_active?: boolean;
}

export interface UpdateOwnerUserPayload {
  username?: string;
  password?: string;
  role?: string;
  first_name?: string;
  last_name?: string;
  dni?: string;
  specialization?: string;
  is_active?: boolean;
}

export interface FaqFrequencyItem {
  key: string;
  display_question: string;
  category?: string;
  count: number;
  percentage: number;
  tickets_generated?: number;
  resolved_count?: number;
  escalated_count?: number;
  original_questions: string[];
}

export interface TagStatItem {
  tag: string;
  count: number;
  percentage: number;
}

export interface OwnerFaqStatsResponse {
  source: string;
  period: string;
  from?: string;
  to?: string;
  total_queries: number;
  unique_groups: number;
  ranking: FaqFrequencyItem[];
  evolution_by_day: DailyCount[];
  tag_ranking?: TagStatItem[];
}

export interface PeriodQuery {
  period?: 'all' | 'day' | 'week' | 'month' | 'custom';
  from?: string;
  to?: string;
}

@Injectable({ providedIn: 'root' })
export class OwnerService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = '/api/owner';

  private buildPeriodParams(query?: PeriodQuery): HttpParams {
    let params = new HttpParams();
    if (!query) return params;
    if (query.period) params = params.set('period', query.period);
    if (query.from) params = params.set('from', query.from);
    if (query.to) params = params.set('to', query.to);
    return params;
  }

  getDashboard(query?: PeriodQuery): Observable<OwnerDashboard> {
    return this.http.get<OwnerDashboard>(`${this.baseUrl}/dashboard`, {
      params: this.buildPeriodParams(query)
    });
  }

  listTickets(filters: {
    page?: number;
    limit?: number;
    status?: string;
    tag?: string;
    search?: string;
    unassigned?: boolean;
    unanswered?: boolean;
    from?: string;
    to?: string;
  }): Observable<OwnerTicketListResponse> {
    let params = new HttpParams();
    if (filters.page) params = params.set('page', String(filters.page));
    if (filters.limit) params = params.set('limit', String(filters.limit));
    if (filters.status) params = params.set('status', filters.status);
    if (filters.tag) params = params.set('tag', filters.tag);
    if (filters.search) params = params.set('search', filters.search);
    if (filters.unassigned) params = params.set('unassigned', 'true');
    if (filters.unanswered) params = params.set('unanswered', 'true');
    if (filters.from) params = params.set('from', filters.from);
    if (filters.to) params = params.set('to', filters.to);

    return this.http.get<OwnerTicketListResponse>(`${this.baseUrl}/tickets`, { params });
  }

  getTicketDetail(ticketId: string): Observable<OwnerTicketDetail> {
    return this.http.get<OwnerTicketDetail>(`${this.baseUrl}/tickets/${ticketId}`);
  }

  listTransfers(filters: {
    page?: number;
    limit?: number;
    agent_id?: string;
    ticket_id?: string;
    period?: PeriodQuery['period'];
    from?: string;
    to?: string;
  }): Observable<OwnerTransferListResponse> {
    let params = this.buildPeriodParams(filters);
    if (filters.page) params = params.set('page', String(filters.page));
    if (filters.limit) params = params.set('limit', String(filters.limit));
    if (filters.agent_id) params = params.set('agent_id', filters.agent_id);
    if (filters.ticket_id) params = params.set('ticket_id', filters.ticket_id);

    return this.http.get<OwnerTransferListResponse>(`${this.baseUrl}/transfers`, { params });
  }

  getTransferStats(query?: PeriodQuery): Observable<OwnerTransferStatsResponse> {
    return this.http.get<OwnerTransferStatsResponse>(`${this.baseUrl}/transfers/stats`, {
      params: this.buildPeriodParams(query)
    });
  }

  listAgents(query?: PeriodQuery & { institution?: string }): Observable<OwnerAgentMonitor[]> {
    let params = this.buildPeriodParams(query);
    if (query?.institution) {
      params = params.set('institution', query.institution);
    }
    return this.http.get<OwnerAgentMonitor[]>(`${this.baseUrl}/agents`, { params });
  }

  getAgentActivity(
    agentId: string,
    query?: PeriodQuery & { institution?: string }
  ): Observable<OwnerAgentActivityResponse> {
    let params = this.buildPeriodParams(query);
    if (query?.institution) {
      params = params.set('institution', query.institution);
    }
    return this.http.get<OwnerAgentActivityResponse>(`${this.baseUrl}/agents/${agentId}/activity`, {
      params
    });
  }

  getAgentRanking(query?: PeriodQuery): Observable<OwnerAgentRankingResponse> {
    return this.http.get<OwnerAgentRankingResponse>(`${this.baseUrl}/agents/ranking`, {
      params: this.buildPeriodParams(query)
    });
  }

  listUsers(filters: { page?: number; limit?: number; role?: string; search?: string }): Observable<OwnerUserListResponse> {
    let params = new HttpParams();
    if (filters.page) params = params.set('page', String(filters.page));
    if (filters.limit) params = params.set('limit', String(filters.limit));
    if (filters.role) params = params.set('role', filters.role);
    if (filters.search) params = params.set('search', filters.search);

    return this.http.get<OwnerUserListResponse>(`${this.baseUrl}/users`, { params });
  }

  createUser(payload: CreateOwnerUserPayload): Observable<OwnerUserDTO> {
    return this.http.post<OwnerUserDTO>(`${this.baseUrl}/users`, payload);
  }

  updateUser(id: string, payload: UpdateOwnerUserPayload): Observable<OwnerUserDTO> {
    return this.http.put<OwnerUserDTO>(`${this.baseUrl}/users/${id}`, payload);
  }

  updateUserRole(id: string, role: string): Observable<OwnerUserDTO> {
    return this.http.patch<OwnerUserDTO>(`${this.baseUrl}/users/${id}/role`, { role });
  }

  deleteUser(id: string): Observable<{ status: string }> {
    return this.http.delete<{ status: string }>(`${this.baseUrl}/users/${id}`);
  }

  getTicketsFaqStats(query?: PeriodQuery, limit = 20): Observable<OwnerFaqStatsResponse> {
    const params = this.buildPeriodParams(query).set('limit', String(limit));
    return this.http.get<OwnerFaqStatsResponse>(`${this.baseUrl}/stats/tickets-faq`, { params });
  }

  getChatbotFaqStats(query?: PeriodQuery, limit = 20): Observable<OwnerFaqStatsResponse> {
    const params = this.buildPeriodParams(query).set('limit', String(limit));
    return this.http.get<OwnerFaqStatsResponse>(`${this.baseUrl}/stats/chatbot-faq`, { params });
  }
}