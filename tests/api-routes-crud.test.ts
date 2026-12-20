import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSessionToken, SESSION_COOKIE_NAME } from '@/lib/auth';

const cookieJar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => {
      const value = cookieJar.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
    set: (name: string, value: string) => {
      cookieJar.set(name, value);
    },
    delete: (name: string) => {
      cookieJar.delete(name);
    },
  })),
}));
import * as tariffsRoute from '@/app/api/tariffs/route';
import * as devicesRoute from '@/app/api/devices/route';
import * as roomsRoute from '@/app/api/rooms/route';
import * as linksRoute from '@/app/api/devices/links/route';

function makeAuthHeaders(): HeadersInit {
  const token = createSessionToken();
  return {
    'Content-Type': 'application/json',
    Cookie: `${SESSION_COOKIE_NAME}=${token}`,
  };
}

function makeJsonReq(url: string, method: string, body?: unknown, auth = true): Request {
  if (auth) {
    cookieJar.set(SESSION_COOKIE_NAME, createSessionToken());
  } else {
    cookieJar.delete(SESSION_COOKIE_NAME);
  }
  return new Request(url, {
    method,
    headers: auth ? makeAuthHeaders() : { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe('API CRUD routes validation & happy paths (Demo Mode)', () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).__tuyaDemoState = undefined;
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('APP_PASSWORD', 'test-password');
    vi.stubEnv('NODE_ENV', 'test');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    cookieJar.clear();
  });

  it('validates and executes POST/PATCH/DELETE on /api/tariffs', async () => {
    expect((await tariffsRoute.POST(makeJsonReq('http://localhost/api/tariffs', 'POST', {}, false))).status).toBe(401);

    // Invalid cases
    expect(
      (await tariffsRoute.POST(makeJsonReq('http://localhost/api/tariffs', 'POST', { label: '', startDate: 'bad' }))).status
    ).toBe(400);
    expect(
      (await tariffsRoute.POST(makeJsonReq('http://localhost/api/tariffs', 'POST', { label: 'X', startDate: '2026-01-01', mode: 'BAD' }))).status
    ).toBe(400);
    expect(
      (await tariffsRoute.POST(makeJsonReq('http://localhost/api/tariffs', 'POST', { label: 'X', startDate: '2026-01-01', endDate: 'bad' }))).status
    ).toBe(400);
    expect(
      (await tariffsRoute.POST(makeJsonReq('http://localhost/api/tariffs', 'POST', { label: 'X', startDate: '2026-01-01', baseRateEur: -1 }))).status
    ).toBe(400);
    expect(
      (await tariffsRoute.POST(makeJsonReq('http://localhost/api/tariffs', 'POST', { label: 'X', startDate: '2026-01-01', hcSlots: [{ start: 'bad', end: '06:00' }] }))).status
    ).toBe(400);
    expect(
      (await tariffsRoute.POST(makeJsonReq('http://localhost/api/tariffs', 'POST', { label: 'X', startDate: '2026-01-01', contributions: [{ name: '', kind: 'per_kwh', amountHtEur: 1 }] }))).status
    ).toBe(400);
    expect(
      (await tariffsRoute.POST(makeJsonReq('http://localhost/api/tariffs', 'POST', { label: 'X', startDate: '2026-01-01', tempoConfig: { blueHpRateEur: -1 } }))).status
    ).toBe(400);

    // Valid TEMPO creation
    const createRes = await tariffsRoute.POST(
      makeJsonReq('http://localhost/api/tariffs', 'POST', {
        label: 'Tempo Test',
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        mode: 'TEMPO',
        hcSlots: [{ start: '22:00', end: '06:00' }],
        contributions: [{ id: 'c1', name: 'CTA', kind: 'monthly', amountHtEur: 2.5, vatRatePct: 5.5 }],
        tempoConfig: {
          blueHpRateEur: 0.16,
          blueHcRateEur: 0.13,
          whiteHpRateEur: 0.19,
          whiteHcRateEur: 0.15,
          redHpRateEur: 0.75,
          redHcRateEur: 0.16,
          dayColors: { '2026-01-01': 'BLUE' },
        },
      })
    );
    expect(createRes.status).toBe(201);
    const createdJson = (await createRes.json()) as { tariffs: Array<{ id: number; label: string }> };
    const createdId = createdJson.tariffs.find((t) => t.label === 'Tempo Test')!.id;

    // PATCH validation + happy path
    expect(
      (await tariffsRoute.PATCH(makeJsonReq('http://localhost/api/tariffs', 'PATCH', { id: 0 }))).status
    ).toBe(400);
    expect(
      (await tariffsRoute.PATCH(makeJsonReq('http://localhost/api/tariffs', 'PATCH', { id: createdId, mode: 'INVALID' }))).status
    ).toBe(400);
    expect(
      (await tariffsRoute.PATCH(makeJsonReq('http://localhost/api/tariffs', 'PATCH', { id: createdId, vatRatePct: 150 }))).status
    ).toBe(400);
    const patchRes = await tariffsRoute.PATCH(
      makeJsonReq('http://localhost/api/tariffs', 'PATCH', {
        id: createdId,
        label: 'Tempo Modifié',
        endDate: null,
        baseRateEur: 0.2,
        hpRateEur: 0.25,
        hcRateEur: 0.18,
        monthlySubscriptionEur: 14,
        vatRatePct: 20,
        subscriptionVatRatePct: 5.5,
        exciseRateEur: 0.02,
        hcSlots: [{ start: '23:00', end: '07:00' }],
        contributions: [],
        tempoConfig: null,
      })
    );
    expect(patchRes.status).toBe(200);

    // DELETE validation + happy path
    expect(
      (await tariffsRoute.DELETE(makeJsonReq('http://localhost/api/tariffs?id=bad', 'DELETE'))).status
    ).toBe(400);
    expect(
      (await tariffsRoute.DELETE(makeJsonReq(`http://localhost/api/tariffs?id=${createdId}`, 'DELETE'))).status
    ).toBe(200);
  });

  it('validates and executes POST/PATCH/DELETE on /api/devices', async () => {
    expect(
      (await devicesRoute.POST(makeJsonReq('http://localhost/api/devices', 'POST', { name: '' }))).status
    ).toBe(400);
    expect(
      (await devicesRoute.POST(makeJsonReq('http://localhost/api/devices', 'POST', { name: 'A', roomId: 'bad' }))).status
    ).toBe(400);

    const createRes = await devicesRoute.POST(
      makeJsonReq('http://localhost/api/devices', 'POST', {
        name: 'Volet Test',
        customName: 'Volet Salon',
        productName: 'Somfy IO',
        category: 'other',
        primaryVendor: 'somfy',
        systems: ['somfy'],
        ipAddress: '192.168.1.2',
        macAddress: 'AA:BB:CC:DD:EE:FF',
        invertCoverBadge: true,
        ignoreOfflineAlert: true,
      })
    );
    expect(createRes.status).toBe(201);
    const { device } = (await createRes.json()) as { device: { id: string } };

    // PATCH invalid fields
    expect(
      (await devicesRoute.PATCH(makeJsonReq('http://localhost/api/devices', 'PATCH', { id: device.id, category: 'bad' }))).status
    ).toBe(400);
    expect(
      (await devicesRoute.PATCH(makeJsonReq('http://localhost/api/devices', 'PATCH', { id: device.id, energyMode: 'bad' }))).status
    ).toBe(400);
    expect(
      (await devicesRoute.PATCH(makeJsonReq('http://localhost/api/devices', 'PATCH', { id: device.id, isOnline: 'yes' }))).status
    ).toBe(400);
    expect(
      (await devicesRoute.PATCH(makeJsonReq('http://localhost/api/devices', 'PATCH', { id: 'missing', name: 'X' }))).status
    ).toBe(404);

    // PATCH valid update
    const patchRes = await devicesRoute.PATCH(
      makeJsonReq('http://localhost/api/devices', 'PATCH', {
        id: device.id,
        name: 'Volet Maj',
        customName: 'Volet Custom',
        productName: 'Prod',
        ipAddress: '192.168.1.3',
        macAddress: '11:22:33:44:55:66',
        roomId: null,
        category: 'power',
        isOnline: false,
        isMonitored: true,
        ignoreOfflineAlert: false,
        invertCoverBadge: false,
        excludeFromTotals: true,
        energyMode: 'hybrid',
        dpConfig: { power: { code: 'cur_power', scale: 0.1 } },
        primaryVendor: 'somfy',
        systems: ['somfy'],
      })
    );
    expect(patchRes.status).toBe(200);

    // DELETE bulk & single
    expect(
      (await devicesRoute.DELETE(makeJsonReq('http://localhost/api/devices', 'DELETE', { ids: [] }))).status
    ).toBe(400);
    expect(
      (await devicesRoute.DELETE(makeJsonReq('http://localhost/api/devices', 'DELETE', { ids: ['nope'] }))).status
    ).toBe(404);
    expect(
      (await devicesRoute.DELETE(makeJsonReq(`http://localhost/api/devices?id=${device.id}`, 'DELETE'))).status
    ).toBe(200);
  });

  it('validates and executes POST/PATCH/DELETE on /api/rooms and /api/devices/links', async () => {
    expect(
      (await roomsRoute.POST(makeJsonReq('http://localhost/api/rooms', 'POST', { name: '' }))).status
    ).toBe(400);
    expect(
      (await roomsRoute.POST(makeJsonReq('http://localhost/api/rooms', 'POST', { name: 'Test', targetTempMin: 25, targetTempMax: 18 }))).status
    ).toBe(400);
    expect(
      (await roomsRoute.POST(makeJsonReq('http://localhost/api/rooms', 'POST', { name: 'Test', targetHumidityMin: 120 }))).status
    ).toBe(400);

    const createRes = await roomsRoute.POST(
      makeJsonReq('http://localhost/api/rooms', 'POST', {
        name: 'Salle Jeux',
        icon: 'Gamepad',
        color: '#3b82f6',
        targetTempMin: 19,
        targetTempMax: 22,
        targetHumidityMin: 40,
        targetHumidityMax: 60,
      })
    );
    expect(createRes.status).toBe(201);
    const { room } = (await createRes.json()) as { room: { id: number } };

    expect(
      (await roomsRoute.PATCH(makeJsonReq('http://localhost/api/rooms', 'PATCH', { id: room.id }))).status
    ).toBe(400);
    expect(
      (await roomsRoute.PATCH(makeJsonReq('http://localhost/api/rooms', 'PATCH', { id: 99999, name: 'X' }))).status
    ).toBe(404);
    expect(
      (await roomsRoute.PATCH(makeJsonReq('http://localhost/api/rooms', 'PATCH', { id: room.id, name: 'Salle Jeux 2', icon: 'Home', color: '#10b981' }))).status
    ).toBe(200);
    expect(
      (await roomsRoute.DELETE(makeJsonReq(`http://localhost/api/rooms?id=${room.id}`, 'DELETE'))).status
    ).toBe(200);

    // /api/devices/links invalid actions & bulk_toggle / bulk_merge
    expect(
      (await linksRoute.POST(makeJsonReq('http://localhost/api/devices/links', 'POST', { action: 'unknown' }))).status
    ).toBe(400);
    expect(
      (await linksRoute.POST(makeJsonReq('http://localhost/api/devices/links', 'POST', { action: 'bulk_toggle_system', deviceIds: [], vendor: 'kasa', enabled: true }))).status
    ).toBe(400);
    expect(
      (await linksRoute.POST(makeJsonReq('http://localhost/api/devices/links', 'POST', { action: 'bulk_merge', pairs: [] }))).status
    ).toBe(400);
  });
});
