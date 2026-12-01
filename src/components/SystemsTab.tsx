'use client';

import { useMemo, useState } from 'react';
import { VENDOR_IDS, VENDOR_REGISTRY } from '@/lib/vendors/registry';
import { AlertBanner } from './ui';
import { useI18n } from './I18nProvider';
import { CollectionLogsCard } from './systems/CollectionLogsCard';
import { ConsoApiVendorCard } from './systems/ConsoApiVendorCard';
import { DaikinVendorCard } from './systems/DaikinVendorCard';
import { GenericVendorCard } from './systems/GenericVendorCard';
import { GoogleHomeVendorCard } from './systems/GoogleHomeVendorCard';
import { PrimaryCloudVendorCards, XSenseVendorCard } from './systems/PrimaryCloudVendorCards';
import { SystemsHeader } from './systems/SystemsHeader';
import { UnconfiguredSystemsSection } from './systems/UnconfiguredSystemsSection';
import { useXiaomiAuth } from './systems/useXiaomiAuth';
import { XiaomiVendorCard } from './systems/XiaomiVendorCard';

const CUSTOM_RENDERED_VENDORS = new Set<VendorId>([
  'tuya',
  'kasa',
  'home_connect',
  'somfy',
  'daikin',
  'xsense',
  'xiaomi',
  'google_home',
  'conso_api',
]);
import type { DashboardPayload, GoogleHomeMode, HomeConnectEnv, VendorId } from '@/types';

interface SystemsTabProps {
  data: DashboardPayload;
  onRefresh: () => Promise<void>;
  onOpenDevicesTab?: () => void;
  onOpenKasaGuide?: () => void;
  onOpenHomeConnectGuide?: () => void;
  onOpenSomfyGuide?: () => void;
  onOpenDaikinGuide?: () => void;
  onOpenXSenseGuide?: () => void;
  onOpenXiaomiGuide?: () => void;
  onOpenGoogleGuide?: () => void;
  onOpenConsoApiGuide?: () => void;
}

export function SystemsTab({
  data,
  onRefresh,
  onOpenDevicesTab,
  onOpenKasaGuide,
  onOpenHomeConnectGuide,
  onOpenSomfyGuide,
  onOpenDaikinGuide,
  onOpenXSenseGuide,
  onOpenXiaomiGuide,
  onOpenGoogleGuide,
  onOpenConsoApiGuide,
}: SystemsTabProps) {
  const { t } = useI18n();
  const showKasa = data.env.kasaConfigured;
  const showHomeConnect = data.env.homeConnectConfigured;
  const showSomfy = data.env.somfyConfigured;
  const showDaikin = data.env.daikinConfigured;
  const showXSense = data.env.xsenseConfigured || data.env.mode === 'demo';
  const showXiaomi = true;
  const showGoogleHomeApi = data.env.googleHomeApiEnabled;
  const showConsoApi = true;

  const [syncingTuya, setSyncingTuya] = useState(false);
  const [syncingKasa, setSyncingKasa] = useState(false);
  const [syncingHomeConnect, setSyncingHomeConnect] = useState(false);
  const [disconnectingHomeConnect, setDisconnectingHomeConnect] = useState(false);
  const [selectedHomeConnectEnv, setSelectedHomeConnectEnv] = useState<HomeConnectEnv>(
    data.env.homeConnectEnv ?? 'prod'
  );
  const [syncingSomfy, setSyncingSomfy] = useState(false);
  const [syncingDaikin, setSyncingDaikin] = useState(false);
  const [disconnectingDaikin, setDisconnectingDaikin] = useState(false);
  const [showDaikinLocalBox, setShowDaikinLocalBox] = useState(false);
  const [daikinExchangeInput, setDaikinExchangeInput] = useState('');
  const [exchangingDaikin, setExchangingDaikin] = useState(false);
  const [syncingXSense, setSyncingXSense] = useState(false);
  const [syncingGoogle, setSyncingGoogle] = useState(false);
  const [disconnectingGoogle, setDisconnectingGoogle] = useState(false);
  const [selectedGoogleMode, setSelectedGoogleMode] = useState<GoogleHomeMode>(
    data.env.googleHomeMode ?? 'mcp'
  );
  const [syncingGenericVendor, setSyncingGenericVendor] = useState<VendorId | null>(null);
  const [disconnectingGenericVendor, setDisconnectingGenericVendor] = useState<VendorId | null>(null);
  const [savingConsoApi, setSavingConsoApi] = useState(false);
  const [syncingConsoApi, setSyncingConsoApi] = useState(false);
  const [disconnectingConsoApi, setDisconnectingConsoApi] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncMessage, setSyncMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const {
    syncingXiaomi,
    disconnectingXiaomi,
    showXiaomiAuthBox,
    setShowXiaomiAuthBox,
    xiaomiQrData,
    setXiaomiQrData,
    xiaomiStartingQr,
    xiaomiUsername,
    setXiaomiUsername,
    xiaomiPassword,
    setXiaomiPassword,
    xiaomiRegion,
    setXiaomiRegion,
    xiaomiLoggingIn,
    xiaomi2faToken,
    xiaomi2faCode,
    setXiaomi2faCode,
    xiaomiVerifying2fa,
    handleStartXiaomiQr,
    handleXiaomiCredentialLogin,
    handleXiaomiVerify2fa,
    handleSyncXiaomi,
    handleDisconnectXiaomi,
  } = useXiaomiAuth({
    defaultRegion: data.env.xiaomiRegion || 'de',
    onRefresh,
    setSyncMessage,
  });

  const systemCounts = useMemo(() => {
    const counts = Object.fromEntries(VENDOR_IDS.map((id) => [id, 0])) as Record<VendorId, number>;
    for (const dev of data.devices) {
      for (const vendor of dev.systems) {
        counts[vendor] = (counts[vendor] ?? 0) + 1;
      }
    }
    return counts;
  }, [data.devices]);

  async function handleSyncTuya() {
    setSyncingTuya(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/tuya/sync', { method: 'POST' });
      const json = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) throw new Error(json.error || t('systems.errSync', { vendor: 'Tuya' }));
      setSyncMessage({ ok: true, text: json.message || t('systems.okSync', { vendor: 'Tuya' }) });
      await onRefresh();
    } catch (err) {
      setSyncMessage({
        ok: false,
        text: err instanceof Error ? err.message : t('systems.errVendor', { vendor: 'Tuya' }),
      });
    } finally {
      setSyncingTuya(false);
    }
  }

  async function handleSyncKasa() {
    setSyncingKasa(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/vendors/kasa/sync', { method: 'POST' });
      const json = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) throw new Error(json.error || t('systems.errSync', { vendor: 'Kasa' }));
      setSyncMessage({
        ok: true,
        text: json.message || t('systems.okSync', { vendor: 'Kasa Cloud' }),
      });
      await onRefresh();
    } catch (err) {
      setSyncMessage({
        ok: false,
        text: err instanceof Error ? err.message : t('systems.errVendor', { vendor: 'Kasa Cloud' }),
      });
    } finally {
      setSyncingKasa(false);
    }
  }

  async function handleSyncHomeConnect() {
    setSyncingHomeConnect(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/vendors/home-connect/sync', { method: 'POST' });
      const json = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        throw new Error(json.error || t('systems.errSync', { vendor: 'Siemens Home Connect' }));
      }
      setSyncMessage({
        ok: true,
        text: json.message || t('systems.okSync', { vendor: 'Siemens Home Connect' }),
      });
      await onRefresh();
    } catch (err) {
      setSyncMessage({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : t('systems.errVendor', { vendor: 'Siemens Home Connect' }),
      });
    } finally {
      setSyncingHomeConnect(false);
    }
  }

  async function handleDisconnectHomeConnect() {
    setDisconnectingHomeConnect(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/vendors/home-connect/disconnect', { method: 'POST' });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(
          json.error || t('systems.errDisconnect', { vendor: 'Siemens Home Connect' })
        );
      }
      setSyncMessage({
        ok: true,
        text: t('systems.okDisconnect', { vendor: 'Siemens Home Connect' }),
      });
      await onRefresh();
    } catch (err) {
      setSyncMessage({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : t('systems.errDisconnectGeneric', { vendor: 'Home Connect' }),
      });
    } finally {
      setDisconnectingHomeConnect(false);
    }
  }

  async function handleSyncSomfy() {
    setSyncingSomfy(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/vendors/somfy/sync', { method: 'POST' });
      const json = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) throw new Error(json.error || t('systems.errSync', { vendor: 'Somfy Cloud' }));
      setSyncMessage({
        ok: true,
        text: json.message || t('systems.okSync', { vendor: 'Somfy Cloud' }),
      });
      await onRefresh();
    } catch (err) {
      setSyncMessage({
        ok: false,
        text: err instanceof Error ? err.message : t('systems.errVendor', { vendor: 'Somfy Cloud' }),
      });
    } finally {
      setSyncingSomfy(false);
    }
  }

  async function handleSyncDaikin() {
    setSyncingDaikin(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/vendors/daikin/sync', { method: 'POST' });
      const json = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        throw new Error(json.error || t('systems.errSync', { vendor: 'Daikin Onecta' }));
      }
      setSyncMessage({
        ok: true,
        text: json.message || t('systems.okSync', { vendor: 'Daikin Onecta' }),
      });
      await onRefresh();
    } catch (err) {
      setSyncMessage({
        ok: false,
        text:
          err instanceof Error ? err.message : t('systems.errVendor', { vendor: 'Daikin Onecta' }),
      });
    } finally {
      setSyncingDaikin(false);
    }
  }

  async function handleExchangeDaikinCode() {
    if (!daikinExchangeInput.trim()) return;
    setExchangingDaikin(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/vendors/daikin/oauth/exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: daikinExchangeInput.trim() }),
      });
      const json = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) throw new Error(json.error || t('systems.errExchangeDaikin'));
      setDaikinExchangeInput('');
      setShowDaikinLocalBox(false);
      setSyncMessage({
        ok: true,
        text: json.message || t('systems.okConnectedDaikin'),
      });
      await onRefresh();
    } catch (err) {
      setSyncMessage({
        ok: false,
        text: err instanceof Error ? err.message : t('systems.errExchangeDaikin'),
      });
    } finally {
      setExchangingDaikin(false);
    }
  }

  async function handleDisconnectDaikin() {
    setDisconnectingDaikin(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/vendors/daikin/disconnect', { method: 'POST' });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || t('systems.errDisconnect', { vendor: 'Daikin Onecta' }));
      }
      setSyncMessage({ ok: true, text: t('systems.okDisconnect', { vendor: 'Daikin Onecta' }) });
      await onRefresh();
    } catch (err) {
      setSyncMessage({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : t('systems.errDisconnectGeneric', { vendor: 'Daikin Onecta' }),
      });
    } finally {
      setDisconnectingDaikin(false);
    }
  }

  async function handleSyncXSense() {
    setSyncingXSense(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/vendors/xsense/sync', { method: 'POST' });
      const json = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        throw new Error(json.error || t('systems.errSync', { vendor: 'X-Sense Security' }));
      }
      setSyncMessage({
        ok: true,
        text: json.message || t('systems.okSync', { vendor: 'X-Sense Security' }),
      });
      await onRefresh();
    } catch (err) {
      setSyncMessage({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : t('systems.errVendor', { vendor: 'X-Sense Security' }),
      });
    } finally {
      setSyncingXSense(false);
    }
  }


  async function handleSyncGoogleHome() {
    setSyncingGoogle(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/vendors/google-home/sync', { method: 'POST' });
      const json = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        throw new Error(json.error || t('systems.errSync', { vendor: 'Google Home' }));
      }
      setSyncMessage({
        ok: true,
        text: json.message || t('systems.okSync', { vendor: 'Google Home' }),
      });
      await onRefresh();
    } catch (err) {
      setSyncMessage({
        ok: false,
        text:
          err instanceof Error ? err.message : t('systems.errVendor', { vendor: 'Google Home' }),
      });
    } finally {
      setSyncingGoogle(false);
    }
  }

  async function handleDisconnectGoogleHome() {
    setDisconnectingGoogle(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/vendors/google-home/disconnect', { method: 'POST' });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || t('systems.errDisconnect', { vendor: 'Google Home' }));
      }
      setSyncMessage({ ok: true, text: t('systems.okDisconnect', { vendor: 'Google Home' }) });
      await onRefresh();
    } catch (err) {
      setSyncMessage({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : t('systems.errDisconnectGeneric', { vendor: 'Google Home' }),
      });
    } finally {
      setDisconnectingGoogle(false);
    }
  }

  const tuyaVendor = data.vendors.find((v) => v.vendor === 'tuya');
  const kasaVendor = data.vendors.find((v) => v.vendor === 'kasa');
  const hcVendor = data.vendors.find((v) => v.vendor === 'home_connect');
  const isHcConnected = Boolean(hcVendor?.connected);
  const somfyVendor = data.vendors.find((v) => v.vendor === 'somfy');
  const daikinVendor = data.vendors.find((v) => v.vendor === 'daikin');
  const isDkConnected = Boolean(daikinVendor?.connected);
  const xsenseVendor = data.vendors.find((v) => v.vendor === 'xsense');
  const xiaomiVendor = data.vendors.find((v) => v.vendor === 'xiaomi');
  const isXiaomiConnected = Boolean(xiaomiVendor?.connected || data.env.xiaomiConnected);
  const ghVendor = data.vendors.find((v) => v.vendor === 'google_home');
  const isGhConnected = Boolean(ghVendor?.connected);
  const consoVendor = data.vendors.find((v) => v.vendor === 'conso_api');
  const isConsoConfigured = Boolean(data.env.consoApiConfigured || consoVendor?.configured);
  const isConsoConnected = Boolean(data.env.consoApiConnected || consoVendor?.connected);

  async function handleSaveConsoApiConfig(input: {
    prm: string;
    token?: string;
    subscribedKva: number | null;
  }): Promise<boolean> {
    setSavingConsoApi(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/vendors/conso-api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || t('consoApi.errConfig'));
      }
      setSyncMessage({ ok: true, text: t('consoApi.okConfig') });
      await onRefresh();
      return true;
    } catch (err) {
      setSyncMessage({
        ok: false,
        text: err instanceof Error ? err.message : t('consoApi.errConfig'),
      });
      return false;
    } finally {
      setSavingConsoApi(false);
    }
  }

  async function handleSyncConsoApi() {
    setSyncingConsoApi(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/vendors/conso-api/sync', { method: 'POST' });
      const json = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        throw new Error(json.error || t('systems.errSync', { vendor: 'Linky (Conso API)' }));
      }
      setSyncMessage({
        ok: true,
        text: json.message || t('systems.okSync', { vendor: 'Linky (Conso API)' }),
      });
      await onRefresh();
    } catch (err) {
      setSyncMessage({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : t('systems.errVendor', { vendor: 'Linky (Conso API)' }),
      });
    } finally {
      setSyncingConsoApi(false);
    }
  }

  async function handleDisconnectConsoApi() {
    setDisconnectingConsoApi(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/vendors/conso-api/disconnect', { method: 'POST' });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || t('systems.errDisconnect', { vendor: 'Linky (Conso API)' }));
      }
      setSyncMessage({ ok: true, text: t('systems.okDisconnect', { vendor: 'Linky (Conso API)' }) });
      await onRefresh();
    } catch (err) {
      setSyncMessage({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : t('systems.errDisconnectGeneric', { vendor: 'Linky (Conso API)' }),
      });
    } finally {
      setDisconnectingConsoApi(false);
    }
  }

  const extraGenericVendorIds = VENDOR_IDS.filter((id) => !CUSTOM_RENDERED_VENDORS.has(id));
  const visibleGenericVendors = extraGenericVendorIds.filter((id) => {
    const summary = data.vendors.find((v) => v.vendor === id);
    return (
      Boolean(summary?.configured) ||
      Boolean(summary?.connected) ||
      data.env.mode === 'demo' ||
      (systemCounts[id] ?? 0) > 0
    );
  });
  const unconfiguredGenericVendors = extraGenericVendorIds.filter(
    (id) => !visibleGenericVendors.includes(id)
  );

  async function handleSyncGenericVendor(vendorId: VendorId) {
    const meta = VENDOR_REGISTRY[vendorId];
    setSyncingGenericVendor(vendorId);
    setSyncMessage(null);
    try {
      const res = await fetch(meta.syncEndpoint, { method: 'POST' });
      const json = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setSyncMessage({
          ok: false,
          text: json.error || t('systems.errSync', { vendor: meta.label }),
        });
      } else {
        setSyncMessage({
          ok: true,
          text: json.message || t('systems.okSync', { vendor: meta.label }),
        });
        await onRefresh();
      }
    } catch (err) {
      setSyncMessage({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : t('systems.errSync', { vendor: meta.label }),
      });
    } finally {
      setSyncingGenericVendor(null);
    }
  }

  async function handleDisconnectGenericVendor(vendorId: VendorId) {
    const meta = VENDOR_REGISTRY[vendorId];
    if (!meta.disconnectEndpoint) return;
    setDisconnectingGenericVendor(vendorId);
    setSyncMessage(null);
    try {
      const res = await fetch(meta.disconnectEndpoint, { method: 'POST' });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setSyncMessage({
          ok: false,
          text: json.error || t('systems.errDisconnectGeneric', { vendor: meta.label }),
        });
      } else {
        setSyncMessage({
          ok: true,
          text: t('systems.okDisconnect', { vendor: meta.label }),
        });
        await onRefresh();
      }
    } catch (err) {
      setSyncMessage({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : t('systems.errDisconnectGeneric', { vendor: meta.label }),
      });
    } finally {
      setDisconnectingGenericVendor(null);
    }
  }

  const visibleSyncCardsCount =
    1 +
    (showKasa ? 1 : 0) +
    (showHomeConnect ? 1 : 0) +
    (showSomfy ? 1 : 0) +
    (showDaikin ? 1 : 0) +
    (showXSense ? 1 : 0) +
    (showXiaomi ? 1 : 0) +
    (showGoogleHomeApi ? 1 : 0) +
    (showConsoApi ? 1 : 0) +
    visibleGenericVendors.length;

  const syncGridClass =
    visibleSyncCardsCount === 1
      ? 'grid grid-cols-1 gap-4'
      : visibleSyncCardsCount === 2
        ? 'grid grid-cols-1 lg:grid-cols-2 gap-4'
        : visibleSyncCardsCount === 3
          ? 'grid grid-cols-1 lg:grid-cols-3 gap-4'
          : 'grid grid-cols-1 md:grid-cols-2 gap-4';

  const hcModeEnvLabel = (
    hcVendor?.mode === 'oauth_simulator'
      ? 'SIMULATOR'
      : hcVendor?.mode === 'oauth_cn'
        ? 'CN'
        : hcVendor?.mode === 'oauth_prod'
          ? 'PROD'
          : selectedHomeConnectEnv
  )
    .toString()
    .toUpperCase();

  const connectedSystemsCount = data.vendors.filter((v) => v.connected).length;

  async function handleSyncAll() {
    const targets: Array<{ label: string; endpoint: string }> = [
      { label: VENDOR_REGISTRY.tuya.label, endpoint: '/api/tuya/sync' },
    ];
    if (showKasa) {
      targets.push({ label: VENDOR_REGISTRY.kasa.label, endpoint: '/api/vendors/kasa/sync' });
    }
    if (showHomeConnect && (data.env.mode === 'demo' || isHcConnected)) {
      targets.push({
        label: VENDOR_REGISTRY.home_connect.label,
        endpoint: '/api/vendors/home-connect/sync',
      });
    }
    if (showSomfy) {
      targets.push({ label: VENDOR_REGISTRY.somfy.label, endpoint: '/api/vendors/somfy/sync' });
    }
    if (showDaikin && (data.env.mode === 'demo' || isDkConnected)) {
      targets.push({ label: VENDOR_REGISTRY.daikin.label, endpoint: '/api/vendors/daikin/sync' });
    }
    if (showXSense) {
      targets.push({ label: VENDOR_REGISTRY.xsense.label, endpoint: '/api/vendors/xsense/sync' });
    }
    if (data.env.mode === 'demo' || isXiaomiConnected) {
      targets.push({ label: VENDOR_REGISTRY.xiaomi.label, endpoint: '/api/vendors/xiaomi/sync' });
    }
    if (showGoogleHomeApi && (data.env.mode === 'demo' || isGhConnected)) {
      targets.push({
        label: VENDOR_REGISTRY.google_home.label,
        endpoint: '/api/vendors/google-home/sync',
      });
    }
    if (data.env.mode === 'demo' || isConsoConfigured) {
      targets.push({
        label: VENDOR_REGISTRY.conso_api.label,
        endpoint: '/api/vendors/conso-api/sync',
      });
    }
    for (const id of visibleGenericVendors) {
      const meta = VENDOR_REGISTRY[id];
      targets.push({ label: meta.label, endpoint: meta.syncEndpoint });
    }

    if (targets.length === 0) {
      setSyncMessage({ ok: false, text: t('systems.syncAllNone') });
      return;
    }

    setSyncingAll(true);
    setSyncMessage(null);
    try {
      const results = await Promise.allSettled(
        targets.map(async (target) => {
          const res = await fetch(target.endpoint, { method: 'POST' });
          if (!res.ok) {
            const json = (await res.json().catch(() => ({}))) as { error?: string };
            throw new Error(json.error || target.label);
          }
          return target.label;
        })
      );

      let okCount = 0;
      const failedLabels: string[] = [];
      results.forEach((result, idx) => {
        if (result.status === 'fulfilled') {
          okCount += 1;
        } else {
          failedLabels.push(targets[idx].label);
        }
      });

      if (failedLabels.length === 0) {
        setSyncMessage({
          ok: true,
          text: t('systems.syncAllOk', { count: okCount }),
        });
      } else {
        setSyncMessage({
          ok: false,
          text: t('systems.syncAllPartial', {
            ok: okCount,
            total: targets.length,
            failed: failedLabels.join(', '),
          }),
        });
      }
      await onRefresh();
    } finally {
      setSyncingAll(false);
    }
  }

  const availableUnconfiguredSystems: Array<{
    vendor: VendorId;
    scope: string;
    onOpenGuide?: () => void;
  }> = [
      ...(!showKasa
        ? [
          {
            vendor: 'kasa' as const,
            scope: t('systems.scopeKasa'),
            onOpenGuide: onOpenKasaGuide,
          },
        ]
        : []),
      ...(!showHomeConnect
        ? [
          {
            vendor: 'home_connect' as const,
            scope: t('systems.scopeHc'),
            onOpenGuide: onOpenHomeConnectGuide,
          },
        ]
        : []),
      ...(!showSomfy
        ? [
          {
            vendor: 'somfy' as const,
            scope: t('systems.scopeSomfy'),
            onOpenGuide: onOpenSomfyGuide,
          },
        ]
        : []),
      ...(!showDaikin
        ? [
          {
            vendor: 'daikin' as const,
            scope: t('systems.scopeDaikin'),
            onOpenGuide: onOpenDaikinGuide,
          },
        ]
        : []),
      ...(!showXSense
        ? [
          {
            vendor: 'xsense' as const,
            scope: t('systems.scopeXSense'),
            onOpenGuide: onOpenXSenseGuide,
          },
        ]
        : []),
      ...(!showGoogleHomeApi
        ? [
          {
            vendor: 'google_home' as const,
            scope: t('systems.scopeGh'),
            onOpenGuide: onOpenGoogleGuide,
          },
        ]
        : []),
      ...unconfiguredGenericVendors.map((id) => {
        const meta = VENDOR_REGISTRY[id];
        const envHint = meta.envVars.length > 0 ? ` (${meta.envVars.join(', ')})` : '';
        return {
          vendor: id,
          scope: `${meta.description}${envHint}`,
        };
      }),
    ];

  return (
    <div className="space-y-6">
      {/* En-tête synthétique Systèmes */}
      <SystemsHeader
        mode={data.env.mode}
        connectedSystemsCount={connectedSystemsCount}
        visibleSyncCardsCount={visibleSyncCardsCount}
        totalDevicesCount={data.devices.length}
        onOpenDevicesTab={onOpenDevicesTab}
        onSyncAll={() => void handleSyncAll()}
        syncingAll={syncingAll}
      />

      {syncMessage && (
        <AlertBanner tone={syncMessage.ok ? 'success' : 'error'}>
          {syncMessage.text}
        </AlertBanner>
      )}

      {/* Synchronisation Multi-Vendors */}
      <div className={syncGridClass}>
        <PrimaryCloudVendorCards
          env={data.env}
          systemCounts={systemCounts}
          tuyaVendor={tuyaVendor}
          kasaVendor={kasaVendor}
          hcVendor={hcVendor}
          somfyVendor={somfyVendor}
          showKasa={showKasa}
          showHomeConnect={showHomeConnect}
          showSomfy={showSomfy}
          isHcConnected={isHcConnected}
          hcModeEnvLabel={hcModeEnvLabel}
          selectedHomeConnectEnv={selectedHomeConnectEnv}
          onSelectHomeConnectEnv={setSelectedHomeConnectEnv}
          syncingTuya={syncingTuya}
          onSyncTuya={() => void handleSyncTuya()}
          syncingKasa={syncingKasa}
          onSyncKasa={() => void handleSyncKasa()}
          syncingHomeConnect={syncingHomeConnect}
          disconnectingHomeConnect={disconnectingHomeConnect}
          onSyncHomeConnect={() => void handleSyncHomeConnect()}
          onDisconnectHomeConnect={() => void handleDisconnectHomeConnect()}
          syncingSomfy={syncingSomfy}
          onSyncSomfy={() => void handleSyncSomfy()}
          onOpenKasaGuide={onOpenKasaGuide}
          onOpenHomeConnectGuide={onOpenHomeConnectGuide}
          onOpenSomfyGuide={onOpenSomfyGuide}
        />

        {/* Daikin Onecta Cloud (masqué si non configuré) */}
        {showDaikin && (
          <DaikinVendorCard
            mode={data.env.mode}
            summary={daikinVendor}
            devicesCount={systemCounts.daikin}
            isConnected={isDkConnected}
            showLocalBox={showDaikinLocalBox}
            onToggleLocalBox={() => setShowDaikinLocalBox((v) => !v)}
            exchangeInput={daikinExchangeInput}
            onExchangeInputChange={setDaikinExchangeInput}
            exchanging={exchangingDaikin}
            onExchangeCode={() => void handleExchangeDaikinCode()}
            syncing={syncingDaikin}
            disconnecting={disconnectingDaikin}
            onSync={() => void handleSyncDaikin()}
            onDisconnect={() => void handleDisconnectDaikin()}
            onOpenGuide={onOpenDaikinGuide}
          />
        )}

        {/* X-Sense Home Security */}
        {showXSense && (
          <XSenseVendorCard
            env={data.env}
            summary={xsenseVendor}
            devicesCount={systemCounts.xsense}
            syncing={syncingXSense}
            onSync={() => void handleSyncXSense()}
            onOpenGuide={onOpenXSenseGuide}
          />
        )}

        {/* Xiaomi Home (Mi Cloud : QR Code ou compte .env + 2FA) */}
        {showXiaomi && (
          <XiaomiVendorCard
            mode={data.env.mode}
            summary={xiaomiVendor}
            devicesCount={systemCounts.xiaomi}
            isConnected={isXiaomiConnected}
            xiaomiConfigured={data.env.xiaomiConfigured}
            region={xiaomiRegion}
            onRegionChange={setXiaomiRegion}
            showAuthBox={showXiaomiAuthBox}
            onToggleAuthBox={() => setShowXiaomiAuthBox((v) => !v)}
            qrData={xiaomiQrData}
            onCancelQr={() => setXiaomiQrData(null)}
            startingQr={xiaomiStartingQr}
            onStartQr={() => void handleStartXiaomiQr()}
            username={xiaomiUsername}
            onUsernameChange={setXiaomiUsername}
            password={xiaomiPassword}
            onPasswordChange={setXiaomiPassword}
            loggingIn={xiaomiLoggingIn}
            onCredentialLogin={() => void handleXiaomiCredentialLogin()}
            twoFaToken={xiaomi2faToken}
            twoFaCode={xiaomi2faCode}
            onTwoFaCodeChange={setXiaomi2faCode}
            verifying2fa={xiaomiVerifying2fa}
            onVerify2fa={() => void handleXiaomiVerify2fa()}
            syncing={syncingXiaomi}
            disconnecting={disconnectingXiaomi}
            onSync={() => void handleSyncXiaomi()}
            onDisconnect={() => void handleDisconnectXiaomi()}
            onOpenGuide={onOpenXiaomiGuide}
          />
        )}

        {/* Google Home (masqué si GOOGLE_HOME_MODE=off ou non défini) */}
        {showGoogleHomeApi && (
          <GoogleHomeVendorCard
            mode={data.env.mode}
            summary={ghVendor}
            devicesCount={systemCounts.google_home}
            isConnected={isGhConnected}
            googleHomeConfigured={data.env.googleHomeConfigured}
            selectedMode={selectedGoogleMode}
            onModeChange={setSelectedGoogleMode}
            syncing={syncingGoogle}
            disconnecting={disconnectingGoogle}
            onSync={() => void handleSyncGoogleHome()}
            onDisconnect={() => void handleDisconnectGoogleHome()}
            onOpenGuide={onOpenGoogleGuide}
          />
        )}

        {/* Compteur Linky (Conso API / Enedis) */}
        {showConsoApi && (
          <ConsoApiVendorCard
            mode={data.env.mode}
            summary={consoVendor}
            configured={isConsoConfigured}
            connected={isConsoConnected}
            prmMasked={data.env.consoApiPrmMasked ?? null}
            subscribedKva={data.env.consoApiSubscribedKva ?? null}
            meter={data.meter}
            syncing={syncingConsoApi}
            disconnecting={disconnectingConsoApi}
            savingConfig={savingConsoApi}
            onSaveConfig={handleSaveConsoApiConfig}
            onSync={() => void handleSyncConsoApi()}
            onDisconnect={() => void handleDisconnectConsoApi()}
            onOpenGuide={onOpenConsoApiGuide}
          />
        )}

        {visibleGenericVendors.map((vendorId) => (
          <GenericVendorCard
            key={vendorId}
            vendorId={vendorId}
            summary={data.vendors.find((v) => v.vendor === vendorId)}
            devicesCount={systemCounts[vendorId] ?? 0}
            mode={data.env.mode}
            isSyncing={syncingGenericVendor === vendorId}
            isDisconnecting={disconnectingGenericVendor === vendorId}
            onSync={(id) => void handleSyncGenericVendor(id)}
            onDisconnect={(id) => void handleDisconnectGenericVendor(id)}
          />
        ))}
      </div>

      {/* Autres systèmes disponibles (non encore configurés dans .env) */}
      <UnconfiguredSystemsSection items={availableUnconfiguredSystems} />

      {/* Journal des collectes */}
      <CollectionLogsCard logs={data.logs} />
    </div>
  );
}
