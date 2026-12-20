import zlib from 'node:zlib';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDbForTesting, type AppDatabase } from '@/db';
import * as schema from '@/db/schema';
import { BACKUP_FORMAT, BACKUP_VERSION, type BackupArchiveV1 } from '@/lib/backup-parser';
import {
  computeBackupDataSha256,
  exportBackupArchive,
  importBackupArchive,
  parseAndValidateBackupBuffer,
  previewBackupArchive,
} from '@/lib/backup-service';
import { getDemoState } from '@/lib/demo-store';
import {
  ensureSchemaInitialized,
  resetSchemaInitCache,
  resetSeedCheckCache,
} from '@/lib/services/shared';
import type { DeviceRecord } from '@/types';

describe('backup-service Gzip export, preview, and restore', () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).__tuyaDemoState = undefined;
    vi.stubEnv('DATABASE_URL', '');
  });

  afterEach(() => {
    setDbForTesting(null);
    resetSchemaInitCache();
    resetSeedCheckCache();
    (globalThis as Record<string, unknown>).__tuyaDemoState = undefined;
    vi.unstubAllEnvs();
  });

  it('exports Gzip archives with SHA-256 integrity checksum and previews valid archives', async () => {
    const noMetrics = await exportBackupArchive({ metricsRange: 'none' });
    expect(noMetrics.stats.metricReadings).toBe(0);
    expect(noMetrics.stats.devices).toBeGreaterThan(0);
    expect(noMetrics.filename.endsWith('.json.gz')).toBe(true);
    expect(noMetrics.archive.integrity?.algorithm).toBe('sha256');
    expect(noMetrics.archive.integrity?.dataSha256).toMatch(/^[0-9a-f]{64}$/);

    const preview = await previewBackupArchive(noMetrics.buffer);
    expect(preview.format).toBe('home-cockpit-backup');
    expect(preview.stats.devices).toBe(noMetrics.stats.devices);

    const withAllMetrics = await exportBackupArchive({
      metricsRange: 'all',
      includeEncryptedSessions: true,
    });
    expect(withAllMetrics.stats.metricReadings).toBeGreaterThan(0);
    expect(withAllMetrics.compressedBytes).toBeLessThanOrEqual(withAllMetrics.uncompressedBytes);
  });

  it('rejects tampered SHA-256 archives, warns on legacy v1 & unknown vendors, and preserves demo config', async () => {
    const exported = await exportBackupArchive({ metricsRange: 'none' });
    const parsedObj = JSON.parse(zlib.gunzipSync(exported.buffer).toString('utf8')) as Record<
      string,
      unknown
    >;

    // 1. Tamper data without updating integrity checksum -> explicit integrity error
    const tamperedClone = structuredClone(parsedObj) as {
      data: { rooms: Array<{ name: string }> };
      integrity?: { algorithm: string; dataSha256: string };
    };
    tamperedClone.data.rooms[0].name = 'Tampered Room Name';
    expect(() =>
      parseAndValidateBackupBuffer(Buffer.from(JSON.stringify(tamperedClone), 'utf8'))
    ).toThrow(/SHA-256/i);

    // 2. Legacy v1 archive without integrity succeeds with informational warning
    const legacyClone = structuredClone(parsedObj) as Record<string, unknown>;
    delete legacyClone.integrity;
    const legacyParsed = parseAndValidateBackupBuffer(
      Buffer.from(JSON.stringify(legacyClone), 'utf8')
    );
    expect(legacyParsed.warnings.some((w) => w.includes('SHA-256'))).toBe(true);

    // 3. Unknown vendor in archive triggers explicit warning
    const unknownVendorClone = structuredClone(legacyClone) as {
      data: {
        vendorConnections: Array<Record<string, unknown>>;
      };
    };
    unknownVendorClone.data.vendorConnections.push({
      vendor: 'future_vendor_xyz',
      mode: 'cloud_account',
      status: 'connected',
      config: { region: 'eu' },
    });
    const unknownParsed = parseAndValidateBackupBuffer(
      Buffer.from(JSON.stringify(unknownVendorClone), 'utf8')
    );
    expect(
      unknownParsed.warnings.some((w) => w.includes('future_vendor_xyz'))
    ).toBe(true);

    // 4. Demo Mode preserves vendorConnections.config across import + export
    const configTestObj = structuredClone(legacyClone) as {
      data: {
        vendorConnections: Array<{ vendor: string; config?: Record<string, unknown> }>;
      };
    };
    const tuyaConn = configTestObj.data.vendorConnections.find((v) => v.vendor === 'tuya');
    if (tuyaConn) {
      tuyaConn.config = { customSetting: 'eu-west' };
    }
    await importBackupArchive(Buffer.from(JSON.stringify(configTestObj), 'utf8'), {
      mode: 'replace',
      importMetrics: false,
    });
    expect(getDemoState().vendorConnections.tuya.config).toEqual({ customSetting: 'eu-west' });
  });

  it('imports in merge and replace modes while deduplicating metrics and rejecting invalid buffers', async () => {
    const archiveOut = await exportBackupArchive({ metricsRange: '30d' });
    const mergeRes = await importBackupArchive(archiveOut.buffer, {
      mode: 'merge',
      importMetrics: true,
      importEncryptedSessions: false,
    });
    expect(mergeRes.mode).toBe('merge');
    expect(mergeRes.targetMode).toBe('demo');
    expect(mergeRes.skippedMetricsDuplicates).toBeGreaterThan(0);

    const stateBeforeReplace = getDemoState();
    const initialDeviceCount = stateBeforeReplace.devices.length;
    expect(initialDeviceCount).toBeGreaterThan(0);

    // Replace with importMetrics=false keeps existing readings for preserved devices and imports 0 new readings
    const replacePreserveRes = await importBackupArchive(archiveOut.buffer, {
      mode: 'replace',
      importMetrics: false,
    });
    expect(replacePreserveRes.mode).toBe('replace');
    expect(replacePreserveRes.imported.metricReadings).toBe(0);
    expect(getDemoState().readings.length).toBeGreaterThan(0);

    // Replace with importMetrics=true replaces readings with the 30d archive slice
    const replaceMetricsRes = await importBackupArchive(archiveOut.buffer, {
      mode: 'replace',
      importMetrics: true,
    });
    expect(replaceMetricsRes.imported.metricReadings).toBe(archiveOut.stats.metricReadings);
    expect(getDemoState().readings.length).toBe(archiveOut.stats.metricReadings);
    expect(archiveOut.archive.data.meterReadings?.length ?? 0).toBeGreaterThan(0);
    expect(getDemoState().meterReadings.length).toBe(
      archiveOut.archive.data.meterReadings?.length ?? 0
    );

    // Preserves tariff fiscal metadata (VAT, subscription VAT, contributions) across export + import
    const exportedTariff = archiveOut.archive.data.tariffPeriods[0];
    expect(exportedTariff.vatRatePct).toBe(20);
    expect(exportedTariff.subscriptionVatRatePct).toBe(5.5);
    expect(exportedTariff.contributions?.length).toBeGreaterThanOrEqual(2);
    const restoredTariff = getDemoState().tariffs.find((t) => t.id === exportedTariff.id);
    expect(restoredTariff?.subscriptionVatRatePct).toBe(5.5);
    expect(restoredTariff?.contributions?.length).toBe(exportedTariff.contributions?.length);

    // Converts legacy exciseRateEur-only backup periods cleanly into a dedicated contribution line
    const legacyArchive = structuredClone(archiveOut.archive);
    legacyArchive.data.tariffPeriods = [
      {
        id: 99,
        label: 'Legacy Excise Backup',
        startDate: '2025-01-01',
        endDate: null,
        mode: 'BASE',
        baseRateEur: 0.204,
        hpRateEur: null,
        hcRateEur: null,
        hcSlots: [],
        monthlySubscriptionEur: 14,
        vatRatePct: 20,
        subscriptionVatRatePct: 20,
        exciseRateEur: 0.02,
        createdAt: '2025-01-01T00:00:00.000Z',
      },
    ];
    if (legacyArchive.integrity) {
      legacyArchive.integrity.dataSha256 = computeBackupDataSha256(legacyArchive.data);
    }
    const legacyGz = zlib.gzipSync(Buffer.from(JSON.stringify(legacyArchive), 'utf8'));
    const legacyRes = await importBackupArchive(legacyGz, { mode: 'replace', importMetrics: false });
    expect(legacyRes.imported.tariffPeriods).toBe(1);
    const migratedTariff = getDemoState().tariffs[0];
    expect(migratedTariff.exciseRateEur).toBe(0);
    expect(migratedTariff.baseRateEur).toBeCloseTo(0.18, 5);
    expect(migratedTariff.contributions).toHaveLength(1);
    expect(migratedTariff.contributions?.[0].kind).toBe('per_kwh');
    expect(migratedTariff.contributions?.[0].amountHtEur).toBeCloseTo(0.02, 5);

    // Rejects invalid gzip or invalid JSON schema
    await expect(previewBackupArchive(Buffer.from('corrupt-bytes'))).rejects.toThrow();
    const badJsonGz = zlib.gzipSync(Buffer.from(JSON.stringify({ format: 'wrong' }), 'utf8'));
    await expect(previewBackupArchive(badJsonGz)).rejects.toThrow();
  });

  it('preserves invertCoverBadge across Gzip backup export and restore', async () => {
    const state = getDemoState();
    const coverDev = state.devices[0];
    coverDev.invertCoverBadge = true;

    const exported = await exportBackupArchive({ metricsRange: 'none' });
    const exportedDev = exported.archive.data.devices.find((d) => d.id === coverDev.id);
    expect(exportedDev?.invertCoverBadge).toBe(true);

    // Mutate live state then restore from archive
    coverDev.invertCoverBadge = false;
    await importBackupArchive(exported.buffer, { mode: 'replace', importMetrics: false });
    const restoredDev = getDemoState().devices.find((d) => d.id === coverDev.id);
    expect(restoredDev?.invertCoverBadge).toBe(true);
  });

  it('preserves deviceEvents across Gzip backup export and replace/merge restore', async () => {
    const initialCount = getDemoState().deviceEvents.length;
    expect(initialCount).toBeGreaterThan(0);

    const exported = await exportBackupArchive({ metricsRange: '30d' });
    expect(exported.stats.deviceEvents).toBe(initialCount);
    expect(exported.archive.data.deviceEvents?.length).toBe(initialCount);

    // Clear deviceEvents and restore via replace
    getDemoState().deviceEvents = [];
    const replaceRes = await importBackupArchive(exported.buffer, {
      mode: 'replace',
      importMetrics: true,
    });
    expect(replaceRes.imported.deviceEvents).toBe(initialCount);
    expect(getDemoState().deviceEvents.length).toBe(initialCount);

    // Merge on identical archive deduplicates via dedupKey
    const mergeRes = await importBackupArchive(exported.buffer, {
      mode: 'merge',
      importMetrics: true,
    });
    expect(mergeRes.imported.deviceEvents).toBe(0);
    expect(getDemoState().deviceEvents.length).toBe(initialCount);
  });

  it('covers Demo & PGlite backup import branches (empty replace, encrypted sessions, colliding room ID, meterReadings, collectionLogs)', async () => {
    const makeDevice = (overrides: Partial<DeviceRecord> & { id: string; name: string }): DeviceRecord => ({
      customName: null,
      primaryVendor: 'tuya',
      systems: ['tuya'],
      roomId: 1,
      category: 'power',
      tuyaCategory: 'cz',
      productName: null,
      ipAddress: null,
      macAddress: null,
      isOnline: true,
      isMonitored: true,
      excludeFromTotals: false,
      energyMode: 'hybrid',
      dpConfig: {},
      lastRawStatus: null,
      lastSeenAt: '2026-12-20T10:00:00.000Z',
      lastPowerW: null,
      lastVoltageV: null,
      lastAddEleKwh: null,
      lastTempC: null,
      lastHumidityPct: null,
      lastBatteryPct: null,
      lastContactOpen: null,
      ...overrides,
    });
    const makeArchive = (data: BackupArchiveV1['data']): Buffer => {
      const archive: BackupArchiveV1 = {
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        exportedAt: '2026-12-20T10:00:00.000Z',
        sourceMode: 'live',
        options: {
          includeMetrics: true,
          metricsRange: 'all',
          includeEncryptedSessions: true,
        },
        integrity: {
          algorithm: 'sha256',
          dataSha256: computeBackupDataSha256(data),
        },
        stats: {
          rooms: data.rooms.length,
          devices: data.devices.length,
          deviceVendorLinks: data.deviceVendorLinks.length,
          tariffPeriods: data.tariffPeriods.length,
          automations: data.automations.length,
          vendorConnections: data.vendorConnections.length,
          encryptedSessionsCount: data.vendorConnections.filter((v) => v.accessToken || v.refreshToken).length,
          metricReadings: data.metricReadings.length,
          deviceEvents: data.deviceEvents?.length ?? 0,
          collectionLogs: data.collectionLogs.length,
          metricsDateMin: data.metricReadings[0]?.recordedAt ?? null,
          metricsDateMax: data.metricReadings[data.metricReadings.length - 1]?.recordedAt ?? null,
        },
        data,
      };
      return Buffer.from(JSON.stringify(archive), 'utf8');
    };

    const emptyBuf = makeArchive({
      rooms: [],
      devices: [],
      deviceVendorLinks: [],
      tariffPeriods: [],
      automations: [],
      vendorConnections: [
        {
          vendor: 'tuya',
          mode: 'weird_custom_mode',
          status: 'connected',
          accessToken: 'tok',
          refreshToken: null,
          tokenExpiresAt: null,
          config: {},
          lastSyncedAt: null,
          lastError: null,
        },
      ],
      metricReadings: [],
      meterReadings: [],
      deviceEvents: [],
      collectionLogs: [],
    });
    const demoRepNoMetrics = await importBackupArchive(emptyBuf, {
      mode: 'replace',
      importMetrics: false,
    });
    expect(demoRepNoMetrics.targetMode).toBe('demo');

    const fullData: BackupArchiveV1['data'] = {
      rooms: [
        {
          id: 10,
          name: 'Pièce A',
          icon: 'Home',
          color: '#10b981',
          targetTempMin: 19,
          targetTempMax: 22,
          targetHumidityMin: 40,
          targetHumidityMax: 60,
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      devices: [makeDevice({ id: 'bk_dev_1', name: 'Bk Dev 1', roomId: 10 })],
      deviceVendorLinks: [
        {
          id: 1,
          deviceId: 'bk_dev_1',
          vendor: 'tuya',
          externalId: 'ext_1',
          externalName: 'Ext 1',
          isPrimaryTelemetry: true,
          linkedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      tariffPeriods: [
        {
          id: 1,
          label: 'Tarif Backup',
          startDate: '2026-01-01',
          endDate: null,
          mode: 'BASE',
          baseRateEur: 0.22,
          hpRateEur: null,
          hcRateEur: null,
          hcSlots: [],
          tempoConfig: null,
          monthlySubscriptionEur: 12,
          vatRatePct: 20,
          subscriptionVatRatePct: 5.5,
          exciseRateEur: 0,
          contributions: [],
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      automations: [
        {
          id: 'auto_1',
          homeId: 'h1',
          vendor: 'tuya',
          name: 'Rule 1',
          ruleType: 'automation',
          enabled: true,
          matchType: 'all',
          effectiveTime: null,
          conditions: [],
          actions: [],
          rawPayload: null,
          syncedAt: '2026-12-10T00:00:00.000Z',
        },
      ],
      vendorConnections: [
        {
          vendor: 'daikin',
          mode: 'oauth_prod',
          status: 'connected',
          accessToken: 'enc_access',
          refreshToken: 'enc_refresh',
          tokenExpiresAt: '2026-12-25T00:00:00.000Z',
          config: { test: true },
          lastSyncedAt: '2026-12-20T00:00:00.000Z',
          lastError: null,
        },
      ],
      metricReadings: [
        {
          id: 1,
          deviceId: 'bk_dev_1',
          roomId: 10,
          recordedAt: '2026-12-15T10:00:00.000Z',
          powerW: 100,
          voltageV: 230,
          energyKwh: 0.1,
          energySource: 'integration',
          tempC: 20,
          humidityPct: 50,
          contactOpen: null,
        },
      ],
      meterReadings: [
        {
          id: 1,
          pointId: '12345678901234',
          granularity: 'daily_kwh',
          recordedAt: '2026-12-15T00:00:00.000Z',
          dateKey: '2026-12-15',
          energyKwh: 12.3,
          powerW: null,
        },
      ],
      deviceEvents: [
        {
          id: 1,
          deviceId: 'bk_dev_1',
          roomId: 10,
          vendor: 'tuya',
          domain: 'contact',
          eventType: 'contact_opened',
          severity: 'info',
          source: 'state_diff',
          origin: 'poll',
          summary: 'Ouverture',
          prevValue: 'closed',
          newValue: 'open',
          metadata: null,
          dedupKey: 'ev_dedup_1',
          occurredAt: '2026-12-15T10:05:00.000Z',
        },
      ],
      collectionLogs: [
        {
          id: 1,
          executedAt: '2026-12-15T10:00:00.000Z',
          trigger: 'schedule',
          devicesCount: 1,
          readingsInserted: 1,
          status: 'success',
          errorMessage: null,
          durationMs: 120,
        },
      ],
    };
    const fullBuf = makeArchive(fullData);
    expect((await importBackupArchive(fullBuf, { mode: 'merge', importMetrics: true })).imported.metricReadings).toBe(1);
    expect((await importBackupArchive(fullBuf, { mode: 'merge', importMetrics: true })).skippedMetricsDuplicates).toBe(1);

    vi.stubEnv('DATABASE_URL', 'postgresql://integration.local/home_cockpit');
    const client = new PGlite();
    const db = drizzlePglite(client, { schema }) as unknown as AppDatabase;
    setDbForTesting(db);
    await ensureSchemaInitialized(db);

    const liveEmptyReplace = await importBackupArchive(emptyBuf, {
      mode: 'replace',
      importMetrics: true,
      importEncryptedSessions: true,
    });
    expect(liveEmptyReplace.targetMode).toBe('live');

    const liveFullReplace = await importBackupArchive(fullBuf, {
      mode: 'replace',
      importMetrics: true,
      importEncryptedSessions: true,
    });
    expect(liveFullReplace.imported.rooms).toBe(1);
    expect(liveFullReplace.imported.devices).toBe(1);
    expect(liveFullReplace.imported.deviceEvents).toBe(1);

    const liveMergeDup = await importBackupArchive(fullBuf, {
      mode: 'merge',
      importMetrics: true,
      importEncryptedSessions: true,
    });
    expect(liveMergeDup.skippedMetricsDuplicates).toBe(1);
    expect(liveMergeDup.imported.tariffPeriods).toBe(1);

    const collidingRoomBuf = makeArchive({
      ...fullData,
      rooms: [
        {
          id: 10,
          name: 'Véranda',
          icon: 'Sun',
          color: '#10b981',
          targetTempMin: 18,
          targetTempMax: 24,
          targetHumidityMin: 35,
          targetHumidityMax: 65,
          createdAt: '2026-12-16T00:00:00.000Z',
        },
      ],
      metricReadings: [
        {
          id: 99,
          deviceId: 'bk_dev_1',
          roomId: 10,
          recordedAt: '2026-12-16T10:00:00.000Z',
          powerW: 50,
          voltageV: 230,
          energyKwh: 0.025,
          energySource: 'integration',
          tempC: 20,
          humidityPct: 45,
          contactOpen: null,
        },
      ],
      collectionLogs: [
        {
          id: 2,
          executedAt: '2026-12-16T10:00:00.000Z',
          trigger: 'manual',
          devicesCount: 1,
          readingsInserted: 1,
          status: 'success',
          errorMessage: null,
          durationMs: 80,
        },
      ],
    });
    const liveMergeColliding = await importBackupArchive(collidingRoomBuf, {
      mode: 'merge',
      importMetrics: true,
      importEncryptedSessions: true,
    });
    expect(liveMergeColliding.imported.rooms).toBe(1);
    expect(liveMergeColliding.imported.metricReadings).toBe(1);
    expect(liveMergeColliding.imported.collectionLogs).toBe(1);

    // Seed diverse enum values in PGlite to exercise all export serialization branches
    await db.insert(schema.tariffPeriods).values([
      {
        label: 'Tempo Export',
        startDate: '2026-02-01',
        endDate: '2026-12-31',
        mode: 'TEMPO',
        baseRateEur: null,
        hpRateEur: null,
        hcRateEur: null,
        hcSlots: [{ start: '22:00', end: '06:00' }],
        tempoConfig: null,
        monthlySubscriptionEur: 14,
        vatRatePct: 20,
        subscriptionVatRatePct: 5.5,
        exciseRateEur: 0.02,
        contributions: [],
      },
      {
        label: 'HP HC Export',
        startDate: '2025-01-01',
        endDate: '2026-01-31',
        mode: 'HP_HC',
        baseRateEur: null,
        hpRateEur: 0.25,
        hcRateEur: 0.15,
        hcSlots: [{ start: '22:00', end: '06:00' }],
        tempoConfig: null,
        monthlySubscriptionEur: 12,
        vatRatePct: 20,
        subscriptionVatRatePct: 5.5,
        exciseRateEur: 0,
        contributions: [],
      },
    ]);
    await db.insert(schema.automations).values({
      id: 'scene_exp_1',
      homeId: 'h1',
      vendor: 'tuya',
      name: 'Scène export',
      ruleType: 'scene',
      enabled: false,
      matchType: 'scene',
      effectiveTime: null,
      conditions: [],
      actions: [],
      rawPayload: null,
      syncedAt: new Date('2026-12-15T10:00:00.000Z'),
    });
    await db.insert(schema.vendorConnections).values({
      vendor: 'somfy',
      mode: 'cloud',
      status: 'disconnected',
      accessToken: null,
      refreshToken: null,
      tokenExpiresAt: null,
      config: {},
      lastSyncedAt: null,
      lastError: null,
    });
    await db.insert(schema.meterReadings).values([
      {
        pointId: '12345678901234',
        granularity: 'load_curve_30m',
        recordedAt: new Date('2026-12-15T12:00:00.000Z'),
        dateKey: '2026-12-15',
        energyKwh: 0.5,
        powerW: 1000,
      },
      {
        pointId: '12345678901234',
        granularity: 'max_power_daily',
        recordedAt: new Date('2026-12-15T00:00:00.000Z'),
        dateKey: '2026-12-15',
        energyKwh: null,
        powerW: 4200,
      },
    ]);
    await db.insert(schema.deviceEvents).values([
      {
        deviceId: 'bk_dev_1',
        roomId: 10,
        vendor: 'somfy',
        domain: 'cover',
        eventType: 'cover_position',
        severity: 'warning',
        source: 'cloud_execution',
        origin: 'TaHoma',
        summary: 'Ouverture',
        prevValue: 'Fermé',
        newValue: 'Ouvert',
        dedupKey: 'exp_ev_cover',
        occurredAt: new Date('2026-12-15T11:00:00.000Z'),
      },
      {
        deviceId: 'bk_dev_1',
        roomId: 10,
        vendor: 'daikin',
        domain: 'hvac',
        eventType: 'hvac_error',
        severity: 'critical',
        source: 'cloud_log',
        origin: 'Onecta',
        summary: 'Erreur',
        prevValue: null,
        newValue: 'U0',
        dedupKey: 'exp_ev_hvac',
        occurredAt: new Date('2026-12-15T11:05:00.000Z'),
      },
      {
        deviceId: 'bk_dev_1',
        roomId: 10,
        vendor: 'xsense',
        domain: 'security',
        eventType: 'security_alarm',
        severity: 'info',
        source: 'state_diff',
        origin: 'Poll',
        summary: 'Test',
        prevValue: null,
        newValue: null,
        dedupKey: 'exp_ev_sec',
        occurredAt: new Date('2026-12-15T11:10:00.000Z'),
      },
    ]);
    await db.insert(schema.collectionLogs).values({
      executedAt: new Date('2026-12-15T12:30:00.000Z'),
      trigger: 'manual',
      devicesCount: 1,
      readingsInserted: 0,
      status: 'error',
      errorMessage: 'boom',
      durationMs: 50,
    });

    const expNoSessions = await exportBackupArchive({ metricsRange: '30d', includeEncryptedSessions: false });
    const redactedDaikin = expNoSessions.archive.data.vendorConnections.find((v) => v.vendor === 'daikin');
    expect(redactedDaikin?.accessToken).toBeNull();
    expect(redactedDaikin?.status).toBe('disconnected');

    const exp90d = await exportBackupArchive({ metricsRange: '90d', includeEncryptedSessions: true });
    expect(exp90d.archive.data.deviceEvents?.length).toBeGreaterThanOrEqual(4);
    expect(exp90d.archive.data.meterReadings?.length).toBeGreaterThanOrEqual(2);

    const expNone = await exportBackupArchive({ metricsRange: 'none', includeEncryptedSessions: false });
    expect(expNone.archive.data.metricReadings).toHaveLength(0);

    await client.close();
  }, 30_000);

  it('validates malformed buffers, versions, checksums, and sanitizers in parseAndValidateBackupBuffer', () => {
    expect(() => parseAndValidateBackupBuffer(Buffer.alloc(0))).toThrow(/vide/i);
    expect(() => parseAndValidateBackupBuffer(Buffer.from([0x1f, 0x8b, 0x00, 0x01]))).toThrow(/Gzip/i);
    expect(() => parseAndValidateBackupBuffer(Buffer.from('not-json', 'utf8'))).toThrow(/JSON/i);
    expect(() => parseAndValidateBackupBuffer(Buffer.from(JSON.stringify({ format: 'wrong' })))).toThrow(/non reconnu/i);
    expect(() =>
      parseAndValidateBackupBuffer(Buffer.from(JSON.stringify({ format: BACKUP_FORMAT, version: 99, data: {} })))
    ).toThrow(/Version/i);
    expect(() =>
      parseAndValidateBackupBuffer(Buffer.from(JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION })))
    ).toThrow(/manquante/i);
    expect(() =>
      parseAndValidateBackupBuffer(
        Buffer.from(
          JSON.stringify({
            format: BACKUP_FORMAT,
            version: BACKUP_VERSION,
            integrity: { algorithm: 'md5', dataSha256: 'abc' },
            data: {},
          })
        )
      )
    ).toThrow(/SHA-256/i);

    const mixedData = {
      rooms: [{ id: 1, name: 'R', icon: 'Home', color: '#fff', targetTempMin: 19, targetTempMax: 22, targetHumidityMin: 40, targetHumidityMax: 60, createdAt: 'not-a-date' }],
      devices: [
        { id: 'd1', name: 'D1', primaryVendor: 'unknown_v', category: 'hybrid', energyMode: 'add_ele', lastSeenAt: 'invalid', isOnline: true, isMonitored: true },
        { id: 'd2', name: 'D2', primaryVendor: 'tuya', category: 'contact', energyMode: 'integration', lastSeenAt: null, isOnline: false, isMonitored: true },
        { id: 'd3', name: 'D3', primaryVendor: 'tuya', category: 'bogus', energyMode: 'bogus', lastSeenAt: '2026-12-01T00:00:00Z', isOnline: true, isMonitored: true },
      ],
      metricReadings: [
        { id: 1, deviceId: 'd1', roomId: 1, recordedAt: 'bad', powerW: 10, energySource: 'add_ele', coverState: 'open' },
        { id: 2, deviceId: 'd1', roomId: 1, recordedAt: '2026-12-01T00:00:00Z', powerW: 10, energySource: 'add_ele', coverState: 'open' },
        { id: 3, deviceId: 'd2', roomId: 1, recordedAt: '2026-12-01T00:00:00Z', powerW: 0, energySource: 'integration', coverState: 'partial' },
        { id: 4, deviceId: 'd3', roomId: 1, recordedAt: '2026-12-01T00:00:00Z', powerW: 0, energySource: 'other', coverState: 'closed' },
        { id: 5, deviceId: 'd3', roomId: 1, recordedAt: '2026-12-01T00:00:00Z', powerW: 0, energySource: null, coverState: 'unknown' },
      ],
      deviceVendorLinks: [],
      tariffPeriods: [],
      automations: [],
      vendorConnections: [],
      collectionLogs: [],
    };
    const parsed = parseAndValidateBackupBuffer(
      Buffer.from(
        JSON.stringify({
          format: BACKUP_FORMAT,
          version: BACKUP_VERSION,
          integrity: { algorithm: 'sha256', dataSha256: computeBackupDataSha256(mixedData) },
          data: mixedData,
        })
      )
    );
    expect(parsed.warnings.some((w) => w.includes('unknown_v'))).toBe(true);
    expect(parsed.archive.data.devices[0]?.category).toBe('hybrid');
    expect(parsed.archive.data.devices[0]?.energyMode).toBe('add_ele');
    expect(parsed.archive.data.devices[1]?.energyMode).toBe('integration');
    expect(parsed.archive.data.devices[2]?.category).toBe('other');
    const coverStates = parsed.archive.data.metricReadings.map((r) => r.coverState);
    expect(coverStates).toEqual(expect.arrayContaining(['open', 'partial', 'closed', 'unknown']));
  });
});
