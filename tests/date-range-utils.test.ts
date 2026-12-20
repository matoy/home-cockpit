import { describe, expect, it } from 'vitest';
import {
  buildCalendarMonthGrid,
  buildLocalDate,
  canShiftCustomRangeForward,
  computeQuickRangePreset,
  formatCompactRangeLabel,
  formatDurationBadge,
  parseLocalYmd,
  shiftCustomRange,
  toLocalYmd,
} from '@/lib/date-range-utils';

describe('date-range-utils for custom timeline picker', () => {
  it('builds a Monday-first 42-day calendar month grid with today and future flags', () => {
    // Novembre 2026 commence un dimanche (1er nov 2026) -> la grille démarre le lundi 26 oct 2026
    const cells = buildCalendarMonthGrid(2026, 10, '2026-11-28');
    expect(cells).toHaveLength(42);
    expect(cells[0].ymd).toBe('2026-10-26');
    expect(cells[0].inMonth).toBe(false);

    const firstNov = cells.find((c) => c.ymd === '2026-11-01');
    expect(firstNov?.inMonth).toBe(true);
    expect(firstNov?.isFuture).toBe(false);

    const today = cells.find((c) => c.ymd === '2026-11-28');
    expect(today?.isToday).toBe(true);
    expect(today?.isFuture).toBe(false);

    const futureDay = cells.find((c) => c.ymd === '2026-11-29');
    expect(futureDay?.isFuture).toBe(true);
  });

  it('computes all 6 quick range presets cleanly', () => {
    const now = new Date(2026, 10, 28, 15, 30, 0, 0); // Samedi 28 nov 2026 15:30

    const today = computeQuickRangePreset('today', now);
    expect(toLocalYmd(today.from)).toBe('2026-11-28');
    expect(today.from.getHours()).toBe(0);
    expect(today.to.getTime()).toBe(now.getTime());

    const yesterday = computeQuickRangePreset('yesterday', now);
    expect(toLocalYmd(yesterday.from)).toBe('2026-11-27');
    expect(toLocalYmd(yesterday.to)).toBe('2026-11-27');
    expect(yesterday.to.getHours()).toBe(23);
    expect(yesterday.to.getMinutes()).toBe(59);

    const thisWeek = computeQuickRangePreset('thisWeek', now);
    expect(toLocalYmd(thisWeek.from)).toBe('2026-11-23'); // Lundi de cette semaine
    expect(thisWeek.to.getTime()).toBe(now.getTime());

    const thisMonth = computeQuickRangePreset('thisMonth', now);
    expect(toLocalYmd(thisMonth.from)).toBe('2026-11-01');

    const lastMonth = computeQuickRangePreset('lastMonth', now);
    expect(toLocalYmd(lastMonth.from)).toBe('2026-10-01');
    expect(toLocalYmd(lastMonth.to)).toBe('2026-10-31');
    expect(lastMonth.to.getHours()).toBe(23);
    expect(lastMonth.to.getMinutes()).toBe(59);

    const last7d = computeQuickRangePreset('last7d', now);
    expect(last7d.to.getTime() - last7d.from.getTime()).toBe(7 * 24 * 3_600_000);
  });

  it('shifts full-day and partial-day custom ranges and clamps forward shifting to now', () => {
    const now = new Date(2026, 10, 28, 15, 0, 0, 0);
    const fromFull = buildLocalDate('2026-11-24', 0, 0)!;
    const toFull = buildLocalDate('2026-11-26', 23, 59)!; // 3 jours complets

    const back = shiftCustomRange(fromFull, toFull, -1, now);
    expect(toLocalYmd(back.from)).toBe('2026-11-21');
    expect(toLocalYmd(back.to)).toBe('2026-11-23');
    expect(back.to.getHours()).toBe(23);
    expect(back.to.getMinutes()).toBe(59);

    const fwdClamped = shiftCustomRange(fromFull, toFull, 1, now);
    expect(toLocalYmd(fwdClamped.to)).toBe('2026-11-28');
    expect(toLocalYmd(fwdClamped.from)).toBe('2026-11-26');

    expect(canShiftCustomRangeForward(toFull, now)).toBe(true);
    expect(canShiftCustomRangeForward(now, now)).toBe(false);
  });

  it('formats duration badge and compact range label cleanly', () => {
    const d1 = buildLocalDate('2026-11-10', 0, 0)!;
    const d2 = buildLocalDate('2026-11-12', 23, 59)!;
    expect(formatDurationBadge(d1, d2, { d: 'j', h: 'h', m: 'min' })).toBe('3j');

    const d3 = buildLocalDate('2026-11-10', 8, 0)!;
    const d4 = buildLocalDate('2026-11-10', 11, 30)!;
    expect(formatDurationBadge(d3, d4, { d: 'j', h: 'h', m: 'min' })).toBe('3h 30min');

    const compact = formatCompactRangeLabel(d1, d2, 'fr-FR');
    expect(compact).toContain('10');
    expect(compact).toContain('12');
    expect(compact).toContain('→');
  });

  it('rejects invalid dates and handles single-day custom range shifts', () => {
    expect(parseLocalYmd('invalid')).toBeNull();
    expect(parseLocalYmd('2026-13-01')).toBeNull();
    expect(buildLocalDate('2026-02-31', 10, 0)).toBeNull();
    const d1 = new Date(2026, 11, 20, 0, 0, 0);
    const d2 = new Date(2026, 11, 20, 23, 59, 0);
    expect(formatDurationBadge(d1, d2, { d: 'j', h: 'h', m: 'm' })).toBe('1j');
    expect(formatCompactRangeLabel(d1, d2, 'fr-FR')).toBeTruthy();
    const shifted = shiftCustomRange(d1, d2, 1, new Date(2026, 11, 20, 12, 0, 0));
    expect(shifted.to.getHours()).toBe(23);
  });
});
