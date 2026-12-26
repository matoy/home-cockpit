import { buildAutomationsPayload } from './aggregator/automations-aggregator';
import {
  computeCurrentMonthProjection,
  computeNightStandbyPowerW,
  computePreviousPeriodTotals,
} from './aggregator/billing-helpers';
import {
  aggregateContactsCoversAndEvents,
  getBucketInfo,
  resolveBucketMode,
} from './aggregator/domain-events';
import {
  reconcileLinkyMeter,
  type AggregatorBucketState,
  type EnergyDeviceAcc,
  type EnergyRoomAcc,
  type PerKwhContribAcc,
} from './aggregator/linky-reconciliation';
import {
  detect24hBucketMinutes,
  evaluateComfort,
  getParisMonthStartMs,
  isWindowInCurrentParisMonth,
  resolveTimeWindow,
  round2,
  round3,
} from './aggregator/time-window';
import {
  computeDewPointC,
  computeProratedFixedCosts,
  computeReadingCost,
  contributionHtToTtc,
  DEFAULT_VAT_RATE_PCT,
  findTariffForDate,
  getParisDateAndTime,
  summarizeTariffContributions,
} from './tariff-engine';
import { hasValidHumidityMeasurement, hasValidTempMeasurement } from './device-utils';
import { findDuplicateCandidates } from './vendors/deduplication';
import { normalizeSystems } from './vendors/registry';
import type {
  AutomationRecord,
  CollectionLogRecord,
  ContributionCostBreakdownItem,
  DashboardPayload,
  DeviceEventRecord,
  DeviceRecord,
  EnergyBreakdownItem,
  EnvStatus,
  LinkyMeterSummary,
  MeterReadingRecord,
  MetricReadingRecord,
  RoomRecord,
  RoomSummary,
  SystemFilter,
  TariffPeriodRecord,
  TimeRange,
  TimeSeriesPoint,
  VendorConnectionSummary,
} from '@/types';

export { buildAutomationsPayload } from './aggregator/automations-aggregator';
export {
  detect24hBucketMinutes,
  getParisMonthStartMs,
  isWindowInCurrentParisMonth,
  resolveTimeWindow,
};

export function buildDashboardPayload(params: {
  env: EnvStatus;
  range: TimeRange;
  customFrom?: string | null;
  customTo?: string | null;
  selectedRoomId: string;
  selectedSystem?: SystemFilter;
  rooms: RoomRecord[];
  devices: DeviceRecord[];
  vendors?: VendorConnectionSummary[];
  readings: MetricReadingRecord[];
  meterReadings?: MeterReadingRecord[];
  subscribedPowerKva?: number | null;
  tariffs: TariffPeriodRecord[];
  automations?: AutomationRecord[];
  deviceEvents?: DeviceEventRecord[];
  logs: CollectionLogRecord[];
  now?: Date;
}): DashboardPayload {
  const {
    env,
    range,
    customFrom = null,
    customTo = null,
    selectedRoomId,
    selectedSystem = 'all',
    rooms,
    devices,
    vendors = [],
    readings,
    meterReadings = [],
    subscribedPowerKva = null,
    tariffs,
    automations = [],
    deviceEvents = [],
    logs,
    now = new Date(),
  } = params;

  const { startMs, endMs, effectiveHours } = resolveTimeWindow(range, customFrom, customTo, now);

  const duplicateCandidates = findDuplicateCandidates(devices, rooms);

  const systemScopedDevices =
    selectedSystem === 'all'
      ? devices
      : devices.filter((d) => normalizeSystems(d.systems, d.primaryVendor).includes(selectedSystem));
  const systemScopedDeviceIds = new Set(systemScopedDevices.map((d) => d.id));

  const roomMap = new Map<number, RoomRecord>();
  for (const r of rooms) {
    roomMap.set(r.id, r);
  }

  const deviceMap = new Map<string, DeviceRecord>();
  for (const d of devices) {
    deviceMap.set(d.id, d);
  }

  const periodReadings = readings.filter((r) => {
    const ts = new Date(r.recordedAt).getTime();
    return ts >= startMs && ts <= endMs;
  });

  // Calcul des coûts par lecture + agrégation par pièce pour roomSummaries (toujours sur toutes les pièces, filtré par système)
  const roomEnergyTotals = new Map<number, number>();
  const roomCostTotals = new Map<number, number>();
  const roomTempStats = new Map<number, number[]>();
  const roomHumStats = new Map<number, number[]>();

  for (const r of periodReadings) {
    const dev = deviceMap.get(r.deviceId);
    if (!dev || !dev.isMonitored || !systemScopedDeviceIds.has(dev.id)) continue;
    const effectiveRoomId = r.roomId ?? dev.roomId ?? null;
    if (effectiveRoomId === null) continue;

    if (r.energyKwh !== null && r.energyKwh > 0 && !dev.excludeFromTotals) {
      const costInfo = computeReadingCost(r.recordedAt, r.energyKwh, tariffs);
      roomEnergyTotals.set(effectiveRoomId, (roomEnergyTotals.get(effectiveRoomId) ?? 0) + r.energyKwh);
      roomCostTotals.set(effectiveRoomId, (roomCostTotals.get(effectiveRoomId) ?? 0) + costInfo.costEur);
    }

    if (r.tempC !== null && hasValidTempMeasurement(dev)) {
      const arr = roomTempStats.get(effectiveRoomId) ?? [];
      arr.push(r.tempC);
      roomTempStats.set(effectiveRoomId, arr);
    }

    if (r.humidityPct !== null && hasValidHumidityMeasurement(dev)) {
      const arr = roomHumStats.get(effectiveRoomId) ?? [];
      arr.push(r.humidityPct);
      roomHumStats.set(effectiveRoomId, arr);
    }
  }

  const roomSummaries: RoomSummary[] = rooms.map((room) => {
    const roomDevices = systemScopedDevices.filter((d) => d.roomId === room.id);
    const monitoredDevices = roomDevices.filter((d) => d.isMonitored);

    const currentPowerW = round2(
      monitoredDevices
        .filter((d) => !d.excludeFromTotals)
        .reduce((sum, d) => sum + (d.lastPowerW ?? 0), 0)
    );

    const tempValues = monitoredDevices
      .filter((d) => hasValidTempMeasurement(d))
      .map((d) => d.lastTempC)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const currentTempC =
      tempValues.length > 0
        ? round2(tempValues.reduce((a, b) => a + b, 0) / tempValues.length)
        : null;

    const humValues = monitoredDevices
      .filter((d) => hasValidHumidityMeasurement(d))
      .map((d) => d.lastHumidityPct)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const currentHumidityPct =
      humValues.length > 0
        ? round2(humValues.reduce((a, b) => a + b, 0) / humValues.length)
        : null;

    const periodTemps = roomTempStats.get(room.id) ?? [];
    const periodHums = roomHumStats.get(room.id) ?? [];

    return {
      room,
      currentPowerW,
      periodEnergyKwh: round3(roomEnergyTotals.get(room.id) ?? 0),
      periodCostEur: round2(roomCostTotals.get(room.id) ?? 0),
      currentTempC,
      currentHumidityPct,
      dewPointC: computeDewPointC(currentTempC, currentHumidityPct),
      avgTempC:
        periodTemps.length > 0
          ? round2(periodTemps.reduce((a, b) => a + b, 0) / periodTemps.length)
          : currentTempC,
      minTempC: periodTemps.length > 0 ? round2(Math.min(...periodTemps)) : currentTempC,
      maxTempC: periodTemps.length > 0 ? round2(Math.max(...periodTemps)) : currentTempC,
      avgHumidityPct:
        periodHums.length > 0
          ? round2(periodHums.reduce((a, b) => a + b, 0) / periodHums.length)
          : currentHumidityPct,
      minHumidityPct: periodHums.length > 0 ? round2(Math.min(...periodHums)) : currentHumidityPct,
      maxHumidityPct: periodHums.length > 0 ? round2(Math.max(...periodHums)) : currentHumidityPct,
      comfort: evaluateComfort(room, currentTempC, currentHumidityPct),
      devices: roomDevices,
    };
  });

  // Filtrage pour les KPIs et graphiques si une pièce précise est sélectionnée
  const selectedRoomNumeric =
    selectedRoomId !== 'all' && !Number.isNaN(Number(selectedRoomId))
      ? Number(selectedRoomId)
      : null;

  const filteredDevices = systemScopedDevices.filter((d) => {
    if (!d.isMonitored) return false;
    if (selectedRoomNumeric !== null) {
      return d.roomId === selectedRoomNumeric;
    }
    return true;
  });

  const filteredDeviceIds = new Set(filteredDevices.map((d) => d.id));
  const filteredReadings = periodReadings.filter((r) => {
    if (!filteredDeviceIds.has(r.deviceId)) return false;
    if (selectedRoomNumeric !== null) {
      const dev = deviceMap.get(r.deviceId);
      const effectiveRoomId = r.roomId ?? dev?.roomId ?? null;
      return effectiveRoomId === selectedRoomNumeric;
    }
    return true;
  });

  // KPIs globaux & répartition tarifaire
  let periodEnergyKwh = 0;
  let periodCostEur = 0;
  let periodEnergyCostEur = 0;
  let periodEnergyCostHtEur = 0;
  let periodVarContribEur = 0;
  let periodVarContribHtEur = 0;
  let hpEnergyKwh = 0;
  let hcEnergyKwh = 0;
  let baseEnergyKwh = 0;
  let hpCostEur = 0;
  let hcCostEur = 0;
  let baseCostEur = 0;

  const perKwhContribMap = new Map<string, PerKwhContribAcc>();

  const accumulatePerKwhContribs = (
    tariff: TariffPeriodRecord | null,
    energyKwh: number,
    scale = 1,
    target: Map<string, PerKwhContribAcc> = perKwhContribMap
  ) => {
    if (!tariff?.contributions?.length || energyKwh <= 0 || scale <= 0) return;
    for (const c of tariff.contributions) {
      if (c.kind !== 'per_kwh' || !Number.isFinite(c.amountHtEur) || c.amountHtEur <= 0) continue;
      const vatPct =
        Number.isFinite(c.vatRatePct) && c.vatRatePct >= 0 ? c.vatRatePct : DEFAULT_VAT_RATE_PCT;
      const key = `${c.name.trim().toLowerCase()}|${vatPct}`;
      const htDelta = energyKwh * c.amountHtEur * scale;
      const ttcDelta = energyKwh * contributionHtToTtc(c.amountHtEur, vatPct) * scale;
      const existing = target.get(key);
      if (existing) {
        existing.costHtEur += htDelta;
        existing.costTtcEur += ttcDelta;
      } else {
        target.set(key, {
          id: c.id,
          name: c.name,
          vatRatePct: vatPct,
          costHtEur: htDelta,
          costTtcEur: ttcDelta,
        });
      }
    }
  };

  // Regroupement par pièce et par appareil
  const energyByRoomAcc = new Map<string, EnergyRoomAcc>();
  const energyByDeviceAcc = new Map<string, EnergyDeviceAcc>();

  // Pour le talon nocturne (02h00 - 05h00 Paris)
  const nightPowerBySlot = new Map<string, number>();

  // Pour la série temporelle
  const buckets = new Map<string, AggregatorBucketState>();
  const bucketMode = resolveBucketMode(range, effectiveHours);
  const slotMinutes24h: 15 | 30 =
    bucketMode === '24h' ? detect24hBucketMinutes(filteredReadings) : 30;

  for (const r of filteredReadings) {
    const dev = deviceMap.get(r.deviceId);
    if (!dev) continue;

    const effectiveRoomId = r.roomId ?? dev.roomId;
    const room = effectiveRoomId !== null ? roomMap.get(effectiveRoomId) : undefined;
    const roomKey = room ? String(room.id) : 'unassigned';
    const roomName = room ? room.name : 'Non assignée';
    const roomColor = room ? room.color : '#64748b';
    const devName = dev.customName || dev.name;

    const dt = new Date(r.recordedAt);
    const { key: bucketKey, label: bucketLabel } = getBucketInfo(
      dt,
      range,
      effectiveHours,
      slotMinutes24h
    );

    let bucket = buckets.get(bucketKey);
    if (!bucket) {
      bucket = {
        bucket: bucketKey,
        label: bucketLabel,
        byRoomEnergy: {},
        byRoomCost: {},
        byRoomDevicePower: {},
        byDeviceEnergy: {},
        byDeviceCost: {},
        byDevicePower: {},
        byRoomTemp: {},
        byRoomHumidity: {},
      };
      buckets.set(bucketKey, bucket);
    }

    const energy = r.energyKwh ?? 0;
    const costInfo = computeReadingCost(dt, energy, tariffs);

    if (energy > 0 || (r.powerW !== null && r.powerW >= 0)) {
      const countsInTotals = !dev.excludeFromTotals;

      if (countsInTotals) {
        periodEnergyKwh += energy;
        periodCostEur += costInfo.costEur;
        periodEnergyCostEur += costInfo.energyCostEur;
        periodEnergyCostHtEur += costInfo.energyCostHtEur;
        periodVarContribEur += costInfo.variableContributionsCostEur;
        periodVarContribHtEur += costInfo.variableContributionsCostHtEur;
        accumulatePerKwhContribs(costInfo.tariff, energy);

        if (costInfo.periodType === 'HP') {
          hpEnergyKwh += energy;
          hpCostEur += costInfo.costEur;
        } else if (costInfo.periodType === 'HC') {
          hcEnergyKwh += energy;
          hcCostEur += costInfo.costEur;
        } else {
          baseEnergyKwh += energy;
          baseCostEur += costInfo.costEur;
        }

        // Room breakdown
        const roomAcc = energyByRoomAcc.get(roomKey) ?? {
          id: roomKey,
          name: roomName,
          color: roomColor,
          energyKwh: 0,
          costEur: 0,
          powerSamples: [],
          maxPowerW: 0,
        };
        roomAcc.energyKwh += energy;
        roomAcc.costEur += costInfo.costEur;
        if (r.powerW !== null) {
          roomAcc.powerSamples.push(r.powerW);
          if (r.powerW > roomAcc.maxPowerW) roomAcc.maxPowerW = r.powerW;
        }
        energyByRoomAcc.set(roomKey, roomAcc);

        bucket.byRoomEnergy[roomKey] = (bucket.byRoomEnergy[roomKey] ?? 0) + energy;
        bucket.byRoomCost[roomKey] = (bucket.byRoomCost[roomKey] ?? 0) + costInfo.costEur;
      }

      // Device breakdown (toujours conservé pour le détail par appareil)
      const devAcc = energyByDeviceAcc.get(dev.id) ?? {
        id: dev.id,
        name: devName,
        color: roomColor,
        roomName,
        excludeFromTotals: dev.excludeFromTotals,
        energyKwh: 0,
        costEur: 0,
        powerSamples: [],
        maxPowerW: 0,
      };
      devAcc.energyKwh += energy;
      devAcc.costEur += costInfo.costEur;
      if (r.powerW !== null) {
        devAcc.powerSamples.push(r.powerW);
        if (r.powerW > devAcc.maxPowerW) devAcc.maxPowerW = r.powerW;
      }
      energyByDeviceAcc.set(dev.id, devAcc);

      // Bucket energy & cost par appareil
      bucket.byDeviceEnergy[dev.id] = (bucket.byDeviceEnergy[dev.id] ?? 0) + energy;
      bucket.byDeviceCost[dev.id] = (bucket.byDeviceCost[dev.id] ?? 0) + costInfo.costEur;

      if (r.powerW !== null) {
        const dp = bucket.byDevicePower[dev.id] ?? { sum: 0, count: 0 };
        dp.sum += r.powerW;
        dp.count += 1;
        bucket.byDevicePower[dev.id] = dp;

        if (countsInTotals) {
          const rdpMap = bucket.byRoomDevicePower[roomKey] ?? {};
          const rdp = rdpMap[dev.id] ?? { sum: 0, count: 0 };
          rdp.sum += r.powerW;
          rdp.count += 1;
          rdpMap[dev.id] = rdp;
          bucket.byRoomDevicePower[roomKey] = rdpMap;

          // Talon nocturne (02h00 - 05h00 heure de Paris)
          const { dateStr, timeStr } = getParisDateAndTime(dt);
          if (timeStr >= '02:00' && timeStr < '05:00') {
            const halfSlot = `${dateStr} ${timeStr.slice(0, 3)}${Number(timeStr.slice(3, 5)) >= 30 ? '30' : '00'}`;
            nightPowerBySlot.set(halfSlot, (nightPowerBySlot.get(halfSlot) ?? 0) + r.powerW);
          }
        }
      }
    }

    if (r.tempC !== null && hasValidTempMeasurement(dev)) {
      const rt = bucket.byRoomTemp[roomKey] ?? { sum: 0, count: 0 };
      rt.sum += r.tempC;
      rt.count += 1;
      bucket.byRoomTemp[roomKey] = rt;
    }

    if (r.humidityPct !== null && hasValidHumidityMeasurement(dev)) {
      const rh = bucket.byRoomHumidity[roomKey] ?? { sum: 0, count: 0 };
      rh.sum += r.humidityPct;
      rh.count += 1;
      bucket.byRoomHumidity[roomKey] = rh;
    }
  }

  const {
    energyMeterReadings,
    curveDates,
    meterEnabled,
    meterActiveInView,
    lastPublishedDate,
    periodMeterEnergyKwh,
    periodMeterCostEur,
    periodMeasuredOnMeterDaysKwh,
    periodUnmeasuredEnergyKwh,
    periodUnmeasuredCostEur,
    todayLiveMeasuredKwh,
    periodEnergyKwh: nextPeriodEnergyKwh,
    periodCostEur: nextPeriodCostEur,
    periodEnergyCostEur: nextPeriodEnergyCostEur,
    periodEnergyCostHtEur: nextPeriodEnergyCostHtEur,
    periodVarContribEur: nextPeriodVarContribEur,
    periodVarContribHtEur: nextPeriodVarContribHtEur,
    hpEnergyKwh: nextHpEnergyKwh,
    hcEnergyKwh: nextHcEnergyKwh,
    baseEnergyKwh: nextBaseEnergyKwh,
    hpCostEur: nextHpCostEur,
    hcCostEur: nextHcCostEur,
    baseCostEur: nextBaseCostEur,
  } = reconcileLinkyMeter({
    meterReadings,
    filteredReadings,
    deviceMap,
    tariffs,
    range,
    effectiveHours,
    bucketMode,
    slotMinutes24h,
    startMs,
    endMs,
    meterEnabledHint: Boolean(env.consoApiConfigured || env.consoApiConnected),
    canActivateInView:
      selectedRoomNumeric === null &&
      (selectedSystem === 'all' || selectedSystem === 'conso_api'),
    buckets,
    energyByRoomAcc,
    energyByDeviceAcc,
    perKwhContribMap,
    accumulatePerKwhContribs,
    totals: {
      periodEnergyKwh,
      periodCostEur,
      periodEnergyCostEur,
      periodEnergyCostHtEur,
      periodVarContribEur,
      periodVarContribHtEur,
      hpEnergyKwh,
      hcEnergyKwh,
      baseEnergyKwh,
      hpCostEur,
      hcCostEur,
      baseCostEur,
    },
  });
  periodEnergyKwh = nextPeriodEnergyKwh;
  periodCostEur = nextPeriodCostEur;
  periodEnergyCostEur = nextPeriodEnergyCostEur;
  periodEnergyCostHtEur = nextPeriodEnergyCostHtEur;
  periodVarContribEur = nextPeriodVarContribEur;
  periodVarContribHtEur = nextPeriodVarContribHtEur;
  hpEnergyKwh = nextHpEnergyKwh;
  hcEnergyKwh = nextHcEnergyKwh;
  baseEnergyKwh = nextBaseEnergyKwh;
  hpCostEur = nextHpCostEur;
  hcCostEur = nextHcCostEur;
  baseCostEur = nextBaseCostEur;

  const timeSeries: TimeSeriesPoint[] = Array.from(buckets.values())
    .sort((a, b) => a.bucket.localeCompare(b.bucket))
    .map((b) => {
      const byRoomPower: Record<string, number> = {};
      let totalPowerW = 0;

      for (const [rKey, devMap] of Object.entries(b.byRoomDevicePower)) {
        let roomPowSum = 0;
        for (const stat of Object.values(devMap)) {
          roomPowSum += stat.count > 0 ? stat.sum / stat.count : 0;
        }
        byRoomPower[rKey] = round2(roomPowSum);
        totalPowerW += roomPowSum;
      }

      const byDevicePower: Record<string, number> = {};
      for (const [dKey, stat] of Object.entries(b.byDevicePower)) {
        byDevicePower[dKey] = stat.count > 0 ? round2(stat.sum / stat.count) : 0;
      }

      const byRoomEnergyRounded: Record<string, number> = {};
      let totalEnergyKwh = 0;
      for (const [k, v] of Object.entries(b.byRoomEnergy)) {
        byRoomEnergyRounded[k] = round3(v);
        totalEnergyKwh += v;
      }

      const byRoomCostRounded: Record<string, number> = {};
      let totalCostEur = 0;
      for (const [k, v] of Object.entries(b.byRoomCost)) {
        byRoomCostRounded[k] = round2(v);
        totalCostEur += v;
      }

      const byDeviceEnergyRounded: Record<string, number> = {};
      for (const [k, v] of Object.entries(b.byDeviceEnergy)) {
        byDeviceEnergyRounded[k] = round3(v);
      }

      const byDeviceCostRounded: Record<string, number> = {};
      for (const [k, v] of Object.entries(b.byDeviceCost)) {
        byDeviceCostRounded[k] = round2(v);
      }

      const byRoomTemp: Record<string, number | null> = {};
      for (const [k, stat] of Object.entries(b.byRoomTemp)) {
        byRoomTemp[k] = stat.count > 0 ? round2(stat.sum / stat.count) : null;
      }

      const byRoomHumidity: Record<string, number | null> = {};
      for (const [k, stat] of Object.entries(b.byRoomHumidity)) {
        byRoomHumidity[k] = stat.count > 0 ? round2(stat.sum / stat.count) : null;
      }

      return {
        bucket: b.bucket,
        label: b.label,
        totalPowerW: round2(totalPowerW),
        totalEnergyKwh: round3(totalEnergyKwh),
        totalCostEur: round2(totalCostEur),
        byRoomEnergy: byRoomEnergyRounded,
        byRoomPower,
        byRoomCost: byRoomCostRounded,
        byDeviceEnergy: byDeviceEnergyRounded,
        byDevicePower,
        byDeviceCost: byDeviceCostRounded,
        byRoomTemp,
        byRoomHumidity,
      };
    });

  const energyByRoom: EnergyBreakdownItem[] = Array.from(energyByRoomAcc.values())
    .map((item) => ({
      id: item.id,
      name: item.name,
      color: item.color,
      ...(item.id === 'unmeasured' ? { isUnmeasured: true } : {}),
      energyKwh: round3(item.energyKwh),
      costEur: round2(item.costEur),
      avgPowerW:
        item.powerSamples.length > 0
          ? round2(item.powerSamples.reduce((a, b) => a + b, 0) / item.powerSamples.length)
          : 0,
      maxPowerW: round2(item.maxPowerW),
      sharePct: periodEnergyKwh > 0 ? round2((item.energyKwh / periodEnergyKwh) * 100) : 0,
    }))
    .sort((a, b) => b.energyKwh - a.energyKwh);

  const energyByDevice: EnergyBreakdownItem[] = Array.from(energyByDeviceAcc.values())
    .map((item) => ({
      id: item.id,
      name: item.name,
      color: item.color,
      roomName: item.roomName,
      excludeFromTotals: item.excludeFromTotals,
      ...(item.id === 'unmeasured' ? { isUnmeasured: true } : {}),
      energyKwh: round3(item.energyKwh),
      costEur: round2(item.costEur),
      avgPowerW:
        item.powerSamples.length > 0
          ? round2(item.powerSamples.reduce((a, b) => a + b, 0) / item.powerSamples.length)
          : 0,
      maxPowerW: round2(item.maxPowerW),
      sharePct: periodEnergyKwh > 0 ? round2((item.energyKwh / periodEnergyKwh) * 100) : 0,
    }))
    .sort((a, b) => b.energyKwh - a.energyKwh);

  const powerDevices = filteredDevices.filter(
    (d) =>
      !d.excludeFromTotals &&
      (d.category === 'power' || d.category === 'hybrid' || d.lastPowerW !== null)
  );
  const currentPowerW = round2(
    powerDevices.reduce((sum, d) => sum + (d.lastPowerW ?? 0), 0)
  );
  const activePowerDevices = powerDevices.filter((d) => (d.lastPowerW ?? 0) > 2).length;

  // Calcul du talon nocturne (15e percentile des sommes nocturnes 02h-05h)
  const standbyPowerW = computeNightStandbyPowerW(nightPowerBySlot);

  const activeTariffForNow =
    tariffs.length > 0
      ? findTariffForDate(getParisDateAndTime(now).dateStr, tariffs) ?? tariffs[tariffs.length - 1]
      : null;
  const fallbackEnergyRate = activeTariffForNow
    ? activeTariffForNow.baseRateEur ?? activeTariffForNow.hpRateEur ?? 0.2016
    : 0.2016;
  const fallbackVarContribRate = activeTariffForNow
    ? summarizeTariffContributions(activeTariffForNow.contributions).perKwhTtcEur
    : 0;
  const effectiveRateEurPerKwh =
    periodEnergyKwh > 0
      ? round3(periodCostEur / periodEnergyKwh)
      : round3(fallbackEnergyRate + fallbackVarContribRate);

  const standbyAnnualCostEur = round2(
    (standbyPowerW / 1000) * 24 * 365 * effectiveRateEurPerKwh
  );

  // Abonnement & contributions fixes proratisés jour par jour selon les tarifs actifs
  const proratedFixed = computeProratedFixedCosts({
    startMs,
    endMs,
    effectiveHours,
    tariffs,
  });
  const subscriptionCostEur = proratedFixed.subscriptionCostEur;
  const subscriptionCostHtEur = proratedFixed.subscriptionCostHtEur;

  const contributionsBreakdown: ContributionCostBreakdownItem[] = [
    ...Array.from(perKwhContribMap.values()).map((item) => ({
      id: item.id,
      name: item.name,
      kind: 'per_kwh' as const,
      costHtEur: round2(item.costHtEur),
      costTtcEur: round2(item.costTtcEur),
      vatRatePct: item.vatRatePct,
    })),
    ...proratedFixed.fixedContributionsBreakdown,
  ];

  const energyCostEur = round2(periodEnergyCostEur);
  const energyCostHtEur = round2(periodEnergyCostHtEur);
  const variableContributionsCostEur = round2(periodVarContribEur);
  const variableContributionsCostHtEur = round2(periodVarContribHtEur);
  const fixedContributionsCostEur = proratedFixed.fixedContributionsCostEur;
  const fixedContributionsCostHtEur = proratedFixed.fixedContributionsCostHtEur;
  const contributionsCostEur = round2(variableContributionsCostEur + fixedContributionsCostEur);
  const contributionsCostHtEur = round2(
    variableContributionsCostHtEur + fixedContributionsCostHtEur
  );
  const totalPeriodCostEur = round2(energyCostEur + subscriptionCostEur + contributionsCostEur);
  const totalPeriodCostHtEur = round2(
    energyCostHtEur + subscriptionCostHtEur + contributionsCostHtEur
  );
  const totalPeriodVatEur = round2(Math.max(0, totalPeriodCostEur - totalPeriodCostHtEur));

  // Comparaison avec la période précédente équivalente & projection fin de mois
  const { prevPeriodEnergyKwh, prevPeriodCostEur, energyDeltaPct, costDeltaPct } =
    computePreviousPeriodTotals({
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
    });

  const nowParisDateStr = getParisDateAndTime(now).dateStr;
  const nowYear = Number(nowParisDateStr.slice(0, 4));
  const nowMonth = Number(nowParisDateStr.slice(5, 7));
  const daysInMonth = new Date(Date.UTC(nowYear, nowMonth, 0)).getUTCDate();
  const isCurrentMonthView = isWindowInCurrentParisMonth(range, endMs, now);
  const monthlySub = activeTariffForNow?.monthlySubscriptionEur ?? 0;
  const monthlyFixedContribTtc = activeTariffForNow
    ? summarizeTariffContributions(activeTariffForNow.contributions).monthlyTtcEur
    : 0;

  let currentMonthActualEnergyKwh: number | null = null;
  let currentMonthActualCostEur: number | null = null;
  let currentMonthSubscriptionEur: number | null = null;
  let currentMonthFixedContributionsEur: number | null = null;
  let projectedMonthEnergyKwh: number | null = null;
  let projectedMonthCostEur: number | null = null;

  if (isCurrentMonthView) {
    const mtd = computeCurrentMonthProjection({
      readings,
      filteredDeviceIds,
      deviceMap,
      selectedRoomNumeric,
      tariffs,
      meterActiveInView,
      energyMeterReadings,
      curveDates,
      monthStartMs: getParisMonthStartMs(nowYear, nowMonth),
      nowMs: now.getTime(),
      daysInMonth,
      monthlySub,
      monthlyFixedContribTtc,
    });
    currentMonthSubscriptionEur = mtd.currentMonthSubscriptionEur;
    currentMonthFixedContributionsEur = mtd.currentMonthFixedContributionsEur;
    currentMonthActualEnergyKwh = mtd.currentMonthActualEnergyKwh;
    currentMonthActualCostEur = mtd.currentMonthActualCostEur;
    projectedMonthEnergyKwh = mtd.projectedMonthEnergyKwh;
    projectedMonthCostEur = mtd.projectedMonthCostEur;
  }

  // Climat moyen
  const roomsWithTemp = roomSummaries.filter((rs) => rs.currentTempC !== null);
  const roomsWithHum = roomSummaries.filter((rs) => rs.currentHumidityPct !== null);
  const avgTempC =
    roomsWithTemp.length > 0
      ? round2(
        roomsWithTemp.reduce((s, rs) => s + (rs.currentTempC ?? 0), 0) / roomsWithTemp.length
      )
      : null;
  const avgHumidityPct =
    roomsWithHum.length > 0
      ? round2(
        roomsWithHum.reduce((s, rs) => s + (rs.currentHumidityPct ?? 0), 0) / roomsWithHum.length
      )
      : null;
  const climateAlertsCount = roomSummaries.filter(
    (rs) => rs.comfort.label !== 'Optimal' && rs.comfort.label !== 'Aucun capteur'
  ).length;

  const { contacts, covers, deviceEvents: deviceEventsByDomain } = aggregateContactsCoversAndEvents({
    filteredDevices,
    filteredDeviceIds,
    filteredReadings,
    deviceEvents,
    deviceMap,
    roomMap,
    range,
    effectiveHours,
    slotMinutes24h,
    startMs,
    endMs,
    now,
  });

  const dailyMaxPowers: LinkyMeterSummary['dailyMaxPowers'] = [];
  let periodMaxPowerVa: number | null = null;
  let periodMaxPowerAt: string | null = null;
  if (meterEnabled) {
    for (const m of meterReadings) {
      if (m.granularity !== 'max_power_daily' || m.powerW === null) continue;
      const ts = new Date(m.recordedAt).getTime();
      if (ts < startMs || ts > endMs) continue;
      const val = Math.round(m.powerW);
      const [, mm, dd] = m.dateKey.split('-');
      dailyMaxPowers.push({
        dateKey: m.dateKey,
        label: mm && dd ? `${dd}/${mm}` : m.dateKey,
        maxPowerVa: val,
        recordedAt: m.recordedAt,
      });
      if (periodMaxPowerVa === null || val > periodMaxPowerVa) {
        periodMaxPowerVa = val;
        periodMaxPowerAt = m.recordedAt;
      }
    }
    dailyMaxPowers.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  }

  const meterSummary: LinkyMeterSummary | undefined = meterEnabled
    ? {
      enabled: true,
      activeInCurrentView: meterActiveInView,
      lastPublishedDate,
      periodMeterEnergyKwh: round3(periodMeterEnergyKwh),
      periodMeterCostEur: round2(periodMeterCostEur),
      periodMeasuredEnergyKwh: round3(periodMeasuredOnMeterDaysKwh),
      periodUnmeasuredEnergyKwh: round3(periodUnmeasuredEnergyKwh),
      periodUnmeasuredCostEur: round2(periodUnmeasuredCostEur),
      measuredCoveragePct:
        periodMeterEnergyKwh > 0
          ? Math.min(100, round2((periodMeasuredOnMeterDaysKwh / periodMeterEnergyKwh) * 100))
          : null,
      todayLiveMeasuredKwh: round3(todayLiveMeasuredKwh),
      subscribedPowerKva: env.consoApiSubscribedKva ?? subscribedPowerKva ?? null,
      periodMaxPowerVa,
      periodMaxPowerAt,
      dailyMaxPowers,
    }
    : undefined;

  const automationsPayload = buildAutomationsPayload(
    automations,
    devices,
    rooms,
    selectedRoomNumeric,
    selectedSystem
  );

  return {
    env,
    range,
    customFrom: range === 'custom' ? customFrom : null,
    customTo: range === 'custom' ? customTo : null,
    selectedRoomId,
    selectedSystem,
    generatedAt: now.toISOString(),
    kpis: {
      currentPowerW,
      activePowerDevices,
      totalPowerDevices: powerDevices.length,
      periodEnergyKwh: round3(periodEnergyKwh),
      periodCostEur: round2(periodCostEur),
      energyCostEur,
      energyCostHtEur,
      subscriptionCostEur,
      subscriptionCostHtEur,
      variableContributionsCostEur,
      variableContributionsCostHtEur,
      fixedContributionsCostEur,
      fixedContributionsCostHtEur,
      contributionsCostEur,
      contributionsCostHtEur,
      totalPeriodCostHtEur,
      totalPeriodVatEur,
      totalPeriodCostEur,
      contributionsBreakdown,
      effectiveRateEurPerKwh,
      hpEnergyKwh: round3(hpEnergyKwh),
      hcEnergyKwh: round3(hcEnergyKwh),
      baseEnergyKwh: round3(baseEnergyKwh),
      hpCostEur: round2(hpCostEur),
      hcCostEur: round2(hcCostEur),
      baseCostEur: round2(baseCostEur),
      standbyPowerW,
      standbyAnnualCostEur,
      avgTempC,
      avgHumidityPct,
      climateAlertsCount,
      prevPeriodEnergyKwh,
      prevPeriodCostEur,
      energyDeltaPct,
      costDeltaPct,
      isCurrentMonthView,
      currentMonthActualEnergyKwh,
      currentMonthActualCostEur,
      currentMonthSubscriptionEur,
      currentMonthFixedContributionsEur,
      projectedMonthEnergyKwh,
      projectedMonthCostEur,
    },
    rooms,
    roomSummaries,
    devices,
    vendors,
    duplicateCandidates,
    tariffs,
    energyByRoom,
    energyByDevice,
    timeSeries,
    contacts,
    covers,
    automations: automationsPayload,
    ...(meterSummary ? { meter: meterSummary } : {}),
    deviceEvents: deviceEventsByDomain,
    logs: logs.slice(0, 20),
  };
}
