import {
  computeProratedFixedCosts,
  computeReadingCost,
  getParisDateAndTime,
} from '../tariff-engine';
import { getBucketInfo } from './domain-events';
import type {
  DeviceRecord,
  MeterReadingRecord,
  MetricReadingRecord,
  TariffPeriodRecord,
  TimeRange,
} from '@/types';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function computeNightStandbyPowerW(nightPowerBySlot: Map<string, number>): number {
  const nightValues = Array.from(nightPowerBySlot.values())
    .filter((v) => v > 0)
    .sort((a, b) => a - b);
  if (nightValues.length === 0) return 0;
  const idx = Math.floor(nightValues.length * 0.15);
  return round2(nightValues[idx]);
}

export function computePreviousPeriodTotals(params: {
  readings: MetricReadingRecord[];
  filteredDeviceIds: Set<string>;
  deviceMap: Map<string, DeviceRecord>;
  selectedRoomNumeric: number | null;
  startMs: number;
  endMs: number;
  range: TimeRange;
  effectiveHours: number;
  tariffs: TariffPeriodRecord[];
  meterActiveInView: boolean;
  energyMeterReadings: MeterReadingRecord[];
  curveDates: Set<string>;
  periodEnergyKwh: number;
  periodCostEur: number;
}): {
  prevPeriodEnergyKwh: number | null;
  prevPeriodCostEur: number | null;
  energyDeltaPct: number | null;
  costDeltaPct: number | null;
} {
  const {
    readings,
    filteredDeviceIds,
    deviceMap,
    selectedRoomNumeric,
    startMs,
    endMs,
    range,
    effectiveHours,
    tariffs,
    meterActiveInView,
    energyMeterReadings,
    curveDates,
    periodEnergyKwh,
    periodCostEur,
  } = params;

  const durationMs = Math.max(3_600_000, endMs - startMs);
  const prevStartMs = startMs - durationMs;
  let prevEnergyKwhAcc = 0;
  let prevCostEurAcc = 0;
  let prevReadingCount = 0;

  for (const r of readings) {
    if (!filteredDeviceIds.has(r.deviceId)) continue;
    const dev = deviceMap.get(r.deviceId);
    if (!dev || dev.excludeFromTotals) continue;
    if (selectedRoomNumeric !== null) {
      const effectiveRoomId = r.roomId ?? dev.roomId ?? null;
      if (effectiveRoomId !== selectedRoomNumeric) continue;
    }
    const ts = new Date(r.recordedAt).getTime();
    if (ts >= prevStartMs && ts < startMs) {
      prevReadingCount += 1;
      const energy = r.energyKwh ?? 0;
      if (energy > 0) {
        prevEnergyKwhAcc += energy;
        prevCostEurAcc += computeReadingCost(new Date(ts), energy, tariffs).costEur;
      }
    }
  }

  let prevMeterReadingCount = 0;
  if (meterActiveInView) {
    const prevMeasuredByBucket = new Map<string, { energyKwh: number; costEur: number }>();
    for (const r of readings) {
      if (!filteredDeviceIds.has(r.deviceId)) continue;
      const dev = deviceMap.get(r.deviceId);
      if (!dev || dev.excludeFromTotals) continue;
      const ts = new Date(r.recordedAt).getTime();
      if (ts < prevStartMs || ts >= startMs) continue;
      const energy = r.energyKwh ?? 0;
      if (energy <= 0) continue;
      const dt = new Date(ts);
      const { key: bk } = getBucketInfo(dt, range, effectiveHours);
      const cur = prevMeasuredByBucket.get(bk) ?? { energyKwh: 0, costEur: 0 };
      cur.energyKwh += energy;
      cur.costEur += computeReadingCost(dt, energy, tariffs).costEur;
      prevMeasuredByBucket.set(bk, cur);
    }

    const prevMeterByBucket = new Map<string, { energyKwh: number; costEur: number }>();
    for (const m of energyMeterReadings) {
      const usePoint =
        m.granularity === 'load_curve_30m' ||
        (m.granularity === 'daily_kwh' && !curveDates.has(m.dateKey));
      if (!usePoint) continue;
      const ts = new Date(m.recordedAt).getTime();
      if (ts < prevStartMs || ts >= startMs) continue;
      const e = m.energyKwh ?? 0;
      if (e <= 0) continue;
      prevMeterReadingCount += 1;
      const dt = new Date(ts);
      const { key: bk } = getBucketInfo(dt, range, effectiveHours);
      const cur = prevMeterByBucket.get(bk) ?? { energyKwh: 0, costEur: 0 };
      cur.energyKwh += e;
      cur.costEur += computeReadingCost(dt, e, tariffs).costEur;
      prevMeterByBucket.set(bk, cur);
    }

    for (const [bk, mBucket] of prevMeterByBucket.entries()) {
      const measBucket = prevMeasuredByBucket.get(bk);
      prevEnergyKwhAcc += Math.max(0, mBucket.energyKwh - (measBucket?.energyKwh ?? 0));
      prevCostEurAcc += Math.max(0, mBucket.costEur - (measBucket?.costEur ?? 0));
    }
  }

  const prevPeriodEnergyKwh =
    (prevReadingCount > 0 || prevMeterReadingCount > 0) && prevEnergyKwhAcc > 0
      ? round3(prevEnergyKwhAcc)
      : null;
  const prevPeriodCostEur =
    (prevReadingCount > 0 || prevMeterReadingCount > 0) && prevEnergyKwhAcc > 0
      ? round2(prevCostEurAcc)
      : null;
  const energyDeltaPct =
    prevPeriodEnergyKwh !== null && prevPeriodEnergyKwh > 0
      ? round2(((periodEnergyKwh - prevPeriodEnergyKwh) / prevPeriodEnergyKwh) * 100)
      : null;
  const costDeltaPct =
    prevPeriodCostEur !== null && prevPeriodCostEur > 0
      ? round2(((periodCostEur - prevPeriodCostEur) / prevPeriodCostEur) * 100)
      : null;

  return { prevPeriodEnergyKwh, prevPeriodCostEur, energyDeltaPct, costDeltaPct };
}

export function computeCurrentMonthProjection(params: {
  readings: MetricReadingRecord[];
  filteredDeviceIds: Set<string>;
  deviceMap: Map<string, DeviceRecord>;
  selectedRoomNumeric: number | null;
  tariffs: TariffPeriodRecord[];
  meterActiveInView: boolean;
  energyMeterReadings: MeterReadingRecord[];
  curveDates: Set<string>;
  monthStartMs: number;
  nowMs: number;
  daysInMonth: number;
  monthlySub: number;
  monthlyFixedContribTtc: number;
}): {
  currentMonthActualEnergyKwh: number;
  currentMonthActualCostEur: number;
  currentMonthSubscriptionEur: number;
  currentMonthFixedContributionsEur: number;
  projectedMonthEnergyKwh: number | null;
  projectedMonthCostEur: number | null;
} {
  const {
    readings,
    filteredDeviceIds,
    deviceMap,
    selectedRoomNumeric,
    tariffs,
    meterActiveInView,
    energyMeterReadings,
    curveDates,
    monthStartMs,
    nowMs,
    daysInMonth,
    monthlySub,
    monthlyFixedContribTtc,
  } = params;

  const elapsedHoursInMonth = Math.max(1, (nowMs - monthStartMs) / 3_600_000);
  const elapsedDaysInMonth = Math.min(
    daysInMonth,
    Math.max(1 / 24, (nowMs - monthStartMs) / 86_400_000)
  );

  let mtdEnergyKwh = 0;
  let mtdVariableCostEur = 0;
  const mtdMeasuredByDay = new Map<string, { energyKwh: number; costEur: number }>();

  for (const r of readings) {
    if (!filteredDeviceIds.has(r.deviceId)) continue;
    const dev = deviceMap.get(r.deviceId);
    if (!dev || dev.excludeFromTotals) continue;
    if (selectedRoomNumeric !== null) {
      const effectiveRoomId = r.roomId ?? dev.roomId ?? null;
      if (effectiveRoomId !== selectedRoomNumeric) continue;
    }
    const ts = new Date(r.recordedAt).getTime();
    if (ts < monthStartMs || ts > nowMs) continue;
    const energy = r.energyKwh ?? 0;
    if (energy <= 0) continue;

    const dt = new Date(ts);
    const costEur = computeReadingCost(dt, energy, tariffs).costEur;
    mtdEnergyKwh += energy;
    mtdVariableCostEur += costEur;

    if (meterActiveInView) {
      const { dateStr } = getParisDateAndTime(dt);
      const dayMeasured = mtdMeasuredByDay.get(dateStr) ?? { energyKwh: 0, costEur: 0 };
      dayMeasured.energyKwh += energy;
      dayMeasured.costEur += costEur;
      mtdMeasuredByDay.set(dateStr, dayMeasured);
    }
  }

  if (meterActiveInView) {
    const mtdMeterByDay = new Map<string, { energyKwh: number; costEur: number }>();
    for (const m of energyMeterReadings) {
      const usePoint =
        m.granularity === 'load_curve_30m' ||
        (m.granularity === 'daily_kwh' && !curveDates.has(m.dateKey));
      if (!usePoint) continue;
      const ts = new Date(m.recordedAt).getTime();
      if (ts < monthStartMs || ts > nowMs) continue;
      const e = m.energyKwh ?? 0;
      if (e <= 0) continue;

      const dt = new Date(ts);
      const costEur = computeReadingCost(dt, e, tariffs).costEur;
      const dayMeter = mtdMeterByDay.get(m.dateKey) ?? { energyKwh: 0, costEur: 0 };
      dayMeter.energyKwh += e;
      dayMeter.costEur += costEur;
      mtdMeterByDay.set(m.dateKey, dayMeter);
    }

    for (const [dateKey, dayMeter] of mtdMeterByDay.entries()) {
      const dayMeasured = mtdMeasuredByDay.get(dateKey);
      mtdEnergyKwh += Math.max(0, dayMeter.energyKwh - (dayMeasured?.energyKwh ?? 0));
      mtdVariableCostEur += Math.max(0, dayMeter.costEur - (dayMeasured?.costEur ?? 0));
    }
  }

  const mtdFixed = computeProratedFixedCosts({
    startMs: monthStartMs,
    endMs: nowMs,
    effectiveHours: elapsedHoursInMonth,
    tariffs,
  });

  return {
    currentMonthSubscriptionEur: mtdFixed.subscriptionCostEur,
    currentMonthFixedContributionsEur: mtdFixed.fixedContributionsCostEur,
    currentMonthActualEnergyKwh: round3(mtdEnergyKwh),
    currentMonthActualCostEur: round2(
      mtdVariableCostEur + mtdFixed.subscriptionCostEur + mtdFixed.fixedContributionsCostEur
    ),
    projectedMonthEnergyKwh:
      mtdEnergyKwh > 0 ? round2((mtdEnergyKwh / elapsedDaysInMonth) * daysInMonth) : null,
    projectedMonthCostEur:
      mtdEnergyKwh > 0
        ? round2(
            (mtdVariableCostEur / elapsedDaysInMonth) * daysInMonth +
              monthlySub +
              monthlyFixedContribTtc
          )
        : null,
  };
}
