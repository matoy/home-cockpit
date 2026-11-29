'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';
import {
  buildCalendarMonthGrid,
  buildLocalDate,
  computeQuickRangePreset,
  formatDurationBadge,
  toLocalYmd,
  type CustomRangePresetId,
} from '@/lib/date-range-utils';
import { useI18n } from './I18nProvider';

interface CustomRangePickerProps {
  initialFromIso: string | null;
  initialToIso: string | null;
  onApply: (fromIso: string, toIso: string) => void;
  onClose: () => void;
}

const MINUTE_QUICK_CHIPS = [0, 15, 30, 45] as const;

interface PickerDraftState {
  startYmd: string;
  startHour: number;
  startMinute: number;
  endYmd: string;
  endHour: number;
  endMinute: number;
  selectingEnd: boolean;
  viewYear: number;
  viewMonth: number;
}

function createInitialDraft(
  initialFromIso: string | null,
  initialToIso: string | null
): { draft: PickerDraftState; todayYmd: string; currentYear: number; currentMonth: number } {
  const now = new Date();
  const todayYmd = toLocalYmd(now);
  const parsedFrom = initialFromIso ? new Date(initialFromIso) : null;
  const parsedTo = initialToIso ? new Date(initialToIso) : null;

  const fromValid = parsedFrom && !Number.isNaN(parsedFrom.getTime()) ? parsedFrom : null;
  const toValid = parsedTo && !Number.isNaN(parsedTo.getTime()) ? parsedTo : null;

  const startDate =
    fromValid ?? new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 0, 0, 0, 0);
  const endDate = toValid ?? now;

  return {
    todayYmd,
    currentYear: now.getFullYear(),
    currentMonth: now.getMonth(),
    draft: {
      startYmd: toLocalYmd(startDate),
      startHour: startDate.getHours(),
      startMinute: startDate.getMinutes(),
      endYmd: toLocalYmd(endDate),
      endHour: endDate.getHours(),
      endMinute: endDate.getMinutes(),
      selectingEnd: false,
      viewYear: endDate.getFullYear(),
      viewMonth: endDate.getMonth(),
    },
  };
}

export function CustomRangePicker({
  initialFromIso,
  initialToIso,
  onApply,
  onClose,
}: CustomRangePickerProps) {
  const { t, intlLocale } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [initSnap] = useState(() => createInitialDraft(initialFromIso, initialToIso));
  const [draft, setDraft] = useState<PickerDraftState>(initSnap.draft);
  const [hoverYmd, setHoverYmd] = useState<string | null>(null);

  useEffect(() => {
    const handleMouseDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  const weekdayLabels = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(intlLocale, { weekday: 'short' });
    // 2026-11-23 est un lundi
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(2026, 10, 23 + i);
      return fmt.format(d).replace(/\.$/, '').slice(0, 3);
    });
  }, [intlLocale]);

  const monthTitle = useMemo(() => {
    const raw = new Intl.DateTimeFormat(intlLocale, {
      month: 'long',
      year: 'numeric',
    }).format(new Date(draft.viewYear, draft.viewMonth, 1));
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  }, [draft.viewYear, draft.viewMonth, intlLocale]);

  const cells = useMemo(
    () => buildCalendarMonthGrid(draft.viewYear, draft.viewMonth, initSnap.todayYmd),
    [draft.viewYear, draft.viewMonth, initSnap.todayYmd]
  );

  const shortDateFmt = useMemo(
    () => new Intl.DateTimeFormat(intlLocale, { day: 'numeric', month: 'short', year: 'numeric' }),
    [intlLocale]
  );

  const previewRange = useMemo(() => {
    if (!draft.selectingEnd || !hoverYmd) {
      return { fromYmd: draft.startYmd, toYmd: draft.endYmd };
    }
    if (hoverYmd < draft.startYmd) {
      return { fromYmd: hoverYmd, toYmd: draft.startYmd };
    }
    return { fromYmd: draft.startYmd, toYmd: hoverYmd };
  }, [draft.selectingEnd, draft.startYmd, draft.endYmd, hoverYmd]);

  const startDateObj = useMemo(
    () => buildLocalDate(draft.startYmd, draft.startHour, draft.startMinute),
    [draft.startYmd, draft.startHour, draft.startMinute]
  );
  const endDateObj = useMemo(
    () => buildLocalDate(draft.endYmd, draft.endHour, draft.endMinute),
    [draft.endYmd, draft.endHour, draft.endMinute]
  );

  const isRangeValid = Boolean(
    startDateObj && endDateObj && startDateObj.getTime() < endDateObj.getTime()
  );

  const canGoNextMonth =
    draft.viewYear < initSnap.currentYear ||
    (draft.viewYear === initSnap.currentYear && draft.viewMonth < initSnap.currentMonth);

  function handleStepMonth(delta: -1 | 1) {
    if (delta === 1 && !canGoNextMonth) return;
    const d = new Date(draft.viewYear, draft.viewMonth + delta, 1);
    setDraft((prev) => ({
      ...prev,
      viewYear: d.getFullYear(),
      viewMonth: d.getMonth(),
    }));
  }

  function handleDayClick(ymd: string) {
    if (!draft.selectingEnd) {
      const now = new Date();
      const endIsToday = ymd === initSnap.todayYmd;
      setDraft((prev) => ({
        ...prev,
        startYmd: ymd,
        endYmd: ymd,
        startHour: 0,
        startMinute: 0,
        endHour: endIsToday ? now.getHours() : 23,
        endMinute: endIsToday ? now.getMinutes() : 59,
        selectingEnd: true,
      }));
      return;
    }

    const now = new Date();
    const orderedStart = ymd < draft.startYmd ? ymd : draft.startYmd;
    const orderedEnd = ymd < draft.startYmd ? draft.startYmd : ymd;
    const endIsToday = orderedEnd === initSnap.todayYmd;

    setDraft((prev) => ({
      ...prev,
      startYmd: orderedStart,
      endYmd: orderedEnd,
      startHour: 0,
      startMinute: 0,
      endHour: endIsToday ? now.getHours() : 23,
      endMinute: endIsToday ? now.getMinutes() : 59,
      selectingEnd: false,
    }));
  }

  function handleApplyPreset(preset: CustomRangePresetId) {
    const { from, to } = computeQuickRangePreset(preset, new Date());
    onApply(from.toISOString(), to.toISOString());
  }

  function handleSetFullDayTimes() {
    setDraft((prev) => ({
      ...prev,
      startHour: 0,
      startMinute: 0,
      endHour: 23,
      endMinute: 59,
      selectingEnd: false,
    }));
  }

  function handleSetUntilNow() {
    const now = new Date();
    setDraft((prev) => ({
      ...prev,
      endYmd: toLocalYmd(now),
      endHour: now.getHours(),
      endMinute: now.getMinutes(),
      selectingEnd: false,
    }));
  }

  function handleApplyClick() {
    if (!startDateObj || !endDateObj || startDateObj.getTime() >= endDateObj.getTime()) return;
    onApply(startDateObj.toISOString(), endDateObj.toISOString());
  }

  const presets: Array<{ id: CustomRangePresetId; label: string }> = [
    { id: 'today', label: t('header.presetToday') },
    { id: 'yesterday', label: t('header.presetYesterday') },
    { id: 'last7d', label: t('header.presetLast7d') },
    { id: 'thisWeek', label: t('header.presetThisWeek') },
    { id: 'thisMonth', label: t('header.presetThisMonth') },
    { id: 'lastMonth', label: t('header.presetLastMonth') },
  ];

  const pad2 = (n: number) => String(n).padStart(2, '0');

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label={t('header.rangeCustom')}
      className="fixed sm:absolute left-1/2 sm:left-0 -translate-x-1/2 sm:translate-x-0 top-20 sm:top-full sm:mt-2 z-50 w-[min(94vw,660px)] rounded-2xl border border-slate-700/90 bg-slate-900 shadow-2xl shadow-black/50 overflow-hidden"
    >
      {/* En-tête popover */}
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2.5 bg-slate-950/60">
        <div className="flex items-center gap-2 text-xs font-semibold text-white">
          <Calendar className="h-3.5 w-3.5 text-indigo-400" />
          <span>{t('header.rangeCustom')}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common.close')}
          className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white transition"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Corps : raccourcis à gauche + calendrier & heures à droite */}
      <div className="grid grid-cols-1 md:grid-cols-12">
        {/* Colonne raccourcis */}
        <div className="md:col-span-4 border-b md:border-b-0 md:border-r border-slate-800 bg-slate-950/40 p-3 flex flex-col gap-1.5">
          <span className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            {t('header.quickRangesTitle')}
          </span>
          <div className="grid grid-cols-2 md:grid-cols-1 gap-1.5">
            {presets.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handleApplyPreset(p.id)}
                className="w-full rounded-xl border border-slate-800/80 bg-slate-900/70 hover:border-indigo-500/50 hover:bg-indigo-500/15 px-3 py-1.5 text-left text-xs font-medium text-slate-200 transition"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {/* Colonne calendrier + heures */}
        <div className="md:col-span-8 p-4 space-y-3.5">
          {/* Navigation mois */}
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => handleStepMonth(-1)}
              aria-label={t('header.prevMonthAria')}
              className="rounded-xl border border-slate-800 bg-slate-950/70 hover:bg-slate-800 p-1.5 text-slate-300 transition"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-xs font-semibold text-white">{monthTitle}</span>
            <button
              type="button"
              onClick={() => handleStepMonth(1)}
              disabled={!canGoNextMonth}
              aria-label={t('header.nextMonthAria')}
              className="rounded-xl border border-slate-800 bg-slate-950/70 hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed p-1.5 text-slate-300 transition"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {/* En-tête jours semaine */}
          <div className="grid grid-cols-7 gap-1 text-center">
            {weekdayLabels.map((lbl, idx) => (
              <div key={idx} className="text-[10px] font-semibold uppercase text-slate-500 py-1">
                {lbl}
              </div>
            ))}
          </div>

          {/* Grille 6x7 jours */}
          <div
            className="grid grid-cols-7 gap-1"
            onMouseLeave={() => setHoverYmd(null)}
          >
            {cells.map((cell) => {
              const isStart = cell.ymd === previewRange.fromYmd;
              const isEnd = cell.ymd === previewRange.toYmd;
              const isInRange =
                cell.ymd > previewRange.fromYmd && cell.ymd < previewRange.toYmd;

              return (
                <button
                  key={cell.ymd}
                  type="button"
                  disabled={cell.isFuture}
                  onMouseEnter={() => {
                    if (!cell.isFuture && draft.selectingEnd) setHoverYmd(cell.ymd);
                  }}
                  onClick={() => handleDayClick(cell.ymd)}
                  className={`h-8 rounded-lg text-xs font-medium transition relative ${
                    cell.isFuture
                      ? 'text-slate-600 opacity-40 cursor-not-allowed'
                      : isStart || isEnd
                        ? 'bg-indigo-600 text-white font-semibold shadow-sm'
                        : isInRange
                          ? 'bg-indigo-500/20 text-indigo-200 hover:bg-indigo-500/30'
                          : cell.inMonth
                            ? 'text-slate-200 hover:bg-slate-800'
                            : 'text-slate-500 hover:bg-slate-800/60'
                  } ${
                    cell.isToday && !isStart && !isEnd
                      ? 'ring-1 ring-indigo-400/70'
                      : ''
                  }`}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          {/* Sélection Heures & Minutes (Début / Fin) */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                <Clock className="h-3 w-3 text-indigo-400" />
                {draft.selectingEnd ? (
                  <span className="text-indigo-300">{t('header.pickEndDateHint')}</span>
                ) : (
                  <span>
                    {startDateObj ? shortDateFmt.format(startDateObj) : draft.startYmd} →{' '}
                    {endDateObj ? shortDateFmt.format(endDateObj) : draft.endYmd}
                  </span>
                )}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleSetFullDayTimes}
                  className="rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2 py-0.5 text-[10.5px] text-slate-300 transition"
                >
                  {t('header.fullDayBtn')}
                </button>
                <button
                  type="button"
                  onClick={handleSetUntilNow}
                  className="rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2 py-0.5 text-[10.5px] text-slate-300 transition"
                >
                  {t('header.untilNowBtn')}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {/* Heure début */}
              <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400 font-medium">{t('header.from')}</span>
                  <span className="font-mono text-slate-200">
                    {startDateObj ? shortDateFmt.format(startDateObj) : draft.startYmd}
                  </span>
                </div>
                <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
                  <select
                    aria-label={`${t('header.from')} HH`}
                    value={draft.startHour}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, startHour: Number(e.target.value) }))
                    }
                    className="w-full min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs font-mono text-white focus:border-indigo-500 focus:outline-none"
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {pad2(h)}h
                      </option>
                    ))}
                  </select>
                  <span className="text-slate-500 font-mono">:</span>
                  <input
                    type="number"
                    min={0}
                    max={59}
                    aria-label={`${t('header.from')} MM`}
                    value={pad2(draft.startMinute)}
                    onChange={(e) => {
                      const val = Math.min(59, Math.max(0, Number(e.target.value) || 0));
                      setDraft((prev) => ({ ...prev, startMinute: val }));
                    }}
                    className="w-full min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-center text-xs font-mono text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {MINUTE_QUICK_CHIPS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setDraft((prev) => ({ ...prev, startMinute: m }))}
                      className={`w-full rounded-md py-1 text-center text-[11px] font-mono border transition ${
                        draft.startMinute === m
                          ? 'border-indigo-500/60 bg-indigo-500/20 text-indigo-200'
                          : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                      }`}
                    >
                      {pad2(m)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Heure fin */}
              <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400 font-medium">{t('header.to')}</span>
                  <span className="font-mono text-slate-200">
                    {endDateObj ? shortDateFmt.format(endDateObj) : draft.endYmd}
                  </span>
                </div>
                <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
                  <select
                    aria-label={`${t('header.to')} HH`}
                    value={draft.endHour}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, endHour: Number(e.target.value) }))
                    }
                    className="w-full min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs font-mono text-white focus:border-indigo-500 focus:outline-none"
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {pad2(h)}h
                      </option>
                    ))}
                  </select>
                  <span className="text-slate-500 font-mono">:</span>
                  <input
                    type="number"
                    min={0}
                    max={59}
                    aria-label={`${t('header.to')} MM`}
                    value={pad2(draft.endMinute)}
                    onChange={(e) => {
                      const val = Math.min(59, Math.max(0, Number(e.target.value) || 0));
                      setDraft((prev) => ({ ...prev, endMinute: val }));
                    }}
                    className="w-full min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-center text-xs font-mono text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {MINUTE_QUICK_CHIPS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setDraft((prev) => ({ ...prev, endMinute: m }))}
                      className={`w-full rounded-md py-1 text-center text-[11px] font-mono border transition ${
                        draft.endMinute === m
                          ? 'border-indigo-500/60 bg-indigo-500/20 text-indigo-200'
                          : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                      }`}
                    >
                      {pad2(m)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Pied de popover : badge durée / erreur + actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-950/60 px-4 py-2.5">
        <div className="text-xs">
          {isRangeValid && startDateObj && endDateObj ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/35 bg-indigo-500/15 px-2.5 py-0.5 text-[11px] font-mono font-medium text-indigo-200">
              <Clock className="h-3 w-3" />
              {formatDurationBadge(startDateObj, endDateObj, {
                d: t('header.durationUnitDay'),
                h: t('header.durationUnitHour'),
                m: t('header.durationUnitMin'),
              })}
            </span>
          ) : (
            <span className="text-[11px] text-rose-400">{t('header.invalidRangeError')}</span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 transition"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            disabled={!isRangeValid}
            onClick={handleApplyClick}
            className="rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed px-4 py-1.5 text-xs font-medium text-white transition"
          >
            {t('header.apply')}
          </button>
        </div>
      </div>
    </div>
  );
}
