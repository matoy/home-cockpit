'use client';

import { BookOpen, ExternalLink, RefreshCw } from 'lucide-react';
import { VENDOR_REGISTRY } from '@/lib/vendors/registry';
import { useI18n } from '../I18nProvider';
import type { DashboardPayload, HomeConnectEnv, VendorId } from '@/types';

type VendorSummary = DashboardPayload['vendors'][number];

interface PrimaryCloudVendorCardsProps {
  env: DashboardPayload['env'];
  systemCounts: Record<VendorId, number>;
  tuyaVendor?: VendorSummary;
  kasaVendor?: VendorSummary;
  hcVendor?: VendorSummary;
  somfyVendor?: VendorSummary;
  showKasa: boolean;
  showHomeConnect: boolean;
  showSomfy: boolean;
  isHcConnected: boolean;
  hcModeEnvLabel: string;
  selectedHomeConnectEnv: HomeConnectEnv;
  onSelectHomeConnectEnv: (env: HomeConnectEnv) => void;
  syncingTuya: boolean;
  onSyncTuya: () => void;
  syncingKasa: boolean;
  onSyncKasa: () => void;
  syncingHomeConnect: boolean;
  disconnectingHomeConnect: boolean;
  onSyncHomeConnect: () => void;
  onDisconnectHomeConnect: () => void;
  syncingSomfy: boolean;
  onSyncSomfy: () => void;
  onOpenKasaGuide?: () => void;
  onOpenHomeConnectGuide?: () => void;
  onOpenSomfyGuide?: () => void;
}

export function PrimaryCloudVendorCards({
  env,
  systemCounts,
  tuyaVendor,
  kasaVendor,
  hcVendor,
  somfyVendor,
  showKasa,
  showHomeConnect,
  showSomfy,
  isHcConnected,
  hcModeEnvLabel,
  selectedHomeConnectEnv,
  onSelectHomeConnectEnv,
  syncingTuya,
  onSyncTuya,
  syncingKasa,
  onSyncKasa,
  syncingHomeConnect,
  disconnectingHomeConnect,
  onSyncHomeConnect,
  onDisconnectHomeConnect,
  syncingSomfy,
  onSyncSomfy,
  onOpenKasaGuide,
  onOpenHomeConnectGuide,
  onOpenSomfyGuide,
}: PrimaryCloudVendorCardsProps) {
  const { t, intlLocale } = useI18n();

  return (
    <>
      {/* Tuya Cloud */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 flex flex-col justify-between gap-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${VENDOR_REGISTRY.tuya.badgeClass}`}
              >
                {VENDOR_REGISTRY.tuya.label}
              </span>
              <span className="text-xs text-slate-400">
                {t('common.devicesCount', { count: tuyaVendor?.devicesCount ?? systemCounts.tuya })}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${env.tuyaConfigured || env.mode === 'demo'
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-slate-800 text-slate-400'
                  }`}
              >
                {env.mode === 'demo'
                  ? t('common.demoMode')
                  : env.tuyaConfigured
                    ? `${t('common.connected')} (${env.tuyaRegion.toUpperCase()})`
                    : t('common.notConfigured')}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-2">
              {VENDOR_REGISTRY.tuya.description}. {t('systems.tuyaDesc')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="text-[11px] text-slate-500">
            {tuyaVendor?.lastSyncedAt
              ? t('common.syncedAt', {
                date: new Date(tuyaVendor.lastSyncedAt).toLocaleString(intlLocale),
              })
              : t('common.noRecentSync')}
          </span>
          <button
            type="button"
            onClick={onSyncTuya}
            disabled={syncingTuya}
            className="flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-3.5 py-2 text-xs font-medium text-white transition"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingTuya ? 'animate-spin' : ''}`} />
            {syncingTuya ? t('common.syncing') : t('systems.syncTuyaBtn')}
          </button>
        </div>
      </div>

      {/* TP-Link Kasa Cloud (masqué si non configuré) */}
      {showKasa && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="w-full">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${VENDOR_REGISTRY.kasa.badgeClass}`}
                >
                  {VENDOR_REGISTRY.kasa.label}
                </span>
                <span className="text-xs text-slate-400">
                  {t('common.devicesCount', { count: kasaVendor?.devicesCount ?? systemCounts.kasa })}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${env.kasaConfigured || env.mode === 'demo'
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-slate-800 text-slate-400'
                    }`}
                >
                  {env.mode === 'demo'
                    ? t('common.demoMode')
                    : env.kasaConfigured
                      ? `${t('common.connected')} (${env.kasaRegion.toUpperCase()})`
                      : t('common.notConfigured')}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-2">
                {VENDOR_REGISTRY.kasa.description}. {t('systems.kasaDesc')}
              </p>
              {kasaVendor?.lastError && (
                <p className="text-[11px] text-amber-300 mt-1.5">{kasaVendor.lastError}</p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-slate-500">
              {kasaVendor?.lastSyncedAt
                ? t('common.syncedAt', {
                  date: new Date(kasaVendor.lastSyncedAt).toLocaleString(intlLocale),
                })
                : env.mode === 'live' && !env.kasaConfigured
                  ? t('systems.kasaMissingEnv')
                  : t('common.cloudZeroCmd')}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {onOpenKasaGuide && (
                <button
                  type="button"
                  onClick={onOpenKasaGuide}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 hover:bg-slate-800 px-3 py-2 text-xs text-slate-300 hover:text-white transition"
                  title={t('common.setupGuideBtn')}
                >
                  <BookOpen className="h-3.5 w-3.5 text-teal-400" />
                  {t('common.setupGuideBtn')}
                </button>
              )}
              <button
                type="button"
                onClick={onSyncKasa}
                disabled={syncingKasa}
                className="flex items-center gap-2 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-50 px-3.5 py-2 text-xs font-medium text-white transition"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingKasa ? 'animate-spin' : ''}`} />
                {syncingKasa ? t('common.syncing') : t('systems.syncKasaBtn')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Siemens Home Connect (masqué si non configuré) */}
      {showHomeConnect && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="w-full">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${VENDOR_REGISTRY.home_connect.badgeClass}`}
                  >
                    {VENDOR_REGISTRY.home_connect.label}
                  </span>
                  <span className="text-xs text-slate-400">
                    {t('common.devicesCount', {
                      count: hcVendor?.devicesCount ?? systemCounts.home_connect,
                    })}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${isHcConnected || env.mode === 'demo'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-slate-800 text-slate-400'
                      }`}
                  >
                    {env.mode === 'demo'
                      ? t('common.demoMode')
                      : isHcConnected
                        ? `${t('common.connected')} (${hcModeEnvLabel})`
                        : t('common.readyOAuth')}
                  </span>
                </div>

                {!isHcConnected && env.mode === 'live' && (
                  <select
                    value={selectedHomeConnectEnv}
                    onChange={(e) => onSelectHomeConnectEnv(e.target.value as HomeConnectEnv)}
                    aria-label={t('systems.hcEnvAria')}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200 focus:border-cyan-500 focus:outline-none"
                  >
                    <option value="prod">{t('systems.hcEnvProd')}</option>
                    <option value="simulator">{t('systems.hcEnvSim')}</option>
                    <option value="cn">{t('systems.hcEnvCn')}</option>
                  </select>
                )}
              </div>

              <p className="text-xs text-slate-400 mt-2">
                {VENDOR_REGISTRY.home_connect.description}. {t('systems.hcDesc')}
              </p>

              {hcVendor?.lastError && (
                <p className="text-[11px] text-amber-300 mt-1.5">{hcVendor.lastError}</p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-slate-500">
              {hcVendor?.lastSyncedAt
                ? t('common.syncedAt', {
                  date: new Date(hcVendor.lastSyncedAt).toLocaleString(intlLocale),
                })
                : t('systems.hcFooterDefault')}
            </span>

            <div className="flex flex-wrap items-center gap-2">
              {onOpenHomeConnectGuide && (
                <button
                  type="button"
                  onClick={onOpenHomeConnectGuide}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 hover:bg-slate-800 px-3 py-2 text-xs text-slate-300 hover:text-white transition"
                  title={t('common.setupGuideBtn')}
                >
                  <BookOpen className="h-3.5 w-3.5 text-cyan-400" />
                  {t('common.setupGuideBtn')}
                </button>
              )}

              {env.mode === 'live' && !isHcConnected ? (
                <a
                  href={`/api/vendors/home-connect/oauth/start?env=${selectedHomeConnectEnv}&returnTab=systems`}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 px-3.5 py-2 text-xs font-medium text-white transition"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  {t('systems.hcConnectBtn', { env: selectedHomeConnectEnv.toUpperCase() })}
                </a>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={onSyncHomeConnect}
                    disabled={syncingHomeConnect || disconnectingHomeConnect}
                    className="inline-flex items-center gap-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 px-3.5 py-2 text-xs font-medium text-white transition"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${syncingHomeConnect ? 'animate-spin' : ''}`}
                    />
                    {syncingHomeConnect ? t('common.syncing') : t('systems.syncHcBtn')}
                  </button>
                  {env.mode === 'live' && isHcConnected && (
                    <button
                      type="button"
                      onClick={onDisconnectHomeConnect}
                      disabled={disconnectingHomeConnect || syncingHomeConnect}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 hover:bg-slate-800 disabled:opacity-50 px-3 py-2 text-xs text-slate-300 transition"
                    >
                      {t('common.disconnect')}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Somfy Cloud (masqué si non configuré) */}
      {showSomfy && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${VENDOR_REGISTRY.somfy.badgeClass}`}
                >
                  {VENDOR_REGISTRY.somfy.label}
                </span>
                <span className="text-xs text-slate-400">
                  {t('common.devicesCount', {
                    count: somfyVendor?.devicesCount ?? systemCounts.somfy,
                  })}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${env.somfyConfigured || env.mode === 'demo'
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-slate-800 text-slate-400'
                    }`}
                >
                  {env.mode === 'demo'
                    ? t('common.demoMode')
                    : env.somfyConfigured
                      ? t('rooms.somfyReady', { region: env.somfyRegion.toUpperCase() })
                      : t('common.notConfigured')}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-2">
                {t('systems.somfyDesc')}
              </p>
              {somfyVendor?.lastError && (
                <p className="text-[11px] text-amber-300 mt-1">{somfyVendor.lastError}</p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-slate-500">
              {somfyVendor?.lastSyncedAt
                ? t('common.syncedAt', {
                  date: new Date(somfyVendor.lastSyncedAt).toLocaleString(intlLocale),
                })
                : t('common.cloudZeroCmd')}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {onOpenSomfyGuide && (
                <button
                  type="button"
                  onClick={onOpenSomfyGuide}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 hover:bg-slate-800 px-3 py-2 text-xs text-slate-300 hover:text-white transition"
                  title={t('common.setupGuideBtn')}
                >
                  <BookOpen className="h-3.5 w-3.5 text-amber-400" />
                  {t('common.setupGuideBtn')}
                </button>
              )}
              <button
                type="button"
                onClick={onSyncSomfy}
                disabled={syncingSomfy}
                className="flex items-center gap-2 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 px-3.5 py-2 text-xs font-medium text-white transition"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingSomfy ? 'animate-spin' : ''}`} />
                {syncingSomfy ? t('common.syncing') : t('systems.syncSomfyBtn')}
              </button>
            </div>
          </div>
        </div>
      )}

    </>
  );
}

interface XSenseVendorCardProps {
  env: DashboardPayload['env'];
  summary?: VendorSummary;
  devicesCount: number;
  syncing: boolean;
  onSync: () => void;
  onOpenGuide?: () => void;
}

export function XSenseVendorCard({
  env,
  summary,
  devicesCount,
  syncing,
  onSync,
  onOpenGuide,
}: XSenseVendorCardProps) {
  const { t, intlLocale } = useI18n();

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 flex flex-col justify-between gap-4">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${VENDOR_REGISTRY.xsense.badgeClass}`}
          >
            {VENDOR_REGISTRY.xsense.label}
          </span>
          <span className="text-xs text-slate-400">
            {t('common.devicesCount', {
              count: summary?.devicesCount ?? devicesCount,
            })}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${env.mode === 'demo' || summary?.connected || env.xsenseConfigured
              ? 'bg-emerald-500/15 text-emerald-300'
              : 'bg-slate-800 text-slate-400'
              }`}
          >
            {env.mode === 'demo'
              ? t('common.demoMode')
              : summary?.connected || env.xsenseConfigured
                ? t('systems.xsenseActive')
                : t('common.notConfigured')}
          </span>
        </div>
        <p className="text-xs text-slate-400 mt-1.5">
          {t('systems.xsenseDesc')}
        </p>
        {summary?.lastError && (
          <p className="text-[11px] text-amber-300 mt-1">{summary.lastError}</p>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <span className="text-[11px] text-slate-500">
          {summary?.lastSyncedAt
            ? t('common.syncedAt', {
              date: new Date(summary.lastSyncedAt).toLocaleString(intlLocale),
            })
            : t('systems.xsenseFooterDefault')}
        </span>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenGuide && (
            <button
              type="button"
              onClick={onOpenGuide}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 hover:bg-slate-800 px-3 py-2 text-xs text-slate-300 hover:text-white transition"
            >
              <BookOpen className="h-3.5 w-3.5 text-rose-400" />
              {t('common.setupGuideBtn')}
            </button>
          )}
          <button
            type="button"
            onClick={onSync}
            disabled={syncing}
            className="inline-flex items-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 px-3.5 py-2 text-xs font-medium text-white transition"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? t('common.syncing') : t('systems.syncXSenseBtn')}
          </button>
        </div>
      </div>
    </div>
  );
}
