import { extractMotionPresenceSummary } from '@/lib/motion-utils';
import { extractDaikinSummary } from './daikin-display';
import { extractHomeConnectSummary } from './home-connect-display';
import { extractSomfyDisplaySummary } from './somfy-display';
import { extractXiaomiSummary } from './xiaomi-display';
import { extractXSenseSummary } from './xsense-display';
import type { AppLocale } from '@/lib/i18n/types';
import type { DeviceRecord } from '@/types';

export interface DeviceVendorSummaries {
  dkSummary: ReturnType<typeof extractDaikinSummary>;
  hcSummary: ReturnType<typeof extractHomeConnectSummary>;
  somfySummary: ReturnType<typeof extractSomfyDisplaySummary>;
  xsSummary: ReturnType<typeof extractXSenseSummary>;
  miSummary: ReturnType<typeof extractXiaomiSummary>;
  motionSummary: ReturnType<typeof extractMotionPresenceSummary>;
}

export function buildDeviceVendorSummaryMap(
  devices: DeviceRecord[],
  locale: AppLocale
): Map<string, DeviceVendorSummaries> {
  const map = new Map<string, DeviceVendorSummaries>();
  for (const dev of devices) {
    map.set(dev.id, {
      dkSummary: extractDaikinSummary(dev.lastRawStatus, locale),
      hcSummary: extractHomeConnectSummary(dev.lastRawStatus, locale),
      somfySummary: extractSomfyDisplaySummary(dev, locale),
      xsSummary: extractXSenseSummary(dev.lastRawStatus, locale),
      miSummary: extractXiaomiSummary(dev.lastRawStatus, locale),
      motionSummary: extractMotionPresenceSummary(dev, locale),
    });
  }
  return map;
}

