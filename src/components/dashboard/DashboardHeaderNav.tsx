'use client';

import { useMemo } from 'react';
import {
  BarChart3,
  Blinds,
  BookOpen,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Database,
  DoorOpen,
  Euro,
  HeartPulse,
  Home,
  LayoutGrid,
  LogOut,
  Play,
  Plug,
  RefreshCw,
  ShieldAlert,
  Thermometer,
  User,
  Wind,
  Workflow,
  Zap,
} from 'lucide-react';
import { CustomRangePicker } from '@/components/CustomRangePicker';
import { useI18n } from '@/components/I18nProvider';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { ThemeToggle } from '@/components/ThemeToggle';
import type { SessionUser } from '@/lib/auth';
import {
  canShiftCustomRangeForward,
  formatCompactRangeLabel,
} from '@/lib/date-range-utils';
import { computeNavTabBadges } from '@/lib/nav-badges';
import type { DashboardPayload, SystemFilter, TabId, TimeRange } from '@/types';

const AUTO_REFRESH_STORAGE_KEY = 'hc_auto_refresh_ms';

type NavBadgePill = {
  tone: 'emerald' | 'sky' | 'amber' | 'rose';
  value: number;
  title: string;
};

type NavTabItem = {
  id: TabId;
  label: string;
  title?: string;
  icon: typeof LayoutGrid;
  badges?: NavBadgePill[];
};

interface DashboardHeaderNavProps {
  data: DashboardPayload;
  activeTab: TabId;
  range: TimeRange;
  appliedCustom: { from: string; to: string } | null;
  showCustomPicker: boolean;
  systemFilter: SystemFilter;
  roomId: string;
  loading: boolean;
  collecting: boolean;
  autoRefreshMs: number;
  sessionUser: SessionUser | null;
  onSelectTab: (tab: TabId) => void;
  onRangeChange: (nextRange: Exclude<TimeRange, 'custom'>) => void;
  onToggleCustomPicker: () => void;
  onCloseCustomPicker: () => void;
  onApplyCustomRange: (fromIso: string, toIso: string) => void;
  onShiftCustomRange: (direction: -1 | 1) => void;
  onSystemChange: (nextSystem: SystemFilter) => void;
  onRoomChange: (nextRoomId: string) => void;
  onCollectNow: () => void;
  onRefresh: () => void;
  onAutoRefreshChange: (nextMs: number) => void;
  onLogout: () => void;
}

export function DashboardHeaderNav({
  data,
  activeTab,
  range,
  appliedCustom,
  showCustomPicker,
  systemFilter,
  roomId,
  loading,
  collecting,
  autoRefreshMs,
  sessionUser,
  onSelectTab,
  onRangeChange,
  onToggleCustomPicker,
  onCloseCustomPicker,
  onApplyCustomRange,
  onShiftCustomRange,
  onSystemChange,
  onRoomChange,
  onCollectNow,
  onRefresh,
  onAutoRefreshChange,
  onLogout,
}: DashboardHeaderNavProps) {
  const { t, locale, intlLocale, formatDateTime } = useI18n();
  const lastLog = data.logs[0];

  const { systemScopedDevices, roomDeviceCounts } = useMemo(() => {
    const activeSystem = data.selectedSystem;
    const scopedDevices =
      activeSystem === 'all'
        ? data.devices
        : data.devices.filter((d) => d.systems.includes(activeSystem));

    const roomCounts = new Map<number, number>();
    for (const dev of scopedDevices) {
      if (dev.roomId !== null) {
        roomCounts.set(dev.roomId, (roomCounts.get(dev.roomId) ?? 0) + 1);
      }
    }

    return {
      systemScopedDevices: scopedDevices,
      roomDeviceCounts: roomCounts,
    };
  }, [data.devices, data.selectedSystem]);

  const { badges: navBadges } = useMemo(
    () => computeNavTabBadges(data, locale),
    [data, locale]
  );

  const rangeOptions: Array<{ id: Exclude<TimeRange, 'custom'>; label: string }> = [
    { id: '24h', label: t('header.range24h') },
    { id: '7d', label: t('header.range7d') },
    { id: '30d', label: t('header.range30d') },
    { id: '365d', label: t('header.range365d') },
  ];

  const makeTabBadges = (
    tabId: TabId,
    labels: Partial<{
      count:
        | 'nav.badge.devicesCount'
        | 'nav.badge.roomsCount'
        | 'nav.badge.systemsCount'
        | 'nav.badge.automationsCount';
      active: 'nav.badge.hvacActive' | 'nav.badge.securityActive';
      warning:
        | 'nav.badge.healthWarning'
        | 'nav.badge.climateWarning'
        | 'nav.badge.contactsWarning'
        | 'nav.badge.coversWarning'
        | 'nav.badge.hvacWarning'
        | 'nav.badge.securityWarning'
        | 'nav.badge.automationsWarning';
      critical:
        | 'nav.badge.healthCritical'
        | 'nav.badge.climateCritical'
        | 'nav.badge.contactsCritical'
        | 'nav.badge.coversCritical'
        | 'nav.badge.securityCritical'
        | 'nav.badge.systemsCritical'
        | 'nav.badge.automationsCritical';
    }>
  ): NavBadgePill[] => {
    const entry = navBadges[tabId];
    const pills: NavBadgePill[] = [];
    if (entry.count && entry.count > 0 && labels.count) {
      pills.push({
        tone: 'emerald',
        value: entry.count,
        title: t(labels.count, { count: entry.count }),
      });
    }
    if (entry.active && entry.active > 0 && labels.active) {
      pills.push({
        tone: 'sky',
        value: entry.active,
        title: t(labels.active, { count: entry.active }),
      });
    }
    if (entry.warning && entry.warning > 0 && labels.warning) {
      pills.push({
        tone: 'amber',
        value: entry.warning,
        title: t(labels.warning, { count: entry.warning }),
      });
    }
    if (entry.critical && entry.critical > 0 && labels.critical) {
      pills.push({
        tone: 'rose',
        value: entry.critical,
        title: t(labels.critical, { count: entry.critical }),
      });
    }
    return pills;
  };

  const tabGroups: Array<{
    id: string;
    label: string;
    tabs: NavTabItem[];
  }> = [
    {
      id: 'monitoring',
      label: t('nav.groupMonitoring'),
      tabs: [
        { id: 'overview', label: t('nav.overview'), icon: LayoutGrid },
        {
          id: 'health',
          label: t('nav.health'),
          icon: HeartPulse,
          badges: makeTabBadges('health', {
            warning: 'nav.badge.healthWarning',
            critical: 'nav.badge.healthCritical',
          }),
        },
        { id: 'energy', label: t('nav.energy'), icon: BarChart3 },
        {
          id: 'climate',
          label: t('nav.climate'),
          icon: Thermometer,
          badges: makeTabBadges('climate', {
            warning: 'nav.badge.climateWarning',
            critical: 'nav.badge.climateCritical',
          }),
        },
        {
          id: 'contacts',
          label: t('nav.contacts'),
          icon: DoorOpen,
          badges: makeTabBadges('contacts', {
            warning: 'nav.badge.contactsWarning',
            critical: 'nav.badge.contactsCritical',
          }),
        },
      ],
    },
    {
      id: 'equipment',
      label: t('nav.groupEquipment'),
      tabs: [
        {
          id: 'covers',
          label: t('nav.covers'),
          icon: Blinds,
          badges: makeTabBadges('covers', {
            warning: 'nav.badge.coversWarning',
            critical: 'nav.badge.coversCritical',
          }),
        },
        {
          id: 'hvac',
          label: t('nav.hvac'),
          icon: Wind,
          badges: makeTabBadges('hvac', {
            active: 'nav.badge.hvacActive',
            warning: 'nav.badge.hvacWarning',
          }),
        },
        {
          id: 'security',
          label: t('nav.security'),
          icon: ShieldAlert,
          badges: makeTabBadges('security', {
            active: 'nav.badge.securityActive',
            warning: 'nav.badge.securityWarning',
            critical: 'nav.badge.securityCritical',
          }),
        },
      ],
    },
    {
      id: 'management',
      label: t('nav.groupManagement'),
      tabs: [
        {
          id: 'devices',
          label: t('nav.devices'),
          icon: Cpu,
          badges: makeTabBadges('devices', {
            count: 'nav.badge.devicesCount',
          }),
        },
        {
          id: 'rooms',
          label: t('nav.rooms'),
          icon: Home,
          badges: makeTabBadges('rooms', {
            count: 'nav.badge.roomsCount',
          }),
        },
        {
          id: 'systems',
          label: t('nav.systems'),
          icon: Plug,
          badges: makeTabBadges('systems', {
            count: 'nav.badge.systemsCount',
            critical: 'nav.badge.systemsCritical',
          }),
        },
        {
          id: 'automations',
          label: t('nav.automations'),
          icon: Workflow,
          badges: makeTabBadges('automations', {
            count: 'nav.badge.automationsCount',
            warning: 'nav.badge.automationsWarning',
            critical: 'nav.badge.automationsCritical',
          }),
        },
        { id: 'tariffs', label: t('nav.tariffs'), icon: Euro },
        { id: 'guide', label: t('nav.guide'), icon: BookOpen },
      ],
    },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#090d16]/85 backdrop-blur-md">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-400">
            <Zap className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold tracking-tight text-white">
                {t('header.appTitle')}
              </h1>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold border ${
                  data.env.mode === 'live'
                    ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                    : 'border-amber-500/30 bg-amber-500/15 text-amber-300'
                }`}
              >
                <Database className="h-2.5 w-2.5" />
                {data.env.mode === 'live' ? t('common.liveMode') : t('common.demoMode')}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              {lastLog
                ? `${t('header.lastCollection', { date: formatDateTime(lastLog.executedAt) })} (${lastLog.trigger})`
                : t('common.noRecentSync')}
            </p>
          </div>
        </div>

        {/* Contrôles droite */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Période */}
          <div className="relative flex flex-wrap items-center gap-1">
            <div className="flex flex-wrap rounded-xl border border-slate-800 bg-slate-900 p-0.5">
              {rangeOptions.map((r) => (
                <button
                  key={r.id}
                  onClick={() => onRangeChange(r.id)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    range === r.id
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {r.label}
                </button>
              ))}
              <button
                type="button"
                onClick={onToggleCustomPicker}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  range === 'custom' || showCustomPicker
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <CalendarRange className="h-3.5 w-3.5 shrink-0" />
                <span className="max-w-[190px] truncate">
                  {range === 'custom' && appliedCustom
                    ? formatCompactRangeLabel(
                        new Date(appliedCustom.from),
                        new Date(appliedCustom.to),
                        intlLocale
                      )
                    : t('header.rangeCustom')}
                </span>
              </button>
            </div>

            {range === 'custom' && appliedCustom && (
              <div className="flex items-center rounded-xl border border-slate-800 bg-slate-900 p-0.5">
                <button
                  type="button"
                  onClick={() => onShiftCustomRange(-1)}
                  title={t('header.shiftPrevTitle')}
                  aria-label={t('header.shiftPrevTitle')}
                  className="rounded-lg p-1 text-slate-300 hover:bg-slate-800 hover:text-white transition"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onShiftCustomRange(1)}
                  disabled={!canShiftCustomRangeForward(new Date(appliedCustom.to))}
                  title={t('header.shiftNextTitle')}
                  aria-label={t('header.shiftNextTitle')}
                  className="rounded-lg p-1 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {showCustomPicker && (
              <CustomRangePicker
                initialFromIso={appliedCustom?.from ?? null}
                initialToIso={appliedCustom?.to ?? null}
                onApply={onApplyCustomRange}
                onClose={onCloseCustomPicker}
              />
            )}
          </div>

          {/* Filtre système */}
          <select
            value={systemFilter}
            onChange={(e) => onSystemChange(e.target.value as SystemFilter)}
            aria-label={t('header.filterSystemAria')}
            className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
          >
            <option value="all">{t('header.allSystemsCount', { count: data.devices.length })}</option>
            {data.vendors
              .filter((v) => {
                if (v.vendor === 'tuya' || systemFilter === v.vendor) return true;
                if (v.vendor === 'google_home') {
                  return (
                    data.env.googleHomeApiEnabled ||
                    (data.env.mode === 'live' && v.devicesCount > 0)
                  );
                }
                return (
                  v.configured ||
                  v.connected ||
                  (data.env.mode === 'live' && v.devicesCount > 0)
                );
              })
              .map((v) => (
                <option key={v.vendor} value={v.vendor}>
                  {v.label} ({v.devicesCount})
                </option>
              ))}
          </select>

          {/* Filtre pièce */}
          <select
            value={roomId}
            onChange={(e) => onRoomChange(e.target.value)}
            aria-label={t('header.filterRoomAria')}
            className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
          >
            <option value="all">{t('header.allRoomsCount', { count: systemScopedDevices.length })}</option>
            {data.rooms.map((r) => (
              <option key={r.id} value={String(r.id)}>
                {r.name} ({roomDeviceCounts.get(r.id) ?? 0})
              </option>
            ))}
          </select>

          <LanguageSwitcher compact />
          <ThemeToggle />

          <button
            onClick={onCollectNow}
            disabled={collecting}
            className="flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-50 px-3 py-1.5 text-xs font-medium text-emerald-300 transition"
          >
            <Play className={`h-3.5 w-3.5 ${collecting ? 'animate-pulse' : ''}`} />
            {collecting ? t('header.collecting') : t('header.collectNow')}
          </button>

          <button
            onClick={onRefresh}
            disabled={loading}
            title={t('header.refreshTitle')}
            className="rounded-xl border border-slate-800 bg-slate-900 hover:bg-slate-800 p-2 text-slate-300 transition"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <select
            value={String(autoRefreshMs)}
            onChange={(e) => {
              const next = Number(e.target.value);
              onAutoRefreshChange(next);
              try {
                window.localStorage.setItem(AUTO_REFRESH_STORAGE_KEY, String(next));
              } catch {
                // ignore storage errors
              }
            }}
            aria-label={t('header.autoRefreshAria')}
            title={t('header.autoRefreshAria')}
            className="rounded-xl border border-slate-800 bg-slate-900 px-2 py-1.5 text-xs text-slate-300 focus:border-indigo-500 focus:outline-none"
          >
            <option value="0">{t('header.autoRefreshOff')}</option>
            <option value="60000">{t('header.autoRefresh1m')}</option>
            <option value="300000">{t('header.autoRefresh5m')}</option>
            <option value="900000">{t('header.autoRefresh15m')}</option>
          </select>

          {(sessionUser?.name || sessionUser?.email) && (
            <span
              title={t('header.signedInAs', {
                user: sessionUser.email || sessionUser.name || 'SSO',
              })}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-300 max-w-[180px] truncate"
            >
              <User className="h-3 w-3 text-indigo-400 shrink-0" />
              <span className="truncate">{sessionUser.name || sessionUser.email}</span>
            </span>
          )}

          {(data.env.appPasswordConfigured || data.env.oidcConfigured || Boolean(sessionUser)) && (
            <button
              onClick={onLogout}
              title={t('header.logoutTitle')}
              className="rounded-xl border border-slate-800 bg-slate-900 hover:bg-slate-800 p-2 text-slate-400 hover:text-rose-300 transition"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Navigation par onglets */}
      <nav
        aria-label={t('nav.ariaLabel')}
        className="mx-auto max-w-7xl px-4 sm:px-6 py-1.5 flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-slate-800/60"
      >
        {tabGroups.map((group) => (
          <div key={group.id} className="flex flex-wrap items-center gap-x-0.5 gap-y-0.5">
            <span className="hidden xl:inline-flex items-center justify-center min-w-[82px] rounded-md border border-slate-800/80 bg-slate-900/80 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 mr-1 select-none shrink-0">
              {group.label}
            </span>
            {group.tabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => onSelectTab(tab.id)}
                  title={tab.title ?? tab.label}
                  className={`flex items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 py-2 text-xs font-medium transition ${
                    active
                      ? 'border-indigo-500 bg-indigo-500/10 rounded-t-lg text-white'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                  {tab.badges && tab.badges.length > 0 && (
                    <span className="inline-flex items-center gap-1">
                      {tab.badges.map((pill) => (
                        <span
                          key={pill.tone}
                          data-badge-tone={pill.tone}
                          title={pill.title}
                          className={
                            pill.tone === 'emerald'
                              ? 'rounded-full bg-emerald-500/20 border border-emerald-500/40 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-300'
                              : pill.tone === 'sky'
                                ? 'rounded-full bg-sky-500/20 border border-sky-500/40 px-1.5 py-0.2 text-[10px] font-semibold text-sky-300'
                                : pill.tone === 'rose'
                                  ? 'rounded-full bg-rose-500/20 border border-rose-500/40 px-1.5 py-0.2 text-[10px] font-semibold text-rose-300'
                                  : 'rounded-full bg-amber-500/20 border border-amber-500/40 px-1.5 py-0.2 text-[10px] font-semibold text-amber-300'
                          }
                        >
                          {pill.value}
                        </span>
                      ))}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
    </header>
  );
}
