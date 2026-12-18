import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';

export type ShiftAlertType = 'HIGH_LOAD' | 'LOW_RESOLUTION';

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
  internalNotes: string;
  notifyOnStart: boolean;
  metrics: ShiftMetrics;
  alerts: ShiftAlertType[];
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
  internalNotes: string;
  notifyOnStart: boolean;
}

export interface UpdateShiftPayload {
  agentId?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  specialty?: string;
  isRecurring?: boolean;
  internalNotes?: string;
  notifyOnStart?: boolean;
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

  deleteShift(id: string): Observable<{ status: string }> {
    return this.http.delete<{ status: string }>(`${this.baseUrl}/${id}`);
  }
}
