import { describe, expect, it } from 'vitest';
import {
  computeConnectivityBatteryStats,
  getBatteryTone,
  resolveDevicePowerSource,
} from '@/lib/power-source';

describe('power-source helpers', () => {
  it('computes harmonized battery color tones across thresholds', () => {
    expect(getBatteryTone(null)).toBe('slate');
    expect(getBatteryTone(Number.NaN)).toBe('slate');
    expect(getBatteryTone(0)).toBe('rose');
    expect(getBatteryTone(15)).toBe('rose');
    expect(getBatteryTone(20)).toBe('rose');
    expect(getBatteryTone(21)).toBe('amber');
    expect(getBatteryTone(40)).toBe('amber');
    expect(getBatteryTone(41)).toBe('emerald');
    expect(getBatteryTone(100)).toBe('emerald');
  });

  it('resolves numeric battery readings with clamping and low-battery flag', () => {
    expect(resolveDevicePowerSource({ lastBatteryPct: 86.4 })).toEqual({
      kind: 'battery',
      batteryPct: 86,
      isMains: false,
      isLowBattery: false,
      tone: 'emerald',
    });

    expect(resolveDevicePowerSource({ batteryPct: 35 })).toEqual({
      kind: 'battery',
      batteryPct: 35,
      isMains: false,
      isLowBattery: false,
      tone: 'amber',
    });

    expect(resolveDevicePowerSource({ lastBatteryPct: 12 })).toEqual({
      kind: 'battery',
      batteryPct: 12,
      isMains: false,
      isLowBattery: true,
      tone: 'rose',
    });

    expect(resolveDevicePowerSource({ lastBatteryPct: 130 }).batteryPct).toBe(100);
    expect(resolveDevicePowerSource({ lastBatteryPct: -5 }).batteryPct).toBe(0);
  });

  it('respects manual dpConfig.powerSource override above heuristics and stored values', () => {
    expect(
      resolveDevicePowerSource({
        tuyaCategory: 'hps',
        lastBatteryPct: 90,
        dpConfig: { powerSource: 'mains' },
      })
    ).toEqual({
      kind: 'mains',
      batteryPct: null,
      isMains: true,
      isLowBattery: false,
      tone: 'slate',
    });

    expect(
      resolveDevicePowerSource({
        tuyaCategory: 'hps',
        lastBatteryPct: null,
        dpConfig: { powerSource: 'battery' },
        lastRawStatus: [{ code: 'power_type', value: 'usb_5v' }],
      })
    ).toEqual({
      kind: 'battery',
      batteryPct: null,
      isMains: false,
      isLowBattery: false,
      tone: 'slate',
    });

    expect(
      resolveDevicePowerSource({
        tuyaCategory: 'hps',
        lastBatteryPct: null,
        dpConfig: { powerSource: 'battery' },
        lastRawStatus: [{ code: 'bat_percentage', value: 18 }],
      })
    ).toEqual({
      kind: 'battery',
      batteryPct: 18,
      isMains: false,
      isLowBattery: true,
      tone: 'rose',
    });
  });

  it('respects explicit power_type / supply_type DP codes over heuristics', () => {
    expect(
      resolveDevicePowerSource({
        tuyaCategory: 'hps',
        lastRawStatus: [{ code: 'power_type', value: 'battery' }],
      })
    ).toEqual({
      kind: 'battery',
      batteryPct: null,
      isMains: false,
      isLowBattery: false,
      tone: 'slate',
    });

    expect(
      resolveDevicePowerSource({
        tuyaCategory: 'pir',
        dpConfig: { battery: { code: 'battery_percentage', scale: 1 } },
        lastRawStatus: [{ code: 'supply_type', value: 'usb_5v' }],
      })
    ).toEqual({
      kind: 'mains',
      batteryPct: null,
      isMains: true,
      isLowBattery: false,
      tone: 'slate',
    });
  });

  it('extracts live battery level and low-battery alarms directly from lastRawStatus when lastBatteryPct is null', () => {
    expect(
      resolveDevicePowerSource({
        tuyaCategory: 'hps',
        lastBatteryPct: null,
        lastRawStatus: [{ code: 'battery_percentage', value: 74 }],
      })
    ).toEqual({
      kind: 'battery',
      batteryPct: 74,
      isMains: false,
      isLowBattery: false,
      tone: 'emerald',
    });

    expect(
      resolveDevicePowerSource({
        tuyaCategory: 'hps',
        lastBatteryPct: null,
        lastRawStatus: [{ code: 'battery_status', value: 'high' }],
      })
    ).toEqual({
      kind: 'battery',
      batteryPct: 100,
      isMains: false,
      isLowBattery: false,
      tone: 'emerald',
    });

    expect(
      resolveDevicePowerSource({
        tuyaCategory: 'hps',
        lastBatteryPct: null,
        lastRawStatus: [{ code: 'bat_state', value: 'low' }],
      })
    ).toEqual({
      kind: 'battery',
      batteryPct: 15,
      isMains: false,
      isLowBattery: true,
      tone: 'rose',
    });

    expect(
      resolveDevicePowerSource({
        tuyaCategory: 'hps',
        lastBatteryPct: null,
        lastRawStatus: [{ code: 'low_battery', value: true }],
      })
    ).toEqual({
      kind: 'battery',
      batteryPct: null,
      isMains: false,
      isLowBattery: true,
      tone: 'rose',
    });

    expect(
      resolveDevicePowerSource({
        tuyaCategory: 'hps',
        lastBatteryPct: null,
        lastRawStatus: [{ code: 'battery_voltage', value: 3000 }],
      })
    ).toEqual({
      kind: 'battery',
      batteryPct: null,
      isMains: false,
      isLowBattery: false,
      tone: 'slate',
    });

    expect(
      resolveDevicePowerSource({
        tuyaCategory: 'hps',
        lastBatteryPct: null,
        lastRawStatus: [
          { code: 'presence_state', value: 'none' },
          { code: 'batttery', value: 20 },
        ],
      })
    ).toEqual({
      kind: 'battery',
      batteryPct: 20,
      isMains: false,
      isLowBattery: true,
      tone: 'rose',
    });
  });

  it('detects battery-powered devices from dpConfig, hybrid hps+pir, raw battery DPs, and mcs/pir fallbacks', () => {
    expect(
      resolveDevicePowerSource({
        tuyaCategory: 'hps',
        dpConfig: { battery: { code: 'residual_electricity', scale: 1 } },
      }).kind
    ).toBe('battery');

    expect(
      resolveDevicePowerSource({
        tuyaCategory: 'hps',
        lastRawStatus: [{ code: 'battery_level', value: null }],
      }).kind
    ).toBe('battery');

    expect(
      resolveDevicePowerSource({
        tuyaCategory: 'hps',
        lastRawStatus: [
          { code: 'presence_state', value: 'presence' },
          { code: 'pir', value: 'none' },
        ],
      }).kind
    ).toBe('battery');

    expect(
      resolveDevicePowerSource({
        tuyaCategory: 'hps',
        lastRawStatus: [
          { code: 'presence_state', value: 'presence' },
          { code: 'pir', value: 'none' },
          { code: 'power_type', value: 'usb_5v' },
        ],
      }).kind
    ).toBe('mains');

    expect(resolveDevicePowerSource({ tuyaCategory: 'pir' }).kind).toBe('battery');
    expect(resolveDevicePowerSource({ tuyaCategory: 'mcs' }).kind).toBe('battery');
    expect(resolveDevicePowerSource({ tuyaCategory: 'hps' }).kind).toBe('mains');
    expect(resolveDevicePowerSource({ tuyaCategory: 'baseStation' }).isMains).toBe(true);
  });

  it('computes Connectivity & Batteries KPI stats strictly over battery-powered devices', () => {
    const stats = computeConnectivityBatteryStats([
      { name: 'PIR Entrée', isOnline: true, batteryPct: 80, isMains: false },
      { name: 'Détecteur Fumée', isOnline: false, batteryPct: 20, isMains: false, isLowBattery: true },
      { name: 'Capteur Alarme', isOnline: true, batteryPct: null, isMains: false, isLowBattery: true },
      { name: 'Station Base', isOnline: true, batteryPct: null, isMains: true },
      { name: 'Radar Secteur', isOnline: false, batteryPct: 100, isMains: true },
    ]);

    expect(stats.totalCount).toBe(3);
    expect(stats.onlineCount).toBe(2);
    expect(stats.avgBatteryPct).toBe(50);
    expect(stats.minBatteryPct).toBe(20);
    expect(stats.lowBatteryCount).toBe(2);
    expect(stats.batterySensors.map((s) => s.name)).toEqual([
      'PIR Entrée',
      'Détecteur Fumée',
      'Capteur Alarme',
    ]);

    const empty = computeConnectivityBatteryStats([
      { name: 'Radar Secteur', isOnline: true, batteryPct: null, isMains: true },
    ]);
    expect(empty.totalCount).toBe(0);
    expect(empty.onlineCount).toBe(0);
    expect(empty.avgBatteryPct).toBeNull();
    expect(empty.minBatteryPct).toBeNull();
    expect(empty.lowBatteryCount).toBe(0);
  });
});
