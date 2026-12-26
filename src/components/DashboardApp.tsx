'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { GitCommitHorizontal } from 'lucide-react';
import { DashboardHeaderNav } from './dashboard/DashboardHeaderNav';
import { DashboardTabContent } from './dashboard/DashboardTabContent';
import { useI18n } from './I18nProvider';
import { APP_VERSION_INFO } from '@/lib/app-version';
import type { SessionUser } from '@/lib/auth';
import { shiftCustomRange } from '@/lib/date-range-utils';
import type { DashboardPayload, SystemFilter, TabId, TimeRange } from '@/types';

const AUTO_REFRESH_STORAGE_KEY = 'hc_auto_refresh_ms';

interface DashboardAppProps {
  initialData: DashboardPayload;
  initialTab?: TabId;
  sessionUser?: SessionUser | null;
}

export function DashboardApp({
  initialData,
  initialTab = 'overview',
  sessionUser = null,
}: DashboardAppProps) {
  const router = useRouter();
  const { t } = useI18n();
  const [data, setData] = useState<DashboardPayload>(initialData);
  const [activeTab, setActiveTab] = useState<TabId>(initialTab);
  const [autoRefreshMs, setAutoRefreshMs] = useState<number>(0);
  const [range, setRange] = useState<TimeRange>(initialData.range);
  const [showCustomPicker, setShowCustomPicker] = useState(false);
  const [appliedCustom, setAppliedCustom] = useState<{ from: string; to: string } | null>(() =>
    initialData.customFrom && initialData.customTo
      ? { from: initialData.customFrom, to: initialData.customTo }
      : null
  );
  const [roomId, setRoomId] = useState<string>(initialData.selectedRoomId);
  const [devicesRoomFilter, setDevicesRoomFilter] = useState<string | null>(null);
  const [systemFilter, setSystemFilter] = useState<SystemFilter>(
    initialData.selectedSystem ?? 'all'
  );
  const [loading, setLoading] = useState(false);
  const [collecting, setCollecting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const etagByQueryRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let stored = 0;
    try {
      const raw = window.localStorage.getItem(AUTO_REFRESH_STORAGE_KEY);
      const parsed = raw ? Number(raw) : 0;
      if (parsed === 60_000 || parsed === 300_000 || parsed === 900_000) {
        stored = parsed;
      }
    } catch {
      stored = 0;
    }
    if (stored <= 0) return;
    const timer = window.setTimeout(() => {
      setAutoRefreshMs(stored);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab');
    const ghStatus = params.get('gh');
    const ghMode = params.get('gh_mode');
    const ghError = params.get('gh_error');
    const hcStatus = params.get('hc');
    const hcEnv = params.get('hc_env');
    const hcError = params.get('hc_error');
    const dkStatus = params.get('dk');
    const dkError = params.get('dk_error');

    const hasOAuthParams = Boolean(
      ghStatus || ghError || hcStatus || hcError || dkStatus || dkError
    );
    if (!hasOAuthParams) return;

    let cancelled = false;
    let toastTimer: ReturnType<typeof setTimeout> | null = null;

    const initTimer = window.setTimeout(() => {
      if (cancelled) return;

      if (tabParam === 'systems') {
        setActiveTab('systems');
      } else if (tabParam === 'devices') {
        setActiveTab('devices');
      } else if (tabParam === 'rooms') {
        setActiveTab('rooms');
      } else if (ghStatus || ghError || hcStatus || hcError || dkStatus || dkError) {
        setActiveTab('systems');
      }

      if (ghStatus === 'connected') {
        const targetLabel =
          tabParam === 'rooms'
            ? t('nav.rooms')
            : tabParam === 'devices'
              ? t('nav.devices')
              : t('nav.systems');
        setToast(
          t('header.oauthGhConnected', {
            mode: (ghMode || 'mcp').toUpperCase(),
            target: targetLabel,
          })
        );
        toastTimer = setTimeout(() => setToast(null), 6000);
      } else if (ghError) {
        setToast(t('header.oauthGhError', { error: ghError }));
        toastTimer = setTimeout(() => setToast(null), 7000);
      } else if (hcStatus === 'connected') {
        setToast(t('header.oauthHcConnected', { env: (hcEnv || 'prod').toUpperCase() }));
        toastTimer = setTimeout(() => setToast(null), 6000);
      } else if (hcError) {
        setToast(t('header.oauthHcError', { error: hcError }));
        toastTimer = setTimeout(() => setToast(null), 7000);
      } else if (dkStatus === 'connected') {
        setToast(t('header.oauthDkConnected'));
        toastTimer = setTimeout(() => setToast(null), 6000);
      } else if (dkError) {
        setToast(t('header.oauthDkError', { error: dkError }));
        toastTimer = setTimeout(() => setToast(null), 7000);
      }

      window.history.replaceState({}, '', window.location.pathname);
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(initTimer);
      if (toastTimer) clearTimeout(toastTimer);
    };
  }, [t]);

  const fetchDashboard = useCallback(
    async (
      nextRange: TimeRange = range,
      nextRoomId: string = roomId,
      customBounds: { from: string; to: string } | null = appliedCustom,
      nextSystem: SystemFilter = systemFilter
    ) => {
      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;
      setLoading(true);
      try {
        const params = new URLSearchParams({
          range: nextRange,
          roomId: nextRoomId,
          system: nextSystem,
        });
        if (nextRange === 'custom' && customBounds) {
          params.set('from', customBounds.from);
          params.set('to', customBounds.to);
        }
        const queryKey = params.toString();
        const cachedEtag = etagByQueryRef.current.get(queryKey);
        const res = await fetch(`/api/dashboard?${queryKey}`, {
          cache: 'no-store',
          signal: controller.signal,
          headers: cachedEtag ? { 'If-None-Match': cachedEtag } : undefined,
        });
        if (res.status === 401) {
          router.push('/login');
          return;
        }
        if (res.status === 304) {
          return;
        }
        if (res.ok) {
          const nextEtag = res.headers.get('etag');
          if (nextEtag) {
            etagByQueryRef.current.set(queryKey, nextEtag);
          }
          const payload = (await res.json()) as DashboardPayload;
          if (fetchAbortRef.current === controller) {
            setData(payload);
          }
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
      } finally {
        if (fetchAbortRef.current === controller) {
          setLoading(false);
        }
      }
    },
    [range, roomId, appliedCustom, systemFilter, router]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const currentParams = new URLSearchParams(window.location.search);
    if (
      currentParams.has('gh') ||
      currentParams.has('gh_error') ||
      currentParams.has('hc') ||
      currentParams.has('hc_error') ||
      currentParams.has('dk') ||
      currentParams.has('dk_error')
    ) {
      return;
    }

    const nextParams = new URLSearchParams();
    if (activeTab !== 'overview') nextParams.set('tab', activeTab);
    if (range !== '24h') nextParams.set('range', range);
    if (range === 'custom' && appliedCustom) {
      nextParams.set('from', appliedCustom.from);
      nextParams.set('to', appliedCustom.to);
    }
    if (roomId !== 'all') nextParams.set('roomId', roomId);
    if (systemFilter !== 'all') nextParams.set('system', systemFilter);

    const qs = nextParams.toString();
    const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(window.history.state, '', nextUrl);
    }
  }, [activeTab, range, roomId, systemFilter, appliedCustom]);

  useEffect(() => {
    if (autoRefreshMs <= 0) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !loading) {
        void fetchDashboard(range, roomId, appliedCustom, systemFilter);
      }
    }, autoRefreshMs);
    return () => window.clearInterval(id);
  }, [autoRefreshMs, loading, fetchDashboard, range, roomId, appliedCustom, systemFilter]);

  async function handleRangeChange(nextRange: Exclude<TimeRange, 'custom'>) {
    setRange(nextRange);
    setShowCustomPicker(false);
    await fetchDashboard(nextRange, roomId, null, systemFilter);
  }

  async function applyCustomIsoBounds(fromIso: string, toIso: string) {
    const d1 = new Date(fromIso);
    const d2 = new Date(toIso);
    if (Number.isNaN(d1.getTime()) || Number.isNaN(d2.getTime()) || d1.getTime() >= d2.getTime()) {
      return;
    }
    const bounds = { from: d1.toISOString(), to: d2.toISOString() };
    setAppliedCustom(bounds);
    setRange('custom');
    setShowCustomPicker(false);
    await fetchDashboard('custom', roomId, bounds, systemFilter);
  }

  function handleShiftCustomRange(direction: -1 | 1) {
    if (!appliedCustom) return;
    const from = new Date(appliedCustom.from);
    const to = new Date(appliedCustom.to);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return;
    const shifted = shiftCustomRange(from, to, direction, new Date());
    void applyCustomIsoBounds(shifted.from.toISOString(), shifted.to.toISOString());
  }

  async function handleRoomChange(nextRoomId: string) {
    setRoomId(nextRoomId);
    await fetchDashboard(range, nextRoomId, appliedCustom, systemFilter);
  }

  async function handleSystemChange(nextSystem: SystemFilter) {
    setSystemFilter(nextSystem);
    await fetchDashboard(range, roomId, appliedCustom, nextSystem);
  }

  async function handleResetGlobalFilters() {
    setRoomId('all');
    setSystemFilter('all');
    await fetchDashboard(range, 'all', appliedCustom, 'all');
  }

  async function handleCollectNow() {
    setCollecting(true);
    setToast(null);
    try {
      const res = await fetch('/api/schedule/collect?trigger=manual', { method: 'POST' });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        log?: { readingsInserted: number; errorMessage: string | null };
      };
      if (!res.ok || !json.ok) {
        setToast(json.log?.errorMessage || json.error || t('header.collectFailed'));
      } else {
        setToast(t('header.collectSuccess', { count: json.log?.readingsInserted ?? 0 }));
        await fetchDashboard(range, roomId);
      }
    } finally {
      setCollecting(false);
      setTimeout(() => setToast(null), 4000);
    }
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  }

  function openSetupSection(sectionId: string, detailsId?: string) {
    setActiveTab('guide');
    setTimeout(() => {
      if (detailsId) {
        const detailsEl = document.getElementById(detailsId);
        if (detailsEl instanceof HTMLDetailsElement) detailsEl.open = true;
      }
      document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  }

  function handleOpenRoomDevices(targetRoomId: string) {
    setDevicesRoomFilter(targetRoomId);
    setActiveTab('devices');
  }

  const buildSummary = t('footer.buildInfo', {
    version: APP_VERSION_INFO.version,
    sha: APP_VERSION_INFO.commitSha,
    date: APP_VERSION_INFO.commitShortDate || '—',
  });
  const badgeText = `v${APP_VERSION_INFO.version} · ${APP_VERSION_INFO.commitSha}${
    APP_VERSION_INFO.commitShortDate ? ` · ${APP_VERSION_INFO.commitShortDate}` : ''
  }`;

  return (
    <div className="min-h-screen flex flex-col bg-[#090d16] text-slate-100">
      <DashboardHeaderNav
        data={data}
        activeTab={activeTab}
        range={range}
        appliedCustom={appliedCustom}
        showCustomPicker={showCustomPicker}
        systemFilter={systemFilter}
        roomId={roomId}
        loading={loading}
        collecting={collecting}
        autoRefreshMs={autoRefreshMs}
        sessionUser={sessionUser}
        onSelectTab={setActiveTab}
        onRangeChange={(next) => void handleRangeChange(next)}
        onToggleCustomPicker={() => setShowCustomPicker((v) => !v)}
        onCloseCustomPicker={() => setShowCustomPicker(false)}
        onApplyCustomRange={(fromIso, toIso) => void applyCustomIsoBounds(fromIso, toIso)}
        onShiftCustomRange={handleShiftCustomRange}
        onSystemChange={(next) => void handleSystemChange(next)}
        onRoomChange={(next) => void handleRoomChange(next)}
        onCollectNow={() => void handleCollectNow()}
        onRefresh={() => void fetchDashboard(range, roomId)}
        onAutoRefreshChange={setAutoRefreshMs}
        onLogout={() => void handleLogout()}
      />

      <DashboardTabContent
        data={data}
        activeTab={activeTab}
        toast={toast}
        devicesRoomFilter={devicesRoomFilter}
        onSelectRoom={(id) => void handleRoomChange(id)}
        onNavigateTab={setActiveTab}
        onRefresh={() => fetchDashboard(range, roomId)}
        onResetGlobalFilters={() => void handleResetGlobalFilters()}
        onDevicePatched={(updated) =>
          setData((prev) => ({
            ...prev,
            devices: prev.devices.map((d) =>
              d.id === updated.id ? { ...d, ...updated } : d
            ),
          }))
        }
        onOpenRoomDevices={handleOpenRoomDevices}
        onOpenSetupSection={openSetupSection}
      />

      <footer className="border-t border-slate-800/70 bg-[#090d16]/80">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>
            {t('header.appTitle')} ·{' '}
            {data.env.mode === 'live' ? t('common.liveMode') : t('common.demoMode')}
          </span>
          {APP_VERSION_INFO.commitUrl ? (
            <a
              href={APP_VERSION_INFO.commitUrl}
              target="_blank"
              rel="noopener noreferrer"
              title={buildSummary}
              className="inline-flex items-center gap-1.5 font-mono text-slate-400 hover:text-indigo-300 transition"
            >
              <GitCommitHorizontal className="h-3 w-3 shrink-0" />
              <span>{badgeText}</span>
            </a>
          ) : (
            <span
              title={buildSummary}
              className="inline-flex items-center gap-1.5 font-mono text-slate-400"
            >
              <GitCommitHorizontal className="h-3 w-3 shrink-0" />
              <span>{badgeText}</span>
            </span>
          )}
        </div>
      </footer>
    </div>
  );
}
