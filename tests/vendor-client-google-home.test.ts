import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildGoogleOAuthAuthorizeUrl,
  exchangeGoogleCodeForTokens,
  extractMcpToolPayload,
  fetchGoogleHomeInventory,
  fetchGoogleHomeViaMcp,
  fetchGoogleHomeViaSdm,
  getGoogleHomeConfig,
  makeGoogleDeviceId,
  parseGoogleMcpHomeResources,
  parseGoogleMcpStates,
  parseGoogleMcpStructures,
  parseMcpRpcEnvelope,
  refreshGoogleAccessToken,
} from '@/lib/vendors/google-home-client';

function stubGoogleEnv(mode = 'mcp', projectId = 'proj-123') {
  vi.stubEnv('GOOGLE_CLIENT_ID', 'cid');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'csecret');
  vi.stubEnv('GOOGLE_HOME_MODE', mode);
  vi.stubEnv('GOOGLE_SDM_PROJECT_ID', projectId);
}

describe('google-home-client', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('reads config and builds deterministic device IDs', () => {
    vi.stubEnv('GOOGLE_CLIENT_ID', '');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', '');
    vi.stubEnv('GOOGLE_HOME_MODE', '');
    expect(getGoogleHomeConfig()).toMatchObject({
      apiEnabled: false,
      configured: false,
      defaultMode: 'mcp',
    });

    stubGoogleEnv('sdm', 'nest-proj');
    expect(getGoogleHomeConfig()).toMatchObject({
      apiEnabled: true,
      configured: true,
      defaultMode: 'sdm',
      sdmProjectId: 'nest-proj',
    });

    const id1 = makeGoogleDeviceId('device@abc');
    expect(id1).toBe(makeGoogleDeviceId('device@abc'));
    expect(id1).toMatch(/^gh_[0-9a-f]{16}$/);
  });

  it('builds OAuth authorize URLs for MCP and SDM and validates missing env', () => {
    vi.stubEnv('GOOGLE_HOME_MODE', 'off');
    expect(() =>
      buildGoogleOAuthAuthorizeUrl({ mode: 'mcp', redirectUri: 'https://a/cb', state: 's1' })
    ).toThrow(/désactivée/);

    vi.stubEnv('GOOGLE_HOME_MODE', 'mcp');
    vi.stubEnv('GOOGLE_CLIENT_ID', '');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', '');
    expect(() =>
      buildGoogleOAuthAuthorizeUrl({ mode: 'mcp', redirectUri: 'https://a/cb', state: 's1' })
    ).toThrow(/GOOGLE_CLIENT_ID/);

    stubGoogleEnv('mcp', '');
    const mcpUrl = buildGoogleOAuthAuthorizeUrl({
      mode: 'mcp',
      redirectUri: 'https://a/cb',
      state: 'st-mcp',
    });
    expect(mcpUrl).toContain('accounts.google.com/o/oauth2/v2/auth');
    expect(mcpUrl).toContain('state=st-mcp');

    expect(() =>
      buildGoogleOAuthAuthorizeUrl({ mode: 'sdm', redirectUri: 'https://a/cb', state: 'st' })
    ).toThrow(/GOOGLE_SDM_PROJECT_ID/);

    stubGoogleEnv('sdm', 'my-proj');
    const sdmUrl = buildGoogleOAuthAuthorizeUrl({
      mode: 'sdm',
      redirectUri: 'https://a/cb',
      state: 'st-sdm',
    });
    expect(sdmUrl).toContain('nestservices.google.com/partnerconnections/my-proj/auth');
  });

  it('exchanges and refreshes OAuth tokens and handles errors', async () => {
    vi.stubEnv('GOOGLE_CLIENT_ID', '');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', '');
    await expect(
      exchangeGoogleCodeForTokens({ code: 'c', redirectUri: 'https://a/cb' })
    ).rejects.toThrow(/non configurés/);
    await expect(refreshGoogleAccessToken('rt')).rejects.toThrow(/non configurés/);

    stubGoogleEnv('mcp');
    const fetchMock = vi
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
      .mockResolvedValueOnce(new Response('oops', { status: 500, statusText: 'Server Error' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      exchangeGoogleCodeForTokens({ code: 'c1', redirectUri: 'https://a/cb' })
    ).resolves.toEqual({ accessToken: 'at1', refreshToken: 'rt1', expiresInSec: 1800 });

    await expect(
      exchangeGoogleCodeForTokens({ code: 'bad', redirectUri: 'https://a/cb' })
    ).rejects.toThrow(/bad code/);

    await expect(refreshGoogleAccessToken('rt1')).resolves.toEqual({
      accessToken: 'at2',
      refreshToken: 'rt1',
      expiresInSec: 3600,
    });

    await expect(refreshGoogleAccessToken('rt-fail')).rejects.toThrow(/Server Error/);
  });

  it('parses MCP RPC envelopes (JSON and SSE) and tool payloads', () => {
    expect(parseMcpRpcEnvelope('')).toBeNull();
    expect(parseMcpRpcEnvelope('{"result":{"ok":true}}')).toEqual({ result: { ok: true } });
    expect(
      parseMcpRpcEnvelope('event: message\ndata: {"note":1}\ndata: {"result":{"a":2}}\ndata: [DONE]')
    ).toEqual({ result: { a: 2 } });
    expect(parseMcpRpcEnvelope('data: not-json\ndata: {"meta":true}')).toEqual({ meta: true });
    expect(() => parseMcpRpcEnvelope('plain text')).toThrow(/invalide/);

    expect(extractMcpToolPayload(null)).toMatchObject({ payload: {}, isError: false });
    expect(
      extractMcpToolPayload({
        isError: true,
        content: [{ text: 'boom' }],
      })
    ).toMatchObject({ isError: true, errorText: 'boom' });
    expect(
      extractMcpToolPayload({
        isError: true,
        structuredContent: { code: 400 },
      })
    ).toMatchObject({ isError: true, errorText: '{"code":400}' });

    expect(
      extractMcpToolPayload({
        structuredContent: [{ id: 'a' }],
        content: [{ text: '```json\n[{"id":"b"}]\n```' }, { text: 'plain note' }],
      })
    ).toMatchObject({
      isError: false,
      payload: { items: [{ id: 'a' }, { id: 'b' }] },
    });

    expect(
      extractMcpToolPayload({
        content: [{ text: '{"homes":[{"structureId":"s1"}]}' }, { text: '{broken' }],
      })
    ).toMatchObject({
      payload: { homes: [{ structureId: 's1' }] },
    });

    expect(extractMcpToolPayload({ directKey: 1 }).payload).toEqual({ directKey: 1 });
    expect(extractMcpToolPayload({ content: [{ text: 'no json here' }] }).payload).toEqual({});
  });

  it('parses MCP structures, states, rooms, and device traits', () => {
    expect(
      parseGoogleMcpStructures({
        structure: { structureId: 's0' },
        data: { homes: [{ home_id: 's1' }, { name: 's2' }] },
      })
    ).toEqual(['s1', 's2', 's0']);
    expect(parseGoogleMcpStructures({}, 'found structure@home-99 here')).toEqual([
      'structure@home-99',
    ]);

    const states = parseGoogleMcpStates({
      resourceStates: {
        'device@d1': { connectivity: 'ONLINE', temperature: 2150 },
      },
      devices: [
        { resourceId: 'device@d2', online: false, humidity: 4850 },
      ],
    });
    expect(states.get('d1')).toBeDefined();
    expect(states.get('d2')).toBeDefined();

    const parsed = parseGoogleMcpHomeResources(
      [
        {
          rooms: [
            {
              resourceId: 'room@r1',
              displayName: 'Salon',
              deviceIds: ['device@d3'],
            },
          ],
          resources: [
            {
              resourceId: 'room@r2',
              type: 'home.area',
              name: 'Cuisine',
              children: [{ resourceId: 'device@d4' }],
            },
            {
              resourceId: 'structure@s1',
              name: 'Maison',
            },
            {
              resourceId: 'device@d1',
              displayName: 'Capteur Hybrid',
              parentResourceId: 'room@r1',
              attributes: { manufacturer: 'Acme', model: 'M1', deviceType: 'sensor' },
              traits: {
                connectivity: { status: 'ONLINE' },
                temperatureMeasurement: { ambientTemperatureCelsius: 2125 },
                relativeHumidityMeasurement: { ambientHumidityPercent: 5100 },
                powerSource: { batPercentRemaining: 160 },
                booleanState: { stateValue: false },
                electricalPowerMeasurement: { activePower: 45000 },
              },
            },
            {
              resourceId: 'device@d2',
              name: 'device@d2',
              room: { displayName: 'Chambre' },
              connectivityState: 'OFFLINE',
              traits: {
                temperature: 20,
              },
            },
            {
              resourceId: 'device@d3',
              displayName: 'Contact Salon',
              traits: {
                contact: { open: true, stateValue: true },
              },
            },
            {
              resourceId: 'device@d4',
              displayName: 'Prise Cuisine',
              parentResources: [{ resourceId: 'room@r2' }],
              traits: {
                powerMeasurement: { powerW: 120.5 },
              },
            },
            {
              resourceId: 'device@d5',
              displayName: 'Divers',
              parentResources: ['room@r1'],
              traits: {
                battery: { batteryPercentage: 42 },
                humidity: 150, // > 100 after /100 => 1.5
              },
            },
          ],
        },
      ],
      states
    );

    expect(parsed.roomNames).toEqual(expect.arrayContaining(['Salon', 'Cuisine', 'Chambre']));
    expect(parsed.devices).toHaveLength(5);

    const d1 = parsed.devices.find((d) => d.externalId === 'device@d1');
    expect(d1).toMatchObject({
      roomName: 'Salon',
      category: 'hybrid',
      tempC: 21.25,
      humidityPct: 51,
      batteryPct: 80,
      contactOpen: true,
      powerW: 45,
      isOnline: true,
    });
    expect(parsed.devices.find((d) => d.externalId === 'device@d2')).toMatchObject({
      name: 'device@d2',
      roomName: 'Chambre',
      category: 'climate',
      tempC: 20,
      isOnline: false,
    });
    expect(parsed.devices.find((d) => d.externalId === 'device@d3')).toMatchObject({
      roomName: 'Salon',
      category: 'contact',
      contactOpen: true,
    });
    expect(parsed.devices.find((d) => d.externalId === 'device@d4')).toMatchObject({
      roomName: 'Cuisine',
      category: 'power',
      powerW: 120.5,
    });
    expect(parsed.devices.find((d) => d.externalId === 'device@d5')).toMatchObject({
      roomName: 'Salon',
      batteryPct: 42,
      humidityPct: 1.5,
    });
  });

  it('fetches Google Home inventory via MCP (including pagination, arg fallback, empty warning, and HTTP errors)', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        method?: string;
        params?: { name?: string; arguments?: Record<string, unknown> };
      };
      if (body.method === 'initialize') {
        return new Response(JSON.stringify({ result: {} }), {
          status: 200,
          headers: { 'mcp-session-id': 'sess-1' },
        });
      }
      if (body.method === 'notifications/initialized') {
        return new Response('', { status: 202 });
      }
      if (body.params?.name === 'list_homes') {
        return new Response(
          JSON.stringify({ result: { structuredContent: { homes: [{ structureId: 's1' }] } } }),
          { status: 200 }
        );
      }
      if (body.params?.name === 'list_home_resources') {
        const args = body.params.arguments ?? {};
        if ('structureId' in args && !args.pageToken) {
          return new Response(
            JSON.stringify({ result: { isError: true, content: [{ text: 'invalid argument home_id required' }] } }),
            { status: 200 }
          );
        }
        if ('home_id' in args && !args.pageToken) {
          return new Response(
            JSON.stringify({
              result: {
                structuredContent: {
                  rooms: [{ resourceId: 'room@1', displayName: 'Bureau' }],
                  devices: [{ resourceId: 'device@1', displayName: 'Thermomètre', roomId: 'room@1', traits: { temperature: 21 } }],
                  nextPageToken: 'p2',
                },
              },
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            result: {
              structuredContent: {
                devices: [{ resourceId: 'device@2', displayName: 'Lampe', roomId: 'room@1' }],
              },
            },
          }),
          { status: 200 }
        );
      }
      if (body.params?.name === 'list_home_states') {
        return new Response(
          JSON.stringify({
            result: {
              structuredContent: {
                resourceStates: { 'device@1': { temperature: 22 } },
              },
            },
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const inv = await fetchGoogleHomeInventory({ accessToken: 'tok', mode: 'mcp' });
    expect(inv.roomNames).toEqual(['Bureau']);
    expect(inv.devices).toHaveLength(2);
    expect(inv.warning).toBeUndefined();

    // Empty homes warning
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { method?: string };
        if (body.method === 'notifications/initialized') return new Response('', { status: 204 });
        return new Response(JSON.stringify({ result: { structuredContent: { homes: [] } } }), {
          status: 200,
        });
      })
    );
    const emptyHomes = await fetchGoogleHomeViaMcp('tok');
    expect(emptyHomes.warning).toMatch(/aucune maison/);

    // Empty resources warning
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          method?: string;
          params?: { name?: string };
        };
        if (body.method === 'notifications/initialized') return new Response('', { status: 204 });
        if (body.params?.name === 'list_homes') {
          return new Response(
            JSON.stringify({ result: { structuredContent: { homes: [{ structureId: 's1' }] } } }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ result: { structuredContent: { nothing: [] } } }), {
          status: 200,
        });
      })
    );
    const emptyRes = await fetchGoogleHomeViaMcp('tok');
    expect(emptyRes.warning).toMatch(/aucune pièce ni appareil/);

    // HTTP 401 / 403 / 500 & RPC error
    for (const [status, body, pattern] of [
      [401, 'unauth', /expirée/],
      [403, 'forbidden', /Accès refusé/],
      [500, 'boom', /500/],
      [200, JSON.stringify({ error: { message: 'rpc failed' } }), /rpc failed/],
    ] as const) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status })));
      await expect(fetchGoogleHomeViaMcp('tok')).rejects.toThrow(pattern);
    }
  });

  it('fetches Google Home inventory via SDM and handles auth/error cases', async () => {
    await expect(fetchGoogleHomeViaSdm('tok', '')).rejects.toThrow(/GOOGLE_SDM_PROJECT_ID/);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ structures: [{ name: 'enterprises/p/structures/s1' }] }), {
          status: 200,
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            rooms: [
              {
                name: 'enterprises/p/structures/s1/rooms/r1',
                traits: { 'sdm.devices.traits.RoomInfo': { customName: 'Salon' } },
              },
            ],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            devices: [
              {
                name: 'enterprises/p/devices/d1',
                type: 'sdm.devices.types.THERMOSTAT',
                assignee: 'enterprises/p/structures/s1/rooms/r1',
                traits: {
                  'sdm.devices.traits.Info': { customName: '' },
                  'sdm.devices.traits.Connectivity': { status: 'ONLINE' },
                  'sdm.devices.traits.Temperature': { ambientTemperatureCelsius: 21.345 },
                  'sdm.devices.traits.Humidity': { ambientHumidityPercent: 49.44 },
                },
              },
              {
                name: 'enterprises/p/devices/d2',
                type: 'sdm.devices.types.DISPLAY',
                parentRelations: [{ displayName: 'Cuisine' }],
                traits: {
                  'sdm.devices.traits.Info': { customName: 'Nest Hub' },
                  'sdm.devices.traits.Connectivity': { status: 'OFFLINE' },
                },
              },
            ],
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal('fetch', fetchMock);

    const inv = await fetchGoogleHomeInventory({
      accessToken: 'tok',
      mode: 'sdm',
      projectId: 'p',
    });
    expect(inv.roomNames).toEqual(['Salon', 'Cuisine']);
    expect(inv.devices).toHaveLength(2);
    expect(inv.devices[0]).toMatchObject({
      name: 'THERMOSTAT Salon',
      category: 'climate',
      tempC: 21.35,
      humidityPct: 49.4,
      isOnline: true,
    });
    expect(inv.devices[1]).toMatchObject({
      name: 'Nest Hub',
      roomName: 'Cuisine',
      category: 'other',
      isOnline: false,
    });

    // 401 on structures
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('no', { status: 401 })));
    await expect(fetchGoogleHomeViaSdm('tok', 'p')).rejects.toThrow(/expirée/);

    // 401 on devices
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response('{}', { status: 500 }))
        .mockResolvedValueOnce(new Response('no', { status: 401 }))
    );
    await expect(fetchGoogleHomeViaSdm('tok', 'p')).rejects.toThrow(/expirée/);

    // 500 on devices
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response('{}', { status: 500 }))
        .mockResolvedValueOnce(new Response('boom', { status: 500 }))
    );
    await expect(fetchGoogleHomeViaSdm('tok', 'p')).rejects.toThrow(/500/);
  });

  it('covers non-JSON token errors and MCP graceful .catch fallbacks', async () => {
    stubGoogleEnv('mcp', 'proj-1');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not-json', { status: 500 }))
    );
    await expect(
      exchangeGoogleCodeForTokens({ code: 'bad', redirectUri: 'https://app/cb' })
    ).rejects.toThrow();
    await expect(refreshGoogleAccessToken('bad-rt')).rejects.toThrow();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const body = String(init?.body ?? '');
        if (body.includes('"initialize"')) {
          return new Response('not-json', { status: 200, headers: { 'mcp-session-id': 's1' } });
        }
        if (body.includes('home_graph') || body.includes('list_devices') || body.includes('resources/list')) {
          throw new Error('mcp sub-call failed');
        }
        if (String(input).includes('/mcp')) {
          return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: [] } }), { status: 200 });
        }
        return new Response('err', { status: 500 });
      })
    );
    await expect(fetchGoogleHomeViaMcp('tok')).rejects.toThrow();
  });
});
