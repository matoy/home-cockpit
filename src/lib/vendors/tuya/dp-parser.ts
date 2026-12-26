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
  'battery_value',
  'battery_state',
  'battery',
  'battery_level',
  'battery_percent',
  'residual_electricity',
] as const;
const BATTERY_CODES = [...TUYA_BATTERY_DP_CODES];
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

  const batteryDp = findMatchingAnyDp(rawStatus, BATTERY_CODES);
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
  const numeric = readScaledMetric(rawStatus, mapping);
  if (numeric !== null) return numeric;
  if (!mapping?.code) return null;
  const dp = rawStatus.find((item) => item.code === mapping.code);
  if (!dp || typeof dp.value !== 'string') return null;
  const val = dp.value.trim().toLowerCase();
  if (val === 'high' || val === 'full') return 100;
  if (val === 'middle' || val === 'medium' || val === 'normal') return 60;
  if (val === 'low') return 15;
  if (val === 'verylow' || val === 'very_low' || val === 'empty') return 5;
  return null;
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
