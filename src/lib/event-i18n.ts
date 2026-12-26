import type { TranslationKey } from '@/lib/i18n/dictionaries/fr';
import type { EnrichedDeviceEventItem } from '@/types';

export type EventTranslateFn = (
  key: TranslationKey,
  params?: Record<string, string | number>
) => string;

const EVENT_TYPE_SUMMARY_KEYS: Record<string, TranslationKey> = {
  contact_open: 'events.type.contact_open',
  contact_closed: 'events.type.contact_closed',
  contact_tamper: 'events.type.contact_tamper',
  cover_position: 'events.type.cover_position',
  cover_command: 'events.type.cover_command',
  cover_tilt: 'events.type.cover_tilt',
  hvac_power: 'events.type.hvac_power',
  hvac_mode: 'events.type.hvac_mode',
  hvac_setpoint: 'events.type.hvac_setpoint',
  hvac_fan: 'events.type.hvac_fan',
  hvac_error: 'events.type.hvac_error',
  hvac_error_cleared: 'events.type.hvac_error_cleared',
  security_alarm: 'events.type.security_alarm',
  security_cleared: 'events.type.security_cleared',
  security_muted: 'events.type.security_muted',
  security_fault: 'events.type.security_fault',
  security_co_level: 'events.type.security_co_level',
  security_mode: 'events.type.security_mode',
  security_test: 'events.type.security_test',
  motion_detected: 'events.type.motion_detected',
  motion_cleared: 'events.type.motion_cleared',
  presence_detected: 'events.type.presence_detected',
  presence_cleared: 'events.type.presence_cleared',
  motion_tamper: 'events.type.motion_tamper',
  device_offline: 'events.type.device_offline',
  device_online: 'events.type.device_online',
  low_battery: 'events.type.low_battery',
};

function localizeDiscreteValue(raw: string | null, t: EventTranslateFn): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  if (lower === 'ouvert') return t('common.open');
  if (lower === 'fermé') return t('common.closed');
  if (lower === 'en ligne') return t('common.online');
  if (lower === 'hors ligne') return t('common.offline');
  if (lower === 'arrêt' || lower === 'éteint') return t('hvac.standby');
  if (lower === 'normal') return t('events.valNormal');
  if (lower === 'sabotage') return t('events.valTamper');
  if (lower === 'aucun') return t('events.valNone');
  if (lower === 'test ok') return t('events.valTestOk');
  if (lower === 'présence') return t('events.valPresence');
  if (lower === 'mouvement') return t('events.valMotion');
  if (lower === 'ras') return t('events.valClear');
  return trimmed;
}

export function formatLocalizedDeviceEvent(
  ev: EnrichedDeviceEventItem,
  t: EventTranslateFn
): {
  summary: string;
  transition: string | null;
  origin: string | null;
} {
  const prevLoc = localizeDiscreteValue(ev.prevValue, t);
  const newLoc = localizeDiscreteValue(ev.newValue, t);

  const transition =
    prevLoc && newLoc
      ? `${prevLoc} → ${newLoc}`
      : newLoc ?? prevLoc ?? null;

  let summary = ev.summary;
  const typeKey = EVENT_TYPE_SUMMARY_KEYS[ev.eventType];
  if (typeKey) {
    // Cloud free-text commands/logs stay descriptive if they carry richer details (e.g. Somfy command)
    if (ev.eventType === 'cover_command' && ev.summary) {
      summary = newLoc ? `${t(typeKey)} (${newLoc})` : ev.summary;
    } else if (
      newLoc &&
      ev.eventType !== 'contact_open' &&
      ev.eventType !== 'contact_closed' &&
      ev.eventType !== 'device_online' &&
      ev.eventType !== 'device_offline' &&
      ev.eventType !== 'motion_detected' &&
      ev.eventType !== 'motion_cleared' &&
      ev.eventType !== 'presence_detected' &&
      ev.eventType !== 'presence_cleared'
    ) {
      summary = `${t(typeKey)} · ${newLoc}`;
    } else {
      summary = t(typeKey);
    }
  }

  let origin = ev.origin;
  if (ev.origin === 'Relevé périodique') {
    origin = t('events.originPeriodic');
  } else if (ev.origin && ev.origin.startsWith('Diff collecte')) {
    const suffix = ev.origin.slice('Diff collecte'.length).trim();
    origin = suffix ? `${t('events.badgeDiff')} · ${suffix}` : t('events.badgeDiff');
  }

  return { summary, transition, origin };
}
