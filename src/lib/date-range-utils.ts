export type CustomRangePresetId =
  | 'today'
  | 'yesterday'
  | 'last7d'
  | 'thisWeek'
  | 'thisMonth'
  | 'lastMonth';

export interface CalendarDayCell {
  ymd: string;
  day: number;
  inMonth: boolean;
  isToday: boolean;
  isFuture: boolean;
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

export function toLocalYmd(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseLocalYmd(
  ymd: string
): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

export function buildLocalDate(ymd: string, hour: number, minute: number): Date | null {
  const parsed = parseLocalYmd(ymd);
  if (!parsed) return null;
  const h = Math.min(23, Math.max(0, Math.trunc(hour)));
  const min = Math.min(59, Math.max(0, Math.trunc(minute)));
  const dt = new Date(parsed.year, parsed.month - 1, parsed.day, h, min, 0, 0);
  if (
    dt.getFullYear() !== parsed.year ||
    dt.getMonth() !== parsed.month - 1 ||
    dt.getDate() !== parsed.day
  ) {
    return null;
  }
  return dt;
}

/**
 * Construit une grille calendrier de 42 jours (6 semaines × 7 jours, début lundi)
 * pour un mois donné (monthIndex 0..11).
 */
export function buildCalendarMonthGrid(
  year: number,
  monthIndex: number,
  todayYmd: string
): CalendarDayCell[] {
  const firstOfMonth = new Date(year, monthIndex, 1);
  // 0 = lundi ... 6 = dimanche
  const startWeekday = (firstOfMonth.getDay() + 6) % 7;
  const gridStart = new Date(year, monthIndex, 1 - startWeekday);

  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < 42; i++) {
    const dt = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    const ymd = toLocalYmd(dt);
    cells.push({
      ymd,
      day: dt.getDate(),
      inMonth: dt.getMonth() === monthIndex && dt.getFullYear() === year,
      isToday: ymd === todayYmd,
      isFuture: ymd > todayYmd,
    });
  }
  return cells;
}

export function computeQuickRangePreset(
  preset: CustomRangePresetId,
  now: Date = new Date()
): { from: Date; to: Date } {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();

  if (preset === 'today') {
    return {
      from: new Date(y, m, d, 0, 0, 0, 0),
      to: new Date(now.getTime()),
    };
  }
  if (preset === 'yesterday') {
    return {
      from: new Date(y, m, d - 1, 0, 0, 0, 0),
      to: new Date(y, m, d - 1, 23, 59, 0, 0),
    };
  }
  if (preset === 'thisWeek') {
    const weekdayMon = (now.getDay() + 6) % 7;
    return {
      from: new Date(y, m, d - weekdayMon, 0, 0, 0, 0),
      to: new Date(now.getTime()),
    };
  }
  if (preset === 'thisMonth') {
    return {
      from: new Date(y, m, 1, 0, 0, 0, 0),
      to: new Date(now.getTime()),
    };
  }
  if (preset === 'lastMonth') {
    return {
      from: new Date(y, m - 1, 1, 0, 0, 0, 0),
      to: new Date(y, m, 0, 23, 59, 0, 0),
    };
  }
  // last7d
  return {
    from: new Date(now.getTime() - 7 * 24 * 3_600_000),
    to: new Date(now.getTime()),
  };
}

function isFullDayBounds(from: Date, to: Date): boolean {
  return (
    from.getHours() === 0 &&
    from.getMinutes() === 0 &&
    to.getHours() === 23 &&
    to.getMinutes() === 59
  );
}

/**
 * Décale une plage personnalisée vers le passé (-1) ou le futur (+1).
 * Conserve les journées pleines (00:00 -> 23:59) lorsque c'est le cas,
 * et borne l'avance à `now`.
 */
export function shiftCustomRange(
  from: Date,
  to: Date,
  direction: -1 | 1,
  now: Date = new Date()
): { from: Date; to: Date } {
  if (isFullDayBounds(from, to)) {
    const startDay = new Date(from.getFullYear(), from.getMonth(), from.getDate());
    const endDay = new Date(to.getFullYear(), to.getMonth(), to.getDate());
    const spanDays = Math.max(1, Math.round((endDay.getTime() - startDay.getTime()) / 86_400_000) + 1);
    const deltaDays = direction * spanDays;

    const nextFrom = new Date(
      from.getFullYear(),
      from.getMonth(),
      from.getDate() + deltaDays,
      0,
      0,
      0,
      0
    );
    const nextTo = new Date(
      to.getFullYear(),
      to.getMonth(),
      to.getDate() + deltaDays,
      23,
      59,
      0,
      0
    );

    if (direction === 1 && nextTo.getTime() > now.getTime()) {
      const todayEnd = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        23,
        59,
        0,
        0
      );
      const clampedFrom = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() - (spanDays - 1),
        0,
        0,
        0,
        0
      );
      return { from: clampedFrom, to: todayEnd };
    }
    return { from: nextFrom, to: nextTo };
  }

  const durationMs = Math.max(3_600_000, to.getTime() - from.getTime());
  if (direction === -1) {
    return {
      from: new Date(from.getTime() - durationMs),
      to: new Date(to.getTime() - durationMs),
    };
  }

  const nextToMs = Math.min(now.getTime(), to.getTime() + durationMs);
  return {
    from: new Date(nextToMs - durationMs),
    to: new Date(nextToMs),
  };
}

export function canShiftCustomRangeForward(to: Date, now: Date = new Date()): boolean {
  return to.getTime() < now.getTime() - 60_000;
}

export function formatDurationBadge(
  from: Date,
  to: Date,
  units: { d: string; h: string; m: string }
): string {
  const diffMin = Math.max(0, Math.round((to.getTime() - from.getTime()) / 60_000));
  const days = Math.floor(diffMin / 1440);
  const hours = Math.floor((diffMin % 1440) / 60);
  const mins = diffMin % 60;
  // Normalise 23h59 sur N jours complets -> (N+1)j
  if (hours === 23 && mins >= 58) {
    return `${days + 1}${units.d}`;
  }
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}${units.d}`);
  if (hours > 0) parts.push(`${hours}${units.h}`);
  if (days === 0 && mins > 0) parts.push(`${mins}${units.m}`);
  return parts.length > 0 ? parts.join(' ') : `0${units.m}`;
}

export function formatCompactRangeLabel(
  from: Date,
  to: Date,
  intlLocale: string
): string {
  const sameDay = toLocalYmd(from) === toLocalYmd(to);
  const fullDay = isFullDayBounds(from, to);
  const dateFmt = new Intl.DateTimeFormat(intlLocale, {
    day: 'numeric',
    month: 'short',
  });
  const timeFmt = new Intl.DateTimeFormat(intlLocale, {
    hour: '2-digit',
    minute: '2-digit',
  });

  if (sameDay) {
    if (fullDay) return dateFmt.format(from);
    return `${dateFmt.format(from)} ${timeFmt.format(from)}–${timeFmt.format(to)}`;
  }
  if (fullDay) {
    return `${dateFmt.format(from)} → ${dateFmt.format(to)}`;
  }
  return `${dateFmt.format(from)} ${timeFmt.format(from)} → ${dateFmt.format(to)} ${timeFmt.format(to)}`;
}
