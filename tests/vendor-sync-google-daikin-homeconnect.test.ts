import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { devices, metricReadings, vendorConnections } from '@/db/schema';
import { createPgliteTestContext, type PgliteTestContext } from './helpers/pglite-db';

vi.mock('@/lib/vendors/google-home-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/vendors/google-home-client')>(
    '@/lib/vendors/google-home-client'
  );
  return {
    ...actual,
    getGoogleHomeConfig: vi.fn(),
    fetchGoogleHomeInventory: vi.fn(),
    refreshGoogleAccessToken: vi.fn(),
  };
});

vi.mock('@/lib/vendors/daikin-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/vendors/daikin-client')>(
    '@/lib/vendors/daikin-client'
  );
  return {
    ...actual,
    getDaikinConfig: vi.fn(),
    fetchDaikinInventory: vi.fn(),
    refreshDaikinAccessToken: vi.fn(),
  };
});

vi.mock('@/lib/vendors/home-connect-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/vendors/home-connect-client')>(
    '@/lib/vendors/home-connect-client'
  );
  return {
    ...actual,
    getHomeConnectConfig: vi.fn(),
    fetchHomeConnectInventory: vi.fn(),
    refreshHomeConnectAccessToken: vi.fn(),
  };
});

import * as ghClient from '@/lib/vendors/google-home-client';
import * as dkClient from '@/lib/vendors/daikin-client';
import * as hcClient from '@/lib/vendors/home-connect-client';
import {
  collectGoogleHomeReadingsInDb,
  disconnectGoogleHome,
  googleHomePlugin,
  saveGoogleHomeConnection,
  syncGoogleHomeDevices,
  syncRoomsFromGoogleHome,
} from '@/lib/services/vendors/google-home-sync';
import {
  collectDaikinReadingsInDb,
  daikinPlugin,
  disconnectDaikin,
  saveDaikinConnection,
  syncDaikinDevices,
} from '@/lib/services/vendors/daikin-sync';
import {
  collectHomeConnectStatusInDb,
  disconnectHomeConnect,
  homeConnectPlugin,
  parseHomeConnectEnvFromMode,
  saveHomeConnectConnection,
  syncHomeConnectDevices,
} from '@/lib/services/vendors/home-connect-sync';

describe('vendor sync services: google-home, daikin, home-connect (PGlite live DB)', () => {
  let ctx: PgliteTestContext;

  beforeEach(async () => {
    vi.clearAllMocks();
    ctx = await createPgliteTestContext();
  });

  afterEach(async () => {
    if (ctx) await ctx.close();
  });

  it('saves connection, refreshes token, syncs devices/rooms/readings, and disconnects Google Home', async () => {
    vi.mocked(ghClient.getGoogleHomeConfig).mockReturnValue({
      apiEnabled: false,
      configured: false,
      clientId: '',
      clientSecret: '',
      sdmProjectId: '',
      defaultMode: 'mcp',
    });
    await expect(syncGoogleHomeDevices()).rejects.toThrow(/désactivée/);
    await expect(syncRoomsFromGoogleHome()).rejects.toThrow(/désactivée/);

    vi.mocked(ghClient.getGoogleHomeConfig).mockReturnValue({
      apiEnabled: true,
      configured: true,
      clientId: 'cid',
      clientSecret: 'csec',
      sdmProjectId: 'proj',
      defaultMode: 'mcp',
    });
    await expect(syncGoogleHomeDevices()).rejects.toThrow(/pas connecté/);

    // Save connection with already-expired accessToken to exercise refresh path
    await saveGoogleHomeConnection({
      mode: 'mcp',
      accessToken: 'old-at',
      refreshToken: 'rt-1',
      expiresInSec: -60,
      config: { project: 'p1' },
    });
    vi.mocked(ghClient.refreshGoogleAccessToken).mockResolvedValue({
      accessToken: 'new-at',
      refreshToken: 'rt-2',
      expiresInSec: 3600,
    });
    vi.mocked(ghClient.fetchGoogleHomeInventory).mockResolvedValue({
      roomNames: ['Salon'],
      devices: [
        {
          externalId: 'device@gh1',
          name: 'Thermostat Salon',
          roomName: 'Salon',
          manufacturer: 'Google Nest',
          model: 'Thermostat',
          deviceType: 'THERMOSTAT',
          category: 'climate',
          isOnline: true,
          tempC: 21.5,
          humidityPct: 48,
          batteryPct: 95,
          contactOpen: null,
          powerW: null,
          rawTraits: [],
        },
      ],
    });

    const s1 = await syncGoogleHomeDevices();
    expect(s1.newCount).toBe(1);
    const s2 = await syncGoogleHomeDevices();
    expect(s2.newCount).toBe(0);

    const ghDevs = await ctx.db.select().from(devices);
    const coll = await collectGoogleHomeReadingsInDb(ctx.db, ghDevs, new Date());
    expect(coll.readingsInserted).toBe(1);

    const roomsRes = await syncRoomsFromGoogleHome();
    expect(roomsRes.mode).toBe('live');

    // Plugin helpers, room reassignment & syncRooms error path
    expect(await googleHomePlugin.isReadyForRoomSync?.(ctx.db)).toBe(true);
    expect(
      (await googleHomePlugin.collectReadings!({ db: ctx.db, monitoredDevices: [], now: new Date() })).updatedCount
    ).toBe(0);
    for (const d of ghDevs) {
      await ctx.db.update(devices).set({ roomId: null }).where(eq(devices.id, d.id));
    }
    expect((await syncRoomsFromGoogleHome()).assignedDevicesCount).toBeGreaterThanOrEqual(1);
    vi.mocked(ghClient.fetchGoogleHomeInventory).mockRejectedValueOnce(new Error('gh room err'));
    await expect(syncRoomsFromGoogleHome()).rejects.toThrow(/gh room err/);

    vi.mocked(ghClient.fetchGoogleHomeInventory).mockRejectedValueOnce(new Error('gh err'));
    await expect(syncGoogleHomeDevices()).rejects.toThrow(/gh err/);

    await disconnectGoogleHome();
    const [conn] = await ctx.db
      .select()
      .from(vendorConnections)
      .where(eq(vendorConnections.vendor, 'google_home'));
    expect(conn.status).toBe('disconnected');
  });

  it('saves connection, retries 401 with token refresh, syncs devices/readings, and disconnects Daikin', async () => {
    vi.mocked(dkClient.getDaikinConfig).mockReturnValue({
      configured: false,
      clientId: '',
      clientSecret: '',
      redirectUri: null,
    });
    await expect(syncDaikinDevices()).rejects.toThrow(/manquants/);

    vi.mocked(dkClient.getDaikinConfig).mockReturnValue({
      configured: true,
      clientId: 'cid',
      clientSecret: 'csec',
      redirectUri: 'https://a/cb',
    });
    await expect(syncDaikinDevices()).rejects.toThrow(/pas connecté/);

    await saveDaikinConnection({
      accessToken: 'at-1',
      refreshToken: 'rt-1',
      expiresInSec: 3600,
    });

    vi.mocked(dkClient.fetchDaikinInventory)
      .mockRejectedValueOnce(new dkClient.DaikinApiError(401, 'expired'))
      .mockResolvedValue({
        roomNames: [],
        devices: [
          {
            externalId: 'gw1::1',
            name: 'Clim Salon',
            roomName: null,
            manufacturer: 'Daikin',
            model: 'BRP069C4x',
            deviceType: 'climateControl',
            category: 'hybrid',
            isOnline: true,
            tempC: 21,
            humidityPct: 45,
            batteryPct: null,
            contactOpen: null,
            powerW: null,
            voltageV: null,
            addEleKwh: 12.5,
            macAddress: 'AA:BB:CC:DD:EE:03',
            ipAddress: '192.168.1.50',
            rawTraits: [{ code: 'daikin:onOff', value: 'on' }],
          },
        ],
      });
    vi.mocked(dkClient.refreshDaikinAccessToken).mockResolvedValue({
      accessToken: 'at-2',
      refreshToken: 'rt-2',
      expiresInSec: 3600,
    });

    const s1 = await syncDaikinDevices();
    expect(s1.newCount).toBe(1);
    const s2 = await syncDaikinDevices();
    expect(s2.newCount).toBe(0);

    const dkDevs = await ctx.db.select().from(devices);
    const coll = await collectDaikinReadingsInDb(ctx.db, dkDevs, new Date());
    expect(coll.readingsInserted).toBe(1);
    expect((await ctx.db.select().from(metricReadings)).length).toBeGreaterThanOrEqual(1);

    vi.mocked(dkClient.fetchDaikinInventory).mockRejectedValueOnce(new Error('dk boom'));
    await expect(collectDaikinReadingsInDb(ctx.db, dkDevs, new Date())).rejects.toThrow(/dk boom/);

    // Plugin collectReadings wrapper & 401 refresh retry inside collectDaikinReadingsInDb
    expect(
      (await daikinPlugin.collectReadings!({ db: ctx.db, monitoredDevices: [], now: new Date() })).updatedCount
    ).toBe(0);
    vi.mocked(dkClient.fetchDaikinInventory)
      .mockRejectedValueOnce(new dkClient.DaikinApiError(401, 'expired'))
      .mockResolvedValueOnce({ roomNames: [], devices: [] });
    vi.mocked(dkClient.refreshDaikinAccessToken).mockResolvedValueOnce({
      accessToken: 'at-dk-ref',
      refreshToken: 'rt-dk-ref',
      expiresInSec: 3600,
    });
    expect((await collectDaikinReadingsInDb(ctx.db, dkDevs, new Date())).devicesCount).toBe(dkDevs.length);

    await disconnectDaikin();
    const [conn] = await ctx.db
      .select()
      .from(vendorConnections)
      .where(eq(vendorConnections.vendor, 'daikin'));
    expect(conn.status).toBe('disconnected');
  });

  it('saves connection, retries 401 with token refresh, syncs devices/status, and disconnects Home Connect', async () => {
    expect(parseHomeConnectEnvFromMode('oauth_simulator', 'prod')).toBe('simulator');
    expect(parseHomeConnectEnvFromMode('oauth_cn', 'prod')).toBe('cn');
    expect(parseHomeConnectEnvFromMode('oauth_prod', 'simulator')).toBe('prod');
    expect(parseHomeConnectEnvFromMode('other', 'simulator')).toBe('simulator');

    vi.mocked(hcClient.getHomeConnectConfig).mockReturnValue({
      configured: false,
      clientId: '',
      clientSecret: '',
      defaultEnv: 'prod',
    });
    await expect(syncHomeConnectDevices()).rejects.toThrow(/manquants/);

    vi.mocked(hcClient.getHomeConnectConfig).mockReturnValue({
      configured: true,
      clientId: 'hc-id',
      clientSecret: 'hc-sec',
      defaultEnv: 'prod',
    });
    await expect(syncHomeConnectDevices()).rejects.toThrow(/pas connecté/);

    await saveHomeConnectConnection({
      env: 'simulator',
      accessToken: 'at-hc',
      refreshToken: 'rt-hc',
      expiresInSec: 3600,
    });
    vi.mocked(hcClient.fetchHomeConnectInventory)
      .mockRejectedValueOnce(new hcClient.HomeConnectApiError(401, 'expired'))
      .mockResolvedValue({
        roomNames: [],
        devices: [
          {
            externalId: 'SIEMENS-LV-AABBCCDDEEFF',
            name: 'Lave-vaisselle',
            roomName: null,
            manufacturer: 'Siemens',
            model: 'SN65ZX49CE',
            deviceType: 'Dishwasher',
            category: 'other',
            isOnline: true,
            tempC: null,
            humidityPct: null,
            batteryPct: null,
            contactOpen: null,
            powerW: null,
            macAddress: 'AA:BB:CC:DD:EE:FF',
            ipAddress: null,
            rawTraits: [{ code: 'operation_state', value: 'Run' }],
          },
        ],
      });
    vi.mocked(hcClient.refreshHomeConnectAccessToken).mockResolvedValue({
      accessToken: 'at-hc-2',
      refreshToken: 'rt-hc-2',
      expiresInSec: 3600,
    });

    const s1 = await syncHomeConnectDevices();
    expect(s1.newCount).toBe(1);
    const s2 = await syncHomeConnectDevices();
    expect(s2.newCount).toBe(0);

    const hcDevs = await ctx.db.select().from(devices);
    const coll = await collectHomeConnectStatusInDb(ctx.db, hcDevs, new Date());
    expect(coll.updatedCount).toBe(1);

    vi.mocked(hcClient.fetchHomeConnectInventory).mockRejectedValueOnce(new Error('hc boom'));
    await expect(collectHomeConnectStatusInDb(ctx.db, hcDevs, new Date())).rejects.toThrow(
      /hc boom/
    );

    // Plugin collectReadings wrapper & 401 refresh retry inside collectHomeConnectStatusInDb
    expect(
      (await homeConnectPlugin.collectReadings!({ db: ctx.db, monitoredDevices: [], now: new Date() })).updatedCount
    ).toBe(0);
    vi.mocked(hcClient.fetchHomeConnectInventory)
      .mockRejectedValueOnce(new hcClient.HomeConnectApiError(401, 'expired'))
      .mockResolvedValueOnce({ roomNames: [], devices: [] });
    vi.mocked(hcClient.refreshHomeConnectAccessToken).mockResolvedValueOnce({
      accessToken: 'at-hc-ref',
      refreshToken: 'rt-hc-ref',
      expiresInSec: 3600,
    });
    expect((await collectHomeConnectStatusInDb(ctx.db, hcDevs, new Date())).devicesCount).toBe(hcDevs.length);

    await disconnectHomeConnect();
    const [conn] = await ctx.db
      .select()
      .from(vendorConnections)
      .where(eq(vendorConnections.vendor, 'home_connect'));
    expect(conn.status).toBe('disconnected');
  });
});
