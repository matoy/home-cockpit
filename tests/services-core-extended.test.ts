import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bulkMergeDevices,
  bulkToggleDeviceSystemTag,
  mergeDevices,
  toggleDeviceSystemTag,
  unlinkDeviceVendor,
} from '@/lib/services/device-links-service';
import { runCollection } from '@/lib/services/collection-service';
import {
  createManualDevice,
  createRoom,
  createTariff,
  deleteDevices,
  deleteManualDevice,
  deleteRoom,
  deleteTariff,
  syncRoomsFromVendor,
  updateDevice,
  updateRoom,
  updateTariff,
} from '@/lib/data-service';
import {
  cleanupDefaultSeededRoomsInDb,
  computeDeviceMetricsForDpConfig,
  ensureMissingRoomsInDb,
  ensureMissingRoomsInDemo,
  getEnvStatus,
  inferRoomStyle,
  mapDbAutomation,
  mapDbMeterReading,
} from '@/lib/services/shared';
import { getDemoState } from '@/lib/demo-store';
import { createPgliteTestContext, type PgliteTestContext } from './helpers/pglite-db';

describe('core services: device-links, collection, shared, rooms/devices/tariffs (PGlite & Demo)', () => {
  let ctx: PgliteTestContext;

  beforeEach(async () => {
    (globalThis as Record<string, unknown>).__tuyaDemoState = undefined;
    ctx = await createPgliteTestContext();
  });

  afterEach(async () => {
    if (ctx) await ctx.close();
  });

  it('infers room styles, reads env status, and manages room creation/cleanup', async () => {
    expect(inferRoomStyle('Salon', 0).icon).toBe('Sofa');
    expect(inferRoomStyle('Bureau', 1).icon).toBe('Monitor');
    expect(inferRoomStyle('Cuisine', 2).icon).toBe('Utensils');
    expect(inferRoomStyle('Chambre', 3).icon).toBe('Bed');
    expect(inferRoomStyle('Salle de Bain', 4).icon).toBe('Bath');
    expect(inferRoomStyle('Grenier', 5).icon).toBe('Home');

    expect(getEnvStatus(false, false, false, false).mode).toBe('live');

    const demoRooms = ensureMissingRoomsInDemo(['Atelier', 'Atelier']);
    expect(demoRooms.createdCount).toBe(1);

    const dbRooms = await ensureMissingRoomsInDb(ctx.db, ['Salon', 'Cuisine', 'Salon']);
    expect(dbRooms.createdCount).toBe(2);
    await cleanupDefaultSeededRoomsInDb(ctx.db, ['Cuisine'], dbRooms.existingRoomsRows);
  });

  it('covers device-links toggle, unlink, merge, bulk toggle, and bulk merge on PGlite', async () => {
    const room = await createRoom({ name: 'Salon', icon: 'Sofa', color: '#3b82f6' });
    const d1 = await createManualDevice({
      name: 'Prise A',
      roomId: room.id,
      category: 'power',
      primaryVendor: 'tuya',
      systems: ['tuya'],
    });
    const d2 = await createManualDevice({
      name: 'Prise B',
      roomId: null,
      category: 'power',
      primaryVendor: 'kasa',
      systems: ['kasa'],
    });
    const d3 = await createManualDevice({
      name: 'Prise C',
      roomId: null,
      category: 'power',
      primaryVendor: 'somfy',
      systems: ['somfy'],
    });

    // Cannot remove primary vendor
    await expect(
      toggleDeviceSystemTag({ deviceId: d1.id, vendor: 'tuya', enabled: false })
    ).rejects.toThrow(/principal/);
    await expect(unlinkDeviceVendor({ deviceId: d1.id, vendor: 'tuya' })).rejects.toThrow(
      /principal/
    );

    // Toggle secondary on and off
    const tagged = await toggleDeviceSystemTag({ deviceId: d1.id, vendor: 'kasa', enabled: true });
    expect(tagged?.systems).toContain('kasa');
    const untagged = await unlinkDeviceVendor({ deviceId: d1.id, vendor: 'kasa' });
    expect(untagged?.systems).not.toContain('kasa');

    // Missing device returns null
    expect(
      await toggleDeviceSystemTag({ deviceId: 'missing', vendor: 'kasa', enabled: true })
    ).toBeNull();

    // Bulk toggle empty / enable / already-set / disable / skipped-primary / not-found
    const emptyBulk = await bulkToggleDeviceSystemTag({
      deviceIds: [],
      vendor: 'kasa',
      enabled: true,
    });
    expect(emptyBulk.requestedCount).toBe(0);

    const bulkOn = await bulkToggleDeviceSystemTag({
      deviceIds: [d1.id, d2.id, 'nope'],
      vendor: 'google_home',
      enabled: true,
    });
    expect(bulkOn.updatedCount).toBe(2);
    expect(bulkOn.notFoundCount).toBe(1);

    const bulkAlready = await bulkToggleDeviceSystemTag({
      deviceIds: [d1.id],
      vendor: 'google_home',
      enabled: true,
    });
    expect(bulkAlready.alreadySetCount).toBe(1);

    const bulkOff = await bulkToggleDeviceSystemTag({
      deviceIds: [d1.id, d2.id, d3.id],
      vendor: 'kasa',
      enabled: false,
    });
    expect(bulkOff.skippedPrimaryCount).toBe(1);

    // Merge errors and valid merge + bulk merge
    await expect(mergeDevices({ targetDeviceId: d1.id, sourceDeviceId: d1.id })).rejects.toThrow(
      /lui-même/
    );
    expect(
      await mergeDevices({ targetDeviceId: 'missing', sourceDeviceId: d2.id })
    ).toBeNull();

    const merged = await mergeDevices({ targetDeviceId: d1.id, sourceDeviceId: d2.id });
    expect(merged?.systems).toEqual(expect.arrayContaining(['tuya', 'kasa']));

    const d4 = await createManualDevice({
      name: 'Prise D',
      roomId: null,
      category: 'power',
      primaryVendor: 'daikin',
      systems: ['daikin'],
    });
    const bulkMerged = await bulkMergeDevices({
      pairs: [
        { targetDeviceId: d1.id, sourceDeviceId: d3.id },
        { targetDeviceId: d1.id, sourceDeviceId: d1.id },
        { targetDeviceId: 'missing', sourceDeviceId: d4.id },
      ],
    });
    expect(bulkMerged.mergedCount).toBe(1);
    expect(bulkMerged.skippedCount).toBe(2);

    // Cover PGlite bulkToggleDeviceSystemTag enable -> disable -> alreadySet branches
    const toggleOn = await bulkToggleDeviceSystemTag({
      deviceIds: [d4.id],
      vendor: 'kasa',
      enabled: true,
    });
    expect(toggleOn.updatedCount).toBe(1);
    const toggleOff = await bulkToggleDeviceSystemTag({
      deviceIds: [d4.id],
      vendor: 'kasa',
      enabled: false,
    });
    expect(toggleOff.updatedCount).toBe(1);
    const toggleOffAgain = await bulkToggleDeviceSystemTag({
      deviceIds: [d4.id],
      vendor: 'kasa',
      enabled: false,
    });
    expect(toggleOffAgain.alreadySetCount).toBe(1);
  });

  it('covers demo branch of device-links and CRUD helpers', async () => {
    await ctx.close();
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('APP_PASSWORD', 'test-password');
    const state = getDemoState();
    const first = state.devices[0];
    const second = state.devices[1];

    const bulk = await bulkToggleDeviceSystemTag({
      deviceIds: [first.id, second.id, 'unknown'],
      vendor: 'xiaomi',
      enabled: true,
    });
    expect(bulk.updatedCount).toBe(2);
    const bulkOff = await bulkToggleDeviceSystemTag({
      deviceIds: [first.id, second.id],
      vendor: 'xiaomi',
      enabled: false,
    });
    expect(bulkOff.updatedCount).toBe(2);

    const demoLog = await runCollection('manual');
    expect(demoLog.status).toBe('success');

    // Reopen pglite for afterEach cleanup
    ctx = await createPgliteTestContext();
  });

  it('covers rooms/devices/tariffs CRUD and collection-service error/empty path on PGlite', async () => {
    vi.stubEnv('TUYA_ACCESS_ID', '');
    vi.stubEnv('TUYA_ACCESS_SECRET', '');
    vi.stubEnv('KASA_EMAIL', '');
    vi.stubEnv('KASA_PASSWORD', '');
    vi.stubEnv('SOMFY_EMAIL', '');
    vi.stubEnv('SOMFY_PASSWORD', '');
    vi.stubEnv('XSENSE_EMAIL', '');
    vi.stubEnv('XSENSE_PASSWORD', '');
    vi.stubEnv('SIEMENS_HOME_CONNECT_CLIENT_ID', '');
    vi.stubEnv('SIEMENS_HOME_CONNECT_CLIENT_SECRET', '');
    vi.stubEnv('GOOGLE_HOME_MODE', 'off');

    const logErr = await runCollection('schedule');
    expect(logErr.status).toBe('error');
    expect(logErr.errorMessage).toMatch(/Aucun fournisseur configuré/);

    // No vendor ready for room sync in live DB
    await expect(syncRoomsFromVendor('all')).rejects.toThrow(/Aucun système/i);
    await expect(syncRoomsFromVendor('daikin')).rejects.toThrow(/pas support/i);

    const room = await createRoom({ name: 'Bureau', icon: 'Monitor', color: '#8b5cf6' });
    expect(await updateRoom(room.id, { targetTempMin: 18, targetTempMax: 23 })).toMatchObject({
      targetTempMin: 18,
    });
    expect(await updateRoom(99999, { name: 'X' })).toBeNull();

    const dev = await createManualDevice({
      name: 'Lampe',
      roomId: room.id,
      category: 'other',
      primaryVendor: 'tuya',
      systems: ['tuya'],
    });
    await expect(createManualDevice({ name: '   ' })).rejects.toThrow(/requis/i);
    expect(await updateDevice(dev.id, { customName: 'Lampe Bureau', systems: ['tuya', 'kasa'] })).toMatchObject({
      customName: 'Lampe Bureau',
    });
    expect(await updateDevice(dev.id, { systems: ['tuya'], dpConfig: { power: { code: 'cur_power', scale: 1 } } })).toMatchObject({
      primaryVendor: 'tuya',
    });
    expect(await deleteDevices([dev.id, 'nope'])).toBe(1);

    const dev2 = await createManualDevice({
      name: 'Lampe 2',
      roomId: room.id,
      category: 'other',
      primaryVendor: 'kasa',
      systems: ['kasa'],
    });
    expect(await deleteManualDevice(dev2.id)).toBe(true);

    const tariffs = await createTariff({
      label: 'Test Base',
      startDate: '2026-01-01',
      endDate: null,
      mode: 'BASE',
      baseRateEur: 0.25,
      hpRateEur: null,
      hcRateEur: null,
      hcSlots: [],
      monthlySubscriptionEur: 12,
      vatRatePct: 20,
      subscriptionVatRatePct: 5.5,
      exciseRateEur: 0,
      contributions: [],
    });
    const createdTariff = tariffs.find((t) => t.label === 'Test Base')!;
    const afterUpdate = await updateTariff(createdTariff.id, { label: 'Test Base Updated' });
    expect(afterUpdate.some((t) => t.label === 'Test Base Updated')).toBe(true);
    const afterDelete = await deleteTariff(createdTariff.id);
    expect(afterDelete.some((t) => t.id === createdTariff.id)).toBe(false);

    await deleteRoom(room.id);
  });
});

describe('core services pure helpers: room styles, env status & row mappers', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('covers inferRoomStyle variants, OIDC env detection, mapDbAutomation & computeDeviceMetricsForDpConfig', () => {
    for (const [idx, rName] of [
      'Cuisine',
      'Chambre',
      'Salle de bain',
      'Bureau',
      'Garage',
      'Jardin',
      'Entrée',
      'Buanderie',
      'Salon',
      'Pièce mystère',
    ].entries()) {
      expect(inferRoomStyle(rName, idx).icon).toBeTruthy();
    }

    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('APP_PASSWORD', '');
    vi.stubEnv('AUTH_OIDC_ISSUER', 'https://accounts.google.com');
    vi.stubEnv('AUTH_OIDC_CLIENT_ID', 'cid');
    const env = getEnvStatus();
    expect(env.mode).toBe('demo');
    expect(env.oidcConfigured).toBe(true);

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

    const autoNoRaw = mapDbAutomation({
      id: 'auto-2',
      homeId: 'home-1',
      vendor: 'tuya',
      name: 'Auto Plain',
      ruleType: 'scene',
      enabled: false,
      matchType: 'scene',
      effectiveTime: null,
      conditions: [],
      actions: [],
      rawPayload: null,
      syncedAt: now,
    } as Parameters<typeof mapDbAutomation>[0]);
    expect(autoNoRaw.ruleType).toBe('scene');

    expect(
      mapDbMeterReading({
        id: 1,
        pointId: '12345678901234',
        granularity: 'load_curve_30m',
        recordedAt: now,
        dateKey: '2026-12-20',
        energyKwh: 0.4,
        powerW: 800,
      }).granularity
    ).toBe('load_curve_30m');
    expect(
      mapDbMeterReading({
        id: 2,
        pointId: '12345678901234',
        granularity: 'other',
        recordedAt: now,
        dateKey: '2026-12-20',
        energyKwh: 5.0,
        powerW: null,
      }).granularity
    ).toBe('daily_kwh');
  });
});
