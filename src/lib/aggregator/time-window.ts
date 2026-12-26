import { getParisDateAndTime } from '@/lib/tariff-engine';
import type { ComfortStatus, MetricReadingRecord, RoomRecord, TimeRange } from '@/types';

const RANGE_HOURS: Record<Exclude<TimeRange, 'custom'>, number> = {
  '24h': 24,
  '7d': 24 * 7,
  '30d': 24 * 30,
  '365d': 24 * 365,
};

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function resolveTimeWindow(
  range: TimeRange,
  customFrom?: string | null,
  customTo?: string | null,
  now: Date = new Date()
): { startMs: number; endMs: number; effectiveHours: number } {
  if (range === 'custom' && customFrom && customTo) {
    const t1 = new Date(customFrom).getTime();
    const t2 = new Date(customTo).getTime();
    if (!Number.isNaN(t1) && !Number.isNaN(t2)) {
      const startMs = Math.min(t1, t2);
      const endMs = Math.max(t1, t2);
      const effectiveHours = Math.max(1, (endMs - startMs) / 3_600_000);
      return { startMs, endMs, effectiveHours };
    }
  }

  const fallbackKey: Exclude<TimeRange, 'custom'> = range === 'custom' ? '24h' : range;
  const hours = RANGE_HOURS[fallbackKey] ?? 24;
  return {
    startMs: now.getTime() - hours * 3_600_000,
    endMs: now.getTime() + 60_000,
    effectiveHours: hours,
  };
}

export function getParisMonthStartMs(year: number, month1Based: number): number {
  const probeUtc = Date.UTC(year, month1Based - 1, 1, 12, 0, 0);
  const { timeStr } = getParisDateAndTime(new Date(probeUtc));
  const offsetHours = Number(timeStr.slice(0, 2)) - 12;
  return Date.UTC(year, month1Based - 1, 1, 0, 0, 0) - offsetHours * 3_600_000;
}

export function isWindowInCurrentParisMonth(
  range: TimeRange,
  endMs: number,
  now: Date = new Date()
): boolean {
  if (range !== 'custom') return true;
  const nowYearMonth = getParisDateAndTime(now).dateStr.slice(0, 7);
  const endYearMonth = getParisDateAndTime(new Date(endMs)).dateStr.slice(0, 7);
  return endYearMonth >= nowYearMonth;
}

/**
 * Passe automatiquement au pas de 15 min sur la fenêtre 24h dès qu'au moins un appareil
 * présente un intervalle consécutif entre 5 et 20 minutes, sinon reste à 30 min.
 */
export function detect24hBucketMinutes(
  readings: ReadonlyArray<Pick<MetricReadingRecord, 'deviceId' | 'recordedAt'>>
): 15 | 30 {
  const byDevice = new Map<string, number[]>();
  for (const r of readings) {
    const ts = Date.parse(r.recordedAt);
    if (Number.isNaN(ts)) continue;
    let list = byDevice.get(r.deviceId);
    if (!list) {
      list = [];
      byDevice.set(r.deviceId, list);
    }
    list.push(ts);
  }

  for (const timestamps of byDevice.values()) {
    if (timestamps.length < 2) continue;
    timestamps.sort((a, b) => a - b);
    for (let i = 1; i < timestamps.length; i++) {
      const dtMin = (timestamps[i] - timestamps[i - 1]) / 60_000;
      if (dtMin >= 5 && dtMin <= 20) {
        return 15;
      }
    }
  }
  return 30;
}

export function evaluateComfort(
  room: RoomRecord,
  tempC: number | null,
  humidityPct: number | null
): ComfortStatus {
  if (tempC === null && humidityPct === null) {
    return { label: 'Aucun capteur', tone: 'slate' };
  }
  if (tempC !== null && tempC < room.targetTempMin) {
    return { label: 'Frais', tone: 'sky' };
  }
  if (tempC !== null && tempC > room.targetTempMax) {
    return { label: 'Chaud', tone: 'rose' };
  }
  if (humidityPct !== null && humidityPct < room.targetHumidityMin) {
    return { label: 'Air sec', tone: 'amber' };
  }
  if (humidityPct !== null && humidityPct > room.targetHumidityMax) {
    return { label: 'Humide', tone: 'sky' };
  }
  return { label: 'Optimal', tone: 'emerald' };
}
