import { and, eq, gte, lte, notInArray, sql } from 'drizzle-orm';
import type { AppDatabase } from '@/db';
import {
  automations,
  collectionLogs,
  deviceEvents,
  devices,
  deviceVendorLinks,
  meterReadings,
  metricReadings,
  rooms,
  tariffPeriods,
  vendorConnections,
} from '@/db/schema';
import { ensureSchemaInitialized, resetSeedCheckCache } from '../services/shared';
import { normalizeIsoDate, type BackupArchiveV1 } from '../backup-parser';
import type { BackupImportMode, BackupImportResult } from '@/types';
import type { BackupImportCounters } from './import-demo';

const METRIC_INSERT_CHUNK_SIZE = 500;

async function resetPostgresSequences(db: AppDatabase): Promise<void> {
  const targets = [
    ['rooms', 'id'],
    ['device_vendor_links', 'id'],
    ['tariff_periods', 'id'],
    ['metric_readings', 'id'],
    ['meter_readings', 'id'],
    ['collection_logs', 'id'],
  ] as const;

  for (const [table, col] of targets) {
    await db.execute(
      sql.raw(
        `SELECT setval(pg_get_serial_sequence('${table}', '${col}'), COALESCE((SELECT MAX("${col}") FROM "${table}"), 1), (SELECT COUNT(*) > 0 FROM "${table}"))`
      )
    );
  }
}

export async function importBackupIntoPostgres(params: {
  db: AppDatabase;
  archive: BackupArchiveV1;
  mode: BackupImportMode;
  importMetrics: boolean;
  importEncryptedSessions: boolean;
  warnings: string[];
  imported: BackupImportCounters;
}): Promise<BackupImportResult> {
  const { db, archive, mode, importMetrics, importEncryptedSessions, warnings, imported } = params;
  let skippedMetricsDuplicates = 0;

  await ensureSchemaInitialized(db);

  if (mode === 'replace') {
    await db.delete(deviceVendorLinks);
    await db.delete(automations);
    await db.delete(tariffPeriods);
    if (importMetrics) {
      await db.delete(metricReadings);
      await db.delete(meterReadings);
      await db.delete(deviceEvents);
      await db.delete(collectionLogs);
    }

    const keepRoomIds = archive.data.rooms.map((r) => r.id);
    if (keepRoomIds.length > 0) {
      await db.delete(rooms).where(notInArray(rooms.id, keepRoomIds));
    } else {
      await db.delete(rooms);
    }

    for (const r of archive.data.rooms) {
      await db
        .insert(rooms)
        .values({
          id: r.id,
          name: r.name,
          icon: r.icon,
          color: r.color,
          targetTempMin: r.targetTempMin,
          targetTempMax: r.targetTempMax,
          targetHumidityMin: r.targetHumidityMin,
          targetHumidityMax: r.targetHumidityMax,
          createdAt: new Date(r.createdAt),
        })
        .onConflictDoUpdate({
          target: rooms.id,
          set: {
            name: r.name,
            icon: r.icon,
            color: r.color,
            targetTempMin: r.targetTempMin,
            targetTempMax: r.targetTempMax,
            targetHumidityMin: r.targetHumidityMin,
            targetHumidityMax: r.targetHumidityMax,
          },
        });
      imported.rooms++;
    }

    const keepDeviceIds = archive.data.devices.map((d) => d.id);
    if (keepDeviceIds.length > 0) {
      await db.delete(devices).where(notInArray(devices.id, keepDeviceIds));
    } else {
      await db.delete(devices);
    }

    const validRoomIds = new Set(keepRoomIds);
    for (const d of archive.data.devices) {
      const targetRoomId = d.roomId !== null && validRoomIds.has(d.roomId) ? d.roomId : null;
      await db
        .insert(devices)
        .values({
          id: d.id,
          name: d.name,
          customName: d.customName,
          primaryVendor: d.primaryVendor,
          systems: d.systems,
          roomId: targetRoomId,
          category: d.category,
          tuyaCategory: d.tuyaCategory,
          productName: d.productName,
          ipAddress: d.ipAddress,
          macAddress: d.macAddress,
          isOnline: d.isOnline,
          isMonitored: d.isMonitored,
          ignoreOfflineAlert: d.ignoreOfflineAlert,
          invertCoverBadge: d.invertCoverBadge ?? false,
          excludeFromTotals: d.excludeFromTotals,
          energyMode: d.energyMode,
          dpConfig: d.dpConfig,
          lastRawStatus: d.lastRawStatus,
          lastSeenAt: d.lastSeenAt ? new Date(d.lastSeenAt) : null,
          lastPowerW: d.lastPowerW,
          lastVoltageV: d.lastVoltageV,
          lastAddEleKwh: d.lastAddEleKwh,
          lastTempC: d.lastTempC,
          lastHumidityPct: d.lastHumidityPct,
          lastBatteryPct: d.lastBatteryPct,
          lastContactOpen: d.lastContactOpen,
        })
        .onConflictDoUpdate({
          target: devices.id,
          set: {
            name: d.name,
            customName: d.customName,
            primaryVendor: d.primaryVendor,
            systems: d.systems,
            roomId: targetRoomId,
            category: d.category,
            tuyaCategory: d.tuyaCategory,
            productName: d.productName,
            ipAddress: d.ipAddress,
            macAddress: d.macAddress,
            isOnline: d.isOnline,
            isMonitored: d.isMonitored,
            ignoreOfflineAlert: d.ignoreOfflineAlert ?? false,
            invertCoverBadge: d.invertCoverBadge ?? false,
            excludeFromTotals: d.excludeFromTotals,
            energyMode: d.energyMode,
            dpConfig: d.dpConfig,
            lastRawStatus: d.lastRawStatus,
            lastSeenAt: d.lastSeenAt ? new Date(d.lastSeenAt) : null,
            lastPowerW: d.lastPowerW,
            lastVoltageV: d.lastVoltageV,
            lastAddEleKwh: d.lastAddEleKwh,
            lastTempC: d.lastTempC,
            lastHumidityPct: d.lastHumidityPct,
            lastBatteryPct: d.lastBatteryPct,
            lastContactOpen: d.lastContactOpen,
          },
        });
      imported.devices++;
    }

    const validDeviceIds = new Set(keepDeviceIds);
    for (const l of archive.data.deviceVendorLinks) {
      if (!validDeviceIds.has(l.deviceId)) continue;
      await db
        .insert(deviceVendorLinks)
        .values({
          deviceId: l.deviceId,
          vendor: l.vendor,
          externalId: l.externalId,
          externalName: l.externalName,
          vendorMetadata: l.vendorMetadata ?? null,
          isPrimaryTelemetry: l.isPrimaryTelemetry,
          linkedAt: new Date(l.linkedAt),
        })
        .onConflictDoNothing();
      imported.deviceVendorLinks++;
    }

    for (const t of archive.data.tariffPeriods) {
      await db.insert(tariffPeriods).values({
        label: t.label,
        startDate: t.startDate,
        endDate: t.endDate,
        mode: t.mode,
        baseRateEur: t.baseRateEur,
        hpRateEur: t.hpRateEur,
        hcRateEur: t.hcRateEur,
        hcSlots: t.hcSlots,
        tempoConfig: t.tempoConfig ?? null,
        monthlySubscriptionEur: t.monthlySubscriptionEur,
        vatRatePct: t.vatRatePct ?? 20,
        subscriptionVatRatePct: t.subscriptionVatRatePct ?? 20,
        exciseRateEur: t.exciseRateEur ?? 0,
        contributions: Array.isArray(t.contributions) ? t.contributions : [],
        createdAt: new Date(t.createdAt),
      });
      imported.tariffPeriods++;
    }

    for (const a of archive.data.automations) {
      await db
        .insert(automations)
        .values({
          id: a.id,
          homeId: a.homeId,
          vendor: a.vendor,
          name: a.name,
          ruleType: a.ruleType,
          enabled: a.enabled,
          matchType: a.matchType,
          effectiveTime: a.effectiveTime,
          conditions: a.conditions,
          actions: a.actions,
          rawPayload: a.rawPayload,
          syncedAt: new Date(a.syncedAt),
        })
        .onConflictDoUpdate({
          target: automations.id,
          set: {
            homeId: a.homeId,
            vendor: a.vendor,
            name: a.name,
            ruleType: a.ruleType,
            enabled: a.enabled,
            matchType: a.matchType,
            effectiveTime: a.effectiveTime,
            conditions: a.conditions,
            actions: a.actions,
            rawPayload: a.rawPayload,
            syncedAt: new Date(a.syncedAt),
          },
        });
      imported.automations++;
    }

    if (importEncryptedSessions) {
      await db.delete(vendorConnections);
    }
    for (const vc of archive.data.vendorConnections) {
      const hasTokenInArchive =
        importEncryptedSessions && Boolean(vc.accessToken || vc.refreshToken);
      await db
        .insert(vendorConnections)
        .values({
          vendor: vc.vendor,
          mode: vc.mode,
          status: hasTokenInArchive ? vc.status : 'disconnected',
          accessToken: hasTokenInArchive ? vc.accessToken : null,
          refreshToken: hasTokenInArchive ? vc.refreshToken : null,
          tokenExpiresAt:
            hasTokenInArchive && vc.tokenExpiresAt ? new Date(vc.tokenExpiresAt) : null,
          config: vc.config,
          lastSyncedAt: vc.lastSyncedAt ? new Date(vc.lastSyncedAt) : null,
          lastError: vc.lastError,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: vendorConnections.vendor,
          set: {
            mode: vc.mode,
            config: vc.config,
            ...(hasTokenInArchive
              ? {
                  status: vc.status,
                  accessToken: vc.accessToken,
                  refreshToken: vc.refreshToken,
                  tokenExpiresAt: vc.tokenExpiresAt ? new Date(vc.tokenExpiresAt) : null,
                }
              : {}),
            lastSyncedAt: vc.lastSyncedAt ? new Date(vc.lastSyncedAt) : null,
            lastError: vc.lastError,
            updatedAt: new Date(),
          },
        });
      imported.vendorConnections++;
    }

    if (importMetrics && archive.data.metricReadings.length > 0) {
      const rows = archive.data.metricReadings
        .filter((r) => validDeviceIds.has(r.deviceId))
        .map((r) => ({
          deviceId: r.deviceId,
          roomId: r.roomId !== null && validRoomIds.has(r.roomId) ? r.roomId : null,
          recordedAt: new Date(r.recordedAt),
          powerW: r.powerW,
          voltageV: r.voltageV,
          energyKwh: r.energyKwh,
          energySource: r.energySource,
          tempC: r.tempC,
          humidityPct: r.humidityPct,
          contactOpen: r.contactOpen,
          coverState: r.coverState ?? null,
          coverOpenPct: r.coverOpenPct ?? null,
        }));

      for (let i = 0; i < rows.length; i += METRIC_INSERT_CHUNK_SIZE) {
        const chunk = rows.slice(i, i + METRIC_INSERT_CHUNK_SIZE);
        await db.insert(metricReadings).values(chunk);
        imported.metricReadings += chunk.length;
      }

      const logValues = archive.data.collectionLogs.map((l) => ({
        executedAt: new Date(l.executedAt),
        trigger: l.trigger,
        devicesCount: l.devicesCount,
        readingsInserted: l.readingsInserted,
        status: l.status,
        errorMessage: l.errorMessage,
        durationMs: l.durationMs,
      }));
      for (let i = 0; i < logValues.length; i += METRIC_INSERT_CHUNK_SIZE) {
        const chunk = logValues.slice(i, i + METRIC_INSERT_CHUNK_SIZE);
        await db.insert(collectionLogs).values(chunk);
        imported.collectionLogs += chunk.length;
      }

      if (archive.data.deviceEvents && archive.data.deviceEvents.length > 0) {
        const eventValues = archive.data.deviceEvents
          .filter((ev) => validDeviceIds.has(ev.deviceId))
          .map((ev) => ({
            deviceId: ev.deviceId,
            roomId: ev.roomId !== null && validRoomIds.has(ev.roomId) ? ev.roomId : null,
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
            occurredAt: new Date(ev.occurredAt),
          }));
        for (let i = 0; i < eventValues.length; i += METRIC_INSERT_CHUNK_SIZE) {
          const chunk = eventValues.slice(i, i + METRIC_INSERT_CHUNK_SIZE);
          const insertedRows = await db
            .insert(deviceEvents)
            .values(chunk)
            .onConflictDoNothing({ target: deviceEvents.dedupKey })
            .returning({ id: deviceEvents.id });
          imported.deviceEvents += insertedRows.length;
        }
      }
    }

    if (importMetrics && archive.data.meterReadings && archive.data.meterReadings.length > 0) {
      const meterValues = archive.data.meterReadings.map((m) => ({
        pointId: m.pointId,
        granularity: m.granularity,
        recordedAt: new Date(m.recordedAt),
        dateKey: m.dateKey,
        energyKwh: m.energyKwh,
        powerW: m.powerW,
      }));
      for (let i = 0; i < meterValues.length; i += METRIC_INSERT_CHUNK_SIZE) {
        const chunk = meterValues.slice(i, i + METRIC_INSERT_CHUNK_SIZE);
        await db
          .insert(meterReadings)
          .values(chunk)
          .onConflictDoUpdate({
            target: [meterReadings.pointId, meterReadings.granularity, meterReadings.recordedAt],
            set: {
              dateKey: sql`excluded.date_key`,
              energyKwh: sql`excluded.energy_kwh`,
              powerW: sql`excluded.power_w`,
            },
          });
      }
    }

    await resetPostgresSequences(db);
    resetSeedCheckCache();
  } else {
    // mode === 'merge' (Upsert)
    const existingRooms = await db.select().from(rooms);
    const roomById = new Map(existingRooms.map((r) => [r.id, r]));
    const roomByName = new Map(existingRooms.map((r) => [r.name.trim().toLowerCase(), r]));
    const roomIdMap = new Map<number, number>();

    for (const r of archive.data.rooms) {
      const match = roomById.get(r.id) ?? roomByName.get(r.name.trim().toLowerCase());
      if (match) {
        await db
          .update(rooms)
          .set({
            name: r.name,
            icon: r.icon,
            color: r.color,
            targetTempMin: r.targetTempMin,
            targetTempMax: r.targetTempMax,
            targetHumidityMin: r.targetHumidityMin,
            targetHumidityMax: r.targetHumidityMax,
          })
          .where(eq(rooms.id, match.id));
        roomIdMap.set(r.id, match.id);
      } else {
        const canPreserveId = !roomById.has(r.id);
        const [inserted] = await db
          .insert(rooms)
          .values({
            ...(canPreserveId ? { id: r.id } : {}),
            name: r.name,
            icon: r.icon,
            color: r.color,
            targetTempMin: r.targetTempMin,
            targetTempMax: r.targetTempMax,
            targetHumidityMin: r.targetHumidityMin,
            targetHumidityMax: r.targetHumidityMax,
            createdAt: new Date(r.createdAt),
          })
          .returning();
        roomById.set(inserted.id, inserted);
        roomByName.set(inserted.name.trim().toLowerCase(), inserted);
        roomIdMap.set(r.id, inserted.id);
      }
      imported.rooms++;
    }

    for (const d of archive.data.devices) {
      const mappedRoomId =
        d.roomId !== null
          ? (roomIdMap.get(d.roomId) ?? (roomById.has(d.roomId) ? d.roomId : null))
          : null;
      await db
        .insert(devices)
        .values({
          id: d.id,
          name: d.name,
          customName: d.customName,
          primaryVendor: d.primaryVendor,
          systems: d.systems,
          roomId: mappedRoomId,
          category: d.category,
          tuyaCategory: d.tuyaCategory,
          productName: d.productName,
          ipAddress: d.ipAddress,
          macAddress: d.macAddress,
          isOnline: d.isOnline,
          isMonitored: d.isMonitored,
          ignoreOfflineAlert: d.ignoreOfflineAlert,
          invertCoverBadge: d.invertCoverBadge ?? false,
          excludeFromTotals: d.excludeFromTotals,
          energyMode: d.energyMode,
          dpConfig: d.dpConfig,
          lastRawStatus: d.lastRawStatus,
          lastSeenAt: d.lastSeenAt ? new Date(d.lastSeenAt) : null,
          lastPowerW: d.lastPowerW,
          lastVoltageV: d.lastVoltageV,
          lastAddEleKwh: d.lastAddEleKwh,
          lastTempC: d.lastTempC,
          lastHumidityPct: d.lastHumidityPct,
          lastBatteryPct: d.lastBatteryPct,
          lastContactOpen: d.lastContactOpen,
        })
        .onConflictDoUpdate({
          target: devices.id,
          set: {
            name: d.name,
            customName: d.customName,
            primaryVendor: d.primaryVendor,
            systems: d.systems,
            roomId: mappedRoomId,
            category: d.category,
            tuyaCategory: d.tuyaCategory,
            productName: d.productName,
            ipAddress: d.ipAddress,
            macAddress: d.macAddress,
            isOnline: d.isOnline,
            isMonitored: d.isMonitored,
            ignoreOfflineAlert: d.ignoreOfflineAlert ?? false,
            invertCoverBadge: d.invertCoverBadge ?? false,
            excludeFromTotals: d.excludeFromTotals,
            energyMode: d.energyMode,
            dpConfig: d.dpConfig,
            lastRawStatus: d.lastRawStatus,
            lastSeenAt: d.lastSeenAt ? new Date(d.lastSeenAt) : null,
            lastPowerW: d.lastPowerW,
            lastVoltageV: d.lastVoltageV,
            lastAddEleKwh: d.lastAddEleKwh,
            lastTempC: d.lastTempC,
            lastHumidityPct: d.lastHumidityPct,
            lastBatteryPct: d.lastBatteryPct,
            lastContactOpen: d.lastContactOpen,
          },
        });
      imported.devices++;
    }

    const allDeviceRows = await db.select({ id: devices.id }).from(devices);
    const validDeviceIds = new Set(allDeviceRows.map((d) => d.id));

    for (const l of archive.data.deviceVendorLinks) {
      if (!validDeviceIds.has(l.deviceId)) continue;
      await db
        .insert(deviceVendorLinks)
        .values({
          deviceId: l.deviceId,
          vendor: l.vendor,
          externalId: l.externalId,
          externalName: l.externalName,
          vendorMetadata: l.vendorMetadata ?? null,
          isPrimaryTelemetry: l.isPrimaryTelemetry,
          linkedAt: new Date(l.linkedAt),
        })
        .onConflictDoUpdate({
          target: [deviceVendorLinks.vendor, deviceVendorLinks.externalId],
          set: {
            deviceId: l.deviceId,
            externalName: l.externalName,
            vendorMetadata: l.vendorMetadata ?? null,
            isPrimaryTelemetry: l.isPrimaryTelemetry,
          },
        });
      imported.deviceVendorLinks++;
    }

    const existingTariffs = await db.select().from(tariffPeriods);
    for (const t of archive.data.tariffPeriods) {
      const existing = existingTariffs.find(
        (cur) =>
          cur.startDate === t.startDate &&
          cur.mode === t.mode &&
          cur.label.trim().toLowerCase() === t.label.trim().toLowerCase()
      );
      if (existing) {
        await db
          .update(tariffPeriods)
          .set({
            endDate: t.endDate,
            baseRateEur: t.baseRateEur,
            hpRateEur: t.hpRateEur,
            hcRateEur: t.hcRateEur,
            hcSlots: t.hcSlots,
            tempoConfig: t.tempoConfig ?? null,
            monthlySubscriptionEur: t.monthlySubscriptionEur,
            vatRatePct: t.vatRatePct ?? 20,
            subscriptionVatRatePct: t.subscriptionVatRatePct ?? 20,
            exciseRateEur: t.exciseRateEur ?? 0,
            contributions: Array.isArray(t.contributions) ? t.contributions : [],
          })
          .where(eq(tariffPeriods.id, existing.id));
      } else {
        await db.insert(tariffPeriods).values({
          label: t.label,
          startDate: t.startDate,
          endDate: t.endDate,
          mode: t.mode,
          baseRateEur: t.baseRateEur,
          hpRateEur: t.hpRateEur,
          hcRateEur: t.hcRateEur,
          hcSlots: t.hcSlots,
          tempoConfig: t.tempoConfig ?? null,
          monthlySubscriptionEur: t.monthlySubscriptionEur,
          vatRatePct: t.vatRatePct ?? 20,
          subscriptionVatRatePct: t.subscriptionVatRatePct ?? 20,
          exciseRateEur: t.exciseRateEur ?? 0,
          contributions: Array.isArray(t.contributions) ? t.contributions : [],
          createdAt: new Date(t.createdAt),
        });
      }
      imported.tariffPeriods++;
    }

    for (const a of archive.data.automations) {
      await db
        .insert(automations)
        .values({
          id: a.id,
          homeId: a.homeId,
          vendor: a.vendor,
          name: a.name,
          ruleType: a.ruleType,
          enabled: a.enabled,
          matchType: a.matchType,
          effectiveTime: a.effectiveTime,
          conditions: a.conditions,
          actions: a.actions,
          rawPayload: a.rawPayload,
          syncedAt: new Date(a.syncedAt),
        })
        .onConflictDoUpdate({
          target: automations.id,
          set: {
            homeId: a.homeId,
            vendor: a.vendor,
            name: a.name,
            ruleType: a.ruleType,
            enabled: a.enabled,
            matchType: a.matchType,
            effectiveTime: a.effectiveTime,
            conditions: a.conditions,
            actions: a.actions,
            rawPayload: a.rawPayload,
            syncedAt: new Date(a.syncedAt),
          },
        });
      imported.automations++;
    }

    for (const vc of archive.data.vendorConnections) {
      const hasTokenInArchive =
        importEncryptedSessions && Boolean(vc.accessToken || vc.refreshToken);
      await db
        .insert(vendorConnections)
        .values({
          vendor: vc.vendor,
          mode: vc.mode,
          status: hasTokenInArchive ? vc.status : 'disconnected',
          accessToken: hasTokenInArchive ? vc.accessToken : null,
          refreshToken: hasTokenInArchive ? vc.refreshToken : null,
          tokenExpiresAt:
            hasTokenInArchive && vc.tokenExpiresAt ? new Date(vc.tokenExpiresAt) : null,
          config: vc.config,
          lastSyncedAt: vc.lastSyncedAt ? new Date(vc.lastSyncedAt) : null,
          lastError: vc.lastError,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: vendorConnections.vendor,
          set: {
            mode: vc.mode,
            config: vc.config,
            ...(hasTokenInArchive
              ? {
                  status: vc.status,
                  accessToken: vc.accessToken,
                  refreshToken: vc.refreshToken,
                  tokenExpiresAt: vc.tokenExpiresAt ? new Date(vc.tokenExpiresAt) : null,
                }
              : {}),
            updatedAt: new Date(),
          },
        });
      imported.vendorConnections++;
    }

    if (
      importMetrics &&
      archive.data.metricReadings.length > 0 &&
      archive.stats.metricsDateMin &&
      archive.stats.metricsDateMax
    ) {
      const minDate = new Date(archive.stats.metricsDateMin);
      const maxDate = new Date(archive.stats.metricsDateMax);
      const existingRows = await db
        .select({
          deviceId: metricReadings.deviceId,
          recordedAt: metricReadings.recordedAt,
        })
        .from(metricReadings)
        .where(
          and(gte(metricReadings.recordedAt, minDate), lte(metricReadings.recordedAt, maxDate))
        );
      const existingKeys = new Set(
        existingRows.map((r) => `${r.deviceId}::${r.recordedAt.toISOString()}`)
      );

      const toInsert: Array<typeof metricReadings.$inferInsert> = [];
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
        toInsert.push({
          deviceId: r.deviceId,
          roomId: mappedRoomId,
          recordedAt: new Date(iso),
          powerW: r.powerW,
          voltageV: r.voltageV,
          energyKwh: r.energyKwh,
          energySource: r.energySource,
          tempC: r.tempC,
          humidityPct: r.humidityPct,
          contactOpen: r.contactOpen,
          coverState: r.coverState ?? null,
          coverOpenPct: r.coverOpenPct ?? null,
        });
      }

      for (let i = 0; i < toInsert.length; i += METRIC_INSERT_CHUNK_SIZE) {
        const chunk = toInsert.slice(i, i + METRIC_INSERT_CHUNK_SIZE);
        await db.insert(metricReadings).values(chunk);
        imported.metricReadings += chunk.length;
      }

      if (archive.data.collectionLogs.length > 0) {
        const existingLogRows = await db
          .select({ executedAt: collectionLogs.executedAt, trigger: collectionLogs.trigger })
          .from(collectionLogs)
          .where(gte(collectionLogs.executedAt, minDate));
        const existingLogKeys = new Set(
          existingLogRows.map((l) => `${l.executedAt.toISOString()}::${l.trigger}`)
        );
        const logValues: Array<typeof collectionLogs.$inferInsert> = [];
        for (const l of archive.data.collectionLogs) {
          const iso = normalizeIsoDate(l.executedAt);
          const key = `${iso}::${l.trigger}`;
          if (existingLogKeys.has(key)) continue;
          existingLogKeys.add(key);
          logValues.push({
            executedAt: new Date(iso),
            trigger: l.trigger,
            devicesCount: l.devicesCount,
            readingsInserted: l.readingsInserted,
            status: l.status,
            errorMessage: l.errorMessage,
            durationMs: l.durationMs,
          });
        }
        for (let i = 0; i < logValues.length; i += METRIC_INSERT_CHUNK_SIZE) {
          const chunk = logValues.slice(i, i + METRIC_INSERT_CHUNK_SIZE);
          await db.insert(collectionLogs).values(chunk);
          imported.collectionLogs += chunk.length;
        }
      }

      if (archive.data.meterReadings && archive.data.meterReadings.length > 0) {
        const meterValues = archive.data.meterReadings.map((m) => ({
          pointId: m.pointId,
          granularity: m.granularity,
          recordedAt: new Date(m.recordedAt),
          dateKey: m.dateKey,
          energyKwh: m.energyKwh,
          powerW: m.powerW,
        }));
        for (let i = 0; i < meterValues.length; i += METRIC_INSERT_CHUNK_SIZE) {
          const chunk = meterValues.slice(i, i + METRIC_INSERT_CHUNK_SIZE);
          await db
            .insert(meterReadings)
            .values(chunk)
            .onConflictDoUpdate({
              target: [meterReadings.pointId, meterReadings.granularity, meterReadings.recordedAt],
              set: {
                dateKey: sql`excluded.date_key`,
                energyKwh: sql`excluded.energy_kwh`,
                powerW: sql`excluded.power_w`,
              },
            });
        }
      }
    }

    if (importMetrics && archive.data.deviceEvents && archive.data.deviceEvents.length > 0) {
      const eventValues = archive.data.deviceEvents
        .filter((ev) => validDeviceIds.has(ev.deviceId))
        .map((ev) => {
          const mappedRoomId =
            ev.roomId !== null
              ? (roomIdMap.get(ev.roomId) ?? (roomById.has(ev.roomId) ? ev.roomId : null))
              : null;
          return {
            deviceId: ev.deviceId,
            roomId: mappedRoomId,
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
            occurredAt: new Date(normalizeIsoDate(ev.occurredAt)),
          };
        });
      for (let i = 0; i < eventValues.length; i += METRIC_INSERT_CHUNK_SIZE) {
        const chunk = eventValues.slice(i, i + METRIC_INSERT_CHUNK_SIZE);
        const insertedRows = await db
          .insert(deviceEvents)
          .values(chunk)
          .onConflictDoNothing({ target: deviceEvents.dedupKey })
          .returning({ id: deviceEvents.id });
        imported.deviceEvents += insertedRows.length;
      }
    }

    await resetPostgresSequences(db);
  }

  return {
    mode,
    targetMode: 'live',
    imported,
    skippedMetricsDuplicates,
    warnings,
    message:
      mode === 'replace'
        ? `Restauration complète effectuée : ${imported.rooms} pièce(s), ${imported.devices} appareil(s), ${imported.deviceVendorLinks} liaison(s), ${imported.metricReadings} métrique(s).`
        : `Import fusionné effectué : ${imported.rooms} pièce(s), ${imported.devices} appareil(s), ${imported.deviceVendorLinks} liaison(s), ${imported.metricReadings} métrique(s) ajoutée(s).`,
  };
}
