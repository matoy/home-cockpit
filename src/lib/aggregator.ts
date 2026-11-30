import { extractCoverSummary } from './covers-utils';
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
  AutomationDeviceRef,
  AutomationDiagnostic,
  AutomationRecord,
  AutomationsPayload,
  CollectionLogRecord,
  ComfortStatus,
  ContactActivityPoint,
  ContactEventItem,
  ContactSensorStat,
  ContactsPayload,
  ContributionCostBreakdownItem,
  CoverActivityPoint,
  CoverDeviceHistoryStat,
  CoverEventItem,
  CoverHistoryState,
  CoversPayload,
  DashboardPayload,
  DeviceEventDomain,
  DeviceEventRecord,
  DeviceRecord,
  EnergyBreakdownItem,
  EnrichedAutomation,
  EnrichedDeviceEventItem,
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

const RANGE_HOURS: Record<Exclude<TimeRange, 'custom'>, number> = {
  '24h': 24,
  '7d': 24 * 7,
  '30d': 24 * 30,
  '365d': 24 * 365,
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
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

function resolveBucketMode(
  range: TimeRange,
  effectiveHours: number
): Exclude<TimeRange, 'custom'> {
  if (range !== 'custom') return range;
  if (effectiveHours <= 48) return '24h';
  if (effectiveHours <= 24 * 10) return '7d';
  if (effectiveHours <= 24 * 90) return '30d';
  return '365d';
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

function getBucketInfo(
  date: Date,
  range: TimeRange,
  effectiveHours: number,
  slotMinutes24h: 15 | 30 = 30
): { key: string; label: string } {
  const { dateStr, timeStr } = getParisDateAndTime(date);
  const [year, month, day] = dateStr.split('-');
  const [hourStr, minStr] = timeStr.split(':');
  const hour = Number(hourStr);
  const minute = Number(minStr);

  const mode = resolveBucketMode(range, effectiveHours);

  if (mode === '24h') {
    const slot = Math.floor(minute / slotMinutes24h) * slotMinutes24h;
    const slotMin = String(slot).padStart(2, '0');
    return {
      key: `${dateStr}T${hourStr}:${slotMin}`,
      label: effectiveHours > 24 ? `${day}/${month} ${hourStr}:${slotMin}` : `${hourStr}:${slotMin}`,
    };
  }

  if (mode === '7d') {
    const blockHour = Math.floor(hour / 2) * 2;
    const bh = String(blockHour).padStart(2, '0');
    return {
      key: `${dateStr}T${bh}:00`,
      label: `${day}/${month} ${bh}h`,
    };
  }

  if (mode === '30d') {
    return {
      key: dateStr,
      label: `${day}/${month}`,
    };
  }

  return {
    key: `${year}-${month}`,
    label: `${month}/${year}`,
  };
}

function evaluateComfort(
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
  if (tempC === null || humidityPct === null) {
    return { label: 'Optimal', tone: 'emerald' };
  }
  return { label: 'Optimal', tone: 'emerald' };
}

export function buildAutomationsPayload(
  automations: AutomationRecord[],
  devices: DeviceRecord[],
  rooms: RoomRecord[],
  selectedRoomNumeric: number | null,
  selectedSystem: SystemFilter = 'all'
): AutomationsPayload {
  const deviceMap = new Map(devices.map((d) => [d.id, d]));
  const roomMap = new Map(rooms.map((r) => [r.id, r]));

  const resolveDeviceRef = (entityId: string | null, entityName: string | null): AutomationDeviceRef | null => {
    if (!entityId) return null;
    const dev = deviceMap.get(entityId);
    if (!dev) {
      return {
        deviceId: entityId,
        name: entityName || entityId,
        roomId: null,
        roomName: 'Non répertorié',
        roomColor: '#64748b',
        isOnline: false,
        batteryPct: null,
        foundInInventory: false,
      };
    }
    const room = dev.roomId !== null ? roomMap.get(dev.roomId) : undefined;
    return {
      deviceId: dev.id,
      name: dev.customName || dev.name,
      roomId: dev.roomId,
      roomName: room?.name ?? 'Non assignée',
      roomColor: room?.color ?? '#64748b',
      isOnline: dev.isOnline,
      batteryPct: dev.lastBatteryPct,
      foundInInventory: true,
    };
  };

  // Enrichissement initial de chaque règle
  const allEnriched: EnrichedAutomation[] = automations.map((rule) => {
    const triggerMap = new Map<string, AutomationDeviceRef>();
    for (const c of rule.conditions) {
      if (c.category === 'device' && c.entityId) {
        const ref = resolveDeviceRef(c.entityId, c.entityName);
        if (ref) triggerMap.set(ref.deviceId, ref);
      }
    }

    const targetMap = new Map<string, AutomationDeviceRef>();
    for (const a of rule.actions) {
      if (a.category === 'device' && a.entityId) {
        const ref = resolveDeviceRef(a.entityId, a.entityName);
        if (ref) targetMap.set(ref.deviceId, ref);
      }
    }

    const triggerDevices = Array.from(triggerMap.values());
    const targetDevices = Array.from(targetMap.values());

    const ruleRoomsMap = new Map<number, { id: number; name: string; color: string }>();
    for (const dRef of [...triggerDevices, ...targetDevices]) {
      if (dRef.roomId !== null) {
        const rm = roomMap.get(dRef.roomId);
        if (rm) ruleRoomsMap.set(rm.id, { id: rm.id, name: rm.name, color: rm.color });
      }
    }

    const primaryTriggerCategory =
      rule.ruleType === 'scene'
        ? 'manual'
        : rule.conditions[0]?.category ?? 'other';

    const diagnostics: AutomationDiagnostic[] = [];
    const seenDevices = new Map<string, AutomationDeviceRef>();
    for (const dRef of [...triggerDevices, ...targetDevices]) {
      seenDevices.set(dRef.deviceId, dRef);
    }

    for (const dRef of seenDevices.values()) {
      if (!dRef.foundInInventory) {
        diagnostics.push({
          id: `${rule.id}-missing-${dRef.deviceId}`,
          ruleId: rule.id,
          ruleName: rule.name,
          severity: 'info',
          kind: 'missing_device',
          message: `Appareil « ${dRef.name} » (${dRef.deviceId}) absent de l'inventaire synchronisé.`,
        });
      } else if (rule.enabled && !dRef.isOnline) {
        diagnostics.push({
          id: `${rule.id}-offline-${dRef.deviceId}`,
          ruleId: rule.id,
          ruleName: rule.name,
          severity: 'warning',
          kind: 'offline_dependency',
          message: `Dépendance hors-ligne : « ${dRef.name} » est actuellement déconnecté.`,
        });
      }
    }

    for (const trig of triggerDevices) {
      if (rule.enabled && trig.foundInInventory && trig.batteryPct !== null && trig.batteryPct <= 20) {
        diagnostics.push({
          id: `${rule.id}-battery-${trig.deviceId}`,
          ruleId: rule.id,
          ruleName: rule.name,
          severity: 'warning',
          kind: 'low_battery_dependency',
          message: `Pile faible (${trig.batteryPct}%) sur le déclencheur « ${trig.name} ».`,
        });
      }
    }

    if (rule.ruleType === 'automation' && (rule.conditions.length === 0 || rule.actions.length === 0)) {
      diagnostics.push({
        id: `${rule.id}-empty`,
        ruleId: rule.id,
        ruleName: rule.name,
        severity: 'info',
        kind: 'empty_rule',
        message: 'Détails de conditions ou d’actions incomplets dans la réponse Tuya.',
      });
    }

    return {
      ...rule,
      primaryTriggerCategory,
      rooms: Array.from(ruleRoomsMap.values()),
      triggerDevices,
      targetDevices,
      diagnostics,
      health: !rule.enabled ? 'disabled' : diagnostics.some((d) => d.severity === 'warning') ? 'warning' : 'healthy',
    };
  });

  // Filtre par pièce et par système si sélectionnés en haut du dashboard
  const roomScopedRules =
    selectedRoomNumeric !== null
      ? allEnriched.filter((r) => r.rooms.some((rm) => rm.id === selectedRoomNumeric))
      : allEnriched;

  const scopedRules =
    selectedSystem === 'all'
      ? roomScopedRules
      : roomScopedRules.filter((r) => {
        if ((r.vendor ?? 'tuya') === selectedSystem) return true;
        return [...r.triggerDevices, ...r.targetDevices].some((ref) => {
          const dev = deviceMap.get(ref.deviceId);
          return dev
            ? normalizeSystems(dev.systems, dev.primaryVendor).includes(selectedSystem)
            : false;
        });
      });

  // Détection des conflits / chevauchements entre automatisations actives ciblant le même appareil
  const targetRulesByDevice = new Map<string, EnrichedAutomation[]>();
  for (const r of scopedRules) {
    if (!r.enabled || r.ruleType !== 'automation') continue;
    for (const target of r.targetDevices) {
      if (!target.foundInInventory) continue;
      const list = targetRulesByDevice.get(target.deviceId) ?? [];
      list.push(r);
      targetRulesByDevice.set(target.deviceId, list);
    }
  }

  let conflictsCount = 0;
  for (const [devId, rulesTargeting] of targetRulesByDevice.entries()) {
    if (rulesTargeting.length < 2) continue;
    conflictsCount += 1;
    const dev = deviceMap.get(devId);
    const devName = dev?.customName || dev?.name || devId;
    const namesList = rulesTargeting.map((x) => `« ${x.name} »`).join(', ');
    for (const r of rulesTargeting) {
      r.diagnostics.push({
        id: `${r.id}-conflict-${devId}`,
        ruleId: r.id,
        ruleName: r.name,
        severity: 'warning',
        kind: 'potential_conflict',
        message: `Cible partagée : « ${devName} » est aussi piloté par ${namesList}.`,
      });
      if (r.enabled) r.health = 'warning';
    }
  }

  // Trier : actives avec alerte -> actives saines -> désactivées
  scopedRules.sort((a, b) => {
    const score = (x: EnrichedAutomation) =>
      x.health === 'warning' ? 0 : x.health === 'healthy' ? 1 : 2;
    const diff = score(a) - score(b);
    return diff !== 0 ? diff : a.name.localeCompare(b.name);
  });

  // Insights globaux (dédupliqués par id)
  const insights: AutomationDiagnostic[] = [];
  for (const r of scopedRules) {
    for (const d of r.diagnostics) {
      insights.push(d);
    }
  }

  // Trigger breakdown
  const TRIGGER_LABELS: Record<string, string> = {
    device: 'Capteur / Appareil',
    timer: 'Horaire',
    weather: 'Météo',
    geofence: 'Géolocalisation',
    manual: 'Manuel (Tap-to-Run)',
    other: 'Autre',
  };
  const triggerCounts = new Map<string, number>();
  for (const r of scopedRules) {
    triggerCounts.set(
      r.primaryTriggerCategory,
      (triggerCounts.get(r.primaryTriggerCategory) ?? 0) + 1
    );
  }
  const triggerBreakdown = Array.from(triggerCounts.entries())
    .map(([category, count]) => ({
      category,
      label: TRIGGER_LABELS[category] ?? category,
      count,
    }))
    .sort((a, b) => b.count - a.count);

  // Top appareils pivots
  const deviceStatsMap = new Map<
    string,
    {
      deviceId: string;
      name: string;
      roomName: string;
      roomColor: string;
      triggerRules: Set<string>;
      actionRules: Set<string>;
      allRules: Set<string>;
      isOnline: boolean;
    }
  >();

  for (const r of scopedRules) {
    for (const td of r.triggerDevices) {
      if (!td.foundInInventory) continue;
      const entry = deviceStatsMap.get(td.deviceId) ?? {
        deviceId: td.deviceId,
        name: td.name,
        roomName: td.roomName,
        roomColor: td.roomColor,
        triggerRules: new Set<string>(),
        actionRules: new Set<string>(),
        allRules: new Set<string>(),
        isOnline: td.isOnline,
      };
      entry.triggerRules.add(r.id);
      entry.allRules.add(r.id);
      deviceStatsMap.set(td.deviceId, entry);
    }
    for (const ad of r.targetDevices) {
      if (!ad.foundInInventory) continue;
      const entry = deviceStatsMap.get(ad.deviceId) ?? {
        deviceId: ad.deviceId,
        name: ad.name,
        roomName: ad.roomName,
        roomColor: ad.roomColor,
        triggerRules: new Set<string>(),
        actionRules: new Set<string>(),
        allRules: new Set<string>(),
        isOnline: ad.isOnline,
      };
      entry.actionRules.add(r.id);
      entry.allRules.add(r.id);
      deviceStatsMap.set(ad.deviceId, entry);
    }
  }

  const topDevices = Array.from(deviceStatsMap.values())
    .map((e) => ({
      deviceId: e.deviceId,
      name: e.name,
      roomName: e.roomName,
      roomColor: e.roomColor,
      asTriggerCount: e.triggerRules.size,
      asActionCount: e.actionRules.size,
      totalRules: e.allRules.size,
      isOnline: e.isOnline,
    }))
    .sort((a, b) => b.totalRules - a.totalRules)
    .slice(0, 8);

  // Couverture par pièce
  const roomCovMap = new Map<
    number,
    { roomId: number; roomName: string; roomColor: string; rules: Set<string>; activeRules: Set<string> }
  >();
  for (const rm of rooms) {
    roomCovMap.set(rm.id, {
      roomId: rm.id,
      roomName: rm.name,
      roomColor: rm.color,
      rules: new Set(),
      activeRules: new Set(),
    });
  }
  for (const r of allEnriched) {
    for (const rm of r.rooms) {
      const cov = roomCovMap.get(rm.id);
      if (cov) {
        cov.rules.add(r.id);
        if (r.enabled) cov.activeRules.add(r.id);
      }
    }
  }
  const roomCoverage = Array.from(roomCovMap.values())
    .map((c) => ({
      roomId: c.roomId,
      roomName: c.roomName,
      roomColor: c.roomColor,
      rulesCount: c.rules.size,
      activeRulesCount: c.activeRules.size,
    }))
    .sort((a, b) => b.rulesCount - a.rulesCount);

  const coveredDevicesCount = deviceStatsMap.size;
  const totalDevicesCount = devices.filter(
    (d) =>
      (selectedRoomNumeric === null || d.roomId === selectedRoomNumeric) &&
      (selectedSystem === 'all' ||
        normalizeSystems(d.systems, d.primaryVendor).includes(selectedSystem))
  ).length;
  const coveredRoomsCount = roomCoverage.filter((rc) => rc.rulesCount > 0).length;

  const lastSyncedAt =
    scopedRules.length > 0
      ? scopedRules.reduce(
        (latest, r) => (r.syncedAt > latest ? r.syncedAt : latest),
        scopedRules[0].syncedAt
      )
      : null;

  return {
    summary: {
      totalCount: scopedRules.length,
      automationsCount: scopedRules.filter((r) => r.ruleType === 'automation').length,
      scenesCount: scopedRules.filter((r) => r.ruleType === 'scene').length,
      enabledCount: scopedRules.filter((r) => r.enabled).length,
      disabledCount: scopedRules.filter((r) => !r.enabled).length,
      healthyCount: scopedRules.filter((r) => r.health === 'healthy').length,
      warningCount: scopedRules.filter((r) => r.health === 'warning').length,
      conflictsCount,
      coveredDevicesCount,
      totalDevicesCount,
      coveredRoomsCount,
      lastSyncedAt,
    },
    triggerBreakdown,
    topDevices,
    roomCoverage,
    insights,
    rules: scopedRules,
  };
}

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

  interface PerKwhContribAcc {
    id: string;
    name: string;
    vatRatePct: number;
    costHtEur: number;
    costTtcEur: number;
  }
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
  const energyByRoomAcc = new Map<
    string,
    { id: string; name: string; color: string; energyKwh: number; costEur: number; powerSamples: number[]; maxPowerW: number }
  >();
  const energyByDeviceAcc = new Map<
    string,
    { id: string; name: string; color: string; roomName: string; excludeFromTotals: boolean; energyKwh: number; costEur: number; powerSamples: number[]; maxPowerW: number }
  >();

  // Pour le talon nocturne (02h00 - 05h00 Paris)
  const nightPowerBySlot = new Map<string, number>();

  // Pour la série temporelle
  interface BucketState {
    bucket: string;
    label: string;
    byRoomEnergy: Record<string, number>;
    byRoomCost: Record<string, number>;
    byRoomDevicePower: Record<string, Record<string, { sum: number; count: number }>>;
    byDeviceEnergy: Record<string, number>;
    byDeviceCost: Record<string, number>;
    byDevicePower: Record<string, { sum: number; count: number }>;
    byRoomTemp: Record<string, { sum: number; count: number }>;
    byRoomHumidity: Record<string, { sum: number; count: number }>;
  }

  const buckets = new Map<string, BucketState>();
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

  // Intégration compteur Linky (Conso API) : référence globale sur jours publiés + poste « Autres / Non mesuré »
  const energyMeterReadings = meterReadings.filter(
    (m) => (m.granularity === 'daily_kwh' || m.granularity === 'load_curve_30m') && m.energyKwh !== null
  );
  const curveDates = new Set(
    energyMeterReadings.filter((m) => m.granularity === 'load_curve_30m').map((m) => m.dateKey)
  );
  const publishedMeterDates = new Set(energyMeterReadings.map((m) => m.dateKey));
  const sortedPublishedDates = Array.from(publishedMeterDates).sort();
  const lastPublishedDate =
    sortedPublishedDates.length > 0 ? sortedPublishedDates[sortedPublishedDates.length - 1] : null;

  const meterEnabled = Boolean(env.consoApiConfigured || env.consoApiConnected || energyMeterReadings.length > 0);
  const meterActiveInView =
    selectedRoomNumeric === null &&
    (selectedSystem === 'all' || selectedSystem === 'conso_api') &&
    energyMeterReadings.length > 0;

  let periodMeterEnergyKwh = 0;
  let periodMeterCostEur = 0;
  let periodMeasuredOnMeterDaysKwh = 0;
  let periodUnmeasuredEnergyKwh = 0;
  let periodUnmeasuredCostEur = 0;
  let todayLiveMeasuredKwh = 0;

  if (meterActiveInView) {
    // Calculer les énergies/coûts mesurés par bucket et distinguer jours publiés Linky vs jour J temps réel
    const measuredByBucket = new Map<
      string,
      { energyKwh: number; costEur: number; hpKwh: number; hcKwh: number; baseKwh: number; hpCost: number; hcCost: number; baseCost: number }
    >();
    const dayPeriodMixByDate = new Map<
      string,
      { hpKwh: number; hcKwh: number; baseKwh: number; totalKwh: number }
    >();

    for (const r of filteredReadings) {
      const dev = deviceMap.get(r.deviceId);
      if (!dev || dev.excludeFromTotals) continue;
      const e = r.energyKwh ?? 0;
      if (e <= 0) continue;
      const dt = new Date(r.recordedAt);
      const { dateStr } = getParisDateAndTime(dt);
      const { key: bk } = getBucketInfo(dt, range, effectiveHours, slotMinutes24h);
      const c = computeReadingCost(dt, e, tariffs);

      const mb = measuredByBucket.get(bk) ?? {
        energyKwh: 0,
        costEur: 0,
        hpKwh: 0,
        hcKwh: 0,
        baseKwh: 0,
        hpCost: 0,
        hcCost: 0,
        baseCost: 0,
      };
      mb.energyKwh += e;
      mb.costEur += c.costEur;
      if (c.periodType === 'HP') {
        mb.hpKwh += e;
        mb.hpCost += c.costEur;
      } else if (c.periodType === 'HC') {
        mb.hcKwh += e;
        mb.hcCost += c.costEur;
      } else {
        mb.baseKwh += e;
        mb.baseCost += c.costEur;
      }
      measuredByBucket.set(bk, mb);

      const dm = dayPeriodMixByDate.get(dateStr) ?? {
        hpKwh: 0,
        hcKwh: 0,
        baseKwh: 0,
        totalKwh: 0,
      };
      dm.totalKwh += e;
      if (c.periodType === 'HP') dm.hpKwh += e;
      else if (c.periodType === 'HC') dm.hcKwh += e;
      else dm.baseKwh += e;
      dayPeriodMixByDate.set(dateStr, dm);

      if (publishedMeterDates.has(dateStr)) {
        periodMeasuredOnMeterDaysKwh += e;
      } else if (!lastPublishedDate || dateStr > lastPublishedDate) {
        todayLiveMeasuredKwh += e;
      }
    }

    const meterByBucket = new Map<
      string,
      {
        label: string;
        energyKwh: number;
        costEur: number;
        energyCostEur: number;
        energyCostHtEur: number;
        varContribEur: number;
        varContribHtEur: number;
        perKwhItems: Map<string, PerKwhContribAcc>;
        hpKwh: number;
        hcKwh: number;
        baseKwh: number;
        hpCost: number;
        hcCost: number;
        baseCost: number;
      }
    >();

    for (const m of energyMeterReadings) {
      const usePoint =
        m.granularity === 'load_curve_30m' ||
        (m.granularity === 'daily_kwh' && !curveDates.has(m.dateKey));
      if (!usePoint) continue;

      const ts = new Date(m.recordedAt).getTime();
      if (ts < startMs || ts > endMs) continue;

      const e = m.energyKwh ?? 0;
      if (e <= 0) continue;

      const slices: Array<{ sliceDate: Date; sliceEnergy: number }> =
        bucketMode === '24h' && slotMinutes24h === 15 && m.granularity === 'load_curve_30m'
          ? [
              { sliceDate: new Date(ts), sliceEnergy: e / 2 },
              { sliceDate: new Date(ts + 15 * 60_000), sliceEnergy: e / 2 },
            ]
          : [{ sliceDate: new Date(ts), sliceEnergy: e }];

      for (const { sliceDate: dt, sliceEnergy } of slices) {
        const { key: bk, label: bLabel } = getBucketInfo(
          dt,
          range,
          effectiveHours,
          slotMinutes24h
        );

        const acc = meterByBucket.get(bk) ?? {
          label: bLabel,
          energyKwh: 0,
          costEur: 0,
          energyCostEur: 0,
          energyCostHtEur: 0,
          varContribEur: 0,
          varContribHtEur: 0,
          perKwhItems: new Map<string, PerKwhContribAcc>(),
          hpKwh: 0,
          hcKwh: 0,
          baseKwh: 0,
          hpCost: 0,
          hcCost: 0,
          baseCost: 0,
        };

        if (m.granularity === 'load_curve_30m') {
          const c = computeReadingCost(dt, sliceEnergy, tariffs);
          acc.energyKwh += sliceEnergy;
          acc.costEur += c.costEur;
          acc.energyCostEur += c.energyCostEur;
          acc.energyCostHtEur += c.energyCostHtEur;
          acc.varContribEur += c.variableContributionsCostEur;
          acc.varContribHtEur += c.variableContributionsCostHtEur;
          accumulatePerKwhContribs(c.tariff, sliceEnergy, 1, acc.perKwhItems);
          if (c.periodType === 'HP') {
            acc.hpKwh += sliceEnergy;
            acc.hpCost += c.costEur;
          } else if (c.periodType === 'HC') {
            acc.hcKwh += sliceEnergy;
            acc.hcCost += c.costEur;
          } else {
            acc.baseKwh += sliceEnergy;
            acc.baseCost += c.costEur;
          }
        } else {
          // Repli daily_kwh (> 7j) : si des données HP/HC existent sur ce jour, pondérer HP vs HC
          const dm = dayPeriodMixByDate.get(m.dateKey);
          if (dm && dm.totalKwh > 0 && (dm.hpKwh > 0 || dm.hcKwh > 0)) {
            const hpRatio = dm.hpKwh / dm.totalKwh;
            const hcRatio = dm.hcKwh / dm.totalKwh;
            const hpPart = sliceEnergy * hpRatio;
            const hcPart = sliceEnergy * hcRatio;
            const basePart = Math.max(0, sliceEnergy - hpPart - hcPart);
            const middayCost = computeReadingCost(dt, sliceEnergy, tariffs);
            acc.energyKwh += sliceEnergy;
            if (middayCost.periodType === 'BASE') {
              acc.costEur += middayCost.costEur;
              acc.energyCostEur += middayCost.energyCostEur;
              acc.energyCostHtEur += middayCost.energyCostHtEur;
              acc.varContribEur += middayCost.variableContributionsCostEur;
              acc.varContribHtEur += middayCost.variableContributionsCostHtEur;
              accumulatePerKwhContribs(middayCost.tariff, sliceEnergy, 1, acc.perKwhItems);
              acc.baseKwh += sliceEnergy;
              acc.baseCost += middayCost.costEur;
            } else {
              const hpDt = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate(), 12, 0, 0));
              const hcDt = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate(), 2, 0, 0));
              const hpC = computeReadingCost(hpDt, hpPart, tariffs);
              const hcC = computeReadingCost(hcDt, hcPart, tariffs);
              const bC = computeReadingCost(dt, basePart, tariffs);
              acc.costEur += hpC.costEur + hcC.costEur + bC.costEur;
              acc.energyCostEur += hpC.energyCostEur + hcC.energyCostEur + bC.energyCostEur;
              acc.energyCostHtEur += hpC.energyCostHtEur + hcC.energyCostHtEur + bC.energyCostHtEur;
              acc.varContribEur +=
                hpC.variableContributionsCostEur +
                hcC.variableContributionsCostEur +
                bC.variableContributionsCostEur;
              acc.varContribHtEur +=
                hpC.variableContributionsCostHtEur +
                hcC.variableContributionsCostHtEur +
                bC.variableContributionsCostHtEur;
              accumulatePerKwhContribs(hpC.tariff, hpPart, 1, acc.perKwhItems);
              accumulatePerKwhContribs(hcC.tariff, hcPart, 1, acc.perKwhItems);
              accumulatePerKwhContribs(bC.tariff, basePart, 1, acc.perKwhItems);
              acc.hpKwh += hpPart;
              acc.hcKwh += hcPart;
              acc.baseKwh += basePart;
              acc.hpCost += hpC.costEur;
              acc.hcCost += hcC.costEur;
              acc.baseCost += bC.costEur;
            }
          } else {
            const c = computeReadingCost(dt, sliceEnergy, tariffs);
            acc.energyKwh += sliceEnergy;
            acc.costEur += c.costEur;
            acc.energyCostEur += c.energyCostEur;
            acc.energyCostHtEur += c.energyCostHtEur;
            acc.varContribEur += c.variableContributionsCostEur;
            acc.varContribHtEur += c.variableContributionsCostHtEur;
            accumulatePerKwhContribs(c.tariff, sliceEnergy, 1, acc.perKwhItems);
            if (c.periodType === 'HP') {
              acc.hpKwh += sliceEnergy;
              acc.hpCost += c.costEur;
            } else if (c.periodType === 'HC') {
              acc.hcKwh += sliceEnergy;
              acc.hcCost += c.costEur;
            } else {
              acc.baseKwh += sliceEnergy;
              acc.baseCost += c.costEur;
            }
          }
        }

        meterByBucket.set(bk, acc);
      }
      periodMeterEnergyKwh += e;
    }

    for (const [bk, mAcc] of meterByBucket.entries()) {
      periodMeterCostEur += mAcc.costEur;
      const mb = measuredByBucket.get(bk);
      const measuredE = mb?.energyKwh ?? 0;
      const measuredC = mb?.costEur ?? 0;
      const unmKwh = Math.max(0, mAcc.energyKwh - measuredE);
      const unmCost = Math.max(0, mAcc.costEur - measuredC);

      if (unmKwh > 0.0001 || unmCost > 0.001) {
        let targetBucket = buckets.get(bk);
        if (!targetBucket) {
          targetBucket = {
            bucket: bk,
            label: mAcc.label,
            byRoomEnergy: {},
            byRoomCost: {},
            byRoomDevicePower: {},
            byDeviceEnergy: {},
            byDeviceCost: {},
            byDevicePower: {},
            byRoomTemp: {},
            byRoomHumidity: {},
          };
          buckets.set(bk, targetBucket);
        }

        targetBucket.byRoomEnergy.unmeasured =
          (targetBucket.byRoomEnergy.unmeasured ?? 0) + unmKwh;
        targetBucket.byRoomCost.unmeasured =
          (targetBucket.byRoomCost.unmeasured ?? 0) + unmCost;
        targetBucket.byDeviceEnergy.unmeasured =
          (targetBucket.byDeviceEnergy.unmeasured ?? 0) + unmKwh;
        targetBucket.byDeviceCost.unmeasured =
          (targetBucket.byDeviceCost.unmeasured ?? 0) + unmCost;

        periodUnmeasuredEnergyKwh += unmKwh;
        periodUnmeasuredCostEur += unmCost;
        periodEnergyKwh += unmKwh;
        periodCostEur += unmCost;

        const unmShare = mAcc.costEur > 0 ? unmCost / mAcc.costEur : 0;
        if (unmShare > 0) {
          periodEnergyCostEur += mAcc.energyCostEur * unmShare;
          periodEnergyCostHtEur += mAcc.energyCostHtEur * unmShare;
          periodVarContribEur += mAcc.varContribEur * unmShare;
          periodVarContribHtEur += mAcc.varContribHtEur * unmShare;
          for (const [k, item] of mAcc.perKwhItems.entries()) {
            const existing = perKwhContribMap.get(k);
            if (existing) {
              existing.costHtEur += item.costHtEur * unmShare;
              existing.costTtcEur += item.costTtcEur * unmShare;
            } else {
              perKwhContribMap.set(k, {
                ...item,
                costHtEur: item.costHtEur * unmShare,
                costTtcEur: item.costTtcEur * unmShare,
              });
            }
          }
        }

        const surplusHp = Math.max(0, mAcc.hpKwh - (mb?.hpKwh ?? 0));
        const surplusHc = Math.max(0, mAcc.hcKwh - (mb?.hcKwh ?? 0));
        const surplusBase = Math.max(0, mAcc.baseKwh - (mb?.baseKwh ?? 0));
        const surplusSum = surplusHp + surplusHc + surplusBase;
        if (surplusSum > 0) {
          hpEnergyKwh += unmKwh * (surplusHp / surplusSum);
          hcEnergyKwh += unmKwh * (surplusHc / surplusSum);
          baseEnergyKwh += unmKwh * (surplusBase / surplusSum);
          const surplusHpCost = Math.max(0, mAcc.hpCost - (mb?.hpCost ?? 0));
          const surplusHcCost = Math.max(0, mAcc.hcCost - (mb?.hcCost ?? 0));
          const surplusBaseCost = Math.max(0, mAcc.baseCost - (mb?.baseCost ?? 0));
          const costSum = surplusHpCost + surplusHcCost + surplusBaseCost;
          if (costSum > 0) {
            hpCostEur += unmCost * (surplusHpCost / costSum);
            hcCostEur += unmCost * (surplusHcCost / costSum);
            baseCostEur += unmCost * (surplusBaseCost / costSum);
          } else {
            baseCostEur += unmCost;
          }
        } else {
          baseEnergyKwh += unmKwh;
          baseCostEur += unmCost;
        }
      }
    }

    if (periodUnmeasuredEnergyKwh > 0.001) {
      const avgPowerUnmeasured =
        effectiveHours > 0 ? round2((periodUnmeasuredEnergyKwh * 1000) / effectiveHours) : 0;
      energyByRoomAcc.set('unmeasured', {
        id: 'unmeasured',
        name: 'Autres / Non mesuré',
        color: '#64748b',
        energyKwh: periodUnmeasuredEnergyKwh,
        costEur: periodUnmeasuredCostEur,
        powerSamples: avgPowerUnmeasured > 0 ? [avgPowerUnmeasured] : [],
        maxPowerW: avgPowerUnmeasured,
      });
      energyByDeviceAcc.set('unmeasured', {
        id: 'unmeasured',
        name: 'Autres / Non mesuré',
        color: '#64748b',
        roomName: 'Linky',
        excludeFromTotals: false,
        energyKwh: periodUnmeasuredEnergyKwh,
        costEur: periodUnmeasuredCostEur,
        powerSamples: avgPowerUnmeasured > 0 ? [avgPowerUnmeasured] : [],
        maxPowerW: avgPowerUnmeasured,
      });
    }
  }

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
  const nightValues = Array.from(nightPowerBySlot.values()).filter((v) => v > 0).sort((a, b) => a - b);
  let standbyPowerW = 0;
  if (nightValues.length > 0) {
    const idx = Math.floor(nightValues.length * 0.15);
    standbyPowerW = round2(nightValues[idx]);
  }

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
      const unmKwh = Math.max(0, mBucket.energyKwh - (measBucket?.energyKwh ?? 0));
      const unmCost = Math.max(0, mBucket.costEur - (measBucket?.costEur ?? 0));
      prevEnergyKwhAcc += unmKwh;
      prevCostEurAcc += unmCost;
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
    const monthStartMs = getParisMonthStartMs(nowYear, nowMonth);
    const nowMs = now.getTime();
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

    currentMonthSubscriptionEur = mtdFixed.subscriptionCostEur;
    currentMonthFixedContributionsEur = mtdFixed.fixedContributionsCostEur;
    currentMonthActualEnergyKwh = round3(mtdEnergyKwh);
    currentMonthActualCostEur = round2(
      mtdVariableCostEur + mtdFixed.subscriptionCostEur + mtdFixed.fixedContributionsCostEur
    );

    if (mtdEnergyKwh > 0) {
      projectedMonthEnergyKwh = round2((mtdEnergyKwh / elapsedDaysInMonth) * daysInMonth);
      projectedMonthCostEur = round2(
        (mtdVariableCostEur / elapsedDaysInMonth) * daysInMonth +
          monthlySub +
          monthlyFixedContribTtc
      );
    }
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

  // Agrégation des Contact Sensors (capteurs d'ouverture)
  const contactDevices = filteredDevices.filter(
    (d) => d.category === 'contact' || Boolean(d.dpConfig?.contact) || d.lastContactOpen !== null
  );

  const contactActivityBuckets = new Map<string, ContactActivityPoint>();
  const contactEvents: ContactEventItem[] = [];
  const contactSensors: ContactSensorStat[] = [];

  for (const dev of contactDevices) {
    const devName = dev.customName || dev.name;
    const room = dev.roomId !== null ? roomMap.get(dev.roomId) : undefined;
    const roomName = room?.name ?? 'Non assignée';
    const roomColor = room?.color ?? '#64748b';

    const devReadings = filteredReadings
      .filter((r) => r.deviceId === dev.id && r.contactOpen !== null)
      .sort((a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime());

    let openEventsCount = 0;
    let openMinutes = 0;
    let lastOpenedAt: string | null = null;
    let prevState: boolean | null = null;

    for (let i = 0; i < devReadings.length; i++) {
      const r = devReadings[i];
      const isOpen = r.contactOpen === true;
      const isTransition = prevState === null ? isOpen : prevState !== isOpen;

      if (isOpen && (prevState === null || prevState === false)) {
        openEventsCount += 1;
      }
      if (isOpen) {
        lastOpenedAt = r.recordedAt;
        const curMs = new Date(r.recordedAt).getTime();
        const nextMs =
          i + 1 < devReadings.length
            ? new Date(devReadings[i + 1].recordedAt).getTime()
            : now.getTime();
        const deltaMin = Math.min(60, Math.max(1, Math.round((nextMs - curMs) / 60_000)));
        openMinutes += deltaMin;
      }

      const dt = new Date(r.recordedAt);
      const { key: bucketKey, label: bucketLabel } = getBucketInfo(
        dt,
        range,
        effectiveHours,
        slotMinutes24h
      );
      const act = contactActivityBuckets.get(bucketKey) ?? {
        bucket: bucketKey,
        label: bucketLabel,
        openCount: 0,
        transitionsCount: 0,
      };
      if (isOpen) act.openCount += 1;
      if (isTransition) act.transitionsCount += 1;
      contactActivityBuckets.set(bucketKey, act);

      contactEvents.push({
        id: `${dev.id}-${r.id}-${r.recordedAt}`,
        deviceId: dev.id,
        deviceName: devName,
        roomId: dev.roomId,
        roomName,
        roomColor,
        recordedAt: r.recordedAt,
        isOpen,
        prevIsOpen: prevState,
        isTransition,
      });

      prevState = isOpen;
    }

    if (!lastOpenedAt && dev.lastContactOpen === true && dev.lastSeenAt) {
      lastOpenedAt = dev.lastSeenAt;
    }

    contactSensors.push({
      deviceId: dev.id,
      name: devName,
      roomId: dev.roomId,
      roomName,
      roomColor,
      isOnline: dev.isOnline,
      isOpen: dev.lastContactOpen,
      batteryPct: dev.lastBatteryPct,
      lastSeenAt: dev.lastSeenAt,
      lastOpenedAt,
      openEventsCount,
      openMinutes,
    });
  }

  contactSensors.sort((a, b) => {
    const aOpen = a.isOpen === true ? 0 : 1;
    const bOpen = b.isOpen === true ? 0 : 1;
    if (aOpen !== bOpen) return aOpen - bOpen;
    return a.name.localeCompare(b.name);
  });

  contactEvents.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));

  const contacts: ContactsPayload = {
    summary: {
      totalSensors: contactSensors.length,
      openCountNow: contactSensors.filter((s) => s.isOpen === true).length,
      closedCountNow: contactSensors.filter((s) => s.isOpen === false).length,
      onlineCount: contactSensors.filter((s) => s.isOnline).length,
      lowBatteryCount: contactSensors.filter((s) => s.batteryPct !== null && s.batteryPct <= 20)
        .length,
      totalOpenEventsPeriod: contactSensors.reduce((sum, s) => sum + s.openEventsCount, 0),
      totalOpenMinutesPeriod: contactSensors.reduce((sum, s) => sum + s.openMinutes, 0),
    },
    sensors: contactSensors,
    events: contactEvents.slice(0, 400),
    activitySeries: Array.from(contactActivityBuckets.values()).sort((a, b) =>
      a.bucket.localeCompare(b.bucket)
    ),
  };

  const formatCoverStateLabel = (
    state: CoverHistoryState,
    openPct: number | null
  ): string => {
    if (state === 'closed') return openPct !== null ? `Fermé (${openPct}%)` : 'Fermé';
    if (state === 'open') return openPct !== null ? `Ouvert (${openPct}%)` : 'Ouvert';
    if (state === 'partial') return openPct !== null ? `Partiel (${openPct}%)` : 'Partiel';
    return 'Inconnu / RTS';
  };

  // Agrégation historique des Volets & Stores
  const coverDevices = filteredDevices.filter((d) => extractCoverSummary(d) !== null);
  const coverActivityBuckets = new Map<string, CoverActivityPoint>();
  const coverEvents: CoverEventItem[] = [];
  const coversByDevice: Record<string, CoverDeviceHistoryStat> = {};

  for (const dev of coverDevices) {
    const devName = dev.customName || dev.name;
    const room = dev.roomId !== null ? roomMap.get(dev.roomId) : undefined;
    const roomName = room?.name ?? 'Non assignée';
    const roomColor = room?.color ?? '#64748b';

    const devReadings = filteredReadings
      .filter(
        (r) =>
          r.deviceId === dev.id &&
          ((r.coverState !== undefined && r.coverState !== null) ||
            (r.coverOpenPct !== undefined && r.coverOpenPct !== null))
      )
      .sort((a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime());

    let prevState: CoverHistoryState | null = null;
    let prevOpenPct: number | null = null;
    let movementsCount = 0;
    let lastMovedAt: string | null = null;

    for (const r of devReadings) {
      const openPct =
        r.coverOpenPct !== undefined && r.coverOpenPct !== null
          ? Math.round(r.coverOpenPct)
          : null;
      const state: CoverHistoryState =
        r.coverState ??
        (openPct === 0
          ? 'closed'
          : openPct === 100
            ? 'open'
            : openPct !== null
              ? 'partial'
              : 'unknown');

      const pctChanged =
        prevOpenPct !== null && openPct !== null && Math.abs(openPct - prevOpenPct) >= 1;
      const stateChanged = prevState !== null && prevState !== state;
      const isTransition = prevState === null ? false : Boolean(stateChanged || pctChanged);

      if (isTransition) {
        movementsCount += 1;
        lastMovedAt = r.recordedAt;
      }

      const dt = new Date(r.recordedAt);
      const { key: bucketKey, label: bucketLabel } = getBucketInfo(
        dt,
        range,
        effectiveHours,
        slotMinutes24h
      );
      const act = coverActivityBuckets.get(bucketKey) ?? {
        bucket: bucketKey,
        label: bucketLabel,
        openCount: 0,
        transitionsCount: 0,
      };
      if (state === 'open' || state === 'partial') act.openCount += 1;
      if (isTransition) act.transitionsCount += 1;
      coverActivityBuckets.set(bucketKey, act);

      coverEvents.push({
        id: `cov-${dev.id}-${r.id}-${r.recordedAt}`,
        deviceId: dev.id,
        deviceName: devName,
        roomId: dev.roomId,
        roomName,
        roomColor,
        recordedAt: r.recordedAt,
        state,
        stateLabel: formatCoverStateLabel(state, openPct),
        openPct,
        prevState,
        prevOpenPct,
        deltaPct:
          prevOpenPct !== null && openPct !== null ? Math.round(openPct - prevOpenPct) : null,
        isTransition,
      });

      prevState = state;
      prevOpenPct = openPct;
    }

    coversByDevice[dev.id] = {
      deviceId: dev.id,
      movementsCount,
      lastMovedAt,
    };
  }

  coverEvents.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));

  const covers: CoversPayload = {
    byDevice: coversByDevice,
    events: coverEvents.slice(0, 400),
    activitySeries: Array.from(coverActivityBuckets.values()).sort((a, b) =>
      a.bucket.localeCompare(b.bucket)
    ),
  };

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

  // Consolidation des journaux d'événements par domaine (contact, cover, hvac, security)
  const deviceEventsByDomain: Record<DeviceEventDomain, EnrichedDeviceEventItem[]> = {
    contact: [],
    cover: [],
    hvac: [],
    security: [],
  };

  for (const ev of deviceEvents) {
    if (!filteredDeviceIds.has(ev.deviceId)) continue;
    const ts = new Date(ev.occurredAt).getTime();
    if (Number.isNaN(ts) || ts < startMs || ts > endMs) continue;
    const dev = deviceMap.get(ev.deviceId);
    const room =
      ev.roomId !== null
        ? roomMap.get(ev.roomId)
        : dev?.roomId !== null && dev?.roomId !== undefined
          ? roomMap.get(dev.roomId)
          : undefined;
    deviceEventsByDomain[ev.domain].push({
      id: `de-${ev.id}`,
      deviceId: ev.deviceId,
      deviceName: dev ? dev.customName || dev.name : ev.deviceId,
      roomName: room?.name ?? 'Non assignée',
      roomColor: room?.color ?? '#64748b',
      vendor: ev.vendor,
      domain: ev.domain,
      eventType: ev.eventType,
      severity: ev.severity,
      source: ev.source,
      origin: ev.origin,
      summary: ev.summary,
      prevValue: ev.prevValue,
      newValue: ev.newValue,
      occurredAt: ev.occurredAt,
    });
  }

  const hasNearbyDomainEvent = (
    list: EnrichedDeviceEventItem[],
    deviceId: string,
    occurredMs: number
  ): boolean =>
    list.some(
      (item) =>
        item.deviceId === deviceId &&
        Math.abs(new Date(item.occurredAt).getTime() - occurredMs) <= 15_000
    );

  // Fusionne sans doublon les transitions historiques issues de metric_readings pour Ouvertures
  for (const ce of contactEvents) {
    if (!ce.isTransition) continue;
    const ms = new Date(ce.recordedAt).getTime();
    if (Number.isNaN(ms) || hasNearbyDomainEvent(deviceEventsByDomain.contact, ce.deviceId, ms)) {
      continue;
    }
    const dev = deviceMap.get(ce.deviceId);
    deviceEventsByDomain.contact.push({
      id: `legacy-ct-${ce.id}`,
      deviceId: ce.deviceId,
      deviceName: ce.deviceName,
      roomName: ce.roomName,
      roomColor: ce.roomColor,
      vendor: dev?.primaryVendor ?? 'tuya',
      domain: 'contact',
      eventType: ce.isOpen ? 'contact_open' : 'contact_closed',
      severity: ce.isOpen ? 'warning' : 'info',
      source: 'state_diff',
      origin: 'Relevé périodique',
      summary: ce.isOpen ? 'Ouverture détectée' : 'Fermeture détectée',
      prevValue:
        ce.prevIsOpen === null ? null : ce.prevIsOpen ? 'Ouvert' : 'Fermé',
      newValue: ce.isOpen ? 'Ouvert' : 'Fermé',
      occurredAt: ce.recordedAt,
    });
  }

  // Fusionne sans doublon les transitions historiques issues de metric_readings pour Volets & Stores
  for (const cv of coverEvents) {
    if (!cv.isTransition) continue;
    const ms = new Date(cv.recordedAt).getTime();
    if (Number.isNaN(ms) || hasNearbyDomainEvent(deviceEventsByDomain.cover, cv.deviceId, ms)) {
      continue;
    }
    const dev = deviceMap.get(cv.deviceId);
    deviceEventsByDomain.cover.push({
      id: `legacy-cv-${cv.id}`,
      deviceId: cv.deviceId,
      deviceName: cv.deviceName,
      roomName: cv.roomName,
      roomColor: cv.roomColor,
      vendor: dev?.primaryVendor ?? 'somfy',
      domain: 'cover',
      eventType: 'cover_position',
      severity: 'info',
      source: 'state_diff',
      origin: 'Relevé périodique',
      summary: `Position : ${cv.stateLabel}`,
      prevValue:
        cv.prevState !== null
          ? formatCoverStateLabel(cv.prevState, cv.prevOpenPct)
          : null,
      newValue: cv.stateLabel,
      occurredAt: cv.recordedAt,
    });
  }

  for (const domainKey of ['contact', 'cover', 'hvac', 'security'] as const) {
    deviceEventsByDomain[domainKey].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    deviceEventsByDomain[domainKey] = deviceEventsByDomain[domainKey].slice(0, 400);
  }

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
