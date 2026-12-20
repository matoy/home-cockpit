import { describe, expect, it } from 'vitest';
import {
  doesCoverCountInBadge,
  extractCoverSummary,
  formatCoverCompactSummary,
  isSomfyCoverUiClass,
} from '@/lib/covers-utils';
import type { DeviceRecord } from '@/types';

function makeCoverDevice(overrides: Partial<DeviceRecord> & { id: string; name: string }): DeviceRecord {
  return {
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
  };
}

describe('covers-utils: doesCoverCountInBadge & extractCoverSummary', () => {
  it('counts open and partial covers by default, and closed and partial covers when inverted', () => {
    expect(doesCoverCountInBadge('open')).toBe(true);
    expect(doesCoverCountInBadge('partial')).toBe(true);
    expect(doesCoverCountInBadge('closed')).toBe(false);
    expect(doesCoverCountInBadge('unknown')).toBe(false);

    expect(doesCoverCountInBadge('open', false)).toBe(true);
    expect(doesCoverCountInBadge('closed', false)).toBe(false);

    expect(doesCoverCountInBadge('open', true)).toBe(false);
    expect(doesCoverCountInBadge('partial', true)).toBe(true);
    expect(doesCoverCountInBadge('closed', true)).toBe(true);
    expect(doesCoverCountInBadge('unknown', true)).toBe(false);
  });

  it('extracts Somfy io cover states, RTS unidirectional, and Tuya tubular motors', () => {
    const somfyClosed = extractCoverSummary(
      {
        name: 'Volet Salon',
        primaryVendor: 'somfy',
        tuyaCategory: 'RollerShutter',
        category: 'other',
        lastBatteryPct: null,
        lastRawStatus: [
          { code: 'somfy:uiClass', value: 'RollerShutter' },
          { code: 'somfy:protocol', value: 'io' },
          { code: 'core:ClosureState', value: 100 },
        ],
      },
      'fr'
    );
    expect(somfyClosed?.state).toBe('closed');
    expect(somfyClosed?.openPct).toBe(0);

    const somfyPartial = extractCoverSummary(
      {
        name: 'Volet Chambre',
        primaryVendor: 'somfy',
        tuyaCategory: 'RollerShutter',
        category: 'other',
        lastBatteryPct: null,
        lastRawStatus: [
          { code: 'somfy:uiClass', value: 'RollerShutter' },
          { code: 'somfy:protocol', value: 'io' },
          { code: 'core:ClosureState', value: 45 },
        ],
      },
      'fr'
    );
    expect(somfyPartial?.state).toBe('partial');
    expect(somfyPartial?.openPct).toBe(55);

    const somfyRts = extractCoverSummary(
      {
        name: 'Store RTS',
        primaryVendor: 'somfy',
        tuyaCategory: 'Awning',
        category: 'other',
        lastBatteryPct: null,
        lastRawStatus: [
          { code: 'somfy:uiClass', value: 'Awning' },
          { code: 'somfy:protocol', value: 'RTS' },
        ],
      },
      'fr'
    );
    expect(somfyRts?.state).toBe('unknown');
    expect(somfyRts?.unidirectional).toBe(true);

    const tuyaOpen = extractCoverSummary(
      {
        name: 'Volet Bureau',
        primaryVendor: 'tuya',
        tuyaCategory: 'cl',
        category: 'other',
        lastBatteryPct: null,
        lastRawStatus: [{ code: 'percent_state', value: 0 }],
      },
      'fr'
    );
    expect(tuyaOpen?.state).toBe('open');
    expect(tuyaOpen?.openPct).toBe(100);
  });

  it('covers Somfy/Tuya cover heuristics, battery/RSSI, RTS, moving states, and UI class fallbacks', () => {
    expect(isSomfyCoverUiClass('RollerShutter')).toBe(true);
    expect(isSomfyCoverUiClass('Pergola')).toBe(true);
    expect(isSomfyCoverUiClass(null, 'io:RollerShutterIOComponent')).toBe(true);
    expect(isSomfyCoverUiClass('TemperatureSensor')).toBe(false);
    expect(isSomfyCoverUiClass('', '')).toBe(false);

    const somfyAwning = makeCoverDevice({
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

    for (const [lvl, expected] of [
      ['full', 100],
      ['normal', 75],
      ['low', 20],
      ['mystery', null],
    ] as const) {
      const dev = makeCoverDevice({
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

    const somfyMoving = makeCoverDevice({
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

    for (const [name, status, kind, state] of [
      ['Garage Door', [{ code: 'control', value: 'open' }], 'garage', 'open'],
      ['Portail Sud', [{ code: 'control', value: 'close' }], 'gate', 'closed'],
      ['Rideau Salon', [{ code: 'situation_set', value: 'fully_open' }, { code: 'percent_state', value: 100 }], 'curtain', 'open'],
      ['Store Terrasse', [{ code: 'work_state', value: 'opening' }], 'awning', 'unknown'],
      ['Volet Bureau', [{ code: 'work_state', value: 'closing' }, { code: 'percent_control', value: 40 }], 'shutter', 'partial'],
      ['Motor X', [{ code: 'percent_state', value: 0 }], 'shutter', 'open'],
    ] as const) {
      const dev = makeCoverDevice({
        id: `ty_${name}`,
        name,
        tuyaCategory: 'cl',
        lastRawStatus: [...status],
      });
      const s = extractCoverSummary(dev, 'de');
      expect(s?.kind).toBe(kind);
      expect(s?.state).toBe(state);
    }

    for (const [uiClass, name] of [
      ['CustomBlind', 'blind_screen'],
      ['CustomCurtain', 'curtain_panel'],
      ['CustomWindow', 'window_opener'],
      ['CustomShutter', 'shutter_unit'],
      ['CustomOther', 'motor_other'],
    ] as const) {
      const dev = makeCoverDevice({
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

    for (const uiClass of [
      'Awning',
      'GarageDoor',
      'Gate',
      'Curtain',
      'RoofWindow',
      'ExteriorScreen',
      'SwingingShutter',
    ]) {
      const s = extractCoverSummary(
        makeCoverDevice({
          id: `sf_ui_${uiClass}`,
          name: uiClass,
          primaryVendor: 'somfy',
          tuyaCategory: uiClass,
          lastRawStatus: [
            { code: 'somfy:uiClass', value: uiClass },
            { code: 'core:DeploymentState', value: uiClass === 'Awning' ? 100 : undefined },
            { code: 'core:OpenClosedState', value: 'open' },
            { code: 'core:BatteryState', value: 'full' },
            { code: 'core:DiscreteRSSILevelState', value: 'good' },
          ],
        }),
        'en'
      );
      expect(s).not.toBeNull();
    }

    const rtsCover = extractCoverSummary(
      makeCoverDevice({
        id: 'sf_rts_mv',
        name: 'RTS Cover',
        primaryVendor: 'somfy',
        tuyaCategory: 'RollerShutter',
        lastRawStatus: [
          { code: 'somfy:uiClass', value: 'RollerShutter' },
          { code: 'somfy:protocol', value: 'RTS' },
          { code: 'core:BatteryState', value: 'verylow' },
          { code: 'core:MovingState', value: true },
        ],
      }),
      'fr'
    );
    expect(rtsCover?.unidirectional).toBe(true);
    expect(rtsCover?.batteryPct).toBe(5);

    const tuyaCover = extractCoverSummary(
      makeCoverDevice({
        id: 'ty_terrasse',
        name: 'Store terrasse',
        primaryVendor: 'tuya',
        tuyaCategory: 'cl',
        lastRawStatus: [
          { code: 'percent_state', value: 45 },
          { code: 'work_state', value: 'opening' },
        ],
      }),
      'es'
    );
    expect(tuyaCover?.source).toBe('tuya');
    expect(tuyaCover?.moving).toBe(true);

    // Exercise localized openPct formatters in es, de, it and compact summary with moving/battery/rssi/tilt
    for (const locale of ['es', 'de', 'it'] as const) {
      const partial = extractCoverSummary(
        makeCoverDevice({
          id: `sf_partial_${locale}`,
          name: 'Volet Test',
          primaryVendor: 'somfy',
          tuyaCategory: 'RollerShutter',
          lastRawStatus: [
            { code: 'somfy:uiClass', value: 'RollerShutter' },
            { code: 'somfy:protocol', value: 'io' },
            { code: 'core:ClosureState', value: 60 },
            { code: 'core:SlateOrientationState', value: 30 },
            { code: 'core:MovingState', value: false },
            { code: 'core:BatteryLevelState', value: 42 },
            { code: 'core:DiscreteRSSILevelState', value: 'normal' },
          ],
        }),
        locale
      );
      expect(partial?.state).toBe('partial');
      expect(partial?.stateLabel).toContain('40');
      expect(partial?.batteryPct).toBe(42);
      expect(partial?.tiltPct).toBe(30);
      const compact = formatCoverCompactSummary(partial!);
      expect(compact).toContain('Somfy io');
      expect(compact).toContain('40');
    }
  });
});
