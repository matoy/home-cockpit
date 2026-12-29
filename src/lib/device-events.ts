import type { AppDatabase } from '@/db';
import { deviceEvents } from '@/db/schema';
import { extractCoverSummary } from '@/lib/covers-utils';
import { extractMotionPresenceSummary, isTuyaMotionPresenceDevice } from '@/lib/motion-utils';
import { LOW_BATTERY_THRESHOLD } from '@/lib/power-source';
import { extractDaikinSummary, isDaikinHvacDevice } from '@/lib/vendors/daikin-display';
import { extractXiaomiSummary, isXiaomiSecurityOrHomeDevice } from '@/lib/vendors/xiaomi-display';
import { extractXSenseSummary, isXSenseSecurityDevice } from '@/lib/vendors/xsense-display';
import type {
  DeviceEventDomain,
  DeviceEventRecord,
  DeviceEventSeverity,
  DeviceEventSource,
  DpConfig,
  RawDpStatus,
  VendorId,
} from '@/types';

export interface NewDeviceEventInput {
  deviceId: string;
  roomId: number | null;
  vendor: VendorId;
  domain: DeviceEventDomain;
  eventType: string;
  severity: DeviceEventSeverity;
  source: DeviceEventSource;
  origin: string | null;
  summary: string;
  prevValue: string | null;
  newValue: string | null;
  metadata?: Record<string, unknown> | null;
  dedupKey: string;
  occurredAt: Date;
}

export interface DeviceStateSnapshot {
  name: string;
  primaryVendor: VendorId;
  category: string;
  tuyaCategory: string | null;
  isOnline: boolean;
  lastBatteryPct: number | null;
  lastContactOpen: boolean | null;
  lastRawStatus: RawDpStatus[] | null;
  dpConfig?: DpConfig;
}

export function buildEventDedupKey(
  deviceId: string,
  eventType: string,
  occurredAtMs: number,
  bucketSeconds = 5,
  discriminator = ''
): string {
  const safeMs = Number.isFinite(occurredAtMs) ? occurredAtMs : Date.now();
  const bucket = Math.floor(safeMs / Math.max(1, bucketSeconds * 1000));
  const cleanDisc = discriminator.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  return `${deviceId}:${eventType}:${bucket}${cleanDisc ? `:${cleanDisc}` : ''}`;
}

export function resolveDeviceEventDomains(snap: DeviceStateSnapshot): DeviceEventDomain[] {
  const domains: DeviceEventDomain[] = [];

  if (
    snap.category === 'contact' ||
    snap.lastContactOpen !== null ||
    Boolean(snap.dpConfig?.contact?.code)
  ) {
    domains.push('contact');
  }

  if (
    extractCoverSummary(
      {
        name: snap.name,
        primaryVendor: snap.primaryVendor,
        tuyaCategory: snap.tuyaCategory,
        category: snap.category as 'power' | 'climate' | 'contact' | 'hybrid' | 'other',
        lastRawStatus: snap.lastRawStatus,
        lastBatteryPct: snap.lastBatteryPct,
      },
      'fr'
    ) !== null
  ) {
    domains.push('cover');
  }

  if (
    isDaikinHvacDevice({
      primaryVendor: snap.primaryVendor,
      lastRawStatus: snap.lastRawStatus,
    })
  ) {
    domains.push('hvac');
  }

  const hay = `${snap.name} ${snap.tuyaCategory ?? ''}`.toLowerCase();
  const isSecurityNamed =
    hay.includes('fumee') ||
    hay.includes('fumée') ||
    hay.includes('smoke') ||
    hay.includes('monoxyde') ||
    hay.includes('fuite') ||
    hay.includes('leak') ||
    hay.includes('gaz') ||
    hay.includes('sbs50');

  if (
    isXSenseSecurityDevice({
      primaryVendor: snap.primaryVendor,
      lastRawStatus: snap.lastRawStatus,
    }) ||
    isXiaomiSecurityOrHomeDevice({
      primaryVendor: snap.primaryVendor,
      lastRawStatus: snap.lastRawStatus,
    }) ||
    isTuyaMotionPresenceDevice(snap) ||
    isSecurityNamed
  ) {
    domains.push('security');
  }

  return domains;
}

function readTamperFlag(rawStatus: RawDpStatus[] | null): boolean {
  if (!Array.isArray(rawStatus)) return false;
  for (const item of rawStatus) {
    if (!item || typeof item.code !== 'string') continue;
    const code = item.code.toLowerCase();
    if (code === 'temper_alarm' || code === 'tamper' || code === 'tamper_alarm') {
      return item.value === true || item.value === 'true' || item.value === 1 || item.value === 'alarm';
    }
  }
  return false;
}

function pushEvent(
  out: NewDeviceEventInput[],
  params: {
    deviceId: string;
    roomId: number | null;
    vendor: VendorId;
    domain: DeviceEventDomain;
    eventType: string;
    severity: DeviceEventSeverity;
    source?: DeviceEventSource;
    origin?: string | null;
    summary: string;
    prevValue: string | null;
    newValue: string | null;
    metadata?: Record<string, unknown> | null;
    occurredAt: Date;
    discriminator?: string;
  }
) {
  out.push({
    deviceId: params.deviceId,
    roomId: params.roomId,
    vendor: params.vendor,
    domain: params.domain,
    eventType: params.eventType,
    severity: params.severity,
    source: params.source ?? 'state_diff',
    origin: params.origin ?? null,
    summary: params.summary,
    prevValue: params.prevValue,
    newValue: params.newValue,
    metadata: params.metadata ?? null,
    dedupKey: buildEventDedupKey(
      params.deviceId,
      `${params.domain}_${params.eventType}`,
      params.occurredAt.getTime(),
      5,
      params.discriminator ?? ''
    ),
    occurredAt: params.occurredAt,
  });
}

export function diffDeviceStateEvents(params: {
  previous: DeviceStateSnapshot;
  current: DeviceStateSnapshot;
  deviceId: string;
  roomId: number | null;
  vendor: VendorId;
  occurredAt: Date;
}): NewDeviceEventInput[] {
  const { previous, current, deviceId, roomId, vendor, occurredAt } = params;
  const domains = resolveDeviceEventDomains(current);
  if (domains.length === 0) return [];

  const events: NewDeviceEventInput[] = [];
  const primaryDomain = domains[0];

  // 1. Santé technique : connectivité & batterie faible
  if (previous.isOnline !== current.isOnline) {
    for (const domain of domains) {
      pushEvent(events, {
        deviceId,
        roomId,
        vendor,
        domain,
        eventType: current.isOnline ? 'device_online' : 'device_offline',
        severity: current.isOnline ? 'info' : 'warning',
        summary: current.isOnline ? 'Retour en ligne' : 'Équipement hors ligne',
        prevValue: previous.isOnline ? 'En ligne' : 'Hors ligne',
        newValue: current.isOnline ? 'En ligne' : 'Hors ligne',
        occurredAt,
      });
    }
  }

  if (
    current.lastBatteryPct !== null &&
    current.lastBatteryPct <= LOW_BATTERY_THRESHOLD &&
    (previous.lastBatteryPct === null || previous.lastBatteryPct > LOW_BATTERY_THRESHOLD)
  ) {
    for (const domain of domains) {
      pushEvent(events, {
        deviceId,
        roomId,
        vendor,
        domain,
        eventType: 'low_battery',
        severity: 'critical',
        summary: `Batterie faible (${Math.round(current.lastBatteryPct)}%)`,
        prevValue:
          previous.lastBatteryPct !== null ? `${Math.round(previous.lastBatteryPct)}%` : null,
        newValue: `${Math.round(current.lastBatteryPct)}%`,
        occurredAt,
      });
    }
  }

  // 2. Ouvertures
  if (domains.includes('contact')) {
    if (
      previous.lastContactOpen !== null &&
      current.lastContactOpen !== null &&
      previous.lastContactOpen !== current.lastContactOpen
    ) {
      pushEvent(events, {
        deviceId,
        roomId,
        vendor,
        domain: 'contact',
        eventType: current.lastContactOpen ? 'contact_open' : 'contact_closed',
        severity: current.lastContactOpen ? 'warning' : 'info',
        summary: current.lastContactOpen ? 'Ouverture détectée' : 'Fermeture détectée',
        prevValue: previous.lastContactOpen ? 'Ouvert' : 'Fermé',
        newValue: current.lastContactOpen ? 'Ouvert' : 'Fermé',
        occurredAt,
      });
    }

    const prevTamper = readTamperFlag(previous.lastRawStatus);
    const currTamper = readTamperFlag(current.lastRawStatus);
    if (!prevTamper && currTamper) {
      pushEvent(events, {
        deviceId,
        roomId,
        vendor,
        domain: 'contact',
        eventType: 'contact_tamper',
        severity: 'critical',
        summary: 'Alerte arrachement / sabotage',
        prevValue: 'Normal',
        newValue: 'Sabotage',
        occurredAt,
      });
    }
  }

  // 3. Volets & Stores
  if (domains.includes('cover')) {
    const prevCover = extractCoverSummary(
      {
        name: previous.name,
        primaryVendor: previous.primaryVendor,
        tuyaCategory: previous.tuyaCategory,
        category: previous.category as 'power' | 'climate' | 'contact' | 'hybrid' | 'other',
        lastRawStatus: previous.lastRawStatus,
        lastBatteryPct: previous.lastBatteryPct,
      },
      'fr'
    );
    const currCover = extractCoverSummary(
      {
        name: current.name,
        primaryVendor: current.primaryVendor,
        tuyaCategory: current.tuyaCategory,
        category: current.category as 'power' | 'climate' | 'contact' | 'hybrid' | 'other',
        lastRawStatus: current.lastRawStatus,
        lastBatteryPct: current.lastBatteryPct,
      },
      'fr'
    );

    if (prevCover && currCover) {
      const pctDelta =
        prevCover.openPct !== null && currCover.openPct !== null
          ? Math.abs(currCover.openPct - prevCover.openPct)
          : 0;
      if (prevCover.state !== currCover.state || pctDelta >= 5) {
        pushEvent(events, {
          deviceId,
          roomId,
          vendor,
          domain: 'cover',
          eventType: 'cover_position',
          severity: 'info',
          summary: `Position : ${currCover.stateLabel}`,
          prevValue: prevCover.stateLabel,
          newValue: currCover.stateLabel,
          occurredAt,
        });
      }

      if (
        prevCover.tiltPct !== null &&
        currCover.tiltPct !== null &&
        Math.abs(currCover.tiltPct - prevCover.tiltPct) >= 10
      ) {
        pushEvent(events, {
          deviceId,
          roomId,
          vendor,
          domain: 'cover',
          eventType: 'cover_tilt',
          severity: 'info',
          summary: `Inclinaison des lames : ${currCover.tiltPct}%`,
          prevValue: `${prevCover.tiltPct}%`,
          newValue: `${currCover.tiltPct}%`,
          occurredAt,
        });
      }
    }
  }

  // 4. Clim & PAC (Daikin)
  if (domains.includes('hvac')) {
    const prevHvac = extractDaikinSummary(previous.lastRawStatus, 'fr');
    const currHvac = extractDaikinSummary(current.lastRawStatus, 'fr');
    if (prevHvac && currHvac) {
      if (prevHvac.isOn !== currHvac.isOn) {
        pushEvent(events, {
          deviceId,
          roomId,
          vendor,
          domain: 'hvac',
          eventType: 'hvac_power',
          severity: 'info',
          summary: currHvac.isOn
            ? `Unité allumée (${currHvac.modeLabel})`
            : 'Unité arrêtée (veille)',
          prevValue: prevHvac.isOn ? `Allumé (${prevHvac.modeLabel})` : 'Arrêt',
          newValue: currHvac.isOn ? `Allumé (${currHvac.modeLabel})` : 'Arrêt',
          occurredAt,
        });
      } else if (prevHvac.operationMode !== currHvac.operationMode) {
        pushEvent(events, {
          deviceId,
          roomId,
          vendor,
          domain: 'hvac',
          eventType: 'hvac_mode',
          severity: 'info',
          summary: `Changement de mode : ${currHvac.modeLabel}`,
          prevValue: prevHvac.modeLabel,
          newValue: currHvac.modeLabel,
          occurredAt,
        });
      }

      if (
        prevHvac.targetTempC !== null &&
        currHvac.targetTempC !== null &&
        Math.abs(currHvac.targetTempC - prevHvac.targetTempC) >= 0.4
      ) {
        pushEvent(events, {
          deviceId,
          roomId,
          vendor,
          domain: 'hvac',
          eventType: 'hvac_setpoint',
          severity: 'info',
          summary: `Consigne modifiée : ${currHvac.targetTempC.toFixed(1)}°C`,
          prevValue: `${prevHvac.targetTempC.toFixed(1)}°C`,
          newValue: `${currHvac.targetTempC.toFixed(1)}°C`,
          occurredAt,
        });
      }

      const prevOpts = [
        prevHvac.fanLabel,
        prevHvac.powerful ? 'Powerful' : null,
        prevHvac.econo ? 'Econo' : null,
        prevHvac.streamer ? 'Streamer' : null,
      ]
        .filter(Boolean)
        .join(' · ');
      const currOpts = [
        currHvac.fanLabel,
        currHvac.powerful ? 'Powerful' : null,
        currHvac.econo ? 'Econo' : null,
        currHvac.streamer ? 'Streamer' : null,
      ]
        .filter(Boolean)
        .join(' · ');

      if (prevOpts !== currOpts && (prevOpts || currOpts)) {
        pushEvent(events, {
          deviceId,
          roomId,
          vendor,
          domain: 'hvac',
          eventType: 'hvac_fan',
          severity: 'info',
          summary: `Ventilation / options : ${currOpts || 'Standard'}`,
          prevValue: prevOpts || 'Standard',
          newValue: currOpts || 'Standard',
          occurredAt,
        });
      }

      const prevError = previous.lastRawStatus?.find((d) => d.code === 'daikin:errorCode')?.value;
      const currError = current.lastRawStatus?.find((d) => d.code === 'daikin:errorCode')?.value;
      const prevErrStr = prevError ? String(prevError) : null;
      const currErrStr = currError ? String(currError) : null;
      if (prevErrStr !== currErrStr) {
        pushEvent(events, {
          deviceId,
          roomId,
          vendor,
          domain: 'hvac',
          eventType: currErrStr ? 'hvac_error' : 'hvac_error_cleared',
          severity: currErrStr ? 'critical' : 'info',
          summary: currErrStr
            ? `Code erreur Daikin : ${currErrStr}`
            : 'Code erreur Daikin résolu',
          prevValue: prevErrStr ?? 'Aucun',
          newValue: currErrStr ?? 'Aucun',
          occurredAt,
        });
      }
    }
  }

  // 5. Sécurité & Détecteurs (X-Sense / Xiaomi / Tuya)
  if (domains.includes('security')) {
    const prevXs = extractXSenseSummary(previous.lastRawStatus, 'fr');
    const currXs = extractXSenseSummary(current.lastRawStatus, 'fr');
    if (prevXs && currXs) {
      if (prevXs.alarmStatus !== currXs.alarmStatus) {
        const isCritical =
          currXs.alarmStatus === 'smoke' ||
          currXs.alarmStatus === 'co' ||
          currXs.alarmStatus === 'water_leak';
        const isWarn = currXs.alarmStatus === 'muted' || currXs.alarmStatus === 'fault';
        pushEvent(events, {
          deviceId,
          roomId,
          vendor,
          domain: 'security',
          eventType: isCritical
            ? 'security_alarm'
            : currXs.alarmStatus === 'muted'
              ? 'security_muted'
              : currXs.alarmStatus === 'fault'
                ? 'security_fault'
                : 'security_cleared',
          severity: isCritical ? 'critical' : isWarn ? 'warning' : 'info',
          summary: isCritical
            ? `Alerte détectée : ${currXs.alarmLabel}`
            : currXs.alarmStatus === 'normal'
              ? 'Retour à l’état normal'
              : `État sécurité : ${currXs.alarmLabel}`,
          prevValue: prevXs.alarmLabel,
          newValue: currXs.alarmLabel,
          occurredAt,
        });
      }

      if (
        currXs.coPpm !== null &&
        currXs.coPpm >= 30 &&
        ((prevXs.coPpm ?? 0) < 30 || currXs.coPpm - (prevXs.coPpm ?? 0) >= 10)
      ) {
        pushEvent(events, {
          deviceId,
          roomId,
          vendor,
          domain: 'security',
          eventType: 'security_co_level',
          severity: currXs.coPpm >= 50 ? 'critical' : 'warning',
          summary: `Élévation CO : ${currXs.coPpm} ppm`,
          prevValue: prevXs.coPpm !== null ? `${prevXs.coPpm} ppm` : null,
          newValue: `${currXs.coPpm} ppm`,
          occurredAt,
        });
      }
    }

    const prevMi = extractXiaomiSummary(previous.lastRawStatus, 'fr');
    const currMi = extractXiaomiSummary(current.lastRawStatus, 'fr');
    if (prevMi && currMi) {
      if (
        prevMi.isAlert !== currMi.isAlert ||
        (currMi.isAlert && prevMi.alertLabel !== currMi.alertLabel)
      ) {
        pushEvent(events, {
          deviceId,
          roomId,
          vendor,
          domain: 'security',
          eventType: currMi.isAlert ? 'security_alarm' : 'security_cleared',
          severity: currMi.isAlert ? 'critical' : 'info',
          summary: currMi.isAlert
            ? `Alerte : ${currMi.alertLabel ?? 'Déclenchement détecté'}`
            : 'Fin d’alerte (retour à la normale)',
          prevValue: prevMi.alertLabel ?? 'Normal',
          newValue: currMi.alertLabel ?? 'Normal',
          occurredAt,
        });
      }

      const prevStateLabel = prevMi.mode ?? prevMi.vacuumState ?? null;
      const currStateLabel = currMi.mode ?? currMi.vacuumState ?? null;
      if (prevStateLabel !== currStateLabel && (prevStateLabel || currStateLabel)) {
        pushEvent(events, {
          deviceId,
          roomId,
          vendor,
          domain: 'security',
          eventType: 'security_mode',
          severity: 'info',
          summary: `Mode appareil : ${currStateLabel ?? 'Veille'}`,
          prevValue: prevStateLabel ?? 'Veille',
          newValue: currStateLabel ?? 'Veille',
          occurredAt,
        });
      }
    }

    const prevMotion = extractMotionPresenceSummary(previous, 'fr');
    const currMotion = extractMotionPresenceSummary(current, 'fr');
    if (prevMotion && currMotion) {
      let emittedMotionSubEvent = false;
      if (
        prevMotion.presenceActive !== null &&
        currMotion.presenceActive !== null &&
        prevMotion.presenceActive !== currMotion.presenceActive
      ) {
        emittedMotionSubEvent = true;
        pushEvent(events, {
          deviceId,
          roomId,
          vendor,
          domain: 'security',
          eventType: currMotion.presenceActive ? 'presence_detected' : 'presence_cleared',
          severity: 'info',
          summary: currMotion.presenceActive ? 'Présence détectée' : 'Fin de présence',
          prevValue: prevMotion.presenceActive ? 'Présence' : 'RAS',
          newValue: currMotion.presenceActive ? 'Présence' : 'RAS',
          occurredAt,
        });
      }

      if (
        prevMotion.pirActive !== null &&
        currMotion.pirActive !== null &&
        prevMotion.pirActive !== currMotion.pirActive
      ) {
        emittedMotionSubEvent = true;
        pushEvent(events, {
          deviceId,
          roomId,
          vendor,
          domain: 'security',
          eventType: currMotion.pirActive ? 'motion_detected' : 'motion_cleared',
          severity: 'info',
          summary: currMotion.pirActive ? 'Mouvement détecté' : 'Fin de mouvement',
          prevValue: prevMotion.pirActive ? 'Mouvement' : 'RAS',
          newValue: currMotion.pirActive ? 'Mouvement' : 'RAS',
          occurredAt,
        });
      }

      if (!emittedMotionSubEvent && prevMotion.isActive !== currMotion.isActive) {
        const isPresence = currMotion.kind !== 'pir';
        pushEvent(events, {
          deviceId,
          roomId,
          vendor,
          domain: 'security',
          eventType: isPresence
            ? currMotion.isActive
              ? 'presence_detected'
              : 'presence_cleared'
            : currMotion.isActive
              ? 'motion_detected'
              : 'motion_cleared',
          severity: 'info',
          summary: isPresence
            ? currMotion.isActive
              ? 'Présence détectée'
              : 'Fin de présence'
            : currMotion.isActive
              ? 'Mouvement détecté'
              : 'Fin de mouvement',
          prevValue: prevMotion.isActive ? (isPresence ? 'Présence' : 'Mouvement') : 'RAS',
          newValue: currMotion.isActive ? (isPresence ? 'Présence' : 'Mouvement') : 'RAS',
          occurredAt,
        });
      }

      if (!prevMotion.tamperAlert && currMotion.tamperAlert) {
        pushEvent(events, {
          deviceId,
          roomId,
          vendor,
          domain: 'security',
          eventType: 'motion_tamper',
          severity: 'critical',
          summary: 'Alerte arrachement / sabotage',
          prevValue: 'Normal',
          newValue: 'Sabotage',
          occurredAt,
        });
      }
    }
  }

  // Fallback pour capteur sécurité Tuya (fumée/fuite/gaz) si aucun summary X-Sense/Xiaomi
  if (
    primaryDomain === 'security' &&
    vendor === 'tuya' &&
    Array.isArray(current.lastRawStatus)
  ) {
    const alarmCodes = ['smoke_sensor_status', 'watersensor_state', 'gas_sensor_status', 'alarm_state'];
    for (const code of alarmCodes) {
      const prevVal = previous.lastRawStatus?.find((d) => d.code === code)?.value;
      const currVal = current.lastRawStatus?.find((d) => d.code === code)?.value;
      if (currVal !== undefined && prevVal !== undefined && String(prevVal) !== String(currVal)) {
        const normalVal = /^(normal|none|false|0|no_alarm)$/i.test(String(currVal));
        pushEvent(events, {
          deviceId,
          roomId,
          vendor,
          domain: 'security',
          eventType: normalVal ? 'security_cleared' : 'security_alarm',
          severity: normalVal ? 'info' : 'critical',
          summary: normalVal ? 'Retour à la normale' : `Détection (${code} : ${String(currVal)})`,
          prevValue: String(prevVal),
          newValue: String(currVal),
          occurredAt,
          discriminator: code,
        });
      }
    }
  }

  return events;
}

export async function persistDeviceEventsInDb(
  db: AppDatabase,
  events: NewDeviceEventInput[]
): Promise<number> {
  if (events.length === 0) return 0;

  const uniqueMap = new Map<string, NewDeviceEventInput>();
  for (const ev of events) {
    if (!uniqueMap.has(ev.dedupKey)) {
      uniqueMap.set(ev.dedupKey, ev);
    }
  }
  const rows = Array.from(uniqueMap.values());
  if (rows.length === 0) return 0;

  const inserted = await db
    .insert(deviceEvents)
    .values(
      rows.map((ev) => ({
        deviceId: ev.deviceId,
        roomId: ev.roomId,
        vendor: ev.vendor,
        domain: ev.domain,
        eventType: ev.eventType,
        severity: ev.severity,
        source: ev.source,
        origin: ev.origin,
        summary: ev.summary,
        prevValue: ev.prevValue,
        newValue: ev.newValue,
        metadata: ev.metadata ?? null,
        dedupKey: ev.dedupKey,
        occurredAt: ev.occurredAt,
      }))
    )
    .onConflictDoNothing({ target: deviceEvents.dedupKey })
    .returning({ id: deviceEvents.id });

  return inserted.length;
}

export function persistDeviceEventsInDemo(
  state: { deviceEvents: DeviceEventRecord[]; nextDeviceEventId: number },
  events: NewDeviceEventInput[]
): number {
  if (events.length === 0) return 0;
  const existingKeys = new Set(state.deviceEvents.map((e) => e.dedupKey));
  let inserted = 0;

  for (const ev of events) {
    if (existingKeys.has(ev.dedupKey)) continue;
    existingKeys.add(ev.dedupKey);
    state.deviceEvents.push({
      id: state.nextDeviceEventId++,
      deviceId: ev.deviceId,
      roomId: ev.roomId,
      vendor: ev.vendor,
      domain: ev.domain,
      eventType: ev.eventType,
      severity: ev.severity,
      source: ev.source,
      origin: ev.origin,
      summary: ev.summary,
      prevValue: ev.prevValue,
      newValue: ev.newValue,
      metadata: ev.metadata ?? null,
      dedupKey: ev.dedupKey,
      occurredAt: ev.occurredAt.toISOString(),
    });
    inserted++;
  }

  return inserted;
}
