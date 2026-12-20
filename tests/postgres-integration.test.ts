import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle as drizzleNodePg } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { setDbForTesting, type AppDatabase } from '@/db';
import * as schema from '@/db/schema';
import { exportBackupArchive, importBackupArchive, previewBackupArchive } from '@/lib/backup-service';
import { persistDeviceEventsInDb } from '@/lib/device-events';
import {
  checkLoginRateLimit,
  clearLoginRateLimit,
  MAX_FAILED_ATTEMPTS,
  recordLoginFailure,
  resetInMemoryLoginRateLimits,
} from '@/lib/login-rate-limit';
import {
  createManualDevice,
  createRoom,
  createTariff,
  deleteDevice,
  deleteRoom,
  deleteTariff,
  getDashboardData,
  mergeDevices,
  toggleDeviceSystemTag,
  unlinkDeviceVendor,
  updateDevice,
  updateRoom,
  updateTariff,
} from '@/lib/data-service';
import { runMetricsRetention } from '@/lib/services/retention-service';
import {
  ensureSchemaInitialized,
  resetSchemaInitCache,
  resetSeedCheckCache,
  seedDefaultDataIfEmpty,
} from '@/lib/services/shared';

interface TestDbHandle {
  db: AppDatabase;
  close: () => Promise<void>;
}

async function createTestPostgresDb(): Promise<TestDbHandle> {
  const testUrl = process.env.TEST_DATABASE_URL?.trim();
  if (testUrl) {
    const pool = new Pool({ connectionString: testUrl });
    const db = drizzleNodePg(pool, { schema }) as unknown as AppDatabase;
    await db.execute(sql.raw('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;'));
    return {
      db,
      close: async () => {
        await pool.end();
      },
    };
  }

  const client = new PGlite();
  const db = drizzlePglite(client, { schema }) as unknown as AppDatabase;
  return {
    db,
    close: async () => {
      await client.close();
    },
  };
}

describe('PostgreSQL real integration tests', () => {
  let handle: TestDbHandle;

  beforeAll(async () => {
    resetInMemoryLoginRateLimits();
    resetSchemaInitCache();
    resetSeedCheckCache();
    vi.stubEnv('DATABASE_URL', 'postgresql://integration.local/home_cockpit');
    vi.stubEnv('APP_PASSWORD', 'integration-secret-password');
    handle = await createTestPostgresDb();
    setDbForTesting(handle.db);
  });

  afterAll(async () => {
    setDbForTesting(null);
    resetSchemaInitCache();
    resetSeedCheckCache();
    vi.unstubAllEnvs();
    if (handle) {
      await handle.close();
    }
  });

  it('initializes schema idempotently, seeds default rooms/tariffs, and runs CRUD across services', async () => {
    await ensureSchemaInitialized(handle.db);
    // Second call uses the fast to_regclass probe cleanly
    resetSchemaInitCache();
    await ensureSchemaInitialized(handle.db);

    await seedDefaultDataIfEmpty(handle.db);
    const initialRooms = await handle.db.select().from(schema.rooms);
    const initialTariffs = await handle.db.select().from(schema.tariffPeriods);
    expect(initialRooms.length).toBeGreaterThanOrEqual(1);
    expect(initialTariffs.length).toBeGreaterThanOrEqual(1);

    // Rooms CRUD
    const createdRoom = await createRoom({
      name: 'Véranda Test',
      icon: 'Sun',
      color: '#10b981',
      targetTempMin: 18,
      targetTempMax: 23,
    });
    expect(createdRoom.name).toBe('Véranda Test');

    const updatedRoom = await updateRoom(createdRoom.id, { name: 'Véranda Modifiée' });
    expect(updatedRoom?.name).toBe('Véranda Modifiée');

    // Manual devices + invertCoverBadge + multi-vendor links + merge
    const primaryDev = await createManualDevice({
      name: 'Volet Véranda Principal',
      primaryVendor: 'somfy',
      systems: ['somfy'],
      roomId: createdRoom.id,
      category: 'other',
      invertCoverBadge: false,
    });
    const dupDev = await createManualDevice({
      name: 'Volet Véranda Doublon',
      primaryVendor: 'tuya',
      systems: ['tuya'],
      roomId: createdRoom.id,
      category: 'other',
    });

    const patchedDev = await updateDevice(primaryDev.id, {
      invertCoverBadge: true,
      ignoreOfflineAlert: true,
      excludeFromTotals: true,
    });
    expect(patchedDev?.invertCoverBadge).toBe(true);
    expect(patchedDev?.ignoreOfflineAlert).toBe(true);

    const taggedDev = await toggleDeviceSystemTag({
      deviceId: primaryDev.id,
      vendor: 'tuya',
      enabled: true,
    });
    expect(taggedDev?.systems).toEqual(expect.arrayContaining(['somfy', 'tuya']));

    const untaggedDev = await toggleDeviceSystemTag({
      deviceId: primaryDev.id,
      vendor: 'tuya',
      enabled: false,
    });
    expect(untaggedDev?.systems).toEqual(['somfy']);

    await expect(
      unlinkDeviceVendor({ deviceId: primaryDev.id, vendor: 'somfy' })
    ).rejects.toThrow();

    const merged = await mergeDevices({
      targetDeviceId: primaryDev.id,
      sourceDeviceId: dupDev.id,
    });
    expect(merged?.systems).toEqual(expect.arrayContaining(['somfy', 'tuya']));

    // Tariffs CRUD with contributions
    const createdTariffs = await createTariff({
      label: 'Test EDF Base',
      startDate: '2026-01-01',
      endDate: null,
      mode: 'BASE',
      baseRateEur: 0.19,
      hpRateEur: null,
      hcRateEur: null,
      hcSlots: [],
      tempoConfig: null,
      monthlySubscriptionEur: 14.5,
      vatRatePct: 20,
      subscriptionVatRatePct: 5.5,
      exciseRateEur: 0,
      contributions: [
        { id: 'c1', name: 'CTA', kind: 'monthly', amountHtEur: 2.5, vatRatePct: 5.5 },
      ],
    });
    const insertedTariff = createdTariffs.find((t) => t.label === 'Test EDF Base');
    expect(insertedTariff).toBeDefined();

    const afterTariffPatch = await updateTariff(insertedTariff!.id, { baseRateEur: 0.21 });
    expect(afterTariffPatch.find((t) => t.id === insertedTariff!.id)?.baseRateEur).toBeCloseTo(0.21);

    const afterTariffDelete = await deleteTariff(insertedTariff!.id);
    expect(afterTariffDelete.some((t) => t.id === insertedTariff!.id)).toBe(false);

    expect(await deleteDevice(primaryDev.id)).toBe(true);
    await deleteRoom(createdRoom.id);
  }, 30_000);

  it('persists and deduplicates device_events and prunes stale data via runMetricsRetention', async () => {
    vi.stubEnv('METRICS_RAW_RETENTION_DAYS', '7');
    vi.stubEnv('METRICS_DAILY_RETENTION_DAYS', '30');
    vi.stubEnv('EVENTS_RETENTION_DAYS', '14');

    const dev = await createManualDevice({
      name: 'Capteur Porte SQL',
      primaryVendor: 'tuya',
      category: 'contact',
    });

    const now = new Date('2026-11-30T12:00:00.000Z');
    const oldReadingTs = new Date(now.getTime() - 45 * 86_400_000);
    const recentReadingTs = new Date(now.getTime() - 2 * 86_400_000);

    await handle.db.insert(schema.metricReadings).values([
      { deviceId: dev.id, recordedAt: oldReadingTs, powerW: 50, energyKwh: 0.5 },
      { deviceId: dev.id, recordedAt: recentReadingTs, powerW: 75, energyKwh: 0.8 },
    ]);

    const oldEventTs = new Date(now.getTime() - 20 * 86_400_000);
    const recentEventTs = new Date(now.getTime() - 1 * 86_400_000);

    const insertedCount = await persistDeviceEventsInDb(handle.db, [
      {
        deviceId: dev.id,
        roomId: null,
        vendor: 'tuya',
        domain: 'contact',
        eventType: 'contact_open',
        severity: 'warning',
        source: 'state_diff',
        origin: 'Diff collecte',
        summary: 'Ouverture détectée',
        prevValue: 'Fermé',
        newValue: 'Ouvert',
        dedupKey: 'pg-test-ev-old',
        occurredAt: oldEventTs,
      },
      {
        deviceId: dev.id,
        roomId: null,
        vendor: 'tuya',
        domain: 'contact',
        eventType: 'contact_closed',
        severity: 'info',
        source: 'state_diff',
        origin: 'Diff collecte',
        summary: 'Fermeture détectée',
        prevValue: 'Ouvert',
        newValue: 'Fermé',
        dedupKey: 'pg-test-ev-recent',
        occurredAt: recentEventTs,
      },
      // Duplicate dedupKey must be ignored by ON CONFLICT
      {
        deviceId: dev.id,
        roomId: null,
        vendor: 'tuya',
        domain: 'contact',
        eventType: 'contact_closed',
        severity: 'info',
        source: 'state_diff',
        origin: 'Diff collecte',
        summary: 'Fermeture détectée',
        prevValue: 'Ouvert',
        newValue: 'Fermé',
        dedupKey: 'pg-test-ev-recent',
        occurredAt: recentEventTs,
      },
    ]);
    expect(insertedCount).toBe(2);

    const retention = await runMetricsRetention(handle.db, now);
    expect(retention.skipped).toBe(false);
    expect(retention.prunedReadings).toBe(1);
    expect(retention.prunedEvents).toBe(1);

    const remainingEvents = await handle.db.select().from(schema.deviceEvents);
    expect(remainingEvents.some((e) => e.dedupKey === 'pg-test-ev-recent')).toBe(true);
    expect(remainingEvents.some((e) => e.dedupKey === 'pg-test-ev-old')).toBe(false);

    // Immediate second run within 24h is throttled
    const skippedRun = await runMetricsRetention(handle.db, now);
    expect(skippedRun.skipped).toBe(true);
  });

  it('persists login rate limits in PostgreSQL and performs Gzip backup export/preview/replace/merge', async () => {
    const ip = '198.51.100.88';
    const baseMs = Date.now();

    for (let i = 1; i < MAX_FAILED_ATTEMPTS; i++) {
      const f = await recordLoginFailure(handle.db, ip, baseMs + i * 100);
      expect(f.locked).toBe(false);
    }
    const fifth = await recordLoginFailure(handle.db, ip, baseMs + 1_000);
    expect(fifth.locked).toBe(true);

    // Even if memory map is cleared, Postgres enforces lock
    resetInMemoryLoginRateLimits();
    const blocked = await checkLoginRateLimit(handle.db, ip, baseMs + 2_000);
    expect(blocked.blocked).toBe(true);

    await clearLoginRateLimit(handle.db, ip);
    expect((await checkLoginRateLimit(handle.db, ip, baseMs + 3_000)).blocked).toBe(false);

    // Clearing/checking a fresh IP and clearing after a single failure
    await clearLoginRateLimit(handle.db, '10.0.0.99');
    expect((await checkLoginRateLimit(handle.db, '10.0.0.99')).blocked).toBe(false);
    await recordLoginFailure(handle.db, '10.0.0.99');
    await clearLoginRateLimit(handle.db, '10.0.0.99');

    // Backup export + preview + replace + merge against Postgres
    const exported = await exportBackupArchive({ metricsRange: 'all' });
    expect(exported.archive.sourceMode).toBe('live');
    expect(exported.stats.deviceEvents).toBeGreaterThanOrEqual(1);

    const preview = await previewBackupArchive(exported.buffer);
    expect(preview.stats.devices).toBe(exported.stats.devices);

    const replaceRes = await importBackupArchive(exported.buffer, {
      mode: 'replace',
      importMetrics: true,
    });
    expect(replaceRes.mode).toBe('replace');
    expect(replaceRes.imported.deviceEvents).toBe(exported.stats.deviceEvents);

    const mergeRes = await importBackupArchive(exported.buffer, {
      mode: 'merge',
      importMetrics: true,
    });
    expect(mergeRes.mode).toBe('merge');
    expect(mergeRes.warnings.length).toBeGreaterThanOrEqual(0);
  });

  it('creates performance time indexes and aggregates split window + month prefix readings via getDashboardData', async () => {
    const idxRes = await handle.db.execute(sql`
      SELECT
        to_regclass('public.idx_collection_logs_executed_at') IS NOT NULL AS has_logs_idx,
        to_regclass('public.idx_meter_readings_recorded_at') IS NOT NULL AS has_meter_idx,
        to_regclass('public.idx_device_events_occurred_at') IS NOT NULL AS has_events_idx
    `);
    const idxRow = (Array.isArray(idxRes) ? idxRes[0] : (idxRes as { rows: Array<Record<string, unknown>> }).rows[0]) as Record<string, unknown>;
    expect(idxRow.has_logs_idx).toBe(true);
    expect(idxRow.has_meter_idx).toBe(true);
    expect(idxRow.has_events_idx).toBe(true);

    const dev = await createManualDevice({
      name: 'Prise Perf SQL',
      primaryVendor: 'tuya',
      category: 'power',
    });

    const baseline24h = await getDashboardData('24h');
    const baseline30d = await getDashboardData('30d');

    const now = new Date();
    const recentTs = new Date(now.getTime() - 2 * 3_600_000);
    const tenDaysAgoTs = new Date(now.getTime() - 10 * 86_400_000);
    await handle.db.insert(schema.metricReadings).values([
      {
        deviceId: dev.id,
        roomId: dev.roomId,
        recordedAt: tenDaysAgoTs,
        powerW: 120,
        energyKwh: 0.4,
        energySource: 'integration',
      },
      {
        deviceId: dev.id,
        roomId: dev.roomId,
        recordedAt: recentTs,
        powerW: 250,
        energyKwh: 0.25,
        energySource: 'integration',
      },
    ]);

    const dash24h = await getDashboardData('24h');
    expect(dash24h.kpis.periodEnergyKwh - baseline24h.kpis.periodEnergyKwh).toBeCloseTo(0.25, 2);
    expect(dash24h.automations.rules.every((r) => r.rawPayload === null)).toBe(true);

    const dash30d = await getDashboardData('30d');
    expect(dash30d.kpis.periodEnergyKwh - baseline30d.kpis.periodEnergyKwh).toBeCloseTo(0.65, 2);

    await deleteDevice(dev.id);
  }, 30_000);
});
