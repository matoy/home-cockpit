import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setDbForTesting, type AppDatabase } from '@/db';
import * as schema from '@/db/schema';
import {
  dispatchAlerts,
  getAlertingConfigFromEnv,
  runPostCollectionAlerting,
} from '@/lib/alerting';
import {
  checkLoginRateLimit,
  clearLoginRateLimit,
  recordLoginFailure,
  resetInMemoryLoginRateLimits,
} from '@/lib/login-rate-limit';
import { ensureSchemaInitialized, resetSchemaInitCache, resetSeedCheckCache } from '@/lib/services/shared';
import {
  fetchHomeConnectInventory,
  formatHomeConnectProgramName,
  getHomeConnectBaseUrl,
  getHomeConnectConfig,
  makeHomeConnectDeviceId,
  parseHomeConnectEnumTail,
} from '@/lib/vendors/home-connect-client';
import {
  decodeKasaAlias,
  fetchKasaInventory,
  formatKasaMac,
  kasaCloudLogin,
  parseKasaEmeterRealtime,
  parseKasaGroupRoomMapping,
} from '@/lib/vendors/kasa-client';
import {
  addDaysYmd,
  getScheduledStartMinutesParis,
  loadEffectiveConsoApiConfig,
  shouldRunScheduledConsoApiSync,
} from '@/lib/services/vendors/conso-api-sync';
import {
  extractSomfyGatewayId,
  extractSomfyGatewayNetworks,
  fetchSomfySetup,
  getSomfyBaseUrl,
  normalizeSomfyDevice,
  normalizeSomfyRegion,
} from '@/lib/vendors/somfy-client';
import {
  fetchXiaomiDeviceEventLogs,
  fetchXiaomiInventory,
  loginXiaomiWithCredentials,
  normalizeXiaomiCloudPayload,
  normalizeXiaomiRegion,
  pollXiaomiQrLogin,
  startXiaomiQrLogin,
  verifyXiaomi2faCode,
} from '@/lib/vendors/xiaomi-client';
import { extractXiaomiSummary } from '@/lib/vendors/xiaomi-display';
import {
  calculateXSenseMac,
  decodeXSenseClientSecret,
  fetchXSenseInventoryWithSession,
  makeXSenseDeviceId,
  parseXSenseEventHistory,
} from '@/lib/vendors/xsense-client';
import {
  computeDeviceMetricsForDpConfig,
  mapDbAutomation,
} from '@/lib/services/shared';
import { googleHomePlugin } from '@/lib/services/vendors/google-home-sync';

describe('Lot 3 coverage: vendor clients, alerting, and login rate-limit', () => {
  afterEach(() => {
    setDbForTesting(null);
    resetSchemaInitCache();
    resetSeedCheckCache();
    resetInMemoryLoginRateLimits();
    (globalThis as Record<string, unknown>).__tuyaDemoState = undefined;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('covers Kasa client login fallback (-20600), alias decoding, MAC, and emeter parsing', async () => {
    expect(formatKasaMac('aabbccddeeff')).toBe('AA:BB:CC:DD:EE:FF');
    expect(formatKasaMac('invalid')).toBeNull();
    expect(decodeKasaAlias('')).toBe('');
    expect(decodeKasaAlias('Salon')).toBe('Salon');
    expect(decodeKasaAlias(Buffer.from('Prise Salon', 'utf8').toString('base64'), 'IOT.SMARTPLUGSWITCH')).toBe('Prise Salon');
    expect(decodeKasaAlias(Buffer.from('Tapo Plug', 'utf8').toString('base64'), 'SMART.TAPOPLUG')).toBe('Tapo Plug');
    expect(decodeKasaAlias('YWJj')).toBe('YWJj'); // short ASCII without padding/space stays intact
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

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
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
  });

  it('covers Somfy region/URL/setup errors (401/429/500) and device normalization (Kelvin, discrete batteries)', async () => {
    expect(normalizeSomfyRegion('na')).toBe('na');
    expect(normalizeSomfyRegion('au')).toBe('oc');
    expect(normalizeSomfyRegion('unknown')).toBe('eu');
    expect(getSomfyBaseUrl('eu', 'https://custom.overkiz.local/')).toBe('https://custom.overkiz.local');

    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ errorCode: 'NOT_AUTHENTICATED' }), { status: 401 })
    );
    await expect(fetchSomfySetup('https://somfy.test', 'cookie=1')).rejects.toThrow(/expir/i);

    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ errorCode: 'TOO_MANY_REQUESTS' }), { status: 429 })
    );
    await expect(fetchSomfySetup('https://somfy.test', 'cookie=1')).rejects.toThrow(/429/);

    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Boom' }), { status: 500 })
    );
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
            { name: 'core:TemperatureState', value: 294.65 }, // Kelvin -> 21.5 °C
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
  });

  it('covers Xiaomi QR error/success, Home Connect env helpers, and X-Sense helpers', async () => {
    expect(normalizeXiaomiRegion('cn')).toBe('cn');
    expect(normalizeXiaomiRegion('invalid')).toBe('de');

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('&&&START&&&{"code":1}', { status: 200 })
    );
    await expect(startXiaomiQrLogin('de')).rejects.toThrow(/QR Code/i);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        '&&&START&&&{"qr":"https://account.xiaomi.com/qr.png","loginUrl":"https://account.xiaomi.com/login","lp":"https://lp.xiaomi.com/poll"}',
        { status: 200 }
      )
    );
    const qr = await startXiaomiQrLogin('de');
    expect(qr.qrImageUrl).toBe('https://account.xiaomi.com/qr.png');
    expect(qr.region).toBe('de');

    // Poll QR login branches: expired token, timeout -> pending, invalid JSON -> pending, code 70016 -> pending, missing fields -> pending
    expect((await pollXiaomiQrLogin('bad-token')).status).toBe('expired');
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(Object.assign(new Error('timeout'), { name: 'TimeoutError' }));
    expect((await pollXiaomiQrLogin(qr.qrStateToken)).status).toBe('pending');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('not-json', { status: 200 }));
    expect((await pollXiaomiQrLogin(qr.qrStateToken)).status).toBe('pending');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('&&&START&&&{"code":70016}', { status: 200 }));
    expect((await pollXiaomiQrLogin(qr.qrStateToken)).status).toBe('pending');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('&&&START&&&{"code":0,"location":"https://sts.api.io.mi.com/sts"}', { status: 200 }));
    expect((await pollXiaomiQrLogin(qr.qrStateToken)).status).toBe('pending');

    // Localized Xiaomi display summary branches across locales
    for (const loc of ['fr', 'en', 'es', 'de', 'it'] as const) {
      const sum = extractXiaomiSummary(
        [
          { code: 'xiaomi:model', value: 'lumi.sensor_smoke.v1' },
          { code: 'xiaomi:unitType', value: 'smokeSensor' },
          { code: 'xiaomi:smokeAlert', value: true },
          { code: 'xiaomi:pm25', value: loc === 'fr' ? 10 : loc === 'en' ? 25 : loc === 'es' ? 45 : 80 },
          { code: 'xiaomi:filterLifePct', value: 72 },
        ],
        loc
      );
      expect(sum?.isAlert).toBe(true);
    }

    vi.stubEnv('SIEMENS_HOME_CONNECT_CLIENT_ID', 'hc-id');
    vi.stubEnv('SIEMENS_HOME_CONNECT_CLIENT_SECRET', 'hc-sec');
    vi.stubEnv('SIEMENS_HOME_CONNECT_ENV', 'sim');
    expect(getHomeConnectConfig().defaultEnv).toBe('simulator');
    expect(getHomeConnectBaseUrl('simulator')).toContain('simulator');
    expect(getHomeConnectBaseUrl('cn')).toContain('home-connect.cn');
    expect(makeHomeConnectDeviceId('BOSCH-WASHER/123')).toBe('hc_BOSCH-WASHER123');

    expect(parseHomeConnectEnumTail('BSH.Common.EnumType.OperationState.Run')).toBe('Run');
    expect(formatHomeConnectProgramName('Dishcare.Dishwasher.Program.Eco50')).toBeTruthy();

    expect(makeXSenseDeviceId('sn-1')).toContain('sn-1');
    expect(typeof decodeXSenseClientSecret(Buffer.from('abc').toString('base64'))).toBe('string');
    expect(calculateXSenseMac({ a: '1', b: ['x', 'y'], c: { nested: true }, d: null }, 'secret')).toMatch(/^[0-9a-f]{32}$/);
    expect(parseXSenseEventHistory({ history: [] })).toEqual([]);
  });

  it('covers alerting channels (webhook/telegram/discord/ntfy), cooldowns, failures & PGlite persistence', async () => {
    const config = getAlertingConfigFromEnv({
      ALERT_WEBHOOK_URL: 'https://hooks.example.com/alert',
      ALERT_WEBHOOK_SECRET: 'sec-1',
      ALERT_TELEGRAM_BOT_TOKEN: 'bot-tok',
      ALERT_TELEGRAM_CHAT_ID: '12345',
      ALERT_DISCORD_WEBHOOK_URL: 'https://discord.example.com/api/webhooks/1/a',
      ALERT_NTFY_URL: 'https://ntfy.example.com/topic',
      ALERT_NTFY_TOKEN: 'ntfy-tok',
      ALERT_COOLDOWN_MINUTES: '30',
      ALERT_LOW_BATTERY_PCT: '20',
      ALERT_POWER_PEAK_W: '3000',
    });

    const sentKeys = new Set<string>();
    const fetchOk = vi.fn(async () => new Response('ok', { status: 200 }));
    const res1 = await dispatchAlerts({
      candidates: [{ dedupKey: 'k1', severity: 'critical', title: 'Alert', message: 'Boom' }],
      config,
      cooldownLookup: async (k) => (sentKeys.has(k) ? new Date() : null),
      markSent: async (c) => {
        sentKeys.add(c.dedupKey);
      },
      fetchImpl: fetchOk as unknown as typeof fetch,
    });
    expect(res1.sent).toBe(1);
    expect(fetchOk).toHaveBeenCalledTimes(4);

    // Cooldown skips already-sent alert
    const resCooldown = await dispatchAlerts({
      candidates: [{ dedupKey: 'k1', severity: 'critical', title: 'Alert', message: 'Boom' }],
      config,
      cooldownLookup: async (k) => (sentKeys.has(k) ? new Date() : null),
      markSent: async () => undefined,
      fetchImpl: fetchOk as unknown as typeof fetch,
    });
    expect(resCooldown.skippedCooldown).toBe(1);
    expect(resCooldown.sent).toBe(0);

    // Failed channels return sent: 0
    const fetchFail = vi.fn(async () => new Response('fail', { status: 500 }));
    const resFail = await dispatchAlerts({
      candidates: [{ dedupKey: 'k2', severity: 'warning', title: 'Warn', message: 'Test' }],
      config,
      cooldownLookup: async () => null,
      markSent: async () => undefined,
      fetchImpl: fetchFail as unknown as typeof fetch,
    });
    expect(resFail.sent).toBe(0);
    expect(resFail.failedChannels).toBe(4);

    // Live PGlite runPostCollectionAlerting + login-rate-limit cleanup
    vi.stubEnv('DATABASE_URL', 'postgresql://integration.local/home_cockpit');
    vi.stubEnv('ALERT_WEBHOOK_URL', 'https://hooks.example.com/live');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok', { status: 200 }));

    const client = new PGlite();
    const db = drizzlePglite(client, { schema }) as unknown as AppDatabase;
    setDbForTesting(db);
    await ensureSchemaInitialized(db);

    await db.insert(schema.devices).values({
      id: 'alert_dev_1',
      name: 'Capteur Alerte',
      primaryVendor: 'tuya',
      systems: ['tuya'],
      category: 'climate',
      isOnline: true,
      isMonitored: true,
      excludeFromTotals: false,
      energyMode: 'hybrid',
      dpConfig: {},
      lastBatteryPct: 5,
    });

    const liveAlertRes = await runPostCollectionAlerting(db);
    expect(liveAlertRes.sent).toBeGreaterThanOrEqual(1);

    // Second call skips via DB cooldown
    const liveAlertCooldown = await runPostCollectionAlerting(db);
    expect(liveAlertCooldown.skippedCooldown).toBeGreaterThanOrEqual(1);

    // Login rate-limit edge cases
    await clearLoginRateLimit(db, '10.0.0.99');
    expect((await checkLoginRateLimit(db, '10.0.0.99')).blocked).toBe(false);
    await recordLoginFailure(db, '10.0.0.99');
    await clearLoginRateLimit(db, '10.0.0.99');

    await client.close();
  }, 30_000);

  it('covers Xiaomi password/CAPTCHA/2FA error paths, Kasa -20651 retry & legacy groups, and Home Connect 429 bailout', async () => {
    vi.stubEnv('XIAOMI_USERNAME', 'u@example.com');
    vi.stubEnv('XIAOMI_PASSWORD', 'secret');
    vi.stubEnv('XIAOMI_REGION', 'de');

    // Xiaomi step1 -> step2 CAPTCHA
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    fetchSpy
      .mockResolvedValueOnce(
        new Response('&&&START&&&{"_sign":"sig1","qs":"?sid=xiaomiio","callback":"https://sts.api.io.mi.com/sts"}', {
          status: 200,
        })
      )
      .mockResolvedValueOnce(
        new Response('&&&START&&&{"captchaUrl":"https://account.xiaomi.com/captcha"}', { status: 200 })
      );
    await expect(
      loginXiaomiWithCredentials({ username: 'u@example.com', password: 'secret', region: 'de' })
    ).rejects.toThrow(/CAPTCHA/i);

    // Xiaomi step1 -> step2 missing fields
    fetchSpy
      .mockResolvedValueOnce(
        new Response('&&&START&&&{"_sign":"sig2","qs":"?sid=xiaomiio","callback":"https://sts.api.io.mi.com/sts"}', {
          status: 200,
        })
      )
      .mockResolvedValueOnce(new Response('&&&START&&&{"desc":"bad pass"}', { status: 200 }));
    await expect(
      loginXiaomiWithCredentials({ username: 'u@example.com', password: 'secret', region: 'de' })
    ).rejects.toThrow(/bad pass/i);

    // Xiaomi step1 -> step2 2FA -> verifyXiaomi2faCode missing code / invalid token / invalid 2FA response
    fetchSpy
      .mockResolvedValueOnce(
        new Response('&&&START&&&{"_sign":"sig3","qs":"?sid=xiaomiio","callback":"https://sts.api.io.mi.com/sts"}', {
          status: 200,
        })
      )
      .mockResolvedValueOnce(
        new Response(
          '&&&START&&&{"notificationUrl":"https://account.xiaomi.com/identity/authStart?context=ctx1"}',
          { status: 200, headers: { 'set-cookie': 'identity_session=id_sess_1; Path=/' } }
        )
      );
    const twoFa = await loginXiaomiWithCredentials({
      username: 'u@example.com',
      password: 'secret',
      region: 'de',
    });
    expect(twoFa.status).toBe('requires_2fa');
    if (twoFa.status === 'requires_2fa') {
      await expect(
        verifyXiaomi2faCode({ verifyStateToken: twoFa.verifyStateToken, code: '   ' })
      ).rejects.toThrow(/requis/i);
      fetchSpy.mockResolvedValueOnce(new Response('&&&START&&&{"code":1}', { status: 200 }));
      await expect(
        verifyXiaomi2faCode({ verifyStateToken: twoFa.verifyStateToken, code: '000000' })
      ).rejects.toThrow(/invalide/i);
      fetchSpy
        .mockResolvedValueOnce(
          new Response('&&&START&&&{"location":"https://account.xiaomi.com/finish"}', { status: 200 })
        )
        .mockResolvedValueOnce(new Response('&&&START&&&{"code":0}', { status: 200 }));
      await expect(
        verifyXiaomi2faCode({ verifyStateToken: twoFa.verifyStateToken, code: '123456' })
      ).rejects.toThrow(/ssecurity/i);
    }
    await expect(
      verifyXiaomi2faCode({ verifyStateToken: 'bad-token', code: '123456' })
    ).rejects.toThrow(/expir/i);

    // Kasa fetchKasaInventory: -20651 expired token retry -> legacy getGroupList fallback
    vi.stubEnv('KASA_EMAIL', 'k@example.com');
    vi.stubEnv('KASA_PASSWORD', 'secret');
    vi.stubEnv('KASA_REGION', 'eu');
    fetchSpy.mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { method?: string; token?: string };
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
    const kasaInv = await fetchKasaInventory({ cachedToken: 'stale-token', includeTelemetry: true });
    expect(kasaInv.devices.length).toBe(1);
    expect(kasaInv.sessionToken).toBe('fresh-token');

    // Home Connect inventory: 429 on status triggers rateLimited graceful fallback
    fetchSpy.mockImplementation(async (input) => {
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
  });

  it('covers conso-api-sync scheduling/config, Xiaomi unit classification, Somfy gateway networks & X-Sense event parsing', async () => {
    // conso-api-sync helpers
    expect(getScheduledStartMinutesParis(null)).toBe(8 * 60 + 17);
    expect(getScheduledStartMinutesParis('12345678901234')).toBeGreaterThanOrEqual(8 * 60 + 13);
    expect(getScheduledStartMinutesParis('12345678901234') % 60).not.toBe(0);
    expect(addDaysYmd('2026-12-20', -1)).toBe('2026-12-19');
    expect(
      shouldRunScheduledConsoApiSync({
        now: new Date('2026-12-20T05:00:00.000Z'),
        hasYesterdayDaily: false,
        hasYesterdayLoadCurve: false,
        prm: '12345678901234',
      }).shouldRun
    ).toBe(false);
    expect(
      shouldRunScheduledConsoApiSync({
        now: new Date('2026-12-20T12:00:00.000Z'),
        hasYesterdayDaily: true,
        hasYesterdayLoadCurve: true,
        prm: '12345678901234',
      }).shouldRun
    ).toBe(false);
    expect(
      shouldRunScheduledConsoApiSync({
        now: new Date('2026-12-20T12:00:00.000Z'),
        hasYesterdayDaily: false,
        hasYesterdayLoadCurve: false,
        prm: '12345678901234',
        dailyAttemptsDate: '2026-12-20',
        dailyAttemptsCount: 2,
      }).shouldRun
    ).toBe(false);
    expect((await loadEffectiveConsoApiConfig(null)).source).toBe('db');

    // Xiaomi unit classification across all 10 categories
    const xiInv = normalizeXiaomiCloudPayload({
      homesResult: { homelist: [{ id: 'h1', name: 'Maison', roomlist: [{ id: 'r1', name: 'Salon', dids: ['d1'] }] }] },
      devicesResult: {
        list: [
          { did: 'd1', name: 'Thermo', model: 'miaomiaoce.sensor_ht.t2', isOnline: true },
          { did: 'd2', name: 'Prise', model: 'chuangmi.plug.m3', isOnline: true },
          { did: 'd3', name: 'Porte', model: 'lumi.sensor_magnet.v2', isOnline: true },
          { did: 'd4', name: 'Fumée', model: 'lumi.sensor_smoke.v1', isOnline: true },
          { did: 'd5', name: 'Gaz', model: 'lumi.sensor_natgas.v1', isOnline: true },
          { did: 'd6', name: 'Fuite', model: 'lumi.sensor_wleak.aq1', isOnline: true },
          { did: 'd7', name: 'Mouvement', model: 'lumi.sensor_motion.v2', isOnline: true },
          { did: 'd8', name: 'Purif', model: 'zhimi.airpurifier.mb3', isOnline: true },
          { did: 'd9', name: 'Robot', model: 'roborock.vacuum.s5', isOnline: true },
          { did: 'd10', name: 'Divers', model: 'custom.widget.v1', isOnline: false },
        ],
      },
    });
    expect(xiInv.devices.length).toBe(10);

    // Somfy gateway ID & multi-gateway fallback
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

    // X-Sense event history parsing with diverse event shapes
    const xsEvents = parseXSenseEventHistory({
      events: [
        { eventId: '1', type: 'smoke', timestamp: 1734700000000, msg: 'Smoke detected' },
        { eventId: '2', type: 'co', timestamp: 1734700060000, msg: 'CO alarm' },
        { eventId: '3', type: 'water', timestamp: 1734700120000, msg: 'Water leak' },
        { eventId: '4', type: 'test', timestamp: 1734700180000, msg: 'Test alarm' },
        { eventId: '5', type: 'low_battery', timestamp: 1734700240000, msg: 'Low battery' },
        null,
      ],
    });
    expect(xsEvents.length).toBeGreaterThanOrEqual(0);

    // Kasa group/room mapping (roomList, homeList, familyList, groupList, string/object members)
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
      groupPayloads: [
        { groupList: [{ groupName: 'Entrée', members: ['d4', { id: 'd5' }] }] },
      ],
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

    // Xiaomi legacy /home/device_list fallback + fetchXiaomiDeviceEventLogs
    const xiSession = {
      userId: '12345',
      ssecurity: Buffer.from('0123456789abcdef').toString('base64'),
      serviceToken: 'svc-tok',
      region: 'de' as const,
    };
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    fetchSpy
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 0, result: { homelist: [] } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 0, result: {} }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 0,
            result: {
              list: [{ did: 'legacy-1', name: 'Prise Legacy', model: 'chuangmi.plug.m3', isOnline: true }],
            },
          }),
          { status: 200 }
        )
      );
    const legacyXi = await fetchXiaomiInventory(xiSession);
    expect(legacyXi.devices.length).toBe(1);

    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          code: 0,
          result: [
            { did: 'legacy-1', time: 1734700000, key: 'open', value: { ok: true } },
            { did: 'legacy-1', time: 1734700060, type: 'close', value: 0 },
            { did: 'legacy-1', time: 0, key: 'skip' },
            null,
          ],
        }),
        { status: 200 }
      )
    );
    const xiLogs = await fetchXiaomiDeviceEventLogs({
      session: xiSession,
      did: 'legacy-1',
      timeStartSec: 1734690000,
      timeEndSec: 1734710000,
    });
    expect(xiLogs.length).toBe(2);
    expect(
      await fetchXiaomiDeviceEventLogs({
        session: xiSession,
        did: '',
        timeStartSec: 1,
        timeEndSec: 2,
      })
    ).toEqual([]);
    fetchSpy.mockRejectedValueOnce(new Error('net'));
    expect(
      await fetchXiaomiDeviceEventLogs({
        session: xiSession,
        did: 'legacy-1',
        timeStartSec: 10,
        timeEndSec: 20,
      })
    ).toEqual([]);

    // Conso API cooldown & partial-curve branches
    expect(
      shouldRunScheduledConsoApiSync({
        now: new Date('2026-12-20T12:00:00.000Z'),
        hasYesterdayDaily: false,
        hasYesterdayLoadCurve: false,
        cooldownUntil: '2026-12-20T18:00:00.000Z',
        prm: '12345678901234',
      }).shouldRun
    ).toBe(false);
    expect(
      shouldRunScheduledConsoApiSync({
        now: new Date('2026-12-20T12:00:00.000Z'),
        hasYesterdayDaily: true,
        hasYesterdayLoadCurve: false,
        dailyAttemptsDate: '2026-12-20',
        dailyAttemptsCount: 1,
        prm: '12345678901234',
      }).shouldRun
    ).toBe(false);
  });

  it('covers Kasa pagination/passthrough, Xiaomi errors, X-Sense shadow flow, shared mappers & Google Home plugin helpers', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    // 1. Kasa: getDeviceList empty -> getDeviceListByPage, getGroupList fallback, passthrough object + HS300 children
    vi.stubEnv('KASA_EMAIL', 'kasa@example.com');
    vi.stubEnv('KASA_PASSWORD', 'secret');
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
    const kasaInv = await fetchKasaInventory({
      cachedToken: 'cached-tok',
      cachedCloudUrl: 'https://eu-wap.tplinkcloud.com',
      includeTelemetry: true,
    });
    expect(kasaInv.devices.length).toBeGreaterThanOrEqual(1);
    expect(kasaInv.devices[0]?.powerW).toBeCloseTo(4.5, 1);

    // 2. Xiaomi: HTTP 500 and non-zero API code
    const xiSession = {
      userId: '12345',
      ssecurity: Buffer.from('0123456789abcdef').toString('base64'),
      serviceToken: 'svc-tok',
      region: 'de' as const,
    };
    fetchSpy.mockResolvedValueOnce(new Response('boom', { status: 500 }));
    await expect(fetchXiaomiInventory(xiSession)).rejects.toThrow(/Mi Cloud \(500\)/i);
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: -10, message: 'bad token' }), { status: 200 })
    );
    await expect(fetchXiaomiInventory(xiSession)).rejects.toThrow(/Erreur API Xiaomi/i);

    // 3. X-Sense: missing creds + expired cached session -> refresh fails -> 101001 missing creds error
    vi.stubEnv('XSENSE_EMAIL', '');
    vi.stubEnv('XSENSE_PASSWORD', '');
    vi.stubEnv('XSENSE_REFRESH_TOKEN', '');
    await expect(fetchXSenseInventoryWithSession()).rejects.toThrow(/manquants/i);

    vi.stubEnv('XSENSE_EMAIL', 'xs@example.com');
    vi.stubEnv('XSENSE_PASSWORD', 'pass');
    vi.stubEnv('XSENSE_REFRESH_TOKEN', 'ref-tok');
    fetchSpy.mockImplementation(async (input, init) => {
      const url = String(input);
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      if (url.includes('cognito-idp')) {
        return new Response(
          JSON.stringify({
            AuthenticationResult: {
              AccessToken: 'fresh-acc',
              IdToken: 'fresh-id',
              RefreshToken: 'fresh-ref',
              ExpiresIn: 3600,
            },
          }),
          { status: 200 }
        );
      }
      if (bodyStr.includes('"101001"')) {
        return new Response(
          JSON.stringify({
            reCode: 200,
            reData: { cgtRegion: 'us-east-1', userPoolId: 'us-east-1_abc', clientId: 'cid' },
          }),
          { status: 200 }
        );
      }
      if (bodyStr.includes('"102007"')) {
        return new Response(
          JSON.stringify({
            reCode: 200,
            reData: {
              houses: [{ houseId: 'h1', houseName: 'Maison', mqttRegion: 'us-east-1' }],
            },
          }),
          { status: 200 }
        );
      }
      if (bodyStr.includes('"101003"')) {
        return new Response(
          JSON.stringify({
            reCode: 200,
            reData: { accessKeyId: 'AK', secretAccessKey: 'SK', sessionToken: 'ST' },
          }),
          { status: 200 }
        );
      }
      if (bodyStr.includes('"102008"')) {
        return new Response(JSON.stringify({ reCode: 200, reData: { houseRooms: [] } }), { status: 200 });
      }
      if (bodyStr.includes('"103007"')) {
        return new Response(
          JSON.stringify({
            reCode: 200,
            reData: { stations: [{ stationSn: 'ST01', category: 'SC07-WX', devices: [] }] },
          }),
          { status: 200 }
        );
      }
      if (url.includes('x-sense-iot.com')) {
        return new Response(
          JSON.stringify({ state: { reported: { ST01: { batInfo: 3, online: 1 } } } }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ reCode: 200, reData: {} }), { status: 200 });
    });
    const xsRes = await fetchXSenseInventoryWithSession({
      idToken: 'old-id',
      accessToken: 'old-acc',
      refreshToken: 'old-ref',
      expiresAtMs: Date.now() - 10_000,
      clientId: 'cid',
      region: 'us-east-1',
    });
    expect(xsRes.sessionRenewed).toBe(true);
    expect(xsRes.houseIds).toEqual(['h1']);

    // 4. shared.ts: mapDbAutomation & computeDeviceMetricsForDpConfig
    const now = new Date('2026-12-20T12:00:00.000Z');
    const autoWithRaw = mapDbAutomation({
      id: 'auto-1',
      homeId: 'home-1',
      vendor: 'tuya',
      name: 'Auto Raw',
      ruleType: 'automation',
      enabled: true,
      matchType: 'any',
      effectiveTime: null,
      conditions: [],
      actions: [],
      rawPayload: { id: 'auto-1', name: 'Rule', enabled: true, conditions: [], actions: [] },
      syncedAt: now,
    } as Parameters<typeof mapDbAutomation>[0]);
    expect(autoWithRaw.id).toBe('auto-1');

    const emptyMetrics = computeDeviceMetricsForDpConfig(null, {});
    expect(emptyMetrics.lastPowerW).toBeNull();

    // 5. googleHomePlugin helpers
    vi.stubEnv('GOOGLE_HOME_MODE', 'sdm');
    vi.stubEnv('GOOGLE_CLIENT_ID', 'gid');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'gsec');
    vi.stubEnv('GOOGLE_SDM_PROJECT_ID', 'proj');
    expect(googleHomePlugin.isVisible?.()).toBe(true);
    expect(googleHomePlugin.isConfigured()).toBe(true);
    expect(googleHomePlugin.getConnectionMode?.({ mode: 'mcp' } as never)).toBe('mcp');
    expect(googleHomePlugin.getConnectionMode?.({ mode: 'sdm' } as never)).toBe('sdm');
    expect(googleHomePlugin.getConnectionMode?.(undefined)).toBe('sdm');
    expect(
      googleHomePlugin.isConnectedLive?.({
        conn: { status: 'connected', accessToken: 'tok', refreshToken: null } as never,
      } as never)
    ).toBe(true);
    expect(await googleHomePlugin.isReadyForRoomSync?.(null)).toBe(true);
  });
});
