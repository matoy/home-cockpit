import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setDbForTesting, type AppDatabase } from '@/db';
import * as schema from '@/db/schema';
import {
  dispatchAlerts,
  evaluateAlertCandidates,
  getAlertingConfigFromEnv,
  hasConfiguredAlertChannel,
  runPostCollectionAlerting,
} from '@/lib/alerting';
import { getDemoState } from '@/lib/demo-store';
import {
  ensureSchemaInitialized,
  resetSchemaInitCache,
  resetSeedCheckCache,
} from '@/lib/services/shared';
import type { DeviceRecord } from '@/types';

function makeDevice(overrides: Partial<DeviceRecord> & { id: string; name: string }): DeviceRecord {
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
    lastRawStatus: null,
    lastSeenAt: '2026-11-24T12:00:00.000Z',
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

describe('outbound alerting engine', () => {
  afterEach(() => {
    setDbForTesting(null);
    resetSchemaInitCache();
    resetSeedCheckCache();
    (globalThis as Record<string, unknown>).__tuyaDemoState = undefined;
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('parses and validates alerting env config safely', () => {
    const empty = getAlertingConfigFromEnv({});
    expect(hasConfiguredAlertChannel(empty)).toBe(false);
    expect(empty.cooldownMinutes).toBe(180);
    expect(empty.lowBatteryPct).toBe(20);

    const cfg = getAlertingConfigFromEnv({
      ALERT_WEBHOOK_URL: 'https://hooks.example.com/alert',
      ALERT_WEBHOOK_SECRET: 'sec123',
      ALERT_TELEGRAM_BOT_TOKEN: 'bot1',
      ALERT_TELEGRAM_CHAT_ID: 'chat1',
      ALERT_DISCORD_WEBHOOK_URL: 'ftp://invalid.example.com',
      ALERT_NTFY_URL: 'https://ntfy.sh/home',
      ALERT_COOLDOWN_MINUTES: '2', // clamped/fallback to 180 because < 5
      ALERT_LOW_BATTERY_PCT: '12',
      ALERT_POWER_PEAK_W: '3500',
    });
    expect(hasConfiguredAlertChannel(cfg)).toBe(true);
    expect(cfg.webhookUrl).toBe('https://hooks.example.com/alert');
    expect(cfg.discordWebhookUrl).toBeNull();
    expect(cfg.cooldownMinutes).toBe(180);
    expect(cfg.lowBatteryPct).toBe(12);
    expect(cfg.powerPeakW).toBe(3500);
  });

  it('evaluates safety, low battery, offline > 24h, power peak, and vendor errors', () => {
    const now = new Date('2026-11-24T12:00:00.000Z');
    const candidates = evaluateAlertCandidates({
      now,
      lowBatteryPct: 15,
      powerPeakW: 2000,
      devices: [
        makeDevice({
          id: 'xs1',
          name: 'Smoke Alarm',
          primaryVendor: 'xsense',
          lastRawStatus: [
            { code: 'xsense:unitType', value: 'smokeCoDetector' },
            { code: 'xsense:alarmStatus', value: 'smoke' },
          ],
        }),
        makeDevice({ id: 'bat1', name: 'Contact Door', lastBatteryPct: 14 }),
        makeDevice({
          id: 'batMains',
          name: 'Forced Mains Sensor',
          lastBatteryPct: 10,
          dpConfig: { powerSource: 'mains' },
        }),
        makeDevice({
          id: 'offOld',
          name: 'Old Plug',
          isOnline: false,
          lastSeenAt: '2026-11-23T08:00:00.000Z',
        }),
        makeDevice({
          id: 'offExempt',
          name: 'Seasonal Plug',
          isOnline: false,
          ignoreOfflineAlert: true,
          lastSeenAt: '2026-11-20T08:00:00.000Z',
        }),
        makeDevice({
          id: 'offRecent',
          name: 'Recent Plug',
          isOnline: false,
          lastSeenAt: '2026-11-24T06:00:00.000Z',
        }),
        makeDevice({ id: 'pwr1', name: 'Heater', lastPowerW: 2500 }),
        makeDevice({ id: 'pwrExcl', name: 'Main Clamp', lastPowerW: 5000, excludeFromTotals: true }),
      ],
      vendors: [
        { vendor: 'daikin', label: 'Daikin Onecta', lastError: 'Token expired' },
        {
          vendor: 'kasa',
          label: 'Kasa',
          lastError:
            "Aucune pièce/groupe Kasa remonté par le cloud TP-Link — assignez vos pièces dans l'onglet Appareils ou Pièces.",
        },
        { vendor: 'tuya', label: 'Tuya Cloud', lastError: null },
      ],
    });

    const keys = candidates.map((c) => c.dedupKey);
    expect(keys).toContain('safety:xs1');
    expect(keys).toContain('battery:bat1');
    expect(keys).not.toContain('battery:batMains');
    expect(candidates.find((c) => c.dedupKey === 'battery:bat1')?.severity).toBe('critical');
    expect(keys).toContain('offline:offOld');
    expect(keys).not.toContain('offline:offExempt');
    expect(keys).not.toContain('offline:offRecent');
    expect(keys).toContain('power_peak');
    expect(keys).toContain('vendor_error:daikin');
    expect(keys).not.toContain('vendor_error:kasa');
    expect(keys).not.toContain('vendor_error:tuya');
    expect(candidates.find((c) => c.dedupKey === 'safety:xs1')?.severity).toBe('critical');
  });

  it('dispatches formatted payloads to all configured channels and enforces cooldown deduplication', async () => {
    const sentMap = new Map<string, Date>();
    const fetchMock = vi.fn(async () => new Response('ok', { status: 200 }));
    const config = getAlertingConfigFromEnv({
      ALERT_WEBHOOK_URL: 'https://hooks.example.com/hook',
      ALERT_WEBHOOK_SECRET: 'top-secret',
      ALERT_TELEGRAM_BOT_TOKEN: 'tg-token',
      ALERT_TELEGRAM_CHAT_ID: '12345',
      ALERT_DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/1/abc',
      ALERT_NTFY_URL: 'https://ntfy.sh/test-topic',
      ALERT_NTFY_TOKEN: 'tk_123',
      ALERT_COOLDOWN_MINUTES: '60',
    });

    const candidates = [
      {
        dedupKey: 'safety:xs1',
        severity: 'critical' as const,
        title: 'Alerte sécurité',
        message: 'Fumée détectée',
      },
    ];

    const t0 = new Date('2026-11-24T12:00:00.000Z');
    const first = await dispatchAlerts({
      candidates,
      config,
      now: t0,
      cooldownLookup: async (key) => sentMap.get(key) ?? null,
      markSent: async (c, dt) => {
        sentMap.set(c.dedupKey, dt);
      },
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(first).toEqual({ sent: 1, skippedCooldown: 0, failedChannels: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // Within 60 min cooldown -> skipped
    const t1 = new Date('2026-11-24T12:30:00.000Z');
    const second = await dispatchAlerts({
      candidates,
      config,
      now: t1,
      cooldownLookup: async (key) => sentMap.get(key) ?? null,
      markSent: async (c, dt) => {
        sentMap.set(c.dedupKey, dt);
      },
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(second).toEqual({ sent: 0, skippedCooldown: 1, failedChannels: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('handles channel failures, Demo Mode post-collection alerting, and PGlite cooldown persistence', async () => {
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

    // Demo Mode runPostCollectionAlerting
    (globalThis as Record<string, unknown>).__tuyaDemoState = undefined;
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('ALERT_WEBHOOK_URL', 'https://hooks.example.test/alert');
    vi.stubEnv('ALERT_LOW_BATTERY_PCT', '50');
    const state = getDemoState();
    state.devices[0].lastBatteryPct = 10;
    state.devices[0].isMonitored = true;
    const demoFetch = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', demoFetch);
    const demoRes = await runPostCollectionAlerting(null, new Date());
    expect(demoRes.sent).toBeGreaterThanOrEqual(1);
    expect(demoFetch).toHaveBeenCalled();

    // Live PGlite runPostCollectionAlerting + DB cooldown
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
    const liveAlertCooldown = await runPostCollectionAlerting(db);
    expect(liveAlertCooldown.skippedCooldown).toBeGreaterThanOrEqual(1);

    await client.close();
  }, 30_000);

  it('never alerts on normal motion/presence, only on tamper', () => {
    const now = new Date('2026-12-26T12:00:00.000Z');
    const candidates = evaluateAlertCandidates({
      devices: [
        {
          id: 'pir_normal',
          name: 'PIR Salon',
          customName: null,
          primaryVendor: 'tuya',
          systems: ['tuya'],
          roomId: 1,
          category: 'motion',
          tuyaCategory: 'pir',
          productName: 'PIR',
          ipAddress: null,
          macAddress: null,
          isOnline: true,
          isMonitored: true,
          excludeFromTotals: false,
          energyMode: 'hybrid',
          dpConfig: { motion: { code: 'pir', scale: 1 } },
          lastRawStatus: [{ code: 'pir', value: 'pir' }],
          lastSeenAt: now.toISOString(),
          lastPowerW: null,
          lastVoltageV: null,
          lastAddEleKwh: null,
          lastTempC: null,
          lastHumidityPct: null,
          lastBatteryPct: 90,
          lastContactOpen: null,
        },
        {
          id: 'hps_tamper',
          name: 'Radar Bureau',
          customName: null,
          primaryVendor: 'tuya',
          systems: ['tuya'],
          roomId: 2,
          category: 'motion',
          tuyaCategory: 'hps',
          productName: 'HPS',
          ipAddress: null,
          macAddress: null,
          isOnline: true,
          isMonitored: true,
          excludeFromTotals: false,
          energyMode: 'hybrid',
          dpConfig: { motion: { code: 'presence_state', scale: 1 } },
          lastRawStatus: [
            { code: 'presence_state', value: 'presence' },
            { code: 'tamper', value: true },
          ],
          lastSeenAt: now.toISOString(),
          lastPowerW: null,
          lastVoltageV: null,
          lastAddEleKwh: null,
          lastTempC: null,
          lastHumidityPct: null,
          lastBatteryPct: null,
          lastContactOpen: null,
        },
      ],
      vendors: [],
      now,
      lowBatteryPct: 15,
      powerPeakW: null,
    });
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ dedupKey: 'tamper:hps_tamper', severity: 'critical' });
  });
});
