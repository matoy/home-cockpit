'use client';

import {
  ArrowRight,
  Check,
  Cloud,
  Copy,
  ExternalLink,
  KeyRound,
  Wrench,
} from 'lucide-react';
import { useI18n } from '@/components/I18nProvider';
import type { EnvStatus, TabId } from '@/types';

interface VendorCloudSetupPartAProps {
  env: EnvStatus;
  showKasa: boolean;
  showHomeConnect: boolean;
  showSomfy: boolean;
  hcRedirectUri: string;
  localHcRedirectUri: string;
  copiedKey: string | null;
  copyText: (key: string, text: string) => void;
  onNavigateTab?: (tab: TabId) => void;
}

export function VendorCloudSetupPartA({
  env,
  showKasa,
  showHomeConnect,
  showSomfy,
  hcRedirectUri,
  localHcRedirectUri,
  copiedKey,
  copyText,
  onNavigateTab,
}: VendorCloudSetupPartAProps) {
  const { t } = useI18n();

  return (
    <>
      {/* Étape Kasa Cloud (toujours visible dans Guide Setup, repliable) */}
      <div
        id="setup-kasa-cloud"
        className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-4 scroll-mt-24"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="rounded-xl bg-teal-500/15 p-2 text-teal-400">
              <Cloud className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">
                {t('guide.kasaTitle')}
              </h3>
              <p className="text-xs text-slate-400">
                {t('guide.kasaSub')}
              </p>
            </div>
          </div>

          <span
            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${env.kasaConfigured
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
              : 'border-slate-700 bg-slate-800 text-slate-400'
              }`}
          >
            {env.kasaConfigured
              ? `${t('common.configured')} (${env.kasaRegion.toUpperCase()})`
              : t('guide.optionalNotConfigured')}
          </span>
        </div>

        <details
          id="setup-kasa-details"
          open={showKasa}
          className="group rounded-xl border border-slate-800/90 bg-slate-950/40 p-4"
        >
          <summary className="cursor-pointer select-none text-xs font-medium text-teal-300 hover:text-teal-200 flex items-center justify-between gap-2">
            <span>{t('guide.kasaSummary')}</span>
            <span className="text-[11px] text-slate-400 group-open:hidden">
              {t('guide.clickToExpand')}
            </span>
            <span className="text-[11px] text-slate-400 hidden group-open:inline">
              {t('guide.clickToCollapse')}
            </span>
          </summary>

          <div className="mt-4 space-y-4">
            <ol className="list-decimal list-inside space-y-2 text-xs text-slate-300 leading-relaxed">
              <li>
                Ajoutez vos identifiants de compte TP-Link / Kasa dans <code>.env.local</code> et
                sur Vercel : <code>KASA_EMAIL</code>, <code>KASA_PASSWORD</code> et{' '}
                <code>KASA_REGION=&quot;eu&quot;</code> (<code>eu</code>, <code>us</code>,{' '}
                <code>ap</code> ou <code>global</code>).
              </li>
              <li>
                <strong className="text-amber-300">Important (erreur -20675) :</strong> désactivez
                la double authentification (<strong>2FA / MFA</strong>) dans l&apos;application
                mobile Kasa/Tapo afin que l&apos;API cloud puisse authentifier votre session
                automatiquement.
              </li>
              <li>
                <strong>Mesures énergétiques &amp; multiprises :</strong> les prises équipées
                d&apos;un compteur (HS110, KP115, KP125, HS300) remontent automatiquement puissance
                (W), tension (V) et cumul kWh à chaque collecte, y compris chaque prise individuelle
                d&apos;une multiprise HS300.
              </li>
              <li>
                <strong>Pièces et groupes Kasa :</strong> si votre compte Kasa Cloud expose des
                groupes ou pièces, ils sont importés dans <strong>Pièces</strong>. À défaut,
                assignez librement la pièce de chaque appareil depuis <strong>Appareils</strong>.
              </li>
            </ol>

            <div className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5 text-teal-400" />
                  Variables d&apos;environnement TP-Link Kasa Cloud
                </span>
                <button
                  type="button"
                  onClick={() =>
                    copyText(
                      'kasa-env',
                      'KASA_EMAIL="votre-email@exemple.com"\nKASA_PASSWORD="votre-mot-de-passe"\nKASA_REGION="eu"'
                    )
                  }
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:text-white flex items-center gap-1"
                >
                  {copiedKey === 'kasa-env' ? (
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
              <pre className="font-mono text-[11px] text-teal-300 overflow-x-auto leading-relaxed">
                {`KASA_EMAIL="votre-email@exemple.com"
KASA_PASSWORD="votre-mot-de-passe"
KASA_REGION="eu" # eu, us, ap ou global`}
              </pre>
            </div>

            {onNavigateTab && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigateTab('systems')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 hover:bg-teal-500 px-3 py-1.5 text-xs font-medium text-white transition"
                >
                  {t('guide.syncKasaSystems')}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('rooms')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 hover:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition"
                >
                  {t('guide.syncKasaRooms')}
                  <ArrowRight className="h-3.5 w-3.5 text-teal-400" />
                </button>
              </div>
            )}
          </div>
        </details>
      </div>

      {/* Étape Siemens Home Connect (toujours visible dans Guide Setup, repliable) */}
      <div
        id="setup-home-connect"
        className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-5 scroll-mt-24"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="rounded-xl bg-cyan-500/15 p-2 text-cyan-400">
              <Cloud className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">
                {t('guide.hcTitle')}
              </h3>
              <p className="text-xs text-slate-400">
                {t('guide.hcSub')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {env.homeConnectConfigured ? (
              <>
                <span className="rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-0.5 font-medium text-emerald-300">
                  Env : {env.homeConnectEnv.toUpperCase()}
                </span>
                <span
                  className={`rounded-full border px-2.5 py-0.5 font-medium ${env.homeConnectConnected
                    ? 'border-cyan-500/30 bg-cyan-500/15 text-cyan-300'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                    }`}
                >
                  Session OAuth : {env.homeConnectConnected ? t('common.connected') : t('common.readyOAuth')}
                </span>
              </>
            ) : (
              <span className="rounded-full border border-slate-700 bg-slate-800 px-2.5 py-0.5 text-[10px] font-semibold text-slate-400">
                {t('guide.optionalNotConfigured')}
              </span>
            )}
          </div>
        </div>

        <details
          id="setup-home-connect-details"
          open={showHomeConnect}
          className="group rounded-xl border border-slate-800/90 bg-slate-950/40 p-4"
        >
          <summary className="cursor-pointer select-none text-xs font-medium text-cyan-300 hover:text-cyan-200 flex items-center justify-between gap-2">
            <span>{t('guide.hcSummary')}</span>
            <span className="text-[11px] text-slate-400 group-open:hidden">
              {t('guide.clickToExpand')}
            </span>
            <span className="text-[11px] text-slate-400 hidden group-open:inline">
              {t('guide.clickToCollapse')}
            </span>
          </summary>

          <div className="mt-4 space-y-3 text-xs text-slate-300 leading-relaxed">
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2">
              <div className="font-semibold text-white flex items-center justify-between gap-2">
                <span>Étape 1 — Créer / connecter votre compte développeur</span>
                <a
                  href="https://developer.home-connect.com"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-400 hover:text-cyan-300"
                >
                  developer.home-connect.com
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <ol className="list-decimal list-inside space-y-1 text-slate-300">
                <li>
                  Ouvrez <strong>developer.home-connect.com</strong> puis cliquez sur{' '}
                  <strong>Sign up</strong> (ou <strong>Log in</strong>).
                </li>
                <li>
                  Dans votre profil, si le champ{' '}
                  <strong>Default Home Connect User Account for Testing</strong> apparaît, saisissez
                  l&apos;adresse e-mail exacte de votre application mobile{' '}
                  <strong>Home Connect (SingleKey ID)</strong>,{' '}
                  <strong className="text-amber-300">tout en minuscules</strong>.
                </li>
              </ol>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2.5">
              <div className="font-semibold text-white">
                Étape 2 — Enregistrer l&apos;application (Applications → Register Application)
              </div>
              <ul className="list-disc list-inside space-y-1 text-slate-300">
                <li>
                  <strong>Application ID :</strong> un nom libre sans caractères spéciaux (ex.{' '}
                  <code>HomeCockpit</code>).
                </li>
                <li>
                  <strong>OAuth Flow :</strong> sélectionnez obligatoirement{' '}
                  <strong className="text-cyan-300">Authorization Code Grant Flow</strong> (ne pas
                  utiliser Device Flow).
                </li>
                <li>
                  <strong>Home Connect User Account for Testing</strong> <em>(si présent)</em> :
                  e-mail en minuscules de votre compte mobile Home Connect où sont appairés vos
                  appareils Siemens.
                </li>
                <li>
                  <strong>One-Time Token :</strong> <strong>Off</strong> ·{' '}
                  <strong>Sync to China :</strong> <strong>Off</strong> (sauf appareils achetés en
                  Chine continentale) · <strong>Status :</strong> <strong>Enabled</strong>.
                </li>
                <li>
                  <strong>Redirect URIs :</strong> collez exactement l&apos;URL ci-dessous (aucun{' '}
                  <code>/</code> final), puis cliquez sur <strong>Save / Register</strong> :
                </li>
              </ul>

              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2">
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase text-slate-500">Redirect URI actuelle</div>
                    <div className="font-mono text-xs text-cyan-300 break-all">{hcRedirectUri}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText('hc-uri', hcRedirectUri)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:text-white flex items-center gap-1 shrink-0"
                  >
                    {copiedKey === 'hc-uri' ? (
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
                {hcRedirectUri !== localHcRedirectUri && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2">
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase text-slate-500">Redirect URI locale</div>
                      <div className="font-mono text-xs text-slate-300 break-all">
                        {localHcRedirectUri}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText('hc-uri-local', localHcRedirectUri)}
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:text-white flex items-center gap-1 shrink-0"
                    >
                      {copiedKey === 'hc-uri-local' ? (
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
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-1.5">
              <div className="font-semibold text-white">
                Étape 3 — Récupérer Client ID &amp; Client Secret
              </div>
              <p className="text-slate-300">
                De retour sur <strong>Applications</strong>, cliquez sur <strong>Details</strong>{' '}
                sur votre application puis copiez immédiatement <strong>Client ID</strong> et{' '}
                <strong>Client Secret</strong>.
              </p>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-white flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5 text-cyan-400" />
                  Étape 4 — Renseigner .env.local (et Vercel) puis redémarrer
                </span>
                <button
                  type="button"
                  onClick={() =>
                    copyText(
                      'hc-env',
                      'SIEMENS_HOME_CONNECT_CLIENT_ID="votre-client-id"\nSIEMENS_HOME_CONNECT_CLIENT_SECRET="votre-client-secret"\nSIEMENS_HOME_CONNECT_ENV="prod"'
                    )
                  }
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:text-white flex items-center gap-1"
                >
                  {copiedKey === 'hc-env' ? (
                    <Check className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  {copiedKey === 'hc-env' ? t('guide.copied') : t('guide.copy')}
                </button>
              </div>
              <pre className="font-mono text-[11px] text-cyan-300 overflow-x-auto leading-relaxed">
{`SIEMENS_HOME_CONNECT_CLIENT_ID="votre-client-id"
SIEMENS_HOME_CONNECT_CLIENT_SECRET="votre-client-secret"
SIEMENS_HOME_CONNECT_ENV="prod" # prod, simulator ou cn`}
              </pre>
              <p className="text-[11px] text-slate-400">
                Sauvegardez <code>.env.local</code> et redémarrez <code>npm run dev</code> (ou
                redéployez sur Vercel) pour prendre en compte les variables.
              </p>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-1.5">
              <div className="font-semibold text-white">
                Étape 5 — Connecter (SingleKey ID) et synchroniser
              </div>
              <ol className="list-decimal list-inside space-y-1 text-slate-300">
                <li>
                  Ouvrez l&apos;onglet <strong>Appareils</strong> puis cliquez sur{' '}
                  <strong>Connecter Home Connect</strong>.
                </li>
                <li>
                  Authentifiez-vous avec votre <strong>SingleKey ID</strong> (compte mobile Home
                  Connect) et validez les droits demandés (<code>IdentifyAppliance</code>,{' '}
                  <code>Monitor</code>, <code>Settings</code> — zéro permission <code>Control</code>).
                </li>
                <li>
                  De retour sur le cockpit avec le badge vert <strong>Connecté</strong>, cliquez sur{' '}
                  <strong>Synchroniser Home Connect</strong>.
                </li>
              </ol>
            </div>
          </div>

          <details className="mt-3 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 text-xs">
            <summary className="cursor-pointer select-none font-semibold text-slate-200 flex items-center gap-2">
              <Wrench className="h-3.5 w-3.5 text-amber-400" />
              Dépannage, pièges courants &amp; quotas Home Connect
            </summary>
            <ul className="mt-2.5 space-y-1.5 text-[11px] text-slate-300 list-disc list-inside leading-relaxed">
              <li>
                <code>redirect_uri_mismatch</code> : l&apos;URL saisie dans{' '}
                <strong>Redirect URIs</strong> doit être strictement identique (<code>http</code> vs{' '}
                <code>https</code>, port <code>:3000</code>, aucun <code>/</code> final).
              </li>
              <li>
                <code>unauthorized_client</code> : vérifiez que <strong>OAuth Flow</strong> est bien
                sur <strong>Authorization Code Grant Flow</strong> et <strong>Status</strong> sur{' '}
                <strong>Enabled</strong>.
              </li>
              <li>
                <strong>Délai d&apos;activation BSH :</strong> après avoir cliqué sur{' '}
                <strong>Save</strong> sur <code>developer.home-connect.com</code>, attendez 1 à 2
                minutes avant le premier test OAuth.
              </li>
              <li>
                <strong>Aucun appareil remonté :</strong> vérifiez que vos appareils Siemens sont bien
                appairés dans l&apos;application mobile Home Connect avec le même{' '}
                <strong>SingleKey ID</strong> (et en minuscules côté portail développeur).
              </li>
              <li>
                <strong>Quotas API BSH :</strong> limite de 1 000 requêtes/jour et 50 req/min. La
                collecte réutilise le jeton OAuth pendant 24 h et n&apos;interroge ni les appareils
                hors ligne ni les paramètres superflus lors du cron.
              </li>
              <li>
                <strong>Simulateur :</strong> basculez{' '}
                <code>SIEMENS_HOME_CONNECT_ENV=&quot;simulator&quot;</code> (ou le sélecteur avant
                connexion) pour tester des appareils virtuels Siemens sur{' '}
                <code>simulator.home-connect.com</code>.
              </li>
              <li>
                <strong>Énergie W/kWh :</strong> l&apos;API publique Home Connect n&apos;expose pas
                la puissance en watts ; si votre appareil est sur une prise Tuya/Kasa, utilisez{' '}
                <strong>Lier → Fusionner</strong> dans Appareils.
              </li>
              <li>
                <strong>IP / MAC Siemens :</strong> l&apos;adresse MAC est extraite automatiquement
                du <code>haId</code> BSH lorsqu&apos;il se termine par les 12 chiffres hexadécimaux (ex.{' '}
                <code>68:A4:0E:...</code>). L&apos;API cloud Home Connect n&apos;expose pas l&apos;IP
                locale ; vous pouvez la saisir manuellement via le bouton <strong>DP</strong> dans{' '}
                <strong>Appareils</strong> (en utilisant la MAC pour la repérer sur votre box/routeur), et elle sera conservée lors des synchronisations suivantes.
              </li>
            </ul>
          </details>

          {onNavigateTab && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigateTab('systems')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 px-3 py-1.5 text-xs font-medium text-white transition"
              >
                {t('guide.syncHcSystems')}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </details>
      </div>

      {/* Étape Somfy Cloud (toujours visible dans Guide Setup, repliable) */}
      <div
        id="setup-somfy"
        className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-4 scroll-mt-24"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="rounded-xl bg-amber-500/15 p-2 text-amber-400">
              <Cloud className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">
                {t('guide.somfyTitle')}
              </h3>
              <p className="text-xs text-slate-400">
                {t('guide.somfySub')}
              </p>
            </div>
          </div>

          <span
            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${env.somfyConfigured
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
              : 'border-slate-700 bg-slate-800 text-slate-400'
              }`}
          >
            {env.somfyConfigured
              ? `${t('common.configured')} (${env.somfyRegion.toUpperCase()})`
              : t('guide.optionalNotConfigured')}
          </span>
        </div>

        <details
          id="setup-somfy-details"
          open={showSomfy}
          className="group rounded-xl border border-slate-800/90 bg-slate-950/40 p-4"
        >
          <summary className="cursor-pointer select-none text-xs font-medium text-amber-300 hover:text-amber-200 flex items-center justify-between gap-2">
            <span>{t('guide.somfySummary')}</span>
            <span className="text-[11px] text-slate-400 group-open:hidden">
              {t('guide.clickToExpand')}
            </span>
            <span className="text-[11px] text-slate-400 hidden group-open:inline">
              {t('guide.clickToCollapse')}
            </span>
          </summary>

          <div className="mt-4 space-y-4 text-xs text-slate-300 leading-relaxed">
            <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3.5 text-[11px] text-amber-100/90 space-y-1">
              <div>
                <strong>Architecture 100 % cloud &amp; lecture seule :</strong> le Kit de
                connectivité Somfy ne propose pas d&apos;API locale (réservée à TaHoma Switch). Le
                cockpit utilise donc uniquement <code>POST /login</code> (cookie{' '}
                <code>JSESSIONID</code> chiffré en AES-256-GCM en base pour éviter les blocages anti
                brute-force) puis <code>GET /setup</code>. Aucune commande d&apos;ouverture ou de
                fermeture (<code>/exec/apply</code>) n&apos;est jamais appelée.
              </div>
              <div>
                <strong>io-homecontrol vs RTS :</strong> les volets <strong>io</strong> remontent
                leur position exacte (%) et la qualité du signal ; les appareils <strong>RTS</strong>{' '}
                sont unidirectionnels (ils s&apos;affichent dans <strong>Volets &amp; Stores</strong>{' '}
                avec l&apos;indicateur <em>RTS unidirectionnel</em>). Les pièces TaHoma sont
                importables dans <strong>Pièces</strong> sans toucher à vos cibles °C/%.
              </div>
            </div>

            <ol className="list-decimal list-inside space-y-2">
              <li>
                Dans l&apos;application mobile <strong>TaHoma by Somfy</strong>, vérifiez que votre{' '}
                <strong>Kit de connectivité</strong> apparaît en ligne et que vos volets/stores sont
                affectés aux bonnes pièces.
              </li>
              <li>
                Utilisez votre adresse e-mail et votre mot de passe de compte <strong>Somfy</strong>.{' '}
                <span className="text-amber-300">
                  Note : si vous vous connectez habituellement via « Continuer avec Google / Apple »,
                  définissez d&apos;abord un mot de passe Somfy dédié via « Mot de passe oublié »
                  dans TaHoma ou sur somfy.fr.
                </span>
              </li>
              <li>
                Ajoutez les variables ci-dessous dans <code>.env.local</code> et sur Vercel (Project
                Settings → Environment Variables), puis redémarrez/redéployez.
              </li>
              <li>
                Dans l&apos;onglet <strong>Appareils</strong>, cliquez sur{' '}
                <strong>Synchroniser Somfy</strong> (et <strong>Synchroniser pièces Somfy</strong>{' '}
                dans <strong>Pièces</strong> si souhaité), puis consultez le nouvel onglet{' '}
                <strong>Volets &amp; Stores</strong>.
              </li>
            </ol>

            <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-slate-400">
                  <KeyRound className="h-3.5 w-3.5 text-amber-400" />
                  Variables Somfy Cloud (.env.local / Vercel)
                </div>
                <button
                  type="button"
                  onClick={() =>
                    copyText(
                      'somfy-env',
                      'SOMFY_EMAIL="votre-email@exemple.com"\nSOMFY_PASSWORD="votre-mot-de-passe"\nSOMFY_REGION="eu"'
                    )
                  }
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:text-white flex items-center gap-1"
                >
                  {copiedKey === 'somfy-env' ? (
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
              <pre className="font-mono text-[11px] text-amber-300 overflow-x-auto leading-relaxed">
                {`SOMFY_EMAIL="votre-email@exemple.com"
SOMFY_PASSWORD="votre-mot-de-passe"
SOMFY_REGION="eu" # eu (Europe / France), na (Amérique du Nord) ou oc (Océanie)
# SOMFY_CLOUD_URL="" # Optionnel : surcharge l'URL Overkiz enduserAPI
# SOMFY_GATEWAY_IP="" # Optionnel : repli IP passerelle si Overkiz renvoie "N/A"
# SOMFY_GATEWAY_MAC="" # Optionnel : repli MAC passerelle si masquée par Overkiz`}
              </pre>
              <p className="text-[11px] text-slate-400">
                L&apos;adresse IP et l&apos;adresse MAC de la passerelle Kit de connectivité sont
                extraites automatiquement de <code>/setup</code> lorsqu&apos;Overkiz les expose ;
                renseignez <code>SOMFY_GATEWAY_IP</code> / <code>SOMFY_GATEWAY_MAC</code> en repli
                si Overkiz renvoie <code>N/A</code>.
              </p>
            </div>

            <details className="rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 text-xs">
              <summary className="cursor-pointer select-none font-semibold text-slate-200 flex items-center gap-2">
                <Wrench className="h-3.5 w-3.5 text-amber-400" />
                Dépannage Somfy / Overkiz Cloud
              </summary>
              <ul className="mt-2.5 space-y-1.5 text-[11px] text-slate-300 list-disc list-inside leading-relaxed">
                <li>
                  <code>HTTP 429 / TOO_MANY_REQUESTS</code> : Overkiz bloque temporairement les
                  connexions pendant 15 à 30 minutes en cas d&apos;appels <code>/login</code>{' '}
                  répétés. Attendez avant de relancer ; en fonctionnement normal, le cockpit réutilise
                  la session <code>JSESSIONID</code> chiffrée sans rappeler <code>/login</code>.
                </li>
                <li>
                  <code>AUTHENTICATION_ERROR / BAD_CREDENTIALS</code> : vérifiez que{' '}
                  <code>SOMFY_EMAIL</code> / <code>SOMFY_PASSWORD</code> fonctionnent dans
                  l&apos;application TaHoma et que <code>SOMFY_REGION</code> vaut bien{' '}
                  <code>eu</code> pour la France.
                </li>
                <li>
                  <strong>Aucun pourcentage sur stores RTS :</strong> comportement normal du
                  protocole radio Somfy RTS (unidirectionnel sans retour d&apos;état). Les volets{' '}
                  <strong>io</strong> et les moteurs tubulaires Tuya remontent bien leur %
                  d&apos;ouverture/fermeture.
                </li>
              </ul>
            </details>

            {onNavigateTab && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigateTab('systems')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 px-3 py-1.5 text-xs font-medium text-white transition"
                >
                  {t('guide.syncSomfySystems')}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('covers')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 hover:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition"
                >
                  {t('guide.openCovers')}
                  <ArrowRight className="h-3.5 w-3.5 text-amber-400" />
                </button>
              </div>
            )}
          </div>
        </details>
      </div>
    </>
  );
}
