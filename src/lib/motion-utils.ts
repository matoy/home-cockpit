import { LIGHTING_TUYA_CATEGORIES, MOTION_TUYA_CATEGORIES } from '@/lib/device-utils';
import { normalizeLocale, type AppLocale } from '@/lib/i18n/types';
import type {
  DeviceCategory,
  DpConfig,
  EnrichedDeviceEventItem,
  RawDpStatus,
  TimeRange,
  VendorId,
} from '@/types';

export const TUYA_PRESENCE_DP_CODES = [
  'presence_state',
  'human_motion_state',
  'move_state',
] as const;

export const TUYA_PIR_DP_CODES = [
  'pir',
  'pir_state',
  'motion_state',
  'body_detect',
  'motion_detect',
] as const;

export const TUYA_MOTION_ALL_CODES = [
  ...TUYA_PRESENCE_DP_CODES,
  ...TUYA_PIR_DP_CODES,
] as const;

export const TUYA_ILLUMINANCE_DP_CODES = [
  'illuminance_value',
  'illuminance',
  'lux',
  'light_intensity',
  'bright_value',
] as const;

export const TUYA_DISTANCE_DP_CODES = [
  'target_dis_closest',
  'target_distance',
  'target_dis',
  'distance',
] as const;

export const TUYA_SENSITIVITY_DP_CODES = [
  'radar_sensitivity',
  'move_sensitivity',
  'pir_sensitivity',
  'sensitivity',
] as const;

export const TUYA_TAMPER_DP_CODES = [
  'temper_alarm',
  'tamper',
  'tamper_alarm',
] as const;

export type MotionSensorKind = 'pir' | 'presence' | 'hybrid_radar_pir';

export interface MotionPresenceSummary {
  kind: MotionSensorKind;
  kindLabel: string;
  isActive: boolean;
  presenceActive: boolean | null;
  pirActive: boolean | null;
  rawMotionState: string | null;
  stateLabel: string;
  stateTone: 'sky' | 'slate' | 'rose';
  illuminanceLux: number | null;
  targetDistanceM: number | null;
  sensitivity: string | null;
  tamperAlert: boolean;
  matchedDpCodes: string[];
  compactText: string;
  searchableText: string;
}

export interface MotionActivityBucket {
  key: string;
  label: string;
  motionCount: number;
  presenceCount: number;
  totalCount: number;
}

const ACTIVE_STRING_VALUES = new Set([
  'pir',
  'presence',
  'present',
  'occupied',
  'move',
  'moving',
  'small_move',
  'small_moving',
  'peaceful',
  'large_move',
  'active',
  'detected',
  'motion',
  'true',
  '1',
  'on',
  'alarm',
  'trigger',
  'human',
]);

const INACTIVE_STRING_VALUES = new Set([
  'none',
  'no',
  'nobody',
  'unoccupied',
  'clear',
  'normal',
  'false',
  '0',
  'off',
  'idle',
  'still_none',
  'empty',
]);

const MOTION_COPY: Record<
  AppLocale,
  {
    kinds: Record<MotionSensorKind, string>;
    tamper: string;
    bothActive: string;
    presenceActive: string;
    motionActive: string;
    clear: string;
  }
> = {
  fr: {
    kinds: {
      pir: 'Détecteur PIR (mouvement)',
      presence: 'Radar présence (mmWave)',
      hybrid_radar_pir: 'Radar mmWave + PIR',
    },
    tamper: 'SABOTAGE',
    bothActive: 'Présence + Mouvement',
    presenceActive: 'Présence détectée',
    motionActive: 'Mouvement détecté',
    clear: 'RAS',
  },
  en: {
    kinds: {
      pir: 'PIR Sensor (motion)',
      presence: 'Presence Radar (mmWave)',
      hybrid_radar_pir: 'mmWave Radar + PIR',
    },
    tamper: 'TAMPER',
    bothActive: 'Presence + Motion',
    presenceActive: 'Presence detected',
    motionActive: 'Motion detected',
    clear: 'Clear',
  },
  es: {
    kinds: {
      pir: 'Sensor PIR (movimiento)',
      presence: 'Radar presencia (mmWave)',
      hybrid_radar_pir: 'Radar mmWave + PIR',
    },
    tamper: 'SABOTAJE',
    bothActive: 'Presencia + Movimiento',
    presenceActive: 'Presencia detectada',
    motionActive: 'Movimiento detectado',
    clear: 'Sin novedad',
  },
  de: {
    kinds: {
      pir: 'PIR-Melder (Bewegung)',
      presence: 'Präsenzradar (mmWave)',
      hybrid_radar_pir: 'mmWave-Radar + PIR',
    },
    tamper: 'SABOTAGE',
    bothActive: 'Präsenz + Bewegung',
    presenceActive: 'Präsenz erkannt',
    motionActive: 'Bewegung erkannt',
    clear: 'Keine',
  },
  it: {
    kinds: {
      pir: 'Sensore PIR (movimento)',
      presence: 'Radar presenza (mmWave)',
      hybrid_radar_pir: 'Radar mmWave + PIR',
    },
    tamper: 'MANOMISSIONE',
    bothActive: 'Presenza + Movimento',
    presenceActive: 'Presenza rilevata',
    motionActive: 'Movimento rilevato',
    clear: 'Nessuno',
  },
};

export interface MotionDeviceLike {
  primaryVendor?: VendorId | string;
  category?: DeviceCategory | string;
  tuyaCategory?: string | null;
  dpConfig?: DpConfig;
  lastRawStatus?: RawDpStatus[] | null;
}

const PRESENCE_CODE_SET = new Set<string>(TUYA_PRESENCE_DP_CODES);
const PIR_CODE_SET = new Set<string>(TUYA_PIR_DP_CODES);
const ALL_MOTION_CODE_SET = new Set<string>(TUYA_MOTION_ALL_CODES);
const TAMPER_CODE_SET = new Set<string>(TUYA_TAMPER_DP_CODES);

export function parseMotionDpActiveValue(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw > 0 : null;
  }
  if (typeof raw === 'string') {
    const normalized = raw.trim().toLowerCase();
    if (!normalized) return null;
    if (ACTIVE_STRING_VALUES.has(normalized)) return true;
    if (INACTIVE_STRING_VALUES.has(normalized)) return false;
  }
  return null;
}

export function isTuyaMotionPresenceDevice(device: MotionDeviceLike): boolean {
  if (device.category === 'motion') return true;
  if (device.dpConfig?.motion?.code) return true;
  if (device.primaryVendor && device.primaryVendor !== 'tuya') return false;

  const tuyaCat = device.tuyaCategory?.toLowerCase() ?? '';
  if (tuyaCat && MOTION_TUYA_CATEGORIES.has(tuyaCat)) return true;

  if (Array.isArray(device.lastRawStatus)) {
    return device.lastRawStatus.some(
      (item) => item && typeof item.code === 'string' && ALL_MOTION_CODE_SET.has(item.code)
    );
  }
  return false;
}

function toFiniteNumber(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function extractMotionPresenceSummary(
  device: MotionDeviceLike,
  rawLocale: AppLocale = 'fr'
): MotionPresenceSummary | null {
  if (!isTuyaMotionPresenceDevice(device)) return null;

  const locale = normalizeLocale(rawLocale);
  const copy = MOTION_COPY[locale];
  const rawList = Array.isArray(device.lastRawStatus) ? device.lastRawStatus : [];
  const statusMap = new Map<string, unknown>();
  for (const item of rawList) {
    if (item && typeof item.code === 'string') {
      statusMap.set(item.code, item.value);
    }
  }

  const tuyaCat = device.tuyaCategory?.toLowerCase() ?? '';
  const hasPresenceDp = TUYA_PRESENCE_DP_CODES.some((code) => statusMap.has(code));
  const hasPirDp = TUYA_PIR_DP_CODES.some((code) => statusMap.has(code));
  const hasPresence = tuyaCat === 'hps' || hasPresenceDp;
  const hasPir = hasPirDp;

  const kind: MotionSensorKind =
    hasPresence && hasPir ? 'hybrid_radar_pir' : hasPresence ? 'presence' : 'pir';

  let presenceActive: boolean | null = null;
  let presenceRaw: string | null = null;
  for (const code of TUYA_PRESENCE_DP_CODES) {
    if (statusMap.has(code)) {
      const val = statusMap.get(code);
      const parsed = parseMotionDpActiveValue(val);
      if (parsed !== null) {
        presenceActive = parsed;
        presenceRaw = val !== null && val !== undefined ? String(val) : null;
        break;
      }
    }
  }

  let pirActive: boolean | null = null;
  let pirRaw: string | null = null;
  for (const code of TUYA_PIR_DP_CODES) {
    if (statusMap.has(code)) {
      const val = statusMap.get(code);
      const parsed = parseMotionDpActiveValue(val);
      if (parsed !== null) {
        pirActive = parsed;
        pirRaw = val !== null && val !== undefined ? String(val) : null;
        break;
      }
    }
  }

  const mappedCode = device.dpConfig?.motion?.code?.trim() || '';
  const mappedScale = device.dpConfig?.motion?.scale ?? 1;
  let isActive: boolean;
  let rawMotionState: string | null = presenceRaw ?? pirRaw;

  if (mappedCode && statusMap.has(mappedCode)) {
    const mappedVal = statusMap.get(mappedCode);
    const mappedActive = parseMotionDpActiveValue(mappedVal);
    if (mappedScale < 0) {
      isActive = mappedActive !== null ? !mappedActive : false;
    } else {
      isActive = Boolean(mappedActive || presenceActive || pirActive);
    }
    if (mappedVal !== null && mappedVal !== undefined) {
      rawMotionState = String(mappedVal);
    }
  } else {
    isActive = Boolean(presenceActive || pirActive);
  }

  // Illuminance (skip bright_value on lighting devices)
  const isLighting = Boolean(tuyaCat && LIGHTING_TUYA_CATEGORIES.has(tuyaCat));
  let illuminanceLux: number | null = null;
  for (const code of TUYA_ILLUMINANCE_DP_CODES) {
    if (code === 'bright_value' && isLighting) continue;
    if (statusMap.has(code)) {
      const num = toFiniteNumber(statusMap.get(code));
      if (num !== null && num >= 0) {
        illuminanceLux = Math.round(num);
        break;
      }
    }
  }

  // Target distance (convert cm -> m when value > 20)
  let targetDistanceM: number | null = null;
  for (const code of TUYA_DISTANCE_DP_CODES) {
    if (statusMap.has(code)) {
      const num = toFiniteNumber(statusMap.get(code));
      if (num !== null && num >= 0) {
        const meters = num > 20 ? num / 100 : num;
        targetDistanceM = Math.round(meters * 100) / 100;
        break;
      }
    }
  }

  // Sensitivity
  let sensitivity: string | null = null;
  for (const code of TUYA_SENSITIVITY_DP_CODES) {
    if (statusMap.has(code)) {
      const val = statusMap.get(code);
      if (val !== null && val !== undefined && String(val).trim() !== '') {
        sensitivity = String(val).trim();
        break;
      }
    }
  }

  // Tamper
  let tamperAlert = false;
  for (const item of rawList) {
    if (!item || typeof item.code !== 'string') continue;
    if (TAMPER_CODE_SET.has(item.code.toLowerCase())) {
      const val = item.value;
      if (val === true || val === 'true' || val === 1 || val === 'alarm') {
        tamperAlert = true;
        break;
      }
    }
  }

  let stateLabel: string;
  let stateTone: 'sky' | 'slate' | 'rose';
  if (tamperAlert) {
    stateLabel = copy.tamper;
    stateTone = 'rose';
  } else if (presenceActive && pirActive) {
    stateLabel = copy.bothActive;
    stateTone = 'sky';
  } else if (presenceActive || (isActive && kind !== 'pir' && !pirActive)) {
    stateLabel = copy.presenceActive;
    stateTone = 'sky';
  } else if (pirActive || isActive) {
    stateLabel = copy.motionActive;
    stateTone = 'sky';
  } else {
    stateLabel = copy.clear;
    stateTone = 'slate';
  }

  const matchedSet = new Set<string>();
  for (const item of rawList) {
    if (item && typeof item.code === 'string' && ALL_MOTION_CODE_SET.has(item.code)) {
      matchedSet.add(item.code);
    }
  }
  if (mappedCode) matchedSet.add(mappedCode);

  const kindLabel = copy.kinds[kind];
  const parts: string[] = [stateLabel];
  if (illuminanceLux !== null) parts.push(`${illuminanceLux} lx`);
  if (targetDistanceM !== null) parts.push(`${targetDistanceM.toFixed(targetDistanceM % 1 === 0 ? 0 : 2)} m`);

  const searchableText = [
    'motion presence pir radar mmwave mouvement presence hps',
    kind,
    kindLabel,
    stateLabel,
    rawMotionState,
    ...matchedSet,
  ]
    .filter(Boolean)
    .join(' ');

  return {
    kind,
    kindLabel,
    isActive,
    presenceActive,
    pirActive,
    rawMotionState,
    stateLabel,
    stateTone,
    illuminanceLux,
    targetDistanceM,
    sensitivity,
    tamperAlert,
    matchedDpCodes: Array.from(matchedSet),
    compactText: parts.join(' · '),
    searchableText,
  };
}

export function isPresenceDpCode(code: string): boolean {
  return PRESENCE_CODE_SET.has(code);
}

export function isPirDpCode(code: string): boolean {
  return PIR_CODE_SET.has(code);
}

export function buildMotionActivitySeries(
  events: EnrichedDeviceEventItem[],
  range: TimeRange,
  customFrom?: string | null,
  customTo?: string | null,
  intlLocale = 'fr-FR'
): MotionActivityBucket[] {
  const relevant = events.filter(
    (ev) => ev.eventType === 'motion_detected' || ev.eventType === 'presence_detected'
  );
  if (relevant.length === 0) return [];

  let useHourly = range === '24h';
  if (range === 'custom' && customFrom && customTo) {
    const spanMs = new Date(customTo).getTime() - new Date(customFrom).getTime();
    if (Number.isFinite(spanMs) && spanMs > 0 && spanMs <= 48 * 3_600_000) {
      useHourly = true;
    }
  }

  const buckets = new Map<string, MotionActivityBucket>();

  for (const ev of relevant) {
    const d = new Date(ev.occurredAt);
    if (Number.isNaN(d.getTime())) continue;

    let key: string;
    let label: string;
    if (useHourly) {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const h = String(d.getHours()).padStart(2, '0');
      key = `${y}-${m}-${day}T${h}:00`;
      label = d.toLocaleTimeString(intlLocale, { hour: '2-digit', minute: '2-digit' });
    } else {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      key = `${y}-${m}-${day}`;
      label = d.toLocaleDateString(intlLocale, { day: '2-digit', month: '2-digit' });
    }

    const bucket = buckets.get(key) ?? {
      key,
      label,
      motionCount: 0,
      presenceCount: 0,
      totalCount: 0,
    };

    if (ev.eventType === 'presence_detected') {
      bucket.presenceCount++;
    } else {
      bucket.motionCount++;
    }
    bucket.totalCount++;
    buckets.set(key, bucket);
  }

  return Array.from(buckets.values()).sort((a, b) => a.key.localeCompare(b.key));
}
