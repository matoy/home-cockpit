import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  calculateXSenseMac,
  decodeXSenseClientSecret,
  fetchXSenseEventHistory,
  fetchXSenseInventoryWithSession,
  getXSenseConfig,
  makeXSenseDeviceId,
  normalizeXSenseInventory,
  parseXSenseEventHistory,
} from '@/lib/vendors/xsense-client';
import {
  decryptXiaomiResponseBody,
  deriveXiaomiSignedNonce,
  fetchXiaomiDeviceEventLogs,
  fetchXiaomiInventory,
  generateXiaomiNonce,
  getXiaomiApiBaseUrl,
  getXiaomiConfig,
  loginXiaomiWithCredentials,
  makeXiaomiDeviceId,
  normalizeXiaomiCloudPayload,
  normalizeXiaomiRegion,
  parseXiaomiEventLogs,
  pollXiaomiQrLogin,
  rc4TransformXiaomi,
  signXiaomiRequestParams,
  startXiaomiQrLogin,
  verifyXiaomi2faCode,
} from '@/lib/vendors/xiaomi-client';

describe('xsense-client', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('handles config, device IDs, secret decoding, MD5 MAC, and event history parsing', () => {
    vi.stubEnv('XSENSE_EMAIL', 'u@example.com');
    vi.stubEnv('XSENSE_PASSWORD', 'secret');
    vi.stubEnv('XSENSE_REFRESH_TOKEN', '');
    expect(getXSenseConfig()).toMatchObject({ configured: true, apiUrl: 'https://api.x-sense-iot.com' });
    expect(makeXSenseDeviceId('sn/12:ab')).toBe('xsense_sn_12_ab');

    const encoded = Buffer.from('1234REAL_SECRET!', 'utf8').toString('base64');
    expect(decodeXSenseClientSecret(encoded)).toBe('REAL_SECRET');
    expect(decodeXSenseClientSecret(Buffer.from('abc', 'utf8').toString('base64'))).toBe('abc');

    const mac = calculateXSenseMac({ a: 1, b: ['x', 'y'], c: { k: 2 }, d: [{ z: 3 }], e: null });
    expect(mac).toMatch(/^[0-9a-f]{32}$/);

    const events = parseXSenseEventHistory({
      list: [
        { createTime: 1_700_000_010, deviceSn: 'SN1', msgType: 'smoke', title: 'Fumée détectée' },
        { createTime: 1_700_000_020_000, deviceSn: 'SN1', msgType: 'smoke_test', title: 'Smoke test normal' },
        { createTime: 1_700_000_005, deviceSn: 'SN2', msgType: 'battery_low', content: 'Low battery' },
        { createTime: 0 },
      ],
    });
    expect(events).toHaveLength(3);
    expect(events.map((e) => e.severity)).toEqual(['warning', 'critical', 'info']);
  });

  it('normalizes houses, stations, thermo-hygrometers (a/b/c/d shadows), smoke/CO/leak sensors', () => {
    const devices = normalizeXSenseInventory({
      houses: [
        {
          houseName: 'Maison',
          rooms: [{ roomId: 'r1', roomName: 'Cuisine' }],
          houseRooms: { r2: { name: 'Chambre' } },
          stations: [
            {
              stationId: 'st1',
              stationSn: 'SN-ST1',
              stationType: 'SBS50',
              stationName: 'Base SBS50',
              status: { online: 1, wifiRSSI: -58, batInfo: 3, ip: '192.168.1.9', mac: 'aabbccddeeff' },
              devs: [
                {
                  deviceId: 'sth1',
                  deviceType: 'STH51',
                  deviceName: 'Capteur Chambre',
                  roomId: 'r2',
                  shadow: { b: 68, c: 48.2, d: 'F', batInfo: 2, rfLevel: 3 },
                },
                {
                  deviceId: 'sws1',
                  deviceType: 'SWS51',
                  deviceName: 'Fuite Eau',
                  roomId: 'r1',
                  status: { alarmStatus: 1, batInfo: 1 },
                },
                {
                  deviceId: 'co1',
                  deviceType: 'SC07-WX',
                  deviceName: 'Détecteur CO',
                  status: { coPpm: 45, batInfo: 0 },
                },
              ],
            },
          ],
          devices: [
            {
              deviceId: 'sd1',
              deviceType: 'XS01',
              status: { isMuted: true, batInfo: 55 },
            },
          ],
        },
      ],
    });

    expect(devices).toHaveLength(5);
    expect(devices.find((d) => d.externalId === 'sth1')).toMatchObject({
      roomName: 'Chambre',
      category: 'climate',
      tempC: 20,
      humidityPct: 48.2,
      batteryPct: 75,
    });
    expect(devices.find((d) => d.externalId === 'sws1')?.rawTraits).toEqual(
      expect.arrayContaining([{ code: 'xsense:alarmStatus', value: 'water_leak' }])
    );
    expect(devices.find((d) => d.externalId === 'co1')?.rawTraits).toEqual(
      expect.arrayContaining([{ code: 'xsense:alarmStatus', value: 'co' }])
    );
    expect(devices.find((d) => d.externalId === 'sd1')?.batteryPct).toBe(55);
  });

  it('fetches inventory using cached session, handles session expiration renewal, AWS shadow GET, and event history', async () => {
    vi.stubEnv('XSENSE_EMAIL', '');
    vi.stubEnv('XSENSE_PASSWORD', '');
    vi.stubEnv('XSENSE_REFRESH_TOKEN', '');
    await expect(fetchXSenseInventoryWithSession()).rejects.toThrow(/manquants/);

    vi.stubEnv('XSENSE_EMAIL', 'u@example.com');
    vi.stubEnv('XSENSE_PASSWORD', 'pw');
    vi.stubEnv('XSENSE_REFRESH_TOKEN', 'env-rt');

    const cachedSession = {
      idToken: 'id1',
      accessToken: 'at1',
      refreshToken: 'rt1',
      expiresAtMs: Date.now() + 600_000,
      email: 'u@example.com',
      clientId: 'cid',
      userPoolId: 'us-east-1_pool',
      region: 'us-east-1',
      clientSecret: 'sec',
    };

    let houseCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('cognito-idp')) {
          return new Response(
            JSON.stringify({
              AuthenticationResult: {
                AccessToken: 'fresh-at',
                IdToken: 'fresh-id',
                RefreshToken: 'fresh-rt',
                ExpiresIn: 3600,
              },
            }),
            { status: 200 }
          );
        }
        if (url.includes('x-sense-iot.com/things/')) {
          return new Response(
            JSON.stringify({
              state: {
                reported: {
                  online: true,
                  devs: { CHILD1: { b: 21.5, c: 50 } },
                },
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
                userPoolId: 'us-east-1_pool',
                clientId: 'cid',
                clientSecret: Buffer.from('1234SECRET!', 'utf8').toString('base64'),
              },
            }),
            { status: 200 }
          );
        }
        if (body.bizCode === '102007') {
          houseCalls++;
          if (houseCalls === 1) {
            return new Response(
              JSON.stringify({ reCode: 401, errCode: '10000008', reMsg: 'session expired' }),
              { status: 200 }
            );
          }
          return new Response(
            JSON.stringify({
              reCode: 200,
              reData: { houses: [{ houseId: 'h1', houseName: 'Maison', mqttRegion: 'eu-central-1' }] },
            }),
            { status: 200 }
          );
        }
        if (body.bizCode === '101003') {
          return new Response(
            JSON.stringify({
              reCode: 200,
              reData: { accessKeyId: 'AK', secretAccessKey: 'SK', sessionToken: 'ST' },
            }),
            { status: 200 }
          );
        }
        if (body.bizCode === '102008') {
          return new Response(
            JSON.stringify({ reCode: 200, reData: { houseRooms: { r1: { name: 'Salon' } } } }),
            { status: 200 }
          );
        }
        if (body.bizCode === '103007') {
          return new Response(
            JSON.stringify({
              reCode: 200,
              reData: {
                stations: [
                  {
                    stationId: 'st1',
                    stationSn: 'SN1',
                    category: 'SBS50',
                    devs: [{ deviceId: 'c1', deviceSn: 'CHILD1', deviceType: 'STH51', roomId: 'r1' }],
                  },
                ],
              },
            }),
            { status: 200 }
          );
        }
        if (body.bizCode === '103001') {
          return new Response(
            JSON.stringify({
              reCode: 200,
              reData: {
                list: [{ createTime: 1_700_000_000, msgType: 'smoke', title: 'Smoke alarm' }],
              },
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ reCode: 500, reMsg: 'unexpected' }), { status: 500 });
      })
    );

    const res = await fetchXSenseInventoryWithSession(cachedSession);
    expect(res.sessionRenewed).toBe(true);
    expect(res.houseIds).toEqual(['h1']);
    expect(res.inventory.devices).toHaveLength(2);
    expect(res.inventory.devices.find((d) => d.externalId === 'c1')?.tempC).toBe(21.5);

    const hist = await fetchXSenseEventHistory({ session: res.session, houseId: 'h1' });
    expect(hist).toHaveLength(1);
    expect(hist[0].severity).toBe('critical');

    // Error resilience for history fetch
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('fail', { status: 500 })));
    expect(await fetchXSenseEventHistory({ session: res.session })).toEqual([]);
  });
});

describe('xiaomi-client', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('handles config, regions, device IDs, and RC4-Drop-1024 crypto roundtrip', () => {
    expect(normalizeXiaomiRegion('CN')).toBe('cn');
    expect(normalizeXiaomiRegion('invalid')).toBe('de');
    expect(getXiaomiApiBaseUrl('cn')).toBe('https://api.io.mi.com');
    expect(getXiaomiApiBaseUrl('de')).toBe('https://de.api.io.mi.com');
    expect(makeXiaomiDeviceId('did.123:abc')).toBe('xiaomi_did_123_abc');

    vi.stubEnv('XIAOMI_USERNAME', 'u@example.com');
    vi.stubEnv('XIAOMI_PASSWORD', 'pw');
    vi.stubEnv('XIAOMI_REGION', 'sg');
    expect(getXiaomiConfig()).toMatchObject({ configured: true, region: 'sg' });

    const ssecurity = Buffer.from('0123456789abcdef').toString('base64');
    const nonce = generateXiaomiNonce();
    const signedNonce = deriveXiaomiSignedNonce(ssecurity, nonce);
    const { formParams } = signXiaomiRequestParams('/v2/home', { data: '{"a":1}' }, ssecurity, nonce);
    expect(formParams.signature).toBeTruthy();
    expect(formParams._nonce).toBe(nonce);

    const plain = '{"hello":"world"}';
    const keyBuf = Buffer.from(signedNonce, 'base64');
    const cipherB64 = rc4TransformXiaomi(keyBuf, Buffer.from(plain, 'utf8')).toString('base64');
    expect(decryptXiaomiResponseBody(cipherB64, signedNonce)).toBe(plain);
  });

  it('covers QR login start/poll, credentials login (connected, 2FA, captcha), and 2FA verify', async () => {
    vi.stubEnv(
      'TOKEN_ENCRYPTION_KEY',
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    );

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          '&&&START&&&' +
            JSON.stringify({
              qr: 'https://account.xiaomi.com/qr.png',
              loginUrl: 'https://account.xiaomi.com/login',
              lp: 'https://account.xiaomi.com/lp',
            }),
          { status: 200 }
        )
      )
    );
    const qr = await startXiaomiQrLogin('de');
    expect(qr.qrStateToken).toBeTruthy();

    // Expired/invalid token
    expect((await pollXiaomiQrLogin('bad-token')).status).toBe('expired');

    // Pending
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('&&&START&&&{"code":70016}', { status: 200 }))
    );
    expect((await pollXiaomiQrLogin(qr.qrStateToken)).status).toBe('pending');

    // Connected
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            '&&&START&&&' +
              JSON.stringify({
                code: 0,
                location: 'https://sts.api.io.mi.com/sts?d=1',
                ssecurity: 'ssec',
                userId: 'u1',
              }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response('', {
            status: 200,
            headers: { 'set-cookie': 'serviceToken=svc-tok; Path=/' },
          })
        )
    );
    const polled = await pollXiaomiQrLogin(qr.qrStateToken);
    expect(polled).toEqual({
      status: 'connected',
      session: { userId: 'u1', ssecurity: 'ssec', serviceToken: 'svc-tok', region: 'de' },
    });

    // Credentials login -> 2FA
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response('&&&START&&&{"_sign":"s1","qs":"q1","callback":"https://cb"}', { status: 200 })
        )
        .mockResolvedValueOnce(
          new Response(
            '&&&START&&&{"notificationUrl":"https://account.xiaomi.com/identity?context=ctx1"}',
            { status: 200, headers: { 'set-cookie': 'identity_session=id-sess; Path=/' } }
          )
        )
    );
    const twoFa = await loginXiaomiWithCredentials({
      username: 'u@example.com',
      password: 'pw',
      region: 'de',
    });
    expect(twoFa.status).toBe('requires_2fa');

    // Credentials login -> CAPTCHA error
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response('&&&START&&&{"_sign":"s1"}', { status: 200 }))
        .mockResolvedValueOnce(
          new Response('&&&START&&&{"captchaUrl":"/cap"}', { status: 200 })
        )
    );
    await expect(
      loginXiaomiWithCredentials({ username: 'u@example.com', password: 'pw' })
    ).rejects.toThrow(/CAPTCHA/);

    // Verify 2FA using the signed state token issued by loginXiaomiWithCredentials
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response('&&&START&&&{"location":"https://finish"}', { status: 200 })
        )
        .mockResolvedValueOnce(
          new Response(
            '&&&START&&&{"ssecurity":"s2","location":"https://sts.api.io.mi.com/sts","userId":"u1"}',
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response('', {
            status: 200,
            headers: { 'set-cookie': 'serviceToken=svc2; Path=/' },
          })
        )
    );
    expect(twoFa.status).toBe('requires_2fa');
    const verified = await verifyXiaomi2faCode({
      verifyStateToken: twoFa.status === 'requires_2fa' ? twoFa.verifyStateToken : '',
      code: '123456',
    });
    expect(verified.serviceToken).toBe('svc2');
  });

  it('normalizes Mi Cloud payloads and fetches inventory & event logs', async () => {
    const normalized = normalizeXiaomiCloudPayload({
      homesResult: {
        homelist: [{ id: '1', roomlist: [{ name: 'Salon', dids: ['d1'] }] }],
      },
      devicesResult: {
        device_info: [
          {
            did: 'd1',
            name: 'Capteur',
            model: 'miaomiaoce.sensor_ht.t2',
            isOnline: true,
            mac: 'aabbccddeeff',
            localip: '192.168.1.20',
            prop: { temperature: 2150, humidity: 4850, battery: 90 },
          },
          {
            did: 'd2',
            name: 'Contact Porte',
            model: 'lumi.sensor_magnet.v2',
            prop: { contact_state: 'open' },
          },
          {
            did: 'd3',
            name: 'Prise',
            model: 'chuangmi.plug.m3',
            prop: { power_consume_rate: 55, power_consumption: 1.234 },
          },
          {
            did: 'd4',
            name: 'Fuite',
            model: 'lumi.sensor_wleak.aq1',
            prop: { water_leak: true },
          },
          {
            did: 'd5',
            name: 'Fumée',
            model: 'lumi.sensor_smoke.v1',
            prop: { alarm: true },
          },
          {
            did: 'd6',
            name: 'Purifier',
            model: 'zhimi.airpurifier.m2',
            prop: { temperature: 22, aqi: 12, mode: 'auto' },
          },
        ],
      },
    });
    expect(normalized.roomNames).toEqual(['Salon']);
    expect(normalized.devices).toHaveLength(6);
    expect(normalized.devices[0]).toMatchObject({ tempC: 21.5, humidityPct: 48.5, batteryPct: 90 });
    expect(normalized.devices[1].contactOpen).toBe(true);
    expect(normalized.devices[2].category).toBe('power');
    expect(normalized.devices[5].category).toBe('climate');

    const session = {
      userId: 'u1',
      ssecurity: Buffer.from('0123456789abcdef').toString('base64'),
      serviceToken: 'svc',
      region: 'de' as const,
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes('/v2/homeroom/gethome')) {
          return new Response(
            JSON.stringify({
              code: 0,
              result: { homelist: [{ id: '100', uid: 'u1', roomlist: [{ name: 'Bureau', dids: ['d1'] }] }] },
            }),
            { status: 200 }
          );
        }
        if (url.includes('/v2/user/get_device_cnt')) {
          return new Response(
            JSON.stringify({
              code: 0,
              result: { share: { share_family: [{ home_id: '200', home_owner: 'u2' }] } },
            }),
            { status: 200 }
          );
        }
        if (url.includes('/v2/home/home_device_list')) {
          return new Response(
            JSON.stringify({
              code: 0,
              result: { device_info: [{ did: 'd1', name: 'Therm', model: 'lywsd03mmc' }] },
            }),
            { status: 200 }
          );
        }
        if (url.includes('/user/get_user_device_data')) {
          return new Response(
            JSON.stringify({
              code: 0,
              result: [{ did: 'd1', key: 'event.open', value: [1], time: 1_700_000_000 }],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ code: 0, result: {} }), { status: 200 });
      })
    );

    const inv = await fetchXiaomiInventory(session);
    expect(inv.devices).toHaveLength(1);
    const logs = await fetchXiaomiDeviceEventLogs({
      session,
      did: 'd1',
      timeStartSec: 100,
      timeEndSec: 200,
    });
    expect(logs).toEqual([
      { did: 'd1', key: 'event.open', value: '[1]', timestampMs: 1_700_000_000_000 },
    ]);
    expect(parseXiaomiEventLogs({ list: [{ time: 0 }] }, 'd1')).toEqual([]);
  });
});
