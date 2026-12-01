'use client';

import { Calendar, Copy, Edit3, Euro, Receipt, Scale, Trash2 } from 'lucide-react';
import {
  contributionHtToTtc,
  DEFAULT_SUBSCRIPTION_VAT_RATE_PCT,
  DEFAULT_TEMPO_CONFIG,
  DEFAULT_VAT_RATE_PCT,
  kwhTtcToHt,
  subscriptionTtcToHt,
  summarizeTariffContributions,
} from '@/lib/tariff-engine';
import { useI18n } from '../I18nProvider';
import type { TariffPeriodRecord } from '@/types';
import type { TariffComparatorData } from './tariff-form-types';

interface TariffTimelineAndComparatorProps {
  sortedTariffs: TariffPeriodRecord[];
  activeTariff: TariffPeriodRecord | null;
  comparator: TariffComparatorData;
  onDuplicate: (item: TariffPeriodRecord) => void;
  onEdit: (item: TariffPeriodRecord) => void;
  onDelete: (id: number) => void;
}

export function TariffTimelineAndComparator({
  sortedTariffs,
  activeTariff,
  comparator,
  onDuplicate,
  onEdit,
  onDelete,
}: TariffTimelineAndComparatorProps) {
  const { t } = useI18n();

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-2 space-y-3">
        {sortedTariffs.map((tariffItem) => {
          const isCurrent = activeTariff?.id === tariffItem.id;
          const vatPct = tariffItem.vatRatePct ?? DEFAULT_VAT_RATE_PCT;
          const subVatPct =
            tariffItem.subscriptionVatRatePct ?? DEFAULT_SUBSCRIPTION_VAT_RATE_PCT;
          const itemContribs = tariffItem.contributions ?? [];
          const itemContribSummary = summarizeTariffContributions(itemContribs);
          const ttcLabel = t('tariffs.ttcShort');
          const htLabel = t('tariffs.htShort');
          const formatKwhPair = (ttcVal: number) =>
            `${ttcVal.toFixed(4)} €/kWh ${ttcLabel} · ${kwhTtcToHt(ttcVal, vatPct).toFixed(4)} € ${htLabel}`;
          const subTtc = tariffItem.monthlySubscriptionEur ?? 0;
          const subHt = subscriptionTtcToHt(subTtc, subVatPct);
          const fixedMonthlyTotalTtc = subTtc + itemContribSummary.monthlyTtcEur;

          return (
            <div
              key={tariffItem.id}
              className={`rounded-2xl border p-5 transition ${isCurrent
                  ? 'border-emerald-500/40 bg-emerald-950/10'
                  : 'border-slate-800 bg-slate-900/70'
                }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-white">{tariffItem.label}</h3>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${tariffItem.mode === 'TEMPO'
                          ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                          : tariffItem.mode === 'HP_HC'
                            ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                            : 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30'
                        }`}
                    >
                      {tariffItem.mode === 'TEMPO'
                        ? 'TEMPO'
                        : tariffItem.mode === 'HP_HC'
                          ? 'HP / HC'
                          : 'BASE'}
                    </span>
                    <span className="rounded-full border border-slate-700 bg-slate-950/60 px-2 py-0.5 text-[10px] font-mono text-slate-300">
                      {t('tariffs.taxBadgeVat', { vat: vatPct })}
                      {subVatPct !== vatPct
                        ? ` · ${t('tariffs.taxBadgeSubVat', { vat: subVatPct })}`
                        : ''}
                      {itemContribSummary.perKwhTtcEur > 0
                        ? ` · +${itemContribSummary.perKwhTtcEur.toFixed(4)} €/kWh`
                        : ''}
                      {itemContribSummary.monthlyTtcEur > 0
                        ? ` · +${itemContribSummary.monthlyTtcEur.toFixed(2)} ${t('common.perMonth')}`
                        : ''}
                    </span>
                    {isCurrent && (
                      <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                        {t('tariffs.activeBadge')}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-slate-400 flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5" />
                    {t('tariffs.fromDate')}{' '}
                    <span className="text-slate-200 font-mono">{tariffItem.startDate}</span>{' '}
                    {tariffItem.endDate ? (
                      <>
                        {t('tariffs.toDate')}{' '}
                        <span className="text-slate-200 font-mono">{tariffItem.endDate}</span>
                      </>
                    ) : (
                      <span className="text-emerald-400">{t('tariffs.ongoing')}</span>
                    )}
                  </p>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => onDuplicate(tariffItem)}
                    className="rounded-lg border border-slate-700 bg-slate-800/80 p-2 text-slate-300 hover:text-indigo-300"
                    title={t('tariffs.duplicateBtn')}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => onEdit(tariffItem)}
                    className="rounded-lg border border-slate-700 bg-slate-800/80 p-2 text-slate-300 hover:text-white"
                    title={t('common.edit')}
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => onDelete(tariffItem.id)}
                    className="rounded-lg border border-slate-700 bg-slate-800/80 p-2 text-rose-400 hover:bg-rose-500/15"
                    title={t('common.delete')}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-3 text-xs">
                {tariffItem.mode === 'BASE' ? (
                  <div className="rounded-xl bg-slate-950/60 border border-slate-800 px-3.5 py-2">
                    <span className="text-slate-400">{t('tariffs.uniquePrice')} </span>
                    <span className="font-mono font-semibold text-white">
                      {(tariffItem.baseRateEur ?? 0).toFixed(4)} €/kWh {ttcLabel}
                    </span>
                    <span className="ml-2 font-mono text-[11px] text-slate-400">
                      ({kwhTtcToHt(tariffItem.baseRateEur ?? 0, vatPct).toFixed(4)} € {htLabel})
                    </span>
                    {itemContribSummary.perKwhTtcEur > 0 && (
                      <span className="ml-2 font-mono text-[11px] text-amber-300">
                        · {t('tariffs.allInShort')}{' '}
                        {((tariffItem.baseRateEur ?? 0) + itemContribSummary.perKwhTtcEur).toFixed(4)} € {ttcLabel}
                      </span>
                    )}
                  </div>
                ) : tariffItem.mode === 'TEMPO' ? (
                  <>
                    <div className="rounded-xl bg-slate-950/60 border border-slate-800 px-3.5 py-2 font-mono text-[11px] text-slate-200 space-y-1">
                      <div>
                        <span className="text-slate-400 mr-1.5">{ttcLabel}:</span>
                        {t('tariffs.tempoRatesSummary', {
                          bHp: (tariffItem.tempoConfig?.blueHpRateEur ?? DEFAULT_TEMPO_CONFIG.blueHpRateEur).toFixed(4),
                          bHc: (tariffItem.tempoConfig?.blueHcRateEur ?? DEFAULT_TEMPO_CONFIG.blueHcRateEur).toFixed(4),
                          wHp: (tariffItem.tempoConfig?.whiteHpRateEur ?? DEFAULT_TEMPO_CONFIG.whiteHpRateEur).toFixed(4),
                          wHc: (tariffItem.tempoConfig?.whiteHcRateEur ?? DEFAULT_TEMPO_CONFIG.whiteHcRateEur).toFixed(4),
                          rHp: (tariffItem.tempoConfig?.redHpRateEur ?? DEFAULT_TEMPO_CONFIG.redHpRateEur).toFixed(4),
                          rHc: (tariffItem.tempoConfig?.redHcRateEur ?? DEFAULT_TEMPO_CONFIG.redHcRateEur).toFixed(4),
                        })}
                      </div>
                      <div className="text-slate-400">
                        <span className="mr-1.5">{htLabel}:</span>
                        {t('tariffs.tempoRatesSummary', {
                          bHp: kwhTtcToHt(tariffItem.tempoConfig?.blueHpRateEur ?? DEFAULT_TEMPO_CONFIG.blueHpRateEur, vatPct).toFixed(4),
                          bHc: kwhTtcToHt(tariffItem.tempoConfig?.blueHcRateEur ?? DEFAULT_TEMPO_CONFIG.blueHcRateEur, vatPct).toFixed(4),
                          wHp: kwhTtcToHt(tariffItem.tempoConfig?.whiteHpRateEur ?? DEFAULT_TEMPO_CONFIG.whiteHpRateEur, vatPct).toFixed(4),
                          wHc: kwhTtcToHt(tariffItem.tempoConfig?.whiteHcRateEur ?? DEFAULT_TEMPO_CONFIG.whiteHcRateEur, vatPct).toFixed(4),
                          rHp: kwhTtcToHt(tariffItem.tempoConfig?.redHpRateEur ?? DEFAULT_TEMPO_CONFIG.redHpRateEur, vatPct).toFixed(4),
                          rHc: kwhTtcToHt(tariffItem.tempoConfig?.redHcRateEur ?? DEFAULT_TEMPO_CONFIG.redHcRateEur, vatPct).toFixed(4),
                        })}
                      </div>
                      {itemContribSummary.perKwhTtcEur > 0 && (
                        <div className="text-amber-300">
                          <span className="mr-1.5">{t('tariffs.allInShort')} {ttcLabel}:</span>
                          {t('tariffs.tempoRatesSummary', {
                            bHp: ((tariffItem.tempoConfig?.blueHpRateEur ?? DEFAULT_TEMPO_CONFIG.blueHpRateEur) + itemContribSummary.perKwhTtcEur).toFixed(4),
                            bHc: ((tariffItem.tempoConfig?.blueHcRateEur ?? DEFAULT_TEMPO_CONFIG.blueHcRateEur) + itemContribSummary.perKwhTtcEur).toFixed(4),
                            wHp: ((tariffItem.tempoConfig?.whiteHpRateEur ?? DEFAULT_TEMPO_CONFIG.whiteHpRateEur) + itemContribSummary.perKwhTtcEur).toFixed(4),
                            wHc: ((tariffItem.tempoConfig?.whiteHcRateEur ?? DEFAULT_TEMPO_CONFIG.whiteHcRateEur) + itemContribSummary.perKwhTtcEur).toFixed(4),
                            rHp: ((tariffItem.tempoConfig?.redHpRateEur ?? DEFAULT_TEMPO_CONFIG.redHpRateEur) + itemContribSummary.perKwhTtcEur).toFixed(4),
                            rHc: ((tariffItem.tempoConfig?.redHcRateEur ?? DEFAULT_TEMPO_CONFIG.redHcRateEur) + itemContribSummary.perKwhTtcEur).toFixed(4),
                          })}
                        </div>
                      )}
                    </div>
                    <div className="rounded-xl bg-slate-950/60 border border-slate-800 px-3.5 py-2 text-slate-300">
                      {t('tariffs.hcSlotsList')}{' '}
                      <span className="font-mono">
                        {(tariffItem.hcSlots?.length ? tariffItem.hcSlots : [{ start: '22:00', end: '06:00' }])
                          .map((s) => `${s.start}–${s.end}`)
                          .join(', ')}
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="rounded-xl bg-slate-950/60 border border-slate-800 px-3.5 py-2">
                      <span className="text-amber-300">{t('tariffs.hpShort')} </span>
                      <span className="font-mono font-semibold text-white">
                        {formatKwhPair(tariffItem.hpRateEur ?? 0)}
                      </span>
                      {itemContribSummary.perKwhTtcEur > 0 && (
                        <span className="ml-2 font-mono text-[11px] text-amber-300">
                          · {t('tariffs.allInShort')}{' '}
                          {((tariffItem.hpRateEur ?? 0) + itemContribSummary.perKwhTtcEur).toFixed(4)} €
                        </span>
                      )}
                    </div>
                    <div className="rounded-xl bg-slate-950/60 border border-slate-800 px-3.5 py-2">
                      <span className="text-emerald-300">{t('tariffs.hcShort')} </span>
                      <span className="font-mono font-semibold text-white">
                        {formatKwhPair(tariffItem.hcRateEur ?? 0)}
                      </span>
                      {itemContribSummary.perKwhTtcEur > 0 && (
                        <span className="ml-2 font-mono text-[11px] text-amber-300">
                          · {t('tariffs.allInShort')}{' '}
                          {((tariffItem.hcRateEur ?? 0) + itemContribSummary.perKwhTtcEur).toFixed(4)} €
                        </span>
                      )}
                    </div>
                    <div className="rounded-xl bg-slate-950/60 border border-slate-800 px-3.5 py-2 text-slate-300">
                      {t('tariffs.hcSlotsList')}{' '}
                      <span className="font-mono">
                        {tariffItem.hcSlots.map((s) => `${s.start}–${s.end}`).join(', ')}
                      </span>
                    </div>
                  </>
                )}
                <div className="rounded-xl bg-slate-950/60 border border-slate-800 px-3.5 py-2 text-slate-400">
                  {t('tariffs.subscription')}{' '}
                  <span className="font-mono text-slate-200">
                    {subTtc.toFixed(2)} {t('common.perMonth')} {ttcLabel}
                  </span>
                  <span className="ml-1.5 font-mono text-[11px] text-slate-400">
                    ({subHt.toFixed(2)} € {htLabel})
                  </span>
                  {itemContribSummary.monthlyTtcEur > 0 && (
                    <span className="ml-2 font-mono text-[11px] text-sky-300">
                      · {t('tariffs.allInShort')} {fixedMonthlyTotalTtc.toFixed(2)} {t('common.perMonth')}
                    </span>
                  )}
                </div>
              </div>

              {itemContribs.length > 0 && (
                <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="text-slate-400 font-medium flex items-center gap-1">
                    <Receipt className="h-3 w-3 text-amber-400" />
                    {t('tariffs.contributionsCardTitle')}
                  </span>
                  {itemContribs.map((c) => {
                    const cTtc = contributionHtToTtc(c.amountHtEur, c.vatRatePct);
                    const unitSuffix = c.kind === 'monthly' ? t('common.perMonth') : '€/kWh';
                    const dec = c.kind === 'monthly' ? 2 : 4;
                    const htDec = c.kind === 'per_kwh' && c.amountHtEur < 0.1 ? 5 : dec;
                    return (
                      <span
                        key={c.id}
                        className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-2.5 py-1 font-mono text-amber-100"
                      >
                        {c.name} : {cTtc.toFixed(dec)} {unitSuffix} {ttcLabel} ({c.amountHtEur.toFixed(htDec)} € {htLabel} · {c.vatRatePct}%)
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Comparateur instantané Base vs HP/HC vs EDF Tempo */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 h-fit space-y-4">
        <div className="flex items-center gap-2">
          <Scale className="h-4 w-4 text-indigo-400" />
          <h3 className="text-sm font-semibold text-white">{t('tariffs.simTitle')}</h3>
        </div>
        <p className="text-xs text-slate-400">
          {t('tariffs.simDesc', {
            kwh: comparator.totalKwh.toFixed(2),
            mode: comparator.exactFromBuckets ? t('tariffs.simExact') : t('tariffs.simEst35'),
          })}
        </p>
        {(comparator.perKwhContribTtc > 0 || comparator.fixedPeriodTtc > 0) && (
          <p className="text-[11px] text-amber-300/90">
            {t('tariffs.simIncludesTaxesNote', {
              fixed: comparator.fixedPeriodTtc.toFixed(2),
            })}
          </p>
        )}

        <div className="space-y-2.5 text-xs">
          <div
            className={`rounded-xl border p-3 flex justify-between items-center ${comparator.cheapest === 'BASE'
                ? 'border-emerald-500/40 bg-emerald-950/15'
                : 'border-slate-800 bg-slate-950/60'
              }`}
          >
            <div>
              <div className="flex items-center gap-2">
                <span className="font-medium text-indigo-300">{t('tariffs.simBaseLabel')}</span>
                {comparator.cheapest === 'BASE' && (
                  <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    {t('tariffs.simBestChoice')}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-500">
                {comparator.baseRate.toFixed(4)} €/kWh
              </div>
            </div>
            <div className="text-base font-bold font-mono text-white">
              {comparator.baseCost.toFixed(2)} €
            </div>
          </div>

          <div
            className={`rounded-xl border p-3 flex justify-between items-center ${comparator.cheapest === 'HP_HC'
                ? 'border-emerald-500/40 bg-emerald-950/15'
                : 'border-slate-800 bg-slate-950/60'
              }`}
          >
            <div>
              <div className="flex items-center gap-2">
                <span className="font-medium text-emerald-300">{t('tariffs.simHpHcLabel')}</span>
                {comparator.cheapest === 'HP_HC' && (
                  <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    {t('tariffs.simBestChoice')}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-500">
                {t('tariffs.simSubSplit', {
                  hcPct: comparator.hcPct.toFixed(0),
                  hcRate: comparator.hcRate.toFixed(4),
                  hpPct: (100 - comparator.hcPct).toFixed(0),
                  hpRate: comparator.hpRate.toFixed(4),
                })}
              </div>
            </div>
            <div className="text-base font-bold font-mono text-white">
              {comparator.hpHcCost.toFixed(2)} €
            </div>
          </div>

          <div
            className={`rounded-xl border p-3 flex justify-between items-center ${comparator.cheapest === 'TEMPO'
                ? 'border-emerald-500/40 bg-emerald-950/15'
                : 'border-slate-800 bg-slate-950/60'
              }`}
          >
            <div>
              <div className="flex items-center gap-2">
                <span className="font-medium text-sky-300">{t('tariffs.simTempoLabel')}</span>
                {comparator.cheapest === 'TEMPO' && (
                  <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    {t('tariffs.simBestChoice')}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-500">
                {t('tariffs.simTempoSub', {
                  hcRate: comparator.weightedTempoHc.toFixed(4),
                  hpRate: comparator.weightedTempoHp.toFixed(4),
                })}
              </div>
            </div>
            <div className="text-base font-bold font-mono text-white">
              {comparator.tempoCost.toFixed(2)} €
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3 text-xs flex items-center gap-2">
          <Euro className="h-4 w-4 text-indigo-400 shrink-0" />
          {comparator.cheapest === 'TEMPO' ? (
            <span className="text-sky-300">
              {t('tariffs.simTempoLabel')} · {t('tariffs.simBestChoice')} (−
              {comparator.bestSavingsVsBase.toFixed(2)} €)
            </span>
          ) : comparator.cheapest === 'HP_HC' ? (
            <span className="text-emerald-300">
              {t('tariffs.simSavingsHpHc', { diff: comparator.bestSavingsVsBase.toFixed(2) })}
            </span>
          ) : (
            <span className="text-indigo-200">
              {t('tariffs.simSavingsBase', {
                diff: Math.max(
                  0,
                  Math.min(comparator.hpHcCost, comparator.tempoCost) - comparator.baseCost
                ).toFixed(2),
              })}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
