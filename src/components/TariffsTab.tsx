'use client';

import { useMemo, useState, type FormEvent } from 'react';
import {
  Plus,
  Trash2,
  Clock,
  Check,
  X,
} from 'lucide-react';
import {
  contributionHtToTtc,
  contributionTtcToHt,
  DEFAULT_SUBSCRIPTION_VAT_RATE_PCT,
  DEFAULT_TEMPO_CONFIG,
  DEFAULT_VAT_RATE_PCT,
  isTimeInHcSlot,
  kwhHtToTtc,
  kwhTtcToHt,
  simulateContracts,
  subscriptionHtToTtc,
  subscriptionTtcToHt,
  summarizeTariffContributions,
} from '@/lib/tariff-engine';
import { useI18n } from './I18nProvider';
import { TariffContributionsSection } from './tariffs/TariffContributionsSection';
import { TariffTimelineAndComparator } from './tariffs/TariffTimelineAndComparator';
import {
  buildFormFromTariff,
  emptyForm,
  formatContribAmount,
  makeContribId,
  parseNonNeg,
  type TariffFormContributionRow,
  type TariffFormState,
} from './tariffs/tariff-form-types';
import type {
  DashboardPayload,
  HcSlot,
  TariffContribution,
  TariffContributionKind,
  TariffPeriodRecord,
} from '@/types';

interface TariffsTabProps {
  data: DashboardPayload;
  onRefresh: () => Promise<void>;
}

export function TariffsTab({ data, onRefresh }: TariffsTabProps) {
  const { t } = useI18n();
  const hcPresets: Array<{ label: string; slots: HcSlot[] }> = [
    { label: t('tariffs.presetClassic'), slots: [{ start: '22:00', end: '06:00' }] },
    { label: t('tariffs.presetLate'), slots: [{ start: '23:00', end: '07:00' }] },
    {
      label: t('tariffs.presetMidday'),
      slots: [
        { start: '12:30', end: '14:30' },
        { start: '01:30', end: '07:30' },
      ],
    },
  ];
  const [form, setForm] = useState<TariffFormState>(emptyForm);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sortedTariffs = useMemo(
    () => [...data.tariffs].sort((a, b) => b.startDate.localeCompare(a.startDate)),
    [data.tariffs]
  );

  const activeTariff = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    return (
      data.tariffs.find((t) => t.startDate <= today && (!t.endDate || t.endDate >= today)) ??
      sortedTariffs[0] ??
      null
    );
  }, [data.tariffs, sortedTariffs]);

  // Comparateur instantané Base vs HP/HC vs EDF Tempo sur la consommation de la période
  const comparator = useMemo(() => {
    const totalKwh = data.kpis.periodEnergyKwh;
    const baseRate = activeTariff?.baseRateEur ?? 0.2016;
    const hpRate = activeTariff?.hpRateEur ?? 0.2146;
    const hcRate = activeTariff?.hcRateEur ?? 0.1696;
    const slots = activeTariff?.hcSlots?.length ? activeTariff.hcSlots : [{ start: '22:00', end: '06:00' }];

    let hcKwh = 0;
    let hpKwh = 0;
    let exactFromBuckets = false;

    const hasHourlyBuckets = data.timeSeries.some((pt) => pt.bucket.includes('T'));
    if (hasHourlyBuckets && data.timeSeries.length > 0) {
      exactFromBuckets = true;
      for (const pt of data.timeSeries) {
        const timePart = pt.bucket.includes('T') ? pt.bucket.split('T')[1].slice(0, 5) : null;
        if (timePart && slots.some((s) => isTimeInHcSlot(timePart, s))) {
          hcKwh += pt.totalEnergyKwh;
        } else {
          hpKwh += pt.totalEnergyKwh;
        }
      }
    } else {
      hcKwh = totalKwh * 0.35;
      hpKwh = totalKwh * 0.65;
    }

    const perKwhContribTtc = summarizeTariffContributions(activeTariff?.contributions).perKwhTtcEur;
    const fixedPeriodTtc =
      data.kpis.subscriptionCostEur + (data.kpis.fixedContributionsCostEur ?? 0);

    const sim = simulateContracts({
      totalKwh,
      hpKwh,
      hcKwh,
      baseRate,
      hpRate,
      hcRate,
      tempoConfig: activeTariff?.tempoConfig ?? DEFAULT_TEMPO_CONFIG,
      perKwhContributionsTtc: perKwhContribTtc,
      fixedPeriodTtc,
    });

    return {
      totalKwh,
      hcKwh,
      hpKwh,
      hcPct: totalKwh > 0 ? (hcKwh / totalKwh) * 100 : 0,
      baseRate: baseRate + perKwhContribTtc,
      hpRate: hpRate + perKwhContribTtc,
      hcRate: hcRate + perKwhContribTtc,
      perKwhContribTtc,
      fixedPeriodTtc,
      ...sim,
      exactFromBuckets,
    };
  }, [
    data.kpis.periodEnergyKwh,
    data.kpis.subscriptionCostEur,
    data.kpis.fixedContributionsCostEur,
    data.timeSeries,
    activeTariff,
  ]);

  function startEdit(item: TariffPeriodRecord) {
    setForm(
      buildFormFromTariff(item, {
        id: item.id,
        label: item.label,
        startDate: item.startDate,
        endDate: item.endDate ?? '',
      })
    );
    setShowForm(true);
    setError(null);
  }

  function startDuplicate(item: TariffPeriodRecord) {
    const today = new Date().toISOString().slice(0, 10);
    setForm(
      buildFormFromTariff(item, {
        id: null,
        label: `${item.label} (${t('tariffs.copySuffix')})`,
        startDate: today,
        endDate: '',
        freshContribIds: true,
      })
    );
    setShowForm(true);
    setError(null);
  }

  function startNew() {
    const base = emptyForm();
    if (activeTariff) {
      base.vatRatePct = String(activeTariff.vatRatePct ?? DEFAULT_VAT_RATE_PCT);
      base.subscriptionVatRatePct = String(
        activeTariff.subscriptionVatRatePct ?? DEFAULT_SUBSCRIPTION_VAT_RATE_PCT
      );
      base.contributions = (activeTariff.contributions ?? []).map((c) => ({
        id: makeContribId(),
        name: c.name,
        kind: c.kind,
        amountEur: formatContribAmount(c.amountHtEur, c.kind),
        vatRatePct: String(c.vatRatePct ?? DEFAULT_VAT_RATE_PCT),
      }));
    }
    setForm(base);
    setShowForm(true);
    setError(null);
  }


  const formVatRate = parseNonNeg(form.vatRatePct, DEFAULT_VAT_RATE_PCT);
  const formSubVatRate = parseNonNeg(
    form.subscriptionVatRatePct,
    DEFAULT_SUBSCRIPTION_VAT_RATE_PCT
  );

  const formContributionsHt: TariffContribution[] = form.contributions.map((row, idx) => {
    const vat = parseNonNeg(row.vatRatePct, DEFAULT_VAT_RATE_PCT);
    const rawVal = parseNonNeg(row.amountEur, 0);
    const amountHtEur =
      form.inputTaxMode === 'HT' ? rawVal : contributionTtcToHt(rawVal, vat);
    return {
      id: row.id || `contrib_${idx + 1}`,
      name: row.name,
      kind: row.kind,
      amountHtEur,
      vatRatePct: vat,
    };
  });
  const formContribSummary = summarizeTariffContributions(formContributionsHt);

  function handleTaxModeChange(nextMode: 'HT' | 'TTC') {
    if (nextMode === form.inputTaxMode) return;
    const convertKwh = (raw: string): string => {
      const val = Number(raw);
      if (!Number.isFinite(val) || val < 0) return raw;
      const converted =
        nextMode === 'TTC'
          ? kwhHtToTtc(val, formVatRate)
          : kwhTtcToHt(val, formVatRate);
      return converted.toFixed(4);
    };
    const subVal = Number(form.monthlySubscriptionEur);
    const convertedSub =
      Number.isFinite(subVal) && subVal >= 0
        ? (nextMode === 'TTC'
            ? subscriptionHtToTtc(subVal, formSubVatRate)
            : subscriptionTtcToHt(subVal, formSubVatRate)
          ).toFixed(2)
        : form.monthlySubscriptionEur;

    const convertedContribs = form.contributions.map((row) => {
      const val = Number(row.amountEur);
      if (!Number.isFinite(val) || val < 0) return row;
      const rowVat = parseNonNeg(row.vatRatePct, DEFAULT_VAT_RATE_PCT);
      const nextAmount =
        nextMode === 'TTC'
          ? contributionHtToTtc(val, rowVat)
          : contributionTtcToHt(val, rowVat);
      return { ...row, amountEur: formatContribAmount(nextAmount, row.kind) };
    });

    setForm({
      ...form,
      inputTaxMode: nextMode,
      baseRateEur: convertKwh(form.baseRateEur),
      hpRateEur: convertKwh(form.hpRateEur),
      hcRateEur: convertKwh(form.hcRateEur),
      blueHpRateEur: convertKwh(form.blueHpRateEur),
      blueHcRateEur: convertKwh(form.blueHcRateEur),
      whiteHpRateEur: convertKwh(form.whiteHpRateEur),
      whiteHcRateEur: convertKwh(form.whiteHcRateEur),
      redHpRateEur: convertKwh(form.redHpRateEur),
      redHcRateEur: convertKwh(form.redHcRateEur),
      monthlySubscriptionEur: convertedSub,
      contributions: convertedContribs,
    });
  }

  function addContributionRow(preset: 'accise' | 'cta' | 'custom') {
    const uid = makeContribId();
    const formatPresetAmount = (htVal: number, vat: number, kind: TariffContributionKind) => {
      return form.inputTaxMode === 'HT'
        ? formatContribAmount(htVal, kind)
        : formatContribAmount(contributionHtToTtc(htVal, vat), kind);
    };

    const nextRow: TariffFormContributionRow =
      preset === 'accise'
        ? {
            id: uid,
            name: t('tariffs.contribAcciseDefaultName'),
            kind: 'per_kwh',
            amountEur: formatPresetAmount(0.02998, 20, 'per_kwh'),
            vatRatePct: '20',
          }
        : preset === 'cta'
          ? {
              id: uid,
              name: t('tariffs.contribCtaDefaultName'),
              kind: 'monthly',
              amountEur: formatPresetAmount(3.45, 20, 'monthly'),
              vatRatePct: '20',
            }
          : {
              id: uid,
              name: '',
              kind: 'per_kwh',
              amountEur: '0.0000',
              vatRatePct: '20',
            };

    setForm({ ...form, contributions: [...form.contributions, nextRow] });
  }

  function formatKwhEquivHint(raw: string): string {
    const val = parseNonNeg(raw, 0);
    if (form.inputTaxMode === 'HT') {
      return t('tariffs.equivTtcKwh', {
        value: kwhHtToTtc(val, formVatRate).toFixed(4),
      });
    }
    return t('tariffs.equivHtKwh', {
      value: kwhTtcToHt(val, formVatRate).toFixed(4),
    });
  }

  function formatSubEquivHint(raw: string): string {
    const val = parseNonNeg(raw, 0);
    if (form.inputTaxMode === 'HT') {
      return t('tariffs.equivTtcMonth', {
        value: subscriptionHtToTtc(val, formSubVatRate).toFixed(2),
      });
    }
    return t('tariffs.equivHtMonth', {
      value: subscriptionTtcToHt(val, formSubVatRate).toFixed(2),
    });
  }

  function formatContribEquivHint(row: TariffFormContributionRow): string {
    const val = parseNonNeg(row.amountEur, 0);
    const vat = parseNonNeg(row.vatRatePct, DEFAULT_VAT_RATE_PCT);
    if (form.inputTaxMode === 'HT') {
      const converted = formatContribAmount(contributionHtToTtc(val, vat), row.kind);
      return row.kind === 'monthly'
        ? t('tariffs.equivTtcMonth', { value: converted })
        : t('tariffs.equivTtcKwh', { value: converted });
    }
    const converted = formatContribAmount(contributionTtcToHt(val, vat), row.kind);
    return row.kind === 'monthly'
      ? t('tariffs.equivHtMonth', { value: converted })
      : t('tariffs.equivHtKwh', { value: converted });
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);

    const toTtcRate = (raw: string, fallbackTtc?: number): number | null => {
      const val = Number(raw);
      if (!Number.isFinite(val) || val < 0) return fallbackTtc ?? null;
      return form.inputTaxMode === 'HT' ? kwhHtToTtc(val, formVatRate) : val;
    };

    const rawSub = Number(form.monthlySubscriptionEur);
    const storedSub =
      Number.isFinite(rawSub) && rawSub >= 0
        ? form.inputTaxMode === 'HT'
          ? subscriptionHtToTtc(rawSub, formSubVatRate)
          : rawSub
        : 0;

    const cleanedContributions: TariffContribution[] = form.contributions
      .map((row, idx) => {
        const name = row.name.trim();
        const vat = parseNonNeg(row.vatRatePct, DEFAULT_VAT_RATE_PCT);
        const rawAmount = parseNonNeg(row.amountEur, 0);
        const amountHtEur =
          form.inputTaxMode === 'HT' ? rawAmount : contributionTtcToHt(rawAmount, vat);
        return {
          id: row.id || `contrib_${idx + 1}`,
          name,
          kind: row.kind,
          amountHtEur: Math.round(amountHtEur * 1_000_000) / 1_000_000,
          vatRatePct: Math.min(100, Math.max(0, vat)),
        };
      })
      .filter((c) => c.name.length > 0);

    const payload = {
      id: form.id ?? undefined,
      label: form.label.trim(),
      startDate: form.startDate,
      endDate: form.endDate.trim() || null,
      mode: form.mode,
      baseRateEur: toTtcRate(form.baseRateEur),
      hpRateEur: toTtcRate(form.hpRateEur),
      hcRateEur: toTtcRate(form.hcRateEur),
      hcSlots: form.mode === 'HP_HC' || form.mode === 'TEMPO' ? form.hcSlots : [],
      tempoConfig:
        form.mode === 'TEMPO'
          ? {
              blueHpRateEur: toTtcRate(form.blueHpRateEur, DEFAULT_TEMPO_CONFIG.blueHpRateEur)!,
              blueHcRateEur: toTtcRate(form.blueHcRateEur, DEFAULT_TEMPO_CONFIG.blueHcRateEur)!,
              whiteHpRateEur: toTtcRate(form.whiteHpRateEur, DEFAULT_TEMPO_CONFIG.whiteHpRateEur)!,
              whiteHcRateEur: toTtcRate(form.whiteHcRateEur, DEFAULT_TEMPO_CONFIG.whiteHcRateEur)!,
              redHpRateEur: toTtcRate(form.redHpRateEur, DEFAULT_TEMPO_CONFIG.redHpRateEur)!,
              redHcRateEur: toTtcRate(form.redHcRateEur, DEFAULT_TEMPO_CONFIG.redHcRateEur)!,
            }
          : null,
      monthlySubscriptionEur: Math.round(storedSub * 100) / 100,
      vatRatePct: formVatRate,
      subscriptionVatRatePct: formSubVatRate,
      exciseRateEur: 0,
      contributions: cleanedContributions,
    };

    try {
      const res = await fetch('/api/tariffs', {
        method: form.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || t('tariffs.saveError'));
      }
      setShowForm(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('tariffs.unknownError'));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: number) {
    try {
      await fetch(`/api/tariffs?id=${id}`, { method: 'DELETE' });
      await onRefresh();
    } catch {
      // ignore
    }
  }

  return (
    <div className="space-y-6">
      {/* En-tête + bouton d'ajout */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <div>
          <h2 className="text-base font-semibold text-white">
            {t('tariffs.title')}
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            {t('tariffs.subtitle')}
          </p>
        </div>

        <button
          onClick={startNew}
          className="flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs font-medium text-white transition"
        >
          <Plus className="h-4 w-4" />
          {t('tariffs.newBtn')}
        </button>
      </div>

      {/* Formulaire ajout / édition */}
      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-indigo-500/40 bg-slate-900/90 p-6 space-y-5"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">
              {form.id ? t('tariffs.editTitle') : t('tariffs.addTitle')}
            </h3>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {t('tariffs.nameLabel')}
              </label>
              <input
                type="text"
                required
                placeholder={t('tariffs.namePlaceholder')}
                value={form.label}
                onChange={(e) => setForm({ ...form, label: e.target.value })}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {t('tariffs.startLabel')}
              </label>
              <input
                type="date"
                required
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {t('tariffs.endLabel')}
              </label>
              <input
                type="date"
                value={form.endDate}
                onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Sélecteur visuel Base vs HP/HC vs EDF Tempo */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-2">
              {t('tariffs.optionLabel')}
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => setForm({ ...form, mode: 'BASE' })}
                className={`rounded-xl border p-3.5 text-left transition ${form.mode === 'BASE'
                    ? 'border-indigo-500 bg-indigo-500/15 text-white'
                    : 'border-slate-700 bg-slate-950/60 text-slate-400 hover:border-slate-600'
                  }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">{t('tariffs.optionBaseTitle')}</span>
                  {form.mode === 'BASE' && <Check className="h-4 w-4 text-indigo-400" />}
                </div>
                <p className="mt-1 text-[11px] opacity-80">
                  {t('tariffs.optionBaseDesc')}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setForm({ ...form, mode: 'HP_HC' })}
                className={`rounded-xl border p-3.5 text-left transition ${form.mode === 'HP_HC'
                    ? 'border-emerald-500 bg-emerald-500/15 text-white'
                    : 'border-slate-700 bg-slate-950/60 text-slate-400 hover:border-slate-600'
                  }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">{t('tariffs.optionHpHcTitle')}</span>
                  {form.mode === 'HP_HC' && <Check className="h-4 w-4 text-emerald-400" />}
                </div>
                <p className="mt-1 text-[11px] opacity-80">
                  {t('tariffs.optionHpHcDesc')}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setForm({ ...form, mode: 'TEMPO' })}
                className={`rounded-xl border p-3.5 text-left transition ${form.mode === 'TEMPO'
                    ? 'border-sky-500 bg-sky-500/15 text-white'
                    : 'border-slate-700 bg-slate-950/60 text-slate-400 hover:border-slate-600'
                  }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">{t('tariffs.optionTempoTitle')}</span>
                  {form.mode === 'TEMPO' && <Check className="h-4 w-4 text-sky-400" />}
                </div>
                <p className="mt-1 text-[11px] opacity-80">
                  {t('tariffs.optionTempoDesc')}
                </p>
              </button>
            </div>
          </div>

          {/* Paramètres fiscaux & mode de saisie HT / TTC */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-start">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  {t('tariffs.inputModeLabel')}
                </label>
                <div className="grid grid-cols-2 rounded-xl border border-slate-700 bg-slate-900 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => handleTaxModeChange('HT')}
                    className={`rounded-lg px-3 py-1.5 font-medium transition ${
                      form.inputTaxMode === 'HT'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {t('tariffs.inputModeHt')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTaxModeChange('TTC')}
                    className={`rounded-lg px-3 py-1.5 font-medium transition ${
                      form.inputTaxMode === 'TTC'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {t('tariffs.inputModeTtc')}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  {t('tariffs.vatRateLabel')}
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="100"
                  value={form.vatRatePct}
                  onChange={(e) => setForm({ ...form, vatRatePct: e.target.value })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white focus:border-indigo-500 focus:outline-none"
                />
                <p className="mt-1 text-[10.5px] text-slate-500">{t('tariffs.energyOnlyNote')}</p>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="block text-xs font-medium text-slate-300">
                    {t('tariffs.subVatRateLabel')}
                  </label>
                  <div className="flex gap-1">
                    {(['20', '5.5'] as const).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setForm({ ...form, subscriptionVatRatePct: preset })}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-mono border transition ${
                          form.subscriptionVatRatePct === preset
                            ? 'border-indigo-500/60 bg-indigo-500/20 text-indigo-200'
                            : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-white'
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
                  value={form.subscriptionVatRatePct}
                  onChange={(e) => setForm({ ...form, subscriptionVatRatePct: e.target.value })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Prix du kWh selon le mode */}
          {form.mode === 'TEMPO' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-medium text-sky-300 mb-1.5">
                  {t('tariffs.tempoBlueHp')} ({form.inputTaxMode})
                </label>
                <input
                  type="number"
                  step="0.0001"
                  min="0"
                  required
                  value={form.blueHpRateEur}
                  onChange={(e) => setForm({ ...form, blueHpRateEur: e.target.value })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white focus:border-sky-500 focus:outline-none"
                />
                <p className="mt-1 text-[11px] font-mono text-slate-400">
                  {formatKwhEquivHint(form.blueHpRateEur)}
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-sky-200 mb-1.5">
                  {t('tariffs.tempoBlueHc')} ({form.inputTaxMode})
                </label>
                <input
                  type="number"
                  step="0.0001"
                  min="0"
                  required
                  value={form.blueHcRateEur}
                  onChange={(e) => setForm({ ...form, blueHcRateEur: e.target.value })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white focus:border-sky-500 focus:outline-none"
                />
                <p className="mt-1 text-[11px] font-mono text-slate-400">
                  {formatKwhEquivHint(form.blueHcRateEur)}
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-200 mb-1.5">
                  {t('tariffs.tempoWhiteHp')} ({form.inputTaxMode})
                </label>
                <input
                  type="number"
                  step="0.0001"
                  min="0"
                  required
                  value={form.whiteHpRateEur}
                  onChange={(e) => setForm({ ...form, whiteHpRateEur: e.target.value })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white focus:border-sky-500 focus:outline-none"
                />
                <p className="mt-1 text-[11px] font-mono text-slate-400">
                  {formatKwhEquivHint(form.whiteHpRateEur)}
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  {t('tariffs.tempoWhiteHc')} ({form.inputTaxMode})
                </label>
                <input
                  type="number"
                  step="0.0001"
                  min="0"
                  required
                  value={form.whiteHcRateEur}
                  onChange={(e) => setForm({ ...form, whiteHcRateEur: e.target.value })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white focus:border-sky-500 focus:outline-none"
                />
                <p className="mt-1 text-[11px] font-mono text-slate-400">
                  {formatKwhEquivHint(form.whiteHcRateEur)}
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-rose-300 mb-1.5">
                  {t('tariffs.tempoRedHp')} ({form.inputTaxMode})
                </label>
                <input
                  type="number"
                  step="0.0001"
                  min="0"
                  required
                  value={form.redHpRateEur}
                  onChange={(e) => setForm({ ...form, redHpRateEur: e.target.value })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white focus:border-rose-500 focus:outline-none"
                />
                <p className="mt-1 text-[11px] font-mono text-slate-400">
                  {formatKwhEquivHint(form.redHpRateEur)}
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-rose-200 mb-1.5">
                  {t('tariffs.tempoRedHc')} ({form.inputTaxMode})
                </label>
                <input
                  type="number"
                  step="0.0001"
                  min="0"
                  required
                  value={form.redHcRateEur}
                  onChange={(e) => setForm({ ...form, redHcRateEur: e.target.value })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white focus:border-rose-500 focus:outline-none"
                />
                <p className="mt-1 text-[11px] font-mono text-slate-400">
                  {formatKwhEquivHint(form.redHcRateEur)}
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  {t('tariffs.subLabel')} ({form.inputTaxMode})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.monthlySubscriptionEur}
                  onChange={(e) => setForm({ ...form, monthlySubscriptionEur: e.target.value })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white focus:border-indigo-500 focus:outline-none"
                />
                <p className="mt-1 text-[11px] font-mono text-slate-400">
                  {formatSubEquivHint(form.monthlySubscriptionEur)}
                </p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {form.mode === 'BASE' ? (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    {t('tariffs.baseRateLabel')} ({form.inputTaxMode})
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    min="0"
                    required
                    value={form.baseRateEur}
                    onChange={(e) => setForm({ ...form, baseRateEur: e.target.value })}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white focus:border-indigo-500 focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] font-mono text-slate-400">
                    {formatKwhEquivHint(form.baseRateEur)}
                  </p>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-medium text-amber-300 mb-1.5">
                      {t('tariffs.hpRateLabel')} ({form.inputTaxMode})
                    </label>
                    <input
                      type="number"
                      step="0.0001"
                      min="0"
                      required
                      value={form.hpRateEur}
                      onChange={(e) => setForm({ ...form, hpRateEur: e.target.value })}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white focus:border-indigo-500 focus:outline-none"
                    />
                    <p className="mt-1 text-[11px] font-mono text-slate-400">
                      {formatKwhEquivHint(form.hpRateEur)}
                    </p>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-emerald-300 mb-1.5">
                      {t('tariffs.hcRateLabel')} ({form.inputTaxMode})
                    </label>
                    <input
                      type="number"
                      step="0.0001"
                      min="0"
                      required
                      value={form.hcRateEur}
                      onChange={(e) => setForm({ ...form, hcRateEur: e.target.value })}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white focus:border-indigo-500 focus:outline-none"
                    />
                    <p className="mt-1 text-[11px] font-mono text-slate-400">
                      {formatKwhEquivHint(form.hcRateEur)}
                    </p>
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  {t('tariffs.subLabel')} ({form.inputTaxMode})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.monthlySubscriptionEur}
                  onChange={(e) => setForm({ ...form, monthlySubscriptionEur: e.target.value })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white focus:border-indigo-500 focus:outline-none"
                />
                <p className="mt-1 text-[11px] font-mono text-slate-400">
                  {formatSubEquivHint(form.monthlySubscriptionEur)}
                </p>
              </div>
            </div>
          )}

          <TariffContributionsSection
            form={form}
            setForm={setForm}
            formVatRate={formVatRate}
            formSubVatRate={formSubVatRate}
            formContribSummary={formContribSummary}
            addContributionRow={addContributionRow}
            formatContribEquivHint={formatContribEquivHint}
          />

          {/* Éditeur de plages HC */}
          {(form.mode === 'HP_HC' || form.mode === 'TEMPO') && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-emerald-400" />
                  {t('tariffs.hcSlotsTitle')}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {hcPresets.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setForm({ ...form, hcSlots: preset.slots })}
                      className="rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2.5 py-1 text-[11px] text-slate-300"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                {form.hcSlots.map((slot, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <span className="text-xs text-slate-400">{t('tariffs.from')}</span>
                    <input
                      type="time"
                      value={slot.start}
                      onChange={(e) => {
                        const next = [...form.hcSlots];
                        next[idx] = { ...slot, start: e.target.value };
                        setForm({ ...form, hcSlots: next });
                      }}
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-white"
                    />
                    <span className="text-xs text-slate-400">{t('tariffs.to')}</span>
                    <input
                      type="time"
                      value={slot.end}
                      onChange={(e) => {
                        const next = [...form.hcSlots];
                        next[idx] = { ...slot, end: e.target.value };
                        setForm({ ...form, hcSlots: next });
                      }}
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-white"
                    />
                    {form.hcSlots.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setForm({
                            ...form,
                            hcSlots: form.hcSlots.filter((_, i) => i !== idx),
                          })
                        }
                        className="rounded-lg p-1.5 text-rose-400 hover:bg-rose-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setForm({
                      ...form,
                      hcSlots: [...form.hcSlots, { start: '12:30', end: '14:30' }],
                    })
                  }
                  className="text-xs text-indigo-400 hover:text-indigo-300 font-medium"
                >
                  {t('tariffs.addSlot')}
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-5 py-2 text-xs font-medium text-white"
            >
              {saving ? t('common.saving') : t('tariffs.saveBtn')}
            </button>
          </div>
        </form>
      )}

      <TariffTimelineAndComparator
        sortedTariffs={sortedTariffs}
        activeTariff={activeTariff}
        comparator={comparator}
        onDuplicate={startDuplicate}
        onEdit={startEdit}
        onDelete={handleDelete}
      />
    </div>
  );
}
