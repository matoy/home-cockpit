import zlib from 'node:zlib';
import { asc, gte, sql } from 'drizzle-orm';
import { getDb } from '@/db';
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
import { ensureSchemaInitialized } from '../services/shared';
import { getDemoState } from '../demo-store';
import { isValidVendorId, normalizeSystems } from '../vendors/registry';
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  computeBackupDataSha256,
  computeStatsFromData,
  parseAndValidateBackupBuffer,
  sanitizeCategory,
  sanitizeCoverState,
  sanitizeEnergyMode,
  sanitizeEnergySource,
  type BackupArchiveIntegrity,
  type BackupArchiveV1,
  type BackupVendorConnectionItem,
} from '../backup-parser';
import type {
  AutomationMatchType,
  BackupMetricsRange,
  BackupPreviewResponse,
  BackupStats,
  DeviceEventDomain,
  DeviceEventSeverity,
  DeviceEventSource,
  MeterReadingGranularity,
  MeterReadingRecord,
  VendorId,
} from '@/types';

export interface BackupExportOutput {
  buffer: Buffer;
  filename: string;
  stats: BackupStats;
  compressedBytes: number;
  uncompressedBytes: number;
  archive: BackupArchiveV1;
}

function computeMetricsCutoffDate(range: BackupMetricsRange, now: Date): Date | null {
  if (range === 'none' || range === 'all') return null;
  const days = range === '30d' ? 30 : range === '90d' ? 90 : 365;
  return new Date(now.getTime() - days * 86_400_000);
}

function formatBackupFilename(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = [
    now.getUTCFullYear(),
    pad(now.getUTCMonth() + 1),
    pad(now.getUTCDate()),
    '-',
    pad(now.getUTCHours()),
    pad(now.getUTCMinutes()),
  ].join('');
  return `home-cockpit-backup-${stamp}.json.gz`;
}

/**
 * Exporte la configuration (pièces, appareils, liaisons, tarifs, automatisations, réglages systèmes)
 * et optionnellement les métriques historiques dans une archive JSON compressée Gzip (`.json.gz`).
 */
export async function exportBackupArchive(options?: {
  metricsRange?: BackupMetricsRange;
  includeEncryptedSessions?: boolean;
}): Promise<BackupExportOutput> {
  const metricsRange: BackupMetricsRange = options?.metricsRange ?? 'none';
  const includeMetrics = metricsRange !== 'none';
  const includeEncryptedSessions = Boolean(options?.includeEncryptedSessions);
  const now = new Date();
  const cutoff = computeMetricsCutoffDate(metricsRange, now);

  const db = getDb();
  let data: BackupArchiveV1['data'];
  let sourceMode: 'live' | 'demo';

  if (!db) {
    sourceMode = 'demo';
    const state = getDemoState();
    const cutoffIso = cutoff ? cutoff.toISOString() : null;

    const exportedReadings = includeMetrics
      ? state.readings
          .filter((r) => !cutoffIso || r.recordedAt >= cutoffIso)
          .map((r) => ({ ...r }))
      : [];

    const exportedMeterReadings: MeterReadingRecord[] = includeMetrics
      ? state.meterReadings
          .filter((r) => !cutoffIso || r.recordedAt >= cutoffIso)
          .map((r) => ({ ...r }))
      : [];

    const exportedLogs = includeMetrics
      ? state.logs
          .filter((l) => !cutoffIso || l.executedAt >= cutoffIso)
          .map((l) => ({ ...l }))
      : [];

    const exportedDeviceEvents = includeMetrics
      ? state.deviceEvents
          .filter((ev) => !cutoffIso || ev.occurredAt >= cutoffIso)
          .map((ev) => ({ ...ev }))
      : [];

    const exportedVendorConnections: BackupVendorConnectionItem[] = (
      Object.keys(state.vendorConnections) as VendorId[]
    ).map((vendor) => {
      const vc = state.vendorConnections[vendor];
      return {
        vendor,
        mode: vc.mode,
        status: vc.connected ? 'connected' : 'disconnected',
        accessToken: null,
        refreshToken: null,
        tokenExpiresAt: null,
        config: vc.config ? { ...vc.config } : {},
        lastSyncedAt: vc.lastSyncedAt,
        lastError: vc.lastError,
      };
    });

    data = {
      rooms: state.rooms.map((r) => ({ ...r })),
      devices: state.devices.map((d) => {
        const rest = { ...d };
        delete rest.vendorLinks;
        return rest;
      }),
      deviceVendorLinks: state.vendorLinks.map((l) => ({ ...l })),
      tariffPeriods: state.tariffs.map((t) => ({
        ...t,
        hcSlots: t.hcSlots.map((s) => ({ ...s })),
        contributions: Array.isArray(t.contributions)
          ? t.contributions.map((c) => ({ ...c }))
          : [],
      })),
      automations: state.automations.map((a) => ({ ...a })),
      vendorConnections: exportedVendorConnections,
      metricReadings: exportedReadings,
      meterReadings: exportedMeterReadings,
      ...(exportedDeviceEvents.length > 0 ? { deviceEvents: exportedDeviceEvents } : {}),
      collectionLogs: exportedLogs,
    };
  } else {
    sourceMode = 'live';
    await ensureSchemaInitialized(db);

    const [
      roomRows,
      deviceRows,
      linkRows,
      tariffRows,
      automationRows,
      connRows,
      readingRows,
      meterReadingRows,
      deviceEventRows,
      logRows,
    ] = await Promise.all([
      db.select().from(rooms).orderBy(asc(rooms.id)),
      db.select().from(devices).orderBy(asc(devices.id)),
      db.select().from(deviceVendorLinks).orderBy(asc(deviceVendorLinks.id)),
      db.select().from(tariffPeriods).orderBy(asc(tariffPeriods.startDate), asc(tariffPeriods.id)),
      db.select().from(automations).orderBy(asc(automations.id)),
      db.select().from(vendorConnections).orderBy(asc(vendorConnections.vendor)),
      includeMetrics
        ? cutoff
          ? db
              .select()
              .from(metricReadings)
              .where(gte(metricReadings.recordedAt, cutoff))
              .orderBy(asc(metricReadings.recordedAt), asc(metricReadings.id))
          : db
              .select()
              .from(metricReadings)
              .orderBy(asc(metricReadings.recordedAt), asc(metricReadings.id))
        : Promise.resolve([]),
      includeMetrics
        ? cutoff
          ? db
              .select()
              .from(meterReadings)
              .where(gte(meterReadings.recordedAt, cutoff))
              .orderBy(asc(meterReadings.recordedAt), asc(meterReadings.id))
          : db
              .select()
              .from(meterReadings)
              .orderBy(asc(meterReadings.recordedAt), asc(meterReadings.id))
        : Promise.resolve([]),
      includeMetrics
        ? (cutoff
            ? db
                .select()
                .from(deviceEvents)
                .where(gte(deviceEvents.occurredAt, cutoff))
                .orderBy(asc(deviceEvents.occurredAt), asc(deviceEvents.id))
            : db
                .select()
                .from(deviceEvents)
                .orderBy(asc(deviceEvents.occurredAt), asc(deviceEvents.id))
          ).catch(() => [])
        : Promise.resolve([]),
      includeMetrics
        ? cutoff
          ? db
              .select()
              .from(collectionLogs)
              .where(gte(collectionLogs.executedAt, cutoff))
              .orderBy(asc(collectionLogs.executedAt), asc(collectionLogs.id))
          : db
              .select()
              .from(collectionLogs)
              .orderBy(asc(collectionLogs.executedAt), asc(collectionLogs.id))
        : Promise.resolve([]),
    ]);

    data = {
      rooms: roomRows.map((r) => ({
        id: r.id,
        name: r.name,
        icon: r.icon,
        color: r.color,
        targetTempMin: r.targetTempMin,
        targetTempMax: r.targetTempMax,
        targetHumidityMin: r.targetHumidityMin,
        targetHumidityMax: r.targetHumidityMax,
        createdAt: r.createdAt.toISOString(),
      })),
      devices: deviceRows.map((d) => {
        const primaryVendor: VendorId = isValidVendorId(d.primaryVendor)
          ? d.primaryVendor
          : 'tuya';
        return {
          id: d.id,
          name: d.name,
          customName: d.customName,
          primaryVendor,
          systems: normalizeSystems(d.systems, primaryVendor),
          roomId: d.roomId,
          category: sanitizeCategory(d.category),
          tuyaCategory: d.tuyaCategory,
          productName: d.productName,
          ipAddress: d.ipAddress,
          macAddress: d.macAddress,
          isOnline: d.isOnline,
          isMonitored: d.isMonitored,
          ignoreOfflineAlert: d.ignoreOfflineAlert,
          invertCoverBadge: d.invertCoverBadge ?? false,
          excludeFromTotals: d.excludeFromTotals,
          energyMode: sanitizeEnergyMode(d.energyMode),
          dpConfig: d.dpConfig ?? {},
          lastRawStatus: d.lastRawStatus ?? null,
          lastSeenAt: d.lastSeenAt ? d.lastSeenAt.toISOString() : null,
          lastPowerW: d.lastPowerW,
          lastVoltageV: d.lastVoltageV,
          lastAddEleKwh: d.lastAddEleKwh,
          lastTempC: d.lastTempC,
          lastHumidityPct: d.lastHumidityPct,
          lastBatteryPct: d.lastBatteryPct,
          lastContactOpen: d.lastContactOpen,
        };
      }),
      deviceVendorLinks: linkRows.map((l) => ({
        id: l.id,
        deviceId: l.deviceId,
        vendor: isValidVendorId(l.vendor) ? l.vendor : 'tuya',
        externalId: l.externalId,
        externalName: l.externalName,
        vendorMetadata: l.vendorMetadata ?? null,
        isPrimaryTelemetry: l.isPrimaryTelemetry,
        linkedAt: l.linkedAt.toISOString(),
      })),
      tariffPeriods: tariffRows.map((t) => ({
        id: t.id,
        label: t.label,
        startDate: t.startDate,
        endDate: t.endDate,
        mode: t.mode === 'TEMPO' ? 'TEMPO' : t.mode === 'HP_HC' ? 'HP_HC' : 'BASE',
        baseRateEur: t.baseRateEur,
        hpRateEur: t.hpRateEur,
        hcRateEur: t.hcRateEur,
        hcSlots: Array.isArray(t.hcSlots) ? t.hcSlots : [],
        tempoConfig: t.tempoConfig ?? null,
        monthlySubscriptionEur: t.monthlySubscriptionEur,
        vatRatePct: t.vatRatePct ?? 20,
        subscriptionVatRatePct: t.subscriptionVatRatePct ?? 20,
        exciseRateEur: t.exciseRateEur ?? 0,
        contributions: Array.isArray(t.contributions) ? t.contributions : [],
        createdAt: t.createdAt.toISOString(),
      })),
      automations: automationRows.map((a) => ({
        id: a.id,
        homeId: a.homeId,
        vendor: isValidVendorId(a.vendor) ? a.vendor : 'tuya',
        name: a.name,
        ruleType: a.ruleType === 'scene' ? 'scene' : 'automation',
        enabled: a.enabled,
        matchType:
          a.matchType === 'all' || a.matchType === 'any' || a.matchType === 'scene'
            ? (a.matchType as AutomationMatchType)
            : 'any',
        effectiveTime: a.effectiveTime ?? null,
        conditions: Array.isArray(a.conditions) ? a.conditions : [],
        actions: Array.isArray(a.actions) ? a.actions : [],
        rawPayload: a.rawPayload ?? null,
        syncedAt: a.syncedAt.toISOString(),
      })),
      vendorConnections: connRows
        .filter((vc) => isValidVendorId(vc.vendor))
        .map((vc) => ({
          vendor: vc.vendor as VendorId,
          mode: vc.mode,
          status: includeEncryptedSessions
            ? vc.status
            : vc.status === 'connected'
              ? 'disconnected'
              : vc.status,
          accessToken: includeEncryptedSessions ? vc.accessToken : null,
          refreshToken: includeEncryptedSessions ? vc.refreshToken : null,
          tokenExpiresAt:
            includeEncryptedSessions && vc.tokenExpiresAt ? vc.tokenExpiresAt.toISOString() : null,
          config: vc.config ?? {},
          lastSyncedAt: vc.lastSyncedAt ? vc.lastSyncedAt.toISOString() : null,
          lastError: vc.lastError,
        })),
      metricReadings: readingRows.map((r) => ({
        id: r.id,
        deviceId: r.deviceId,
        roomId: r.roomId,
        recordedAt: r.recordedAt.toISOString(),
        powerW: r.powerW,
        voltageV: r.voltageV,
        energyKwh: r.energyKwh,
        energySource: sanitizeEnergySource(r.energySource),
        tempC: r.tempC,
        humidityPct: r.humidityPct,
        contactOpen: r.contactOpen,
        coverState: sanitizeCoverState(r.coverState),
        coverOpenPct: r.coverOpenPct,
      })),
      meterReadings: meterReadingRows.map((m) => ({
        id: m.id,
        pointId: m.pointId,
        granularity:
          m.granularity === 'load_curve_30m' || m.granularity === 'max_power_daily'
            ? (m.granularity as MeterReadingGranularity)
            : 'daily_kwh',
        recordedAt: m.recordedAt.toISOString(),
        dateKey: m.dateKey,
        energyKwh: m.energyKwh,
        powerW: m.powerW,
      })),
      ...(deviceEventRows.length > 0
        ? {
            deviceEvents: deviceEventRows.map((ev) => ({
              id: ev.id,
              deviceId: ev.deviceId,
              roomId: ev.roomId,
              vendor: isValidVendorId(ev.vendor) ? ev.vendor : 'tuya',
              domain:
                ev.domain === 'contact' ||
                ev.domain === 'cover' ||
                ev.domain === 'hvac' ||
                ev.domain === 'security'
                  ? (ev.domain as DeviceEventDomain)
                  : 'security',
              eventType: ev.eventType,
              severity:
                ev.severity === 'critical' || ev.severity === 'warning'
                  ? (ev.severity as DeviceEventSeverity)
                  : 'info',
              source:
                ev.source === 'cloud_log' || ev.source === 'cloud_execution'
                  ? (ev.source as DeviceEventSource)
                  : 'state_diff',
              origin: ev.origin ?? null,
              summary: ev.summary,
              prevValue: ev.prevValue ?? null,
              newValue: ev.newValue ?? null,
              metadata: ev.metadata ?? null,
              dedupKey: ev.dedupKey,
              occurredAt: ev.occurredAt.toISOString(),
            })),
          }
        : {}),
      collectionLogs: logRows.map((l) => ({
        id: l.id,
        executedAt: l.executedAt.toISOString(),
        trigger: l.trigger === 'manual' ? 'manual' : 'schedule',
        devicesCount: l.devicesCount,
        readingsInserted: l.readingsInserted,
        status: l.status === 'error' ? 'error' : 'success',
        errorMessage: l.errorMessage,
        durationMs: l.durationMs,
      })),
    };
  }

  const stats = computeStatsFromData(data);
  const integrity: BackupArchiveIntegrity = {
    algorithm: 'sha256',
    dataSha256: computeBackupDataSha256(data),
  };
  const archive: BackupArchiveV1 = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    sourceMode,
    options: {
      includeMetrics,
      metricsRange,
      includeEncryptedSessions,
    },
    integrity,
    stats,
    data,
  };

  const jsonStr = JSON.stringify(archive);
  const jsonBytes = Buffer.from(jsonStr, 'utf8');
  const gzipBuffer = zlib.gzipSync(jsonBytes, { level: 9 });

  return {
    buffer: gzipBuffer,
    filename: formatBackupFilename(now),
    stats,
    compressedBytes: gzipBuffer.length,
    uncompressedBytes: jsonBytes.length,
    archive,
  };
}

/**
 * Analyse une archive avant import (dry-run) et compare avec les compteurs actuels.
 */
export async function previewBackupArchive(rawBuffer: Buffer): Promise<BackupPreviewResponse> {
  const parsed = parseAndValidateBackupBuffer(rawBuffer);
  const db = getDb();

  let currentStats: BackupPreviewResponse['currentStats'];
  if (!db) {
    const state = getDemoState();
    currentStats = {
      rooms: state.rooms.length,
      devices: state.devices.length,
      deviceVendorLinks: state.vendorLinks.length,
      tariffPeriods: state.tariffs.length,
      automations: state.automations.length,
      metricReadings: state.readings.length,
    };
  } else {
    await ensureSchemaInitialized(db);
    const [rCnt, dCnt, lCnt, tCnt, aCnt, mCnt] = await Promise.all([
      db.select({ c: sql<number>`count(*)::int` }).from(rooms),
      db.select({ c: sql<number>`count(*)::int` }).from(devices),
      db.select({ c: sql<number>`count(*)::int` }).from(deviceVendorLinks),
      db.select({ c: sql<number>`count(*)::int` }).from(tariffPeriods),
      db.select({ c: sql<number>`count(*)::int` }).from(automations),
      db.select({ c: sql<number>`count(*)::int` }).from(metricReadings),
    ]);
    currentStats = {
      rooms: Number(rCnt[0]?.c ?? 0),
      devices: Number(dCnt[0]?.c ?? 0),
      deviceVendorLinks: Number(lCnt[0]?.c ?? 0),
      tariffPeriods: Number(tCnt[0]?.c ?? 0),
      automations: Number(aCnt[0]?.c ?? 0),
      metricReadings: Number(mCnt[0]?.c ?? 0),
    };
  }

  return {
    format: parsed.archive.format,
    version: parsed.archive.version,
    exportedAt: parsed.archive.exportedAt,
    sourceMode: parsed.archive.sourceMode,
    compressed: parsed.compressed,
    compressedBytes: parsed.compressedBytes,
    uncompressedBytes: parsed.uncompressedBytes,
    options: parsed.archive.options,
    stats: parsed.archive.stats,
    currentStats,
    warnings: parsed.warnings,
  };
}
