import { doesCoverCountInBadge, extractCoverSummary } from '@/lib/covers-utils';
import { isActiveClimateSensor } from '@/lib/device-utils';
import { computeHomeHealth, type HomeHealthReport } from '@/lib/home-health';
import type { AppLocale } from '@/lib/i18n/types';
import { extractMotionPresenceSummary } from '@/lib/motion-utils';
import { resolveDevicePowerSource } from '@/lib/power-source';
import { extractDaikinSummary, isDaikinHvacDevice } from '@/lib/vendors/daikin-display';
import { extractXiaomiSummary, isXiaomiSecurityOrHomeDevice } from '@/lib/vendors/xiaomi-display';
import { extractXSenseSummary, isXSenseSecurityDevice } from '@/lib/vendors/xsense-display';
import type { DashboardPayload, DeviceRecord, SystemFilter, TabId } from '@/types';

export interface NavTabBadgeCounts {
  count?: number;
  active?: number;
  warning?: number;
  critical?: number;
}

export type NavBadgesByTab = Record<TabId, NavTabBadgeCounts>;

function isDeviceInScope(
  device: DeviceRecord,
  selectedSystem: SystemFilter,
  selectedRoomId: string
): boolean {
  if (selectedSystem !== 'all' && !device.systems.includes(selectedSystem)) {
    return false;
  }
  if (selectedRoomId !== 'all') {
    if (selectedRoomId === 'unassigned') {
      if (device.roomId !== null) return false;
    } else if (String(device.roomId) !== selectedRoomId) {
      return false;
    }
  }
  return true;
}

function positiveOrUndef(n: number): number | undefined {
  return n > 0 ? n : undefined;
}

export function computeNavTabBadges(
  data: DashboardPayload,
  locale: AppLocale,
  precomputedHealth?: HomeHealthReport
): {
  badges: NavBadgesByTab;
  health: HomeHealthReport;
  connectedSystemsCount: number;
} {
  const health = precomputedHealth ?? computeHomeHealth(data, locale);

  let climateCritical = 0;
  let coversWarning = 0;
  let coversCritical = 0;
  let hvacActive = 0;
  let hvacOfflineWarning = 0;
  let securityActive = 0;
  let securityWarning = 0;
  let securityCritical = 0;

  for (const d of data.devices) {
    if (!isDeviceInScope(d, data.selectedSystem, data.selectedRoomId)) {
      continue;
    }

    const lowBatt = resolveDevicePowerSource(d).isLowBattery;

    if (isActiveClimateSensor(d) && lowBatt) {
      climateCritical++;
    }

    const cover = extractCoverSummary(d, locale);
    if (cover !== null) {
      if (doesCoverCountInBadge(cover.state, d.invertCoverBadge)) {
        coversWarning++;
      }
      if (lowBatt) {
        coversCritical++;
      }
    }

    if (isDaikinHvacDevice(d)) {
      const summary = extractDaikinSummary(d.lastRawStatus, locale);
      if (summary?.isOn) {
        hvacActive++;
      }
      if (!d.isOnline && !d.ignoreOfflineAlert) {
        hvacOfflineWarning++;
      }
    }

    if (isXSenseSecurityDevice(d) || isXiaomiSecurityOrHomeDevice(d)) {
      const xs = extractXSenseSummary(d.lastRawStatus, locale);
      const mi = extractXiaomiSummary(d.lastRawStatus, locale);
      if (xs?.isAlert || mi?.isAlert) {
        securityCritical++;
      }
      if (lowBatt) {
        securityCritical++;
      }
      if ((!d.isOnline && !d.ignoreOfflineAlert) || (xs?.alarmTone === 'amber' && !xs.isAlert)) {
        securityWarning++;
      }
    } else {
      const motion = extractMotionPresenceSummary(d, locale);
      if (motion) {
        if (motion.isActive) {
          securityActive++;
        }
        if (motion.tamperAlert) {
          securityCritical++;
        }
        if (lowBatt) {
          securityCritical++;
        }
        if (!d.isOnline && !d.ignoreOfflineAlert) {
          securityWarning++;
        }
      }
    }
  }

  const deviceById = new Map(data.devices.map((d) => [d.id, d]));
  const contactsCritical = data.contacts.sensors.filter((s) => {
    const dev = deviceById.get(s.deviceId);
    return resolveDevicePowerSource({
      lastBatteryPct: s.batteryPct,
      dpConfig: dev?.dpConfig,
      tuyaCategory: dev?.tuyaCategory,
      lastRawStatus: dev?.lastRawStatus,
    }).isLowBattery;
  }).length;

  const connectedSystemsCount = data.vendors.filter(
    (v) => v.connected && (v.vendor !== 'google_home' || data.env.googleHomeApiEnabled)
  ).length;

  let automationsWarning = 0;
  let automationsCritical = 0;
  for (const rule of data.automations.rules) {
    if (!rule.enabled) continue;
    if (
      rule.diagnostics.some(
        (diag) => diag.kind === 'offline_dependency' || diag.kind === 'potential_conflict'
      )
    ) {
      automationsWarning++;
    }
    if (rule.diagnostics.some((diag) => diag.kind === 'low_battery_dependency')) {
      automationsCritical++;
    }
  }

  const hvacWarning = hvacOfflineWarning + health.openWithHvacRooms.length;

  const badges: NavBadgesByTab = {
    overview: {},
    health: {
      warning: positiveOrUndef(health.warningCount),
      critical: positiveOrUndef(health.criticalCount),
    },
    energy: {},
    climate: {
      warning: positiveOrUndef(data.kpis.climateAlertsCount),
      critical: positiveOrUndef(climateCritical),
    },
    contacts: {
      warning: positiveOrUndef(data.contacts.summary.openCountNow),
      critical: positiveOrUndef(contactsCritical),
    },
    covers: {
      warning: positiveOrUndef(coversWarning),
      critical: positiveOrUndef(coversCritical),
    },
    hvac: {
      active: positiveOrUndef(hvacActive),
      warning: positiveOrUndef(hvacWarning),
    },
    security: {
      active: positiveOrUndef(securityActive),
      warning: positiveOrUndef(securityWarning),
      critical: positiveOrUndef(securityCritical),
    },
    devices: {
      count: positiveOrUndef(data.devices.length),
    },
    rooms: {
      count: positiveOrUndef(data.rooms.length),
    },
    systems: {
      count: positiveOrUndef(connectedSystemsCount),
      critical: positiveOrUndef(health.vendorIssues.length),
    },
    automations: {
      count: positiveOrUndef(data.automations.summary.totalCount),
      warning: positiveOrUndef(automationsWarning),
      critical: positiveOrUndef(automationsCritical),
    },
    tariffs: {},
    guide: {},
  };

  return { badges, health, connectedSystemsCount };
}
