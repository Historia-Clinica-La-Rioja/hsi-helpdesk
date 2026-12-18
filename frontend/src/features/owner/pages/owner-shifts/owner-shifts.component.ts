import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { interval } from 'rxjs';
import {
  CreateShiftPayload,
  ShiftAgentOption,
  ShiftItem,
  ShiftKPIs,
  ShiftService
} from '../../../../core/services/shift.service';
import {
  CalendarViewMode,
  MONTH_WEEKDAY_HEADERS,
  PositionedShift,
  TIME_OPTIONS,
  buildDayColumn,
  buildMonthCells,
  buildWeekColumns,
  calculateDurationHours,
  computeDayShiftLayout,
  computeHourBounds,
  formatDisplayDateDDMMYYYY,
  formatDurationHours,
  formatRelativeActionTime,
  getAgentInitial,
  getDateRangeLabel,
  getViewRange,
  parseDateStr,
  toDateStr
} from './shift-calendar.utils';

interface ShiftFormModel {
  agentId: string;
  date: string;
  startTime: string;
  endTime: string;
  specialty: string;
  isRecurring: boolean;
  internalNotes: string;
  notifyOnStart: boolean;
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
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);

  readonly isReadOnly = Boolean(this.route.snapshot.data['readOnly']);
  readonly HOUR_HEIGHT_PX = 64;
  readonly MONTH_WEEKDAY_HEADERS = MONTH_WEEKDAY_HEADERS;
  readonly TIME_OPTIONS = TIME_OPTIONS;
  readonly formatDisplayDateDDMMYYYY = formatDisplayDateDDMMYYYY;
  readonly formatDurationHours = formatDurationHours;
  readonly formatRelativeActionTime = formatRelativeActionTime;
  readonly getAgentInitial = getAgentInitial;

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
  drawerMode = signal<'create' | 'detail' | null>(null);
  selectedShift = signal<ShiftItem | null>(null);
  confirmDeleteOpen = signal(false);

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

    this.createForm.set({
      agentId: '',
      date: defaultDate,
      startTime: '08:00',
      endTime: '14:00',
      specialty: defaultSpec,
      isRecurring: false,
      internalNotes: '',
      notifyOnStart: true
    });
    this.drawerMode.set('create');
  }

  openDetailDrawer(shift: ShiftItem, event?: MouseEvent): void {
    event?.stopPropagation();
    this.drawerError.set(null);
    this.confirmDeleteOpen.set(false);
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

    const payload: CreateShiftPayload = {
      agentId: form.agentId,
      date: form.date,
      startTime: form.startTime,
      endTime: form.endTime,
      specialty: form.specialty,
      isRecurring: form.isRecurring,
      internalNotes: form.internalNotes.trim(),
      notifyOnStart: form.notifyOnStart
    };

    this.saving.set(true);
    this.shiftService
      .createShift(payload)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: created => {
          this.saving.set(false);
          this.showToast(`Turno creado para ${created.agentName}`);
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

    this.saving.set(true);
    this.shiftService
      .updateShift(current.id, {
        date: form.date,
        startTime: form.startTime,
        endTime: form.endTime,
        specialty: form.specialty,
        isRecurring: form.isRecurring,
        internalNotes: form.internalNotes.trim(),
        notifyOnStart: form.notifyOnStart
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: updated => {
          this.saving.set(false);
          this.selectedShift.set(updated);
          this.syncEditFormFromShift(updated);
          this.showToast('Turno actualizado correctamente');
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

    this.deleting.set(true);
    this.drawerError.set(null);
    this.shiftService
      .deleteShift(current.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.deleting.set(false);
          this.showToast(`Turno de ${current.agentName} eliminado`);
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

  private syncEditFormFromShift(shift: ShiftItem): void {
    this.editForm.set({
      agentId: shift.agentId,
      date: shift.date,
      startTime: shift.startTime,
      endTime: shift.endTime,
      specialty: shift.specialty,
      isRecurring: shift.isRecurring,
      internalNotes: shift.internalNotes || '',
      notifyOnStart: shift.notifyOnStart
    });
  }

  private buildEmptyCreateForm(): ShiftFormModel {
    return {
      agentId: '',
      date: toDateStr(new Date()),
      startTime: '08:00',
      endTime: '14:00',
      specialty: 'Sistemas',
      isRecurring: false,
      internalNotes: '',
      notifyOnStart: true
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
