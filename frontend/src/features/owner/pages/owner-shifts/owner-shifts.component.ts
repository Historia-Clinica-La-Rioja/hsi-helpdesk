import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { interval } from 'rxjs';
import { AuthService } from '../../../../core/services/auth.service';
import {
  CreateShiftPayload,
  ShiftAgentOption,
  ShiftAlertType,
  ShiftItem,
  ShiftKPIs,
  ShiftRecurrenceEndType,
  ShiftRecurrenceFrequency,
  ShiftRecurrenceRule,
  ShiftRecurrenceScope,
  ShiftService,
  UpdateShiftPayload
} from '../../../../core/services/shift.service';
import {
  CalendarViewMode,
  MAX_RECURRENCE_OCCURRENCES,
  MONTH_WEEKDAY_HEADERS,
  PositionedShift,
  RECURRENCE_WEEKDAYS,
  TIME_OPTIONS,
  addDaysToDateStr,
  buildDayColumn,
  buildMonthCells,
  buildWeekColumns,
  calculateDurationHours,
  computeDayShiftLayout,
  computeHourBounds,
  computeRecurrencePreview,
  formatDisplayDateDDMMYYYY,
  formatDurationHours,
  formatRecurrenceRuleSummary,
  formatRelativeActionTime,
  getAgentInitial,
  getDateRangeLabel,
  getDayOfMonth,
  getViewRange,
  getWeekdayInfo,
  parseDateStr,
  sortWeekdaysMondayFirst,
  toDateStr
} from './shift-calendar.utils';

type RecurrencePreset = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'custom';
type DrawerMode = 'create' | 'detail' | 'alerts' | null;
type AlertFilterMode = 'all' | ShiftAlertType;

interface ShiftFormModel {
  agentId: string;
  date: string;
  startTime: string;
  endTime: string;
  specialty: string;
  recurrencePreset: RecurrencePreset;
  recurrenceFrequency: Exclude<ShiftRecurrenceFrequency, 'none'>;
  recurrenceInterval: number;
  recurrenceDaysOfWeek: number[];
  recurrenceEndType: ShiftRecurrenceEndType;
  recurrenceUntilDate: string;
  recurrenceCount: number;
  internalNotes: string;
}

@Component({
  selector: 'app-owner-shifts',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './owner-shifts.component.html',
  styleUrl: './owner-shifts.component.scss'
})
export class OwnerShiftsComponent implements OnInit {
  private readonly shiftService = inject(ShiftService);
  private readonly authService = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);

  readonly isReadOnly = Boolean(this.route.snapshot.data['readOnly']);
  readonly HOUR_HEIGHT_PX = 64;
  readonly MONTH_WEEKDAY_HEADERS = MONTH_WEEKDAY_HEADERS;
  readonly TIME_OPTIONS = TIME_OPTIONS;
  readonly RECURRENCE_WEEKDAYS = RECURRENCE_WEEKDAYS;
  readonly MAX_RECURRENCE_OCCURRENCES = MAX_RECURRENCE_OCCURRENCES;
  readonly formatDisplayDateDDMMYYYY = formatDisplayDateDDMMYYYY;
  readonly formatDurationHours = formatDurationHours;
  readonly formatRelativeActionTime = formatRelativeActionTime;
  readonly formatRecurrenceRuleSummary = formatRecurrenceRuleSummary;
  readonly getAgentInitial = getAgentInitial;
  readonly getWeekdayInfo = getWeekdayInfo;
  readonly getDayOfMonth = getDayOfMonth;

  // Rol e identidad del usuario autenticado (triage de alertas)
  currentUserId = computed(() => this.authService.currentUser()?.id || '');
  isOwner = computed(() => (this.authService.currentUser()?.role || '').toLowerCase() === 'owner');

  // Estado del calendario
  viewMode = signal<CalendarViewMode>('week');
  anchorDate = signal<Date>(new Date());
  nowTick = signal<Date>(new Date());

  // Datos cargados desde el backend (colecciones reales UsersHSI, Tickets, TicketEvents, Tags y Shifts)
  shifts = signal<ShiftItem[]>([]);
  agents = signal<ShiftAgentOption[]>([]);
  specialties = signal<string[]>(['Odontología', 'SNOMED CT', 'Administración', 'Sistemas', 'Otra']);
  kpis = signal<ShiftKPIs>({
    scheduledShifts: 0,
    activeAgentsNow: 0,
    resolvedTickets: 0,
    activeAlerts: 0
  });

  // Filtros panel izquierdo
  agentSearch = signal('');
  selectedAgentIds = signal<Set<string> | null>(null); // null = todos seleccionados por defecto
  selectedSpecialty = signal<string>('Todos');
  filtersDrawerOpen = signal(false);

  // Estado UI / Drawer contextual
  loading = signal(false);
  loadingDetail = signal(false);
  saving = signal(false);
  deleting = signal(false);
  errorMessage = signal<string | null>(null);
  drawerError = signal<string | null>(null);
  drawerMode = signal<DrawerMode>(null);
  selectedShift = signal<ShiftItem | null>(null);
  confirmDeleteOpen = signal(false);
  editScope = signal<ShiftRecurrenceScope>('single');
  deleteScope = signal<ShiftRecurrenceScope>('single');
  alertFilter = signal<AlertFilterMode>('all');

  // Toast temporal
  feedbackToast = signal<string | null>(null);
  feedbackToastError = signal(false);
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  // Formularios Drawer Modo A (Crear) y Modo B (Editar)
  createForm = signal<ShiftFormModel>(this.buildEmptyCreateForm());
  editForm = signal<ShiftFormModel>(this.buildEmptyCreateForm());

  // Derivados de fecha y grilla
  todayStr = computed(() => toDateStr(this.nowTick()));
  dateRangeLabel = computed(() => getDateRangeLabel(this.viewMode(), this.anchorDate()));
  selectedShiftId = computed(() => (this.drawerMode() === 'detail' ? this.selectedShift()?.id ?? null : null));

  // Turnos con alertas visibles según rol (Owner: todos; Agente: solo propios)
  alertedShifts = computed(() => {
    const items = this.shifts()
      .map(shift => ({
        shift,
        alerts: this.getVisibleAlerts(shift)
      }))
      .filter(entry => entry.alerts.length > 0);

    // Priorización triage: primero turnos con ambas alertas, luego HIGH_LOAD, luego LOW_RESOLUTION
    const severityScore = (alerts: ShiftAlertType[]): number => {
      let score = 0;
      if (alerts.includes('HIGH_LOAD')) score += 2;
      if (alerts.includes('LOW_RESOLUTION')) score += 1;
      return score;
    };

    return items.sort((a, b) => {
      const diff = severityScore(b.alerts) - severityScore(a.alerts);
      if (diff !== 0) return diff;
      const dateCmp = a.shift.date.localeCompare(b.shift.date);
      if (dateCmp !== 0) return dateCmp;
      return a.shift.startTime.localeCompare(b.shift.startTime);
    });
  });

  filteredAlertedShifts = computed(() => {
    const filter = this.alertFilter();
    const list = this.alertedShifts();
    if (filter === 'all') return list;
    return list.filter(item => item.alerts.includes(filter));
  });

  highLoadAlertCount = computed(
    () => this.alertedShifts().filter(item => item.alerts.includes('HIGH_LOAD')).length
  );

  lowResolutionAlertCount = computed(
    () => this.alertedShifts().filter(item => item.alerts.includes('LOW_RESOLUTION')).length
  );

  visibleActiveAlertsCount = computed(() =>
    this.alertedShifts().reduce((acc, item) => acc + item.alerts.length, 0)
  );

  filteredAgentsList = computed(() => {
    const q = this.agentSearch().toLowerCase().trim();
    const list = this.agents();
    if (!q) return list;
    return list.filter(
      a =>
        a.name.toLowerCase().includes(q) ||
        a.username.toLowerCase().includes(q) ||
        a.specialization.toLowerCase().includes(q)
    );
  });

  allAgentsSelected = computed(() => {
    const sel = this.selectedAgentIds();
    const total = this.agents().length;
    if (sel === null) return true;
    return total > 0 && sel.size === total;
  });

  visibleDayColumns = computed(() => {
    const mode = this.viewMode();
    const anchor = this.anchorDate();
    const today = this.todayStr();
    if (mode === 'day') {
      return [buildDayColumn(anchor, today)];
    }
    return buildWeekColumns(anchor, today);
  });

  monthCells = computed(() => buildMonthCells(this.anchorDate(), this.todayStr()));

  hourBounds = computed(() => computeHourBounds(this.shifts()));

  hourLabels = computed(() => {
    const { startHour, endHour } = this.hourBounds();
    const labels: string[] = [];
    for (let h = startHour; h < endHour; h++) {
      labels.push(`${String(h).padStart(2, '0')}:00`);
    }
    return labels;
  });

  totalGridHeightPx = computed(() => this.hourLabels().length * this.HOUR_HEIGHT_PX);

  currentTimeTopPx = computed(() => {
    const now = this.nowTick();
    const { startHour, endHour } = this.hourBounds();
    const minutes = now.getHours() * 60 + now.getMinutes();
    if (minutes < startHour * 60 || minutes > endHour * 60) {
      return null;
    }
    return ((minutes - startHour * 60) / 60) * this.HOUR_HEIGHT_PX;
  });

  shiftsByDate = computed(() => {
    const map: Record<string, ShiftItem[]> = {};
    for (const sh of this.shifts()) {
      if (!map[sh.date]) map[sh.date] = [];
      map[sh.date].push(sh);
    }
    for (const key of Object.keys(map)) {
      map[key].sort((a, b) => a.startTime.localeCompare(b.startTime));
    }
    return map;
  });

  positionedShiftsByDate = computed(() => {
    const byDate = this.shiftsByDate();
    const { startHour } = this.hourBounds();
    const result: Record<string, PositionedShift[]> = {};
    for (const [dateStr, dayShifts] of Object.entries(byDate)) {
      result[dateStr] = computeDayShiftLayout(dayShifts, startHour, this.HOUR_HEIGHT_PX);
    }
    return result;
  });

  createDurationHours = computed(() =>
    calculateDurationHours(this.createForm().startTime, this.createForm().endTime)
  );

  editDurationHours = computed(() =>
    calculateDurationHours(this.editForm().startTime, this.editForm().endTime)
  );

  createRecurrencePreview = computed(() => {
    const form = this.createForm();
    const rule = this.buildRecurrenceRuleFromForm(form);
    return computeRecurrencePreview(form.date, rule);
  });

  editRecurrencePreview = computed(() => {
    const form = this.editForm();
    const rule = this.buildRecurrenceRuleFromForm(form);
    return computeRecurrencePreview(form.date, rule);
  });

  canEditRecurrenceInDetail = computed(() => {
    const sh = this.selectedShift();
    if (!sh) return false;
    return !sh.recurrenceGroupId || this.editScope() !== 'single';
  });

  ngOnInit(): void {
    this.loadShifts();

    // Actualizar línea de hora actual cada minuto y refrescar presencia/métricas en vivo cada 30s
    interval(30000)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.nowTick.set(new Date());
        this.loadShifts(true);
      });
  }

  canViewShiftAlerts(shift: ShiftItem): boolean {
    if (this.isOwner()) return true;
    const myId = this.currentUserId();
    return !!myId && shift.agentId === myId;
  }

  getVisibleAlerts(shift: ShiftItem): ShiftAlertType[] {
    if (!this.canViewShiftAlerts(shift)) return [];
    return shift.alerts || [];
  }

  getResolutionPct(shift: ShiftItem): number {
    if (!shift.metrics || shift.metrics.taken <= 0) return 0;
    return Math.round((shift.metrics.resolved / shift.metrics.taken) * 100);
  }

  toggleAlertsDrawer(): void {
    if (this.drawerMode() === 'alerts') {
      this.closeDrawer();
      return;
    }
    this.drawerError.set(null);
    this.confirmDeleteOpen.set(false);
    this.selectedShift.set(null);
    this.alertFilter.set('all');
    this.drawerMode.set('alerts');
  }

  setViewMode(mode: CalendarViewMode): void {
    if (this.viewMode() === mode) return;
    this.viewMode.set(mode);
    this.loadShifts();
  }

  navigate(step: -1 | 1): void {
    const current = new Date(this.anchorDate());
    const mode = this.viewMode();
    if (mode === 'day') {
      current.setDate(current.getDate() + step);
    } else if (mode === 'week') {
      current.setDate(current.getDate() + step * 7);
    } else {
      current.setDate(1);
      current.setMonth(current.getMonth() + step);
    }
    this.anchorDate.set(current);
    this.loadShifts();
  }

  goToday(): void {
    const now = new Date();
    this.nowTick.set(now);
    this.anchorDate.set(now);
    this.loadShifts();
  }

  isAgentSelected(agentId: string): boolean {
    const sel = this.selectedAgentIds();
    if (sel === null) return true;
    return sel.has(agentId);
  }

  toggleAgent(agentId: string): void {
    const allIds = this.agents().map(a => a.id);
    const current = this.selectedAgentIds() === null ? new Set(allIds) : new Set(this.selectedAgentIds()!);
    if (current.has(agentId)) {
      current.delete(agentId);
    } else {
      current.add(agentId);
    }
    this.selectedAgentIds.set(current.size === allIds.length ? null : current);
    this.loadShifts();
  }

  toggleAllAgents(): void {
    if (this.allAgentsSelected()) {
      this.selectedAgentIds.set(new Set<string>());
    } else {
      this.selectedAgentIds.set(null);
    }
    this.loadShifts();
  }

  selectSpecialty(spec: string): void {
    if (this.selectedSpecialty() === spec) return;
    this.selectedSpecialty.set(spec);
    this.loadShifts();
  }

  loadShifts(silent = false): void {
    if (!silent) this.loading.set(true);
    this.errorMessage.set(null);

    const { start, end } = getViewRange(this.viewMode(), this.anchorDate());
    const sel = this.selectedAgentIds();
    let agentIdsParam: string[] | 'none' | undefined;
    if (sel !== null) {
      agentIdsParam = sel.size === 0 ? 'none' : Array.from(sel);
    }

    this.shiftService
      .listShifts({
        start,
        end,
        agentIds: agentIdsParam,
        specialty: this.selectedSpecialty()
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          this.shifts.set(res.shifts || []);
          this.kpis.set(
            res.kpis || {
              scheduledShifts: 0,
              activeAgentsNow: 0,
              resolvedTickets: 0,
              activeAlerts: 0
            }
          );
          if (res.agents) {
            this.agents.set(res.agents);
          }
          if (res.specialties && res.specialties.length > 0) {
            this.specialties.set(res.specialties);
          }

          // Mantener sincronizado el turno abierto en detalle si sigue visible
          const currentSelected = this.selectedShift();
          if (this.drawerMode() === 'detail' && currentSelected) {
            const refreshed = (res.shifts || []).find(s => s.id === currentSelected.id);
            if (refreshed) {
              this.selectedShift.set(refreshed);
            }
          }

          this.loading.set(false);
        },
        error: err => {
          this.loading.set(false);
          if (!silent) {
            this.errorMessage.set(err.error?.error || 'Error cargando la agenda de turnos.');
          }
        }
      });
  }

  openCreateDrawer(prefillDate?: string): void {
    if (this.isReadOnly) return;
    this.drawerError.set(null);
    this.confirmDeleteOpen.set(false);
    this.selectedShift.set(null);
    const defaultDate = prefillDate || toDateStr(this.anchorDate());
    const defaultSpec =
      this.selectedSpecialty() !== 'Todos'
        ? this.selectedSpecialty()
        : this.specialties().includes('Sistemas')
          ? 'Sistemas'
          : this.specialties()[0] || 'Sistemas';

    this.createForm.set(this.buildEmptyCreateForm(defaultDate, defaultSpec));
    this.drawerMode.set('create');
  }

  openDetailDrawer(shift: ShiftItem, event?: MouseEvent): void {
    event?.stopPropagation();
    this.drawerError.set(null);
    this.confirmDeleteOpen.set(false);
    this.editScope.set('single');
    this.deleteScope.set('single');
    this.selectedShift.set(shift);
    this.syncEditFormFromShift(shift);
    this.drawerMode.set('detail');

    // Consultar detalle y métricas en vivo desde GET /api/shifts/:id
    this.loadingDetail.set(true);
    this.shiftService
      .getShift(shift.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: liveShift => {
          this.selectedShift.set(liveShift);
          this.syncEditFormFromShift(liveShift);
          this.loadingDetail.set(false);
        },
        error: () => {
          this.loadingDetail.set(false);
        }
      });
  }

  onMonthCellClick(dateStr: string): void {
    this.anchorDate.set(parseDateStr(dateStr));
    if (this.isReadOnly) {
      this.viewMode.set('day');
      this.loadShifts();
      return;
    }
    this.openCreateDrawer(dateStr);
  }

  closeDrawer(): void {
    this.drawerMode.set(null);
    this.selectedShift.set(null);
    this.drawerError.set(null);
    this.confirmDeleteOpen.set(false);
  }

  onCreateAgentChange(agentId: string): void {
    const agent = this.agents().find(a => a.id === agentId);
    const patch: Partial<ShiftFormModel> = { agentId };
    if (agent && agent.specialization && this.specialties().includes(agent.specialization)) {
      patch.specialty = agent.specialization;
    }
    this.patchCreateForm(patch);
  }

  onFormDateChange(mode: 'create' | 'edit', newDate: string): void {
    const target = mode === 'create' ? this.createForm : this.editForm;
    target.update(curr => {
      const next: ShiftFormModel = { ...curr, date: newDate };
      if (newDate && /^\d{4}-\d{2}-\d{2}$/.test(newDate)) {
        const wd = parseDateStr(newDate).getDay();
        if (curr.recurrencePreset === 'weekly' || curr.recurrencePreset === 'none') {
          next.recurrenceDaysOfWeek = [wd];
        }
        if (!curr.recurrenceUntilDate || curr.recurrenceUntilDate < newDate) {
          next.recurrenceUntilDate = addDaysToDateStr(newDate, 28);
        }
      }
      return next;
    });
  }

  onRecurrencePresetChange(mode: 'create' | 'edit', preset: RecurrencePreset): void {
    const target = mode === 'create' ? this.createForm : this.editForm;
    target.update(curr => {
      const wd = parseDateStr(curr.date || toDateStr(new Date())).getDay();
      const until =
        curr.recurrenceUntilDate && curr.recurrenceUntilDate >= curr.date
          ? curr.recurrenceUntilDate
          : addDaysToDateStr(curr.date || toDateStr(new Date()), 28);

      switch (preset) {
        case 'none':
          return { ...curr, recurrencePreset: 'none' };
        case 'daily':
          return {
            ...curr,
            recurrencePreset: 'daily',
            recurrenceFrequency: 'daily',
            recurrenceInterval: 1,
            recurrenceUntilDate: until
          };
        case 'weekdays':
          return {
            ...curr,
            recurrencePreset: 'weekdays',
            recurrenceFrequency: 'weekdays',
            recurrenceInterval: 1,
            recurrenceDaysOfWeek: [1, 2, 3, 4, 5],
            recurrenceUntilDate: until
          };
        case 'weekly':
          return {
            ...curr,
            recurrencePreset: 'weekly',
            recurrenceFrequency: 'weekly',
            recurrenceInterval: 1,
            recurrenceDaysOfWeek: [wd],
            recurrenceUntilDate: until
          };
        case 'monthly':
          return {
            ...curr,
            recurrencePreset: 'monthly',
            recurrenceFrequency: 'monthly',
            recurrenceInterval: 1,
            recurrenceUntilDate: until
          };
        case 'custom': {
          const nextFreq =
            curr.recurrenceFrequency === 'weekdays' ? 'weekly' : curr.recurrenceFrequency || 'weekly';
          const nextDays =
            curr.recurrenceDaysOfWeek.length > 0 ? curr.recurrenceDaysOfWeek : [wd];
          return {
            ...curr,
            recurrencePreset: 'custom',
            recurrenceFrequency: nextFreq,
            recurrenceInterval: Math.max(1, curr.recurrenceInterval || 1),
            recurrenceDaysOfWeek: sortWeekdaysMondayFirst(nextDays),
            recurrenceUntilDate: until
          };
        }
      }
    });
  }

  toggleRecurrenceWeekday(mode: 'create' | 'edit', dayValue: number): void {
    const target = mode === 'create' ? this.createForm : this.editForm;
    target.update(curr => {
      const currentDays = new Set(curr.recurrenceDaysOfWeek);
      if (currentDays.has(dayValue)) {
        if (currentDays.size === 1) return curr; // Siempre conservar al menos un día
        currentDays.delete(dayValue);
      } else {
        currentDays.add(dayValue);
      }
      return {
        ...curr,
        recurrenceDaysOfWeek: sortWeekdaysMondayFirst(Array.from(currentDays))
      };
    });
  }

  isWeekdayChecked(form: ShiftFormModel, dayValue: number): boolean {
    return form.recurrenceDaysOfWeek.includes(dayValue);
  }

  patchCreateForm(patch: Partial<ShiftFormModel>): void {
    this.createForm.update(curr => ({ ...curr, ...patch }));
  }

  patchEditForm(patch: Partial<ShiftFormModel>): void {
    this.editForm.update(curr => ({ ...curr, ...patch }));
  }

  submitCreateShift(event: Event): void {
    event.preventDefault();
    if (this.isReadOnly) return;
    this.drawerError.set(null);

    const form = this.createForm();
    if (!form.agentId) {
      this.drawerError.set('Seleccioná un agente para asignar el turno.');
      return;
    }
    if (calculateDurationHours(form.startTime, form.endTime) <= 0) {
      this.drawerError.set('La hora de fin debe ser posterior a la hora de inicio.');
      return;
    }

    const recurrenceRule = this.buildRecurrenceRuleFromForm(form);
    const preview = computeRecurrencePreview(form.date, recurrenceRule);
    if (preview.error) {
      this.drawerError.set(preview.error);
      return;
    }

    const payload: CreateShiftPayload = {
      agentId: form.agentId,
      date: form.date,
      startTime: form.startTime,
      endTime: form.endTime,
      specialty: form.specialty,
      isRecurring: recurrenceRule !== null,
      recurrence: recurrenceRule,
      internalNotes: form.internalNotes.trim()
    };

    this.saving.set(true);
    this.shiftService
      .createShift(payload)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: created => {
          this.saving.set(false);
          const count = created.createdCount || 1;
          if (count > 1) {
            this.showToast(`Se crearon ${count} turnos recurrentes para ${created.agentName}`);
          } else {
            this.showToast(`Turno creado para ${created.agentName}`);
          }
          this.closeDrawer();
          this.loadShifts();
        },
        error: err => {
          this.saving.set(false);
          this.drawerError.set(err.error?.error || 'No se pudo guardar el turno.');
        }
      });
  }

  submitUpdateShift(): void {
    if (this.isReadOnly) return;
    const current = this.selectedShift();
    if (!current) return;

    this.drawerError.set(null);
    const form = this.editForm();
    if (calculateDurationHours(form.startTime, form.endTime) <= 0) {
      this.drawerError.set('La hora de fin debe ser posterior a la hora de inicio.');
      return;
    }

    const scope: ShiftRecurrenceScope = current.recurrenceGroupId ? this.editScope() : 'single';
    const payload: UpdateShiftPayload = {
      date: form.date,
      startTime: form.startTime,
      endTime: form.endTime,
      specialty: form.specialty,
      scope,
      internalNotes: form.internalNotes.trim()
    };

    if (!current.recurrenceGroupId || scope !== 'single') {
      const recurrenceRule = this.buildRecurrenceRuleFromForm(form);
      if (recurrenceRule) {
        const preview = computeRecurrencePreview(form.date, recurrenceRule);
        if (preview.error) {
          this.drawerError.set(preview.error);
          return;
        }
        payload.isRecurring = true;
        payload.recurrence = recurrenceRule;
      } else {
        payload.isRecurring = false;
        payload.recurrence = { frequency: 'none', interval: 1, endType: 'count', count: 1 };
      }
    }

    this.saving.set(true);
    this.shiftService
      .updateShift(current.id, payload)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: updated => {
          this.saving.set(false);
          this.selectedShift.set(updated);
          this.syncEditFormFromShift(updated);
          const count = updated.updatedCount || 1;
          if (count > 1) {
            this.showToast(`Se actualizaron ${count} turnos de la serie`);
          } else {
            this.showToast('Turno actualizado correctamente');
          }
          this.loadShifts(true);
        },
        error: err => {
          this.saving.set(false);
          this.drawerError.set(err.error?.error || 'No se pudo actualizar el turno.');
        }
      });
  }

  confirmDeleteShift(): void {
    if (this.isReadOnly) return;
    const current = this.selectedShift();
    if (!current) return;

    const scope: ShiftRecurrenceScope = current.recurrenceGroupId ? this.deleteScope() : 'single';
    this.deleting.set(true);
    this.drawerError.set(null);
    this.shiftService
      .deleteShift(current.id, scope)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          this.deleting.set(false);
          const deletedCount = res?.deletedCount || 1;
          if (deletedCount > 1) {
            this.showToast(`Se eliminaron ${deletedCount} turnos de ${current.agentName}`);
          } else {
            this.showToast(`Turno de ${current.agentName} eliminado`);
          }
          this.closeDrawer();
          this.loadShifts();
        },
        error: err => {
          this.deleting.set(false);
          this.confirmDeleteOpen.set(false);
          this.drawerError.set(err.error?.error || 'No se pudo eliminar el turno.');
        }
      });
  }

  private buildRecurrenceRuleFromForm(form: ShiftFormModel): ShiftRecurrenceRule | null {
    if (form.recurrencePreset === 'none') {
      return null;
    }

    const freq: Exclude<ShiftRecurrenceFrequency, 'none'> =
      form.recurrencePreset === 'custom'
        ? form.recurrenceFrequency
        : form.recurrencePreset;

    const interval =
      form.recurrencePreset === 'custom'
        ? Math.max(1, Math.min(12, Math.floor(Number(form.recurrenceInterval) || 1)))
        : 1;

    const rule: ShiftRecurrenceRule = {
      frequency: freq,
      interval,
      endType: form.recurrenceEndType
    };

    if (freq === 'weekdays') {
      rule.daysOfWeek = [1, 2, 3, 4, 5];
    } else if (freq === 'weekly') {
      const wd = parseDateStr(form.date || toDateStr(new Date())).getDay();
      rule.daysOfWeek =
        form.recurrencePreset === 'custom'
          ? sortWeekdaysMondayFirst(
              form.recurrenceDaysOfWeek.length > 0 ? form.recurrenceDaysOfWeek : [wd]
            )
          : [wd];
    }

    if (form.recurrenceEndType === 'until') {
      rule.untilDate = form.recurrenceUntilDate;
    } else {
      rule.count = Math.floor(Number(form.recurrenceCount) || 0);
    }

    return rule;
  }

  private detectPresetFromRule(rule: ShiftRecurrenceRule | null | undefined, dateStr: string): RecurrencePreset {
    if (!rule || rule.frequency === 'none') return 'none';
    const interval = rule.interval || 1;
    if (rule.frequency === 'daily' && interval === 1) return 'daily';
    if (rule.frequency === 'weekdays' && interval === 1) return 'weekdays';
    if (rule.frequency === 'monthly' && interval === 1) return 'monthly';
    if (rule.frequency === 'weekly' && interval === 1) {
      const wd = parseDateStr(dateStr || toDateStr(new Date())).getDay();
      const days = sortWeekdaysMondayFirst(rule.daysOfWeek || [wd]);
      if (days.length === 1 && days[0] === wd) {
        return 'weekly';
      }
      if (days.length === 5 && days.join(',') === '1,2,3,4,5') {
        return 'weekdays';
      }
    }
    return 'custom';
  }

  private syncEditFormFromShift(shift: ShiftItem): void {
    const wd = parseDateStr(shift.date || toDateStr(new Date())).getDay();
    const rule = shift.recurrenceRule;
    const preset = this.detectPresetFromRule(rule, shift.date);
    const freq: Exclude<ShiftRecurrenceFrequency, 'none'> =
      rule && rule.frequency !== 'none' ? rule.frequency : 'weekly';

    this.editForm.set({
      agentId: shift.agentId,
      date: shift.date,
      startTime: shift.startTime,
      endTime: shift.endTime,
      specialty: shift.specialty,
      recurrencePreset: preset,
      recurrenceFrequency: freq === 'weekdays' && preset === 'custom' ? 'weekly' : freq,
      recurrenceInterval: rule?.interval && rule.interval > 0 ? rule.interval : 1,
      recurrenceDaysOfWeek:
        rule?.daysOfWeek && rule.daysOfWeek.length > 0
          ? sortWeekdaysMondayFirst(rule.daysOfWeek)
          : [wd],
      recurrenceEndType: rule?.endType || 'until',
      recurrenceUntilDate: rule?.untilDate || addDaysToDateStr(shift.date, 28),
      recurrenceCount: rule?.count && rule.count > 0 ? rule.count : 10,
      internalNotes: shift.internalNotes || ''
    });
  }

  private buildEmptyCreateForm(dateStr?: string, specialty = 'Sistemas'): ShiftFormModel {
    const baseDate = dateStr || toDateStr(new Date());
    const wd = parseDateStr(baseDate).getDay();
    return {
      agentId: '',
      date: baseDate,
      startTime: '08:00',
      endTime: '14:00',
      specialty,
      recurrencePreset: 'none',
      recurrenceFrequency: 'weekly',
      recurrenceInterval: 1,
      recurrenceDaysOfWeek: [wd],
      recurrenceEndType: 'until',
      recurrenceUntilDate: addDaysToDateStr(baseDate, 28),
      recurrenceCount: 10,
      internalNotes: ''
    };
  }

  private showToast(msg: string, isError = false): void {
    this.feedbackToast.set(msg);
    this.feedbackToastError.set(isError);
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
    }
    this.toastTimer = setTimeout(() => {
      this.feedbackToast.set(null);
    }, 3500);
  }
}
