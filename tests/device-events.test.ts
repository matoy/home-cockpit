import { describe, expect, it } from 'vitest';
import { buildDeviceEventsCsv } from '@/lib/csv-export';
import { buildEventDedupKey, diffDeviceStateEvents } from '@/lib/device-events';
import { parseSomfyHistoryExecutions } from '@/lib/vendors/somfy-client';
import { parseXiaomiEventLogs } from '@/lib/vendors/xiaomi-client';
import { parseXSenseEventHistory } from '@/lib/vendors/xsense-client';

describe('device-events engine & cloud history parsers', () => {
  it('builds stable deduplication keys bucketed by time window', () => {
    const k1 = buildEventDedupKey('dev_1', 'contact_open', 1_700_000_001_000, 5, 'dp1');
    const k2 = buildEventDedupKey('dev_1', 'contact_open', 1_700_000_004_000, 5, 'dp1');
    const k3 = buildEventDedupKey('dev_1', 'contact_open', 1_700_000_006_000, 5, 'dp1');
    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
  });

  it('diffs state events across contact, cover, Daikin HVAC, X-Sense security, and health', () => {
    const now = new Date('2026-11-30T20:00:00.000Z');

    // 1. Contact opening + low battery + offline
    const contactEvents = diffDeviceStateEvents({
      deviceId: 'dev_door',
      roomId: 1,
      vendor: 'tuya',
      occurredAt: now,
      previous: {
        name: 'Porte Entrée',
        primaryVendor: 'tuya',
        category: 'contact',
        tuyaCategory: 'mcs',
        isOnline: true,
        lastBatteryPct: 45,
        lastContactOpen: false,
        lastRawStatus: [{ code: 'doorcontact_state', value: false }],
      },
      current: {
        name: 'Porte Entrée',
        primaryVendor: 'tuya',
        category: 'contact',
        tuyaCategory: 'mcs',
        isOnline: false,
        lastBatteryPct: 15,
        lastContactOpen: true,
        lastRawStatus: [{ code: 'doorcontact_state', value: true }],
      },
    });
    expect(contactEvents.map((e) => e.eventType)).toEqual(
      expect.arrayContaining(['device_offline', 'low_battery', 'contact_open'])
    );
    expect(contactEvents.every((e) => e.domain === 'contact')).toBe(true);

    // 2. Daikin HVAC ON + setpoint change
    const hvacEvents = diffDeviceStateEvents({
      deviceId: 'daikin_1',
      roomId: 1,
      vendor: 'daikin',
      occurredAt: now,
      previous: {
        name: 'Split Salon',
        primaryVendor: 'daikin',
        category: 'climate',
        tuyaCategory: 'RoomAirConditioner',
        isOnline: true,
        lastBatteryPct: null,
        lastContactOpen: null,
        lastRawStatus: [
          { code: 'daikin:onOff', value: 'off' },
          { code: 'daikin:operationMode', value: 'heating' },
          { code: 'daikin:targetTempC', value: 19 },
        ],
      },
      current: {
        name: 'Split Salon',
        primaryVendor: 'daikin',
        category: 'climate',
        tuyaCategory: 'RoomAirConditioner',
        isOnline: true,
        lastBatteryPct: null,
        lastContactOpen: null,
        lastRawStatus: [
          { code: 'daikin:onOff', value: 'on' },
          { code: 'daikin:operationMode', value: 'heating' },
          { code: 'daikin:targetTempC', value: 21.5 },
        ],
      },
    });
    expect(hvacEvents.map((e) => e.eventType)).toEqual(
      expect.arrayContaining(['hvac_power', 'hvac_setpoint'])
    );

    // 3. X-Sense CO critical alarm
    const secEvents = diffDeviceStateEvents({
      deviceId: 'xs_1',
      roomId: 1,
      vendor: 'xsense',
      occurredAt: now,
      previous: {
        name: 'Détecteur CO',
        primaryVendor: 'xsense',
        category: 'other',
        tuyaCategory: 'smokeCoDetector',
        isOnline: true,
        lastBatteryPct: 90,
        lastContactOpen: null,
        lastRawStatus: [
          { code: 'xsense:unitType', value: 'smokeCoDetector' },
          { code: 'xsense:alarmStatus', value: 'normal' },
          { code: 'xsense:coPpm', value: 0 },
        ],
      },
      current: {
        name: 'Détecteur CO',
        primaryVendor: 'xsense',
        category: 'other',
        tuyaCategory: 'smokeCoDetector',
        isOnline: true,
        lastBatteryPct: 90,
        lastContactOpen: null,
        lastRawStatus: [
          { code: 'xsense:unitType', value: 'smokeCoDetector' },
          { code: 'xsense:alarmStatus', value: 'co' },
          { code: 'xsense:coPpm', value: 65 },
        ],
      },
    });
    expect(secEvents.some((e) => e.eventType === 'security_alarm' && e.severity === 'critical')).toBe(true);
    expect(secEvents.some((e) => e.eventType === 'security_co_level' && e.severity === 'critical')).toBe(true);
  });

  it('parses Somfy /history/executions, X-Sense history, Xiaomi event logs, and escapes CSV cells', () => {
    const somfyExecs = parseSomfyHistoryExecutions([
      {
        id: 'exec-1',
        eventTime: 1_764_500_000_000,
        owner: 'user@home.fr',
        state: 'COMPLETED',
        actionGroup: {
          label: 'Fermeture soir',
          actions: [
            {
              deviceURL: 'rts://1234/16711681',
              commands: [{ name: 'down', parameters: [] }],
            },
          ],
        },
      },
    ]);
    expect(somfyExecs).toHaveLength(1);
    expect(somfyExecs[0].deviceURL).toBe('rts://1234/16711681');
    expect(somfyExecs[0].commandName).toBe('down');
    expect(somfyExecs[0].label).toBe('Fermeture soir');

    const xsHistory = parseXSenseEventHistory({
      list: [
        {
          deviceSn: 'SN123',
          msgType: 'alarm',
          title: 'Smoke detected in living room',
          createTime: 1_764_500_100,
        },
      ],
    });
    expect(xsHistory).toHaveLength(1);
    expect(xsHistory[0].severity).toBe('critical');
    expect(xsHistory[0].timestampMs).toBe(1_764_500_100_000);

    const miLogs = parseXiaomiEventLogs(
      [{ key: 'open', value: '1', time: 1_764_500_200 }],
      '123456'
    );
    expect(miLogs).toHaveLength(1);
    expect(miLogs[0].did).toBe('123456');

    const csv = buildDeviceEventsCsv([
      {
        id: 'ev-1',
        deviceId: 'dev_1',
        deviceName: '=SUM(1+1)',
        roomName: 'Salon',
        roomColor: '#fff',
        vendor: 'somfy',
        domain: 'cover',
        eventType: 'cover_command',
        severity: 'info',
        source: 'cloud_execution',
        origin: 'Somfy',
        summary: 'Fermeture',
        prevValue: 'Ouvert',
        newValue: 'Fermé',
        occurredAt: '2026-11-30T20:00:00.000Z',
      },
    ]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain("'=SUM(1+1)");
  });
});
