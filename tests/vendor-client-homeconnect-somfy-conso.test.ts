import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HomeConnectApiError,
  buildHomeConnectAuthorizeUrl,
  exchangeHomeConnectCodeForTokens,
  extractHomeConnectMacFromHaId,
  fetchHomeConnectInventory,
  formatHomeConnectProgramName,
  getHomeConnectBaseUrl,
  getHomeConnectConfig,
  makeHomeConnectDeviceId,
  normalizeHomeConnectAppliance,
  parseHomeConnectEnumTail,
  refreshHomeConnectAccessToken,
} from '@/lib/vendors/home-connect-client';
import {
  SomfyCloudError,
  detectSomfyProtocol,
  extractNetworkInfoFromEntries,
  extractSomfyGatewayId,
  extractSomfyGatewayNetworks,
  fetchSomfyHistoryExecutions,
  fetchSomfyInventory,
  fetchSomfyInventoryWithSession,
  fetchSomfySetup,
  formatSomfyMac,
  getSomfyBaseUrl,
  getSomfyConfig,
  makeSomfyDeviceId,
  normalizeSomfyRegion,
  normalizeSomfySetupPayload,
  normalizeSomfyDevice,
  parseSomfyHistoryExecutions,
  sanitizeSomfyIpv4,
  somfyCloudLogin,
} from '@/lib/vendors/somfy-client';
import {
  ConsoApiHttpError,
  fetchConsoDailyConsumption,
  fetchConsoDailyMaxPower,
  fetchConsoLoadCurve,
  getConsoApiEnvConfig,
  isValidPrm,
  maskPrm,
  parseConsoApiResponse,
  parseConsoTimestamp,
  parseRetryAfterMs,
} from '@/lib/vendors/conso-api-client';

describe('home-connect-client', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('reads config, builds authorize URLs, exchanges/refreshes tokens, and handles errors', async () => {
    vi.stubEnv('SIEMENS_HOME_CONNECT_CLIENT_ID', '');
    vi.stubEnv('SIEMENSHOMECONNECT_CLIENT_ID', '');
    vi.stubEnv('SIEMENSHOMECONNET_CLIENT_ID', '');
    vi.stubEnv('SIEMENS_HOME_CONNECT_CLIENT_SECRET', '');
    vi.stubEnv('SIEMENSHOMECONNECT_CLIENT_SECRET', '');
    vi.stubEnv('SIEMENSHOMECONNET_CLIENT_SECRET', '');
    expect(getHomeConnectConfig().configured).toBe(false);
    expect(() =>
      buildHomeConnectAuthorizeUrl({ env: 'prod', redirectUri: 'https://a/cb', state: 's' })
    ).toThrow(/manquants/);

    vi.stubEnv('SIEMENS_HOME_CONNECT_CLIENT_ID', 'hc-id');
    vi.stubEnv('SIEMENS_HOME_CONNECT_CLIENT_SECRET', 'hc-sec');
    vi.stubEnv('SIEMENS_HOME_CONNECT_ENV', 'simulator');
    expect(getHomeConnectConfig()).toMatchObject({ configured: true, defaultEnv: 'simulator' });
    expect(getHomeConnectBaseUrl('cn')).toBe('https://api.home-connect.cn');
    expect(makeHomeConnectDeviceId('SIEMENS/123:456')).toBe('hc_SIEMENS123456');

    const url = buildHomeConnectAuthorizeUrl({
      env: 'prod',
      redirectUri: 'https://a/cb',
      state: 'st1',
    });
    expect(url).toContain('api.home-connect.com/security/oauth/authorize');

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ access_token: 'at1', refresh_token: 'rt1', expires_in: 3600 }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ access_token: 'at2' }), { status: 200 })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: 'too_many', error_description: 'rate' }), {
            status: 429,
          })
        )
        .mockResolvedValueOnce(new Response('not json', { status: 500 }))
    );

    await expect(
      exchangeHomeConnectCodeForTokens({ code: 'c1', redirectUri: 'https://a/cb', env: 'prod' })
    ).resolves.toEqual({ accessToken: 'at1', refreshToken: 'rt1', expiresInSec: 3600 });
    await expect(
      refreshHomeConnectAccessToken({ refreshToken: 'rt1', env: 'prod' })
    ).resolves.toEqual({ accessToken: 'at2', refreshToken: null, expiresInSec: 86_400 });
    await expect(
      refreshHomeConnectAccessToken({ refreshToken: 'rt1', env: 'prod' })
    ).rejects.toThrow(/Quota/);
    await expect(
      refreshHomeConnectAccessToken({ refreshToken: 'rt1', env: 'prod' })
    ).rejects.toBeInstanceOf(HomeConnectApiError);
  });

  it('normalizes appliances and fetches inventory including active programs, settings, 401, and 429', async () => {
    expect(parseHomeConnectEnumTail('BSH.Common.EnumType.OperationState.Run')).toBe('Run');
    expect(parseHomeConnectEnumTail('')).toBeNull();
    expect(formatHomeConnectProgramName('Dishcare.Dishwasher.Program.Eco50')).toBe('Eco 50°');
    expect(formatHomeConnectProgramName('Custom.AutoWash90')).toBe('Auto Wash 90');
    expect(extractHomeConnectMacFromHaId('SIEMENS-SN65ZX49CE-68A40E1A2B3C')).toBe(
      '68:A4:0E:1A:2B:3C'
    );
    expect(extractHomeConnectMacFromHaId('SIEMENS-FFFFFFFFFFFF')).toBeNull();

    const dev = normalizeHomeConnectAppliance({
      raw: {
        haId: 'SIEMENS-SN65ZX49CE-68A40E1A2B3C',
        name: 'Lave-vaisselle',
        type: 'Dishwasher',
        brand: 'Siemens',
        connected: true,
        enumber: 'SN65ZX49CE',
      },
      statusItems: [
        { key: 'BSH.Common.Status.OperationState', value: 'BSH.Common.EnumType.OperationState.Run' },
        { key: 'BSH.Common.Status.DoorState', value: 'BSH.Common.EnumType.DoorState.Closed' },
        { key: 'BSH.Common.Status.RemoteControlStartAllowed', value: true },
        { key: 'Cooking.Oven.Status.CurrentCavityTemperature', value: 392, unit: '°F' },
      ],
      settingItems: [
        { key: 'BSH.Common.Setting.PowerState', value: 'BSH.Common.EnumType.PowerState.On' },
      ],
      activeProgram: {
        key: 'Dishcare.Dishwasher.Program.Eco50',
        options: [
          { key: 'BSH.Common.Option.ProgramProgress', value: 65 },
          { key: 'BSH.Common.Option.RemainingProgramTime', value: 1800 },
        ],
      },
    });
    expect(dev.category).toBe('other');
    expect(dev.tempC).toBeNull();
    expect(dev.macAddress).toBe('68:A4:0E:1A:2B:3C');
    expect(dev.rawTraits).toEqual(
      expect.arrayContaining([
        { code: 'operation_state', value: 'Run' },
        { code: 'active_program', value: 'Eco 50°' },
        { code: 'cavity_temp_c', value: 200 },
      ])
    );

    // Empty inventory warning
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ data: { homeappliances: [] } }), { status: 200 })
      )
    );
    expect((await fetchHomeConnectInventory({ accessToken: 't', env: 'prod' })).warning).toMatch(
      /Aucun appareil/
    );

    // Full inventory with connected + offline + active program + settings + 429 warning
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith('/api/homeappliances')) {
          return new Response(
            JSON.stringify({
              data: {
                homeappliances: [
                  { haId: 'ha1', name: 'LV', type: 'Dishwasher', connected: true },
                  { haId: 'ha2', name: 'Four', type: 'Oven', connected: false },
                ],
              },
            }),
            { status: 200 }
          );
        }
        if (url.includes('/ha1/status')) {
          return new Response(
            JSON.stringify({
              data: {
                status: [
                  { key: 'BSH.Common.Status.OperationState', value: 'BSH.Common.EnumType.OperationState.Run' },
                ],
              },
            }),
            { status: 200 }
          );
        }
        if (url.includes('/ha1/programs/active')) {
          return new Response(
            JSON.stringify({
              data: { key: 'Dishcare.Dishwasher.Program.Eco50', options: [] },
            }),
            { status: 200 }
          );
        }
        if (url.includes('/ha1/settings')) {
          return new Response(
            JSON.stringify({ error: { key: 'rate_limit', description: '429' } }),
            { status: 429 }
          );
        }
        return new Response('{}', { status: 404 });
      })
    );
    const inv = await fetchHomeConnectInventory({ accessToken: 't', env: 'prod', mode: 'full' });
    expect(inv.devices).toHaveLength(2);
    expect(inv.warning).toMatch(/429/);

    // 401 propagation
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { description: 'expired' } }), { status: 401 }))
    );
    await expect(fetchHomeConnectInventory({ accessToken: 'bad', env: 'prod' })).rejects.toThrow(
      /expiré/
    );
  });
});

describe('somfy-client', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('sanitizes IPs/MACs, detects protocols, extracts gateway networks, and parses history', () => {
    expect(sanitizeSomfyIpv4('192.168.1.10')).toBe('192.168.1.10');
    expect(sanitizeSomfyIpv4('0.0.0.0')).toBeNull();
    expect(sanitizeSomfyIpv4('999.1.1.1')).toBeNull();
    expect(formatSomfyMac('aabbccddeeff')).toBe('AA:BB:CC:DD:EE:FF');
    expect(formatSomfyMac('000000000000')).toBeNull();
    expect(extractSomfyGatewayId('io://1234-5678/999')).toBe('1234-5678');
    expect(normalizeSomfyRegion('US')).toBe('na');
    expect(normalizeSomfyRegion('au')).toBe('oc');
    expect(getSomfyBaseUrl('eu', 'https://custom.local/')).toBe('https://custom.local');
    expect(makeSomfyDeviceId('io://1234/1')).toMatch(/^somfy_[0-9a-f]{18}$/);
    expect(detectSomfyProtocol('rts://1/2')).toBe('RTS');
    expect(detectSomfyProtocol('zigbee://1/2')).toBe('Zigbee');
    expect(detectSomfyProtocol('other://1/2')).toBe('Overkiz');

    const net = extractNetworkInfoFromEntries([
      { name: 'core:LocalIPv4AddressState', value: '192.168.1.25' },
      { name: 'core:NetworkMacState', value: 'aa-bb-cc-dd-ee-11' },
    ]);
    expect(net).toEqual({ ipAddress: '192.168.1.25', macAddress: 'AA:BB:CC:DD:EE:11' });

    const gws = extractSomfyGatewayNetworks(
      {
        gateways: [{ gatewayId: 'gw1' }],
        devices: [
          {
            deviceURL: 'internal://gw1/pod/0',
            uiClass: 'Pod',
            states: [{ name: 'core:localipstate', value: '10.0.0.5' }],
            attributes: [{ name: 'core:macaddress', value: '112233445566' }],
          },
        ],
      },
      { gatewayIp: '192.168.1.1' }
    );
    expect(gws.defaultGateway).toEqual({
      gatewayId: 'gw1',
      ipAddress: '10.0.0.5',
      macAddress: '11:22:33:44:55:66',
    });

    const events = parseSomfyHistoryExecutions([
      {
        id: 'exec-1',
        eventTime: 1_700_000_010,
        owner: 'user',
        actionGroup: {
          label: 'Fermer tout',
          actions: [
            { deviceURL: 'io://gw1/1', commands: [{ name: 'close', parameters: [] }] },
          ],
        },
        commands: [{ deviceURL: 'io://gw1/2', name: 'setClosure', parameters: [100] }],
      },
    ]);
    expect(events).toHaveLength(2);
    expect(events[0].timestampMs).toBe(1_700_000_010_000);
  });

  it('logs in, refreshes expired sessions, handles 401/429, and fetches history executions', async () => {
    vi.stubEnv('SOMFY_EMAIL', '');
    vi.stubEnv('SOMFY_PASSWORD', '');
    expect(getSomfyConfig().configured).toBe(false);
    await expect(somfyCloudLogin()).rejects.toThrow(/manquants/);

    vi.stubEnv('SOMFY_EMAIL', 'u@example.com');
    vi.stubEnv('SOMFY_PASSWORD', 'pw');
    vi.stubEnv('SOMFY_REGION', 'eu');

    // Login error codes
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ errorCode: 'TOO_MANY_REQUESTS' }), { status: 429 })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ errorCode: 'BAD_CREDENTIALS' }), { status: 401 })
        )
        .mockResolvedValueOnce(new Response('ok', { status: 200 }))
    );
    await expect(somfyCloudLogin()).rejects.toThrow(/trop de tentatives/);
    await expect(somfyCloudLogin()).rejects.toThrow(/refusés/);
    await expect(somfyCloudLogin()).rejects.toThrow(/JSESSIONID/);

    // Expired cached session -> re-login -> /setup success
    let setupCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith('/login')) {
          return new Response('{}', {
            status: 200,
            headers: { 'set-cookie': 'JSESSIONID=new-sess; Path=/' },
          });
        }
        if (url.endsWith('/setup')) {
          setupCalls++;
          if (setupCalls === 1) {
            return new Response(JSON.stringify({ errorCode: 'EXPIRED_SESSION' }), { status: 401 });
          }
          return new Response(
            JSON.stringify({
              gateways: [{ gatewayId: 'gw1', alive: false }],
              devices: [
                {
                  deviceURL: 'io://gw1/1',
                  label: 'Capteur Contact',
                  uiClass: 'ContactSensor',
                  states: [
                    { name: 'core:ContactState', value: 'open' },
                    { name: 'core:BatteryState', value: 'low' },
                  ],
                },
                {
                  deviceURL: 'io://gw1/2',
                  label: 'Sonde Temp',
                  uiClass: 'TemperatureSensor',
                  states: [{ name: 'core:TemperatureState', value: 294.65 }],
                },
              ],
            }),
            { status: 200 }
          );
        }
        if (url.endsWith('/history/executions')) {
          return new Response(
            JSON.stringify([
              {
                id: 'e1',
                startTime: 1_700_000_000_000,
                commands: [{ deviceURL: 'io://gw1/1', name: 'open' }],
              },
            ]),
            { status: 200 }
          );
        }
        return new Response('err', { status: 500 });
      })
    );

    const res = await fetchSomfyInventoryWithSession('JSESSIONID=old');
    expect(res.sessionRenewed).toBe(true);
    expect(res.sessionCookie).toBe('JSESSIONID=new-sess');
    expect(res.inventory.warning).toMatch(/hors ligne/);
    expect(res.inventory.devices.find((d) => d.name === 'Sonde Temp')?.tempC).toBe(21.5);
    expect(res.inventory.devices.find((d) => d.name === 'Capteur Contact')?.batteryPct).toBe(20);

    const hist = await fetchSomfyHistoryExecutions('https://ha101-1.overkiz.com', 'JSESSIONID=ok');
    expect(hist).toHaveLength(1);
    expect(await fetchSomfyHistoryExecutions('', '')).toEqual([]);

    // fetchSomfySetup 429 & fetchSomfyInventory wrapper
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ errorCode: 'TOO_MANY_REQUESTS' }), { status: 429 }))
    );
    await expect(fetchSomfySetup('https://ha101-1.overkiz.com', 'JSESSIONID=x')).rejects.toThrow(
      /429/
    );
    expect(new SomfyCloudError('msg', { status: 500 }).status).toBe(500);

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response('{}', {
            status: 200,
            headers: { 'set-cookie': 'JSESSIONID=fresh; Path=/' },
          })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ gateways: [{ gatewayId: 'g', alive: true }], devices: [] }), {
            status: 200,
          })
        )
    );
    const emptyInv = await fetchSomfyInventory();
    expect(emptyInv.warning).toMatch(/Aucun équipement/);
    expect(normalizeSomfySetupPayload({ devices: [] }, { gatewayIp: '192.168.0.2' }).devices).toEqual(
      []
    );
  });
});

describe('conso-api-client', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('covers retry-after parsing, PRM helpers, timestamp/response parsing, and HTTP error classes', async () => {
    expect(parseRetryAfterMs('120')).toBe(120_000);
    expect(parseRetryAfterMs(new Date(Date.now() + 60_000).toUTCString())).toBeGreaterThan(0);
    expect(parseRetryAfterMs('invalid')).toBeNull();
    expect(parseRetryAfterMs('0')).toBeNull();
    expect(isValidPrm('12345678901234')).toBe(true);
    expect(isValidPrm('123')).toBe(false);
    expect(maskPrm('12345678901234')).toBe('••••••••••1234');
    expect(maskPrm('123')).toBe('123');
    expect(maskPrm('')).toBeNull();

    expect(
      getConsoApiEnvConfig({
        CONSO_API_TOKEN: 'tok',
        CONSO_API_PRM: '12345678901234',
        CONSO_API_SUBSCRIBED_KVA: '9',
      })
    ).toMatchObject({ configured: true, subscribedKva: 9 });

    expect(parseConsoTimestamp('2026-11-20', 'daily_kwh')?.dateKey).toBe('2026-11-20');
    expect(parseConsoTimestamp('2026-11-20 14:30:00', 'load_curve_30m')?.dateKey).toBe('2026-11-20');
    expect(parseConsoTimestamp('2026-11-20T14:30:00Z', 'load_curve_30m')?.dateKey).toBe('2026-11-20');
    expect(parseConsoTimestamp('invalid', 'daily_kwh')).toBeNull();

    const v5 = parseConsoApiResponse(
      {
        meter_reading: {
          usage_point_id: '12345678901234',
          reading_type: { unit: 'Wh' },
          interval_reading: [
            { date: '2026-11-20 00:30:00', value: '500' },
            { date: '2026-11-20 00:30:00', value: '500' }, // dedup
          ],
        },
      },
      'load_curve_30m'
    );
    expect(v5).toHaveLength(1);
    expect(v5[0]).toMatchObject({ energyKwh: 0.5, powerW: 1000 });

    const cfg = {
      configured: true,
      prm: '12345678901234',
      token: 'tok',
      subscribedKva: 6,
      baseUrl: 'https://conso.boris.sh/api',
    };

    const customFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            idPrm: '12345678901234',
            grandeur: [{ unite: 'kWh', points: [{ d: '2026-11-20', v: 12.5 }] }],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            idPrm: '12345678901234',
            grandeur: [{ unite: 'kVA', points: [{ d: '2026-11-20', v: 4.2 }] }],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            idPrm: '12345678901234',
            grandeur: [{ unite: 'W', points: [{ d: '2026-11-20 01:00:00', v: 800 }] }],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'bad token' }), { status: 401 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'rate limited' }), {
          status: 429,
          headers: { 'retry-after': '60' },
        })
      );

    expect(await fetchConsoDailyConsumption(cfg, '2026-11-19', '2026-11-20', customFetch)).toHaveLength(
      1
    );
    expect(await fetchConsoDailyMaxPower(cfg, '2026-11-19', '2026-11-20', customFetch)).toMatchObject([
      { powerW: 4200 },
    ]);
    expect(await fetchConsoLoadCurve(cfg, '2026-11-19', '2026-11-20', customFetch)).toMatchObject([
      { powerW: 800, energyKwh: 0.4 },
    ]);

    await expect(
      fetchConsoDailyConsumption(cfg, '2026-11-19', '2026-11-20', customFetch)
    ).rejects.toMatchObject({ isAuthError: true, status: 401 });
    await expect(
      fetchConsoDailyConsumption(cfg, '2026-11-19', '2026-11-20', customFetch)
    ).rejects.toMatchObject({ isRateLimited: true, status: 429, retryAfterMs: 60_000 });
    expect(new ConsoApiHttpError(500, 'err').status).toBe(500);
  });

  it('covers Somfy region/URL/setup errors (401/429/500), Kelvin/battery normalization & multi-gateway fallback', async () => {
    expect(normalizeSomfyRegion('na')).toBe('na');
    expect(normalizeSomfyRegion('au')).toBe('oc');
    expect(normalizeSomfyRegion('unknown')).toBe('eu');
    expect(getSomfyBaseUrl('eu', 'https://custom.overkiz.local/')).toBe('https://custom.overkiz.local');

    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ errorCode: 'NOT_AUTHENTICATED' }), { status: 401 }));
    await expect(fetchSomfySetup('https://somfy.test', 'cookie=1')).rejects.toThrow(/expir/i);

    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ errorCode: 'TOO_MANY_REQUESTS' }), { status: 429 }));
    await expect(fetchSomfySetup('https://somfy.test', 'cookie=1')).rejects.toThrow(/429/);

    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Boom' }), { status: 500 }));
    await expect(fetchSomfySetup('https://somfy.test', 'cookie=1')).rejects.toThrow(/500/);

    const places = new Map([['p1', 'Salon']]);
    for (const batt of ['full', 'normal', 'low', 'verylow', 'weird'] as const) {
      const normalized = normalizeSomfyDevice(
        {
          deviceURL: `io://gw-1/${batt}`,
          label: `Capteur ${batt}`,
          placeOID: 'p1',
          available: true,
          uiClass: 'TemperatureSensor',
          widget: 'TemperatureSensor',
          states: [
            { name: 'core:TemperatureState', value: 294.65 },
            { name: 'core:BatteryState', value: batt },
            { name: 'core:CustomObj', value: { ok: true } },
            { name: 'core:Empty', value: null },
          ],
        },
        places,
        true,
        {
          byGatewayId: new Map([['gw-1', { gatewayId: 'gw-1', ipAddress: '192.168.1.50', macAddress: 'AA:BB:CC:DD:EE:FF' }]]),
          defaultGateway: null,
        }
      );
      expect(normalized?.tempC).toBe(21.5);
    }

    expect(extractSomfyGatewayId('io://1234-5678-9012/1')).toBe('1234-5678-9012');
    expect(extractSomfyGatewayId('invalid')).toBeNull();
    const gwNet = extractSomfyGatewayNetworks(
      {
        gateways: [
          { gatewayId: 'gw-a', connectivity: { status: 'OK' } },
          { gatewayId: 'gw-b', connectivity: { status: 'OK' } },
        ],
      },
      { gatewayIp: '192.168.1.99', gatewayMac: 'aa-bb-cc-dd-ee-ff' }
    );
    expect(gwNet.defaultGateway?.ipAddress).toBe('192.168.1.99');
  });

  it('covers Home Connect env helpers and 429 rate-limit bailout during full inventory sync', async () => {
    vi.stubEnv('SIEMENS_HOME_CONNECT_CLIENT_ID', 'hc-id');
    vi.stubEnv('SIEMENS_HOME_CONNECT_CLIENT_SECRET', 'hc-sec');
    vi.stubEnv('SIEMENS_HOME_CONNECT_ENV', 'sim');
    expect(getHomeConnectConfig().defaultEnv).toBe('simulator');
    expect(getHomeConnectBaseUrl('simulator')).toContain('simulator');
    expect(getHomeConnectBaseUrl('cn')).toContain('home-connect.cn');
    expect(makeHomeConnectDeviceId('BOSCH-WASHER/123')).toBe('hc_BOSCH-WASHER123');
    expect(parseHomeConnectEnumTail('BSH.Common.EnumType.OperationState.Run')).toBe('Run');
    expect(formatHomeConnectProgramName('Dishcare.Dishwasher.Program.Eco50')).toBeTruthy();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/homeappliances')) {
        return new Response(
          JSON.stringify({
            data: {
              homeappliances: [
                { haId: 'HC-1', name: 'Washer', type: 'Washer', brand: 'Bosch', vib: 'W1', connected: true },
                { haId: 'HC-2', name: 'Dryer', type: 'Dryer', brand: 'Bosch', vib: 'D1', connected: true },
                { haId: 'HC-3', name: 'Fridge', type: 'FridgeFreezer', brand: 'Siemens', vib: 'F1', connected: true },
                { haId: 'HC-4', name: 'Oven', type: 'Oven', brand: 'Bosch', vib: 'O1', connected: true },
              ],
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/HC-1/status')) {
        return new Response(
          JSON.stringify({
            data: {
              status: [{ key: 'BSH.Common.Status.OperationState', value: 'BSH.Common.EnumType.OperationState.Run' }],
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/HC-1/programs/active')) {
        return new Response(JSON.stringify({ error: { key: 'TooManyRequests' } }), { status: 429 });
      }
      if (url.includes('/HC-2/status')) {
        return new Response(JSON.stringify({ error: { key: 'TooManyRequests' } }), { status: 429 });
      }
      return new Response(JSON.stringify({ data: { settings: [] } }), { status: 200 });
    });
    const hcInv = await fetchHomeConnectInventory({
      env: 'prod',
      accessToken: 'hc-tok',
      mode: 'full',
    });
    expect(hcInv.devices.length).toBe(4);

    // Non-JSON / error paths in Somfy & Home Connect
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/login')) {
        return new Response('not-json', { status: 500 });
      }
      if (url.includes('/setup')) {
        return new Response('not-json', { status: 502 });
      }
      if (url.includes('/history/executions')) {
        return new Response('not-json', { status: 200 });
      }
      return new Response('not-json', { status: 500 });
    });
    await expect(
      somfyCloudLogin({
        email: 's@example.com',
        password: 'pw',
        region: 'eu',
        baseUrl: 'https://somfy.test',
        gatewayIp: null,
        gatewayMac: null,
        configured: true,
      })
    ).rejects.toThrow(/500/);
    await expect(fetchSomfySetup('https://somfy.test', 'cookie=1')).rejects.toThrow(/502/);
    expect(await fetchSomfyHistoryExecutions('https://somfy.test', 'cookie=1')).toEqual([]);

    vi.stubEnv('SIEMENS_HOME_CONNECT_CLIENT_ID', 'hc-id');
    vi.stubEnv('SIEMENS_HOME_CONNECT_CLIENT_SECRET', 'hc-sec');
    await expect(
      exchangeHomeConnectCodeForTokens({ env: 'prod', code: 'bad', redirectUri: 'https://app/cb' })
    ).rejects.toThrow(/500/);
    await expect(refreshHomeConnectAccessToken({ env: 'prod', refreshToken: 'bad' })).rejects.toThrow(/500/);
  });
});
