import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  KasaCloudError,
  decodeKasaAlias,
  deriveKasaTerminalUuid,
  fetchKasaInventory,
  formatKasaMac,
  getKasaConfig,
  kasaCloudLogin,
  makeKasaDeviceId,
  normalizeKasaDeviceEntry,
  parseKasaEmeterRealtime,
  parseKasaGroupRoomMapping,
} from '@/lib/vendors/kasa-client';
import {
  DaikinApiError,
  buildDaikinAuthorizeUrl,
  exchangeDaikinCodeForTokens,
  extractCodeFromRedirectInput,
  fetchDaikinInventory,
  getDaikinConfig,
  makeDaikinDeviceId,
  normalizeDaikinGatewayDevices,
  refreshDaikinAccessToken,
} from '@/lib/vendors/daikin-client';
import { extractDaikinSummary, isDaikinHvacDevice } from '@/lib/vendors/daikin-display';

describe('kasa-client', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('derives deterministic UUIDv4, config, device IDs, MACs, aliases, and emeter metrics', () => {
    const uuid1 = deriveKasaTerminalUuid('Alice@Example.com');
    expect(uuid1).toBe(deriveKasaTerminalUuid('alice@example.com'));
    expect(uuid1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    vi.stubEnv('KASA_EMAIL', 'u@example.com');
    vi.stubEnv('KASA_PASSWORD', 'pw');
    vi.stubEnv('KASA_REGION', 'us');
    vi.stubEnv('KASA_CLOUD_URL', '');
    expect(getKasaConfig()).toMatchObject({
      configured: true,
      cloudUrl: 'https://use1-wap.tplinkcloud.com',
      explicitCloudUrl: false,
    });
    expect(makeKasaDeviceId('dev/123:abc')).toBe('kasa_dev123abc');
    expect(formatKasaMac('aa-bb-cc-11-22-33')).toBe('AA:BB:CC:11:22:33');
    expect(formatKasaMac('short')).toBeNull();
    expect(formatKasaMac(null)).toBeNull();

    // Base64 UTF-8 alias vs plain ASCII
    const b64Salon = Buffer.from('Salon Café', 'utf8').toString('base64');
    expect(decodeKasaAlias(b64Salon, 'IOT.SMARTPLUGSWITCH')).toBe('Salon Café');
    expect(decodeKasaAlias('Lamp')).toBe('Lamp');
    expect(decodeKasaAlias('')).toBe('');
    const tapoB64 = Buffer.from('Prise', 'utf8').toString('base64');
    expect(decodeKasaAlias(tapoB64, 'SMART.TAPOPLUG')).toBe('Prise');

    // Emeter v1, v2, error, invalid
    expect(parseKasaEmeterRealtime(null)).toEqual({
      powerW: null,
      voltageV: null,
      currentMa: null,
      addEleKwh: null,
    });
    expect(parseKasaEmeterRealtime({ err_code: -1 })).toEqual({
      powerW: null,
      voltageV: null,
      currentMa: null,
      addEleKwh: null,
    });
    expect(
      parseKasaEmeterRealtime({ power_mw: 12500, voltage_mv: 230500, current_ma: 55.2, total_wh: 4321 })
    ).toEqual({ powerW: 12.5, voltageV: 230.5, currentMa: 55.2, addEleKwh: 4.321 });
    expect(
      parseKasaEmeterRealtime({ power: 10.5, voltage: 231, current: 0.045, total: 1.234 })
    ).toEqual({ powerW: 10.5, voltageV: 231, currentMa: 45, addEleKwh: 1.234 });
  });

  it('maps rooms/groups and normalizes single plugs and HS300 child strips', () => {
    const mapped = parseKasaGroupRoomMapping({
      roomPayloads: [
        {
          homeList: [
            {
              roomList: [{ roomId: 'r1', roomName: 'Salon', deviceList: ['d1'] }],
            },
          ],
        },
      ],
      groupPayloads: [
        { groupList: [{ groupName: 'Bureau', deviceIds: [{ deviceId: 'd2' }] }] },
      ],
      rawDevices: [
        { deviceId: 'd3', roomId: 'r1' },
        { deviceId: 'd4', location: 'Garage' },
      ],
    });
    expect(mapped.roomNames).toEqual(['Salon', 'Bureau', 'Garage']);
    expect(mapped.deviceRoomMap.get('d1')).toBe('Salon');
    expect(mapped.deviceRoomMap.get('d2')).toBe('Bureau');
    expect(mapped.deviceRoomMap.get('d3')).toBe('Salon');
    expect(mapped.deviceRoomMap.get('d4')).toBe('Garage');

    const children = normalizeKasaDeviceEntry({
      raw: {
        deviceId: 'parent1',
        deviceModel: 'HS300(EU)',
        deviceType: 'IOT.SMARTPLUGSWITCH',
        status: 1,
        fwVer: '1.0.2',
      },
      sysinfo: {
        mac: 'aabbccddeeff',
        feature: 'TIM:ENE',
        rssi: -52,
        children: [
          { id: '00', alias: 'TV', state: 1 },
          { id: 'parent101', alias: 'Box', state: 0 },
        ],
      },
      childEmeters: new Map([
        ['parent100', { power_mw: 80000, voltage_mv: 230000, total_wh: 5000 }],
      ]),
      roomMap: mapped.deviceRoomMap,
    });
    expect(children).toHaveLength(2);
    expect(children[0]).toMatchObject({
      externalId: 'parent100',
      name: 'TV',
      category: 'power',
      powerW: 80,
      macAddress: 'AA:BB:CC:DD:EE:FF',
    });

    const climate = normalizeKasaDeviceEntry({
      raw: { deviceId: 'clim1', deviceType: 'IOT.THERMOSTAT', status: 0, alias: 'Therm' },
      sysinfo: { temp_c: 20, light_state: { on_off: 1, brightness: 70 } },
    });
    expect(climate[0].category).toBe('climate');
    expect(climate[0].isOnline).toBe(false);

    const contact = normalizeKasaDeviceEntry({
      raw: { deviceId: 'cnt1', deviceType: 'SMART.CONTACT', status: 1 },
    });
    expect(contact[0].category).toBe('contact');
    expect(normalizeKasaDeviceEntry({ raw: { deviceId: '' } })).toEqual([]);
  });

  it('logs in (including -20600 fallback and error codes) and fetches inventory with token refresh & passthrough', async () => {
    vi.stubEnv('KASA_EMAIL', '');
    vi.stubEnv('KASA_PASSWORD', '');
    await expect(kasaCloudLogin()).rejects.toThrow(/manquants/);

    vi.stubEnv('KASA_EMAIL', 'u@example.com');
    vi.stubEnv('KASA_PASSWORD', 'pw');
    vi.stubEnv('KASA_REGION', 'eu');

    const loginMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error_code: -20600, msg: 'not found' }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error_code: 0, result: { token: 'tok-ok' } }), {
          status: 200,
        })
      );
    vi.stubGlobal('fetch', loginMock);
    const auth = await kasaCloudLogin();
    expect(auth).toMatchObject({ token: 'tok-ok', appType: 'Kasa_Android' });

    // Non-20600 error codes
    for (const [code, pattern] of [
      [-20601, /incorrects/],
      [-20651, /expiré/],
      [-20675, /2FA/],
      [-20200, /hors ligne/],
      [-99999, /-99999/],
    ] as const) {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response(JSON.stringify({ error_code: code, msg: 'x' })))
      );
      await expect(kasaCloudLogin()).rejects.toThrow(pattern);
    }

    // Non-JSON error
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>', { status: 502 })));
    await expect(kasaCloudLogin()).rejects.toThrow(/HTTP 502/);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>', { status: 200 })));
    await expect(kasaCloudLogin()).rejects.toThrow(/non-JSON/);

    // Inventory with expired cached token -> re-login -> getDeviceListByPage fallback -> passthrough child emeters
    let deviceListAttempts = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          method?: string;
          params?: { requestData?: string };
        };
        if (body.method === 'login') {
          return new Response(
            JSON.stringify({ error_code: 0, result: { token: 'fresh-tok' } }),
            { status: 200 }
          );
        }
        if (body.method === 'getDeviceList') {
          deviceListAttempts++;
          if (deviceListAttempts === 1) {
            return new Response(
              JSON.stringify({ error_code: -20651, msg: 'token expired' }),
              { status: 200 }
            );
          }
          return new Response(JSON.stringify({ error_code: 0, result: { deviceList: [] } }), {
            status: 200,
          });
        }
        if (body.method === 'getDeviceListByPage') {
          return new Response(
            JSON.stringify({
              error_code: 0,
              result: {
                deviceList: [
                  {
                    deviceId: 'hs300',
                    deviceModel: 'HS300',
                    deviceType: 'IOT.SMARTPLUGSWITCH',
                    status: 1,
                    appServerUrl: 'https://eu-wap.tplinkcloud.com',
                  },
                ],
              },
            }),
            { status: 200 }
          );
        }
        if (body.method === 'listDeviceGroups') {
          return new Response(JSON.stringify({ error_code: -1 }), { status: 200 });
        }
        if (body.method === 'getGroupList') {
          return new Response(
            JSON.stringify({
              error_code: 0,
              result: { groupList: [{ groupName: 'TV Corner', deviceList: ['hs30000'] }] },
            }),
            { status: 200 }
          );
        }
        if (body.method === 'passthrough' && url.includes('fresh-tok')) {
          const req = JSON.parse(body.params?.requestData ?? '{}') as {
            context?: { child_ids?: string[] };
          };
          if (req.context?.child_ids) {
            return new Response(
              JSON.stringify({
                error_code: 0,
                result: {
                  responseData: JSON.stringify({
                    emeter: { get_realtime: { power_mw: 42000, total_wh: 1200 } },
                  }),
                },
              }),
              { status: 200 }
            );
          }
          return new Response(
            JSON.stringify({
              error_code: 0,
              result: {
                responseData: JSON.stringify({
                  system: {
                    get_sysinfo: {
                      feature: 'ENE',
                      location: 'Salon',
                      children: [{ id: '00', alias: 'Prise TV', state: 1 }],
                    },
                  },
                  emeter: { get_realtime: { power_mw: 42000 } },
                }),
              },
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ error_code: 0, result: {} }), { status: 200 });
      })
    );

    const inv = await fetchKasaInventory({ cachedToken: 'stale-tok' });
    expect(inv.sessionToken).toBe('fresh-tok');
    expect(inv.roomNames).toEqual(expect.arrayContaining(['Salon', 'TV Corner']));
    expect(inv.devices).toHaveLength(1);
    expect(inv.devices[0]).toMatchObject({
      externalId: 'hs30000',
      name: 'Prise TV',
      powerW: 42,
      addEleKwh: 1.2,
    });
    expect(new KasaCloudError(-1, 'err').errorCode).toBe(-1);
  });
});

describe('daikin-client', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('reads config, builds authorize URL, and parses redirect inputs', () => {
    vi.stubEnv('DAIKIN_CLIENT_ID', '');
    vi.stubEnv('DAIKIN_ONECTA_CLIENT_ID', '');
    vi.stubEnv('DAIKIN_CLIENT_SECRET', '');
    vi.stubEnv('DAIKIN_ONECTA_CLIENT_SECRET', '');
    expect(getDaikinConfig().configured).toBe(false);
    expect(() =>
      buildDaikinAuthorizeUrl({ redirectUri: 'https://a/cb', state: 's1' })
    ).toThrow(/manquants/);

    vi.stubEnv('DAIKIN_ONECTA_CLIENT_ID', 'cid');
    vi.stubEnv('DAIKIN_ONECTA_CLIENT_SECRET', 'csec');
    vi.stubEnv('DAIKIN_ONECTA_REDIRECT_URI', 'https://a/cb');
    expect(getDaikinConfig()).toMatchObject({
      configured: true,
      clientId: 'cid',
      redirectUri: 'https://a/cb',
    });
    expect(makeDaikinDeviceId('gw/123:abc')).toBe('daikin_gw_123_abc');

    const authUrl = buildDaikinAuthorizeUrl({ redirectUri: 'https://a/cb', state: 'st1' });
    expect(authUrl).toContain('idp.onecta.daikineurope.com/v1/oidc/authorize');
    expect(authUrl).toContain('state=st1');

    expect(() =>
      extractCodeFromRedirectInput('?error=access_denied&error_description=nope')
    ).toThrow(/nope/);
  });

  it('validates redirect input errors, exchanges/refreshes tokens, and handles API errors', async () => {
    expect(() =>
      extractCodeFromRedirectInput('?error=access_denied&error_description=cancelled')
    ).toThrow(/cancelled/);
    expect(() => extractCodeFromRedirectInput('https://a/cb?foo=bar')).toThrow(/introuvable/);
    expect(extractCodeFromRedirectInput('code=abc&state=xyz')).toEqual({
      code: 'abc',
      state: 'xyz',
    });

    vi.stubEnv('DAIKIN_CLIENT_ID', '');
    vi.stubEnv('DAIKIN_ONECTA_CLIENT_ID', '');
    vi.stubEnv('DAIKIN_CLIENT_SECRET', '');
    vi.stubEnv('DAIKIN_ONECTA_CLIENT_SECRET', '');
    await expect(
      exchangeDaikinCodeForTokens({ code: 'c', redirectUri: 'https://a/cb' })
    ).rejects.toThrow(/manquants/);
    await expect(refreshDaikinAccessToken({ refreshToken: 'r' })).rejects.toThrow(/manquants/);

    vi.stubEnv('DAIKIN_CLIENT_ID', 'cid');
    vi.stubEnv('DAIKIN_CLIENT_SECRET', 'csec');

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ access_token: 'at1', refresh_token: 'rt1', expires_in: 1800 }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error_description: 'bad code' }), { status: 400 })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ access_token: 'at2' }), { status: 200 })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 401 })
        )
    );

    await expect(
      exchangeDaikinCodeForTokens({ code: 'ok', redirectUri: 'https://a/cb' })
    ).resolves.toEqual({ accessToken: 'at1', refreshToken: 'rt1', expiresInSec: 1800 });
    await expect(
      exchangeDaikinCodeForTokens({ code: 'bad', redirectUri: 'https://a/cb' })
    ).rejects.toThrow(/bad code/);
    await expect(refreshDaikinAccessToken({ refreshToken: 'rt1' })).resolves.toEqual({
      accessToken: 'at2',
      refreshToken: null,
      expiresInSec: 3600,
    });
    await expect(refreshDaikinAccessToken({ refreshToken: 'expired' })).rejects.toBeInstanceOf(
      DaikinApiError
    );
  });

  it('normalizes multi-zone Daikin gateways and handles 429/500 inventory errors', async () => {
    expect(normalizeDaikinGatewayDevices({})).toEqual([]);
    expect(normalizeDaikinGatewayDevices({ id: 'gw-empty', managementPoints: [] })).toEqual([]);

    const devices = normalizeDaikinGatewayDevices({
      id: 'gw-1',
      isCloudConnectionUp: true,
      managementPoints: [
        {
          managementPointType: 'gateway',
          modelInfo: { value: 'BRP069C4x' },
          serialNumber: { value: 'SN123' },
          firmwareVersion: { value: '1.2.3' },
          macAddress: { value: 'aabbccddeeff' },
          ipAddress: { value: '192.168.1.50' },
          wifiConnectionSSID: { value: 'HomeWifi' },
          wifiConnectionStrength: { value: -60 },
          name: { value: 'Salon' },
        },
        {
          managementPointType: 'climateControl',
          embeddedId: '1',
          name: { value: 'Clim Salon' },
          onOffMode: { value: 'on' },
          operationMode: { value: 'heating' },
          sensoryData: {
            value: {
              roomTemperature: { value: 21.5 },
              roomHumidity: { value: 45 },
              outdoorTemperature: { value: 8 },
            },
          },
          temperatureControl: {
            value: {
              operationModes: {
                heating: { setpoints: { roomTemperature: { value: 22 } } },
              },
            },
          },
          fanControl: {
            value: {
              operationModes: {
                heating: {
                  fanSpeed: { currentMode: { value: 'fixed' }, modes: { fixed: { value: 3 } } },
                  fanDirection: {
                    vertical: { currentMode: { value: 'swing' } },
                    horizontal: { currentMode: { value: 'stop' } },
                  },
                },
              },
            },
          },
          econoMode: { value: 'off' },
          powerfulMode: { value: 'on' },
          streamerMode: { value: true },
          consumptionData: {
            value: {
              electrical: {
                heating: { d: [0.5, 0.7], w: [4, 5], m: [10, 20] },
                cooling: { d: [0.1], w: [], m: [2] },
              },
            },
          },
        },
        {
          managementPointType: 'domesticHotWaterTank',
          embeddedId: '2',
          onOffMode: { value: 'off' },
          sensoryData: { value: { tankTemperature: { value: 52 } } },
        },
      ],
    });

    expect(devices).toHaveLength(2);
    expect(devices[0]).toMatchObject({
      externalId: 'gw-1::1',
      name: 'Clim Salon',
      category: 'hybrid',
      tempC: 21.5,
      humidityPct: 45,
      addEleKwh: 32,
      macAddress: 'AA:BB:CC:DD:EE:FF',
      ipAddress: '192.168.1.50',
    });
    expect(devices[1]).toMatchObject({
      externalId: 'gw-1::2',
      name: 'Salon ECS',
      tempC: 52,
      category: 'climate',
    });

    // fetchDaikinInventory success, 429, 500
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify([
              {
                id: 'gw-2',
                managementPoints: [{ managementPointType: 'climateControl', name: { value: 'Bureau' } }],
              },
            ]),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ message: 'limit' }), {
            status: 429,
            headers: { 'x-ratelimit-remaining-day': '0' },
          })
        )
        .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'denied' }), { status: 403 }))
    );

    const inv = await fetchDaikinInventory({ accessToken: 'tok' });
    expect(inv.devices).toHaveLength(1);
    await expect(fetchDaikinInventory({ accessToken: 'tok' })).rejects.toThrow(/200 req\/jour/);
    await expect(fetchDaikinInventory({ accessToken: 'tok' })).rejects.toThrow(/denied/);
  });

  it('covers Daikin display modes, fan/swing/energy flags across locales', () => {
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
  });

  it('covers Kasa login fallback (-20600), no-token/500 errors, -20651 retry, pagination, HS300 passthrough & room mapping', async () => {
    expect(formatKasaMac('aabbccddeeff')).toBe('AA:BB:CC:DD:EE:FF');
    expect(formatKasaMac('invalid')).toBeNull();
    expect(decodeKasaAlias('')).toBe('');
    expect(decodeKasaAlias('Salon')).toBe('Salon');
    expect(decodeKasaAlias(Buffer.from('Prise Salon', 'utf8').toString('base64'), 'IOT.SMARTPLUGSWITCH')).toBe('Prise Salon');
    expect(decodeKasaAlias(Buffer.from('Tapo Plug', 'utf8').toString('base64'), 'SMART.TAPOPLUG')).toBe('Tapo Plug');
    expect(decodeKasaAlias('YWJj')).toBe('YWJj');
    expect(parseKasaEmeterRealtime(null)).toEqual({ powerW: null, voltageV: null, currentMa: null, addEleKwh: null });
    expect(parseKasaEmeterRealtime({ power_mw: 125000, voltage_mv: 230500, current_ma: 540, total_wh: 4200 })).toEqual({
      powerW: 125,
      voltageV: 230.5,
      currentMa: 540,
      addEleKwh: 4.2,
    });

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error_code: -20600, msg: 'Incorrect email or appType' }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error_code: 0, result: { token: 'kasa-tok-2' } }), { status: 200 })
      );

    const loginRes = await kasaCloudLogin({
      email: 'u@example.com',
      password: 'secret',
      region: 'eu',
      cloudUrl: 'https://eu-wap.tplinkcloud.com',
      explicitCloudUrl: false,
      terminalUuid: '00000000-0000-4000-8000-000000000001',
      configured: true,
    });
    expect(loginRes.token).toBe('kasa-tok-2');
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ error_code: -20601, msg: 'Bad password' }), { status: 200 })
    );
    await expect(
      kasaCloudLogin({
        email: 'u@example.com',
        password: 'wrong',
        region: 'us',
        cloudUrl: 'https://use1-wap.tplinkcloud.com',
        explicitCloudUrl: true,
        terminalUuid: '00000000-0000-4000-8000-000000000001',
        configured: true,
      })
    ).rejects.toThrow(/incorrects/i);

    fetchSpy.mockImplementation(async () => new Response(JSON.stringify({ error_code: 0, result: {} }), { status: 200 }));
    await expect(
      kasaCloudLogin({
        email: 'a@b.c',
        password: 'pw',
        region: 'eu',
        cloudUrl: 'https://eu-wap.tplinkcloud.com',
        explicitCloudUrl: true,
        terminalUuid: '00000000-0000-4000-8000-000000000000',
        configured: true,
      })
    ).rejects.toThrow(/Impossible de se connecter/i);

    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ error_code: 0 }), { status: 500 }));
    await expect(
      kasaCloudLogin({
        email: 'a@b.c',
        password: 'pw',
        region: 'eu',
        cloudUrl: 'https://eu-wap.tplinkcloud.com',
        explicitCloudUrl: true,
        terminalUuid: '00000000-0000-4000-8000-000000000000',
        configured: true,
      })
    ).rejects.toThrow(/HTTP 500/i);

    // -20651 expired token retry & legacy getGroupList fallback
    vi.stubEnv('KASA_EMAIL', 'k@example.com');
    vi.stubEnv('KASA_PASSWORD', 'secret');
    vi.stubEnv('KASA_REGION', 'eu');
    fetchSpy.mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { method?: string };
      if (body.method === 'getDeviceList' && String(_url).includes('token=stale-token')) {
        return new Response(JSON.stringify({ error_code: -20651, msg: 'Token expired' }), { status: 200 });
      }
      if (body.method === 'login') {
        return new Response(JSON.stringify({ error_code: 0, result: { token: 'fresh-token' } }), { status: 200 });
      }
      if (body.method === 'getDeviceList') {
        return new Response(
          JSON.stringify({
            error_code: 0,
            result: {
              deviceList: [
                {
                  deviceId: 'kasa-dev-1',
                  alias: 'Plug',
                  deviceName: 'KP115',
                  deviceType: 'IOT.SMARTPLUGSWITCH',
                  status: 1,
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      if (body.method === 'listDeviceGroups') {
        return new Response(JSON.stringify({ error_code: -1, msg: 'unsupported' }), { status: 200 });
      }
      if (body.method === 'getGroupList') {
        return new Response(JSON.stringify({ error_code: 0, result: { groupList: [] } }), { status: 200 });
      }
      if (body.method === 'passthrough') {
        return new Response(
          JSON.stringify({ error_code: 0, result: { responseData: { system: { get_sysinfo: { rssi: -55 } } } } }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ error_code: 0, result: {} }), { status: 200 });
    });
    const retryInv = await fetchKasaInventory({ cachedToken: 'stale-token', includeTelemetry: true });
    expect(retryInv.devices.length).toBe(1);
    expect(retryInv.sessionToken).toBe('fresh-token');

    // Group/room mapping across roomList, homeList, familyList, groupList & rawDevices
    const kasaRooms = parseKasaGroupRoomMapping({
      roomPayloads: [
        {
          roomList: [{ roomId: 'r1', roomName: 'Salon', deviceIds: ['d1'] }],
          homeList: [{ roomList: [{ roomId: 'r2', roomName: 'Cuisine', deviceIds: [{ childId: 'd2' }] }] }],
        },
        {
          familyList: [{ rooms: [{ id: 'r3', name: 'Bureau', devices: [{ deviceId: 'd3' }] }] }],
        },
      ],
      groupPayloads: [{ groupList: [{ groupName: 'Entrée', members: ['d4', { id: 'd5' }] }] }],
      rawDevices: [
        { deviceId: 'd6', alias: 'Hall', roomId: 'r1', deviceType: 'IOT.SMARTPLUGSWITCH', status: 1 },
        { deviceId: 'd7', alias: 'Garage Plug', roomName: 'Garage', deviceType: 'IOT.SMARTPLUGSWITCH', status: 1 },
      ],
    });
    expect(kasaRooms.roomNames).toContain('Salon');
    expect(kasaRooms.roomNames).toContain('Cuisine');
    expect(kasaRooms.roomNames).toContain('Bureau');
    expect(kasaRooms.roomNames).toContain('Entrée');
    expect(kasaRooms.roomNames).toContain('Garage');
    expect(kasaRooms.deviceRoomMap.get('d6')).toBe('Salon');

    // Pagination fallback + HS300 children passthrough
    fetchSpy.mockImplementation(async (input, init) => {
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      const payload = bodyStr ? (JSON.parse(bodyStr) as { method?: string; params?: { requestData?: string } }) : {};
      if (payload.method === 'getDeviceList') {
        return new Response(JSON.stringify({ error_code: 0, result: { deviceList: [] } }), { status: 200 });
      }
      if (payload.method === 'getDeviceListByPage') {
        return new Response(
          JSON.stringify({
            error_code: 0,
            result: {
              deviceList: [
                {
                  deviceId: 'hs300-1',
                  alias: 'Multiprise',
                  deviceType: 'IOT.SMARTPLUGSWITCH',
                  deviceModel: 'HS300',
                  appServerUrl: 'https://eu-wap.tplinkcloud.com',
                  status: 1,
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      if (payload.method === 'listDeviceGroups') {
        return new Response(JSON.stringify({ error_code: -20000, msg: 'unsupported' }), { status: 200 });
      }
      if (payload.method === 'getGroupList') {
        return new Response(
          JSON.stringify({ error_code: 0, result: { groupList: [{ groupName: 'Bureau', members: ['hs300-1'] }] } }),
          { status: 200 }
        );
      }
      if (payload.method === 'passthrough') {
        const reqData = payload.params?.requestData ?? '';
        if (reqData.includes('get_sysinfo')) {
          return new Response(
            JSON.stringify({
              error_code: 0,
              result: {
                responseData: {
                  system: {
                    get_sysinfo: {
                      model: 'HS300',
                      feature: 'TIM:ENE',
                      location: 'Bureau',
                      children: [{ id: '00', alias: 'Écran', state: 1 }],
                    },
                  },
                  emeter: { get_realtime: { power_mw: 12000, voltage_mv: 230000, total_wh: 500 } },
                },
              },
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            error_code: 0,
            result: {
              responseData: JSON.stringify({
                emeter: { get_realtime: { power_mw: 4500, voltage_mv: 230000, total_wh: 200 } },
              }),
            },
          }),
          { status: 200 }
        );
      }
      if (String(input).includes('tplinkcloud.com')) {
        return new Response(JSON.stringify({ error_code: 0, result: {} }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });
    const hs300Inv = await fetchKasaInventory({
      cachedToken: 'cached-tok',
      cachedCloudUrl: 'https://eu-wap.tplinkcloud.com',
      includeTelemetry: true,
    });
    expect(hs300Inv.devices.length).toBeGreaterThanOrEqual(1);
    expect(hs300Inv.devices[0]?.powerW).toBeCloseTo(4.5, 1);

    // Graceful .catch fallbacks for getDeviceListByPage, room/group RPCs, and HS300 child passthrough
    expect(normalizeKasaDeviceEntry({ raw: { deviceId: '' } })).toEqual([]);
    const lightDev = normalizeKasaDeviceEntry({
      raw: { deviceId: 'kl-1', alias: 'Ampoule', deviceType: 'IOT.SMARTBULB', deviceModel: 'KL130', status: 1 },
      sysinfo: { light_state: { on_off: 1, brightness: 70 }, rssi: -60 },
      emeter: null,
    });
    expect(lightDev).toHaveLength(1);
    expect(lightDev[0]?.rawTraits.some((t) => t.code === 'brightness')).toBe(true);

    fetchSpy.mockImplementation(async (_input, init) => {
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      const payload = bodyStr ? (JSON.parse(bodyStr) as { method?: string; params?: { requestData?: string } }) : {};
      if (payload.method === 'getDeviceList') {
        return new Response(JSON.stringify({ error_code: 0, result: { deviceList: [] } }), { status: 200 });
      }
      if (payload.method === 'getDeviceListByPage') {
        throw new Error('page fail');
      }
      if (['listDeviceGroups', 'getRoomList', 'getHomeList', 'getFamilyList', 'getGroupList'].includes(payload.method ?? '')) {
        throw new Error('rpc fail');
      }
      return new Response(JSON.stringify({ error_code: 0, result: {} }), { status: 200 });
    });
    const emptyInv = await fetchKasaInventory({
      cachedToken: 'cached-tok',
      cachedCloudUrl: 'https://eu-wap.tplinkcloud.com',
      includeTelemetry: false,
    });
    expect(emptyInv.devices).toEqual([]);

    fetchSpy.mockImplementation(async (_input, init) => {
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      const payload = bodyStr ? (JSON.parse(bodyStr) as { method?: string; params?: { requestData?: string } }) : {};
      if (payload.method === 'getDeviceList') {
        return new Response(
          JSON.stringify({
            error_code: 0,
            result: {
              deviceList: [
                {
                  deviceId: 'hs300-err',
                  alias: 'Multiprise Err',
                  deviceType: 'IOT.SMARTPLUGSWITCH',
                  deviceModel: 'HS300',
                  appServerUrl: 'https://eu-wap.tplinkcloud.com',
                  status: 1,
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      if (payload.method === 'passthrough') {
        const reqData = payload.params?.requestData ?? '';
        if (reqData.includes('get_sysinfo')) {
          return new Response(
            JSON.stringify({
              error_code: 0,
              result: {
                responseData: {
                  system: { get_sysinfo: { model: 'HS300', feature: 'TIM:ENE', children: [{ id: '00', alias: 'C0', state: 1 }] } },
                },
              },
            }),
            { status: 200 }
          );
        }
        throw new Error('child emeter fail');
      }
      if (['listDeviceGroups', 'getRoomList', 'getHomeList', 'getFamilyList', 'getGroupList'].includes(payload.method ?? '')) {
        throw new Error('rpc fail');
      }
      return new Response(JSON.stringify({ error_code: 0, result: {} }), { status: 200 });
    });
    const childErrInv = await fetchKasaInventory({
      cachedToken: 'cached-tok',
      cachedCloudUrl: 'https://eu-wap.tplinkcloud.com',
      includeTelemetry: true,
    });
    expect(childErrInv.devices).toHaveLength(1);
  });
});
