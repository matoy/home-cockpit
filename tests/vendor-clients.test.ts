import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  hasCollectionBudget,
  resolveCollectionDeadlineMs,
} from '@/lib/services/vendors/types';
import {
  autoDetectDpConfig,
  extractMetricsFromStatus,
  formatMacAddress,
} from '@/lib/vendors/tuya-client';
import { extractCodeFromRedirectInput } from '@/lib/vendors/daikin-client';
import { extractDaikinSummary } from '@/lib/vendors/daikin-display';
import { normalizeSomfySetupPayload } from '@/lib/vendors/somfy-client';
import { normalizeXiaomiCloudPayload } from '@/lib/vendors/xiaomi-client';
import { extractXiaomiSummary } from '@/lib/vendors/xiaomi-display';
import { normalizeXSenseInventory } from '@/lib/vendors/xsense-client';
import { extractXSenseSummary } from '@/lib/vendors/xsense-display';

describe('vendor clients deterministic helpers', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  it('formats MAC addresses consistently across raw formats', () => {
    expect(formatMacAddress('aabbccddeeff')).toBe('AA:BB:CC:DD:EE:FF');
    expect(formatMacAddress('aa-bb-cc-11-22-33')).toBe('AA:BB:CC:11:22:33');
    expect(formatMacAddress('   ')).toBeNull();
    expect(formatMacAddress(undefined)).toBeNull();
  });

  it('auto-detects DP config and extracts scaled Tuya telemetry metrics', () => {
    const rawStatus = [
      { code: 'cur_power', value: 1254 },
      { code: 'cur_voltage', value: 2305 },
      { code: 'add_ele', value: 1234 },
      { code: 'va_temperature', value: 215 },
      { code: 'humidity_value', value: 48 },
      { code: 'doorcontact_state', value: true },
    ];

    const detected = autoDetectDpConfig(rawStatus, {}, 'cz');
    expect(detected.category).toBe('hybrid');
    expect(detected.dpConfig.power?.code).toBe('cur_power');
    expect(detected.dpConfig.voltage?.code).toBe('cur_voltage');

    const metrics = extractMetricsFromStatus(rawStatus, detected.dpConfig);
    expect(metrics.powerW).toBeCloseTo(125.4, 2);
    expect(metrics.voltageV).toBeCloseTo(230.5, 2);
    expect(metrics.contactOpen).toBe(true);
  });

  it('extracts authorization code and optional state from Daikin redirect URLs', () => {
    const fromFullUrl = extractCodeFromRedirectInput(
      'https://cockpit.local/api/vendors/daikin/oauth/callback?code=auth_code_123&state=st_abc'
    );
    expect(fromFullUrl).toEqual({ code: 'auth_code_123', state: 'st_abc' });

    const fromRawCode = extractCodeFromRedirectInput('direct_code_xyz');
    expect(fromRawCode).toEqual({ code: 'direct_code_xyz', state: null });

    expect(() => extractCodeFromRedirectInput('   ')).toThrow();
  });

  it('normalizes Somfy Overkiz setup payload including places, roller shutters, and gateway warning', () => {
    const setupRes = normalizeSomfySetupPayload(
      {
        gateways: [{ gatewayId: '1234-5678-9012', alive: true, ip: '192.168.1.40' }],
        rootPlace: {
          oid: 'root',
          label: 'Maison',
          subPlaces: [{ oid: 'place-1', label: 'Salon' }],
        },
        devices: [
          {
            deviceURL: 'io://1234-5678-9012/99001',
            label: 'Volet Salon',
            controllableName: 'io:RollerShutterGenericIOComponent',
            uiClass: 'RollerShutter',
            placeOID: 'place-1',
            available: true,
            enabled: true,
            states: [{ name: 'core:ClosureState', value: 25 }],
          },
          {
            deviceURL: 'internal://1234-5678-9012/pod/0',
            label: 'Pod',
            controllableName: 'internal:PodV2Component',
            uiClass: 'Pod',
          },
        ],
      },
      { gatewayIp: null, gatewayMac: null }
    );

    expect(setupRes.roomNames).toContain('Salon');
    expect(setupRes.devices).toHaveLength(1);
    expect(setupRes.devices[0]?.name).toBe('Volet Salon');
    expect(setupRes.devices[0]?.roomName).toBe('Salon');
    expect(setupRes.warning).toBeUndefined();

    const offlineGatewayRes = normalizeSomfySetupPayload(
      { gateways: [{ gatewayId: 'gw-off', alive: false }], devices: [] },
      { gatewayIp: null, gatewayMac: null }
    );
    expect(offlineGatewayRes.warning).toMatch(/hors ligne/i);
  });

  it('extracts Daikin HVAC summary across languages', () => {
    const rawStatus = [
      { code: 'daikin:unitType', value: 'climateControl' },
      { code: 'daikin:model', value: 'FTXM35R' },
      { code: 'daikin:onOff', value: 'on' },
      { code: 'daikin:operationMode', value: 'heating' },
      { code: 'daikin:roomTempC', value: 20.5 },
      { code: 'daikin:targetTempC', value: 21.5 },
      { code: 'daikin:outdoorTempC', value: 6 },
      { code: 'daikin:fanSpeed', value: 'quiet' },
    ];

    const frSummary = extractDaikinSummary(rawStatus, 'fr');
    expect(frSummary?.isOn).toBe(true);
    expect(frSummary?.operationMode).toBe('heating');
    expect(frSummary?.targetTempC).toBe(21.5);
    expect(frSummary?.model).toBe('FTXM35R');
    expect(frSummary?.fanLabel).toBeTruthy();

    const enSummary = extractDaikinSummary(rawStatus, 'en');
    expect(enSummary?.modeLabel).not.toBe('');
    expect(extractDaikinSummary([{ code: 'cur_power', value: 10 }], 'en')).toBeNull();
  });

  it('normalizes X-Sense inventory and extracts alarm summary', () => {
    const devices = normalizeXSenseInventory({
      houses: [
        {
          houseName: 'Principale',
          rooms: [{ roomId: 'r1', roomName: 'Couloir' }],
          stations: [
            {
              stationId: 'st-01',
              stationName: 'Base SBS50',
              devices: [
                {
                  deviceId: 'xs-dev-01',
                  deviceName: 'Détecteur Fumée',
                  deviceType: 'XS01-M',
                  roomId: 'r1',
                  online: true,
                  batInfo: 90,
                  alarmStatus: false,
                  shadow: { smokeState: 0, rfLevel: 3 },
                },
              ],
            },
          ],
        },
      ],
    });

    expect(devices.length).toBeGreaterThanOrEqual(1);
    const detector = devices.find((d) => d.externalId === 'xs-dev-01');
    expect(detector?.roomName).toBe('Couloir');

    const summary = extractXSenseSummary(
      [
        { code: 'xsense:unitType', value: 'smoke' },
        { code: 'xsense:alarmStatus', value: 'smoke' },
        { code: 'xsense:smokeDetected', value: true },
        { code: 'xsense:coPpm', value: 35 },
      ],
      'en'
    );
    expect(summary?.isAlert).toBe(true);
    expect(summary?.coPpm).toBe(35);
    expect(summary?.compactText).toContain('35 ppm');
    expect(summary?.searchableText).toContain('smoke');
  });

  it('normalizes Xiaomi Cloud inventory and extracts device summary', () => {
    const inv = normalizeXiaomiCloudPayload({
      homesResult: {
        homelist: [{ roomlist: [{ name: 'Buanderie', dids: ['did-leak-1'] }] }],
      },
      devicesResult: {
        device_info: [
          {
            did: 'did-leak-1',
            name: 'Capteur Fuite',
            model: 'lumi.sensor_wleak.aq1',
            isOnline: true,
            props: { temperature: 1950 },
          },
        ],
      },
    });

    expect(inv.roomNames).toContain('Buanderie');
    expect(inv.devices).toHaveLength(1);
    expect(inv.devices[0]?.roomName).toBe('Buanderie');

    const summary = extractXiaomiSummary(
      [
        { code: 'xiaomi:unitType', value: 'waterLeakSensor' },
        { code: 'xiaomi:waterLeak', value: true },
      ],
      'fr'
    );
    expect(summary?.isAlert).toBe(true);
    expect(summary?.unitType).toBe('waterLeakSensor');
    expect(summary?.alertLabel).toBeTruthy();
  });

  it('resolves serverless collection time budgets cleanly', () => {
    vi.stubEnv('COLLECTION_TIME_BUDGET_MS', '30000');
    const started = 1_700_000_000_000;
    const deadline = resolveCollectionDeadlineMs(started);
    expect(deadline).toBe(started + 30_000);

    vi.spyOn(Date, 'now').mockReturnValue(started + 10_000);
    expect(hasCollectionBudget(deadline, 2_000)).toBe(true);

    vi.spyOn(Date, 'now').mockReturnValue(started + 29_000);
    expect(hasCollectionBudget(deadline, 2_000)).toBe(false);
    vi.restoreAllMocks();
  });
});
