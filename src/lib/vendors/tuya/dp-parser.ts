import { inferDeviceCategory, LIGHTING_TUYA_CATEGORIES } from '@/lib/device-utils';
import { TUYA_MOTION_ALL_CODES } from '@/lib/motion-utils';
import type { DeviceCategory, DpConfig, RawDpStatus } from '@/types';

export interface TuyaDpSpec {
  code: string;
  type: string;
  scale?: number;
  unit?: string;
}

export function formatMacAddress(rawMac: string | undefined | null): string | null {
  if (!rawMac) return null;
  const trimmed = rawMac.trim().toUpperCase();
  if (!trimmed) return null;
  const compact = trimmed.replace(/[^A-F0-9]/g, '');
  if (compact.length === 12) {
    return compact.match(/.{1,2}/g)?.join(':') ?? trimmed;
  }
  return trimmed;
}

const POWER_CODES = ['cur_power', 'power', 'total_power', 'active_power', 'power_a'];
const VOLTAGE_CODES = ['cur_voltage', 'voltage_a', 'voltage', 'phase_a'];
const CURRENT_CODES = ['cur_current', 'current', 'current_a'];
const ADD_ELE_CODES = ['add_ele', 'forward_energy_total', 'ele', 'total_forward_energy'];
const TEMP_CODES = ['va_temperature', 'temp_current', 'temp_value', 'temperature'];
const HUMIDITY_CODES = ['va_humidity', 'humidity_value', 'humidity_current', 'humidity'];
export const TUYA_BATTERY_DP_CODES = [
  'battery_percentage',
  'va_battery',
  'va_battery_percentage',
  'battery_value',
  'battery_state',
  'battery_status',
  'battery',
  'batttery',
  'battery_level',
  'battery_percent',
  'bat_percentage',
  'bat_state',
  'bat_status',
  'batt_percentage',
  'batt_state',
  'residual_electricity',
  'electricity_left',
] as const;
const BATTERY_CODES = [...TUYA_BATTERY_DP_CODES];
const BATTERY_DP_CODE_SET = new Set<string>(TUYA_BATTERY_DP_CODES);
const BATTERY_CODE_FALLBACK_RE =
  /^(?:va_)?bat{1,3}(?:ery)?(?:_(?:pct|percent|percentage|val|value|level|state|status|vol|voltage|alarm|low))?$|(?:^|_)(?:low_battery|battery_low|battery_alarm|battery_warning|residual_electricity|electricity_left)(?:_|$)/i;
const BATTERY_NON_PCT_SUFFIX_RE = /(?:vol|voltage|alarm|low|warning)$/i;
const BATTERY_VOLTAGE_RE = /(?:vol|voltage)$/i;
const BATTERY_LOW_ALARM_RE = /(?:low_battery|battery_low|battery_alarm|battery_warning|_low|_alarm|_warning)$/i;

export function isTuyaBatteryDpCode(code: string): boolean {
  if (!code) return false;
  const lower = code.trim().toLowerCase();
  if (!lower) return false;
  return BATTERY_DP_CODE_SET.has(lower) || BATTERY_CODE_FALLBACK_RE.test(lower);
}

export function isTuyaBatteryPercentageCode(code: string): boolean {
  if (!isTuyaBatteryDpCode(code)) return false;
  const lower = code.trim().toLowerCase();
  return !BATTERY_NON_PCT_SUFFIX_RE.test(lower) && lower !== 'low_battery';
}

export function parseTuyaBatteryValue(
  code: string,
  value: unknown,
  scale = 1
): { pct: number | null; isLowBattery: boolean } {
  if (value === null || value === undefined) {
    return { pct: null, isLowBattery: false };
  }

  const lower = code.trim().toLowerCase();
  if (BATTERY_LOW_ALARM_RE.test(lower)) {
    if (typeof value === 'boolean') {
      return { pct: null, isLowBattery: value };
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      return { pct: null, isLowBattery: value > 0 };
    }
    if (typeof value === 'string') {
      const normalized = value.trim().toLowerCase();
      const triggered =
        normalized === 'true' ||
        normalized === '1' ||
        normalized === 'alarm' ||
        normalized === 'low' ||
        normalized === 'warning';
      return { pct: null, isLowBattery: triggered };
    }
    return { pct: null, isLowBattery: false };
  }

  if (BATTERY_VOLTAGE_RE.test(lower)) {
    return { pct: null, isLowBattery: false };
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    const scaled = Math.round(value * (scale || 1) * 1000) / 1000;
    return { pct: scaled, isLowBattery: scaled <= 20 };
  }

  if (typeof value === 'string') {
    const val = value.trim().toLowerCase();
    if (val === 'high' || val === 'full') return { pct: 100, isLowBattery: false };
    if (val === 'middle' || val === 'medium' || val === 'normal' || val === 'mid') {
      return { pct: 60, isLowBattery: false };
    }
    if (val === 'low') return { pct: 15, isLowBattery: true };
    if (val === 'verylow' || val === 'very_low' || val === 'empty' || val === 'critical') {
      return { pct: 5, isLowBattery: true };
    }
    const numericMatch = val.match(/^(-?\d+(?:\.\d+)?)\s*%?$/);
    if (numericMatch) {
      const n = Number(numericMatch[1]);
      if (Number.isFinite(n) && n >= 0 && n <= 100) {
        const scaled = Math.round(n * (scale || 1) * 1000) / 1000;
        return { pct: scaled, isLowBattery: scaled <= 20 };
      }
    }
  }

  return { pct: null, isLowBattery: false };
}
const CONTACT_CODES = [
  'doorcontact_state',
  'contact_state',
  'door_state',
  'window_state',
  'open_close',
  'sensor_state',
  'magnet_state',
];

function findMatchingDp(
  rawStatus: RawDpStatus[],
  candidates: string[]
): RawDpStatus | undefined {
  for (const code of candidates) {
    const match = rawStatus.find((item) => item.code === code && typeof item.value === 'number');
    if (match) return match;
  }
  return undefined;
}

function findMatchingAnyDp(
  rawStatus: RawDpStatus[],
  candidates: string[]
): RawDpStatus | undefined {
  for (const code of candidates) {
    const match = rawStatus.find(
      (item) => item.code === code && item.value !== undefined && item.value !== null
    );
    if (match) return match;
  }
  return undefined;
}

function resolveScale(
  code: string,
  rawValue: unknown,
  specMap: Record<string, TuyaDpSpec>,
  defaultScale: number,
  heuristic?: (val: number) => number
): number {
  const spec = specMap[code];
  if (spec && typeof spec.scale === 'number') {
    return Math.pow(10, -spec.scale);
  }
  if (typeof rawValue === 'number' && heuristic) {
    return heuristic(rawValue);
  }
  return defaultScale;
}

export function autoDetectDpConfig(
  rawStatus: RawDpStatus[],
  specMap: Record<string, TuyaDpSpec> = {},
  tuyaCategory?: string
): { dpConfig: DpConfig; category: DeviceCategory } {
  const dpConfig: DpConfig = {};

  const powerDp = findMatchingDp(rawStatus, POWER_CODES);
  if (powerDp) {
    dpConfig.power = {
      code: powerDp.code,
      scale: resolveScale(powerDp.code, powerDp.value, specMap, 0.1),
    };
  }

  const voltageDp = findMatchingDp(rawStatus, VOLTAGE_CODES);
  if (voltageDp) {
    dpConfig.voltage = {
      code: voltageDp.code,
      scale: resolveScale(voltageDp.code, voltageDp.value, specMap, 0.1, (v) => (v > 400 ? 0.1 : 1)),
    };
  }

  const currentDp = findMatchingDp(rawStatus, CURRENT_CODES);
  if (currentDp) {
    dpConfig.current = {
      code: currentDp.code,
      scale: resolveScale(currentDp.code, currentDp.value, specMap, 1),
    };
  }

  const addEleDp = findMatchingDp(rawStatus, ADD_ELE_CODES);
  if (addEleDp) {
    dpConfig.addEle = {
      code: addEleDp.code,
      scale: resolveScale(addEleDp.code, addEleDp.value, specMap, 0.001),
    };
  }

  const isLighting = Boolean(
    tuyaCategory && LIGHTING_TUYA_CATEGORIES.has(tuyaCategory.toLowerCase())
  );
  const tempCandidates = isLighting ? TEMP_CODES.filter((c) => c !== 'temp_value') : TEMP_CODES;
  const tempDp = findMatchingDp(rawStatus, tempCandidates);
  if (tempDp) {
    dpConfig.temp = {
      code: tempDp.code,
      scale: resolveScale(tempDp.code, tempDp.value, specMap, 0.1, (v) =>
        Math.abs(v) > 65 ? 0.1 : 1
      ),
    };
  }

  const humidityDp = findMatchingDp(rawStatus, HUMIDITY_CODES);
  if (humidityDp) {
    dpConfig.humidity = {
      code: humidityDp.code,
      scale: resolveScale(humidityDp.code, humidityDp.value, specMap, 1, (v) => (v > 100 ? 0.1 : 1)),
    };
  }

  let batteryDp = findMatchingAnyDp(rawStatus, BATTERY_CODES);
  if (!batteryDp) {
    batteryDp = rawStatus.find(
      (item) =>
        item.value !== undefined &&
        item.value !== null &&
        isTuyaBatteryPercentageCode(item.code)
    );
  }
  if (batteryDp) {
    dpConfig.battery = {
      code: batteryDp.code,
      scale: resolveScale(batteryDp.code, batteryDp.value, specMap, 1),
    };
  }

  let contactDp = findMatchingAnyDp(rawStatus, CONTACT_CODES);
  if (!contactDp && tuyaCategory === 'mcs') {
    contactDp = findMatchingAnyDp(rawStatus, ['switch', 'switch_1']);
  }
  if (contactDp) {
    dpConfig.contact = {
      code: contactDp.code,
      scale: 1,
    };
  }

  const motionDp = findMatchingAnyDp(rawStatus, [...TUYA_MOTION_ALL_CODES]);
  if (motionDp) {
    dpConfig.motion = {
      code: motionDp.code,
      scale: 1,
    };
  }

  const category = inferDeviceCategory(dpConfig, tuyaCategory);

  return { dpConfig, category };
}

export interface ExtractedMetrics {
  powerW: number | null;
  voltageV: number | null;
  currentMa: number | null;
  addEleKwh: number | null;
  tempC: number | null;
  humidityPct: number | null;
  batteryPct: number | null;
  contactOpen: boolean | null;
}

function readScaledMetric(
  rawStatus: RawDpStatus[],
  mapping?: { code: string; scale: number }
): number | null {
  if (!mapping?.code) return null;
  const dp = rawStatus.find((item) => item.code === mapping.code);
  if (!dp || typeof dp.value !== 'number' || !Number.isFinite(dp.value)) {
    return null;
  }
  const scaled = dp.value * (mapping.scale || 1);
  return Math.round(scaled * 1000) / 1000;
}

function readBatteryMetric(
  rawStatus: RawDpStatus[],
  mapping?: { code: string; scale: number }
): number | null {
  if (!mapping?.code) return null;
  const dp = rawStatus.find((item) => item.code === mapping.code);
  if (!dp) return null;
  return parseTuyaBatteryValue(dp.code, dp.value, mapping.scale || 1).pct;
}

function readContactMetric(
  rawStatus: RawDpStatus[],
  mapping?: { code: string; scale: number }
): boolean | null {
  if (!mapping?.code) return null;
  const dp = rawStatus.find((item) => item.code === mapping.code);
  if (!dp || dp.value === undefined || dp.value === null) return null;

  let isOpen: boolean | null = null;
  if (typeof dp.value === 'boolean') {
    isOpen = dp.value;
  } else if (typeof dp.value === 'number' && Number.isFinite(dp.value)) {
    isOpen = dp.value > 0;
  } else if (typeof dp.value === 'string') {
    const v = dp.value.trim().toLowerCase();
    if (v === 'open' || v === 'opened' || v === 'true' || v === '1' || v === 'alarm') {
      isOpen = true;
    } else if (v === 'close' || v === 'closed' || v === 'false' || v === '0' || v === 'normal') {
      isOpen = false;
    }
  }

  if (isOpen === null) return null;
  return mapping.scale < 0 ? !isOpen : isOpen;
}

export const SHADOW_ENRICH_TUYA_CATEGORIES = new Set([
  'hps',
  'pir',
  'mcs',
  'wsdcg',
  'ywbj',
  'sj',
  'rqbj',
  'sos',
  'zd',
  'ldcg',
]);

/**
 * Détermine si un appareil Tuya doit être enrichi via Thing Shadow v2.0
 * (notamment les capteurs hps dont /v1.0/iot-03/devices/status omet battery_percentage).
 */
export function shouldEnrichTuyaShadow(
  device: {
    tuyaCategory?: string | null;
    category?: string | null;
    dpConfig?: DpConfig | null;
  },
  rawStatus: RawDpStatus[]
): boolean {
  const hasBatteryInStatus = rawStatus.some(
    (dp) =>
      dp &&
      typeof dp.code === 'string' &&
      dp.value !== null &&
      dp.value !== undefined &&
      isTuyaBatteryDpCode(dp.code)
  );
  if (hasBatteryInStatus) return false;

  const tuyaCat = device.tuyaCategory?.toLowerCase() ?? '';
  if (tuyaCat && SHADOW_ENRICH_TUYA_CATEGORIES.has(tuyaCat)) return true;

  if (
    device.category === 'motion' ||
    device.category === 'contact' ||
    device.category === 'climate'
  ) {
    return true;
  }

  return device.dpConfig?.powerSource === 'battery' || Boolean(device.dpConfig?.battery?.code);
}

export function extractMetricsFromStatus(
  rawStatus: RawDpStatus[],
  dpConfig: DpConfig
): ExtractedMetrics {
  return {
    powerW: readScaledMetric(rawStatus, dpConfig.power),
    voltageV: readScaledMetric(rawStatus, dpConfig.voltage),
    currentMa: readScaledMetric(rawStatus, dpConfig.current),
    addEleKwh: readScaledMetric(rawStatus, dpConfig.addEle),
    tempC: readScaledMetric(rawStatus, dpConfig.temp),
    humidityPct: readScaledMetric(rawStatus, dpConfig.humidity),
    batteryPct: readBatteryMetric(rawStatus, dpConfig.battery),
    contactOpen: readContactMetric(rawStatus, dpConfig.contact),
  };
}
