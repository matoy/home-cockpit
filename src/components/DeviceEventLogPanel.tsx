'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Cpu,
  Download,
  Filter,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { buildDeviceEventsCsv, triggerCsvDownload } from '@/lib/csv-export';
import { useI18n } from './I18nProvider';
import type { DeviceEventSeverity, EnrichedDeviceEventItem } from '@/types';

interface DeviceEventLogPanelProps {
  title: string;
  subtitle: string;
  events: EnrichedDeviceEventItem[];
  devices: Array<{ id: string; name: string }>;
  selectedDeviceId: string;
  onSelectDeviceId: (id: string) => void;
  exportFilename: string;
  accent?: 'amber' | 'sky' | 'rose' | 'indigo';
  maxHeightClass?: string;
}

type SeverityFilter = 'all' | DeviceEventSeverity;
type SourceFilter = 'all' | 'cloud' | 'diff';

const ACCENT_ICON_CLASS: Record<NonNullable<DeviceEventLogPanelProps['accent']>, string> = {
  amber: 'text-amber-400',
  sky: 'text-sky-400',
  rose: 'text-rose-400',
  indigo: 'text-indigo-400',
};

const SEVERITY_PILL_CLASSES: Record<DeviceEventSeverity, string> = {
  critical: 'border-rose-500/45 bg-rose-500/15 text-rose-300',
  warning: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  info: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300',
};

export function DeviceEventLogPanel({
  title,
  subtitle,
  events,
  devices,
  selectedDeviceId,
  onSelectDeviceId,
  exportFilename,
  accent = 'indigo',
  maxHeightClass = 'max-h-80',
}: DeviceEventLogPanelProps) {
  const { t, intlLocale } = useI18n();
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('all');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const effectiveDeviceId =
    selectedDeviceId !== 'all' && devices.some((d) => d.id === selectedDeviceId)
      ? selectedDeviceId
      : 'all';

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return events.filter((ev) => {
      if (effectiveDeviceId !== 'all' && ev.deviceId !== effectiveDeviceId) return false;
      if (severityFilter !== 'all' && ev.severity !== severityFilter) return false;
      if (sourceFilter === 'cloud' && ev.source === 'state_diff') return false;
      if (sourceFilter === 'diff' && ev.source !== 'state_diff') return false;
      if (q) {
        const hay = [
          ev.deviceName,
          ev.roomName,
          ev.summary,
          ev.prevValue ?? '',
          ev.newValue ?? '',
          ev.origin ?? '',
          ev.eventType,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [events, effectiveDeviceId, severityFilter, sourceFilter, searchQuery]);

  function formatTime(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString(intlLocale, {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 flex flex-col">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <Filter className={`h-4 w-4 ${ACCENT_ICON_CLASS[accent]}`} />
            {title} ({filteredEvents.length})
          </h3>
          <p className="text-xs text-slate-400">{subtitle}</p>
        </div>

        <button
          type="button"
          disabled={filteredEvents.length === 0}
          onClick={() => triggerCsvDownload(exportFilename, buildDeviceEventsCsv(filteredEvents))}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-800 disabled:opacity-40 px-2.5 py-1 text-xs font-medium text-slate-200 transition"
        >
          <Download className="h-3.5 w-3.5 text-indigo-400" />
          {t('events.exportCsv')}
        </button>
      </div>

      {/* Filtres appareil / sévérité / source / recherche */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select
          value={effectiveDeviceId}
          onChange={(e) => onSelectDeviceId(e.target.value)}
          aria-label={t('events.allDevices')}
          className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none max-w-[200px]"
        >
          <option value="all">{t('events.allDevices')}</option>
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>

        <select
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value as SourceFilter)}
          aria-label={t('events.sourceAll')}
          className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
        >
          <option value="all">{t('events.sourceAll')}</option>
          <option value="cloud">{t('events.sourceCloudOnly')}</option>
          <option value="diff">{t('events.sourceDiffOnly')}</option>
        </select>

        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'all', label: t('events.severityAll') },
              { id: 'critical', label: t('events.severityCritical') },
              { id: 'warning', label: t('events.severityWarning') },
              { id: 'info', label: t('events.severityInfo') },
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setSeverityFilter(pill.id)}
              className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                severityFilter === pill.id
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-800/80 text-slate-300 hover:bg-slate-800'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        <div className="relative ml-auto">
          <Search className="pointer-events-none absolute left-2 top-1.5 h-3.5 w-3.5 text-slate-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('common.search')}
            className="w-36 sm:w-44 rounded-lg border border-slate-700 bg-slate-950 py-1 pl-7 pr-2.5 text-xs text-slate-200 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>
      </div>

      <div className={`space-y-2 overflow-y-auto pr-1 ${maxHeightClass}`}>
        {filteredEvents.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500">
            {t('events.empty')}
          </div>
        ) : (
          filteredEvents.map((ev) => {
            const isCloud = ev.source !== 'state_diff';
            const transitionText =
              ev.prevValue && ev.newValue
                ? `${ev.prevValue} → ${ev.newValue}`
                : ev.newValue ?? ev.prevValue ?? null;

            return (
              <div
                key={ev.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-950/60 px-3.5 py-2 text-xs"
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  {ev.severity === 'critical' ? (
                    <ShieldAlert className="h-3.5 w-3.5 text-rose-400 shrink-0 mt-0.5" />
                  ) : ev.severity === 'warning' ? (
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-slate-200 truncate">{ev.deviceName}</span>
                      <span className="text-slate-500">·</span>
                      <span className="text-slate-300 truncate">{ev.summary}</span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-slate-500">
                      <span
                        className="h-1.5 w-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: ev.roomColor }}
                      />
                      <span>{ev.roomName}</span>
                      <span>·</span>
                      <span className="font-mono">{formatTime(ev.occurredAt)}</span>
                      {transitionText && (
                        <>
                          <span>·</span>
                          <span className="font-mono text-slate-300">{transitionText}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                      isCloud
                        ? 'border-sky-500/35 bg-sky-500/15 text-sky-300'
                        : 'border-slate-700 bg-slate-900 text-slate-300'
                    }`}
                    title={isCloud ? t('events.badgeCloud') : t('events.badgeDiff')}
                  >
                    {isCloud ? (
                      <Cloud className="h-2.5 w-2.5" />
                    ) : (
                      <Cpu className="h-2.5 w-2.5" />
                    )}
                    {ev.origin || (isCloud ? t('events.badgeCloud') : t('events.badgeDiff'))}
                  </span>

                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                      SEVERITY_PILL_CLASSES[ev.severity]
                    }`}
                  >
                    {ev.severity === 'critical'
                      ? t('events.severityCritical')
                      : ev.severity === 'warning'
                        ? t('events.severityWarning')
                        : t('events.severityInfo')}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
