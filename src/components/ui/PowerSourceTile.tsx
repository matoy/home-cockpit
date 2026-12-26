'use client';

import { Battery, BatteryWarning, Plug } from 'lucide-react';
import { useI18n } from '@/components/I18nProvider';
import type { DevicePowerSourceInfo } from '@/lib/power-source';

export interface PowerSourceTileProps {
  info: DevicePowerSourceInfo;
  className?: string;
}

const VALUE_COLOR_CLASSES: Record<DevicePowerSourceInfo['tone'], string> = {
  emerald: 'text-emerald-300',
  amber: 'text-amber-300',
  rose: 'text-rose-300',
  slate: 'text-slate-300',
};

/**
 * Tuile métrique harmonisée pour afficher la source d'alimentation d'un équipement :
 * batterie (%) colorée selon le niveau, pile sans valeur remontée, ou alimentation secteur.
 */
export function PowerSourceTile({ info, className }: PowerSourceTileProps) {
  const { t } = useI18n();
  const isMains = info.kind === 'mains';

  return (
    <div
      className={`rounded-xl bg-slate-950/70 border border-slate-800/80 p-2.5 ${className ?? ''}`}
    >
      <span className="text-[10px] text-slate-500 flex items-center gap-1">
        {isMains ? (
          <Plug className="h-3 w-3 text-slate-400 shrink-0" />
        ) : info.isLowBattery ? (
          <BatteryWarning className="h-3 w-3 text-rose-400 shrink-0" />
        ) : (
          <Battery className="h-3 w-3 text-slate-400 shrink-0" />
        )}
        <span className="truncate">
          {isMains ? t('common.powerSourceLabel') : t('common.batteryLabel')}
        </span>
      </span>
      {isMains ? (
        <p className="text-sm font-semibold text-slate-300 mt-0.5 truncate">
          {t('common.mainsLabel')}
        </p>
      ) : info.batteryPct !== null ? (
        <p className={`text-sm font-semibold mt-0.5 ${VALUE_COLOR_CLASSES[info.tone]}`}>
          {info.batteryPct} %
        </p>
      ) : (
        <p className="text-xs font-semibold text-slate-400 mt-1 truncate">
          {t('common.batteryUnknownLabel')}
        </p>
      )}
    </div>
  );
}
