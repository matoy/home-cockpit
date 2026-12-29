import { describe, expect, it } from 'vitest';
import { computeNavTabBadges } from '@/lib/nav-badges';
import type { DashboardPayload, DeviceRecord } from '@/types';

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
    lastSeenAt: '2026-12-20T10:00:00.000Z',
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

function makePayload(overrides: Partial<DashboardPayload> = {}): DashboardPayload {
  return {
    env: {
      mode: 'live',
      databaseConfigured: true,
      tuyaConfigured: true,
      tuyaRegion: 'eu',
      tuyaUserUidConfigured: true,
      googleHomeApiEnabled: false,
      googleHomeConfigured: false,
      googleHomeMode: 'mcp',
      googleHomeConnected: false,
      googleSdmProjectConfigured: false,
      kasaConfigured: false,
      kasaRegion: 'eu',
      homeConnectConfigured: false,
      homeConnectEnv: 'prod',
      homeConnectConnected: false,
      somfyConfigured: false,
      somfyRegion: 'eu',
      daikinConfigured: true,
      daikinConnected: false,
      xsenseConfigured: true,
      xiaomiConfigured: false,
      xiaomiRegion: 'de',
      xiaomiConnected: false,
      appPasswordConfigured: false,
      oidcConfigured: false,
      oidcProviderName: null,
      scheduleSecretConfigured: false,
    },
    range: '24h',
    customFrom: null,
    customTo: null,
    selectedRoomId: 'all',
    selectedSystem: 'all',
    generatedAt: '2026-12-20T10:00:00.000Z',
    kpis: {
      currentPowerW: 0,
      activePowerDevices: 0,
      totalPowerDevices: 0,
      periodEnergyKwh: 0,
      periodCostEur: 0,
      subscriptionCostEur: 0,
      effectiveRateEurPerKwh: 0.2,
      hpEnergyKwh: 0,
      hcEnergyKwh: 0,
      baseEnergyKwh: 0,
      hpCostEur: 0,
      hcCostEur: 0,
      baseCostEur: 0,
      standbyPowerW: 0,
      standbyAnnualCostEur: 0,
      avgTempC: 20,
      avgHumidityPct: 50,
      climateAlertsCount: 0,
    },
    rooms: [
      {
        id: 1,
        name: 'Salon',
        icon: 'Home',
        color: '#6366f1',
        targetTempMin: 19,
        targetTempMax: 22,
        targetHumidityMin: 40,
        targetHumidityMax: 60,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 2,
        name: 'Chambre',
        icon: 'Bed',
        color: '#10b981',
        targetTempMin: 18,
        targetTempMax: 21,
        targetHumidityMin: 40,
        targetHumidityMax: 60,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ],
    roomSummaries: [],
    devices: [],
    vendors: [],
    duplicateCandidates: [],
    tariffs: [],
    energyByRoom: [],
    energyByDevice: [],
    timeSeries: [],
    contacts: {
      summary: {
        totalSensors: 0,
        openCountNow: 0,
        closedCountNow: 0,
        onlineCount: 0,
        lowBatteryCount: 0,
        totalOpenEventsPeriod: 0,
        totalOpenMinutesPeriod: 0,
      },
      sensors: [],
      events: [],
      activitySeries: [],
    },
    covers: {
      byDevice: {},
      events: [],
      activitySeries: [],
    },
    automations: {
      summary: {
        totalCount: 0,
        automationsCount: 0,
        scenesCount: 0,
        enabledCount: 0,
        disabledCount: 0,
        healthyCount: 0,
        warningCount: 0,
        conflictsCount: 0,
        coveredDevicesCount: 0,
        totalDevicesCount: 0,
        coveredRoomsCount: 0,
        lastSyncedAt: null,
      },
      triggerBreakdown: [],
      topDevices: [],
      roomCoverage: [],
      insights: [],
      rules: [],
    },
    logs: [],
    ...overrides,
  };
}

describe('computeNavTabBadges', () => {
  it('computes warning (amber) and critical (rose) alongside config counts (emerald) across all tabs', () => {
    const payload = makePayload({
      kpis: {
        ...makePayload().kpis,
        climateAlertsCount: 2,
      },
      devices: [
        makeDevice({
          id: 'clim_low',
          name: 'Sonde Salon',
          category: 'climate',
          roomId: 1,
          lastTempC: 21,
          lastBatteryPct: 15,
        }),
        makeDevice({
          id: 'cover_open_low',
          name: 'Volet Salon',
          primaryVendor: 'somfy',
          systems: ['somfy'],
          tuyaCategory: 'RollerShutter',
          roomId: 1,
          lastBatteryPct: 18,
          lastRawStatus: [
            { code: 'somfy:uiClass', value: 'RollerShutter' },
            { code: 'somfy:protocol', value: 'io' },
            { code: 'core:ClosureState', value: 0 },
          ],
        }),
        makeDevice({
          id: 'cover_inv_closed',
          name: 'Volet Inversé',
          primaryVendor: 'somfy',
          systems: ['somfy'],
          tuyaCategory: 'RollerShutter',
          roomId: 1,
          invertCoverBadge: true,
          lastRawStatus: [
            { code: 'somfy:uiClass', value: 'RollerShutter' },
            { code: 'somfy:protocol', value: 'io' },
            { code: 'core:ClosureState', value: 100 },
          ],
        }),
        makeDevice({
          id: 'hvac_on',
          name: 'Split Salon',
          primaryVendor: 'daikin',
          systems: ['daikin'],
          roomId: 1,
          lastRawStatus: [
            { code: 'daikin:unitType', value: 'climateControl' },
            { code: 'daikin:onOff', value: 'on' },
          ],
        }),
        makeDevice({
          id: 'xs_alarm',
          name: 'Fumée Salon',
          primaryVendor: 'xsense',
          systems: ['xsense'],
          roomId: 1,
          lastBatteryPct: 12,
          lastRawStatus: [
            { code: 'xsense:unitType', value: 'smokeCoDetector' },
            { code: 'xsense:alarmStatus', value: 'smoke' },
          ],
        }),
        makeDevice({
          id: 'xs_offline',
          name: 'Fuite Cuisine',
          primaryVendor: 'xsense',
          systems: ['xsense'],
          roomId: 2,
          isOnline: false,
          lastRawStatus: [
            { code: 'xsense:unitType', value: 'waterLeakSensor' },
            { code: 'xsense:alarmStatus', value: 'normal' },
          ],
        }),
      ],
      vendors: [
        {
          vendor: 'tuya',
          label: 'Tuya',
          mode: 'cloud_key',
          configured: true,
          connected: true,
          devicesCount: 1,
          lastSyncedAt: '2026-12-20T10:00:00.000Z',
          lastError: null,
        },
        {
          vendor: 'daikin',
          label: 'Daikin',
          mode: 'oauth_prod',
          configured: true,
          connected: false,
          devicesCount: 1,
          lastSyncedAt: null,
          lastError: 'Token expired',
        },
        {
          vendor: 'google_home',
          label: 'Google Home',
          mode: 'mcp',
          configured: false,
          connected: true,
          devicesCount: 0,
          lastSyncedAt: null,
          lastError: null,
        },
      ],
      contacts: {
        summary: {
          totalSensors: 2,
          openCountNow: 1,
          closedCountNow: 1,
          onlineCount: 2,
          lowBatteryCount: 1,
          totalOpenEventsPeriod: 1,
          totalOpenMinutesPeriod: 15,
        },
        sensors: [
          {
            deviceId: 'c1',
            name: 'Porte Entrée',
            roomId: 1,
            roomName: 'Salon',
            roomColor: '#6366f1',
            isOnline: true,
            isOpen: true,
            batteryPct: 10,
            lastSeenAt: null,
            lastOpenedAt: null,
            openEventsCount: 1,
            openMinutes: 15,
          },
          {
            deviceId: 'c2',
            name: 'Fenêtre Chambre',
            roomId: 2,
            roomName: 'Chambre',
            roomColor: '#10b981',
            isOnline: true,
            isOpen: false,
            batteryPct: 90,
            lastSeenAt: null,
            lastOpenedAt: null,
            openEventsCount: 0,
            openMinutes: 0,
          },
        ],
        events: [],
        activitySeries: [],
      },
      automations: {
        ...makePayload().automations,
        summary: {
          ...makePayload().automations.summary,
          totalCount: 3,
          enabledCount: 2,
          disabledCount: 1,
          warningCount: 2,
        },
        rules: [
          {
            id: 'r1',
            homeId: 'h1',
            vendor: 'tuya',
            name: 'Règle Batterie',
            ruleType: 'automation',
            enabled: true,
            matchType: 'all',
            effectiveTime: null,
            conditions: [],
            actions: [],
            rawPayload: null,
            syncedAt: '2026-12-20T10:00:00.000Z',
            primaryTriggerCategory: 'device',
            rooms: [],
            triggerDevices: [],
            targetDevices: [],
            health: 'warning',
            diagnostics: [
              {
                id: 'd1',
                ruleId: 'r1',
                ruleName: 'Règle Batterie',
                severity: 'warning',
                kind: 'low_battery_dependency',
                message: 'low batt',
              },
            ],
          },
          {
            id: 'r2',
            homeId: 'h1',
            vendor: 'tuya',
            name: 'Règle Offline',
            ruleType: 'automation',
            enabled: true,
            matchType: 'all',
            effectiveTime: null,
            conditions: [],
            actions: [],
            rawPayload: null,
            syncedAt: '2026-12-20T10:00:00.000Z',
            primaryTriggerCategory: 'device',
            rooms: [],
            triggerDevices: [],
            targetDevices: [],
            health: 'warning',
            diagnostics: [
              {
                id: 'd2',
                ruleId: 'r2',
                ruleName: 'Règle Offline',
                severity: 'warning',
                kind: 'offline_dependency',
                message: 'offline',
              },
            ],
          },
          {
            id: 'r3',
            homeId: 'h1',
            vendor: 'tuya',
            name: 'Règle Désactivée',
            ruleType: 'automation',
            enabled: false,
            matchType: 'all',
            effectiveTime: null,
            conditions: [],
            actions: [],
            rawPayload: null,
            syncedAt: '2026-12-20T10:00:00.000Z',
            primaryTriggerCategory: 'device',
            rooms: [],
            triggerDevices: [],
            targetDevices: [],
            health: 'disabled',
            diagnostics: [
              {
                id: 'd3',
                ruleId: 'r3',
                ruleName: 'Règle Désactivée',
                severity: 'warning',
                kind: 'low_battery_dependency',
                message: 'ignored',
              },
            ],
          },
        ],
      },
    });

    const { badges, health, connectedSystemsCount } = computeNavTabBadges(payload, 'fr');

    expect(connectedSystemsCount).toBe(1);
    expect(health.criticalCount).toBe(5); // 1 safety + 1 vendor + 3 low batteries (clim, cover, xs)
    expect(health.warningCount).toBe(4); // 1 offline + 1 open+HVAC + 0 comfort + 2 automation warnings
    expect(badges.health).toEqual({ warning: 4, critical: 5 });
    expect(badges.climate).toEqual({ warning: 2, critical: 1 });
    expect(badges.contacts).toEqual({ warning: 1, critical: 1 });
    expect(badges.covers).toEqual({ warning: 2, critical: 1 });
    expect(badges.hvac).toEqual({ active: 1, warning: 1 });
    expect(badges.security).toEqual({ warning: 1, critical: 2 });
    expect(badges.devices).toEqual({ count: 6 });
    expect(badges.rooms).toEqual({ count: 2 });
    expect(badges.systems).toEqual({ count: 1, critical: 1 });
    expect(badges.automations).toEqual({ count: 3, warning: 1, critical: 1 });
    expect(badges.overview).toEqual({});
    expect(badges.energy).toEqual({});
    expect(badges.tariffs).toEqual({});
    expect(badges.guide).toEqual({});
  });

  it('respects unassigned room filter and system filter for scoped tabs', () => {
    const payload = makePayload({
      selectedRoomId: 'unassigned',
      selectedSystem: 'xsense',
      devices: [
        makeDevice({
          id: 'assigned_xs',
          name: 'Assigned',
          primaryVendor: 'xsense',
          systems: ['xsense'],
          roomId: 1,
          isOnline: false,
        }),
        makeDevice({
          id: 'unassigned_xs',
          name: 'Unassigned',
          primaryVendor: 'xsense',
          systems: ['xsense'],
          roomId: null,
          lastBatteryPct: 5,
          lastRawStatus: [
            { code: 'xsense:unitType', value: 'smokeCoDetector' },
            { code: 'xsense:alarmStatus', value: 'normal' },
          ],
        }),
      ],
    });

    const { badges } = computeNavTabBadges(payload, 'en');
    expect(badges.security).toEqual({ warning: undefined, critical: 1 });
    expect(badges.devices).toEqual({ count: 2 });
  });

  it('separates active (sky) HVAC units from real HVAC warnings (offline / open window)', () => {
    const payload = makePayload({
      devices: [
        makeDevice({
          id: 'hvac_on_ok',
          name: 'Split Salon',
          primaryVendor: 'daikin',
          systems: ['daikin'],
          roomId: 1,
          isOnline: true,
          lastRawStatus: [
            { code: 'daikin:unitType', value: 'climateControl' },
            { code: 'daikin:onOff', value: 'on' },
          ],
        }),
        makeDevice({
          id: 'hvac_offline_warn',
          name: 'Split Bureau',
          primaryVendor: 'daikin',
          systems: ['daikin'],
          roomId: 2,
          isOnline: false,
          ignoreOfflineAlert: false,
          lastRawStatus: [
            { code: 'daikin:unitType', value: 'climateControl' },
            { code: 'daikin:onOff', value: 'off' },
          ],
        }),
        makeDevice({
          id: 'hvac_offline_exempt',
          name: 'Split Garage',
          primaryVendor: 'daikin',
          systems: ['daikin'],
          roomId: 2,
          isOnline: false,
          ignoreOfflineAlert: true,
          lastRawStatus: [
            { code: 'daikin:unitType', value: 'climateControl' },
            { code: 'daikin:onOff', value: 'off' },
          ],
        }),
      ],
    });

    const baseBadges = computeNavTabBadges(payload, 'fr').badges;
    expect(baseBadges.hvac).toEqual({ active: 1, warning: 1 });

    // Window closed -> active only (no warning when no offline unit)
    const cleanPayload = makePayload({
      devices: [payload.devices[0]],
    });
    expect(computeNavTabBadges(cleanPayload, 'fr').badges.hvac).toEqual({
      active: 1,
      warning: undefined,
    });

    // Open contact sensor in same room as active HVAC -> warning incremented
    const openWindowPayload = makePayload({
      devices: [payload.devices[0]],
      contacts: {
        ...makePayload().contacts,
        summary: {
          ...makePayload().contacts.summary,
          totalSensors: 1,
          openCountNow: 1,
        },
        sensors: [
          {
            deviceId: 'c_salon',
            name: 'Fenêtre Salon',
            roomId: 1,
            roomName: 'Salon',
            roomColor: '#6366f1',
            isOnline: true,
            isOpen: true,
            batteryPct: 80,
            lastSeenAt: null,
            lastOpenedAt: null,
            openEventsCount: 1,
            openMinutes: 5,
          },
        ],
      },
    });
    expect(computeNavTabBadges(openWindowPayload, 'fr').badges.hvac).toEqual({
      active: 1,
      warning: 1,
    });
  });

  it('tracks active motion/presence in blue, low-battery/offline in amber, and tamper in rose on security badge', () => {
    const payload = makePayload({
      devices: [
        makeDevice({
          id: 'pir_active',
          name: 'PIR Entrée',
          primaryVendor: 'tuya',
          systems: ['tuya'],
          category: 'motion',
          tuyaCategory: 'pir',
          lastBatteryPct: 12,
          dpConfig: { motion: { code: 'pir', scale: 1 } },
          lastRawStatus: [{ code: 'pir', value: 'pir' }],
        }),
        makeDevice({
          id: 'hps_tamper_off',
          name: 'Radar Bureau',
          primaryVendor: 'tuya',
          systems: ['tuya'],
          category: 'motion',
          tuyaCategory: 'hps',
          isOnline: false,
          dpConfig: { motion: { code: 'presence_state', scale: 1 } },
          lastRawStatus: [
            { code: 'presence_state', value: 'presence' },
            { code: 'temper_alarm', value: 'alarm' },
          ],
        }),
      ],
    });
    expect(computeNavTabBadges(payload, 'fr').badges.security).toEqual({
      active: 2,
      warning: 1,
      critical: 2,
    });

    // Live batttery typo DP triggers critical on both security and health; mains override clears both
    const liveBattPayload = makePayload({
      devices: [
        makeDevice({
          id: 'hps_live_batt',
          name: 'Radar Couloir',
          primaryVendor: 'tuya',
          systems: ['tuya'],
          category: 'motion',
          tuyaCategory: 'hps',
          lastBatteryPct: null,
          dpConfig: { motion: { code: 'presence_state', scale: 1 } },
          lastRawStatus: [
            { code: 'presence_state', value: 'none' },
            { code: 'batttery', value: 20 },
          ],
        }),
      ],
    });
    expect(computeNavTabBadges(liveBattPayload, 'fr').badges.security).toEqual({
      active: undefined,
      warning: undefined,
      critical: 1,
    });
    expect(computeNavTabBadges(liveBattPayload, 'fr').badges.health.critical).toBe(1);

    const forcedMainsPayload = makePayload({
      devices: [
        makeDevice({
          ...liveBattPayload.devices[0],
          dpConfig: { motion: { code: 'presence_state', scale: 1 }, powerSource: 'mains' },
        }),
      ],
    });
    expect(computeNavTabBadges(forcedMainsPayload, 'fr').badges.security.critical).toBeUndefined();
    expect(computeNavTabBadges(forcedMainsPayload, 'fr').badges.health.critical).toBeUndefined();
  });
});
