import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

import * as tuyaClient from '@/lib/vendors/tuya-client';
import * as somfyClient from '@/lib/vendors/somfy-client';
import * as kasaClient from '@/lib/vendors/kasa-client';
import * as xsenseClient from '@/lib/vendors/xsense-client';
import { runCollection } from '@/lib/services/collection-service';
import {
  syncRoomsFromTuya,
  syncTuyaAutomations,
  syncTuyaDevices,
} from '@/lib/services/vendors/tuya-sync';
import { syncRoomsFromSomfy, syncSomfyDevices } from '@/lib/services/vendors/somfy-sync';
import { syncKasaDevices, syncRoomsFromKasa } from '@/lib/services/vendors/kasa-sync';
import { syncXSenseDevices } from '@/lib/services/vendors/xsense-sync';
import { setDbForTesting } from '@/db';

function stubAllVendorMocksConfigured() {
  vi.mocked(tuyaClient.getTuyaConfig).mockReturnValue({
    configured: true,
    accessId: 'id',
    accessSecret: 'sec',
    region: 'eu',
    userUid: 'u1',
    baseUrl: 'https://openapi.tuyaeu.com',
  });
  vi.mocked(tuyaClient.fetchTuyaDevices).mockResolvedValue([
    { id: 'tuya_1', name: 'Prise Salon', category: 'cz', online: true },
    { id: 'tuya_2', name: 'Porte Salon', category: 'mcs', online: true },
  ]);
  vi.mocked(tuyaClient.fetchBatchStatuses).mockResolvedValue(
    new Map([
      ['tuya_1', [{ code: 'cur_power', value: 1000 }]],
      ['tuya_2', [{ code: 'doorcontact_state', value: true }, { code: 'battery_percentage', value: 85 }]],
    ])
  );
  vi.mocked(tuyaClient.fetchTuyaRoomMapping).mockResolvedValue({
    roomNames: ['Salon'],
    deviceRoomMap: new Map([['tuya_1', 'Salon']]),
  });
  vi.mocked(tuyaClient.fetchBatchFactoryInfos).mockResolvedValue(new Map());
  vi.mocked(tuyaClient.fetchDeviceSpecification).mockResolvedValue({});
  vi.mocked(tuyaClient.fetchTuyaAutomations).mockResolvedValue({ automations: [] });
  vi.mocked(tuyaClient.fetchTuyaDeviceReportLogs).mockResolvedValue([
    { code: 'doorcontact_state', value: false, eventTimeMs: Date.now() - 60_000 },
  ]);
  vi.mocked(tuyaClient.fetchTuyaDeviceLogs).mockResolvedValue([]);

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
          model: 'RollerShutter',
          deviceType: 'RollerShutter',
          category: 'other',
          isOnline: true,
          tempC: null,
          humidityPct: null,
          batteryPct: 80,
          contactOpen: null,
          powerW: null,
          rawTraits: [{ code: 'core:ClosureState', value: 50 }],
        },
      ],
    },
    sessionCookie: 'JSESSIONID=1',
    sessionRenewed: true,
    region: 'eu',
    baseUrl: 'https://ha101-1.overkiz.com',
  });
  vi.mocked(somfyClient.fetchSomfyHistoryExecutions).mockResolvedValue([]);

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
        externalId: 'kasa-1',
        name: 'Prise Bureau',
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
        powerW: 90,
        voltageV: 230,
        addEleKwh: 3.1,
        rawTraits: [],
      },
    ],
    sessionToken: 'tok',
    cloudUrl: 'https://eu-wap.tplinkcloud.com',
  });

  vi.mocked(xsenseClient.getXSenseConfig).mockReturnValue({
    configured: true,
    email: 'u@example.com',
    password: 'pw',
    refreshToken: null,
    apiUrl: 'https://api.x-sense-iot.com',
  });
  vi.mocked(xsenseClient.fetchXSenseInventoryWithSession).mockResolvedValue({
    inventory: {
      roomNames: ['Couloir'],
      devices: [
        {
          externalId: 'xs-1',
          name: 'Fumée Couloir',
          roomName: 'Couloir',
          manufacturer: 'X-Sense',
          model: 'XS01',
          deviceType: 'smokeCoDetector',
          category: 'other',
          isOnline: true,
          tempC: null,
          humidityPct: null,
          batteryPct: 95,
          contactOpen: null,
          powerW: null,
          rawTraits: [],
        },
      ],
    },
    houseIds: ['h1'],
    session: {
      idToken: 'id',
      accessToken: 'at',
      refreshToken: 'rt',
      expiresAtMs: Date.now() + 3600_000,
    },
    sessionRenewed: true,
  });
  vi.mocked(xsenseClient.fetchXSenseEventHistory).mockResolvedValue([]);
}

describe('collection-service & demo-store live vendor sync branches', () => {
  let ctx: PgliteTestContext;

  beforeEach(() => {
    vi.clearAllMocks();
    (globalThis as Record<string, unknown>).__tuyaDemoState = undefined;
    stubAllVendorMocksConfigured();
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    if (ctx) {
      await ctx.close();
      ctx = undefined as unknown as PgliteTestContext;
    }
  });

  it('runs demo-mode configured sync branches for tuya, somfy, kasa, xsense & live-tuya collection', async () => {
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('APP_PASSWORD', 'test-password');
    setDbForTesting(null);

    expect((await syncTuyaDevices()).mode).toBe('demo');
    expect((await syncTuyaDevices()).newCount).toBe(0);
    expect((await syncTuyaAutomations()).mode).toBe('demo');
    expect((await syncRoomsFromTuya()).mode).toBe('demo');

    expect((await syncSomfyDevices()).mode).toBe('demo');
    expect((await syncSomfyDevices()).newCount).toBe(0);
    expect((await syncRoomsFromSomfy()).mode).toBe('demo');

    expect((await syncKasaDevices()).mode).toBe('demo');
    expect((await syncKasaDevices()).newCount).toBe(0);
    expect((await syncRoomsFromKasa()).mode).toBe('demo');

    expect((await syncXSenseDevices()).mode).toBe('demo');
    expect((await syncXSenseDevices()).newCount).toBe(0);

    const demoColl = await runCollection('manual');
    expect(demoColl.status).toBe('success');
    expect(demoColl.readingsInserted).toBeGreaterThanOrEqual(2);
  });

  it('runs full live DB collection orchestration (with Tuya + secondary vendors & retention)', async () => {
    ctx = await createPgliteTestContext();

    const log1 = await runCollection('schedule');
    expect(log1.status).toBe('success');

    // Run secondary-only path when Tuya is unconfigured
    vi.mocked(tuyaClient.getTuyaConfig).mockReturnValue({
      configured: false,
      accessId: '',
      accessSecret: '',
      region: 'eu',
      userUid: '',
      baseUrl: 'https://openapi.tuyaeu.com',
    });
    const log2 = await runCollection('schedule');
    expect(log2.status).toBe('success');

    // Error path when Tuya IS configured and fetchTuyaDevices / token throws
    vi.mocked(tuyaClient.getTuyaConfig).mockReturnValue({
      configured: true,
      accessId: 'id',
      accessSecret: 'sec',
      region: 'eu',
      userUid: 'u',
      baseUrl: 'https://openapi.tuyaeu.com',
    });
    vi.mocked(tuyaClient.fetchTuyaDevices).mockRejectedValueOnce(new Error('tuya down'));
    vi.mocked(tuyaClient.fetchBatchStatuses).mockRejectedValueOnce(new Error('tuya batch down'));
    const logErr = await runCollection('manual');
    expect(logErr.status).toBe('error');
    expect(logErr.errorMessage).toMatch(/tuya/i);

    // Secondary-only error path when sole active vendor throws (with empty devices)
    vi.mocked(tuyaClient.getTuyaConfig).mockReturnValue({
      configured: false,
      accessId: '',
      accessSecret: '',
      region: 'eu',
      userUid: '',
      baseUrl: 'https://openapi.tuyaeu.com',
    });
    vi.mocked(kasaClient.getKasaConfig).mockReturnValue({
      configured: true,
      email: 'k@example.com',
      password: 'pw',
      region: 'eu',
      cloudUrl: 'https://eu-wap.tplinkcloud.com',
      explicitCloudUrl: false,
      terminalUuid: '00000000-0000-4000-8000-000000000001',
    });
    vi.mocked(somfyClient.getSomfyConfig).mockReturnValue({
      configured: false,
      email: '',
      password: '',
      region: 'eu',
      baseUrl: 'https://ha101-1.overkiz.com',
      gatewayIp: null,
      gatewayMac: null,
    });
    vi.mocked(xsenseClient.getXSenseConfig).mockReturnValue({
      configured: false,
      email: '',
      password: '',
      refreshToken: null,
      apiUrl: 'https://api.x-sense-iot.com',
    });
    vi.mocked(kasaClient.fetchKasaInventory).mockRejectedValueOnce(new Error('kasa offline'));
    const secErr = await runCollection('manual');
    expect(secErr.status).toBe('success');
  });
});
