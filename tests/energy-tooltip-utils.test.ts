import { describe, expect, it } from 'vitest';
import {
  buildEnergyTooltipData,
  formatEnergyMetricValue,
} from '@/lib/energy-tooltip-utils';

describe('energy-tooltip-utils', () => {
  it('filters zero/invalid items, sorts descending, computes totals and share percentages', () => {
    const res = buildEnergyTooltipData({
      metric: 'energy',
      label: '14:00',
      row: {
        label: '14:00',
        __totalEnergyKwh: 1.0,
        __totalCostEur: 0.25,
        __totalPowerW: 900,
      },
      rawItems: [
        { dataKey: 'kitchen', name: 'Cuisine', value: 0.2, color: '#10b981' },
        { dataKey: 'idle', name: 'Veille', value: 0, color: '#64748b' },
        { dataKey: 'salon', name: 'Salon', value: 0.795, color: '#6366f1' },
        { dataKey: 'tiny', name: 'Capteur', value: 0.005, color: '#f59e0b' },
      ],
    });

    expect(res.label).toBe('14:00');
    expect(res.primaryTotal).toBe(1.0);
    expect(res.secondaryTotal).toBe(0.25);
    expect(res.items.map((i) => i.dataKey)).toEqual(['salon', 'kitchen', 'tiny']);
    expect(res.items[0].shareLabel).toBe('80%');
    expect(res.items[1].shareLabel).toBe('20%');
    expect(res.items[2].shareLabel).toBe('<1%');
  });

  it('supports cost with kWh secondary total, power without secondary total, and cascade fallback sums', () => {
    const costRes = buildEnergyTooltipData({
      metric: 'cost',
      label: '30/11',
      row: {
        __totalEnergyKwh: 2.5,
        __totalCostEur: 0.62,
      },
      rawItems: [
        { dataKey: 'dev_main', name: 'Tableau', value: 0.62, color: '#6366f1' },
        { dataKey: 'dev_sub', name: 'Prise PC', value: 0.31, color: '#10b981' },
      ],
      cascadeIds: new Set(['dev_sub']),
    });
    expect(costRes.primaryTotal).toBe(0.62);
    expect(costRes.secondaryTotal).toBe(2.5);
    expect(costRes.items[0].isCascade).toBe(false);
    expect(costRes.items[1].isCascade).toBe(true);
    expect(costRes.items[1].shareLabel).toBe('50%');

    const powerRes = buildEnergyTooltipData({
      metric: 'power',
      label: '18:30',
      rawItems: [
        { dataKey: 'a', name: 'A', value: 0, color: '#111' },
        { dataKey: 'b', name: 'B', value: 0, color: '#222' },
      ],
    });
    expect(powerRes.primaryTotal).toBe(0);
    expect(powerRes.secondaryTotal).toBeNull();
    expect(powerRes.items).toEqual([]);

    expect(formatEnergyMetricValue('energy', 0.54, 'TTC')).toBe('0.540 kWh');
    expect(formatEnergyMetricValue('cost', 0.14, 'TTC')).toBe('0.14 € TTC');
    expect(formatEnergyMetricValue('power', 1240, 'TTC')).toBe('1240.0 W');
  });
});
