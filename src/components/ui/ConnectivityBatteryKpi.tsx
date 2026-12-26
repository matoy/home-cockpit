'use client';

import { Battery, BatteryWarning } from 'lucide-react';
import { useI18n } from '@/components/I18nProvider';
import { computeConnectivityBatteryStats } from '@/lib/power-source';
import { cn } from '@/lib/utils';

export interface ConnectivityBatterySensor {
  name: string;
  isOnline: boolean;
  batteryPct: number | null;
  isMains?: boolean;
  isLowBattery?: boolean;
}

export interface ConnectivityBatteryKpiProps {
  title: string;
  sensors: ConnectivityBatterySensor[];
  noActiveSensorLabel: string;
  lowBatteryLabel: (count: number) => string;
  className?: string;
}

/**
 * Carte KPI standardisée Connectivité & Piles (Climat, Ouvertures, Sécurité).
 * Ne comptabilise strictement que les appareils alimentés sur piles/batterie.
 */
export function ConnectivityBatteryKpi({
  title,
  sensors,
  noActiveSensorLabel,
  lowBatteryLabel,
  className,
}: ConnectivityBatteryKpiProps) {
  const { t } = useI18n();

  const {
    batterySensors,
    totalCount,
    onlineCount,
    lowBatteryCount,
    avgBatteryPct,
    minBatteryPct,
  } = computeConnectivityBatteryStats(sensors);

  return (
    <div className={cn('rounded-2xl border border-slate-800 bg-slate-900/70 p-5', className)}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
          {title}
        </span>
        <div
          className={`rounded-lg p-2 ${
            lowBatteryCount > 0
              ? 'bg-rose-500/15 text-rose-400'
              : 'bg-emerald-500/15 text-emerald-400'
          }`}
        >
          {lowBatteryCount > 0 ? (
            <BatteryWarning className="h-4 w-4" />
          ) : (
            <Battery className="h-4 w-4" />
          )}
        </div>
      </div>

      <div
        className="mt-3 flex items-baseline gap-2"
        title={
          batterySensors
            .map(
              (s) =>
                `${s.name} (${s.isOnline ? t('common.online') : t('common.offline')})`
            )
            .join(' • ') || noActiveSensorLabel
        }
      >
        <span className="text-3xl font-bold tracking-tight text-white">
          {onlineCount} / {totalCount}
        </span>
        <span className="text-xs text-slate-400">{t('climate.onlineWord')}</span>
      </div>

      <p
        className={`mt-2 text-xs ${
          lowBatteryCount > 0 ? 'text-rose-300' : 'text-slate-400'
        }`}
      >
        {lowBatteryCount > 0
          ? lowBatteryLabel(lowBatteryCount)
          : avgBatteryPct !== null
            ? t('climate.avgMinBattery', {
                avg: avgBatteryPct,
                min: minBatteryPct ?? 0,
              })
            : totalCount === 0
              ? t('climate.noBatteryDevice')
              : t('climate.noBatteryReported')}
      </p>
    </div>
  );
}
