'use client';

import { ArrowRight, Check, Cloud, Copy, ExternalLink, KeyRound } from 'lucide-react';
import { useI18n } from '@/components/I18nProvider';
import type { EnvStatus, TabId } from '@/types';

interface VendorCloudSetupPartBProps {
  env: EnvStatus;
  showDaikin: boolean;
  showXSense: boolean;
  showXiaomi: boolean;
  showConsoApi: boolean;
  daikinRedirectUri: string;
  copiedKey: string | null;
  copyText: (key: string, text: string) => void;
  onNavigateTab?: (tab: TabId) => void;
}

export function VendorCloudSetupPartB({
  env,
  showDaikin,
  showXSense,
  showXiaomi,
  showConsoApi,
  daikinRedirectUri,
  copiedKey,
  copyText,
  onNavigateTab,
}: VendorCloudSetupPartBProps) {
  const { t } = useI18n();

  return (
    <>
      {/* Étape Daikin Onecta Cloud (toujours visible dans Guide Setup, repliable) */}
      <div
        id="setup-daikin"
        className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-4 scroll-mt-24"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="rounded-xl bg-blue-500/15 p-2 text-blue-400">
              <Cloud className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">
                {t('guide.daikinTitle')}
              </h3>
              <p className="text-xs text-slate-400">
                {t('guide.daikinSub')}
              </p>
            </div>
          </div>

          <span
            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
              env.daikinConnected
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : env.daikinConfigured
                  ? 'border-blue-500/40 bg-blue-500/15 text-blue-300'
                  : 'border-slate-700 bg-slate-800 text-slate-400'
            }`}
          >
            {env.daikinConnected
              ? t('common.connected')
              : env.daikinConfigured
                ? t('common.readyOAuth')
                : t('guide.optionalNotConfigured')}
          </span>
        </div>

        <details
          id="setup-daikin-details"
          open={showDaikin}
          className="group rounded-xl border border-slate-800/90 bg-slate-950/40 p-4"
        >
          <summary className="cursor-pointer select-none text-xs font-medium text-blue-300 hover:text-blue-200 flex items-center justify-between gap-2">
            <span>{t('guide.daikinSummary')}</span>
            <span className="text-[11px] text-slate-400 group-open:hidden">
              {t('guide.clickToExpand')}
            </span>
            <span className="text-[11px] text-slate-400 hidden group-open:inline">
              {t('guide.clickToCollapse')}
            </span>
          </summary>

          <div className="mt-4 space-y-4 text-xs text-slate-300 leading-relaxed">
            <ol className="list-decimal list-inside space-y-2">
              <li>
                Connectez-vous au{' '}
                <a
                  href="https://developer.cloud.daikineurope.com/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-blue-400 hover:text-blue-300 inline-flex items-center gap-1 underline"
                >
                  Portail Développeur Daikin Cloud
                  <ExternalLink className="h-3 w-3" />
                </a>{' '}
                avec le même compte Daikin Onecta que votre application mobile.
              </li>
              <li>
                Ouvrez <strong>My Apps → Create a new app</strong>, donnez un nom (ex.{' '}
                <code>Home Cockpit</code>) et renseignez une <strong>Redirect URI en HTTPS</strong>{' '}
                (ex. votre URL Vercel en <code>https://…</code> ci-dessous). Daikin refuse{' '}
                <code>http://localhost</code> en clair.
              </li>
              <li>
                Copiez le <strong>Client ID</strong> et le <strong>Client Secret</strong> dans{' '}
                <code>.env.local</code> et dans les variables d&apos;environnement Vercel.
              </li>
              <li>
                <strong>Connexion :</strong> sur Vercel HTTPS, cliquez simplement sur{' '}
                <strong>Connecter Daikin (OAuth)</strong> dans <strong>Appareils</strong>.{' '}
                <em>Astuce local (<code>http://localhost:3000</code>) :</em> lancez OAuth avec{' '}
                <code>DAIKIN_REDIRECT_URI</code> pointant vers une URL HTTPS (ex.{' '}
                <code>https://localhost:3000/api/vendors/daikin/oauth/callback</code> ou votre URL
                Vercel), puis après redirection copiez l&apos;URL de la barre d&apos;adresse et collez-la
                dans <strong>« Tester en local : coller l&apos;URL ou le code OAuth »</strong>.
              </li>
            </ol>

            <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] uppercase tracking-wide text-slate-400">
                  Redirect URI OAuth à déclarer chez Daikin (HTTPS requis)
                </span>
                <button
                  type="button"
                  onClick={() => copyText('daikin-redirect', daikinRedirectUri)}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:text-white flex items-center gap-1"
                >
                  {copiedKey === 'daikin-redirect' ? (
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
              <code className="block font-mono text-[11px] text-blue-300 break-all">
                {daikinRedirectUri}
              </code>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-slate-400">
                  <KeyRound className="h-3.5 w-3.5 text-blue-400" />
                  Variables Daikin Onecta (.env.local / Vercel)
                </div>
                <button
                  type="button"
                  onClick={() =>
                    copyText(
                      'daikin-env',
                      'DAIKIN_CLIENT_ID="votre_client_id_daikin"\nDAIKIN_CLIENT_SECRET="votre_client_secret_daikin"'
                    )
                  }
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:text-white flex items-center gap-1"
                >
                  {copiedKey === 'daikin-env' ? (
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
              <pre className="font-mono text-[11px] text-blue-300 overflow-x-auto leading-relaxed">
                {`DAIKIN_CLIENT_ID="votre_client_id_daikin"
DAIKIN_CLIENT_SECRET="votre_client_secret_daikin"
# DAIKIN_REDIRECT_URI="" # Optionnel : surcharge HTTPS si vous testez en local`}
              </pre>
              <p className="text-[11px] text-slate-400">
                <strong>Quotas &amp; calculs :</strong> Daikin limite l&apos;API publique à{' '}
                <strong>200 requêtes/jour</strong>. Chaque collecte n&apos;effectue qu&apos;<strong>un seul appel</strong>{' '}
                <code>GET /v1/gateway-devices</code> (~48/jour avec le cron 30 min). Les relevés{' '}
                <code>kWh</code> et <code>°C / %</code> alimentent automatiquement <strong>Énergie</strong> et{' '}
                <strong>Climat</strong> (utilisez <strong>Exclure</strong> dans Appareils si vous avez déjà une sonde murale).
              </p>
            </div>

            {onNavigateTab && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigateTab('systems')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 px-3 py-1.5 text-xs font-medium text-white transition"
                >
                  {t('guide.connectDaikinSystems')}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('hvac')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 hover:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition"
                >
                  {t('guide.openHvac')}
                  <ArrowRight className="h-3.5 w-3.5 text-blue-400" />
                </button>
              </div>
            )}
          </div>
        </details>
      </div>

      {/* Étape X-Sense Home Security (repliable) */}
      <div
        id="setup-xsense"
        className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-5 scroll-mt-24"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="rounded-xl bg-rose-500/15 p-2 text-rose-400">
              <Cloud className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-white">
                {t('guide.xsenseTitle')}
              </h3>
              <p className="text-xs text-slate-400">
                {t('guide.xsenseSub')}
              </p>
            </div>
          </div>

          <span
            className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${
              env.xsenseConfigured
                ? 'bg-emerald-500/15 text-emerald-300'
                : 'bg-slate-800 text-slate-400'
            }`}
          >
            {env.xsenseConfigured ? t('common.configured') : t('guide.optionalNotConfigured')}
          </span>
        </div>

        <details
          id="setup-xsense-details"
          open={showXSense}
          className="group rounded-xl border border-slate-800 bg-slate-950/60"
        >
          <summary className="cursor-pointer list-none px-4 py-3 flex items-center justify-between text-xs font-medium text-slate-300 hover:text-white select-none">
            <span>{t('guide.xsenseSummary')}</span>
            <span className="text-[11px] text-slate-500 group-open:hidden">{t('guide.clickToExpand')}</span>
            <span className="text-[11px] text-slate-500 hidden group-open:inline">{t('guide.clickToCollapse')}</span>
          </summary>

          <div className="px-4 pb-4 pt-1 border-t border-slate-800/80 space-y-4">
            <ol className="list-decimal list-inside space-y-2 text-xs text-slate-300 leading-relaxed">
              <li>
                <strong>Important :</strong> X-Sense autorise une seule session active par compte.
                Créez un <strong>second compte e-mail gratuit</strong> dans l&apos;app X-Sense, puis
                partagez votre maison depuis votre compte principal (<em>Paramètres Maison → Membres</em>)
                afin de ne jamais déconnecter votre smartphone.
              </li>
              <li>
                Renseignez <code>XSENSE_EMAIL</code> et <code>XSENSE_PASSWORD</code> dans{' '}
                <code>.env.local</code> / Vercel, puis cliquez sur{' '}
                <strong>Synchroniser X-Sense</strong> dans <strong>Appareils</strong>.
              </li>
            </ol>

            <div className="rounded-xl border border-slate-800 bg-slate-950/90 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-400">
                  Variables X-Sense Security (.env.local / Vercel)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    copyText(
                      'xsense-env',
                      'XSENSE_EMAIL="compte-invite@exemple.com"\nXSENSE_PASSWORD="votre_mot_de_passe"'
                    )
                  }
                  className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-white transition"
                >
                  {copiedKey === 'xsense-env' ? (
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
              <pre className="font-mono text-[11px] text-rose-300 overflow-x-auto leading-relaxed">
                {`XSENSE_EMAIL="compte-invite@exemple.com"
XSENSE_PASSWORD="votre_mot_de_passe"`}
              </pre>
            </div>

            {onNavigateTab && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigateTab('systems')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 px-3 py-1.5 text-xs font-medium text-white transition"
                >
                  {t('guide.syncXSenseSystems')}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('security')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 hover:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition"
                >
                  {t('guide.openSecurity')}
                  <ArrowRight className="h-3.5 w-3.5 text-rose-400" />
                </button>
              </div>
            )}
          </div>
        </details>
      </div>

      {/* Étape Xiaomi Home / Mi Cloud (repliable) */}
      <div
        id="setup-xiaomi"
        className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-5 scroll-mt-24"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="rounded-xl bg-orange-500/15 p-2 text-orange-400">
              <Cloud className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-white">
                {t('guide.xiaomiTitle')}
              </h3>
              <p className="text-xs text-slate-400">
                {t('guide.xiaomiSub')} (<code>{env.xiaomiRegion.toUpperCase()}</code>)
              </p>
            </div>
          </div>

          <span
            className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${
              env.xiaomiConnected
                ? 'bg-emerald-500/15 text-emerald-300'
                : env.xiaomiConfigured
                  ? 'bg-amber-500/15 text-amber-300'
                  : 'bg-slate-800 text-slate-400'
            }`}
          >
            {env.xiaomiConnected
              ? `${t('common.connected')} (${env.xiaomiRegion.toUpperCase()})`
              : env.xiaomiConfigured
                ? t('common.configured')
                : 'QR'}
          </span>
        </div>

        <details
          id="setup-xiaomi-details"
          open={showXiaomi}
          className="group rounded-xl border border-slate-800 bg-slate-950/60"
        >
          <summary className="cursor-pointer list-none px-4 py-3 flex items-center justify-between text-xs font-medium text-slate-300 hover:text-white select-none">
            <span>{t('guide.xiaomiSummary')}</span>
            <span className="text-[11px] text-slate-500 group-open:hidden">{t('guide.clickToExpand')}</span>
            <span className="text-[11px] text-slate-500 hidden group-open:inline">{t('guide.clickToCollapse')}</span>
          </summary>

          <div className="px-4 pb-4 pt-1 border-t border-slate-800/80 space-y-4">
            <ol className="list-decimal list-inside space-y-2 text-xs text-slate-300 leading-relaxed">
              <li>
                <strong>Méthode la plus simple (QR Code) :</strong> dans l&apos;onglet{' '}
                <strong>Appareils</strong>, sélectionnez votre région (<code>de</code> pour Europe),
                cliquez sur <strong>Scanner QR Code Xiaomi</strong> et scannez le QR depuis l&apos;app
                mobile Xiaomi Home (<em>Profil → Scanner</em>). Les jetons sont chiffrés en base.
              </li>
              <li>
                <strong>Méthode alternative (.env + 2FA) :</strong> vous pouvez aussi renseigner{' '}
                <code>XIAOMI_USERNAME</code>, <code>XIAOMI_PASSWORD</code> et{' '}
                <code>XIAOMI_REGION=de</code> ci-dessous puis saisir le code 2FA si Xiaomi le demande.
              </li>
            </ol>

            <div className="rounded-xl border border-slate-800 bg-slate-950/90 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-400">
                  Variables optionnelles Xiaomi Home (.env.local / Vercel)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    copyText(
                      'xiaomi-env',
                      'XIAOMI_USERNAME="votre-email@exemple.com"\nXIAOMI_PASSWORD="votre_mot_de_passe"\nXIAOMI_REGION="de"'
                    )
                  }
                  className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-white transition"
                >
                  {copiedKey === 'xiaomi-env' ? (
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
              <pre className="font-mono text-[11px] text-orange-300 overflow-x-auto leading-relaxed">
                {`XIAOMI_USERNAME="votre-email@exemple.com"
XIAOMI_PASSWORD="votre_mot_de_passe"
XIAOMI_REGION="de" # de (Europe), cn, us, sg, ru ou i2`}
              </pre>
            </div>

            {onNavigateTab && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigateTab('systems')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 hover:bg-orange-500 px-3 py-1.5 text-xs font-medium text-white transition"
                >
                  {t('guide.connectXiaomiSystems')}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('security')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 hover:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition"
                >
                  {t('guide.openSecurity')}
                  <ArrowRight className="h-3.5 w-3.5 text-orange-400" />
                </button>
              </div>
            )}
          </div>
        </details>
      </div>

      {/* Étape Linky / Conso API (toujours visible dans Guide Setup, repliable) */}
      <div
        id="setup-conso-api"
        className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-4 scroll-mt-24"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="rounded-xl bg-lime-500/15 p-2 text-lime-400">
              <Cloud className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">{t('guide.consoTitle')}</h3>
              <p className="text-xs text-slate-400">{t('guide.consoSub')}</p>
            </div>
          </div>

          <span
            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
              env.consoApiConfigured
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-700 bg-slate-800 text-slate-400'
            }`}
          >
            {env.consoApiConfigured
              ? `${t('common.configured')}${env.consoApiPrmMasked ? ` (${env.consoApiPrmMasked})` : ''}`
              : t('guide.optionalNotConfigured')}
          </span>
        </div>

        <details
          id="setup-conso-api-details"
          open={showConsoApi}
          className="group rounded-xl border border-slate-800/90 bg-slate-950/40 p-4"
        >
          <summary className="cursor-pointer select-none text-xs font-medium text-lime-300 hover:text-lime-200 flex items-center justify-between gap-2">
            <span>{t('guide.consoSummary')}</span>
            <span className="text-[11px] text-slate-400 group-open:hidden">
              {t('guide.clickToExpand')}
            </span>
            <span className="text-[11px] text-slate-400 hidden group-open:inline">
              {t('guide.clickToCollapse')}
            </span>
          </summary>

          <div className="mt-4 space-y-4 text-xs text-slate-300 leading-relaxed">
            <div className="rounded-xl border border-lime-500/25 bg-lime-500/5 p-3.5 text-[11px] text-slate-300 space-y-1">
              <div>
                <strong>Compteur global &amp; « Autres / Non mesuré » :</strong> les relevés Linky
                alimentent automatiquement une table SQL dédiée (<code>meter_readings</code>). En vue
                globale, ils portent le total officiel du logement sur tous les jours publiés (≤ J-1)
                sans double comptage avec vos prises Tuya / Kasa / Daikin.
              </div>
              <div>
                <strong>Protection stricte anti-ban conso.boris.sh :</strong> 3 requêtes au premier
                import (365j quotidien, 365j puissance max VA, 7j courbe 30 min) puis au maximum{' '}
                <strong>1 synchro automatique par jour</strong> après 08h00 (Europe/Paris) si J-1
                manque.
              </div>
            </div>

            <ol className="list-decimal list-inside space-y-2">
              <li>
                Rendez-vous sur{' '}
                <a
                  href="https://conso.boris.sh/"
                  target="_blank"
                  rel="noreferrer"
                  className="text-lime-300 underline inline-flex items-center gap-1"
                >
                  conso.boris.sh <ExternalLink className="h-3 w-3" />
                </a>{' '}
                et connectez votre compte client Enedis pour accorder le consentement et copier votre
                <strong> Token Bearer</strong> ainsi que votre <strong>PRM à 14 chiffres</strong>.
              </li>
              <li>
                Renseignez-les directement dans l&apos;onglet <strong>Systèmes</strong> (carte{' '}
                <em>Linky (Conso API)</em>, stockage chiffré AES-256-GCM en base) ou via variables
                d&apos;environnement (<code>CONSO_API_TOKEN</code>, <code>CONSO_API_PRM</code>,{' '}
                <code>CONSO_API_SUBSCRIBED_KVA</code>).
              </li>
              <li>
                Lancez une première synchronisation : vos 365 derniers jours et pics VA apparaissent
                dans <strong>Vue d&apos;ensemble</strong> et <strong>Énergie &amp; Coûts</strong>.
              </li>
            </ol>

            {onNavigateTab && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigateTab('systems')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-lime-600 hover:bg-lime-500 px-3 py-1.5 text-xs font-medium text-white transition"
                >
                  {t('guide.syncConsoSystems')}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        </details>
      </div>
    </>
  );
}
