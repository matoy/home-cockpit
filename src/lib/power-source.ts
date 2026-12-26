import { TUYA_BATTERY_DP_CODES } from '@/lib/vendors/tuya/dp-parser';
import type { DpConfig, RawDpStatus } from '@/types';

export const POWER_TYPE_DP_CODES = [
  'power_type',
  'supply_type',
  'power_supply',
] as const;

export const BATTERY_FALLBACK_TUYA_CATEGORIES = new Set(['mcs', 'pir']);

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

const BATTERY_DP_CODE_SET = new Set<string>(TUYA_BATTERY_DP_CODES);
const POWER_TYPE_CODE_SET = new Set<string>(POWER_TYPE_DP_CODES);

export function getBatteryTone(batteryPct: number | null): DevicePowerSourceTone {
  if (batteryPct === null || !Number.isFinite(batteryPct)) return 'slate';
  if (batteryPct <= 20) return 'rose';
  if (batteryPct <= 40) return 'amber';
  return 'emerald';
}

export function resolveDevicePowerSource(
  device: PowerSourceDeviceLike
): DevicePowerSourceInfo {
  const rawPct =
    device.lastBatteryPct !== undefined ? device.lastBatteryPct : (device.batteryPct ?? null);
  const batteryPct =
    typeof rawPct === 'number' && Number.isFinite(rawPct)
      ? Math.max(0, Math.min(100, Math.round(rawPct)))
      : null;

  if (batteryPct !== null) {
    return {
      kind: 'battery',
      batteryPct,
      isMains: false,
      isLowBattery: batteryPct <= 20,
      tone: getBatteryTone(batteryPct),
    };
  }

  let explicitKind: DevicePowerSourceKind | null = null;
  let hasRawBatteryDp = false;

  if (Array.isArray(device.lastRawStatus)) {
    for (const item of device.lastRawStatus) {
      if (!item || typeof item.code !== 'string') continue;
      const lowerCode = item.code.toLowerCase();
      if (BATTERY_DP_CODE_SET.has(lowerCode)) {
        hasRawBatteryDp = true;
      }
      if (explicitKind === null && POWER_TYPE_CODE_SET.has(lowerCode) && item.value !== null && item.value !== undefined) {
        const valStr = String(item.value).trim();
        if (/(battery|bat|pile)/i.test(valStr)) {
          explicitKind = 'battery';
        } else if (/(usb|dc|ac|mains|wired|plug|adapter|secteur)/i.test(valStr)) {
          explicitKind = 'mains';
        }
      }
    }
  }

  const hasBatteryDp = Boolean(device.dpConfig?.battery?.code) || hasRawBatteryDp;

  if (explicitKind === 'mains') {
    return {
      kind: 'mains',
      batteryPct: null,
      isMains: true,
      isLowBattery: false,
      tone: 'slate',
    };
  }

  if (explicitKind === 'battery' || hasBatteryDp) {
    return {
      kind: 'battery',
      batteryPct: null,
      isMains: false,
      isLowBattery: false,
      tone: 'slate',
    };
  }

  const tuyaCat = device.tuyaCategory?.toLowerCase() ?? '';
  if (tuyaCat && BATTERY_FALLBACK_TUYA_CATEGORIES.has(tuyaCat)) {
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
