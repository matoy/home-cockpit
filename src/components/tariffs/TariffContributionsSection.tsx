'use client';

import { Receipt, Trash2 } from 'lucide-react';
import {
  kwhHtToTtc,
  subscriptionHtToTtc,
  subscriptionTtcToHt,
  type summarizeTariffContributions,
} from '@/lib/tariff-engine';
import { useI18n } from '../I18nProvider';
import {
  parseNonNeg,
  type TariffFormContributionRow,
  type TariffFormState,
} from './tariff-form-types';

interface TariffContributionsSectionProps {
  form: TariffFormState;
  setForm: (next: TariffFormState) => void;
  formVatRate: number;
  formSubVatRate: number;
  formContribSummary: ReturnType<typeof summarizeTariffContributions>;
  addContributionRow: (preset: 'accise' | 'cta' | 'custom') => void;
  formatContribEquivHint: (row: TariffFormContributionRow) => string;
}

export function TariffContributionsSection({
  form,
  setForm,
  formVatRate,
  formSubVatRate,
  formContribSummary,
  addContributionRow,
  formatContribEquivHint,
}: TariffContributionsSectionProps) {
  const { t } = useI18n();

  const energyTtc = (raw: string) => {
    const v = parseNonNeg(raw, 0);
    return form.inputTaxMode === 'HT' ? kwhHtToTtc(v, formVatRate) : v;
  };
  const subVal = parseNonNeg(form.monthlySubscriptionEur, 0);
  const subHt =
    form.inputTaxMode === 'HT' ? subVal : subscriptionTtcToHt(subVal, formSubVatRate);
  const subTtc =
    form.inputTaxMode === 'HT' ? subscriptionHtToTtc(subVal, formSubVatRate) : subVal;
  const fixedAllInHt = subHt + formContribSummary.monthlyHtEur;
  const fixedAllInTtc = subTtc + formContribSummary.monthlyTtcEur;

  const kwhRecap =
    form.mode === 'BASE'
      ? `${(energyTtc(form.baseRateEur) + formContribSummary.perKwhTtcEur).toFixed(4)} €/kWh ${t('tariffs.ttcShort')}`
      : form.mode === 'HP_HC'
        ? `${t('tariffs.hpShort')} ${(energyTtc(form.hpRateEur) + formContribSummary.perKwhTtcEur).toFixed(4)} € · ${t('tariffs.hcShort')} ${(energyTtc(form.hcRateEur) + formContribSummary.perKwhTtcEur).toFixed(4)} € ${t('tariffs.ttcShort')}`
        : `${t('tariffs.tempoRatesSummary', {
            bHp: (energyTtc(form.blueHpRateEur) + formContribSummary.perKwhTtcEur).toFixed(4),
            bHc: (energyTtc(form.blueHcRateEur) + formContribSummary.perKwhTtcEur).toFixed(4),
            wHp: (energyTtc(form.whiteHpRateEur) + formContribSummary.perKwhTtcEur).toFixed(4),
            wHc: (energyTtc(form.whiteHcRateEur) + formContribSummary.perKwhTtcEur).toFixed(4),
            rHp: (energyTtc(form.redHpRateEur) + formContribSummary.perKwhTtcEur).toFixed(4),
            rHc: (energyTtc(form.redHcRateEur) + formContribSummary.perKwhTtcEur).toFixed(4),
          })} (${t('tariffs.ttcShort')})`;

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
            <Receipt className="h-3.5 w-3.5 text-amber-400" />
            {t('tariffs.contributionsTitle')}
          </div>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {t('tariffs.contributionsDesc')}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => addContributionRow('accise')}
            className="rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 px-2.5 py-1 text-[11px] font-medium text-amber-200 transition"
          >
            {t('tariffs.addAccisePreset')}
          </button>
          <button
            type="button"
            onClick={() => addContributionRow('cta')}
            className="rounded-lg border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 px-2.5 py-1 text-[11px] font-medium text-sky-200 transition"
          >
            {t('tariffs.addCtaPreset')}
          </button>
          <button
            type="button"
            onClick={() => addContributionRow('custom')}
            className="rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition"
          >
            {t('tariffs.addCustomContrib')}
          </button>
        </div>
      </div>

      {form.contributions.length === 0 ? (
        <p className="text-xs text-slate-500 italic">{t('tariffs.contributionsEmpty')}</p>
      ) : (
        <div className="space-y-2.5">
          {form.contributions.map((row, idx) => (
            <div
              key={row.id}
              className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-start rounded-xl border border-slate-800 bg-slate-900/60 p-3"
            >
              <div className="sm:col-span-4">
                <label className="block text-[10.5px] text-slate-400 mb-1">
                  {t('tariffs.contribNameLabel')}
                </label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  placeholder={t('tariffs.contribNamePlaceholder')}
                  value={row.name}
                  onChange={(e) => {
                    const next = [...form.contributions];
                    next[idx] = { ...row, name: e.target.value };
                    setForm({ ...form, contributions: next });
                  }}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-[10.5px] text-slate-400 mb-1">
                  {t('tariffs.contribKindLabel')}
                </label>
                <select
                  value={row.kind}
                  onChange={(e) => {
                    const nextKind = e.target.value === 'monthly' ? 'monthly' : 'per_kwh';
                    const next = [...form.contributions];
                    next[idx] = { ...row, kind: nextKind };
                    setForm({ ...form, contributions: next });
                  }}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
                >
                  <option value="per_kwh">{t('tariffs.contribKindPerKwh')}</option>
                  <option value="monthly">{t('tariffs.contribKindMonthly')}</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[10.5px] text-slate-400 mb-1">
                  {t('tariffs.contribAmountLabel')} ({form.inputTaxMode})
                </label>
                <input
                  type="number"
                  step={row.kind === 'monthly' ? '0.01' : '0.00001'}
                  min="0"
                  max="500"
                  required
                  value={row.amountEur}
                  onChange={(e) => {
                    const next = [...form.contributions];
                    next[idx] = { ...row, amountEur: e.target.value };
                    setForm({ ...form, contributions: next });
                  }}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-white focus:border-indigo-500 focus:outline-none"
                />
                <p className="mt-0.5 text-[10px] font-mono text-slate-400">
                  {formatContribEquivHint(row)}
                </p>
              </div>

              <div className="sm:col-span-2">
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="block text-[10.5px] text-slate-400">
                    {t('tariffs.contribVatLabel')}
                  </label>
                  <div className="flex gap-1">
                    {(['20', '5.5', '0'] as const).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          const next = [...form.contributions];
                          next[idx] = { ...row, vatRatePct: preset };
                          setForm({ ...form, contributions: next });
                        }}
                        className={`rounded px-1 py-0.2 text-[9px] font-mono border transition ${
                          row.vatRatePct === preset
                            ? 'border-indigo-500/60 bg-indigo-500/20 text-indigo-200'
                            : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-white'
                        }`}
                      >
                        {preset}%
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="100"
                  value={row.vatRatePct}
                  onChange={(e) => {
                    const next = [...form.contributions];
                    next[idx] = { ...row, vatRatePct: e.target.value };
                    setForm({ ...form, contributions: next });
                  }}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-1 flex sm:justify-end sm:pt-5">
                <button
                  type="button"
                  onClick={() =>
                    setForm({
                      ...form,
                      contributions: form.contributions.filter((_, i) => i !== idx),
                    })
                  }
                  title={t('tariffs.contribDelete')}
                  className="rounded-lg p-1.5 text-rose-400 hover:bg-rose-500/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Récapitulatif en direct tout compris */}
      <div className="rounded-xl border border-indigo-500/25 bg-indigo-500/10 px-3.5 py-2.5 text-[11px] flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-indigo-200">
          {t('tariffs.allInRecapTitle')}
        </span>
        <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-slate-200">
          <span>
            <span className="text-slate-400">{t('tariffs.allInKwhLabel')} </span>
            {kwhRecap}
          </span>
          <span>
            <span className="text-slate-400">{t('tariffs.allInMonthlyFixedLabel')} </span>
            {fixedAllInTtc.toFixed(2)} {t('common.perMonth')} {t('tariffs.ttcShort')} ({fixedAllInHt.toFixed(2)} € {t('tariffs.htShort')})
          </span>
        </div>
      </div>
    </div>
  );
}
