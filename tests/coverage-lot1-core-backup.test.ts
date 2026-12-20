import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setDbForTesting, type AppDatabase } from '@/db';
import * as schema from '@/db/schema';
import { buildDashboardPayload } from '@/lib/aggregator';
import { buildAutomationsPayload } from '@/lib/aggregator/automations-aggregator';
import { bulkToggleDeviceSystemTag } from '@/lib/services/device-links-service';
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  computeBackupDataSha256,
  type BackupArchiveV1,
} from '@/lib/backup-parser';
import { importBackupArchive } from '@/lib/backup-service';
import {
  doesCoverCountInBadge,
  extractCoverSummary,
  formatCoverCompactSummary,
  isSomfyCoverUiClass,
} from '@/lib/covers-utils';
import {
  buildClimateStatsCsv,
  buildDeviceEventsCsv,
  buildEnergyTimeSeriesCsv,
  escapeCsvCell,
  triggerCsvDownload,
} from '@/lib/csv-export';
import {
  buildLocalDate,
  formatCompactRangeLabel,
  formatDurationBadge,
  parseLocalYmd,
  shiftCustomRange,
} from '@/lib/date-range-utils';
import { computeHomeHealth } from '@/lib/home-health';
import { ensureSchemaInitialized, getEnvStatus, inferRoomStyle, resetSchemaInitCache, resetSeedCheckCache } from '@/lib/services/shared';
import { extractDaikinSummary, isDaikinHvacDevice } from '@/lib/vendors/daikin-display';
import { findDuplicateCandidates, mergeDeviceSystems, normalizeMatchText, tokenSimilarity } from '@/lib/vendors/deduplication';
import type {
  DashboardPayload,
  DeviceRecord,
  EnvStatus,
  MeterReadingRecord,
  MetricReadingRecord,
  RoomRecord,
  TariffPeriodRecord,
} from '@/types';

const BASE_ENV: EnvStatus = {
  mode: 'live',
  databaseConfigured: true,
  tuyaConfigured: true,
  tuyaRegion: 'eu',
  tuyaUserUidConfigured: true,
  googleHomeApiEnabled: false,
  googleHomeConfigured: false,
  googleHomeMode: 'mcp',
  googleHomeConnected: false,
  googleSdmProjectConfigured: false,
  kasaConfigured: false,
  kasaRegion: 'eu',
  homeConnectConfigured: false,
  homeConnectEnv: 'prod',
  homeConnectConnected: false,
  somfyConfigured: false,
  somfyRegion: 'eu',
  daikinConfigured: true,
  daikinConnected: true,
  xsenseConfigured: false,
  xiaomiConfigured: false,
  xiaomiRegion: 'de',
  xiaomiConnected: false,
  appPasswordConfigured: false,
  oidcConfigured: false,
  oidcProviderName: null,
  scheduleSecretConfigured: false,
};

function makeRoom(id: number, name: string, overrides: Partial<RoomRecord> = {}): RoomRecord {
  return {
    id,
    name,
    icon: 'Home',
    color: '#6366f1',
    targetTempMin: 19,
    targetTempMax: 22,
    targetHumidityMin: 40,
    targetHumidityMax: 60,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeDevice(overrides: Partial<DeviceRecord> & { id: string; name: string }): DeviceRecord {
  return {
    customName: null,
    primaryVendor: 'tuya',
    systems: ['tuya'],
    roomId: 1,
    category: 'hybrid',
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
  };
}

function makeArchive(data: BackupArchiveV1['data']): Buffer {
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
}

describe('Lot 1 coverage: aggregator, covers, daikin display, csv, date-range, health & backup import', () => {
  afterEach(() => {
    setDbForTesting(null);
    resetSchemaInitCache();
    resetSeedCheckCache();
    (globalThis as Record<string, unknown>).__tuyaDemoState = undefined;
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('covers all comfort tones and Linky daily_kwh HP/HC/BASE weighting in buildDashboardPayload', () => {
    const now = new Date('2026-12-20T18:00:00.000Z');
    const rooms = [
      makeRoom(1, 'Salon'),
      makeRoom(2, 'Cave'),
      makeRoom(3, 'Combles'),
      makeRoom(4, 'Bureau'),
      makeRoom(5, 'Salle d eau'),
      makeRoom(6, 'Garage'),
    ];
    const devices = [
      makeDevice({ id: 'd_opt', name: 'Opt', roomId: 1, category: 'climate', lastTempC: 20, lastHumidityPct: 50 }),
      makeDevice({ id: 'd_cold', name: 'Cold', roomId: 2, category: 'climate', lastTempC: 15, lastHumidityPct: 50 }),
      makeDevice({ id: 'd_hot', name: 'Hot', roomId: 3, category: 'climate', lastTempC: 26, lastHumidityPct: 50 }),
      makeDevice({ id: 'd_dry', name: 'Dry', roomId: 4, category: 'climate', lastTempC: 20, lastHumidityPct: 25 }),
      makeDevice({ id: 'd_hum', name: 'Hum', roomId: 5, category: 'climate', lastTempC: 20, lastHumidityPct: 78 }),
      makeDevice({ id: 'd_pwr', name: 'Prise', roomId: 1, category: 'power', lastPowerW: 150 }),
    ];

    const hphcTariff: TariffPeriodRecord = {
      id: 1,
      label: 'HP/HC',
      startDate: '2026-01-01',
      endDate: null,
      mode: 'HP_HC',
      baseRateEur: null,
      hpRateEur: 0.25,
      hcRateEur: 0.15,
      hcSlots: [{ start: '22:00', end: '06:00' }],
      tempoConfig: null,
      monthlySubscriptionEur: 15,
      vatRatePct: 20,
      subscriptionVatRatePct: 5.5,
      exciseRateEur: 0,
      contributions: [{ id: 'accise', name: 'Accise', kind: 'per_kwh', amountHtEur: 0.02, vatRatePct: 20 }],
      createdAt: '2026-01-01T00:00:00.000Z',
    };

    const readings: MetricReadingRecord[] = [
      // Room 1 HP & HC readings on 2026-12-10 so dayPeriodMixByDate triggers HP/HC weighting for daily_kwh
      {
        id: 1,
        deviceId: 'd_pwr',
        roomId: 1,
        recordedAt: '2026-12-10T11:00:00.000Z',
        powerW: 200,
        voltageV: 230,
        energyKwh: 1.2,
        energySource: 'integration',
        tempC: null,
        humidityPct: null,
        contactOpen: null,
      },
      {
        id: 2,
        deviceId: 'd_pwr',
        roomId: 1,
        recordedAt: '2026-12-10T01:00:00.000Z',
        powerW: 100,
        voltageV: 230,
        energyKwh: 0.8,
        energySource: 'integration',
        tempC: null,
        humidityPct: null,
        contactOpen: null,
      },
      // Previous period reading to exercise prevPeriod comparison
      {
        id: 3,
        deviceId: 'd_pwr',
        roomId: 1,
        recordedAt: '2026-11-10T11:00:00.000Z',
        powerW: 150,
        voltageV: 230,
        energyKwh: 0.6,
        energySource: 'integration',
        tempC: null,
        humidityPct: null,
        contactOpen: null,
      },
      // Only temp reading (humidity null)
      {
        id: 4,
        deviceId: 'd_opt',
        roomId: 1,
        recordedAt: '2026-12-19T12:00:00.000Z',
        powerW: null,
        voltageV: null,
        energyKwh: null,
        energySource: null,
        tempC: 20.5,
        humidityPct: null,
        contactOpen: null,
      },
    ];

    const meterReadings: MeterReadingRecord[] = [
      // daily_kwh on 2026-12-10 with HP/HC mix
      {
        id: 1,
        pointId: '12345678901234',
        granularity: 'daily_kwh',
        recordedAt: '2026-12-10T00:00:00.000Z',
        dateKey: '2026-12-10',
        energyKwh: 8.0,
        powerW: null,
      },
      // daily_kwh on 2026-12-11 without measured mix (hits else branch)
      {
        id: 2,
        pointId: '12345678901234',
        granularity: 'daily_kwh',
        recordedAt: '2026-12-11T00:00:00.000Z',
        dateKey: '2026-12-11',
        energyKwh: 6.5,
        powerW: null,
      },
      // load_curve_30m in HP & HC
      {
        id: 3,
        pointId: '12345678901234',
        granularity: 'load_curve_30m',
        recordedAt: '2026-12-19T12:00:00.000Z',
        dateKey: '2026-12-19',
        energyKwh: 0.7,
        powerW: 1400,
      },
      {
        id: 4,
        pointId: '12345678901234',
        granularity: 'load_curve_30m',
        recordedAt: '2026-12-19T02:00:00.000Z',
        dateKey: '2026-12-19',
        energyKwh: 0.3,
        powerW: 600,
      },
      // Previous period meter reading
      {
        id: 5,
        pointId: '12345678901234',
        granularity: 'daily_kwh',
        recordedAt: '2026-11-10T00:00:00.000Z',
        dateKey: '2026-11-10',
        energyKwh: 5.0,
        powerW: null,
      },
    ];

    const payload = buildDashboardPayload({
      env: BASE_ENV,
      range: '30d',
      selectedRoomId: 'all',
      rooms,
      devices,
      readings,
      meterReadings,
      subscribedPowerKva: 9,
      tariffs: [hphcTariff],
      logs: [],
      now,
    });

    const tonesByName = Object.fromEntries(payload.roomSummaries.map((rs) => [rs.room.name, rs.comfort.label]));
    expect(tonesByName['Salon']).toBe('Optimal');
    expect(tonesByName['Cave']).toBe('Frais');
    expect(tonesByName['Combles']).toBe('Chaud');
    expect(tonesByName['Bureau']).toBe('Air sec');
    expect(tonesByName['Salle d eau']).toBe('Humide');
    expect(tonesByName['Garage']).toBe('Aucun capteur');
    expect(payload.kpis.periodEnergyKwh).toBeGreaterThan(10);
    expect(payload.kpis.hpEnergyKwh).toBeGreaterThan(0);
    expect(payload.kpis.hcEnergyKwh).toBeGreaterThan(0);

    // Also cover BASE tariff fallback for daily_kwh with HP/HC measured mix
    const baseTariff: TariffPeriodRecord = {
      ...hphcTariff,
      id: 2,
      mode: 'BASE',
      baseRateEur: 0.21,
      hpRateEur: null,
      hcRateEur: null,
      hcSlots: [],
    };
    const basePayload = buildDashboardPayload({
      env: BASE_ENV,
      range: '30d',
      selectedRoomId: 'all',
      rooms,
      devices,
      readings,
      meterReadings,
      subscribedPowerKva: 9,
      tariffs: [baseTariff],
      logs: [],
      now,
    });
    expect(basePayload.kpis.baseEnergyKwh).toBeGreaterThan(0);
  });

  it('covers Somfy/Tuya cover heuristics, battery/RSSI, RTS, moving states, and badge inversion', () => {
    expect(isSomfyCoverUiClass('RollerShutter')).toBe(true);
    expect(isSomfyCoverUiClass(null, 'io:RollerShutterIOComponent')).toBe(true);
    expect(isSomfyCoverUiClass('TemperatureSensor')).toBe(false);
    expect(isSomfyCoverUiClass('', '')).toBe(false);

    const somfyAwning = makeDevice({
      id: 'sf_aw',
      name: 'Store',
      primaryVendor: 'somfy',
      systems: ['somfy'],
      lastRawStatus: [
        { code: 'somfy:uiClass', value: 'Awning' },
        { code: 'somfy:controllableName', value: 'io:AwningHorizontalIOComponent' },
        { code: 'somfy:protocol', value: 'io' },
        { code: 'core:DeploymentState', value: 100 },
        { code: 'core:SlateOrientationState', value: 45 },
        { code: 'core:BatteryState', value: 'verylow' },
        { code: 'core:DiscreteRSSILevelState', value: 'good' },
        { code: 'io:LowSpeedState', value: true },
      ],
    });
    const awningSum = extractCoverSummary(somfyAwning, 'en');
    expect(awningSum?.kind).toBe('awning');
    expect(awningSum?.state).toBe('open');
    expect(awningSum?.batteryPct).toBe(5);
    expect(awningSum?.tiltPct).toBe(45);
    expect(awningSum?.isLowSpeed).toBe(true);
    expect(formatCoverCompactSummary(awningSum!)).toContain('Somfy io');

    const somfyBatteryLevels = [
      ['full', 100],
      ['normal', 75],
      ['low', 20],
      ['mystery', null],
    ] as const;
    for (const [lvl, expected] of somfyBatteryLevels) {
      const dev = makeDevice({
        id: `sf_b_${lvl}`,
        name: 'Volet',
        primaryVendor: 'somfy',
        systems: ['somfy'],
        lastRawStatus: [
          { code: 'somfy:uiClass', value: 'RollerShutter' },
          { code: 'somfy:protocol', value: 'RTS' },
          { code: 'core:BatteryState', value: lvl },
          { code: 'core:OpenClosedPartialState', value: 'partial' },
        ],
      });
      expect(extractCoverSummary(dev, 'fr')?.batteryPct).toBe(expected);
      expect(extractCoverSummary(dev, 'fr')?.state).toBe('partial');
    }

    const somfyMoving = makeDevice({
      id: 'sf_mv',
      name: 'Portail',
      primaryVendor: 'somfy',
      systems: ['somfy'],
      lastRawStatus: [
        { code: 'somfy:uiClass', value: 'CustomGate' },
        { code: 'somfy:controllableName', value: 'io:GateOpener' },
        { code: 'core:MovingState', value: true },
        { code: 'core:TargetClosureState', value: 50 },
        { code: 'core:BatteryLevelState', value: 64 },
        { code: 'core:DiscreteRSSILevelState', value: 'custom_rssi' },
      ],
    });
    const mvSum = extractCoverSummary(somfyMoving, 'es');
    expect(mvSum?.moving).toBe(true);
    expect(mvSum?.kind).toBe('gate');
    expect(mvSum?.rssiLevel).toBe('custom_rssi');

    const tuyaVariants = [
      ['Garage Door', [{ code: 'control', value: 'open' }], 'garage', 'open'],
      ['Portail Sud', [{ code: 'control', value: 'close' }], 'gate', 'closed'],
      ['Rideau Salon', [{ code: 'situation_set', value: 'fully_open' }, { code: 'percent_state', value: 100 }], 'curtain', 'open'],
      ['Store Terrasse', [{ code: 'work_state', value: 'opening' }], 'awning', 'unknown'],
      ['Volet Bureau', [{ code: 'work_state', value: 'closing' }, { code: 'percent_control', value: 40 }], 'shutter', 'partial'],
      ['Motor X', [{ code: 'percent_state', value: 0 }], 'shutter', 'open'],
    ] as const;

    for (const [name, status, kind, state] of tuyaVariants) {
      const dev = makeDevice({
        id: `ty_${name}`,
        name,
        tuyaCategory: 'cl',
        lastRawStatus: [...status],
      });
      const s = extractCoverSummary(dev, 'de');
      expect(s?.kind).toBe(kind);
      expect(s?.state).toBe(state);
    }

    expect(doesCoverCountInBadge('open', false)).toBe(true);
    expect(doesCoverCountInBadge('closed', true)).toBe(true);
    expect(doesCoverCountInBadge('open', true)).toBe(false);

    // Cover remaining uiClass fallback labels across locales
    for (const [uiClass, name] of [
      ['CustomBlind', 'blind_screen'],
      ['CustomCurtain', 'curtain_panel'],
      ['CustomWindow', 'window_opener'],
      ['CustomShutter', 'shutter_unit'],
      ['CustomOther', 'motor_other'],
    ] as const) {
      const dev = makeDevice({
        id: `sf_fb_${uiClass}`,
        name,
        primaryVendor: 'somfy',
        systems: ['somfy'],
        lastRawStatus: [
          { code: 'somfy:uiClass', value: uiClass },
          { code: 'somfy:controllableName', value: name },
          { code: 'core:OpenClosedState', value: 'open' },
        ],
      });
      expect(extractCoverSummary(dev, 'it')?.state).toBe('open');
    }
  });

  it('covers Daikin display modes, fan/swing/energy flags, CSV helpers, date-range & health edge cases', () => {
    expect(isDaikinHvacDevice({ primaryVendor: 'tuya', lastRawStatus: [{ code: 'daikin:onOff', value: 'on' }] })).toBe(true);
    expect(isDaikinHvacDevice({ primaryVendor: 'tuya', lastRawStatus: null })).toBe(false);
    expect(extractDaikinSummary([{ code: 'switch_1', value: true }], 'fr')).toBeNull();

    for (const mode of ['heating', 'cooling', 'auto', 'dry', 'fanOnly', 'something_else'] as const) {
      const s = extractDaikinSummary(
        [
          { code: 'daikin:unitType', value: 'domesticHotWaterTank' },
          { code: 'daikin:onOff', value: 'on' },
          { code: 'daikin:operationMode', value: mode },
          { code: 'daikin:fanSpeed', value: mode === 'dry' ? 'quiet' : mode === 'auto' ? 'fixed' : 'custom' },
          { code: 'daikin:fanStep', value: 3 },
          { code: 'daikin:swingVertical', value: 'swing' },
          { code: 'daikin:swingHorizontal', value: 'stop' },
          { code: 'daikin:econo', value: true },
          { code: 'daikin:powerful', value: true },
          { code: 'daikin:streamer', value: true },
          { code: 'daikin:targetTempC', value: 21 },
          { code: 'daikin:outdoorTempC', value: 4 },
          { code: 'daikin:todayKwh', value: 5.5 },
        ],
        mode === 'heating'
          ? 'en'
          : mode === 'cooling'
            ? 'it'
            : mode === 'auto'
              ? 'es'
              : mode === 'dry'
                ? 'de'
                : 'fr'
      );
      expect(s?.isOn).toBe(true);
      expect(s?.swingLabel).toBe('V:swing');
      expect(s?.compactText).toContain('5.5');
    }

    // CSV formula neutralization & download helper
    expect(escapeCsvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(escapeCsvCell(Number.NaN)).toBe('');
    expect(escapeCsvCell('hello,"world"')).toBe('"hello,""world"""');
    const mockLink = { href: '', download: '', click: vi.fn() };
    vi.stubGlobal('window', {});
    vi.stubGlobal('document', {
      createElement: () => mockLink,
      body: { appendChild: vi.fn(), removeChild: vi.fn() },
    });
    const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
    const revokeUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    triggerCsvDownload('test.csv', 'a,b\n1,2');
    expect(mockLink.click).toHaveBeenCalledTimes(1);
    expect(createUrlSpy).toHaveBeenCalledTimes(1);
    expect(revokeUrlSpy).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();

    const samplePayload = buildDashboardPayload({
      env: BASE_ENV,
      range: '24h',
      selectedRoomId: 'all',
      rooms: [makeRoom(1, 'Salon')],
      devices: [],
      readings: [],
      tariffs: [],
      logs: [],
      now: new Date('2026-12-20T12:00:00.000Z'),
    });
    expect(buildEnergyTimeSeriesCsv(samplePayload)).toContain('Total_kWh');
    expect(buildClimateStatsCsv(samplePayload.roomSummaries)).toContain('Dew_Point_C');
    expect(buildDeviceEventsCsv([])).toContain('Date_ISO');

    // Date-range edge cases
    expect(parseLocalYmd('invalid')).toBeNull();
    expect(parseLocalYmd('2026-13-01')).toBeNull();
    expect(buildLocalDate('2026-02-31', 10, 0)).toBeNull();
    const d1 = new Date(2026, 11, 20, 0, 0, 0);
    const d2 = new Date(2026, 11, 20, 23, 59, 0);
    expect(formatDurationBadge(d1, d2, { d: 'j', h: 'h', m: 'm' })).toBe('1j');
    expect(formatCompactRangeLabel(d1, d2, 'fr-FR')).toBeTruthy();
    const shifted = shiftCustomRange(d1, d2, 1, new Date(2026, 11, 20, 12, 0, 0));
    expect(shifted.to.getHours()).toBe(23);

    // Home health sorting branches (missing lastSeenAt)
    const healthPayload: DashboardPayload = {
      ...samplePayload,
      devices: [
        makeDevice({ id: 'off_a', name: 'A', isOnline: false, lastSeenAt: null, lastBatteryPct: 10 }),
        makeDevice({ id: 'off_b', name: 'B', isOnline: false, lastSeenAt: '2026-12-19T00:00:00.000Z', roomId: 99 }),
        makeDevice({ id: 'off_c', name: 'C', isOnline: false, lastSeenAt: '2026-12-18T00:00:00.000Z' }),
      ],
    };
    const health = computeHomeHealth(healthPayload, 'fr');
    expect(health.offlineDevices.length).toBe(3);
  });

  it('covers Demo & PGlite backup import branches (empty replace, encrypted sessions, collisions, meterReadings)', async () => {
    // 1. Demo mode: replace without metrics + merge with room collisions + unknown mode
    vi.stubEnv('DATABASE_URL', '');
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
      devices: [
        makeDevice({ id: 'bk_dev_1', name: 'Bk Dev 1', roomId: 10 }),
      ],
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

    // 2. Live PGlite: empty replace, full replace with encrypted sessions, merge with duplicates & new rows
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

    // Merge with a colliding room ID (different name) + new collectionLog + new metricReading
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

    // Cover PGlite bulkToggleDeviceSystemTag enable -> disable -> alreadySet branches
    const toggleOn = await bulkToggleDeviceSystemTag({
      deviceIds: ['bk_dev_1'],
      vendor: 'kasa',
      enabled: true,
    });
    expect(toggleOn.updatedCount).toBe(1);
    const toggleOff = await bulkToggleDeviceSystemTag({
      deviceIds: ['bk_dev_1'],
      vendor: 'kasa',
      enabled: false,
    });
    expect(toggleOff.updatedCount).toBe(1);
    const toggleOffAgain = await bulkToggleDeviceSystemTag({
      deviceIds: ['bk_dev_1'],
      vendor: 'kasa',
      enabled: false,
    });
    expect(toggleOffAgain.alreadySetCount).toBe(1);

    await client.close();
  }, 30_000);

  it('covers deduplication, inferRoomStyle & getEnvStatus edge cases', () => {
    expect(normalizeMatchText('Éclairage Salon!')).toBe('eclairage salon');
    expect(tokenSimilarity('', 'test')).toBe(0);
    expect(tokenSimilarity('Lampe de Salon', 'Lampe Salon')).toBeGreaterThanOrEqual(0.8);
    expect(mergeDeviceSystems(['tuya'], 'google_home', 'tuya')).toContain('google_home');

    const rooms = [makeRoom(1, 'Salon'), makeRoom(2, 'Cuisine')];
    const devices = [
      makeDevice({ id: 't1', name: 'Prise Salon', roomId: 1, primaryVendor: 'tuya', systems: ['tuya'] }),
      makeDevice({ id: 'g1', name: 'Prise Salon', roomId: 1, primaryVendor: 'google_home', systems: ['google_home'] }),
      makeDevice({ id: 't2', name: 'Cafetière', roomId: 2, primaryVendor: 'kasa', systems: ['kasa'] }),
      makeDevice({ id: 'g2', name: 'Cafetière', roomId: 1, primaryVendor: 'google_home', systems: ['google_home'] }),
      makeDevice({ id: 't3', name: 'Lampe Bureau Chaude', roomId: 1, primaryVendor: 'tuya', systems: ['tuya'] }),
      makeDevice({ id: 'g3', name: 'Lampe Bureau Chaude LED', roomId: 2, primaryVendor: 'google_home', systems: ['google_home'] }),
    ];
    const dupes = findDuplicateCandidates(devices, rooms);
    expect(dupes.length).toBeGreaterThanOrEqual(2);
    expect(dupes[0].confidence).toBe('high');

    for (const [idx, rName] of [
      'Cuisine',
      'Chambre',
      'Salle de bain',
      'Bureau',
      'Garage',
      'Jardin',
      'Entrée',
      'Buanderie',
      'Salon',
      'Pièce mystère',
    ].entries()) {
      expect(inferRoomStyle(rName, idx).icon).toBeTruthy();
    }

    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('APP_PASSWORD', '');
    vi.stubEnv('AUTH_OIDC_ISSUER', 'https://accounts.google.com');
    vi.stubEnv('AUTH_OIDC_CLIENT_ID', 'cid');
    const env = getEnvStatus();
    expect(env.mode).toBe('demo');
    expect(env.oidcConfigured).toBe(true);

    // Cover automations-aggregator diagnostics & room/system filtering
    const autoPayload = buildAutomationsPayload(
      [
        {
          id: 'r1',
          homeId: 'h1',
          vendor: 'tuya',
          name: 'Alerte Porte',
          ruleType: 'automation',
          enabled: true,
          matchType: 'all',
          effectiveTime: null,
          conditions: [
            {
              category: 'device',
              entityId: 't2',
              entityName: 'Capteur Porte',
              code: 'doorcontact_state',
              operator: '==',
              value: true,
              summary: 'Porte ouverte',
            },
            {
              category: 'device',
              entityId: 'ghost-dev',
              entityName: 'Fantôme',
              code: 'switch',
              operator: '==',
              value: true,
              summary: 'Fantôme',
            },
          ],
          actions: [
            {
              category: 'device',
              entityId: 't1',
              entityName: 'Prise Salon',
              executor: 'dpIssue',
              properties: {},
              summary: 'Allumer',
            },
          ],
          rawPayload: null,
          syncedAt: '2026-12-20T10:00:00.000Z',
        },
        {
          id: 'r2',
          homeId: 'h1',
          vendor: 'tuya',
          name: 'Vide',
          ruleType: 'automation',
          enabled: true,
          matchType: 'any',
          effectiveTime: null,
          conditions: [],
          actions: [],
          rawPayload: null,
          syncedAt: '2026-12-20T10:00:00.000Z',
        },
        {
          id: 'r3',
          homeId: 'h1',
          vendor: 'kasa',
          name: 'Scène OFF',
          ruleType: 'scene',
          enabled: false,
          matchType: 'all',
          effectiveTime: null,
          conditions: [],
          actions: [],
          rawPayload: null,
          syncedAt: '2026-12-20T10:00:00.000Z',
        },
      ],
      [
        makeDevice({ id: 't1', name: 'Prise Salon', roomId: 1, isOnline: false, primaryVendor: 'tuya', systems: ['tuya'] }),
        makeDevice({ id: 't2', name: 'Capteur Porte', roomId: 1, isOnline: true, lastBatteryPct: 12, primaryVendor: 'kasa', systems: ['kasa'] }),
      ],
      rooms,
      1,
      'kasa'
    );
    expect(autoPayload.rules.length).toBe(1);
    expect(autoPayload.rules[0].diagnostics.some((d) => d.kind === 'missing_device')).toBe(true);
    expect(autoPayload.rules[0].diagnostics.some((d) => d.kind === 'offline_dependency')).toBe(true);
    expect(autoPayload.rules[0].diagnostics.some((d) => d.kind === 'low_battery_dependency')).toBe(true);

    const allAutos = buildAutomationsPayload(
      [
        {
          id: 'r2',
          homeId: 'h1',
          vendor: 'tuya',
          name: 'Vide',
          ruleType: 'automation',
          enabled: true,
          matchType: 'any',
          effectiveTime: null,
          conditions: [],
          actions: [],
          rawPayload: null,
          syncedAt: '2026-12-20T10:00:00.000Z',
        },
        {
          id: 'r3',
          homeId: 'h1',
          vendor: 'kasa',
          name: 'Scène OFF',
          ruleType: 'scene',
          enabled: false,
          matchType: 'all',
          effectiveTime: null,
          conditions: [],
          actions: [],
          rawPayload: null,
          syncedAt: '2026-12-20T10:00:00.000Z',
        },
      ],
      [],
      rooms,
      null,
      'all'
    );
    expect(allAutos.rules.some((r) => r.diagnostics.some((d) => d.kind === 'empty_rule'))).toBe(true);
    expect(allAutos.rules.some((r) => r.health === 'disabled')).toBe(true);
  });
});
