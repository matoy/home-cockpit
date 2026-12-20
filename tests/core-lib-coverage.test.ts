import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cn,
  formatTimeShort,
  normalizeSearchText,
  toBool,
  toFiniteNumber,
  toStr,
} from '@/lib/utils';
import {
  formatDateTime,
  formatNumber,
  getIntlLocale,
  interpolateTranslation,
  loadDictionaryClient,
} from '@/lib/i18n/client';
import { extractHomeConnectSummary } from '@/lib/vendors/home-connect-display';
import { extractDaikinSummary, isDaikinHvacDevice } from '@/lib/vendors/daikin-display';
import { extractVendorDisplaySummary } from '@/lib/vendors/display-registry';
import { buildDeviceVendorSummaryMap } from '@/lib/vendors/device-summaries';
import { extractCoverSummary, isSomfyCoverUiClass } from '@/lib/covers-utils';
import { runPostCollectionAlerting } from '@/lib/alerting';
import { getDemoState } from '@/lib/demo-store';
import { fetchXSenseInventoryWithSession } from '@/lib/vendors/xsense-client';
import type { DeviceRecord } from '@/types';

function makeDevice(overrides: Partial<DeviceRecord> = {}): DeviceRecord {
  return {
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
    lastSeenAt: new Date().toISOString(),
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

describe('core-lib coverage: utils, i18n client, vendor displays, covers, alerting & SRP', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('covers src/lib/utils.ts helpers thoroughly', () => {
    expect(cn('p-2', 'p-4', false && 'hidden')).toBe('p-4');
    expect(toFiniteNumber('12.5')).toBe(12.5);
    expect(toFiniteNumber('nope')).toBeNull();
    expect(toStr(42)).toBe('42');
    expect(toStr('  hi  ')).toBe('hi');
    expect(toStr('   ')).toBeNull();
    expect(toBool(1)).toBe(true);
    expect(toBool(0)).toBe(false);
    expect(toBool('yes')).toBe(true);
    expect(toBool('no')).toBe(false);
    expect(toBool('maybe')).toBeNull();
    expect(normalizeSearchText('Énergie & Coûts')).toBe('energie & couts');
    expect(formatTimeShort(null)).toBe('—');
    expect(formatTimeShort('not-a-date')).toBe('—');
    expect(formatTimeShort('2026-11-20T14:30:00.000Z', 'fr-FR')).toMatch(/\d{2}:\d{2}/);
  });

  it('covers src/lib/i18n/client.ts formatters and dynamic dictionary loaders', async () => {
    expect(getIntlLocale('fr')).toBe('fr-FR');
    expect(interpolateTranslation('Hello {name} {missing}', { name: 'Ana' })).toBe(
      'Hello Ana {missing}'
    );
    expect(interpolateTranslation('Plain')).toBe('Plain');
    expect(formatDateTime('fr', null)).toBe('—');
    expect(formatDateTime('fr', 'bad-date')).toBe('bad-date');
    expect(formatDateTime('fr', new Date('2026-11-20T12:00:00Z'))).toContain('2026');
    expect(formatNumber('fr', Number.NaN)).toBe('—');
    expect(formatNumber('en', 1234.5)).toContain('1,234');

    for (const loc of ['fr', 'en', 'es', 'de', 'it'] as const) {
      const dict = await loadDictionaryClient(loc);
      expect(Object.keys(dict).length).toBeGreaterThan(100);
    }
  });

  it('covers home-connect-display, daikin-display, display-registry, and device-summaries', () => {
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
      extractDaikinSummary([{ code: 'daikin:operationMode', value: 'dry' }, { code: 'daikin:onOff', value: 'on' }], 'en')
        ?.modeTone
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

    expect(extractVendorDisplaySummary(dkDev, 'en')?.vendor).toBe('daikin');
    expect(extractVendorDisplaySummary(hcDev, 'en')?.vendor).toBe('home_connect');
    expect(extractVendorDisplaySummary(sfDev, 'en')?.vendor).toBe('somfy');
    expect(extractVendorDisplaySummary(xsDev, 'en')?.vendor).toBe('xsense');
    expect(extractVendorDisplaySummary(miDev, 'en')?.vendor).toBe('xiaomi');
    expect(extractVendorDisplaySummary(makeDevice(), 'en')).toBeNull();

    const map = buildDeviceVendorSummaryMap([dkDev, hcDev, sfDev, xsDev, miDev], 'fr');
    expect(map.size).toBe(5);
  });

  it('covers covers-utils across Somfy UI classes, batteries, and Tuya cover states', () => {
    expect(isSomfyCoverUiClass('Pergola')).toBe(true);
    expect(isSomfyCoverUiClass('TemperatureSensor')).toBe(false);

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
        makeDevice({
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
      makeDevice({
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
      makeDevice({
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
  });

  it('runs post-collection alerting in Demo Mode with webhook dispatch', async () => {
    (globalThis as Record<string, unknown>).__tuyaDemoState = undefined;
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('ALERT_WEBHOOK_URL', 'https://hooks.example.test/alert');
    vi.stubEnv('ALERT_LOW_BATTERY_PCT', '50');
    const state = getDemoState();
    state.devices[0].lastBatteryPct = 10;
    state.devices[0].isMonitored = true;

    const fetchMock = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const res = await runPostCollectionAlerting(null, new Date());
    expect(res.sent).toBeGreaterThanOrEqual(1);
    expect(fetchMock).toHaveBeenCalled();
  });

  it('covers X-Sense Cognito SRP login flow end-to-end with mocked Cognito endpoints', async () => {
    vi.stubEnv('XSENSE_EMAIL', 'srp@example.com');
    vi.stubEnv('XSENSE_PASSWORD', 'srp-password');
    vi.stubEnv('XSENSE_REFRESH_TOKEN', '');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const target = new Headers(init?.headers).get('X-Amz-Target') ?? '';
        if (url.includes('cognito-idp') && target.endsWith('InitiateAuth')) {
          return new Response(
            JSON.stringify({
              ChallengeName: 'PASSWORD_VERIFIER',
              ChallengeParameters: {
                SRP_B: '04',
                SALT: 'abcd1234',
                SECRET_BLOCK: Buffer.from('secret-block').toString('base64'),
                USERNAME: 'user-uuid',
                USER_ID_FOR_SRP: 'srp@example.com',
              },
            }),
            { status: 200 }
          );
        }
        if (url.includes('cognito-idp') && target.endsWith('RespondToAuthChallenge')) {
          return new Response(
            JSON.stringify({
              AuthenticationResult: {
                IdToken: 'id-srp',
                AccessToken: 'at-srp',
                RefreshToken: 'rt-srp',
                ExpiresIn: 3600,
              },
            }),
            { status: 200 }
          );
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as { bizCode?: string };
        if (body.bizCode === '101001') {
          return new Response(
            JSON.stringify({
              reCode: 200,
              reData: {
                cgtRegion: 'us-east-1',
                userPoolId: 'us-east-1_testpool',
                clientId: 'cid-srp',
                clientSecret: Buffer.from('1234SRPSECRET!', 'utf8').toString('base64'),
              },
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ reCode: 200, reData: { houses: [] } }), {
          status: 200,
        });
      })
    );

    const res = await fetchXSenseInventoryWithSession(null);
    expect(res.session.accessToken).toBe('at-srp');
    expect(res.sessionRenewed).toBe(true);
  });
});
