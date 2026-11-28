import type {
  ContributionCostBreakdownItem,
  EnergyMode,
  EnergySource,
  HcSlot,
  TariffContribution,
  TariffPeriodRecord,
  TempoConfig,
  TempoDayColor,
} from '@/types';

export const DEFAULT_VAT_RATE_PCT = 20;
export const DEFAULT_SUBSCRIPTION_VAT_RATE_PCT = 20;
export const DEFAULT_EXCISE_RATE_EUR = 0;

function roundTax6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/**
 * Convertit un prix HT (contribution/taxe) en TTC selon la formule : HT × (1 + TVA/100).
 */
export function contributionHtToTtc(
  amountHtEur: number,
  vatRatePct: number = DEFAULT_VAT_RATE_PCT
): number {
  if (!Number.isFinite(amountHtEur) || amountHtEur < 0) return 0;
  const safeVat = Number.isFinite(vatRatePct) && vatRatePct >= 0 ? vatRatePct : DEFAULT_VAT_RATE_PCT;
  return roundTax6(amountHtEur * (1 + safeVat / 100));
}

/**
 * Convertit un montant TTC (contribution/taxe) en HT : TTC / (1 + TVA/100).
 */
export function contributionTtcToHt(
  amountTtcEur: number,
  vatRatePct: number = DEFAULT_VAT_RATE_PCT
): number {
  if (!Number.isFinite(amountTtcEur) || amountTtcEur < 0) return 0;
  const safeVat = Number.isFinite(vatRatePct) && vatRatePct >= 0 ? vatRatePct : DEFAULT_VAT_RATE_PCT;
  return roundTax6(amountTtcEur / (1 + safeVat / 100));
}

/**
 * Nettoie et normalise un tableau brut de contributions & taxes.
 */
export function sanitizeTariffContributions(raw: unknown): TariffContribution[] {
  if (!Array.isArray(raw)) return [];
  const result: TariffContribution[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 80) : '';
    if (!name) continue;
    const kind = rec.kind === 'monthly' ? 'monthly' : rec.kind === 'per_kwh' ? 'per_kwh' : null;
    if (!kind) continue;
    const amountHtEur =
      typeof rec.amountHtEur === 'number' && Number.isFinite(rec.amountHtEur) && rec.amountHtEur >= 0
        ? Math.min(500, rec.amountHtEur)
        : 0;
    const vatRatePct =
      typeof rec.vatRatePct === 'number' &&
      Number.isFinite(rec.vatRatePct) &&
      rec.vatRatePct >= 0 &&
      rec.vatRatePct <= 100
        ? rec.vatRatePct
        : DEFAULT_VAT_RATE_PCT;
    const rawId = typeof rec.id === 'string' ? rec.id.trim().slice(0, 60) : '';
    result.push({
      id: rawId || `contrib_${i + 1}`,
      name,
      kind,
      amountHtEur: roundTax6(amountHtEur),
      vatRatePct,
    });
  }
  return result;
}

export interface TariffContributionsSummary {
  perKwhHtEur: number;
  perKwhTtcEur: number;
  perKwhVatEur: number;
  monthlyHtEur: number;
  monthlyTtcEur: number;
  monthlyVatEur: number;
}

/**
 * Agrège les contributions variables (€/kWh) et fixes (€/mois) en HT, TVA et TTC.
 */
export function summarizeTariffContributions(
  contributions?: TariffContribution[] | null
): TariffContributionsSummary {
  if (!contributions || contributions.length === 0) {
    return {
      perKwhHtEur: 0,
      perKwhTtcEur: 0,
      perKwhVatEur: 0,
      monthlyHtEur: 0,
      monthlyTtcEur: 0,
      monthlyVatEur: 0,
    };
  }

  let perKwhHt = 0;
  let perKwhTtc = 0;
  let monthlyHt = 0;
  let monthlyTtc = 0;

  for (const c of contributions) {
    if (!c || !Number.isFinite(c.amountHtEur) || c.amountHtEur < 0) continue;
    const vat = Number.isFinite(c.vatRatePct) && c.vatRatePct >= 0 ? c.vatRatePct : DEFAULT_VAT_RATE_PCT;
    const ttc = contributionHtToTtc(c.amountHtEur, vat);
    if (c.kind === 'monthly') {
      monthlyHt += c.amountHtEur;
      monthlyTtc += ttc;
    } else {
      perKwhHt += c.amountHtEur;
      perKwhTtc += ttc;
    }
  }

  return {
    perKwhHtEur: roundTax6(perKwhHt),
    perKwhTtcEur: roundTax6(perKwhTtc),
    perKwhVatEur: roundTax6(Math.max(0, perKwhTtc - perKwhHt)),
    monthlyHtEur: roundTax6(monthlyHt),
    monthlyTtcEur: roundTax6(monthlyTtc),
    monthlyVatEur: roundTax6(Math.max(0, monthlyTtc - monthlyHt)),
  };
}

/**
 * Convertit un prix du kWh HT en TTC selon la formule : (HT + accise) × (1 + TVA/100).
 */
export function kwhHtToTtc(
  htEur: number,
  vatRatePct: number = DEFAULT_VAT_RATE_PCT,
  exciseRateEur: number = DEFAULT_EXCISE_RATE_EUR
): number {
  if (!Number.isFinite(htEur) || htEur < 0) return 0;
  const safeVat = Number.isFinite(vatRatePct) && vatRatePct >= 0 ? vatRatePct : DEFAULT_VAT_RATE_PCT;
  const safeExcise = Number.isFinite(exciseRateEur) && exciseRateEur >= 0 ? exciseRateEur : 0;
  return roundTax6((htEur + safeExcise) * (1 + safeVat / 100));
}

/**
 * Convertit un prix du kWh TTC en HT : max(0, TTC / (1 + TVA/100) - accise).
 */
export function kwhTtcToHt(
  ttcEur: number,
  vatRatePct: number = DEFAULT_VAT_RATE_PCT,
  exciseRateEur: number = DEFAULT_EXCISE_RATE_EUR
): number {
  if (!Number.isFinite(ttcEur) || ttcEur < 0) return 0;
  const safeVat = Number.isFinite(vatRatePct) && vatRatePct >= 0 ? vatRatePct : DEFAULT_VAT_RATE_PCT;
  const safeExcise = Number.isFinite(exciseRateEur) && exciseRateEur >= 0 ? exciseRateEur : 0;
  return roundTax6(Math.max(0, ttcEur / (1 + safeVat / 100) - safeExcise));
}

/**
 * Convertit un abonnement mensuel HT en TTC : HT × (1 + TVA_abo/100).
 */
export function subscriptionHtToTtc(
  htEur: number,
  subscriptionVatRatePct: number = DEFAULT_SUBSCRIPTION_VAT_RATE_PCT
): number {
  if (!Number.isFinite(htEur) || htEur < 0) return 0;
  const safeVat =
    Number.isFinite(subscriptionVatRatePct) && subscriptionVatRatePct >= 0
      ? subscriptionVatRatePct
      : DEFAULT_SUBSCRIPTION_VAT_RATE_PCT;
  return roundTax6(htEur * (1 + safeVat / 100));
}

/**
 * Convertit un abonnement mensuel TTC en HT : TTC / (1 + TVA_abo/100).
 */
export function subscriptionTtcToHt(
  ttcEur: number,
  subscriptionVatRatePct: number = DEFAULT_SUBSCRIPTION_VAT_RATE_PCT
): number {
  if (!Number.isFinite(ttcEur) || ttcEur < 0) return 0;
  const safeVat =
    Number.isFinite(subscriptionVatRatePct) && subscriptionVatRatePct >= 0
      ? subscriptionVatRatePct
      : DEFAULT_SUBSCRIPTION_VAT_RATE_PCT;
  return roundTax6(ttcEur / (1 + safeVat / 100));
}

export const DEFAULT_TEMPO_CONFIG: TempoConfig = {
  blueHpRateEur: 0.1494,
  blueHcRateEur: 0.1232,
  whiteHpRateEur: 0.173,
  whiteHcRateEur: 0.1391,
  redHpRateEur: 0.6468,
  redHcRateEur: 0.146,
};

export function getTempoDayColor(
  dateStr: string,
  tempoConfig?: TempoConfig | null
): TempoDayColor {
  const override = tempoConfig?.dayColors?.[dateStr];
  if (override === 'BLUE' || override === 'WHITE' || override === 'RED') {
    return override;
  }
  return 'BLUE';
}

export interface HybridEnergyInput {
  energyMode: EnergyMode;
  powerW: number | null;
  currentAddEleKwh: number | null;
  previousAddEleKwh: number | null;
  previousSeenAt: Date | string | null;
  now: Date;
}

export interface HybridEnergyResult {
  energyKwh: number;
  source: EnergySource;
  deltaHours: number;
}

/**
 * Calcule l'énergie consommée sur l'intervalle (~30 min par défaut) selon le mode :
 * - 'hybrid' : utilise le compteur Tuya add_ele si pertinent, sinon intègre W × Δt
 * - 'add_ele' : privilégie add_ele avec repli sécurisé sur l'intégration si null
 * - 'integration' : calcule toujours (powerW / 1000) × Δt
 */
export function computeHybridEnergyKwh(input: HybridEnergyInput): HybridEnergyResult {
  const { energyMode, powerW, currentAddEleKwh, previousAddEleKwh, previousSeenAt, now } = input;

  let deltaHours = 0.5;
  if (previousSeenAt) {
    const prevMs = previousSeenAt instanceof Date ? previousSeenAt.getTime() : new Date(previousSeenAt).getTime();
    if (!Number.isNaN(prevMs)) {
      const rawHours = (now.getTime() - prevMs) / 3_600_000;
      deltaHours = Math.min(1.0, Math.max(0.05, rawHours));
    }
  }

  const integratedKwh = Math.max(0, ((powerW ?? 0) / 1000) * deltaHours);

  if (energyMode === 'integration') {
    return {
      energyKwh: roundKwh(integratedKwh),
      source: 'integration',
      deltaHours,
    };
  }

  if (currentAddEleKwh !== null && Number.isFinite(currentAddEleKwh)) {
    // Cas 1 : compteur cumulatif qui a progressé de façon cohérente sur l'intervalle
    if (
      previousAddEleKwh !== null &&
      Number.isFinite(previousAddEleKwh) &&
      currentAddEleKwh > previousAddEleKwh
    ) {
      const diff = currentAddEleKwh - previousAddEleKwh;
      if (diff <= 20) {
        return {
          energyKwh: roundKwh(diff),
          source: 'add_ele',
          deltaHours,
        };
      }
    }

    // Cas 2 : incrément direct non nul (ex: prise qui remonte le delta depuis le dernier reset)
    if (
      currentAddEleKwh > 0 &&
      currentAddEleKwh <= 10 &&
      currentAddEleKwh !== previousAddEleKwh &&
      (previousAddEleKwh === null || currentAddEleKwh < previousAddEleKwh)
    ) {
      return {
        energyKwh: roundKwh(currentAddEleKwh),
        source: 'add_ele',
        deltaHours,
      };
    }
  }

  return {
    energyKwh: roundKwh(integratedKwh),
    source: 'integration',
    deltaHours,
  };
}

function roundKwh(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

const parisPartsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function getParisDateAndTime(input: Date | string): { dateStr: string; timeStr: string } {
  const date = input instanceof Date ? input : new Date(input);
  const parts = parisPartsFormatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }
  const hour = map.hour === '24' ? '00' : map.hour;
  return {
    dateStr: `${map.year}-${map.month}-${map.day}`,
    timeStr: `${hour}:${map.minute}`,
  };
}

export function isTimeInHcSlot(timeStr: string, slot: HcSlot): boolean {
  const start = slot.start;
  const end = slot.end;
  if (!start || !end) return false;
  if (start === end) return false;

  if (start < end) {
    return timeStr >= start && timeStr < end;
  }
  // Plage à cheval sur minuit (ex: 22:00 -> 06:00)
  return timeStr >= start || timeStr < end;
}

export function findTariffForDate(
  dateStr: string,
  tariffPeriods: TariffPeriodRecord[]
): TariffPeriodRecord | null {
  if (tariffPeriods.length === 0) return null;

  const sorted = [...tariffPeriods].sort((a, b) => a.startDate.localeCompare(b.startDate));

  // Recherche exacte d'une période couvrant dateStr
  const matching = sorted.filter(
    (p) => p.startDate <= dateStr && (!p.endDate || p.endDate >= dateStr)
  );
  if (matching.length > 0) {
    return matching[matching.length - 1];
  }

  // Repli si date antérieure à la première période ou postérieure à une période fermée
  const prior = sorted.filter((p) => p.startDate <= dateStr);
  if (prior.length > 0) {
    return prior[prior.length - 1];
  }

  return sorted[0];
}

export interface ReadingCostResult {
  costEur: number;
  rateEur: number;
  energyCostEur: number;
  energyCostHtEur: number;
  variableContributionsCostEur: number;
  variableContributionsCostHtEur: number;
  periodType: 'BASE' | 'HP' | 'HC';
  tariffLabel: string;
  tariff: TariffPeriodRecord | null;
}

export function computeReadingCost(
  recordedAt: Date | string,
  energyKwh: number,
  tariffPeriods: TariffPeriodRecord[]
): ReadingCostResult {
  if (!energyKwh || energyKwh <= 0) {
    return {
      costEur: 0,
      rateEur: 0,
      energyCostEur: 0,
      energyCostHtEur: 0,
      variableContributionsCostEur: 0,
      variableContributionsCostHtEur: 0,
      periodType: 'BASE',
      tariffLabel: 'Aucun',
      tariff: null,
    };
  }

  const { dateStr, timeStr } = getParisDateAndTime(recordedAt);
  const tariff = findTariffForDate(dateStr, tariffPeriods);

  if (!tariff) {
    const fallbackRate = 0.2016;
    const energyCostEur = energyKwh * fallbackRate;
    return {
      costEur: energyCostEur,
      rateEur: fallbackRate,
      energyCostEur,
      energyCostHtEur: energyKwh * kwhTtcToHt(fallbackRate, DEFAULT_VAT_RATE_PCT),
      variableContributionsCostEur: 0,
      variableContributionsCostHtEur: 0,
      periodType: 'BASE',
      tariffLabel: 'Tarif par défaut',
      tariff: null,
    };
  }

  let periodType: 'BASE' | 'HP' | 'HC' = 'BASE';
  let energyRateEur = tariff.baseRateEur ?? tariff.hpRateEur ?? 0.2016;

  if (tariff.mode === 'TEMPO') {
    const slots = tariff.hcSlots?.length
      ? tariff.hcSlots
      : [{ start: '22:00', end: '06:00' }];
    const inHc = slots.some((slot) => isTimeInHcSlot(timeStr, slot));
    const tc: TempoConfig = { ...DEFAULT_TEMPO_CONFIG, ...(tariff.tempoConfig ?? {}) };
    const color = getTempoDayColor(dateStr, tc);
    periodType = inHc ? 'HC' : 'HP';
    energyRateEur =
      color === 'RED'
        ? inHc
          ? tc.redHcRateEur
          : tc.redHpRateEur
        : color === 'WHITE'
          ? inHc
            ? tc.whiteHcRateEur
            : tc.whiteHpRateEur
          : inHc
            ? tc.blueHcRateEur
            : tc.blueHpRateEur;
  } else if (tariff.mode === 'HP_HC') {
    const slots = tariff.hcSlots ?? [];
    const inHc = slots.some((slot) => isTimeInHcSlot(timeStr, slot));
    periodType = inHc ? 'HC' : 'HP';
    energyRateEur = inHc
      ? tariff.hcRateEur ?? tariff.baseRateEur ?? 0.16
      : tariff.hpRateEur ?? tariff.baseRateEur ?? 0.22;
  }

  const vatPct = tariff.vatRatePct ?? DEFAULT_VAT_RATE_PCT;
  const energyCostEur = energyKwh * energyRateEur;
  const energyCostHtEur = energyKwh * kwhTtcToHt(energyRateEur, vatPct);
  const contribSummary = summarizeTariffContributions(tariff.contributions);
  const variableContributionsCostEur = energyKwh * contribSummary.perKwhTtcEur;
  const variableContributionsCostHtEur = energyKwh * contribSummary.perKwhHtEur;

  return {
    costEur: energyCostEur + variableContributionsCostEur,
    rateEur: energyRateEur + contribSummary.perKwhTtcEur,
    energyCostEur,
    energyCostHtEur,
    variableContributionsCostEur,
    variableContributionsCostHtEur,
    periodType,
    tariffLabel: tariff.label,
    tariff,
  };
}

export function subtractOneDay(yyyyMmDd: string): string {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

export function addOneDay(yyyyMmDd: string): string {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + 1);
  return dt.toISOString().slice(0, 10);
}

function parisMidnightUtcMs(yyyyMmDd: string): number {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const utcMidnight = Date.UTC(y, m - 1, d, 0, 0, 0);
  const { timeStr } = getParisDateAndTime(new Date(utcMidnight));
  const offsetHours = Number(timeStr.slice(0, 2));
  const safeOffsetHours = Number.isFinite(offsetHours) && offsetHours <= 4 ? offsetHours : 1;
  return utcMidnight - safeOffsetHours * 3_600_000;
}

export interface ProratedFixedCostsResult {
  subscriptionCostEur: number;
  subscriptionCostHtEur: number;
  fixedContributionsCostEur: number;
  fixedContributionsCostHtEur: number;
  fixedContributionsBreakdown: ContributionCostBreakdownItem[];
}

/**
 * Proratise jour par jour l'abonnement mensuel et les contributions fixes (€/mois)
 * selon la période tarifaire active à chaque date de la plage [startMs, endMs] (Europe/Paris).
 */
export function computeProratedFixedCosts(params: {
  startMs: number;
  endMs: number;
  effectiveHours: number;
  tariffs: TariffPeriodRecord[];
}): ProratedFixedCostsResult {
  const { startMs, endMs, effectiveHours, tariffs } = params;
  if (tariffs.length === 0 || effectiveHours <= 0 || endMs < startMs) {
    return {
      subscriptionCostEur: 0,
      subscriptionCostHtEur: 0,
      fixedContributionsCostEur: 0,
      fixedContributionsCostHtEur: 0,
      fixedContributionsBreakdown: [],
    };
  }

  const totalMonthFactor = effectiveHours / 24 / 30.4375;
  const startDateStr = getParisDateAndTime(new Date(startMs)).dateStr;
  const endDateStr = getParisDateAndTime(new Date(endMs)).dateStr;

  const daySlices: Array<{ dateStr: string; ms: number }> = [];
  if (startDateStr === endDateStr) {
    daySlices.push({ dateStr: startDateStr, ms: Math.max(1, endMs - startMs) });
  } else {
    let curDate = startDateStr;
    let guard = 0;
    while (curDate <= endDateStr && guard < 2000) {
      const dayStart = parisMidnightUtcMs(curDate);
      const nextDate = addOneDay(curDate);
      const dayEnd = parisMidnightUtcMs(nextDate);
      const overlap = Math.max(0, Math.min(endMs, dayEnd) - Math.max(startMs, dayStart));
      if (overlap > 0) {
        daySlices.push({ dateStr: curDate, ms: overlap });
      }
      curDate = nextDate;
      guard++;
    }
    if (daySlices.length === 0) {
      daySlices.push({ dateStr: endDateStr, ms: 1 });
    }
  }

  const totalSliceMs = daySlices.reduce((sum, s) => sum + s.ms, 0) || 1;

  let subTtcAcc = 0;
  let subHtAcc = 0;
  let fixedTtcAcc = 0;
  let fixedHtAcc = 0;
  const fixedMap = new Map<
    string,
    { id: string; name: string; vatRatePct: number; costHtEur: number; costTtcEur: number }
  >();

  for (const slice of daySlices) {
    const tariff = findTariffForDate(slice.dateStr, tariffs);
    if (!tariff) continue;
    const factor = totalMonthFactor * (slice.ms / totalSliceMs);
    const subTtc = tariff.monthlySubscriptionEur ?? 0;
    const subVat = tariff.subscriptionVatRatePct ?? DEFAULT_SUBSCRIPTION_VAT_RATE_PCT;
    subTtcAcc += factor * subTtc;
    subHtAcc += factor * subscriptionTtcToHt(subTtc, subVat);

    if (tariff.contributions?.length) {
      for (const c of tariff.contributions) {
        if (c.kind !== 'monthly' || !Number.isFinite(c.amountHtEur) || c.amountHtEur <= 0) {
          continue;
        }
        const vatPct =
          Number.isFinite(c.vatRatePct) && c.vatRatePct >= 0 ? c.vatRatePct : DEFAULT_VAT_RATE_PCT;
        const htDelta = factor * c.amountHtEur;
        const ttcDelta = factor * contributionHtToTtc(c.amountHtEur, vatPct);
        fixedHtAcc += htDelta;
        fixedTtcAcc += ttcDelta;

        const key = `${c.name.trim().toLowerCase()}|${vatPct}`;
        const existing = fixedMap.get(key);
        if (existing) {
          existing.costHtEur += htDelta;
          existing.costTtcEur += ttcDelta;
        } else {
          fixedMap.set(key, {
            id: c.id,
            name: c.name,
            vatRatePct: vatPct,
            costHtEur: htDelta,
            costTtcEur: ttcDelta,
          });
        }
      }
    }
  }

  const round2 = (n: number) => Math.round(n * 100) / 100;
  return {
    subscriptionCostEur: round2(subTtcAcc),
    subscriptionCostHtEur: round2(subHtAcc),
    fixedContributionsCostEur: round2(fixedTtcAcc),
    fixedContributionsCostHtEur: round2(fixedHtAcc),
    fixedContributionsBreakdown: Array.from(fixedMap.values()).map((item) => ({
      id: item.id,
      name: item.name,
      kind: 'monthly',
      costHtEur: round2(item.costHtEur),
      costTtcEur: round2(item.costTtcEur),
      vatRatePct: item.vatRatePct,
    })),
  };
}

/**
 * Trie les périodes tarifaires chronologiquement et clôture automatiquement
 * une période ouverte (endDate === null) la veille du démarrage de la suivante.
 */
export function normalizeTariffTimeline<
  T extends { id?: number; startDate: string; endDate: string | null }
>(periods: T[]): T[] {
  const sorted = [...periods]
    .map((p) => ({ ...p }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));

  for (let i = 0; i < sorted.length - 1; i++) {
    const current = sorted[i];
    const next = sorted[i + 1];
    if (!current.endDate && next.startDate > current.startDate) {
      current.endDate = subtractOneDay(next.startDate);
    }
  }

  return sorted;
}

/**
 * Calcule le point de rosée approximatif (°C) via la formule de Magnus-Tetens.
 */
export function computeDewPointC(tempC: number | null, humidityPct: number | null): number | null {
  if (tempC === null || humidityPct === null || humidityPct <= 0) return null;
  const a = 17.27;
  const b = 237.7;
  const alpha = (a * tempC) / (b + tempC) + Math.log(Math.min(100, Math.max(1, humidityPct)) / 100);
  const dew = (b * alpha) / (a - alpha);
  return Math.round(dew * 10) / 10;
}

export interface ContractSimulationResult {
  baseCost: number;
  hpHcCost: number;
  tempoCost: number;
  weightedTempoHp: number;
  weightedTempoHc: number;
  cheapest: 'BASE' | 'HP_HC' | 'TEMPO';
  bestSavingsVsBase: number;
}

/**
 * Simule et compare le coût d'une consommation sur les options Base, HP/HC et EDF Tempo
 * (pondération annuelle officielle 300 jours Bleus, 43 Blancs, 22 Rouges).
 */
export function simulateContracts(params: {
  totalKwh: number;
  hpKwh: number;
  hcKwh: number;
  baseRate: number;
  hpRate: number;
  hcRate: number;
  tempoConfig?: TempoConfig | null;
  perKwhContributionsTtc?: number;
  fixedPeriodTtc?: number;
}): ContractSimulationResult {
  const {
    totalKwh,
    hpKwh,
    hcKwh,
    baseRate,
    hpRate,
    hcRate,
    tempoConfig,
    perKwhContributionsTtc = 0,
    fixedPeriodTtc = 0,
  } = params;
  const tc: TempoConfig = { ...DEFAULT_TEMPO_CONFIG, ...(tempoConfig ?? {}) };
  const safeContrib =
    Number.isFinite(perKwhContributionsTtc) && perKwhContributionsTtc >= 0
      ? perKwhContributionsTtc
      : 0;
  const safeFixed =
    Number.isFinite(fixedPeriodTtc) && fixedPeriodTtc >= 0 ? fixedPeriodTtc : 0;

  const weightedTempoHp =
    (300 * tc.blueHpRateEur + 43 * tc.whiteHpRateEur + 22 * tc.redHpRateEur) / 365 + safeContrib;
  const weightedTempoHc =
    (300 * tc.blueHcRateEur + 43 * tc.whiteHcRateEur + 22 * tc.redHcRateEur) / 365 + safeContrib;

  const baseCost = totalKwh * (baseRate + safeContrib) + safeFixed;
  const hpHcCost = hpKwh * (hpRate + safeContrib) + hcKwh * (hcRate + safeContrib) + safeFixed;
  const tempoCost = hpKwh * weightedTempoHp + hcKwh * weightedTempoHc + safeFixed;

  const minCost = Math.min(baseCost, hpHcCost, tempoCost);
  const cheapest: ContractSimulationResult['cheapest'] =
    tempoCost <= baseCost && tempoCost <= hpHcCost
      ? 'TEMPO'
      : hpHcCost <= baseCost
        ? 'HP_HC'
        : 'BASE';

  return {
    baseCost,
    hpHcCost,
    tempoCost,
    weightedTempoHp,
    weightedTempoHc,
    cheapest,
    bestSavingsVsBase: Math.max(0, baseCost - minCost),
  };
}
