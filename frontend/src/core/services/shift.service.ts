import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';

export type ShiftAlertType = 'HIGH_LOAD' | 'LOW_RESOLUTION';
export type ShiftRecurrenceFrequency = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly';
export type ShiftRecurrenceEndType = 'until' | 'count';
export type ShiftRecurrenceScope = 'single' | 'following' | 'all';

export interface ShiftRecurrenceRule {
  frequency: ShiftRecurrenceFrequency;
  interval: number;
  daysOfWeek?: number[]; // 0=Dom, 1=Lun, 2=Mar, 3=Mié, 4=Jue, 5=Vie, 6=Sáb
  endType: ShiftRecurrenceEndType;
  untilDate?: string; // YYYY-MM-DD
  count?: number;
}

export interface ShiftMetrics {
  taken: number;
  resolved: number;
  transferred: number;
  avgResolutionMinutes: number;
  lastActionAt: string | null;
}

export interface ShiftItem {
  id: string;
  agentId: string;
  agentName: string;
  agentShortName: string;
  agentColor: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  durationHours: number;
  specialty: string;
  isRecurring: boolean;
  recurrenceGroupId?: string;
  recurrenceRule?: ShiftRecurrenceRule | null;
  internalNotes: string;
  metrics: ShiftMetrics;
  alerts: ShiftAlertType[];
  createdCount?: number;
  updatedCount?: number;
}

export interface ShiftKPIs {
  scheduledShifts: number;
  activeAgentsNow: number;
  resolvedTickets: number;
  activeAlerts: number;
}

export interface ShiftAgentOption {
  id: string;
  name: string;
  shortName: string;
  username: string;
  color: string;
  specialization: string;
  isOnline: boolean;
  isActive: boolean;
}

export interface ShiftListResponse {
  shifts: ShiftItem[];
  kpis: ShiftKPIs;
  agents: ShiftAgentOption[];
  specialties: string[];
}

export interface CreateShiftPayload {
  agentId: string;
  date: string;
  startTime: string;
  endTime: string;
  specialty: string;
  isRecurring: boolean;
  recurrence?: ShiftRecurrenceRule | null;
  internalNotes: string;
}

export interface UpdateShiftPayload {
  agentId?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  specialty?: string;
  isRecurring?: boolean;
  recurrence?: ShiftRecurrenceRule | null;
  scope?: ShiftRecurrenceScope;
  internalNotes?: string;
}

@Injectable({ providedIn: 'root' })
export class ShiftService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = '/api/shifts';

  listShifts(filters: {
    start?: string;
    end?: string;
    agentIds?: string[] | 'none';
    specialty?: string;
  }): Observable<ShiftListResponse> {
    let params = new HttpParams();
    if (filters.start) params = params.set('start', filters.start);
    if (filters.end) params = params.set('end', filters.end);
    if (filters.agentIds === 'none') {
      params = params.set('agentIds', 'none');
    } else if (filters.agentIds && filters.agentIds.length > 0) {
      params = params.set('agentIds', filters.agentIds.join(','));
    }
    if (filters.specialty && filters.specialty !== 'Todos') {
      params = params.set('specialty', filters.specialty);
    }

    return this.http.get<ShiftListResponse>(this.baseUrl, { params });
  }

  getShift(id: string): Observable<ShiftItem> {
    return this.http.get<ShiftItem>(`${this.baseUrl}/${id}`);
  }

  createShift(payload: CreateShiftPayload): Observable<ShiftItem> {
    return this.http.post<ShiftItem>(this.baseUrl, payload);
  }

  updateShift(id: string, payload: UpdateShiftPayload): Observable<ShiftItem> {
    return this.http.put<ShiftItem>(`${this.baseUrl}/${id}`, payload);
  }

  deleteShift(
    id: string,
    scope: ShiftRecurrenceScope = 'single'
  ): Observable<{ status: string; deletedCount?: number }> {
    let params = new HttpParams();
    if (scope && scope !== 'single') {
      params = params.set('scope', scope);
    }
    return this.http.delete<{ status: string; deletedCount?: number }>(`${this.baseUrl}/${id}`, {
      params
    });
  }
}
