import { extractCoverSummary } from './covers-utils';
import {
  createDemoAutomations,
  createDemoDevices,
  createDemoRooms,
  createDemoTariffs,
} from './demo/demo-fixtures';
import {
  createDemoDeviceEvents,
  createDemoLogs,
  generateDemoMeterReadings,
  generateDemoReadingsAndSyncDevices,
  pseudoNoise,
} from './demo/demo-series';
import {
  diffDeviceStateEvents,
  persistDeviceEventsInDemo,
  type NewDeviceEventInput,
} from './device-events';
import { computeHybridEnergyKwh } from './tariff-engine';
import type {
  AutomationRecord,
  CollectionLogRecord,
  DeviceEventRecord,
  DeviceRecord,
  DeviceVendorLinkRecord,
  GoogleHomeMode,
  MeterReadingRecord,
  MetricReadingRecord,
  RoomRecord,
  TariffPeriodRecord,
  VendorId,
} from '@/types';

export interface DemoVendorConnectionState {
  mode:
  | 'cloud_key'
  | 'cloud_account'
  | 'oauth_prod'
  | 'oauth_simulator'
  | 'oauth_cn'
  | 'bearer_token'
  | GoogleHomeMode;
  connected: boolean;
  config?: Record<string, unknown>;
  lastSyncedAt: string | null;
  lastError: string | null;
}

interface DemoState {
  rooms: RoomRecord[];
  devices: DeviceRecord[];
  vendorLinks: DeviceVendorLinkRecord[];
  vendorConnections: Record<VendorId, DemoVendorConnectionState>;
  readings: MetricReadingRecord[];
  meterReadings: MeterReadingRecord[];
  consoApiConfig: { prm: string; token: string; subscribedKva: number | null } | null;
  tariffs: TariffPeriodRecord[];
  automations: AutomationRecord[];
  deviceEvents: DeviceEventRecord[];
  logs: CollectionLogRecord[];
  nextRoomId: number;
  nextReadingId: number;
  nextMeterReadingId: number;
  nextTariffId: number;
  nextLogId: number;
  nextLinkId: number;
  nextDeviceEventId: number;
}

declare global {
  var __tuyaDemoState: DemoState | undefined;
}

function createInitialDemoState(): DemoState {
  const now = new Date();
  const alignedNow = new Date(now);
  alignedNow.setMinutes(now.getMinutes() >= 30 ? 30 : 0, 0, 0);

  const demoPrm = '00000000001234';
  const syncedIso = alignedNow.toISOString();

  const rooms = createDemoRooms(alignedNow);
  const devices = createDemoDevices(alignedNow);
  const tariffs = createDemoTariffs(alignedNow);
  const automations = createDemoAutomations(alignedNow);

  const { readings, nextReadingId } = generateDemoReadingsAndSyncDevices(alignedNow, devices);
  const { meterReadings, nextMeterReadingId } = generateDemoMeterReadings(now, readings, demoPrm);
  const logs = createDemoLogs(alignedNow, devices.length);
  const demoDeviceEvents = createDemoDeviceEvents(now);

  let nextLinkId = 1;
  const vendorLinks: DeviceVendorLinkRecord[] = [];
  for (const d of devices) {
    vendorLinks.push({
      id: nextLinkId++,
      deviceId: d.id,
      vendor: d.primaryVendor,
      externalId:
        d.primaryVendor === 'google_home'
          ? `enterprises/demo/devices/${d.id}`
          : d.primaryVendor === 'kasa'
            ? d.id.replace(/^kasa_/, '')
            : d.primaryVendor === 'home_connect'
              ? d.id.replace(/^hc_/, '')
              : d.primaryVendor === 'somfy'
                ? d.id.replace(/^somfy_/, '')
                : d.primaryVendor === 'daikin'
                  ? d.id.replace(/^daikin_/, '')
                  : d.primaryVendor === 'xsense'
                    ? d.id.replace(/^xsense_/, '')
                    : d.primaryVendor === 'xiaomi'
                      ? d.id.replace(/^xiaomi_/, '')
                      : d.id,
      externalName: d.name,
      isPrimaryTelemetry: true,
      linkedAt: syncedIso,
    });
    if (
      (d.primaryVendor === 'tuya' ||
        d.primaryVendor === 'kasa' ||
        d.primaryVendor === 'home_connect' ||
        d.primaryVendor === 'somfy' ||
        d.primaryVendor === 'daikin' ||
        d.primaryVendor === 'xsense' ||
        d.primaryVendor === 'xiaomi') &&
      d.systems.includes('google_home')
    ) {
      vendorLinks.push({
        id: nextLinkId++,
        deviceId: d.id,
        vendor: 'google_home',
        externalId: `enterprises/demo/devices/gh_${d.id}`,
        externalName: d.customName || d.name,
        isPrimaryTelemetry: false,
        linkedAt: syncedIso,
      });
    }
    d.vendorLinks = vendorLinks.filter((l) => l.deviceId === d.id);
  }

  const vendorConnections: Record<VendorId, DemoVendorConnectionState> = {
    tuya: { mode: 'cloud_key', connected: true, lastSyncedAt: syncedIso, lastError: null },
    kasa: { mode: 'cloud_account', connected: true, lastSyncedAt: syncedIso, lastError: null },
    home_connect: { mode: 'oauth_prod', connected: true, lastSyncedAt: syncedIso, lastError: null },
    somfy: { mode: 'cloud_account', connected: true, lastSyncedAt: syncedIso, lastError: null },
    daikin: { mode: 'oauth_prod', connected: true, lastSyncedAt: syncedIso, lastError: null },
    xsense: { mode: 'cloud_account', connected: true, lastSyncedAt: syncedIso, lastError: null },
    xiaomi: { mode: 'cloud_account', connected: true, lastSyncedAt: syncedIso, lastError: null },
    google_home: { mode: 'mcp', connected: true, lastSyncedAt: syncedIso, lastError: null },
    conso_api: {
      mode: 'bearer_token',
      connected: true,
      config: { prm: demoPrm, subscribedKva: 9, source: 'db' },
      lastSyncedAt: syncedIso,
      lastError: null,
    },
  };

  return {
    rooms,
    devices,
    vendorLinks,
    vendorConnections,
    readings,
    meterReadings,
    consoApiConfig: { prm: demoPrm, token: 'demo-conso-api-token', subscribedKva: 9 },
    tariffs,
    automations,
    deviceEvents: demoDeviceEvents,
    logs,
    nextRoomId: rooms.length + 1,
    nextReadingId,
    nextMeterReadingId,
    nextTariffId: tariffs.length + 1,
    nextLogId: logs.length + 1,
    nextLinkId,
    nextDeviceEventId: demoDeviceEvents.length + 1,
  };
}

export function getDemoState(): DemoState {
  if (!globalThis.__tuyaDemoState) {
    globalThis.__tuyaDemoState = createInitialDemoState();
  }
  return globalThis.__tuyaDemoState;
}

export function simulateDemoCollection(trigger: 'schedule' | 'manual'): CollectionLogRecord {
  const state = getDemoState();
  const startedAt = Date.now();
  const now = new Date();
  let inserted = 0;

  for (const dev of state.devices) {
    if (!dev.isMonitored) continue;

    const jitter = pseudoNoise(now.getTime() / 1000 + inserted);
    let powerW: number | null = dev.lastPowerW;
    let tempC: number | null = dev.lastTempC;
    let humidityPct: number | null = dev.lastHumidityPct;
    let addEleKwh: number | null = dev.lastAddEleKwh;
    let contactOpen: boolean | null = dev.lastContactOpen;

    if (powerW !== null) {
      powerW = Math.max(2, Math.round((powerW + (jitter - 0.5) * 18) * 10) / 10);
      if (addEleKwh !== null) {
        addEleKwh = Math.round((addEleKwh + (powerW / 1000) * 0.5) * 1000) / 1000;
      }
    }
    if (tempC !== null) {
      tempC = Math.round((tempC + (jitter - 0.5) * 0.3) * 10) / 10;
    }
    if (humidityPct !== null) {
      humidityPct = Math.min(95, Math.max(20, Math.round(humidityPct + (jitter - 0.5) * 2)));
    }
    if (contactOpen !== null && jitter > 0.72) {
      contactOpen = !contactOpen;
    }

    const coverSummary = extractCoverSummary(dev);
    let coverState: MetricReadingRecord['coverState'] = coverSummary ? coverSummary.state : null;
    let coverOpenPct: number | null = coverSummary ? coverSummary.openPct : null;
    if (coverSummary && jitter > 0.55 && !coverSummary.unidirectional) {
      coverOpenPct =
        coverOpenPct === 0 ? 50 : coverOpenPct !== null && coverOpenPct < 100 ? 100 : 0;
      coverState = coverOpenPct === 0 ? 'closed' : coverOpenPct === 100 ? 'open' : 'partial';
      const baseTraits = (dev.lastRawStatus ?? []).filter(
        (item) =>
          item.code !== 'core:ClosureState' &&
          item.code !== 'core:OpenClosedState' &&
          item.code !== 'percent_state' &&
          item.code !== 'situation_set'
      );
      if (dev.primaryVendor === 'somfy') {
        dev.lastRawStatus = [
          ...baseTraits,
          { code: 'core:ClosureState', value: 100 - coverOpenPct },
          { code: 'core:OpenClosedState', value: coverState === 'closed' ? 'closed' : 'open' },
        ];
      } else {
        dev.lastRawStatus = [
          ...baseTraits,
          { code: 'percent_state', value: 100 - coverOpenPct },
          {
            code: 'situation_set',
            value:
              coverState === 'closed'
                ? 'fully_close'
                : coverState === 'open'
                  ? 'fully_open'
                  : 'half',
          },
        ];
      }
    }

    const energyRes =
      powerW !== null
        ? computeHybridEnergyKwh({
          energyMode: dev.energyMode,
          powerW,
          currentAddEleKwh: addEleKwh,
          previousAddEleKwh: dev.lastAddEleKwh,
          previousSeenAt: dev.lastSeenAt,
          now,
        })
        : null;

    const hasNumericOrContact =
      powerW !== null ||
      tempC !== null ||
      humidityPct !== null ||
      contactOpen !== null ||
      coverSummary !== null;

    if (hasNumericOrContact) {
      state.readings.push({
        id: state.nextReadingId++,
        deviceId: dev.id,
        roomId: dev.roomId,
        recordedAt: now.toISOString(),
        powerW,
        voltageV: dev.lastVoltageV,
        energyKwh: energyRes ? energyRes.energyKwh : null,
        energySource: energyRes ? energyRes.source : null,
        tempC,
        humidityPct,
        contactOpen,
        coverState,
        coverOpenPct,
      });
      inserted += 1;
    }

    const previousSnapshot = {
      name: dev.name,
      primaryVendor: dev.primaryVendor,
      category: dev.category,
      tuyaCategory: dev.tuyaCategory,
      isOnline: dev.isOnline,
      lastBatteryPct: dev.lastBatteryPct,
      lastContactOpen: dev.lastContactOpen,
      lastRawStatus: dev.lastRawStatus,
      dpConfig: dev.dpConfig,
    };

    dev.lastPowerW = powerW;
    dev.lastAddEleKwh = addEleKwh;
    dev.lastTempC = tempC;
    dev.lastHumidityPct = humidityPct;
    dev.lastContactOpen = contactOpen;
    dev.lastSeenAt = now.toISOString();

    const diffEvents: NewDeviceEventInput[] = diffDeviceStateEvents({
      previous: previousSnapshot,
      current: {
        name: dev.name,
        primaryVendor: dev.primaryVendor,
        category: dev.category,
        tuyaCategory: dev.tuyaCategory,
        isOnline: dev.isOnline,
        lastBatteryPct: dev.lastBatteryPct,
        lastContactOpen: dev.lastContactOpen,
        lastRawStatus: dev.lastRawStatus,
        dpConfig: dev.dpConfig,
      },
      deviceId: dev.id,
      roomId: dev.roomId,
      vendor: dev.primaryVendor,
      occurredAt: now,
    });
    persistDeviceEventsInDemo(state, diffEvents);
  }

  const log: CollectionLogRecord = {
    id: state.nextLogId++,
    executedAt: now.toISOString(),
    trigger,
    devicesCount: state.devices.length,
    readingsInserted: inserted,
    status: 'success',
    errorMessage: null,
    durationMs: Math.max(45, Date.now() - startedAt + 140),
  };

  state.logs.unshift(log);
  return log;
}
