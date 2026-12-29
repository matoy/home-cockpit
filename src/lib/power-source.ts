import {
  isTuyaBatteryDpCode,
  parseTuyaBatteryValue,
  TUYA_BATTERY_DP_CODES,
} from '@/lib/vendors/tuya/dp-parser';
import type { DpConfig, RawDpStatus } from '@/types';

export const POWER_TYPE_DP_CODES = [
  'power_type',
  'supply_type',
  'power_supply',
] as const;

export const BATTERY_FALLBACK_TUYA_CATEGORIES = new Set(['mcs', 'pir']);

export const HYBRID_PIR_DP_CODES = new Set([
  'pir',
  'pir_state',
  'pir_sensitivity',
  'pir_time',
  'pir_keep_time',
]);

export type DevicePowerSourceKind = 'battery' | 'mains';
export type DevicePowerSourceTone = 'emerald' | 'amber' | 'rose' | 'slate';

export interface DevicePowerSourceInfo {
  kind: DevicePowerSourceKind;
  batteryPct: number | null;
  isMains: boolean;
  isLowBattery: boolean;
  tone: DevicePowerSourceTone;
}

export interface PowerSourceDeviceLike {
  lastBatteryPct?: number | null;
  batteryPct?: number | null;
  dpConfig?: DpConfig;
  tuyaCategory?: string | null;
  lastRawStatus?: RawDpStatus[] | null;
}

export interface ConnectivityBatterySensorLike {
  name: string;
  isOnline: boolean;
  batteryPct: number | null;
  isMains?: boolean;
  isLowBattery?: boolean;
}

export interface ConnectivityBatteryStats<T extends ConnectivityBatterySensorLike> {
  batterySensors: T[];
  totalCount: number;
  onlineCount: number;
  withBattery: Array<T & { batteryPct: number }>;
  lowBatteryCount: number;
  avgBatteryPct: number | null;
  minBatteryPct: number | null;
}

const POWER_TYPE_CODE_SET = new Set<string>(POWER_TYPE_DP_CODES);

function clampBatteryPct(raw: number): number {
  return Math.max(0, Math.min(100, Math.round(raw)));
}

export const LOW_BATTERY_THRESHOLD = 20;

export function isBatteryLow(
  batteryPct: number | null | undefined,
  threshold = LOW_BATTERY_THRESHOLD
): boolean {
  return (
    typeof batteryPct === 'number' &&
    Number.isFinite(batteryPct) &&
    batteryPct <= threshold
  );
}

export function getBatteryTone(batteryPct: number | null): DevicePowerSourceTone {
  if (batteryPct === null || !Number.isFinite(batteryPct)) return 'slate';
  if (batteryPct <= LOW_BATTERY_THRESHOLD) return 'rose';
  if (batteryPct <= 40) return 'amber';
  return 'emerald';
}

function inspectRawStatusPower(
  lastRawStatus: RawDpStatus[] | null | undefined,
  dpConfig?: DpConfig
): {
  explicitKind: DevicePowerSourceKind | null;
  hasRawBatteryDp: boolean;
  hasPirDp: boolean;
  rawBatteryPct: number | null;
  rawLowBatteryAlarm: boolean;
} {
  let explicitKind: DevicePowerSourceKind | null = null;
  let hasRawBatteryDp = false;
  let hasPirDp = false;
  let rawLowBatteryAlarm = false;

  if (!Array.isArray(lastRawStatus) || lastRawStatus.length === 0) {
    return { explicitKind, hasRawBatteryDp, hasPirDp, rawBatteryPct: null, rawLowBatteryAlarm };
  }

  const byLowerCode = new Map<string, RawDpStatus>();
  for (const item of lastRawStatus) {
    if (!item || typeof item.code !== 'string') continue;
    const lowerCode = item.code.toLowerCase();
    if (!byLowerCode.has(lowerCode)) {
      byLowerCode.set(lowerCode, item);
    }
    if (isTuyaBatteryDpCode(lowerCode)) {
      hasRawBatteryDp = true;
      const parsed = parseTuyaBatteryValue(item.code, item.value, 1);
      if (parsed.pct === null && parsed.isLowBattery) {
        rawLowBatteryAlarm = true;
      }
    }
    if (HYBRID_PIR_DP_CODES.has(lowerCode)) {
      hasPirDp = true;
    }
    if (
      explicitKind === null &&
      POWER_TYPE_CODE_SET.has(lowerCode) &&
      item.value !== null &&
      item.value !== undefined
    ) {
      const valStr = String(item.value).trim();
      if (/(battery|bat|pile)/i.test(valStr)) {
        explicitKind = 'battery';
      } else if (/(usb|dc|ac|mains|wired|plug|adapter|secteur)/i.test(valStr)) {
        explicitKind = 'mains';
      }
    }
  }

  let rawBatteryPct: number | null = null;

  const tryExtractPct = (item: RawDpStatus | undefined, scale = 1): number | null => {
    if (!item) return null;
    const parsed = parseTuyaBatteryValue(item.code, item.value, scale);
    if (parsed.pct !== null && Number.isFinite(parsed.pct)) {
      return clampBatteryPct(parsed.pct);
    }
    if (parsed.isLowBattery) {
      rawLowBatteryAlarm = true;
    }
    return null;
  };

  if (dpConfig?.battery?.code) {
    const mapped = byLowerCode.get(dpConfig.battery.code.toLowerCase());
    rawBatteryPct = tryExtractPct(mapped, dpConfig.battery.scale || 1);
  }

  if (rawBatteryPct === null) {
    for (const code of TUYA_BATTERY_DP_CODES) {
      const candidate = byLowerCode.get(code);
      rawBatteryPct = tryExtractPct(candidate, 1);
      if (rawBatteryPct !== null) break;
    }
  }

  if (rawBatteryPct === null) {
    for (const [lowerCode, item] of byLowerCode.entries()) {
      if (!isTuyaBatteryDpCode(lowerCode)) continue;
      rawBatteryPct = tryExtractPct(item, 1);
      if (rawBatteryPct !== null) break;
    }
  }

  return { explicitKind, hasRawBatteryDp, hasPirDp, rawBatteryPct, rawLowBatteryAlarm };
}

export function resolveDevicePowerSource(
  device: PowerSourceDeviceLike
): DevicePowerSourceInfo {
  const override = device.dpConfig?.powerSource;
  if (override === 'mains') {
    return {
      kind: 'mains',
      batteryPct: null,
      isMains: true,
      isLowBattery: false,
      tone: 'slate',
    };
  }

  const rawPct =
    device.lastBatteryPct !== undefined ? device.lastBatteryPct : (device.batteryPct ?? null);
  const storedPct =
    typeof rawPct === 'number' && Number.isFinite(rawPct) ? clampBatteryPct(rawPct) : null;

  const { explicitKind, hasRawBatteryDp, hasPirDp, rawBatteryPct, rawLowBatteryAlarm } =
    inspectRawStatusPower(device.lastRawStatus, device.dpConfig);

  if (override === 'battery') {
    const effectivePct = storedPct ?? rawBatteryPct;
    const isLowBattery = effectivePct !== null ? effectivePct <= LOW_BATTERY_THRESHOLD : rawLowBatteryAlarm;
    return {
      kind: 'battery',
      batteryPct: effectivePct,
      isMains: false,
      isLowBattery,
      tone: effectivePct !== null ? getBatteryTone(effectivePct) : isLowBattery ? 'rose' : 'slate',
    };
  }

  if (storedPct !== null) {
    return {
      kind: 'battery',
      batteryPct: storedPct,
      isMains: false,
      isLowBattery: storedPct <= LOW_BATTERY_THRESHOLD,
      tone: getBatteryTone(storedPct),
    };
  }

  if (explicitKind === 'mains') {
    return {
      kind: 'mains',
      batteryPct: null,
      isMains: true,
      isLowBattery: false,
      tone: 'slate',
    };
  }

  if (rawBatteryPct !== null) {
    return {
      kind: 'battery',
      batteryPct: rawBatteryPct,
      isMains: false,
      isLowBattery: rawBatteryPct <= LOW_BATTERY_THRESHOLD || rawLowBatteryAlarm,
      tone: getBatteryTone(rawBatteryPct),
    };
  }

  const hasBatteryDp = Boolean(device.dpConfig?.battery?.code) || hasRawBatteryDp;

  if (explicitKind === 'battery' || hasBatteryDp) {
    return {
      kind: 'battery',
      batteryPct: null,
      isMains: false,
      isLowBattery: rawLowBatteryAlarm,
      tone: rawLowBatteryAlarm ? 'rose' : 'slate',
    };
  }

  const tuyaCat = device.tuyaCategory?.toLowerCase() ?? '';
  if (
    tuyaCat &&
    (BATTERY_FALLBACK_TUYA_CATEGORIES.has(tuyaCat) || (tuyaCat === 'hps' && hasPirDp))
  ) {
    return {
      kind: 'battery',
      batteryPct: null,
      isMains: false,
      isLowBattery: false,
      tone: 'slate',
    };
  }

  return {
    kind: 'mains',
    batteryPct: null,
    isMains: true,
    isLowBattery: false,
    tone: 'slate',
  };
}

/**
 * Calcule les indicateurs de la carte « Connectivité & Piles » en ne comptabilisant
 * strictement que les appareils alimentés sur piles/batterie.
 */
export function computeConnectivityBatteryStats<T extends ConnectivityBatterySensorLike>(
  sensors: T[]
): ConnectivityBatteryStats<T> {
  const batterySensors = sensors.filter((s) => !s.isMains);
  const totalCount = batterySensors.length;
  const onlineCount = batterySensors.filter((s) => s.isOnline).length;
  const withBattery = batterySensors.filter(
    (s): s is T & { batteryPct: number } =>
      s.batteryPct !== null && Number.isFinite(s.batteryPct)
  );
  const lowBatteryCount = batterySensors.filter(
    (s) => Boolean(s.isLowBattery) || isBatteryLow(s.batteryPct)
  ).length;
  const avgBatteryPct =
    withBattery.length > 0
      ? Math.round(withBattery.reduce((sum, s) => sum + s.batteryPct, 0) / withBattery.length)
      : null;
  const minBatteryPct =
    withBattery.length > 0 ? Math.min(...withBattery.map((s) => s.batteryPct)) : null;

  return {
    batterySensors,
    totalCount,
    onlineCount,
    withBattery,
    lowBatteryCount,
    avgBatteryPct,
    minBatteryPct,
  };
}
