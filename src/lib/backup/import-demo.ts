import { getDemoState, type DemoVendorConnectionState } from '../demo-store';
import { normalizeIsoDate, type BackupArchiveV1 } from '../backup-parser';
import type { BackupImportMode, BackupImportResult, DeviceRecord, RoomRecord } from '@/types';

export type BackupImportCounters = BackupImportResult['imported'] & {
  deviceEvents: number;
};

function mapConnectionModeToDemo(mode: string): DemoVendorConnectionState['mode'] {
  if (
    mode === 'cloud_key' ||
    mode === 'cloud_account' ||
    mode === 'oauth_prod' ||
    mode === 'oauth_simulator' ||
    mode === 'oauth_cn' ||
    mode === 'bearer_token' ||
    mode === 'mcp' ||
    mode === 'sdm'
  ) {
    return mode;
  }
  return 'cloud_account';
}

export function importBackupIntoDemoStore(params: {
  archive: BackupArchiveV1;
  mode: BackupImportMode;
  importMetrics: boolean;
  warnings: string[];
  imported: BackupImportCounters;
}): BackupImportResult {
  const { archive, mode, importMetrics, warnings, imported } = params;
  let skippedMetricsDuplicates = 0;
  const state = getDemoState();

  if (mode === 'replace') {
    state.rooms = archive.data.rooms.map((r) => ({ ...r }));
    imported.rooms = state.rooms.length;

    const validRoomIds = new Set(state.rooms.map((r) => r.id));
    state.devices = archive.data.devices.map((d) => ({
      ...d,
      roomId: d.roomId !== null && validRoomIds.has(d.roomId) ? d.roomId : null,
    }));
    imported.devices = state.devices.length;

    const validDeviceIds = new Set(state.devices.map((d) => d.id));
    state.vendorLinks = archive.data.deviceVendorLinks
      .filter((l) => validDeviceIds.has(l.deviceId))
      .map((l) => ({
        id: l.id,
        deviceId: l.deviceId,
        vendor: l.vendor,
        externalId: l.externalId,
        externalName: l.externalName,
        isPrimaryTelemetry: l.isPrimaryTelemetry,
        linkedAt: l.linkedAt,
      }));
    imported.deviceVendorLinks = state.vendorLinks.length;

    for (const dev of state.devices) {
      dev.vendorLinks = state.vendorLinks.filter((l) => l.deviceId === dev.id);
    }

    state.tariffs = archive.data.tariffPeriods.map((t) => ({
      ...t,
      hcSlots: t.hcSlots.map((s) => ({ ...s })),
      contributions: Array.isArray(t.contributions)
        ? t.contributions.map((c) => ({ ...c }))
        : [],
    }));
    imported.tariffPeriods = state.tariffs.length;

    state.automations = archive.data.automations.map((a) => ({ ...a }));
    imported.automations = state.automations.length;

    for (const vc of archive.data.vendorConnections) {
      state.vendorConnections[vc.vendor] = {
        mode: mapConnectionModeToDemo(vc.mode),
        connected: vc.status === 'connected',
        config: vc.config ? { ...vc.config } : {},
        lastSyncedAt: vc.lastSyncedAt,
        lastError: vc.lastError,
      };
      imported.vendorConnections++;
    }

    if (importMetrics) {
      state.readings = archive.data.metricReadings
        .filter((r) => validDeviceIds.has(r.deviceId))
        .map((r) => ({
          ...r,
          roomId: r.roomId !== null && validRoomIds.has(r.roomId) ? r.roomId : null,
        }));
      imported.metricReadings = state.readings.length;

      if (archive.data.meterReadings) {
        state.meterReadings = archive.data.meterReadings.map((m) => ({ ...m }));
      } else {
        state.meterReadings = [];
      }

      state.deviceEvents = (archive.data.deviceEvents ?? [])
        .filter((ev) => validDeviceIds.has(ev.deviceId))
        .map((ev) => ({
          ...ev,
          roomId: ev.roomId !== null && validRoomIds.has(ev.roomId) ? ev.roomId : null,
        }));
      imported.deviceEvents = state.deviceEvents.length;

      state.logs = archive.data.collectionLogs.map((l) => ({ ...l }));
      imported.collectionLogs = state.logs.length;
    } else {
      // Conserver uniquement les relevés rattachés aux appareils conservés
      state.readings = state.readings.filter((r) => validDeviceIds.has(r.deviceId));
      state.deviceEvents = state.deviceEvents.filter((ev) => validDeviceIds.has(ev.deviceId));
    }

    state.nextRoomId = state.rooms.reduce((m, r) => Math.max(m, r.id), 0) + 1;
    state.nextLinkId = state.vendorLinks.reduce((m, l) => Math.max(m, l.id), 0) + 1;
    state.nextTariffId = state.tariffs.reduce((m, t) => Math.max(m, t.id), 0) + 1;
    state.nextReadingId = state.readings.reduce((m, r) => Math.max(m, r.id), 0) + 1;
    state.nextLogId = state.logs.reduce((m, l) => Math.max(m, l.id), 0) + 1;
    state.nextDeviceEventId = state.deviceEvents.reduce((m, ev) => Math.max(m, ev.id), 0) + 1;
  } else {
    // mode === 'merge' (Upsert)
    const roomIdMap = new Map<number, number>();
    const roomById = new Map(state.rooms.map((r) => [r.id, r]));
    const roomByName = new Map(state.rooms.map((r) => [r.name.trim().toLowerCase(), r]));

    for (const r of archive.data.rooms) {
      const match = roomById.get(r.id) ?? roomByName.get(r.name.trim().toLowerCase());
      if (match) {
        match.name = r.name;
        match.icon = r.icon;
        match.color = r.color;
        match.targetTempMin = r.targetTempMin;
        match.targetTempMax = r.targetTempMax;
        match.targetHumidityMin = r.targetHumidityMin;
        match.targetHumidityMax = r.targetHumidityMax;
        roomIdMap.set(r.id, match.id);
      } else {
        const newId = roomById.has(r.id) ? state.nextRoomId++ : r.id;
        if (newId >= state.nextRoomId) state.nextRoomId = newId + 1;
        const created: RoomRecord = { ...r, id: newId };
        state.rooms.push(created);
        roomById.set(created.id, created);
        roomByName.set(created.name.trim().toLowerCase(), created);
        roomIdMap.set(r.id, created.id);
      }
      imported.rooms++;
    }

    const devById = new Map(state.devices.map((d) => [d.id, d]));
    for (const d of archive.data.devices) {
      const mappedRoomId =
        d.roomId !== null
          ? (roomIdMap.get(d.roomId) ?? (roomById.has(d.roomId) ? d.roomId : null))
          : null;
      const existing = devById.get(d.id);
      if (existing) {
        Object.assign(existing, { ...d, roomId: mappedRoomId });
      } else {
        const inserted: DeviceRecord = { ...d, roomId: mappedRoomId, vendorLinks: [] };
        state.devices.push(inserted);
        devById.set(inserted.id, inserted);
      }
      imported.devices++;
    }

    const validDeviceIds = new Set(state.devices.map((d) => d.id));
    for (const l of archive.data.deviceVendorLinks) {
      if (!validDeviceIds.has(l.deviceId)) continue;
      const existing = state.vendorLinks.find(
        (cur) => cur.vendor === l.vendor && cur.externalId === l.externalId
      );
      if (existing) {
        existing.deviceId = l.deviceId;
        existing.externalName = l.externalName;
        existing.isPrimaryTelemetry = l.isPrimaryTelemetry;
      } else {
        state.vendorLinks.push({
          id: state.nextLinkId++,
          deviceId: l.deviceId,
          vendor: l.vendor,
          externalId: l.externalId,
          externalName: l.externalName,
          isPrimaryTelemetry: l.isPrimaryTelemetry,
          linkedAt: l.linkedAt,
        });
      }
      imported.deviceVendorLinks++;
    }

    for (const dev of state.devices) {
      dev.vendorLinks = state.vendorLinks.filter((l) => l.deviceId === dev.id);
    }

    for (const t of archive.data.tariffPeriods) {
      const existing = state.tariffs.find(
        (cur) =>
          cur.startDate === t.startDate &&
          cur.mode === t.mode &&
          cur.label.trim().toLowerCase() === t.label.trim().toLowerCase()
      );
      if (existing) {
        Object.assign(existing, {
          ...t,
          id: existing.id,
          hcSlots: t.hcSlots.map((s) => ({ ...s })),
          contributions: Array.isArray(t.contributions)
            ? t.contributions.map((c) => ({ ...c }))
            : [],
        });
      } else {
        state.tariffs.push({
          ...t,
          id: state.nextTariffId++,
          hcSlots: t.hcSlots.map((s) => ({ ...s })),
          contributions: Array.isArray(t.contributions)
            ? t.contributions.map((c) => ({ ...c }))
            : [],
        });
      }
      imported.tariffPeriods++;
    }

    for (const a of archive.data.automations) {
      const existing = state.automations.find((cur) => cur.id === a.id);
      if (existing) {
        Object.assign(existing, { ...a });
      } else {
        state.automations.push({ ...a });
      }
      imported.automations++;
    }

    for (const vc of archive.data.vendorConnections) {
      const prev = state.vendorConnections[vc.vendor];
      state.vendorConnections[vc.vendor] = {
        mode: mapConnectionModeToDemo(vc.mode),
        connected: prev ? prev.connected || vc.status === 'connected' : vc.status === 'connected',
        config:
          vc.config && Object.keys(vc.config).length > 0 ? { ...vc.config } : prev?.config ?? {},
        lastSyncedAt: vc.lastSyncedAt ?? prev?.lastSyncedAt ?? null,
        lastError: vc.lastError,
      };
      imported.vendorConnections++;
    }

    if (importMetrics && archive.data.metricReadings.length > 0) {
      const existingKeys = new Set(
        state.readings.map((r) => `${r.deviceId}::${normalizeIsoDate(r.recordedAt)}`)
      );
      for (const r of archive.data.metricReadings) {
        if (!validDeviceIds.has(r.deviceId)) continue;
        const iso = normalizeIsoDate(r.recordedAt);
        const key = `${r.deviceId}::${iso}`;
        if (existingKeys.has(key)) {
          skippedMetricsDuplicates++;
          continue;
        }
        existingKeys.add(key);
        const mappedRoomId =
          r.roomId !== null
            ? (roomIdMap.get(r.roomId) ?? (roomById.has(r.roomId) ? r.roomId : null))
            : null;
        state.readings.push({
          ...r,
          id: state.nextReadingId++,
          roomId: mappedRoomId,
          recordedAt: iso,
        });
        imported.metricReadings++;
      }

      const existingLogKeys = new Set(
        state.logs.map((l) => `${normalizeIsoDate(l.executedAt)}::${l.trigger}`)
      );
      for (const l of archive.data.collectionLogs) {
        const iso = normalizeIsoDate(l.executedAt);
        const key = `${iso}::${l.trigger}`;
        if (existingLogKeys.has(key)) continue;
        existingLogKeys.add(key);
        state.logs.push({ ...l, id: state.nextLogId++, executedAt: iso });
        imported.collectionLogs++;
      }

      if (archive.data.meterReadings && archive.data.meterReadings.length > 0) {
        const existingMeterKeys = new Set(
          state.meterReadings.map(
            (m) => `${m.pointId}::${m.granularity}::${normalizeIsoDate(m.recordedAt)}`
          )
        );
        for (const m of archive.data.meterReadings) {
          const iso = normalizeIsoDate(m.recordedAt);
          const key = `${m.pointId}::${m.granularity}::${iso}`;
          if (existingMeterKeys.has(key)) continue;
          existingMeterKeys.add(key);
          state.meterReadings.push({ ...m, id: state.nextMeterReadingId++, recordedAt: iso });
        }
      }

      if (archive.data.deviceEvents && archive.data.deviceEvents.length > 0) {
        const existingEventKeys = new Set(state.deviceEvents.map((ev) => ev.dedupKey));
        for (const ev of archive.data.deviceEvents) {
          if (!validDeviceIds.has(ev.deviceId)) continue;
          if (existingEventKeys.has(ev.dedupKey)) continue;
          existingEventKeys.add(ev.dedupKey);
          const mappedRoomId =
            ev.roomId !== null
              ? (roomIdMap.get(ev.roomId) ?? (roomById.has(ev.roomId) ? ev.roomId : null))
              : null;
          state.deviceEvents.push({
            ...ev,
            id: state.nextDeviceEventId++,
            roomId: mappedRoomId,
            occurredAt: normalizeIsoDate(ev.occurredAt),
          });
          imported.deviceEvents++;
        }
      }
    }
  }

  return {
    mode,
    targetMode: 'demo',
    imported,
    skippedMetricsDuplicates,
    warnings,
    message:
      mode === 'replace'
        ? `Restauration complète (mode Démo) : ${imported.rooms} pièce(s), ${imported.devices} appareil(s), ${imported.deviceVendorLinks} liaison(s), ${imported.metricReadings} métrique(s).`
        : `Import fusionné (mode Démo) : ${imported.rooms} pièce(s), ${imported.devices} appareil(s), ${imported.deviceVendorLinks} liaison(s), ${imported.metricReadings} métrique(s) ajoutée(s).`,
  };
}
