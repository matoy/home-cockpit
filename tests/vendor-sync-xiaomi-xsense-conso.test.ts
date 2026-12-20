import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  deviceEvents,
  devices,
  meterReadings,
  vendorConnections,
} from '@/db/schema';
import { createPgliteTestContext, type PgliteTestContext } from './helpers/pglite-db';

vi.mock('@/lib/vendors/xiaomi-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/vendors/xiaomi-client')>(
    '@/lib/vendors/xiaomi-client'
  );
  return {
    ...actual,
    getXiaomiConfig: vi.fn(),
    fetchXiaomiInventory: vi.fn(),
    fetchXiaomiDeviceEventLogs: vi.fn(),
  };
});

vi.mock('@/lib/vendors/xsense-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/vendors/xsense-client')>(
    '@/lib/vendors/xsense-client'
  );
  return {
    ...actual,
    getXSenseConfig: vi.fn(),
    fetchXSenseInventoryWithSession: vi.fn(),
    fetchXSenseEventHistory: vi.fn(),
  };
});

vi.mock('@/lib/vendors/conso-api-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/vendors/conso-api-client')>(
    '@/lib/vendors/conso-api-client'
  );
  return {
    ...actual,
    getConsoApiEnvConfig: vi.fn(),
    fetchConsoDailyConsumption: vi.fn(),
    fetchConsoDailyMaxPower: vi.fn(),
    fetchConsoLoadCurve: vi.fn(),
  };
});

import * as xiaomiClient from '@/lib/vendors/xiaomi-client';
import * as xsenseClient from '@/lib/vendors/xsense-client';
import * as consoClient from '@/lib/vendors/conso-api-client';
import {
  collectXiaomiReadingsInDb,
  disconnectXiaomi,
  saveXiaomiConnection,
  syncRoomsFromXiaomi,
  syncXiaomiDevices,
  xiaomiPlugin,
} from '@/lib/services/vendors/xiaomi-sync';
import {
  collectXSenseReadingsInDb,
  syncXSenseDevices,
} from '@/lib/services/vendors/xsense-sync';
import {
  collectConsoApiIfDue,
  consoApiPlugin,
  disconnectConsoApi,
  loadEffectiveConsoApiConfig,
  saveConsoApiConfig,
  syncConsoApi,
} from '@/lib/services/vendors/conso-api-sync';

describe('vendor sync services: xiaomi, xsense, conso-api (PGlite live DB)', () => {
  let ctx: PgliteTestContext;

  beforeEach(async () => {
    vi.clearAllMocks();
    ctx = await createPgliteTestContext();
  });

  afterEach(async () => {
    if (ctx) await ctx.close();
  });

  it('saves session, syncs devices/rooms/readings/logs, and disconnects Xiaomi', async () => {
    vi.mocked(xiaomiClient.getXiaomiConfig).mockReturnValue({
      username: '',
      password: '',
      region: 'de',
      userId: null,
      ssecurity: null,
      serviceToken: null,
      configured: false,
    });
    await expect(syncXiaomiDevices()).rejects.toThrow(/pas encore connecté/);
    await expect(syncRoomsFromXiaomi()).rejects.toThrow(/pas connecté/);

    await saveXiaomiConnection({
      userId: 'u1',
      ssecurity: 'ssec',
      serviceToken: 'svc',
      region: 'de',
    });

    vi.mocked(xiaomiClient.fetchXiaomiInventory).mockResolvedValue({
      roomNames: ['Chambre'],
      devices: [
        {
          externalId: 'mi-temp-1',
          name: 'Thermomètre Chambre',
          roomName: 'Chambre',
          manufacturer: 'Xiaomi',
          model: 'lywsd03mmc',
          deviceType: 'climateSensor',
          category: 'climate',
          isOnline: true,
          tempC: 20.5,
          humidityPct: 50,
          batteryPct: 82,
          contactOpen: null,
          powerW: null,
          rawTraits: [],
        },
        {
          externalId: 'mi-leak-1',
          name: 'Fuite SDB',
          roomName: 'Chambre',
          manufacturer: 'Xiaomi',
          model: 'lumi.sensor_wleak.aq1',
          deviceType: 'waterLeakSensor',
          category: 'other',
          isOnline: true,
          tempC: null,
          humidityPct: null,
          batteryPct: 60,
          contactOpen: null,
          powerW: null,
          rawTraits: [{ code: 'xiaomi:waterLeak', value: true }],
        },
      ],
    });

    const s1 = await syncXiaomiDevices();
    expect(s1.newCount).toBe(2);
    const s2 = await syncXiaomiDevices();
    expect(s2.newCount).toBe(0);

    const now = new Date();
    vi.mocked(xiaomiClient.fetchXiaomiDeviceEventLogs).mockResolvedValue([
      {
        did: 'mi-leak-1',
        key: 'alarm',
        value: 'water_leak',
        timestampMs: now.getTime() - 120_000,
      },
    ]);
    const miDevs = await ctx.db.select().from(devices);
    const coll = await collectXiaomiReadingsInDb(ctx.db, miDevs, now, now.getTime() + 30_000);
    expect(coll.updatedCount).toBe(2);
    expect(coll.readingsInserted).toBe(1);
    expect((await ctx.db.select().from(deviceEvents)).some((e) => e.vendor === 'xiaomi')).toBe(
      true
    );

    const roomSync = await syncRoomsFromXiaomi();
    expect(roomSync.mode).toBe('live');

    // Plugin helpers, room reassignment & syncRooms error path
    expect(await xiaomiPlugin.isReadyForRoomSync?.(ctx.db)).toBe(true);
    expect(
      (await xiaomiPlugin.collectReadings!({ db: ctx.db, monitoredDevices: [], now })).updatedCount
    ).toBe(0);
    for (const d of miDevs) {
      await ctx.db.update(devices).set({ roomId: null }).where(eq(devices.id, d.id));
    }
    expect((await syncRoomsFromXiaomi()).assignedDevicesCount).toBeGreaterThanOrEqual(1);
    vi.mocked(xiaomiClient.fetchXiaomiInventory).mockRejectedValueOnce(new Error('mi room err'));
    await expect(syncRoomsFromXiaomi()).rejects.toThrow(/mi room err/);

    vi.mocked(xiaomiClient.fetchXiaomiInventory).mockRejectedValueOnce(new Error('mi err'));
    await expect(syncXiaomiDevices()).rejects.toThrow(/mi err/);

    await disconnectXiaomi();
    const [conn] = await ctx.db
      .select()
      .from(vendorConnections)
      .where(eq(vendorConnections.vendor, 'xiaomi'));
    expect(conn.status).toBe('disconnected');
  });

  it('syncs X-Sense devices, readings, cloud history events, and error state', async () => {
    vi.mocked(xsenseClient.getXSenseConfig).mockReturnValue({
      configured: false,
      email: '',
      password: '',
      refreshToken: null,
      apiUrl: 'https://api.x-sense-iot.com',
    });
    await expect(syncXSenseDevices()).rejects.toThrow(/manquants/);

    vi.mocked(xsenseClient.getXSenseConfig).mockReturnValue({
      configured: true,
      email: 'u@example.com',
      password: 'pw',
      refreshToken: null,
      apiUrl: 'https://api.x-sense-iot.com',
    });
    const session = {
      idToken: 'id',
      accessToken: 'at',
      refreshToken: 'rt',
      expiresAtMs: Date.now() + 3600_000,
    };
    vi.mocked(xsenseClient.fetchXSenseInventoryWithSession).mockResolvedValue({
      inventory: {
        roomNames: ['Couloir'],
        devices: [
          {
            externalId: 'xs-smoke-1',
            name: 'Détecteur Fumée',
            roomName: 'Couloir',
            manufacturer: 'X-Sense',
            model: 'XS01',
            deviceType: 'smokeCoDetector',
            category: 'other',
            isOnline: true,
            tempC: null,
            humidityPct: null,
            batteryPct: 90,
            contactOpen: null,
            powerW: null,
            rawTraits: [{ code: 'xsense:alarmStatus', value: 'normal' }],
          },
          {
            externalId: 'xs-sth-1',
            name: 'Sonde STH',
            roomName: 'Couloir',
            manufacturer: 'X-Sense',
            model: 'STH51',
            deviceType: 'thermoHygrometer',
            category: 'climate',
            isOnline: true,
            tempC: 21.1,
            humidityPct: 48,
            batteryPct: 80,
            contactOpen: null,
            powerW: null,
            rawTraits: [],
          },
        ],
      },
      houseIds: ['h1'],
      session,
      sessionRenewed: true,
    });

    const s1 = await syncXSenseDevices();
    expect(s1.newCount).toBe(2);
    const s2 = await syncXSenseDevices();
    expect(s2.newCount).toBe(0);

    const now = new Date();
    vi.mocked(xsenseClient.fetchXSenseEventHistory).mockResolvedValue([
      {
        deviceSn: 'xs-smoke-1',
        deviceName: 'Détecteur Fumée',
        eventType: 'smoke',
        title: 'Smoke detected',
        detail: 'Kitchen alarm',
        severity: 'critical',
        timestampMs: now.getTime() - 30_000,
      },
    ]);

    const xsDevs = await ctx.db.select().from(devices);
    const coll = await collectXSenseReadingsInDb(ctx.db, xsDevs, now, now.getTime() + 30_000);
    expect(coll.updatedCount).toBe(2);
    expect(coll.readingsInserted).toBe(1);
    expect((await ctx.db.select().from(deviceEvents)).some((e) => e.vendor === 'xsense')).toBe(
      true
    );

    vi.mocked(xsenseClient.fetchXSenseInventoryWithSession).mockRejectedValueOnce(
      new Error('xs fail')
    );
    await expect(collectXSenseReadingsInDb(ctx.db, xsDevs, now)).rejects.toThrow(/xs fail/);
    expect((await collectXSenseReadingsInDb(ctx.db, [], now)).updatedCount).toBe(0);
    vi.mocked(xsenseClient.fetchXSenseInventoryWithSession).mockRejectedValueOnce(
      new Error('xs sync fail')
    );
    await expect(syncXSenseDevices()).rejects.toThrow(/xs sync fail/);
  });

  it('saves config, runs initial & scheduled Conso API sync, handles 429 backoff, and disconnects', async () => {
    vi.mocked(consoClient.getConsoApiEnvConfig).mockReturnValue({
      configured: false,
      prm: '',
      token: '',
      subscribedKva: null,
      baseUrl: 'https://conso.boris.sh/api',
    });

    await expect(saveConsoApiConfig({ prm: '123', token: 'tok' })).rejects.toThrow(/14 chiffres/);
    await expect(saveConsoApiConfig({ prm: '12345678901234', token: '' })).rejects.toThrow(
      /requis/
    );

    await saveConsoApiConfig({
      prm: '12345678901234',
      token: 'secret-tok',
      subscribedKva: 9,
    });
    const eff = await loadEffectiveConsoApiConfig(ctx.db);
    expect(eff.source).toBe('db');
    expect(eff.config.prm).toBe('12345678901234');

    const now = new Date('2026-11-20T10:30:00.000Z');
    vi.mocked(consoClient.fetchConsoDailyConsumption).mockResolvedValue([
      {
        pointId: '12345678901234',
        granularity: 'daily_kwh',
        recordedAt: '2026-11-19T11:00:00.000Z',
        dateKey: '2026-11-19',
        energyKwh: 14.2,
        powerW: null,
      },
    ]);
    vi.mocked(consoClient.fetchConsoDailyMaxPower).mockResolvedValue([
      {
        pointId: '12345678901234',
        granularity: 'max_power_daily',
        recordedAt: '2026-11-19T11:00:00.000Z',
        dateKey: '2026-11-19',
        energyKwh: null,
        powerW: 5100,
      },
    ]);
    vi.mocked(consoClient.fetchConsoLoadCurve).mockResolvedValue([
      {
        pointId: '12345678901234',
        granularity: 'load_curve_30m',
        recordedAt: '2026-11-19T10:30:00.000Z',
        dateKey: '2026-11-19',
        energyKwh: 0.4,
        powerW: 800,
      },
    ]);

    const initial = await syncConsoApi({ trigger: 'manual' });
    expect(initial.syncedCount).toBe(3);
    expect((await ctx.db.select().from(meterReadings)).length).toBe(3);

    // Scheduled check when already synced -> skipped
    const skipped = await collectConsoApiIfDue(ctx.db, now);
    expect(skipped.readingsInserted).toBe(0);
    expect(
      (await consoApiPlugin.collectReadings!({ db: ctx.db, monitoredDevices: [], now })).readingsInserted
    ).toBe(0);
    const schedSkipped = await syncConsoApi({ trigger: 'schedule' });
    expect(schedSkipped.syncedCount).toBe(0);

    // Manual sync when already up-to-date through yesterday -> 0 HTTP requests
    const upToDate = await syncConsoApi({ trigger: 'manual' });
    expect(upToDate.syncedCount).toBe(0);
    expect(upToDate.message).toMatch(/déjà à jour|Cooldown/i);

    // Simulate 429 rate limit backoff on manual sync after clearing meterReadings
    await ctx.db.delete(meterReadings);
    vi.mocked(consoClient.fetchConsoDailyConsumption).mockRejectedValueOnce(
      new consoClient.ConsoApiHttpError(429, 'rate limited', 3_600_000)
    );
    await expect(syncConsoApi({ trigger: 'manual' })).rejects.toThrow(/rate limited/);

    const paused = await syncConsoApi({ trigger: 'manual' });
    expect(paused.message).toMatch(/pause anti-ban/);

    await disconnectConsoApi();
    const [conn] = await ctx.db
      .select()
      .from(vendorConnections)
      .where(eq(vendorConnections.vendor, 'conso_api'));
    expect(conn.status).toBe('disconnected');
  });
});
