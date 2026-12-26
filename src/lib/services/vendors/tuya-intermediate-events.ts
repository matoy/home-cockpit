import { extractCoverSummary } from '@/lib/covers-utils';
import { buildEventDedupKey, type NewDeviceEventInput } from '@/lib/device-events';
import {
  isPirDpCode,
  isPresenceDpCode,
  parseMotionDpActiveValue,
  TUYA_MOTION_ALL_CODES,
} from '@/lib/motion-utils';
import {
  extractMetricsFromStatus,
  fetchTuyaDeviceLogs,
  fetchTuyaDeviceReportLogs,
} from '@/lib/vendors/tuya-client';
import type { DeviceCategory, DpConfig, MetricReadingRecord, RawDpStatus } from '@/types';

interface TuyaIntermediateReading {
  recordedAt: Date;
  contactOpen: boolean | null;
  coverState: NonNullable<MetricReadingRecord['coverState']> | null;
  coverOpenPct: number | null;
}

const TUYA_COVER_EVENT_CODES = [
  'percent_state',
  'percent_control',
  'situation_set',
  'control',
  'work_state',
];

const TUYA_EXTRA_EVENT_CODES = [
  'battery_percentage',
  'temper_alarm',
  'tamper',
  'smoke_sensor_status',
  'watersensor_state',
  'gas_sensor_status',
  'alarm_state',
];

const TUYA_MOTION_CODE_SET = new Set<string>(TUYA_MOTION_ALL_CODES);

export async function collectTuyaIntermediateEvents(params: {
  deviceId: string;
  deviceName: string;
  roomId?: number | null;
  tuyaCategory: string | null;
  category: DeviceCategory;
  lastBatteryPct: number | null;
  lastSeenAt: Date | string | null;
  effectiveDpConfig: DpConfig;
  hasContact: boolean;
  hasCover: boolean;
  hasSecurity?: boolean;
  hasMotion?: boolean;
  motionCodes?: string[];
  now: Date;
  eventsOut?: NewDeviceEventInput[];
}): Promise<TuyaIntermediateReading[]> {
  if (!params.hasContact && !params.hasCover && !params.hasSecurity && !params.hasMotion) return [];

  const codes: string[] = [];
  if (params.hasContact && params.effectiveDpConfig.contact?.code) {
    codes.push(params.effectiveDpConfig.contact.code);
  }
  if (params.hasCover) {
    for (const code of TUYA_COVER_EVENT_CODES) {
      if (!codes.includes(code)) codes.push(code);
    }
  }
  if (params.hasMotion) {
    if (params.effectiveDpConfig.motion?.code && !codes.includes(params.effectiveDpConfig.motion.code)) {
      codes.push(params.effectiveDpConfig.motion.code);
    }
    for (const code of params.motionCodes ?? []) {
      if (code && !codes.includes(code)) codes.push(code);
    }
  }
  for (const code of TUYA_EXTRA_EVENT_CODES) {
    if (!codes.includes(code)) codes.push(code);
  }
  if (codes.length === 0) return [];

  const nowMs = params.now.getTime();
  const rawLastMs = params.lastSeenAt ? new Date(params.lastSeenAt).getTime() : NaN;
  const startTimeMs = Number.isFinite(rawLastMs)
    ? Math.max(nowMs - 12 * 3_600_000, rawLastMs + 1000)
    : nowMs - 30 * 60_000;
  const endTimeMs = nowMs - 2000;
  if (endTimeMs <= startTimeMs) return [];

  let logs = await fetchTuyaDeviceReportLogs({
    deviceId: params.deviceId,
    codes,
    startTimeMs,
    endTimeMs,
    size: 50,
    maxPages: 3,
  });

  if (logs.length === 0) {
    logs = await fetchTuyaDeviceLogs({
      deviceId: params.deviceId,
      startTimeMs,
      endTimeMs,
      size: 40,
    });
  }
  if (logs.length === 0) return [];

  const buckets = new Map<number, { tsMs: number; statuses: RawDpStatus[] }>();
  for (const entry of logs) {
    if (Math.abs(nowMs - entry.eventTimeMs) <= 2000) continue;
    const key = Math.floor(entry.eventTimeMs / 2000);
    const bucket = buckets.get(key) ?? { tsMs: entry.eventTimeMs, statuses: [] };
    bucket.tsMs = Math.max(bucket.tsMs, entry.eventTimeMs);
    bucket.statuses.push({ code: entry.code, value: entry.value });
    buckets.set(key, bucket);
  }

  const results: TuyaIntermediateReading[] = [];
  for (const bucket of Array.from(buckets.values()).sort((a, b) => a.tsMs - b.tsMs)) {
    const contactOpen =
      params.hasContact && params.effectiveDpConfig.contact
        ? extractMetricsFromStatus(bucket.statuses, { contact: params.effectiveDpConfig.contact })
            .contactOpen
        : null;
    const coverSummary = params.hasCover
      ? extractCoverSummary({
          name: params.deviceName,
          primaryVendor: 'tuya',
          tuyaCategory: params.tuyaCategory,
          category: params.category,
          lastRawStatus: bucket.statuses,
          lastBatteryPct: params.lastBatteryPct,
        }, 'fr')
      : null;

    if (contactOpen !== null || coverSummary !== null) {
      results.push({
        recordedAt: new Date(bucket.tsMs),
        contactOpen,
        coverState: coverSummary ? coverSummary.state : null,
        coverOpenPct: coverSummary ? coverSummary.openPct : null,
      });
    }

    if (params.eventsOut) {
      const occurredAt = new Date(bucket.tsMs);
      if (contactOpen !== null) {
        params.eventsOut.push({
          deviceId: params.deviceId,
          roomId: params.roomId ?? null,
          vendor: 'tuya',
          domain: 'contact',
          eventType: contactOpen ? 'contact_open' : 'contact_closed',
          severity: contactOpen ? 'warning' : 'info',
          source: 'cloud_log',
          origin: 'Tuya Cloud',
          summary: contactOpen
            ? 'Ouverture détectée (log intermédiaire)'
            : 'Fermeture détectée (log intermédiaire)',
          prevValue: null,
          newValue: contactOpen ? 'Ouvert' : 'Fermé',
          metadata: { statuses: bucket.statuses },
          dedupKey: buildEventDedupKey(
            params.deviceId,
            contactOpen ? 'contact_open' : 'contact_closed',
            bucket.tsMs,
            5,
            'tuya_log'
          ),
          occurredAt,
        });
      }
      if (coverSummary !== null) {
        params.eventsOut.push({
          deviceId: params.deviceId,
          roomId: params.roomId ?? null,
          vendor: 'tuya',
          domain: 'cover',
          eventType: 'cover_position',
          severity: 'info',
          source: 'cloud_log',
          origin: 'Tuya Cloud',
          summary: `Position volet : ${coverSummary.stateLabel}`,
          prevValue: null,
          newValue: coverSummary.stateLabel,
          metadata: { statuses: bucket.statuses },
          dedupKey: buildEventDedupKey(
            params.deviceId,
            'cover_position',
            bucket.tsMs,
            5,
            'tuya_log'
          ),
          occurredAt,
        });
      }

      for (const st of bucket.statuses) {
        const lowerCode = st.code.toLowerCase();
        const isMappedMotion =
          Boolean(params.hasMotion) && st.code === params.effectiveDpConfig.motion?.code;
        if (
          params.hasMotion &&
          (TUYA_MOTION_CODE_SET.has(st.code) || isMappedMotion)
        ) {
          let active = parseMotionDpActiveValue(st.value);
          if (active !== null) {
            if (isMappedMotion && (params.effectiveDpConfig.motion?.scale ?? 1) < 0) {
              active = !active;
            }
            const isPresence =
              isPresenceDpCode(st.code) ||
              (params.tuyaCategory?.toLowerCase() === 'hps' && !isPirDpCode(st.code));
            const eventType = isPresence
              ? active
                ? 'presence_detected'
                : 'presence_cleared'
              : active
                ? 'motion_detected'
                : 'motion_cleared';
            const newValue = active ? (isPresence ? 'Présence' : 'Mouvement') : 'RAS';
            params.eventsOut.push({
              deviceId: params.deviceId,
              roomId: params.roomId ?? null,
              vendor: 'tuya',
              domain: 'security',
              eventType,
              severity: 'info',
              source: 'cloud_log',
              origin: 'Tuya Cloud',
              summary: isPresence
                ? active
                  ? 'Présence détectée (log Cloud)'
                  : 'Fin de présence (log Cloud)'
                : active
                  ? 'Mouvement détecté (log Cloud)'
                  : 'Fin de mouvement (log Cloud)',
              prevValue: null,
              newValue,
              metadata: { code: st.code, value: st.value },
              dedupKey: buildEventDedupKey(
                params.deviceId,
                `tuya_motion_${st.code}_${active ? '1' : '0'}`,
                bucket.tsMs,
                5,
                st.code
              ),
              occurredAt,
            });
          }
        }
        if (lowerCode === 'temper_alarm' || lowerCode === 'tamper' || lowerCode === 'tamper_alarm') {
          const triggered =
            st.value === true || st.value === 'true' || st.value === 1 || st.value === 'alarm';
          if (triggered) {
            const isMotionTamper = Boolean(params.hasMotion);
            params.eventsOut.push({
              deviceId: params.deviceId,
              roomId: params.roomId ?? null,
              vendor: 'tuya',
              domain: isMotionTamper || params.hasSecurity ? 'security' : 'contact',
              eventType: isMotionTamper ? 'motion_tamper' : 'contact_tamper',
              severity: 'critical',
              source: 'cloud_log',
              origin: 'Tuya Cloud',
              summary: 'Alerte sabotage / arrachement (log Cloud)',
              prevValue: null,
              newValue: 'Sabotage',
              metadata: { code: st.code, value: st.value },
              dedupKey: buildEventDedupKey(params.deviceId, 'tamper', bucket.tsMs, 5, st.code),
              occurredAt,
            });
          }
        } else if (
          lowerCode === 'smoke_sensor_status' ||
          lowerCode === 'watersensor_state' ||
          lowerCode === 'gas_sensor_status' ||
          lowerCode === 'alarm_state'
        ) {
          const isNormal = /^(normal|none|false|0|no_alarm)$/i.test(String(st.value));
          params.eventsOut.push({
            deviceId: params.deviceId,
            roomId: params.roomId ?? null,
            vendor: 'tuya',
            domain: 'security',
            eventType: isNormal ? 'security_cleared' : 'security_alarm',
            severity: isNormal ? 'info' : 'critical',
            source: 'cloud_log',
            origin: 'Tuya Cloud',
            summary: isNormal
              ? 'Retour à la normale (log Cloud)'
              : `Alerte détecteur (${st.code} : ${String(st.value)})`,
            prevValue: null,
            newValue: String(st.value),
            metadata: { code: st.code, value: st.value },
            dedupKey: buildEventDedupKey(params.deviceId, st.code, bucket.tsMs, 5, String(st.value)),
            occurredAt,
          });
        } else if (lowerCode === 'battery_percentage' && typeof st.value === 'number' && st.value <= 20) {
          params.eventsOut.push({
            deviceId: params.deviceId,
            roomId: params.roomId ?? null,
            vendor: 'tuya',
            domain: params.hasCover ? 'cover' : params.hasSecurity ? 'security' : 'contact',
            eventType: 'low_battery',
            severity: st.value <= 10 ? 'critical' : 'warning',
            source: 'cloud_log',
            origin: 'Tuya Cloud',
            summary: `Batterie faible (${Math.round(st.value)}%)`,
            prevValue: null,
            newValue: `${Math.round(st.value)}%`,
            metadata: { code: st.code, value: st.value },
            dedupKey: buildEventDedupKey(params.deviceId, 'low_battery', bucket.tsMs, 60, 'tuya_log'),
            occurredAt,
          });
        }
      }
    }
  }
  return results;
}
