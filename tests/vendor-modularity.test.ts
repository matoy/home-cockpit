import { describe, expect, it } from 'vitest';
import { extractCoverSummary } from '@/lib/covers-utils';
import { SUPPORTED_LOCALES } from '@/lib/i18n';
import {
  VENDOR_SERVER_PLUGINS,
  getVendorServerPlugin,
  getVendorServerPluginBySlug,
} from '@/lib/services/vendors';
import { extractDaikinSummary, isDaikinHvacDevice } from '@/lib/vendors/daikin-display';
import {
  findDuplicateCandidates,
  mergeDeviceSystems,
  normalizeMatchText,
  tokenSimilarity,
} from '@/lib/vendors/deduplication';
import { buildDeviceVendorSummaryMap } from '@/lib/vendors/device-summaries';
import {
  VENDOR_DISPLAY_EXTRACTORS,
  extractVendorDisplaySummary,
} from '@/lib/vendors/display-registry';
import { extractHomeConnectSummary } from '@/lib/vendors/home-connect-display';
import {
  VENDOR_IDS,
  VENDOR_REGISTRY,
  getVendorBySlug,
  isValidVendorId,
} from '@/lib/vendors/registry';
import { extractSomfyDisplaySummary } from '@/lib/vendors/somfy-display';
import { extractXiaomiSummary } from '@/lib/vendors/xiaomi-display';
import { extractXSenseSummary } from '@/lib/vendors/xsense-display';
import type { DeviceRecord } from '@/types';

describe('vendor modularity & localized display extractors', () => {
  it('maintains 1:1 parity across VENDOR_IDS, VENDOR_REGISTRY, and VENDOR_SERVER_PLUGINS', () => {
    expect(Object.keys(VENDOR_REGISTRY).sort()).toEqual([...VENDOR_IDS].sort());
    expect(Object.keys(VENDOR_SERVER_PLUGINS).sort()).toEqual([...VENDOR_IDS].sort());

    for (const id of VENDOR_IDS) {
      expect(isValidVendorId(id)).toBe(true);
      const meta = VENDOR_REGISTRY[id];
      expect(meta.slug.length).toBeGreaterThan(0);
      expect(getVendorBySlug(meta.slug)?.id).toBe(id);
      expect(getVendorBySlug(id)?.id).toBe(id);

      const plugin = getVendorServerPlugin(id);
      expect(plugin.id).toBe(id);
      expect(getVendorServerPluginBySlug(meta.slug)?.id).toBe(id);
      expect(typeof plugin.syncDevices).toBe('function');
      expect(typeof plugin.isConfigured).toBe('function');
      expect(typeof plugin.getConnectionMode).toBe('function');
    }

    expect(isValidVendorId('nonexistent_vendor')).toBe(false);
    expect(getVendorBySlug('nonexistent-vendor')).toBeNull();
    expect(VENDOR_DISPLAY_EXTRACTORS.daikin).toBeDefined();
    expect(VENDOR_DISPLAY_EXTRACTORS.somfy).toBeDefined();
    expect(VENDOR_DISPLAY_EXTRACTORS.tuya).toBeDefined();
  });

  it('localizes display summaries and cover states cleanly across all 5 languages', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const dk = extractDaikinSummary(
        [
          { code: 'daikin:unitType', value: 'climateControl' },
          { code: 'daikin:onOff', value: 'on' },
          { code: 'daikin:operationMode', value: 'heating' },
        ],
        locale
      );
      expect(dk?.modeLabel.trim().length).toBeGreaterThan(0);

      const hc = extractHomeConnectSummary([{ code: 'operation_state', value: 'Finished' }], locale);
      expect(hc?.operationLabel?.trim().length).toBeGreaterThan(0);

      const mi = extractXiaomiSummary(
        [
          { code: 'xiaomi:unitType', value: 'smokeSensor' },
          { code: 'xiaomi:smokeAlert', value: true },
        ],
        locale
      );
      expect(mi?.isAlert).toBe(true);
      expect(mi?.alertLabel?.trim().length).toBeGreaterThan(0);

      const xs = extractXSenseSummary(
        [
          { code: 'xsense:unitType', value: 'smokeCoDetector' },
          { code: 'xsense:alarmStatus', value: 'smoke' },
        ],
        locale
      );
      expect(xs?.isAlert).toBe(true);
      expect(xs?.alarmLabel.trim().length).toBeGreaterThan(0);

      const cover = extractCoverSummary(
        {
          name: 'Volet Salon',
          primaryVendor: 'somfy',
          tuyaCategory: 'RollerShutter',
          category: 'other',
          lastRawStatus: [
            { code: 'somfy:uiClass', value: 'RollerShutter' },
            { code: 'core:ClosureState', value: 0 },
          ],
          lastBatteryPct: null,
        },
        locale
      );
      expect(cover?.state).toBe('open');
      expect(cover?.stateLabel.trim().length).toBeGreaterThan(0);
    }

    const daikinDevice: DeviceRecord = {
      id: 'dk_test_1',
      name: 'Living Room Heat Pump',
      customName: null,
      primaryVendor: 'daikin',
      systems: ['daikin'],
      roomId: null,
      category: 'climate',
      tuyaCategory: 'climateControl',
      productName: 'Daikin',
      ipAddress: null,
      macAddress: null,
      isOnline: true,
      isMonitored: true,
      excludeFromTotals: false,
      energyMode: 'add_ele',
      dpConfig: {},
      lastRawStatus: [
        { code: 'daikin:unitType', value: 'climateControl' },
        { code: 'daikin:onOff', value: 'on' },
        { code: 'daikin:operationMode', value: 'cooling' },
      ],
      lastSeenAt: null,
      lastPowerW: null,
      lastVoltageV: null,
      lastAddEleKwh: null,
      lastTempC: 21,
      lastHumidityPct: 50,
      lastBatteryPct: null,
      lastContactOpen: null,
    };

    const summaryEn = extractVendorDisplaySummary(daikinDevice, 'en');
    expect(summaryEn?.badgeText).toContain('Cooling');

    const somfySummary = extractSomfyDisplaySummary(
      {
        name: 'Roller Shutter Patio',
        primaryVendor: 'somfy',
        category: 'other',
        tuyaCategory: 'RollerShutter',
        lastRawStatus: [
          { code: 'somfy:uiClass', value: 'RollerShutter' },
          { code: 'core:ClosureState', value: 100 },
        ],
        lastBatteryPct: null,
      },
      'es'
    );
    expect(somfySummary?.cover?.state).toBe('closed');
  });

  it('covers Home Connect & Daikin display extractors, display registry, and summary map', () => {
    const makeDevice = (overrides: Partial<DeviceRecord> = {}): DeviceRecord => ({
      id: 'dev_1',
      name: 'Test Device',
      customName: null,
      primaryVendor: 'tuya',
      systems: ['tuya'],
      roomId: 1,
      category: 'other',
      tuyaCategory: null,
      productName: null,
      ipAddress: null,
      macAddress: null,
      isOnline: true,
      isMonitored: true,
      excludeFromTotals: false,
      energyMode: 'hybrid',
      dpConfig: {},
      lastRawStatus: [],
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

    expect(extractHomeConnectSummary(null)).toBeNull();
    expect(extractHomeConnectSummary([{ code: 'unrelated', value: 1 }])).toBeNull();

    for (const [opState, powerState, expectedTone] of [
      ['Run', 'On', 'cyan'],
      ['DelayedStart', 'On', 'cyan'],
      ['Pause', 'On', 'amber'],
      ['Finished', 'On', 'emerald'],
      ['Ready', 'On', 'slate'],
      ['ActionRequired', 'On', 'amber'],
      ['Aborting', 'On', 'amber'],
      ['Error', 'On', 'rose'],
      ['Inactive', 'Off', 'slate'],
      ['Inactive', 'On', 'slate'],
      [undefined, 'Standby', 'slate'],
      [undefined, 'On', 'cyan'],
      [undefined, 'Off', 'slate'],
    ] as const) {
      const summary = extractHomeConnectSummary(
        [
          { code: 'appliance_type', value: 'Oven' },
          ...(opState ? [{ code: 'operation_state', value: opState }] : []),
          { code: 'power_state', value: powerState },
          { code: 'active_program', value: 'Hot Air' },
          { code: 'program_progress', value: 50 },
          { code: 'remaining_seconds', value: 3900 },
          { code: 'cavity_temp_c', value: 180 },
          { code: 'fridge_temp_c', value: 4 },
          { code: 'freezer_temp_c', value: -18 },
          { code: 'door_state', value: 'Open' },
        ],
        'en'
      );
      expect(summary?.operationTone).toBe(expectedTone);
      expect(summary?.doorOpen).toBe(true);
    }

    const dkDev = makeDevice({
      id: 'dk1',
      primaryVendor: 'daikin',
      lastRawStatus: [
        { code: 'daikin:unitType', value: 'climateControl' },
        { code: 'daikin:onOff', value: 'on' },
        { code: 'daikin:operationMode', value: 'heating' },
        { code: 'daikin:targetTempC', value: 21 },
        { code: 'daikin:outdoorTempC', value: 7 },
        { code: 'daikin:fanSpeed', value: 'fixed' },
        { code: 'daikin:fanStep', value: 3 },
        { code: 'daikin:swingVertical', value: 'swing' },
        { code: 'daikin:swingHorizontal', value: 'stop' },
        { code: 'daikin:econo', value: true },
        { code: 'daikin:powerful', value: true },
        { code: 'daikin:streamer', value: true },
        { code: 'daikin:todayKwh', value: 4.2 },
      ],
    });
    expect(isDaikinHvacDevice(dkDev)).toBe(true);
    expect(extractDaikinSummary(dkDev.lastRawStatus, 'en')?.swingLabel).toBe('V:swing');
    expect(extractDaikinSummary([{ code: 'daikin:fanSpeed', value: 'quiet' }], 'fr')?.fanLabel).toBe(
      'Silence'
    );
    expect(extractDaikinSummary([{ code: 'daikin:fanSpeed', value: 'auto' }], 'fr')?.fanLabel).toBe(
      'Ventil. Auto'
    );
    expect(
      extractDaikinSummary(
        [
          { code: 'daikin:operationMode', value: 'dry' },
          { code: 'daikin:onOff', value: 'on' },
        ],
        'en'
      )?.modeTone
    ).toBe('teal');

    const hcDev = makeDevice({
      id: 'hc1',
      primaryVendor: 'home_connect',
      lastRawStatus: [
        { code: 'appliance_type', value: 'Dishwasher' },
        { code: 'operation_state', value: 'Run' },
        { code: 'active_program', value: 'Eco 50°' },
      ],
    });
    const sfDev = makeDevice({
      id: 'sf1',
      primaryVendor: 'somfy',
      tuyaCategory: 'RollerShutter',
      lastRawStatus: [
        { code: 'somfy:uiClass', value: 'RollerShutter' },
        { code: 'core:ClosureState', value: 30 },
        { code: 'core:RSSILevelState', value: 85 },
      ],
    });
    const xsDev = makeDevice({
      id: 'xs1',
      primaryVendor: 'xsense',
      lastRawStatus: [
        { code: 'xsense:unitType', value: 'smokeCoDetector' },
        { code: 'xsense:alarmStatus', value: 'smoke' },
      ],
    });
    const miDev = makeDevice({
      id: 'mi1',
      primaryVendor: 'xiaomi',
      lastRawStatus: [
        { code: 'xiaomi:unitType', value: 'waterLeakSensor' },
        { code: 'xiaomi:waterLeak', value: true },
      ],
    });

    const tuyaMotionDev = makeDevice({
      id: 'ty_hps_1',
      primaryVendor: 'tuya',
      category: 'motion',
      tuyaCategory: 'hps',
      dpConfig: { motion: { code: 'presence_state', scale: 1 } },
      lastRawStatus: [
        { code: 'presence_state', value: 'presence' },
        { code: 'pir', value: 'none' },
        { code: 'target_dis_closest', value: 180 },
      ],
    });

    expect(extractVendorDisplaySummary(dkDev, 'en')?.vendor).toBe('daikin');
    expect(extractVendorDisplaySummary(hcDev, 'en')?.vendor).toBe('home_connect');
    expect(extractVendorDisplaySummary(sfDev, 'en')?.vendor).toBe('somfy');
    expect(extractVendorDisplaySummary(xsDev, 'en')?.vendor).toBe('xsense');
    expect(extractVendorDisplaySummary(miDev, 'en')?.vendor).toBe('xiaomi');
    expect(extractVendorDisplaySummary(tuyaMotionDev, 'en')).toMatchObject({
      vendor: 'tuya',
      tone: 'sky',
      isAlert: false,
    });
    expect(extractVendorDisplaySummary(tuyaMotionDev, 'en')?.detailLine).toContain('mmWave');
    expect(extractVendorDisplaySummary(tuyaMotionDev, 'en')?.badgeText).toContain('Presence');
    expect(extractVendorDisplaySummary(makeDevice(), 'en')).toBeNull();

    const map = buildDeviceVendorSummaryMap([dkDev, hcDev, sfDev, xsDev, miDev], 'fr');
    expect(map.size).toBe(5);
  });

  it('covers cross-vendor deduplication matching and system merging', () => {
    expect(normalizeMatchText('Éclairage Salon!')).toBe('eclairage salon');
    expect(tokenSimilarity('', 'test')).toBe(0);
    expect(tokenSimilarity('Lampe de Salon', 'Lampe Salon')).toBeGreaterThanOrEqual(0.8);
    expect(mergeDeviceSystems(['tuya'], 'google_home', 'tuya')).toContain('google_home');

    const rooms = [
      {
        id: 1,
        name: 'Salon',
        icon: 'Sofa',
        color: '#3b82f6',
        targetTempMin: 19,
        targetTempMax: 22,
        targetHumidityMin: 40,
        targetHumidityMax: 60,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 2,
        name: 'Cuisine',
        icon: 'Utensils',
        color: '#10b981',
        targetTempMin: 19,
        targetTempMax: 22,
        targetHumidityMin: 40,
        targetHumidityMax: 60,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ];
    const mk = (overrides: Partial<DeviceRecord> & { id: string; name: string }): DeviceRecord => ({
      customName: null,
      primaryVendor: 'tuya',
      systems: ['tuya'],
      roomId: 1,
      category: 'other',
      tuyaCategory: null,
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
    const devices = [
      mk({ id: 't1', name: 'Prise Salon', roomId: 1, primaryVendor: 'tuya', systems: ['tuya'] }),
      mk({ id: 'g1', name: 'Prise Salon', roomId: 1, primaryVendor: 'google_home', systems: ['google_home'] }),
      mk({ id: 't2', name: 'Cafetière', roomId: 2, primaryVendor: 'kasa', systems: ['kasa'] }),
      mk({ id: 'g2', name: 'Cafetière', roomId: 1, primaryVendor: 'google_home', systems: ['google_home'] }),
      mk({ id: 't3', name: 'Lampe Bureau Chaude', roomId: 1, primaryVendor: 'tuya', systems: ['tuya'] }),
      mk({ id: 'g3', name: 'Lampe Bureau Chaude LED', roomId: 2, primaryVendor: 'google_home', systems: ['google_home'] }),
    ];
    const dupes = findDuplicateCandidates(devices, rooms);
    expect(dupes.length).toBeGreaterThanOrEqual(2);
    expect(dupes[0].confidence).toBe('high');
  });
});
