import type { TranslationKey } from '@/lib/i18n/dictionaries/fr';
import type { AutomationDiagnostic } from '@/types';

export type AutomationTranslateFn = (
  key: TranslationKey,
  params?: Record<string, string | number>
) => string;

const DIAG_KEY_BY_KIND: Record<AutomationDiagnostic['kind'], TranslationKey> = {
  missing_device: 'automations.diag.missing_device',
  offline_dependency: 'automations.diag.offline_dependency',
  low_battery_dependency: 'automations.diag.low_battery_dependency',
  empty_rule: 'automations.diag.empty_rule',
  potential_conflict: 'automations.diag.potential_conflict',
};

const TRIGGER_KEY_BY_CATEGORY: Record<string, TranslationKey> = {
  device: 'automations.trigger.device',
  timer: 'automations.trigger.timer',
  weather: 'automations.trigger.weather',
  geofence: 'automations.trigger.geofence',
  manual: 'automations.trigger.manual',
  other: 'automations.trigger.other',
};

export function formatLocalizedAutomationDiagnostic(
  diag: AutomationDiagnostic,
  t: AutomationTranslateFn
): string {
  const key = DIAG_KEY_BY_KIND[diag.kind];
  if (!key) return diag.message;
  if (diag.kind !== 'empty_rule' && !diag.params) {
    return diag.message;
  }
  return t(key, diag.params);
}

export function formatLocalizedTriggerCategory(
  category: string,
  fallbackLabel: string,
  t: AutomationTranslateFn
): string {
  const key = TRIGGER_KEY_BY_CATEGORY[category];
  return key ? t(key) : fallbackLabel;
}
