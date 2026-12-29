import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  automations,
  deviceEvents,
  devices,
  metricReadings,
  vendorConnections,
} from '@/db/schema';
import { createPgliteTestContext, type PgliteTestContext } from './helpers/pglite-db';

vi.mock('@/lib/vendors/tuya-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/vendors/tuya-client')>('@/lib/vendors/tuya-client');
  return {
    ...actual,
    getTuyaConfig: vi.fn(),
    fetchTuyaDevices: vi.fn(),
    fetchBatchStatuses: vi.fn(),
    fetchDeviceShadowProperties: vi.fn().mockResolvedValue([]),
    fetchTuyaRoomMapping: vi.fn(),
    fetchBatchFactoryInfos: vi.fn(),
    fetchDeviceSpecification: vi.fn(),
    fetchTuyaAutomations: vi.fn(),
    fetchTuyaDeviceReportLogs: vi.fn(),
    fetchTuyaDeviceLogs: vi.fn(),
  };
});

vi.mock('@/lib/vendors/somfy-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/vendors/somfy-client')>(
    '@/lib/vendors/somfy-client'
  );
  return {
    ...actual,
    getSomfyConfig: vi.fn(),
    fetchSomfyInventoryWithSession: vi.fn(),
    fetchSomfyHistoryExecutions: vi.fn(),
  };
});

vi.mock('@/lib/vendors/kasa-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/vendors/kasa-client')>(
    '@/lib/vendors/kasa-client'
  );
  return {
    ...actual,
    getKasaConfig: vi.fn(),
    fetchKasaInventory: vi.fn(),
  };
});

import * as tuyaClient from '@/lib/vendors/tuya-client';
import * as somfyClient from '@/lib/vendors/somfy-client';
import * as kasaClient from '@/lib/vendors/kasa-client';
import {
  collectTuyaReadingsInDb,
  syncRoomsFromTuya,
  syncTuyaAutomations,
  syncTuyaDevices,
} from '@/lib/services/vendors/tuya-sync';
import {
  collectSomfyReadingsInDb,
  syncRoomsFromSomfy,
  syncSomfyDevices,
} from '@/lib/services/vendors/somfy-sync';
import {
  collectKasaReadingsInDb,
  syncKasaDevices,
  syncRoomsFromKasa,
} from '@/lib/services/vendors/kasa-sync';

describe('vendor sync services: tuya, somfy, kasa (PGlite live DB)', () => {
  let ctx: PgliteTestContext;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.mocked(tuyaClient.getTuyaConfig).mockReturnValue({
      configured: false,
      accessId: '',
      accessSecret: '',
      region: 'eu',
      userUid: '',
      baseUrl: 'https://openapi.tuyaeu.com',
    });
    ctx = await createPgliteTestContext();
  });

  afterEach(async () => {
    if (ctx) await ctx.close();
  });

  it('syncs Tuya devices, rooms, automations, readings, and intermediate report/device logs', async () => {
    vi.mocked(tuyaClient.getTuyaConfig).mockReturnValue({
      configured: false,
      accessId: '',
      accessSecret: '',
      region: 'eu',
      userUid: '',
      baseUrl: 'https://openapi.tuyaeu.com',
    });
    await expect(syncTuyaDevices()).rejects.toThrow(/manquants/);
    await expect(syncTuyaAutomations()).rejects.toThrow(/manquants/);
    await expect(syncRoomsFromTuya()).rejects.toThrow(/manquants/);

    vi.mocked(tuyaClient.getTuyaConfig).mockReturnValue({
      configured: true,
      accessId: 'id',
      accessSecret: 'sec',
      region: 'eu',
      userUid: 'u1',
      baseUrl: 'https://openapi.tuyaeu.com',
    });
    vi.mocked(tuyaClient.fetchTuyaDevices).mockResolvedValue([
      { id: 'tuya_plug', name: 'Prise Salon', category: 'cz', online: true, ip: '192.168.1.10' },
      { id: 'tuya_door', name: 'Porte Entrée', category: 'mcs', online: true },
      { id: 'tuya_cover', name: 'Volet Salon', category: 'cl', online: true },
      { id: 'tuya_smoke', name: 'Fumée Couloir', category: 'ywbj', online: true },
      { id: 'tuya_hps', name: 'Radar Bureau', category: 'hps', online: true },
    ]);
    vi.mocked(tuyaClient.fetchBatchStatuses).mockResolvedValue(
      new Map([
        ['tuya_plug', [{ code: 'cur_power', value: 1200 }, { code: 'cur_voltage', value: 2300 }]],
        ['tuya_door', [{ code: 'doorcontact_state', value: false }, { code: 'battery_percentage', value: 80 }]],
        ['tuya_cover', [{ code: 'percent_state', value: 20 }]],
        ['tuya_smoke', [{ code: 'smoke_sensor_status', value: 'normal' }]],
        ['tuya_hps', [{ code: 'presence_state', value: 'none' }, { code: 'pir', value: 'none' }, { code: 'battery_percentage', value: 90 }]],
      ])
    );
    vi.mocked(tuyaClient.fetchTuyaRoomMapping).mockResolvedValue({
      roomNames: ['Salon', 'Entrée'],
      deviceRoomMap: new Map([
        ['tuya_plug', 'Salon'],
        ['tuya_door', 'Entrée'],
      ]),
    });
    vi.mocked(tuyaClient.fetchBatchFactoryInfos).mockResolvedValue(
      new Map([['tuya_plug', { mac: 'AA:BB:CC:DD:EE:01' }]])
    );
    vi.mocked(tuyaClient.fetchDeviceSpecification).mockResolvedValue({});
    vi.mocked(tuyaClient.fetchTuyaAutomations).mockResolvedValue({
      automations: [
        {
          id: 'auto-1',
          homeId: 'h1',
          name: 'Nuit',
          ruleType: 'automation',
          enabled: true,
          matchType: 'all',
          effectiveTime: null,
          conditions: [],
          actions: [],
          rawPayload: {},
          syncedAt: new Date().toISOString(),
        },
      ],
    });

    const firstSync = await syncTuyaDevices();
    expect(firstSync.mode).toBe('live');
    expect(firstSync.newCount).toBe(5);
    expect((await ctx.db.select().from(automations)).length).toBe(1);

    // Second sync exercises update path + existing device backfill
    const secondSync = await syncTuyaDevices();
    expect(secondSync.newCount).toBe(0);

    // Sync with failing fetchBatchStatuses and fetchTuyaAutomations (.catch fallbacks)
    vi.mocked(tuyaClient.fetchBatchStatuses).mockRejectedValueOnce(new Error('batch err'));
    vi.mocked(tuyaClient.fetchTuyaAutomations).mockRejectedValueOnce(new Error('auto err'));
    expect((await syncTuyaDevices()).mode).toBe('live');

    // Collect readings with intermediate cloud logs (contact, cover, tamper, security, low battery)
    const now = new Date();
    const earlier = new Date(now.getTime() - 10 * 60_000);
    vi.mocked(tuyaClient.fetchBatchStatuses).mockResolvedValue(
      new Map([
        ['tuya_plug', [{ code: 'cur_power', value: 1500 }, { code: 'cur_voltage', value: 2310 }]],
        ['tuya_door', [{ code: 'doorcontact_state', value: true }, { code: 'battery_percentage', value: 15 }]],
        ['tuya_cover', [{ code: 'percent_state', value: 100 }]],
        ['tuya_smoke', [{ code: 'smoke_sensor_status', value: 'alarm' }]],
        ['tuya_hps', [{ code: 'presence_state', value: 'presence' }, { code: 'pir', value: 'pir' }, { code: 'battery_percentage', value: 75 }]],
      ])
    );
    vi.mocked(tuyaClient.fetchTuyaDeviceReportLogs).mockResolvedValue([
      { code: 'doorcontact_state', value: true, eventTimeMs: earlier.getTime() + 60_000 },
      { code: 'temper_alarm', value: true, eventTimeMs: earlier.getTime() + 60_000 },
      { code: 'percent_state', value: 50, eventTimeMs: earlier.getTime() + 120_000 },
      { code: 'smoke_sensor_status', value: 'alarm', eventTimeMs: earlier.getTime() + 180_000 },
      { code: 'battery_percentage', value: 9, eventTimeMs: earlier.getTime() + 180_000 },
      { code: 'presence_state', value: 'presence', eventTimeMs: earlier.getTime() + 200_000 },
      { code: 'pir', value: 'pir', eventTimeMs: earlier.getTime() + 210_000 },
    ]);
    vi.mocked(tuyaClient.fetchTuyaDeviceLogs).mockResolvedValue([]);

    const allDevs = await ctx.db.select().from(devices);
    for (const d of allDevs) {
      await ctx.db.update(devices).set({ lastSeenAt: earlier }).where(eq(devices.id, d.id));
    }
    const freshDevs = await ctx.db.select().from(devices);

    const coll = await collectTuyaReadingsInDb(ctx.db, freshDevs, now, now.getTime() + 30_000);
    expect(coll.updatedCount).toBe(5);
    expect(coll.readingsInserted).toBeGreaterThanOrEqual(3);
    const persistedEvents = await ctx.db.select().from(deviceEvents);
    expect(persistedEvents.some((e) => e.eventType === 'presence_detected')).toBe(true);
    expect(persistedEvents.some((e) => e.eventType === 'motion_detected')).toBe(true);
    const [hpsRow] = await ctx.db.select().from(devices).where(eq(devices.id, 'tuya_hps'));
    expect(hpsRow?.lastBatteryPct).toBe(75);

    // Room sync + reassign when roomId is null + error catch
    const roomSync = await syncRoomsFromTuya();
    expect(roomSync.mode).toBe('live');
    expect(roomSync.roomsFound).toBe(2);
    for (const d of freshDevs) {
      await ctx.db.update(devices).set({ roomId: null }).where(eq(devices.id, d.id));
    }
    expect((await syncRoomsFromTuya()).assignedDevicesCount).toBeGreaterThanOrEqual(1);
    vi.mocked(tuyaClient.fetchTuyaDevices).mockRejectedValueOnce(new Error('tuya sync down'));
    await expect(syncTuyaDevices()).rejects.toThrow(/tuya sync down/);
  });

  it('syncs Somfy devices, readings + execution history, rooms, and error state', async () => {
    vi.mocked(somfyClient.getSomfyConfig).mockReturnValue({
      configured: false,
      email: '',
      password: '',
      region: 'eu',
      baseUrl: 'https://ha101-1.overkiz.com',
      gatewayIp: null,
      gatewayMac: null,
    });
    await expect(syncSomfyDevices()).rejects.toThrow(/manquants/);
    await expect(syncRoomsFromSomfy()).rejects.toThrow(/manquants/);

    vi.mocked(somfyClient.getSomfyConfig).mockReturnValue({
      configured: true,
      email: 'u@example.com',
      password: 'pw',
      region: 'eu',
      baseUrl: 'https://ha101-1.overkiz.com',
      gatewayIp: null,
      gatewayMac: null,
    });
    vi.mocked(somfyClient.fetchSomfyInventoryWithSession).mockResolvedValue({
      inventory: {
        roomNames: ['Salon'],
        devices: [
          {
            externalId: 'io://gw1/1',
            name: 'Volet Salon',
            roomName: 'Salon',
            manufacturer: 'Somfy',
            model: 'io:RollerShutter',
            deviceType: 'RollerShutter',
            category: 'other',
            isOnline: true,
            tempC: null,
            humidityPct: null,
            batteryPct: 80,
            contactOpen: null,
            powerW: null,
            rawTraits: [{ code: 'core:ClosureState', value: 25 }],
          },
          {
            externalId: 'io://gw1/2',
            name: 'Sonde Jardin',
            roomName: 'Salon',
            manufacturer: 'Somfy',
            model: 'io:Temp',
            deviceType: 'TemperatureSensor',
            category: 'climate',
            isOnline: true,
            tempC: 19.5,
            humidityPct: 55,
            batteryPct: 90,
            contactOpen: null,
            powerW: null,
            rawTraits: [],
          },
        ],
      },
      sessionCookie: 'JSESSIONID=s1',
      sessionRenewed: true,
      region: 'eu',
      baseUrl: 'https://ha101-1.overkiz.com',
    });

    const sync1 = await syncSomfyDevices();
    expect(sync1.newCount).toBe(2);
    const sync2 = await syncSomfyDevices();
    expect(sync2.newCount).toBe(0);

    const now = new Date();
    vi.mocked(somfyClient.fetchSomfyHistoryExecutions).mockResolvedValue([
      {
        executionId: 'exec-1',
        deviceURL: 'io://gw1/1',
        commandName: 'setClosure',
        parameters: [100],
        label: 'Fermeture soir',
        owner: 'admin',
        executionType: 'IMMEDIATE_EXECUTION',
        state: 'FAILED',
        timestampMs: now.getTime() - 60_000,
      },
    ]);

    const sfDevs = await ctx.db.select().from(devices);
    const coll = await collectSomfyReadingsInDb(ctx.db, sfDevs, now, now.getTime() + 30_000);
    expect(coll.updatedCount).toBe(2);
    expect(coll.readingsInserted).toBeGreaterThanOrEqual(2);
    expect((await ctx.db.select().from(deviceEvents)).some((e) => e.vendor === 'somfy')).toBe(true);

    const roomSync = await syncRoomsFromSomfy();
    expect(roomSync.mode).toBe('live');

    // Reset roomId to null so syncRoomsFromSomfy assigns rooms & backfills readings
    for (const d of sfDevs) {
      await ctx.db.update(devices).set({ roomId: null }).where(eq(devices.id, d.id));
    }
    expect((await syncRoomsFromSomfy()).assignedDevicesCount).toBeGreaterThanOrEqual(1);
    expect((await collectSomfyReadingsInDb(ctx.db, [], now)).updatedCount).toBe(0);

    // Error persistence on syncRoomsFromSomfy & syncSomfyDevices
    vi.mocked(somfyClient.fetchSomfyInventoryWithSession).mockRejectedValueOnce(new Error('sf room boom'));
    await expect(syncRoomsFromSomfy()).rejects.toThrow(/sf room boom/);
    vi.mocked(somfyClient.fetchSomfyInventoryWithSession).mockRejectedValueOnce(new Error('sf boom'));
    await expect(syncSomfyDevices()).rejects.toThrow(/sf boom/);
    const [conn] = await ctx.db
      .select()
      .from(vendorConnections)
      .where(eq(vendorConnections.vendor, 'somfy'));
    expect(conn.status).toBe('error');
  });

  it('syncs Kasa devices, readings, rooms, and error state', async () => {
    vi.mocked(kasaClient.getKasaConfig).mockReturnValue({
      configured: false,
      email: '',
      password: '',
      region: 'eu',
      cloudUrl: 'https://eu-wap.tplinkcloud.com',
      explicitCloudUrl: false,
      terminalUuid: 'uuid',
    });
    await expect(syncKasaDevices()).rejects.toThrow(/manquants/);
    await expect(syncRoomsFromKasa()).rejects.toThrow(/manquants/);

    vi.mocked(kasaClient.getKasaConfig).mockReturnValue({
      configured: true,
      email: 'u@example.com',
      password: 'pw',
      region: 'eu',
      cloudUrl: 'https://eu-wap.tplinkcloud.com',
      explicitCloudUrl: false,
      terminalUuid: 'uuid',
    });
    vi.mocked(kasaClient.fetchKasaInventory).mockResolvedValue({
      roomNames: ['Bureau'],
      devices: [
        {
          externalId: 'kasa-ext-1',
          name: 'Prise PC',
          roomName: 'Bureau',
          manufacturer: 'TP-Link',
          model: 'HS110',
          deviceType: 'IOT.SMARTPLUGSWITCH',
          category: 'power',
          isOnline: true,
          tempC: null,
          humidityPct: null,
          batteryPct: null,
          contactOpen: null,
          powerW: 120,
          voltageV: 230,
          addEleKwh: 5.2,
          macAddress: 'AA:BB:CC:DD:EE:02',
          rawTraits: [{ code: 'power_w', value: 120 }],
        },
      ],
      sessionToken: 'kasa-tok',
      cloudUrl: 'https://eu-wap.tplinkcloud.com',
    });

    const s1 = await syncKasaDevices();
    expect(s1.newCount).toBe(1);
    const s2 = await syncKasaDevices();
    expect(s2.newCount).toBe(0);

    const kasaDevs = await ctx.db.select().from(devices);
    const coll = await collectKasaReadingsInDb(ctx.db, kasaDevs, new Date());
    expect(coll.readingsInserted).toBe(1);
    expect((await ctx.db.select().from(metricReadings)).length).toBe(1);

    const roomSync = await syncRoomsFromKasa();
    expect(roomSync.mode).toBe('live');

    // Reset roomId to null so syncRoomsFromKasa assigns rooms & backfills readings
    for (const d of kasaDevs) {
      await ctx.db.update(devices).set({ roomId: null }).where(eq(devices.id, d.id));
    }
    expect((await syncRoomsFromKasa()).assignedDevicesCount).toBeGreaterThanOrEqual(1);
    expect((await collectKasaReadingsInDb(ctx.db, [], new Date())).updatedCount).toBe(0);

    vi.mocked(kasaClient.fetchKasaInventory).mockRejectedValueOnce(new Error('kasa room down'));
    await expect(syncRoomsFromKasa()).rejects.toThrow(/kasa room down/);
    vi.mocked(kasaClient.fetchKasaInventory).mockRejectedValueOnce(new Error('kasa sync down'));
    await expect(syncKasaDevices()).rejects.toThrow(/kasa sync down/);
    vi.mocked(kasaClient.fetchKasaInventory).mockRejectedValueOnce(new Error('kasa down'));
    await expect(collectKasaReadingsInDb(ctx.db, kasaDevs, new Date())).rejects.toThrow(/kasa down/);
    const [conn] = await ctx.db
      .select()
      .from(vendorConnections)
      .where(eq(vendorConnections.vendor, 'kasa'));
    expect(conn.status).toBe('error');
  });

  it('enriches Tuya hps presence sensors with Thing Shadow battery_percentage during sync and collection', async () => {
    vi.mocked(tuyaClient.getTuyaConfig).mockReturnValue({
      configured: true,
      accessId: 'id',
      accessSecret: 'sec',
      region: 'eu',
      userUid: 'u1',
      baseUrl: 'https://openapi.tuyaeu.com',
    });
    vi.mocked(tuyaClient.fetchTuyaDevices).mockResolvedValue([
      {
        id: 'tuya-hps-shadow',
        name: 'Présence Couloir',
        category: 'hps',
        online: true,
      },
    ]);
    const standardHpsStatus = [
      { code: 'presence_state', value: 'none' },
      { code: 'sensitivity', value: 6 },
      { code: 'near_detection', value: 0 },
      { code: 'far_detection', value: 500 },
      { code: 'human_motion_state', value: 'none' },
      { code: 'presence_time', value: 60 },
      { code: 'illuminance_value', value: 0 },
      { code: 'indicator', value: true },
    ];
    vi.mocked(tuyaClient.fetchBatchStatuses).mockResolvedValue(
      new Map([['tuya-hps-shadow', standardHpsStatus]])
    );
    vi.mocked(tuyaClient.fetchDeviceShadowProperties).mockResolvedValue([
      { code: 'presence_state', value: 'none' },
      { code: 'battery_percentage', value: 88 },
    ]);
    vi.mocked(tuyaClient.fetchTuyaRoomMapping).mockResolvedValue({
      roomNames: ['Couloir'],
      deviceRoomMap: new Map([['tuya-hps-shadow', 'Couloir']]),
    });
    vi.mocked(tuyaClient.fetchBatchFactoryInfos).mockResolvedValue(new Map());
    vi.mocked(tuyaClient.fetchDeviceSpecification).mockResolvedValue({});
    vi.mocked(tuyaClient.fetchTuyaAutomations).mockResolvedValue({ automations: [] });

    await syncTuyaDevices();

    let [row] = await ctx.db.select().from(devices).where(eq(devices.id, 'tuya-hps-shadow'));
    expect(row.lastBatteryPct).toBe(88);
    expect(row.dpConfig?.battery).toEqual({ code: 'battery_percentage', scale: 1 });
    expect(row.lastRawStatus?.some((dp) => dp.code === 'battery_percentage' && dp.value === 88)).toBe(true);

    // Collection picks up updated battery level from Thing Shadow as well
    vi.mocked(tuyaClient.fetchDeviceShadowProperties).mockResolvedValue([
      { code: 'battery_percentage', value: 76 },
    ]);
    await collectTuyaReadingsInDb(ctx.db, [row], new Date());

    [row] = await ctx.db.select().from(devices).where(eq(devices.id, 'tuya-hps-shadow'));
    expect(row.lastBatteryPct).toBe(76);
  });

  it('purges stale Tuya automations when subset remains or list is empty without warning, and preserves them on warning', async () => {
    vi.mocked(tuyaClient.getTuyaConfig).mockReturnValue({
      configured: true,
      accessId: 'id',
      accessSecret: 'sec',
      region: 'eu',
      userUid: 'u1',
      baseUrl: 'https://openapi.tuyaeu.com',
    });

    const mkAuto = (id: string, name: string) => ({
      id,
      homeId: '21337561',
      name,
      ruleType: 'automation' as const,
      enabled: true,
      matchType: 'any' as const,
      effectiveTime: null,
      conditions: [],
      actions: [],
      rawPayload: { id, name },
      syncedAt: new Date().toISOString(),
    });

    // Seed 2 rules (including one simulating previously imported phantom rule)
    vi.mocked(tuyaClient.fetchTuyaAutomations).mockResolvedValueOnce({
      automations: [mkAuto('r-keep', 'Ouvre cloison matin'), mkAuto('r-stale', 'timo_cloud_hub_rule_old')],
    });
    await syncTuyaAutomations();
    expect((await ctx.db.select().from(automations)).map((a) => a.id).sort()).toEqual([
      'r-keep',
      'r-stale',
    ]);

    // Subset returned -> stale rule purged
    vi.mocked(tuyaClient.fetchTuyaAutomations).mockResolvedValueOnce({
      automations: [mkAuto('r-keep', 'Ouvre cloison matin')],
    });
    await syncTuyaAutomations();
    expect((await ctx.db.select().from(automations)).map((a) => a.id)).toEqual(['r-keep']);

    // Empty list WITH warning -> existing rule preserved (API error guard)
    vi.mocked(tuyaClient.fetchTuyaAutomations).mockResolvedValueOnce({
      automations: [],
      warning: 'Transient API error',
    });
    await syncTuyaAutomations();
    expect((await ctx.db.select().from(automations)).map((a) => a.id)).toEqual(['r-keep']);

    // Empty list WITHOUT warning -> all Tuya rules purged
    vi.mocked(tuyaClient.fetchTuyaAutomations).mockResolvedValueOnce({
      automations: [],
    });
    await syncTuyaAutomations();
    expect(await ctx.db.select().from(automations)).toEqual([]);
  });
});
