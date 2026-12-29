import { ShiftItem, ShiftRecurrenceRule } from '../../../../core/services/shift.service';

export type CalendarViewMode = 'day' | 'week' | 'month';

export interface CalendarDayColumn {
  dateStr: string; // YYYY-MM-DD
  weekdayShort: string; // LUN, MAR, MIÉ...
  dayNumber: number;
  isToday: boolean;
  isCurrentMonth: boolean;
}

export interface PositionedShift {
  shift: ShiftItem;
  topPx: number;
  heightPx: number;
  leftPercent: number;
  widthPercent: number;
  compact: boolean;
}

const MONTHS_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre'
];

const WEEKDAYS_UPPER_ES = ['LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB', 'DOM'];

export const MONTH_WEEKDAY_HEADERS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

export const TIME_OPTIONS: string[] = Array.from({ length: 48 }, (_, idx) => {
  const h = Math.floor(idx / 2);
  const m = (idx % 2) * 30;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
});

export function toDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseDateStr(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function formatDisplayDateDDMMYYYY(dateStr: string): string {
  if (!dateStr || !dateStr.includes('-')) return '';
  const [y, m, d] = dateStr.split('-');
  return `${d}/${m}/${y}`;
}

export function getMondayOfWeek(anchor: Date): Date {
  const d = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate());
  const jsDay = d.getDay(); // 0=Sun .. 6=Sat
  const diff = jsDay === 0 ? -6 : 1 - jsDay;
  d.setDate(d.getDate() + diff);
  return d;
}

export function getViewRange(mode: CalendarViewMode, anchor: Date): { start: string; end: string } {
  if (mode === 'day') {
    const s = toDateStr(anchor);
    return { start: s, end: s };
  }
  if (mode === 'week') {
    const monday = getMondayOfWeek(anchor);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    return { start: toDateStr(monday), end: toDateStr(sunday) };
  }
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
  return { start: toDateStr(first), end: toDateStr(last) };
}

export function getDateRangeLabel(mode: CalendarViewMode, anchor: Date): string {
  if (mode === 'day') {
    return `${anchor.getDate()} ${MONTHS_ES[anchor.getMonth()]} ${anchor.getFullYear()}`;
  }
  if (mode === 'month') {
    return `${MONTHS_ES[anchor.getMonth()]} ${anchor.getFullYear()}`;
  }
  const monday = getMondayOfWeek(anchor);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);

  if (monday.getMonth() === sunday.getMonth() && monday.getFullYear() === sunday.getFullYear()) {
    return `${monday.getDate()} – ${sunday.getDate()} ${MONTHS_ES[sunday.getMonth()]} ${sunday.getFullYear()}`;
  }
  if (monday.getFullYear() === sunday.getFullYear()) {
    return `${monday.getDate()} ${MONTHS_ES[monday.getMonth()]} – ${sunday.getDate()} ${MONTHS_ES[sunday.getMonth()]} ${sunday.getFullYear()}`;
  }
  return `${monday.getDate()} ${MONTHS_ES[monday.getMonth()]} ${monday.getFullYear()} – ${sunday.getDate()} ${MONTHS_ES[sunday.getMonth()]} ${sunday.getFullYear()}`;
}

export function buildWeekColumns(anchor: Date, todayStr: string): CalendarDayColumn[] {
  const monday = getMondayOfWeek(anchor);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    const ds = toDateStr(d);
    return {
      dateStr: ds,
      weekdayShort: WEEKDAYS_UPPER_ES[i],
      dayNumber: d.getDate(),
      isToday: ds === todayStr,
      isCurrentMonth: true
    };
  });
}

export function buildDayColumn(anchor: Date, todayStr: string): CalendarDayColumn {
  const ds = toDateStr(anchor);
  const jsDay = anchor.getDay();
  const idx = jsDay === 0 ? 6 : jsDay - 1;
  return {
    dateStr: ds,
    weekdayShort: WEEKDAYS_UPPER_ES[idx],
    dayNumber: anchor.getDate(),
    isToday: ds === todayStr,
    isCurrentMonth: true
  };
}

export function buildMonthCells(anchor: Date, todayStr: string): (CalendarDayColumn | null)[] {
  const year = anchor.getFullYear();
  const month = anchor.getMonth();
  const firstOfMonth = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const firstJsDay = firstOfMonth.getDay(); // 0=Sun..6=Sat
  const leadingEmpty = firstJsDay === 0 ? 6 : firstJsDay - 1;

  const cells: (CalendarDayColumn | null)[] = [];
  for (let i = 0; i < leadingEmpty; i++) {
    cells.push(null);
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const d = new Date(year, month, day);
    const ds = toDateStr(d);
    const jsDay = d.getDay();
    const idx = jsDay === 0 ? 6 : jsDay - 1;
    cells.push({
      dateStr: ds,
      weekdayShort: WEEKDAYS_UPPER_ES[idx],
      dayNumber: day,
      isToday: ds === todayStr,
      isCurrentMonth: true
    });
  }

  // Completar fila final hasta múltiplo de 7
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }
  return cells;
}

export function parseTimeToMinutes(hhmm: string): number {
  const [h, m] = (hhmm || '00:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function calculateDurationHours(startTime: string, endTime: string): number {
  const diff = parseTimeToMinutes(endTime) - parseTimeToMinutes(startTime);
  if (diff <= 0) return 0;
  return Math.round((diff / 60) * 100) / 100;
}

export function formatDurationHours(hours: number): string {
  if (!hours || hours <= 0) return '0 hs';
  return Number.isInteger(hours) ? `${hours} hs` : `${String(hours).replace('.', ',')} hs`;
}

export function computeHourBounds(shifts: ShiftItem[]): { startHour: number; endHour: number } {
  let startHour = 7;
  let endHour = 21;
  for (const s of shifts) {
    const sMin = parseTimeToMinutes(s.startTime);
    const eMin = parseTimeToMinutes(s.endTime);
    const sH = Math.floor(sMin / 60);
    const eH = Math.ceil(eMin / 60);
    if (sH < startHour) startHour = sH;
    if (eH > endHour) endHour = eH;
  }
  return {
    startHour: Math.max(0, startHour),
    endHour: Math.min(24, Math.max(startHour + 1, endHour))
  };
}

// Distribuye turnos superpuestos en carriles contiguos sin tapar información ni métricas
export function computeDayShiftLayout(
  shifts: ShiftItem[],
  startHour: number,
  hourHeightPx: number
): PositionedShift[] {
  if (!shifts.length) return [];

  const sorted = [...shifts].sort((a, b) => {
    const diffStart = parseTimeToMinutes(a.startTime) - parseTimeToMinutes(b.startTime);
    if (diffStart !== 0) return diffStart;
    return parseTimeToMinutes(b.endTime) - parseTimeToMinutes(a.endTime);
  });

  // Agrupar en clusters de turnos que se solapan directa o transitivamente
  const clusters: ShiftItem[][] = [];
  let currentCluster: ShiftItem[] = [];
  let clusterEnd = -1;

  for (const sh of sorted) {
    const sMin = parseTimeToMinutes(sh.startTime);
    const eMin = parseTimeToMinutes(sh.endTime);
    if (currentCluster.length === 0 || sMin < clusterEnd) {
      currentCluster.push(sh);
      clusterEnd = Math.max(clusterEnd, eMin);
    } else {
      clusters.push(currentCluster);
      currentCluster = [sh];
      clusterEnd = eMin;
    }
  }
  if (currentCluster.length > 0) {
    clusters.push(currentCluster);
  }

  const result: PositionedShift[] = [];
  const startAxisMin = startHour * 60;

  for (const cluster of clusters) {
    const laneEnds: number[] = [];
    const assignments: { shift: ShiftItem; lane: number }[] = [];

    for (const sh of cluster) {
      const sMin = parseTimeToMinutes(sh.startTime);
      const eMin = parseTimeToMinutes(sh.endTime);
      let assignedLane = -1;
      for (let l = 0; l < laneEnds.length; l++) {
        if (laneEnds[l] <= sMin) {
          assignedLane = l;
          laneEnds[l] = eMin;
          break;
        }
      }
      if (assignedLane === -1) {
        assignedLane = laneEnds.length;
        laneEnds.push(eMin);
      }
      assignments.push({ shift: sh, lane: assignedLane });
    }

    const totalLanes = Math.max(1, laneEnds.length);
    const laneWidth = 100 / totalLanes;

    for (const item of assignments) {
      const sMin = parseTimeToMinutes(item.shift.startTime);
      const eMin = parseTimeToMinutes(item.shift.endTime);
      const topPx = ((sMin - startAxisMin) / 60) * hourHeightPx;
      const rawHeight = ((eMin - sMin) / 60) * hourHeightPx;
      const heightPx = Math.max(44, rawHeight - 3);

      result.push({
        shift: item.shift,
        topPx: Math.max(0, topPx + 1),
        heightPx,
        leftPercent: item.lane * laneWidth,
        widthPercent: laneWidth,
        compact: heightPx < 105 || totalLanes >= 3
      });
    }
  }

  return result;
}

export function formatRelativeActionTime(iso: string | null | undefined): string {
  if (!iso) return 'Sin acciones registradas en este turno';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return 'Sin acciones registradas en este turno';

  const diffMs = Date.now() - ts;
  if (diffMs < 0) {
    return 'Última acción: recién';
  }
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Última acción: hace menos de 1 minuto';
  if (mins === 1) return 'Última acción: hace 1 minuto';
  if (mins < 60) return `Última acción: hace ${mins} minutos`;

  const hours = Math.floor(mins / 60);
  if (hours === 1) return 'Última acción: hace 1 hora';
  if (hours < 24) return `Última acción: hace ${hours} horas`;

  const days = Math.floor(hours / 24);
  if (days === 1) return 'Última acción: hace 1 día';
  return `Última acción: hace ${days} días`;
}

export function getAgentInitial(name: string): string {
  const clean = (name || '').trim();
  return clean ? clean[0].toUpperCase() : 'A';
}

export interface WeekdayOption {
  value: number; // 0=Dom .. 6=Sáb
  letter: string;
  short: string;
  full: string;
}

export const RECURRENCE_WEEKDAYS: WeekdayOption[] = [
  { value: 1, letter: 'L', short: 'lun', full: 'lunes' },
  { value: 2, letter: 'M', short: 'mar', full: 'martes' },
  { value: 3, letter: 'X', short: 'mié', full: 'miércoles' },
  { value: 4, letter: 'J', short: 'jue', full: 'jueves' },
  { value: 5, letter: 'V', short: 'vie', full: 'viernes' },
  { value: 6, letter: 'S', short: 'sáb', full: 'sábado' },
  { value: 0, letter: 'D', short: 'dom', full: 'domingo' }
];

export const MAX_RECURRENCE_OCCURRENCES = 180;
export const MAX_RECURRENCE_HORIZON_DAYS = 366;

export function addDaysToDateStr(dateStr: string, days: number): string {
  if (!dateStr || !dateStr.includes('-')) return '';
  const d = parseDateStr(dateStr);
  d.setDate(d.getDate() + days);
  return toDateStr(d);
}

export function getWeekdayInfo(dateStr: string): WeekdayOption {
  const d = parseDateStr(dateStr || toDateStr(new Date()));
  const wd = d.getDay();
  return RECURRENCE_WEEKDAYS.find(item => item.value === wd) || RECURRENCE_WEEKDAYS[0];
}

export function getDayOfMonth(dateStr: string): number {
  if (!dateStr || !dateStr.includes('-')) return new Date().getDate();
  return parseDateStr(dateStr).getDate();
}

export function sortWeekdaysMondayFirst(days: number[]): number[] {
  const unique = Array.from(new Set(days.filter(d => d >= 0 && d <= 6)));
  const rank = (d: number) => (d === 0 ? 7 : d);
  return unique.sort((a, b) => rank(a) - rank(b));
}

export interface RecurrencePreviewResult {
  dates: string[];
  error: string | null;
}

export function computeRecurrencePreview(
  startDateStr: string,
  rule: ShiftRecurrenceRule | null | undefined
): RecurrencePreviewResult {
  if (!startDateStr || !/^\d{4}-\d{2}-\d{2}$/.test(startDateStr)) {
    return { dates: [], error: 'Seleccioná una fecha de inicio válida.' };
  }
  if (!rule || rule.frequency === 'none') {
    return { dates: [startDateStr], error: null };
  }

  const startDate = parseDateStr(startDateStr);
  const interval = Math.max(1, Math.floor(Number(rule.interval) || 1));
  if (interval > 12) {
    return { dates: [], error: 'El intervalo de repetición no puede superar 12.' };
  }

  let untilDate: Date | null = null;
  const count = Math.floor(Number(rule.count) || 0);

  if (rule.endType === 'until') {
    if (!rule.untilDate || !/^\d{4}-\d{2}-\d{2}$/.test(rule.untilDate)) {
      return { dates: [], error: 'Seleccioná una fecha de finalización válida.' };
    }
    untilDate = parseDateStr(rule.untilDate);
    if (untilDate.getTime() < startDate.getTime()) {
      return {
        dates: [],
        error: 'La fecha de finalización debe ser igual o posterior a la fecha de inicio.'
      };
    }
    const maxUntil = new Date(startDate);
    maxUntil.setDate(maxUntil.getDate() + MAX_RECURRENCE_HORIZON_DAYS);
    if (untilDate.getTime() > maxUntil.getTime()) {
      return {
        dates: [],
        error: 'La recurrencia no puede superar 1 año desde la fecha de inicio.'
      };
    }
  } else {
    if (count < 1 || count > MAX_RECURRENCE_OCCURRENCES) {
      return {
        dates: [],
        error: `La cantidad de turnos debe estar entre 1 y ${MAX_RECURRENCE_OCCURRENCES}.`
      };
    }
  }

  const dates: string[] = [];
  const pushDate = (d: Date): string | null => {
    if (dates.length >= MAX_RECURRENCE_OCCURRENCES) {
      return `No se pueden programar más de ${MAX_RECURRENCE_OCCURRENCES} turnos recurrentes a la vez.`;
    }
    dates.push(toDateStr(d));
    return null;
  };

  if (rule.frequency === 'daily') {
    for (let k = 0; k <= MAX_RECURRENCE_HORIZON_DAYS; k++) {
      const d = new Date(startDate);
      d.setDate(startDate.getDate() + k * interval);
      if (untilDate && d.getTime() > untilDate.getTime()) break;
      const err = pushDate(d);
      if (err) return { dates: [], error: err };
      if (rule.endType === 'count' && dates.length >= count) break;
    }
  } else if (rule.frequency === 'weekdays') {
    for (let k = 0; k <= MAX_RECURRENCE_HORIZON_DAYS * 2; k++) {
      const d = new Date(startDate);
      d.setDate(startDate.getDate() + k);
      if (untilDate && d.getTime() > untilDate.getTime()) break;
      const wd = d.getDay();
      if (wd >= 1 && wd <= 5) {
        const err = pushDate(d);
        if (err) return { dates: [], error: err };
        if (rule.endType === 'count' && dates.length >= count) break;
      }
    }
  } else if (rule.frequency === 'weekly') {
    const days = sortWeekdaysMondayFirst(
      rule.daysOfWeek && rule.daysOfWeek.length > 0 ? rule.daysOfWeek : [startDate.getDay()]
    );
    const daySet = new Set(days);
    const monday = getMondayOfWeek(startDate);

    for (let w = 0; w < 520; w += interval) {
      const weekStart = new Date(monday);
      weekStart.setDate(monday.getDate() + w * 7);
      if (untilDate && weekStart.getTime() > untilDate.getTime()) break;

      let stop = false;
      for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
        const d = new Date(weekStart);
        d.setDate(weekStart.getDate() + dayOffset);
        if (d.getTime() < startDate.getTime()) continue;
        if (untilDate && d.getTime() > untilDate.getTime()) {
          stop = true;
          break;
        }
        if (daySet.has(d.getDay())) {
          const err = pushDate(d);
          if (err) return { dates: [], error: err };
          if (rule.endType === 'count' && dates.length >= count) {
            stop = true;
            break;
          }
        }
      }
      if (stop) break;
    }
  } else if (rule.frequency === 'monthly') {
    const startY = startDate.getFullYear();
    const startM = startDate.getMonth();
    const targetDay = startDate.getDate();

    for (let k = 0; k <= MAX_RECURRENCE_OCCURRENCES; k++) {
      const totalMonths = startM + k * interval;
      const y = startY + Math.floor(totalMonths / 12);
      const m = totalMonths % 12;
      const lastDay = new Date(y, m + 1, 0).getDate();
      const d = new Date(y, m, Math.min(targetDay, lastDay));
      if (untilDate && d.getTime() > untilDate.getTime()) break;
      const err = pushDate(d);
      if (err) return { dates: [], error: err };
      if (rule.endType === 'count' && dates.length >= count) break;
    }
  }

  if (dates.length === 0) {
    return { dates: [], error: 'La configuración de recurrencia no generó ninguna fecha válida.' };
  }

  return { dates, error: null };
}

export function formatRecurrenceRuleSummary(
  rule: ShiftRecurrenceRule | null | undefined,
  fallbackDate?: string
): string {
  if (!rule || rule.frequency === 'none') return 'No se repite';

  const interval = Math.max(1, Number(rule.interval) || 1);
  let base = '';

  if (rule.frequency === 'daily') {
    base = interval === 1 ? 'Todos los días' : `Cada ${interval} días`;
  } else if (rule.frequency === 'weekdays') {
    base = 'Todos los días hábiles (lun a vie)';
  } else if (rule.frequency === 'weekly') {
    const days = sortWeekdaysMondayFirst(
      rule.daysOfWeek && rule.daysOfWeek.length > 0
        ? rule.daysOfWeek
        : fallbackDate
          ? [parseDateStr(fallbackDate).getDay()]
          : []
    );
    const dayLabels = days
      .map(d => RECURRENCE_WEEKDAYS.find(w => w.value === d)?.short)
      .filter((v): v is string => !!v);
    const prefix = interval === 1 ? 'Cada semana' : `Cada ${interval} semanas`;
    base = dayLabels.length > 0 ? `${prefix} (${dayLabels.join(', ')})` : prefix;
  } else if (rule.frequency === 'monthly') {
    const dayNum = fallbackDate ? getDayOfMonth(fallbackDate) : null;
    const prefix = interval === 1 ? 'Todos los meses' : `Cada ${interval} meses`;
    base = dayNum ? `${prefix} el día ${dayNum}` : prefix;
  }

  if (rule.endType === 'until' && rule.untilDate) {
    return `${base} · hasta ${formatDisplayDateDDMMYYYY(rule.untilDate)}`;
  }
  if (rule.endType === 'count' && rule.count) {
    return `${base} · ${rule.count} ${rule.count === 1 ? 'turno' : 'turnos'}`;
  }
  return base;
}
