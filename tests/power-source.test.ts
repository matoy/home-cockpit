import { describe, expect, it } from 'vitest';
import { getBatteryTone, resolveDevicePowerSource } from '@/lib/power-source';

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

  it('detects battery-powered devices from dpConfig, raw battery DP codes, and mcs/pir fallbacks', () => {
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

    expect(resolveDevicePowerSource({ tuyaCategory: 'pir' }).kind).toBe('battery');
    expect(resolveDevicePowerSource({ tuyaCategory: 'mcs' }).kind).toBe('battery');
    expect(resolveDevicePowerSource({ tuyaCategory: 'hps' }).kind).toBe('mains');
    expect(resolveDevicePowerSource({ tuyaCategory: 'baseStation' }).isMains).toBe(true);
  });
});
