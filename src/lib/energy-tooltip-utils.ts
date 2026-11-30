export type EnergyChartMetric = 'energy' | 'power' | 'cost';

export interface EnergyTooltipRawItem {
  dataKey: string;
  name: string;
  value: number;
  color: string;
}

export interface EnergyTooltipComputedItem extends EnergyTooltipRawItem {
  shareLabel: string | null;
  isCascade: boolean;
}

export interface EnergyTooltipData {
  label: string;
  primaryTotal: number;
  secondaryTotal: number | null;
  items: EnergyTooltipComputedItem[];
}

function toFiniteOrNull(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

export function formatEnergyMetricValue(
  metric: EnergyChartMetric,
  value: number,
  ttcShort: string
): string {
  if (metric === 'cost') {
    return `${value.toFixed(2)} € ${ttcShort}`;
  }
  if (metric === 'power') {
    return `${value.toFixed(1)} W`;
  }
  return `${value.toFixed(3)} kWh`;
}

export function buildEnergyTooltipData(params: {
  metric: EnergyChartMetric;
  label: string;
  row?: Record<string, unknown>;
  rawItems: EnergyTooltipRawItem[];
  cascadeIds?: ReadonlySet<string>;
}): EnergyTooltipData {
  const { metric, label, row, rawItems, cascadeIds } = params;

  const nonZeroItems = rawItems
    .filter((item) => Number.isFinite(item.value) && item.value > 0)
    .sort((a, b) => {
      if (b.value !== a.value) return b.value - a.value;
      return a.name.localeCompare(b.name);
    });

  let nonCascadeSum = 0;
  let allSum = 0;
  for (const item of rawItems) {
    if (!Number.isFinite(item.value) || item.value <= 0) continue;
    allSum += item.value;
    if (!cascadeIds?.has(item.dataKey)) {
      nonCascadeSum += item.value;
    }
  }
  const fallbackTotal = nonCascadeSum > 0 ? nonCascadeSum : allSum;

  const rowEnergy = toFiniteOrNull(row?.__totalEnergyKwh);
  const rowCost = toFiniteOrNull(row?.__totalCostEur);
  const rowPower = toFiniteOrNull(row?.__totalPowerW);

  let primaryTotal = fallbackTotal;
  let secondaryTotal: number | null = null;

  if (metric === 'energy') {
    primaryTotal = rowEnergy ?? fallbackTotal;
    secondaryTotal = rowCost;
  } else if (metric === 'cost') {
    primaryTotal = rowCost ?? fallbackTotal;
    secondaryTotal = rowEnergy;
  } else {
    primaryTotal = rowPower ?? fallbackTotal;
  }

  const denom = primaryTotal > 0 ? primaryTotal : allSum;
  const items: EnergyTooltipComputedItem[] = nonZeroItems.map((item) => {
    let shareLabel: string | null = null;
    if (denom > 0) {
      const rawPct = (item.value / denom) * 100;
      shareLabel = rawPct > 0 && rawPct < 1 ? '<1%' : `${Math.round(rawPct)}%`;
    }
    return {
      ...item,
      shareLabel,
      isCascade: Boolean(cascadeIds?.has(item.dataKey)),
    };
  });

  return {
    label,
    primaryTotal,
    secondaryTotal,
    items,
  };
}
