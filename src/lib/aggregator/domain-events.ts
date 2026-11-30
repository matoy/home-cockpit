import { extractCoverSummary } from '../covers-utils';
import { getParisDateAndTime } from '../tariff-engine';
import type {
  ContactActivityPoint,
  ContactEventItem,
  ContactSensorStat,
  ContactsPayload,
  CoverActivityPoint,
  CoverDeviceHistoryStat,
  CoverEventItem,
  CoverHistoryState,
  CoversPayload,
  DeviceEventDomain,
  DeviceEventRecord,
  DeviceRecord,
  EnrichedDeviceEventItem,
  MetricReadingRecord,
  RoomRecord,
  TimeRange,
} from '@/types';

export function resolveBucketMode(
  range: TimeRange,
  effectiveHours: number
): Exclude<TimeRange, 'custom'> {
  if (range !== 'custom') return range;
  if (effectiveHours <= 48) return '24h';
  if (effectiveHours <= 24 * 10) return '7d';
  if (effectiveHours <= 24 * 90) return '30d';
  return '365d';
}

export function getBucketInfo(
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

function formatCoverStateLabel(
  state: CoverHistoryState,
  openPct: number | null
): string {
  if (state === 'closed') return openPct !== null ? `Fermé (${openPct}%)` : 'Fermé';
  if (state === 'open') return openPct !== null ? `Ouvert (${openPct}%)` : 'Ouvert';
  if (state === 'partial') return openPct !== null ? `Partiel (${openPct}%)` : 'Partiel';
  return 'Inconnu / RTS';
}

/**
 * Agrège les capteurs d'ouverture, les volets/stores et les journaux d'événements
 * multi-domaines (`contact`, `cover`, `hvac`, `security`) en dédupliquant les transitions historiques.
 */
export function aggregateContactsCoversAndEvents(params: {
  filteredDevices: DeviceRecord[];
  filteredDeviceIds: Set<string>;
  filteredReadings: MetricReadingRecord[];
  deviceEvents: DeviceEventRecord[];
  deviceMap: Map<string, DeviceRecord>;
  roomMap: Map<number, RoomRecord>;
  range: TimeRange;
  effectiveHours: number;
  slotMinutes24h: 15 | 30;
  startMs: number;
  endMs: number;
  now: Date;
}): {
  contacts: ContactsPayload;
  covers: CoversPayload;
  deviceEvents: Record<DeviceEventDomain, EnrichedDeviceEventItem[]>;
} {
  const {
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
  } = params;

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
    contacts,
    covers,
    deviceEvents: deviceEventsByDomain,
  };
}
