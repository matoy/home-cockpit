'use client';

import { useState } from 'react';
import {
  CheckCircle2,
  CircleDashed,
  Copy,
  Check,
  Database,
  Cloud,
  Clock,
  Shield,
  Terminal,
} from 'lucide-react';
import { BackupRestoreCard } from '@/components/BackupRestoreCard';
import { useI18n } from '@/components/I18nProvider';
import { GoogleHomeSetupSection } from '@/components/setup/GoogleHomeSetupSection';
import { VendorCloudSetupPartA } from '@/components/setup/VendorCloudSetupPartA';
import { VendorCloudSetupPartB } from '@/components/setup/VendorCloudSetupPartB';
import { AlertBanner, Card } from '@/components/ui';
import type { DashboardPayload, GoogleHomeMode, TabId } from '@/types';

interface SetupGuideTabProps {
  data: DashboardPayload;
  onNavigateTab?: (tab: TabId) => void;
  onRefresh?: () => Promise<void>;
}

export function SetupGuideTab({ data, onNavigateTab, onRefresh }: SetupGuideTabProps) {
  const { t, locale } = useI18n();
  const { env } = data;
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [googleGuideMode, setGoogleGuideMode] = useState<GoogleHomeMode>(
    env.googleHomeMode ?? 'mcp'
  );

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://votre-app.vercel.app';
  const scheduleUrl = `${origin}/api/schedule/collect`;
  const hcRedirectUri = `${origin}/api/vendors/home-connect/oauth/callback`;
  const localHcRedirectUri = 'http://localhost:3000/api/vendors/home-connect/oauth/callback';
  const daikinRedirectUri = `${origin}/api/vendors/daikin/oauth/callback`;
  const googleRedirectUri = `${origin}/api/vendors/google-home/oauth/callback`;
  const localGoogleRedirectUri = 'http://localhost:3000/api/vendors/google-home/oauth/callback';

  function copyText(key: string, text: string) {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    }
  }

  const showKasa = env.kasaConfigured;
  const showHomeConnect = env.homeConnectConfigured;
  const showSomfy = env.somfyConfigured;
  const showDaikin = env.daikinConfigured;
  const showXSense = env.xsenseConfigured;
  const showXiaomi = env.xiaomiConfigured || env.xiaomiConnected;
  const showGoogleHomeApi = env.googleHomeApiEnabled;
  const showConsoApi = Boolean(env.consoApiConfigured || env.consoApiConnected);

  const oauthStatusLabel = (connected: boolean) =>
    connected ? t('guide.oauthConnected') : t('guide.oauthReady');

  const googleOAuthDetail = env.googleHomeConfigured
    ? `${t('guide.chkGoogleDefaultMode', { mode: env.googleHomeMode.toUpperCase() })} · ${oauthStatusLabel(env.googleHomeConnected)}${
        env.googleSdmProjectConfigured
          ? ` · ${t('guide.chkGoogleSdmPresent')}`
          : env.googleHomeMode === 'sdm'
            ? ` · ${t('guide.chkGoogleSdmMissing')}`
            : ''
      }`
    : t('guide.chkGoogleOpt');

  const checklist = [
    {
      label: t('guide.chkDbLabel'),
      ok: env.databaseConfigured,
      detail: env.databaseConfigured ? t('guide.chkDbConnected') : t('guide.chkDbDemo'),
    },
    {
      label: t('guide.chkTuyaLabel'),
      ok: env.tuyaConfigured,
      detail: env.tuyaConfigured
        ? t('guide.chkTuyaConfigured', { region: env.tuyaRegion.toUpperCase() })
        : t('guide.chkTuyaMissing'),
    },
    {
      label: t('guide.chkTuyaUidLabel'),
      ok: env.tuyaUserUidConfigured,
      detail: env.tuyaUserUidConfigured ? t('guide.chkTuyaUidSet') : t('guide.chkTuyaUidOpt'),
    },
    ...(showKasa
      ? [
          {
            label: t('guide.chkKasaLabel'),
            ok: env.kasaConfigured,
            detail: t('guide.chkKasaDetail', { region: env.kasaRegion.toUpperCase() }),
          },
        ]
      : []),
    ...(showHomeConnect
      ? [
          {
            label: t('guide.chkHcLabel'),
            ok: env.homeConnectConfigured,
            detail: t('guide.chkHcDetail', {
              env: env.homeConnectEnv.toUpperCase(),
              status: oauthStatusLabel(env.homeConnectConnected),
            }),
          },
        ]
      : []),
    ...(showSomfy
      ? [
          {
            label: t('guide.chkSomfyLabel'),
            ok: env.somfyConfigured,
            detail: t('guide.chkSomfyDetail', { region: env.somfyRegion.toUpperCase() }),
          },
        ]
      : []),
    ...(showDaikin
      ? [
          {
            label: t('guide.chkDaikinLabel'),
            ok: env.daikinConfigured,
            detail: oauthStatusLabel(env.daikinConnected),
          },
        ]
      : []),
    ...(showXSense
      ? [
          {
            label: t('guide.chkXSenseLabel'),
            ok: env.xsenseConfigured,
            detail: t('guide.chkXSenseDetail'),
          },
        ]
      : []),
    ...(showXiaomi
      ? [
          {
            label: t('guide.chkXiaomiLabel'),
            ok: env.xiaomiConnected || env.xiaomiConfigured,
            detail: env.xiaomiConnected
              ? t('guide.chkXiaomiConnected', { region: env.xiaomiRegion.toUpperCase() })
              : t('guide.chkXiaomiReady', { region: env.xiaomiRegion.toUpperCase() }),
          },
        ]
      : []),
    ...(showGoogleHomeApi
      ? [
          {
            label: t('guide.chkGoogleLabel'),
            ok:
              env.googleHomeConfigured &&
              (env.googleHomeMode !== 'sdm' || env.googleSdmProjectConfigured),
            detail: googleOAuthDetail,
          },
        ]
      : []),
    ...(showConsoApi
      ? [
          {
            label: t('guide.chkConsoLabel'),
            ok: Boolean(env.consoApiConfigured),
            detail: env.consoApiConnected
              ? t('guide.chkConsoConnected', { prm: env.consoApiPrmMasked ?? '—' })
              : t('guide.chkConsoConfigured', { prm: env.consoApiPrmMasked ?? '—' }),
          },
        ]
      : []),
    {
      label: t('guide.chkPwdLabel'),
      ok: env.appPasswordConfigured,
      detail: env.appPasswordConfigured ? t('guide.chkPwdActive') : t('guide.chkPwdOpen'),
    },
    {
      label: t('guide.chkCronLabel'),
      ok: env.scheduleSecretConfigured,
      detail: env.scheduleSecretConfigured ? t('guide.chkCronActive') : t('guide.chkCronMissing'),
    },
  ];

  return (
    <div className="space-y-6">
      {locale !== 'fr' && (
        <AlertBanner tone="info">{t('guide.langNote')}</AlertBanner>
      )}

      {/* Checklist dynamique */}
      <Card padded={false} className="p-6">
        <h2 className="text-base font-semibold text-white mb-1">
          {t('guide.checklistTitle')}
        </h2>
        <p className="text-xs text-slate-400 mb-4">
          {t('guide.checklistSub')}
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {checklist.map((item) => (
            <div
              key={item.label}
              className={`flex items-start gap-3 rounded-xl border p-3.5 ${item.ok
                ? 'border-emerald-500/30 bg-emerald-500/10'
                : 'border-slate-800 bg-slate-950/60'
                }`}
            >
              {item.ok ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <CircleDashed className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="text-xs font-semibold text-white">{item.label}</div>
                <div className="text-[11px] text-slate-400 mt-0.5">{item.detail}</div>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Sauvegarde & Restauration compressée (.json.gz) */}
      <BackupRestoreCard data={data} onRefresh={onRefresh} />

      {/* Étape 1 : Tuya IoT Cloud */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="rounded-xl bg-indigo-500/15 p-2 text-indigo-400">
            <Cloud className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">
              {t('guide.step1Title')}
            </h3>
            <p className="text-xs text-slate-400">
              {t('guide.step1Sub')}
            </p>
          </div>
        </div>

        <ol className="list-decimal list-inside space-y-2.5 text-xs text-slate-300 leading-relaxed">
          <li>
            Connectez-vous sur <strong>iot.tuya.com</strong> → <strong>Cloud</strong> →{' '}
            <strong>Development</strong> → <strong>Create Cloud Project</strong>.
          </li>
          <li>
            Choisissez <strong>Smart Home</strong> comme Industry et{' '}
            <strong>Smart Home</strong> comme Development Method.
          </li>
          <li>
            <strong>Data Center :</strong> sélectionnez <strong>Central Europe</strong> (<code>TUYA_REGION=eu</code>,
            le plus courant en France) ou <strong>Western Europe</strong> (<code>TUYA_REGION=weu</code>).
            <span className="text-amber-300"> Attention : le Data Center doit correspondre à votre pays dans l&apos;app Smart Life.</span>
          </li>
          <li>
            À l&apos;écran <em>Authorize API Services</em>, assurez-vous d&apos;activer ces APIs gratuites :
            <ul className="list-disc list-inside ml-5 mt-1 text-slate-400 space-y-0.5">
              <li><strong>IoT Core</strong> (indispensable : lecture des statuts en batch + pièces v2)</li>
              <li><strong>Authorization Token Management</strong></li>
              <li><strong>Smart Home Basic Service</strong> <em>(si disponible dans votre catalogue d&apos;APIs)</em></li>
            </ul>
          </li>
          <li>
            Dans l&apos;onglet <strong>Devices</strong> → <strong>Link Tuya App Account</strong> →{' '}
            <strong>Add App Account</strong>, scannez le QR code avec votre application mobile{' '}
            <em>Smart Life</em> ou <em>Tuya Smart</em>.
          </li>
          <li>
            Relevez votre <strong>UID</strong> affiché dans la liste des comptes liés (<code>TUYA_USER_UID</code>),
            ainsi que l&apos;<strong>Access ID</strong> et l&apos;<strong>Access Secret</strong> dans l&apos;onglet{' '}
            <strong>Overview</strong>.
          </li>
        </ol>
      </div>

      {/* Étape 2 : Neon Postgres */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="rounded-xl bg-emerald-500/15 p-2 text-emerald-400">
            <Database className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">
              {t('guide.step2Title')}
            </h3>
            <p className="text-xs text-slate-400">
              {t('guide.step2Sub')}
            </p>
          </div>
        </div>

        <ol className="list-decimal list-inside space-y-2 text-xs text-slate-300">
          <li>
            Créez un projet sur <strong>neon.tech</strong> (région <code>eu-central-1</code> Francfort) ou
            ajoutez l&apos;intégration <strong>Neon</strong> dans votre projet Vercel.
          </li>
          <li>
            Ajoutez <code>DATABASE_URL</code> dans vos variables d&apos;environnement Vercel (et dans{' '}
            <code>.env.local</code> en local).
          </li>
          <li>
            Exécutez une fois la commande suivante pour créer ou mettre à jour les 8 tables (
            <code>rooms</code>, <code>devices</code>, <code>metric_readings</code>,{' '}
            <code>tariff_periods</code>, <code>collection_logs</code>, <code>automations</code>,{' '}
            <code>vendor_connections</code>, <code>device_vendor_links</code>) :
          </li>
        </ol>

        <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 px-4 py-2.5 font-mono text-xs text-emerald-300">
          <span className="flex items-center gap-2">
            <Terminal className="h-3.5 w-3.5 text-slate-500" />
            npm run db:push
          </span>
          <button
            onClick={() => copyText('dbpush', 'npm run db:push')}
            className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:text-white flex items-center gap-1"
          >
            {copiedKey === 'dbpush' ? (
              <>
                <Check className="h-3 w-3 text-emerald-400" />
                {t('guide.copied')}
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                {t('guide.copy')}
              </>
            )}
          </button>
        </div>
      </div>

      {/* Étape 3 : Schedule cron-job.org */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="rounded-xl bg-amber-500/15 p-2 text-amber-400">
            <Clock className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">
              {t('guide.step3Title')}
            </h3>
            <p className="text-xs text-slate-400">
              {t('guide.step3Sub')}
            </p>
          </div>
        </div>

        <div className="space-y-3 text-xs text-slate-300">
          <p>
            Créez un job gratuit sur <strong>cron-job.org</strong> avec les paramètres suivants :
          </p>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-4 py-2.5">
              <div>
                <div className="text-[10px] uppercase text-slate-500">URL à appeler (GET ou POST)</div>
                <div className="font-mono text-indigo-300 break-all">{scheduleUrl}</div>
              </div>
              <button
                onClick={() => copyText('url', scheduleUrl)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:text-white flex items-center gap-1"
              >
                {copiedKey === 'url' ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    {t('guide.copied')}
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    {t('guide.copy')}
                  </>
                )}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-4 py-2.5">
              <div>
                <div className="text-[10px] uppercase text-slate-500">Planification</div>
                <div className="font-mono text-slate-200">Every 30 minutes (*/30 * * * *)</div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-4 py-2.5">
              <div>
                <div className="text-[10px] uppercase text-slate-500 flex items-center gap-1">
                  <Shield className="h-3 w-3 text-emerald-400" /> Header HTTP personnalisé
                </div>
                <div className="font-mono text-emerald-300">
                  Authorization: Bearer VOTRE_SCHEDULE_SECRET
                </div>
              </div>
              <button
                onClick={() => copyText('header', 'Authorization: Bearer VOTRE_SCHEDULE_SECRET')}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:text-white flex items-center gap-1"
              >
                {copiedKey === 'header' ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    {t('guide.copied')}
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    {t('guide.copy')}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      <VendorCloudSetupPartA
        env={env}
        showKasa={showKasa}
        showHomeConnect={showHomeConnect}
        showSomfy={showSomfy}
        hcRedirectUri={hcRedirectUri}
        localHcRedirectUri={localHcRedirectUri}
        copiedKey={copiedKey}
        copyText={copyText}
        onNavigateTab={onNavigateTab}
      />

      <VendorCloudSetupPartB
        env={env}
        showDaikin={showDaikin}
        showXSense={showXSense}
        showXiaomi={showXiaomi}
        showConsoApi={showConsoApi}
        daikinRedirectUri={daikinRedirectUri}
        copiedKey={copiedKey}
        copyText={copyText}
        onNavigateTab={onNavigateTab}
      />

      {showGoogleHomeApi && (
        <GoogleHomeSetupSection
          env={env}
          googleGuideMode={googleGuideMode}
          setGoogleGuideMode={setGoogleGuideMode}
          googleRedirectUri={googleRedirectUri}
          localGoogleRedirectUri={localGoogleRedirectUri}
          copiedKey={copiedKey}
          copyText={copyText}
          onNavigateTab={onNavigateTab}
        />
      )}
    </div>
  );
}
