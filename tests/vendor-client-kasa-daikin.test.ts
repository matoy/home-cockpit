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
});
