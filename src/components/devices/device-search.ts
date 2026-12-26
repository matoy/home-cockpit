import { extractMotionPresenceSummary } from '@/lib/motion-utils';
import { extractDaikinSummary } from '@/lib/vendors/daikin-display';
import { extractHomeConnectSummary } from '@/lib/vendors/home-connect-display';
import { VENDOR_REGISTRY } from '@/lib/vendors/registry';
import { extractSomfyDisplaySummary } from '@/lib/vendors/somfy-display';
import { extractXiaomiSummary } from '@/lib/vendors/xiaomi-display';
import { extractXSenseSummary } from '@/lib/vendors/xsense-display';
import type { AppLocale } from '@/lib/i18n/types';
import { normalizeSearchText } from '@/lib/utils';
import type { DeviceRecord } from '@/types';

export function buildDeviceSearchHaystack(
  dev: DeviceRecord,
  locale: AppLocale,
  roomName?: string
): string {
  const hcSummary = extractHomeConnectSummary(dev.lastRawStatus, locale);
  const dkSummary = extractDaikinSummary(dev.lastRawStatus, locale);
  const somfySummary = extractSomfyDisplaySummary(dev, locale);
  const xsSummary = extractXSenseSummary(dev.lastRawStatus, locale);
  const miSummary = extractXiaomiSummary(dev.lastRawStatus, locale);
  const motionSummary = extractMotionPresenceSummary(dev, locale);
  const parts: Array<string | number | null | undefined> = [
    dev.id,
    dev.id.startsWith('manual_') ? 'manuel manual' : null,
    dev.name,
    dev.customName,
    dev.productName,
    dev.tuyaCategory,
    dev.category,
    dev.ipAddress,
    dev.macAddress,
    dev.macAddress ? dev.macAddress.replace(/[^a-zA-Z0-9]/g, '') : null,
    roomName ?? 'non assignée sans pièce',
    dev.systems.length > 1 ? 'multi-systèmes multi' : null,
    ...dev.systems.flatMap((s) => [s, VENDOR_REGISTRY[s].label]),
    ...(dev.vendorLinks ?? []).flatMap((l) => [l.externalId, l.externalName]),
    dev.energyMode,
    dev.energyMode === 'hybrid'
      ? 'hybride'
      : dev.energyMode === 'add_ele'
        ? 'compteur'
        : 'integration',
    dev.isOnline ? 'en ligne online' : 'hors ligne offline',
    dev.excludeFromTotals ? 'exclu cascade' : null,
    dev.isMonitored ? 'suivi' : 'non suivi ignore',
    ...Object.values(dev.dpConfig ?? {}).map((f) => f?.code),
    dev.lastPowerW !== null ? `${dev.lastPowerW}w` : null,
    dev.lastTempC !== null ? `${dev.lastTempC}°c` : null,
    dev.lastHumidityPct !== null ? `${dev.lastHumidityPct}%` : null,
    dev.lastBatteryPct !== null ? `${dev.lastBatteryPct}%` : null,
    hcSummary?.searchableText,
    dkSummary?.searchableText,
    xsSummary?.searchableText,
    miSummary?.searchableText,
    motionSummary?.searchableText,
    somfySummary?.protocol,
    somfySummary?.gatewayId,
    somfySummary?.cover?.kindLabel,
    somfySummary?.cover?.stateLabel,
  ];

  return normalizeSearchText(parts.filter((p) => p !== null && p !== undefined && p !== '').join(' '));
}
