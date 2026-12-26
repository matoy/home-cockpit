import { describe, expect, it } from 'vitest';
import { inferDeviceCategory } from '@/lib/device-utils';
import { formatLocalizedDeviceEvent } from '@/lib/event-i18n';
import { translate } from '@/lib/i18n';
import {
  buildMotionActivitySeries,
  extractMotionPresenceSummary,
  isPirDpCode,
  isPresenceDpCode,
  isTuyaMotionPresenceDevice,
  parseMotionDpActiveValue,
} from '@/lib/motion-utils';
import type { EnrichedDeviceEventItem } from '@/types';

describe('motion-utils', () => {
  it('parses boolean, numeric, and string DP values accurately', () => {
    expect(parseMotionDpActiveValue(true)).toBe(true);
    expect(parseMotionDpActiveValue(false)).toBe(false);
    expect(parseMotionDpActiveValue(1)).toBe(true);
    expect(parseMotionDpActiveValue(0)).toBe(false);
    expect(parseMotionDpActiveValue(Number.NaN)).toBeNull();

    for (const activeVal of ['pir', 'presence', 'present', 'occupied', 'move', 'small_move', 'peaceful', 'large_move', 'detected', 'alarm']) {
      expect(parseMotionDpActiveValue(activeVal)).toBe(true);
      expect(parseMotionDpActiveValue(`  ${activeVal.toUpperCase()}  `)).toBe(true);
    }

    for (const inactiveVal of ['none', 'no', 'nobody', 'unoccupied', 'clear', 'normal', 'false', '0', 'off', 'idle', 'empty']) {
      expect(parseMotionDpActiveValue(inactiveVal)).toBe(false);
    }

    expect(parseMotionDpActiveValue('unknown_state')).toBeNull();
    expect(parseMotionDpActiveValue('')).toBeNull();
    expect(parseMotionDpActiveValue(null)).toBeNull();
    expect(parseMotionDpActiveValue({})).toBeNull();
  });

  it('classifies Tuya PIR, mmWave HPS, dual-tech HPS+PIR, and ignores non-Tuya/lighting devices', () => {
    expect(isTuyaMotionPresenceDevice({ primaryVendor: 'tuya', tuyaCategory: 'pir' })).toBe(true);
    expect(isTuyaMotionPresenceDevice({ primaryVendor: 'tuya', tuyaCategory: 'hps' })).toBe(true);
    expect(isTuyaMotionPresenceDevice({ category: 'motion' })).toBe(true);
    expect(isTuyaMotionPresenceDevice({ dpConfig: { motion: { code: 'custom_pir', scale: 1 } } })).toBe(true);
    expect(
      isTuyaMotionPresenceDevice({
        primaryVendor: 'tuya',
        lastRawStatus: [{ code: 'presence_state', value: 'none' }],
      })
    ).toBe(true);
    expect(
      isTuyaMotionPresenceDevice({
        primaryVendor: 'somfy',
        category: 'other',
        tuyaCategory: 'pir',
      })
    ).toBe(false);
    expect(
      isTuyaMotionPresenceDevice({
        primaryVendor: 'tuya',
        category: 'other',
        tuyaCategory: 'dj',
        lastRawStatus: [{ code: 'bright_value', value: 500 }],
      })
    ).toBe(false);

    expect(isPresenceDpCode('presence_state')).toBe(true);
    expect(isPresenceDpCode('pir')).toBe(false);
    expect(isPirDpCode('pir')).toBe(true);
    expect(isPirDpCode('presence_state')).toBe(false);

    expect(inferDeviceCategory({ motion: { code: 'pir', scale: 1 } }, 'pir')).toBe('motion');
    expect(inferDeviceCategory({}, 'hps')).toBe('motion');
    expect(
      inferDeviceCategory({ motion: { code: 'presence_state', scale: 1 }, temp: { code: 'va_temperature', scale: 0.1 } }, 'hps')
    ).toBe('hybrid');
  });

  it('extracts summary for PIR, HPS radar, dual-tech HPS+PIR, inverted mapping, lux, distance, sensitivity and tamper', () => {
    expect(extractMotionPresenceSummary({ primaryVendor: 'tuya', tuyaCategory: 'kg' })).toBeNull();

    // PIR inactive with lux
    const pirIdle = extractMotionPresenceSummary(
      {
        primaryVendor: 'tuya',
        category: 'motion',
        tuyaCategory: 'pir',
        dpConfig: { motion: { code: 'pir', scale: 1 } },
        lastRawStatus: [
          { code: 'pir', value: 'none' },
          { code: 'illuminance_value', value: 142.6 },
        ],
      },
      'fr'
    );
    expect(pirIdle).not.toBeNull();
    expect(pirIdle?.kind).toBe('pir');
    expect(pirIdle?.isActive).toBe(false);
    expect(pirIdle?.stateLabel).toBe('RAS');
    expect(pirIdle?.stateTone).toBe('slate');
    expect(pirIdle?.illuminanceLux).toBe(143);
    expect(pirIdle?.compactText).toBe('RAS · 143 lx');

    // Dual-tech HPS + PIR where only radar detects presence
    const dualRadar = extractMotionPresenceSummary(
      {
        primaryVendor: 'tuya',
        category: 'motion',
        tuyaCategory: 'hps',
        dpConfig: { motion: { code: 'presence_state', scale: 1 } },
        lastRawStatus: [
          { code: 'presence_state', value: 'presence' },
          { code: 'pir', value: 'none' },
          { code: 'target_dis_closest', value: 165 },
          { code: 'illuminance_value', value: 300 },
          { code: 'radar_sensitivity', value: 7 },
        ],
      },
      'fr'
    );
    expect(dualRadar?.kind).toBe('hybrid_radar_pir');
    expect(dualRadar?.isActive).toBe(true);
    expect(dualRadar?.presenceActive).toBe(true);
    expect(dualRadar?.pirActive).toBe(false);
    expect(dualRadar?.stateLabel).toBe('Présence détectée');
    expect(dualRadar?.stateTone).toBe('sky');
    expect(dualRadar?.targetDistanceM).toBe(1.65);
    expect(dualRadar?.sensitivity).toBe('7');
    expect(dualRadar?.matchedDpCodes).toEqual(['presence_state', 'pir']);

    // Dual-tech HPS + PIR where both radar and PIR are active
    const dualBoth = extractMotionPresenceSummary(
      {
        primaryVendor: 'tuya',
        tuyaCategory: 'hps',
        lastRawStatus: [
          { code: 'presence_state', value: 'presence' },
          { code: 'pir', value: 'pir' },
          { code: 'target_distance', value: 2.5 },
        ],
      },
      'en'
    );
    expect(dualBoth?.stateLabel).toBe('Presence + Motion');
    expect(dualBoth?.targetDistanceM).toBe(2.5);

    // Inverted DP mapping
    const inverted = extractMotionPresenceSummary(
      {
        primaryVendor: 'tuya',
        dpConfig: { motion: { code: 'custom_sensor', scale: -1 } },
        lastRawStatus: [{ code: 'custom_sensor', value: false }],
      },
      'fr'
    );
    expect(inverted?.isActive).toBe(true);
    expect(inverted?.stateLabel).toBe('Mouvement détecté');

    // Lighting bright_value must NOT be treated as illuminance lux
    const lightingMotion = extractMotionPresenceSummary(
      {
        primaryVendor: 'tuya',
        tuyaCategory: 'dj',
        dpConfig: { motion: { code: 'pir', scale: 1 } },
        lastRawStatus: [
          { code: 'pir', value: 'pir' },
          { code: 'bright_value', value: 800 },
        ],
      },
      'es'
    );
    expect(lightingMotion?.illuminanceLux).toBeNull();
    expect(lightingMotion?.stateLabel).toBe('Movimiento detectado');

    // Tamper alert overrides tone to rose
    const tampered = extractMotionPresenceSummary(
      {
        primaryVendor: 'tuya',
        tuyaCategory: 'pir',
        lastRawStatus: [
          { code: 'pir', value: 'none' },
          { code: 'temper_alarm', value: 'alarm' },
        ],
      },
      'de'
    );
    expect(tampered?.tamperAlert).toBe(true);
    expect(tampered?.stateTone).toBe('rose');
    expect(tampered?.stateLabel).toBe('SABOTAGE');

    const tamperedIt = extractMotionPresenceSummary(
      {
        primaryVendor: 'tuya',
        tuyaCategory: 'pir',
        lastRawStatus: [{ code: 'tamper', value: true }],
      },
      'it'
    );
    expect(tamperedIt?.stateLabel).toBe('MANOMISSIONE');
  });

  it('builds hourly and daily motion activity series', () => {
    const baseEv: EnrichedDeviceEventItem = {
      id: 'ev-1',
      deviceId: 'd1',
      deviceName: 'PIR',
      roomName: 'Salon',
      roomColor: '#3b82f6',
      vendor: 'tuya',
      domain: 'security',
      eventType: 'motion_detected',
      severity: 'info',
      source: 'cloud_log',
      origin: 'Tuya Cloud',
      summary: 'Mouvement détecté',
      prevValue: 'RAS',
      newValue: 'Mouvement',
      occurredAt: '2026-12-26T10:15:00.000Z',
    };

    const events: EnrichedDeviceEventItem[] = [
      baseEv,
      { ...baseEv, id: 'ev-2', eventType: 'presence_detected', occurredAt: '2026-12-26T10:45:00.000Z' },
      { ...baseEv, id: 'ev-3', eventType: 'motion_cleared', occurredAt: '2026-12-26T10:50:00.000Z' },
      { ...baseEv, id: 'ev-4', eventType: 'motion_detected', occurredAt: '2026-12-25T14:00:00.000Z' },
    ];

    expect(buildMotionActivitySeries([], '24h')).toEqual([]);

    const hourly = buildMotionActivitySeries(events, '24h', null, null, 'fr-FR');
    expect(hourly).toHaveLength(2);
    expect(hourly[0].motionCount).toBe(1);
    expect(hourly[1].motionCount).toBe(1);
    expect(hourly[1].presenceCount).toBe(1);
    expect(hourly[1].totalCount).toBe(2);

    const daily = buildMotionActivitySeries(events, '7d', null, null, 'fr-FR');
    expect(daily).toHaveLength(2);
    expect(daily[0].totalCount).toBe(1);
    expect(daily[1].totalCount).toBe(2);

    const customHourly = buildMotionActivitySeries(
      events,
      'custom',
      '2026-12-25T12:00:00.000Z',
      '2026-12-26T12:00:00.000Z',
      'en-US'
    );
    expect(customHourly).toHaveLength(2);

    const localized = formatLocalizedDeviceEvent(baseEv, (key, params) =>
      translate('en', key, params)
    );
    expect(localized.summary).toBe('Motion detected');
    expect(localized.transition).toBe('Clear → Motion');
  });
});
