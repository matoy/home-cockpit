import {
  DEFAULT_SUBSCRIPTION_VAT_RATE_PCT,
  DEFAULT_TEMPO_CONFIG,
  DEFAULT_VAT_RATE_PCT,
  kwhTtcToHt,
  subscriptionTtcToHt,
  type simulateContracts,
} from '@/lib/tariff-engine';
import type { HcSlot, TariffContributionKind, TariffMode, TariffPeriodRecord } from '@/types';

export interface TariffFormContributionRow {
  id: string;
  name: string;
  kind: TariffContributionKind;
  amountEur: string;
  vatRatePct: string;
}

export interface TariffFormState {
  id: number | null;
  label: string;
  startDate: string;
  endDate: string;
  mode: TariffMode;
  inputTaxMode: 'HT' | 'TTC';
  vatRatePct: string;
  subscriptionVatRatePct: string;
  baseRateEur: string;
  hpRateEur: string;
  hcRateEur: string;
  hcSlots: HcSlot[];
  blueHpRateEur: string;
  blueHcRateEur: string;
  whiteHpRateEur: string;
  whiteHcRateEur: string;
  redHpRateEur: string;
  redHcRateEur: string;
  monthlySubscriptionEur: string;
  contributions: TariffFormContributionRow[];
}

export type TariffComparatorData = ReturnType<typeof simulateContracts> & {
  totalKwh: number;
  hcKwh: number;
  hpKwh: number;
  hcPct: number;
  baseRate: number;
  hpRate: number;
  hcRate: number;
  perKwhContribTtc: number;
  fixedPeriodTtc: number;
  exactFromBuckets: boolean;
};

export function parseNonNeg(raw: string, fallback = 0): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

let nextContribSeq = 1;
export function makeContribId(): string {
  return `contrib_${nextContribSeq++}`;
}

export function formatContribAmount(val: number, kind: TariffContributionKind): string {
  return val.toFixed(kind === 'monthly' ? 2 : 5);
}

export function emptyForm(): TariffFormState {
  const today = new Date().toISOString().slice(0, 10);
  const toDefaultHt = (ttc: number) => kwhTtcToHt(ttc, DEFAULT_VAT_RATE_PCT).toFixed(4);
  return {
    id: null,
    label: '',
    startDate: today,
    endDate: '',
    mode: 'BASE',
    inputTaxMode: 'HT',
    vatRatePct: String(DEFAULT_VAT_RATE_PCT),
    subscriptionVatRatePct: String(DEFAULT_SUBSCRIPTION_VAT_RATE_PCT),
    baseRateEur: toDefaultHt(0.2016),
    hpRateEur: toDefaultHt(0.2146),
    hcRateEur: toDefaultHt(0.1696),
    hcSlots: [{ start: '22:00', end: '06:00' }],
    blueHpRateEur: toDefaultHt(DEFAULT_TEMPO_CONFIG.blueHpRateEur),
    blueHcRateEur: toDefaultHt(DEFAULT_TEMPO_CONFIG.blueHcRateEur),
    whiteHpRateEur: toDefaultHt(DEFAULT_TEMPO_CONFIG.whiteHpRateEur),
    whiteHcRateEur: toDefaultHt(DEFAULT_TEMPO_CONFIG.whiteHcRateEur),
    redHpRateEur: toDefaultHt(DEFAULT_TEMPO_CONFIG.redHpRateEur),
    redHcRateEur: toDefaultHt(DEFAULT_TEMPO_CONFIG.redHcRateEur),
    monthlySubscriptionEur: subscriptionTtcToHt(
      14.18,
      DEFAULT_SUBSCRIPTION_VAT_RATE_PCT
    ).toFixed(2),
    contributions: [],
  };
}

export function buildFormFromTariff(
  item: TariffPeriodRecord,
  overrides: {
    id: number | null;
    label: string;
    startDate: string;
    endDate: string;
    freshContribIds?: boolean;
  }
): TariffFormState {
  const tc = { ...DEFAULT_TEMPO_CONFIG, ...(item.tempoConfig ?? {}) };
  const vatPct = item.vatRatePct ?? DEFAULT_VAT_RATE_PCT;
  const subVatPct = item.subscriptionVatRatePct ?? DEFAULT_SUBSCRIPTION_VAT_RATE_PCT;
  const existingContribs: TariffFormContributionRow[] = (item.contributions ?? []).map((c, idx) => {
    const vat = c.vatRatePct ?? DEFAULT_VAT_RATE_PCT;
    return {
      id: overrides.freshContribIds ? makeContribId() : c.id || `contrib_${idx + 1}`,
      name: c.name,
      kind: c.kind,
      amountEur: formatContribAmount(c.amountHtEur, c.kind),
      vatRatePct: String(vat),
    };
  });
  return {
    id: overrides.id,
    label: overrides.label,
    startDate: overrides.startDate,
    endDate: overrides.endDate,
    mode: item.mode,
    inputTaxMode: 'HT',
    vatRatePct: String(vatPct),
    subscriptionVatRatePct: String(subVatPct),
    baseRateEur: kwhTtcToHt(item.baseRateEur ?? 0.2016, vatPct).toFixed(4),
    hpRateEur: kwhTtcToHt(item.hpRateEur ?? 0.2146, vatPct).toFixed(4),
    hcRateEur: kwhTtcToHt(item.hcRateEur ?? 0.1696, vatPct).toFixed(4),
    hcSlots: item.hcSlots?.length ? item.hcSlots : [{ start: '22:00', end: '06:00' }],
    blueHpRateEur: kwhTtcToHt(tc.blueHpRateEur, vatPct).toFixed(4),
    blueHcRateEur: kwhTtcToHt(tc.blueHcRateEur, vatPct).toFixed(4),
    whiteHpRateEur: kwhTtcToHt(tc.whiteHpRateEur, vatPct).toFixed(4),
    whiteHcRateEur: kwhTtcToHt(tc.whiteHcRateEur, vatPct).toFixed(4),
    redHpRateEur: kwhTtcToHt(tc.redHpRateEur, vatPct).toFixed(4),
    redHcRateEur: kwhTtcToHt(tc.redHcRateEur, vatPct).toFixed(4),
    monthlySubscriptionEur: subscriptionTtcToHt(
      item.monthlySubscriptionEur ?? 0,
      subVatPct
    ).toFixed(2),
    contributions: existingContribs,
  };
}
