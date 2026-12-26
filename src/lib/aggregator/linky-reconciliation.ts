import { getBucketInfo } from '@/lib/aggregator/domain-events';
import { round2 } from '@/lib/aggregator/time-window';
import {
  computeReadingCost,
  getParisDateAndTime,
} from '@/lib/tariff-engine';
import type {
  DeviceRecord,
  MeterReadingRecord,
  MetricReadingRecord,
  TariffPeriodRecord,
  TimeRange,
} from '@/types';

export interface PerKwhContribAcc {
  id: string;
  name: string;
  vatRatePct: number;
  costHtEur: number;
  costTtcEur: number;
}

export interface AggregatorBucketState {
  bucket: string;
  label: string;
  byRoomEnergy: Record<string, number>;
  byRoomCost: Record<string, number>;
  byRoomDevicePower: Record<string, Record<string, { sum: number; count: number }>>;
  byDeviceEnergy: Record<string, number>;
  byDeviceCost: Record<string, number>;
  byDevicePower: Record<string, { sum: number; count: number }>;
  byRoomTemp: Record<string, { sum: number; count: number }>;
  byRoomHumidity: Record<string, { sum: number; count: number }>;
}

export interface EnergyRoomAcc {
  id: string;
  name: string;
  color: string;
  energyKwh: number;
  costEur: number;
  powerSamples: number[];
  maxPowerW: number;
}

export interface EnergyDeviceAcc extends EnergyRoomAcc {
  roomName: string;
  excludeFromTotals: boolean;
}

export interface LinkyReconciliationResult {
  energyMeterReadings: MeterReadingRecord[];
  curveDates: Set<string>;
  meterEnabled: boolean;
  meterActiveInView: boolean;
  lastPublishedDate: string | null;
  periodMeterEnergyKwh: number;
  periodMeterCostEur: number;
  periodMeasuredOnMeterDaysKwh: number;
  periodUnmeasuredEnergyKwh: number;
  periodUnmeasuredCostEur: number;
  todayLiveMeasuredKwh: number;
  periodEnergyKwh: number;
  periodCostEur: number;
  periodEnergyCostEur: number;
  periodEnergyCostHtEur: number;
  periodVarContribEur: number;
  periodVarContribHtEur: number;
  hpEnergyKwh: number;
  hcEnergyKwh: number;
  baseEnergyKwh: number;
  hpCostEur: number;
  hcCostEur: number;
  baseCostEur: number;
}

export function reconcileLinkyMeter(params: {
  meterReadings: MeterReadingRecord[];
  filteredReadings: MetricReadingRecord[];
  deviceMap: Map<string, DeviceRecord>;
  tariffs: TariffPeriodRecord[];
  range: TimeRange;
  effectiveHours: number;
  bucketMode: Exclude<TimeRange, 'custom'>;
  slotMinutes24h: 15 | 30;
  startMs: number;
  endMs: number;
  meterEnabledHint: boolean;
  canActivateInView: boolean;
  buckets: Map<string, AggregatorBucketState>;
  energyByRoomAcc: Map<string, EnergyRoomAcc>;
  energyByDeviceAcc: Map<string, EnergyDeviceAcc>;
  perKwhContribMap: Map<string, PerKwhContribAcc>;
  accumulatePerKwhContribs: (
    tariff: TariffPeriodRecord | null,
    energyKwh: number,
    scale?: number,
    target?: Map<string, PerKwhContribAcc>
  ) => void;
  totals: {
    periodEnergyKwh: number;
    periodCostEur: number;
    periodEnergyCostEur: number;
    periodEnergyCostHtEur: number;
    periodVarContribEur: number;
    periodVarContribHtEur: number;
    hpEnergyKwh: number;
    hcEnergyKwh: number;
    baseEnergyKwh: number;
    hpCostEur: number;
    hcCostEur: number;
    baseCostEur: number;
  };
}): LinkyReconciliationResult {
  const {
    meterReadings,
    filteredReadings,
    deviceMap,
    tariffs,
    range,
    effectiveHours,
    bucketMode,
    slotMinutes24h,
    startMs,
    endMs,
    meterEnabledHint,
    canActivateInView,
    buckets,
    energyByRoomAcc,
    energyByDeviceAcc,
    perKwhContribMap,
    accumulatePerKwhContribs,
  } = params;

  let {
    periodEnergyKwh,
    periodCostEur,
    periodEnergyCostEur,
    periodEnergyCostHtEur,
    periodVarContribEur,
    periodVarContribHtEur,
    hpEnergyKwh,
    hcEnergyKwh,
    baseEnergyKwh,
    hpCostEur,
    hcCostEur,
    baseCostEur,
  } = params.totals;

  const energyMeterReadings = meterReadings.filter(
    (m) => (m.granularity === 'daily_kwh' || m.granularity === 'load_curve_30m') && m.energyKwh !== null
  );
  const curveDates = new Set(
    energyMeterReadings.filter((m) => m.granularity === 'load_curve_30m').map((m) => m.dateKey)
  );
  const publishedMeterDates = new Set(energyMeterReadings.map((m) => m.dateKey));
  const sortedPublishedDates = Array.from(publishedMeterDates).sort();
  const lastPublishedDate =
    sortedPublishedDates.length > 0 ? sortedPublishedDates[sortedPublishedDates.length - 1] : null;

  const meterEnabled = Boolean(meterEnabledHint || energyMeterReadings.length > 0);
  const meterActiveInView = canActivateInView && energyMeterReadings.length > 0;

  let periodMeterEnergyKwh = 0;
  let periodMeterCostEur = 0;
  let periodMeasuredOnMeterDaysKwh = 0;
  let periodUnmeasuredEnergyKwh = 0;
  let periodUnmeasuredCostEur = 0;
  let todayLiveMeasuredKwh = 0;

  if (meterActiveInView) {
    const measuredByBucket = new Map<
      string,
      {
        energyKwh: number;
        costEur: number;
        hpKwh: number;
        hcKwh: number;
        baseKwh: number;
        hpCost: number;
        hcCost: number;
        baseCost: number;
      }
    >();
    const dayPeriodMixByDate = new Map<
      string,
      { hpKwh: number; hcKwh: number; baseKwh: number; totalKwh: number }
    >();

    for (const r of filteredReadings) {
      const dev = deviceMap.get(r.deviceId);
      if (!dev || dev.excludeFromTotals) continue;
      const e = r.energyKwh ?? 0;
      if (e <= 0) continue;
      const dt = new Date(r.recordedAt);
      const { dateStr } = getParisDateAndTime(dt);
      const { key: bk } = getBucketInfo(dt, range, effectiveHours, slotMinutes24h);
      const c = computeReadingCost(dt, e, tariffs);

      const mb = measuredByBucket.get(bk) ?? {
        energyKwh: 0,
        costEur: 0,
        hpKwh: 0,
        hcKwh: 0,
        baseKwh: 0,
        hpCost: 0,
        hcCost: 0,
        baseCost: 0,
      };
      mb.energyKwh += e;
      mb.costEur += c.costEur;
      if (c.periodType === 'HP') {
        mb.hpKwh += e;
        mb.hpCost += c.costEur;
      } else if (c.periodType === 'HC') {
        mb.hcKwh += e;
        mb.hcCost += c.costEur;
      } else {
        mb.baseKwh += e;
        mb.baseCost += c.costEur;
      }
      measuredByBucket.set(bk, mb);

      const dm = dayPeriodMixByDate.get(dateStr) ?? {
        hpKwh: 0,
        hcKwh: 0,
        baseKwh: 0,
        totalKwh: 0,
      };
      dm.totalKwh += e;
      if (c.periodType === 'HP') dm.hpKwh += e;
      else if (c.periodType === 'HC') dm.hcKwh += e;
      else dm.baseKwh += e;
      dayPeriodMixByDate.set(dateStr, dm);

      if (publishedMeterDates.has(dateStr)) {
        periodMeasuredOnMeterDaysKwh += e;
      } else if (!lastPublishedDate || dateStr > lastPublishedDate) {
        todayLiveMeasuredKwh += e;
      }
    }

    const meterByBucket = new Map<
      string,
      {
        label: string;
        energyKwh: number;
        costEur: number;
        energyCostEur: number;
        energyCostHtEur: number;
        varContribEur: number;
        varContribHtEur: number;
        perKwhItems: Map<string, PerKwhContribAcc>;
        hpKwh: number;
        hcKwh: number;
        baseKwh: number;
        hpCost: number;
        hcCost: number;
        baseCost: number;
      }
    >();

    for (const m of energyMeterReadings) {
      const usePoint =
        m.granularity === 'load_curve_30m' ||
        (m.granularity === 'daily_kwh' && !curveDates.has(m.dateKey));
      if (!usePoint) continue;

      const ts = new Date(m.recordedAt).getTime();
      if (ts < startMs || ts > endMs) continue;

      const e = m.energyKwh ?? 0;
      if (e <= 0) continue;

      const slices: Array<{ sliceDate: Date; sliceEnergy: number }> =
        bucketMode === '24h' && slotMinutes24h === 15 && m.granularity === 'load_curve_30m'
          ? [
              { sliceDate: new Date(ts), sliceEnergy: e / 2 },
              { sliceDate: new Date(ts + 15 * 60_000), sliceEnergy: e / 2 },
            ]
          : [{ sliceDate: new Date(ts), sliceEnergy: e }];

      for (const { sliceDate: dt, sliceEnergy } of slices) {
        const { key: bk, label: bLabel } = getBucketInfo(
          dt,
          range,
          effectiveHours,
          slotMinutes24h
        );

        const acc = meterByBucket.get(bk) ?? {
          label: bLabel,
          energyKwh: 0,
          costEur: 0,
          energyCostEur: 0,
          energyCostHtEur: 0,
          varContribEur: 0,
          varContribHtEur: 0,
          perKwhItems: new Map<string, PerKwhContribAcc>(),
          hpKwh: 0,
          hcKwh: 0,
          baseKwh: 0,
          hpCost: 0,
          hcCost: 0,
          baseCost: 0,
        };

        if (m.granularity === 'load_curve_30m') {
          const c = computeReadingCost(dt, sliceEnergy, tariffs);
          acc.energyKwh += sliceEnergy;
          acc.costEur += c.costEur;
          acc.energyCostEur += c.energyCostEur;
          acc.energyCostHtEur += c.energyCostHtEur;
          acc.varContribEur += c.variableContributionsCostEur;
          acc.varContribHtEur += c.variableContributionsCostHtEur;
          accumulatePerKwhContribs(c.tariff, sliceEnergy, 1, acc.perKwhItems);
          if (c.periodType === 'HP') {
            acc.hpKwh += sliceEnergy;
            acc.hpCost += c.costEur;
          } else if (c.periodType === 'HC') {
            acc.hcKwh += sliceEnergy;
            acc.hcCost += c.costEur;
          } else {
            acc.baseKwh += sliceEnergy;
            acc.baseCost += c.costEur;
          }
        } else {
          // Repli daily_kwh (> 7j) : si des données HP/HC existent sur ce jour, pondérer HP vs HC
          const dm = dayPeriodMixByDate.get(m.dateKey);
          if (dm && dm.totalKwh > 0 && (dm.hpKwh > 0 || dm.hcKwh > 0)) {
            const hpRatio = dm.hpKwh / dm.totalKwh;
            const hcRatio = dm.hcKwh / dm.totalKwh;
            const hpPart = sliceEnergy * hpRatio;
            const hcPart = sliceEnergy * hcRatio;
            const basePart = Math.max(0, sliceEnergy - hpPart - hcPart);
            const middayCost = computeReadingCost(dt, sliceEnergy, tariffs);
            acc.energyKwh += sliceEnergy;
            if (middayCost.periodType === 'BASE') {
              acc.costEur += middayCost.costEur;
              acc.energyCostEur += middayCost.energyCostEur;
              acc.energyCostHtEur += middayCost.energyCostHtEur;
              acc.varContribEur += middayCost.variableContributionsCostEur;
              acc.varContribHtEur += middayCost.variableContributionsCostHtEur;
              accumulatePerKwhContribs(middayCost.tariff, sliceEnergy, 1, acc.perKwhItems);
              acc.baseKwh += sliceEnergy;
              acc.baseCost += middayCost.costEur;
            } else {
              const hpDt = new Date(
                Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate(), 12, 0, 0)
              );
              const hcDt = new Date(
                Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate(), 2, 0, 0)
              );
              const hpC = computeReadingCost(hpDt, hpPart, tariffs);
              const hcC = computeReadingCost(hcDt, hcPart, tariffs);
              const bC = computeReadingCost(dt, basePart, tariffs);
              acc.costEur += hpC.costEur + hcC.costEur + bC.costEur;
              acc.energyCostEur += hpC.energyCostEur + hcC.energyCostEur + bC.energyCostEur;
              acc.energyCostHtEur += hpC.energyCostHtEur + hcC.energyCostHtEur + bC.energyCostHtEur;
              acc.varContribEur +=
                hpC.variableContributionsCostEur +
                hcC.variableContributionsCostEur +
                bC.variableContributionsCostEur;
              acc.varContribHtEur +=
                hpC.variableContributionsCostHtEur +
                hcC.variableContributionsCostHtEur +
                bC.variableContributionsCostHtEur;
              accumulatePerKwhContribs(hpC.tariff, hpPart, 1, acc.perKwhItems);
              accumulatePerKwhContribs(hcC.tariff, hcPart, 1, acc.perKwhItems);
              accumulatePerKwhContribs(bC.tariff, basePart, 1, acc.perKwhItems);
              acc.hpKwh += hpPart;
              acc.hcKwh += hcPart;
              acc.baseKwh += basePart;
              acc.hpCost += hpC.costEur;
              acc.hcCost += hcC.costEur;
              acc.baseCost += bC.costEur;
            }
          } else {
            const c = computeReadingCost(dt, sliceEnergy, tariffs);
            acc.energyKwh += sliceEnergy;
            acc.costEur += c.costEur;
            acc.energyCostEur += c.energyCostEur;
            acc.energyCostHtEur += c.energyCostHtEur;
            acc.varContribEur += c.variableContributionsCostEur;
            acc.varContribHtEur += c.variableContributionsCostHtEur;
            accumulatePerKwhContribs(c.tariff, sliceEnergy, 1, acc.perKwhItems);
            if (c.periodType === 'HP') {
              acc.hpKwh += sliceEnergy;
              acc.hpCost += c.costEur;
            } else if (c.periodType === 'HC') {
              acc.hcKwh += sliceEnergy;
              acc.hcCost += c.costEur;
            } else {
              acc.baseKwh += sliceEnergy;
              acc.baseCost += c.costEur;
            }
          }
        }

        meterByBucket.set(bk, acc);
      }
      periodMeterEnergyKwh += e;
    }

    for (const [bk, mAcc] of meterByBucket.entries()) {
      periodMeterCostEur += mAcc.costEur;
      const mb = measuredByBucket.get(bk);
      const measuredE = mb?.energyKwh ?? 0;
      const measuredC = mb?.costEur ?? 0;
      const unmKwh = Math.max(0, mAcc.energyKwh - measuredE);
      const unmCost = Math.max(0, mAcc.costEur - measuredC);

      if (unmKwh > 0.0001 || unmCost > 0.001) {
        let targetBucket = buckets.get(bk);
        if (!targetBucket) {
          targetBucket = {
            bucket: bk,
            label: mAcc.label,
            byRoomEnergy: {},
            byRoomCost: {},
            byRoomDevicePower: {},
            byDeviceEnergy: {},
            byDeviceCost: {},
            byDevicePower: {},
            byRoomTemp: {},
            byRoomHumidity: {},
          };
          buckets.set(bk, targetBucket);
        }

        targetBucket.byRoomEnergy.unmeasured =
          (targetBucket.byRoomEnergy.unmeasured ?? 0) + unmKwh;
        targetBucket.byRoomCost.unmeasured =
          (targetBucket.byRoomCost.unmeasured ?? 0) + unmCost;
        targetBucket.byDeviceEnergy.unmeasured =
          (targetBucket.byDeviceEnergy.unmeasured ?? 0) + unmKwh;
        targetBucket.byDeviceCost.unmeasured =
          (targetBucket.byDeviceCost.unmeasured ?? 0) + unmCost;

        periodUnmeasuredEnergyKwh += unmKwh;
        periodUnmeasuredCostEur += unmCost;
        periodEnergyKwh += unmKwh;
        periodCostEur += unmCost;

        const unmShare = mAcc.costEur > 0 ? unmCost / mAcc.costEur : 0;
        if (unmShare > 0) {
          periodEnergyCostEur += mAcc.energyCostEur * unmShare;
          periodEnergyCostHtEur += mAcc.energyCostHtEur * unmShare;
          periodVarContribEur += mAcc.varContribEur * unmShare;
          periodVarContribHtEur += mAcc.varContribHtEur * unmShare;
          for (const [k, item] of mAcc.perKwhItems.entries()) {
            const existing = perKwhContribMap.get(k);
            if (existing) {
              existing.costHtEur += item.costHtEur * unmShare;
              existing.costTtcEur += item.costTtcEur * unmShare;
            } else {
              perKwhContribMap.set(k, {
                ...item,
                costHtEur: item.costHtEur * unmShare,
                costTtcEur: item.costTtcEur * unmShare,
              });
            }
          }
        }

        const surplusHp = Math.max(0, mAcc.hpKwh - (mb?.hpKwh ?? 0));
        const surplusHc = Math.max(0, mAcc.hcKwh - (mb?.hcKwh ?? 0));
        const surplusBase = Math.max(0, mAcc.baseKwh - (mb?.baseKwh ?? 0));
        const surplusSum = surplusHp + surplusHc + surplusBase;
        if (surplusSum > 0) {
          hpEnergyKwh += unmKwh * (surplusHp / surplusSum);
          hcEnergyKwh += unmKwh * (surplusHc / surplusSum);
          baseEnergyKwh += unmKwh * (surplusBase / surplusSum);
          const surplusHpCost = Math.max(0, mAcc.hpCost - (mb?.hpCost ?? 0));
          const surplusHcCost = Math.max(0, mAcc.hcCost - (mb?.hcCost ?? 0));
          const surplusBaseCost = Math.max(0, mAcc.baseCost - (mb?.baseCost ?? 0));
          const costSum = surplusHpCost + surplusHcCost + surplusBaseCost;
          if (costSum > 0) {
            hpCostEur += unmCost * (surplusHpCost / costSum);
            hcCostEur += unmCost * (surplusHcCost / costSum);
            baseCostEur += unmCost * (surplusBaseCost / costSum);
          } else {
            baseCostEur += unmCost;
          }
        } else {
          baseEnergyKwh += unmKwh;
          baseCostEur += unmCost;
        }
      }
    }

    if (periodUnmeasuredEnergyKwh > 0.001) {
      const avgPowerUnmeasured =
        effectiveHours > 0 ? round2((periodUnmeasuredEnergyKwh * 1000) / effectiveHours) : 0;
      energyByRoomAcc.set('unmeasured', {
        id: 'unmeasured',
        name: 'Autres / Non mesuré',
        color: '#64748b',
        energyKwh: periodUnmeasuredEnergyKwh,
        costEur: periodUnmeasuredCostEur,
        powerSamples: avgPowerUnmeasured > 0 ? [avgPowerUnmeasured] : [],
        maxPowerW: avgPowerUnmeasured,
      });
      energyByDeviceAcc.set('unmeasured', {
        id: 'unmeasured',
        name: 'Autres / Non mesuré',
        color: '#64748b',
        roomName: 'Linky',
        excludeFromTotals: false,
        energyKwh: periodUnmeasuredEnergyKwh,
        costEur: periodUnmeasuredCostEur,
        powerSamples: avgPowerUnmeasured > 0 ? [avgPowerUnmeasured] : [],
        maxPowerW: avgPowerUnmeasured,
      });
    }
  }

  return {
    energyMeterReadings,
    curveDates,
    meterEnabled,
    meterActiveInView,
    lastPublishedDate,
    periodMeterEnergyKwh,
    periodMeterCostEur,
    periodMeasuredOnMeterDaysKwh,
    periodUnmeasuredEnergyKwh,
    periodUnmeasuredCostEur,
    todayLiveMeasuredKwh,
    periodEnergyKwh,
    periodCostEur,
    periodEnergyCostEur,
    periodEnergyCostHtEur,
    periodVarContribEur,
    periodVarContribHtEur,
    hpEnergyKwh,
    hcEnergyKwh,
    baseEnergyKwh,
    hpCostEur,
    hcCostEur,
    baseCostEur,
  };
}
