# Home Cockpit

[![CI (main)](https://github.com/matoy/home-cockpit/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/matoy/home-cockpit/actions/workflows/ci.yml?query=branch%3Amain)
[![CI (dev)](https://github.com/matoy/home-cockpit/actions/workflows/ci.yml/badge.svg?branch=dev)](https://github.com/matoy/home-cockpit/actions/workflows/ci.yml?query=branch%3Adev)
[![Test Coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/matoy/home-cockpit/badges/coverage.json)](vitest.config.mts)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)
[![Ecosystems: 9 Vendors + Manual](https://img.shields.io/badge/Ecosystems-9_Vendors_%2B_Manual-6366F1)](#supported-ecosystems)
[![i18n: EN | FR | ES | DE | IT](https://img.shields.io/badge/i18n-EN_%7C_FR_%7C_ES_%7C_DE_%7C_IT-10B981)](#key-features)
[![Auth: OIDC SSO / Password](https://img.shields.io/badge/Auth-OIDC_SSO_%2F_Password-F59E0B)](docs/AUTH_IDP.md)

[![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=000000)](https://react.dev/)
[![TypeScript 6](https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Drizzle ORM](https://img.shields.io/badge/Drizzle-ORM-C5F74F?logo=drizzle&logoColor=000000)](https://orm.drizzle.team/)
[![PostgreSQL / Neon](https://img.shields.io/badge/PostgreSQL-Neon-4169E1?logo=postgresql&logoColor=white)](https://neon.tech/)
[![Tailwind CSS 4](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Vitest](https://img.shields.io/badge/Tested_with-Vitest-6E9F18?logo=vitest&logoColor=white)](https://vitest.dev/)
[![Deploy on Vercel](https://img.shields.io/badge/Deploy-Vercel-000000?logo=vercel&logoColor=white)](#production-deployment-vercel--neon--cron)

**Home Cockpit** is a full-stack multi-vendor smart home monitoring and analytics dashboard built with Next.js 16, Drizzle ORM, and PostgreSQL (Neon). It unifies power metering, Linky utility curve comparison, indoor climate telemetry, covers, HVAC units, connected appliances, safety detectors, cross-vendor device deduplication, unified Cloud/state-diff event journals, and electricity tariff cost analytics inside a single cockpit.

---

## Screenshots (Demo Mode)

All screenshots below are captured directly from the built-in zero-config **Demo Mode** (`1440×900`):

![Home Cockpit — Overview (Dark Mode)](docs/screenshots/overview-dark.png)

| Energy & Costs (Linky + Consumption Trend) | Climate (Comfort Zone & Room Curves) |
| :---: | :---: |
| ![Energy & Costs](docs/screenshots/energy-dark.png) | ![Climate](docs/screenshots/climate-dark.png) |

| Shutters & Blinds (Per-Device Badge Rule) | kWh Tariffs (HT/TTC & Tempo Simulator) |
| :---: | :---: |
| ![Shutters & Blinds](docs/screenshots/covers-dark.png) | ![kWh Tariffs](docs/screenshots/tariffs-dark.png) |

| Security & Sensors (PIR + mmWave Radar & Activity) | Overview (Light Theme) |
| :---: | :---: |
| ![Security & Sensors](docs/screenshots/security-dark.png) | ![Overview Light Theme](docs/screenshots/overview-light.png) |

---

## Key Features

- **14 Dedicated Tabs** (with custom calendar & quarter-hour time range picker):
  - **Overview** — Real-time consumption, Linky coverage indicator, indoor temperature & humidity, active alerts, compact motion/presence summary banner, connected ecosystems, and top power consumers.
  - **Health** — System diagnostics (offline alerts with per-device exemption, low batteries, room climate warnings, automation conflicts).
  - **Energy & Costs** — Stacked room/device energy/power/TTC cost charts (slot totals + share % tooltips, CSV export), Linky reference banner, HP/HC/Tempo & full-bill breakdown.
  - **Climate** — Multi-room temperature/humidity comparison, dew point, CSV export, and comfort deviation tracking.
  - **Openings** — Door and window contact sensors with unified Cloud/poll-diff event journal and CSV export.
  - **Shutters & Blinds** — Unified view of shutters, blinds, awnings, and gates (position %, tilt/orientation, per-device yellow tab badge rule inversion, Somfy `/history/executions` & Tuya Cloud logs + CSV export).
  - **HVAC & Heat Pumps** — Heat pumps & Daikin split AC units with ON/OFF, mode, setpoint, and ventilation/error event journal.
  - **Security & Sensors** — Smoke/CO alarms, water leak sensors, Tuya PIR, mmWave (`hps`), and dual-tech radar+PIR presence detectors (illuminance in lux, target distance, sensitivity, last detection, blue active nav pill, tamper alerts, Recharts activity chart, and Tuya Cloud `report-logs`), Xiaomi Mi Home devices, X-Sense/Xiaomi Cloud logs, and battery monitoring.
  - **Automations** — Synced cloud rules and scenes from Tuya Smart with device coverage insights.
  - **Devices** — Full device inventory, category filter bar (`power`, `climate`, `contact`, `motion`, `hybrid`, `other`), custom names, room assignment, DP auto-detection/mapping (incl. normal/inverted `motion`), multi-vendor deduplication/linking, and safe single/bulk deletion.
  - **Rooms** — Room-by-room comfort target ranges (temperature/humidity min/max) and cross-vendor room sync.
  - **Systems** — Unified management hub for all 9 cloud integrations, sync logs, manual device creation, and SHA-256 verified Gzip JSON backup & restore.
  - **kWh Tariffs** — **BASE**, **HP/HC**, and **EDF Tempo** (Blue/White/Red) tariff engine with HT-default editing + TTC correspondence, configurable **Contributions & Taxes** (`€/kWh` or `€/month` per tariff period), and pro-rata invoicing.
  - **Setup Guide** — Interactive step-by-step setup wizard with dynamic redirect URIs and copyable configuration snippets.
- **5-Language Internationalization (i18n)**: Automatic browser locale detection + switcher for **English (`en`)**, **Français (`fr`)**, **Español (`es`)**, **Deutsch (`de`)**, and **Italiano (`it`)**, backed by localized vendor status formatters, localized event logs, Dark/Light theme SSR persistence, and `Intl` date/number formatting.
- **Security Hardening**: OpenID Connect SSO client (Discovery, PKCE `S256`, JWKS `id_token` verification, email/domain allow-listing) compatible with Google, Authentik, Keycloak, Entra ID, and more ([`docs/AUTH_IDP.md`](docs/AUTH_IDP.md)), DB-persisted login brute-force rate limiting (`login_rate_limits`), **AES-256-GCM** encrypted token storage, per-request CSP nonces (`'strict-dynamic'`), and SHA-256 tamper-checked backups.
- **Zero-Config Demo Mode**: Works immediately without a database or vendor credentials using an interactive in-memory demo store populated with realistic multi-vendor devices, rooms, events, and historical telemetry.

---

## Supported Ecosystems

| Vendor ID (`VendorId`) | Ecosystem | Auth / Protocol | Primary Capabilities |
| :--- | :--- | :--- | :--- |
| `tuya` | **Tuya / Smart Life** | Access ID & Secret (HMAC Cloud API v2) | Power meters, plugs, climate sensors, contact/security sensors, PIR/mmWave presence detectors, shutters, automations, paginated report-logs |
| `conso_api` | **Enedis Linky (Conso API)** | Bearer Token (`conso.boris.sh`, PRM) | Read-only J-1 daily kWh, 30m load curve, max VA power peak, unmeasured baseline with anti-ban throttling |
| `google_home` | **Google Home / Nest** | OAuth 2.0 (Home MCP JSON-RPC or SDM API) | Thermostats, sensors, room discovery, cross-vendor linking |
| `kasa` | **TP-Link Kasa Cloud** | Email / Password (Kasa Cloud JSON-RPC) | Smart plugs (`KP115` / `HS110`), real-time power & daily energy |
| `home_connect` | **Bosch / Siemens Home Connect** | OAuth 2.0 (Simulator & Production) | Washers, dryers, dishwashers, ovens, active programs, door alerts |
| `somfy` | **Somfy TaHoma / Overkiz** | Email / Password (Overkiz Cloud API) | Shutters, blinds, exterior screens, garage doors, gates, `/history/executions` (incl. RTS & scenarios) |
| `daikin` | **Daikin Onecta** | OAuth 2.0 (PKCE / OAuth Flow) | Air conditioning splits, heat pumps, setpoints, COP / energy stats, parameter change logs |
| `xsense` | **X-Sense** | Email / Password (`xsense-api` Cloud) | Smoke, CO, and water-leak alarms, base stations, Cloud event history, battery status |
| `xiaomi` | **Xiaomi Home** | Email / Password, 2FA, or QR Login (`MiOT`) | Climate sensors, security detectors, purifiers, plugs, `/user/get_user_device_data` event logs |
| *Manual* | **Manual Devices** | Built-in UI & API | Custom/offline hardware and standalone room assignment |

---

## Architecture Overview

Home Cockpit is structured around declarative vendor registries (`VENDOR_REGISTRY`, `VENDOR_SERVER_PLUGINS`, and `VENDOR_DISPLAY_EXTRACTORS`) so new ecosystems integrate cleanly without wiring boilerplate across every layer:

```mermaid
flowchart LR
  UI["Next.js 16 App Router UI (14 Tabs + UI Kit + 5-Lang i18n)"] --> API["API Routes (/api/dashboard, /api/vendors/[vendor]/sync|disconnect, /api/schedule/collect)"]
  API --> Facade["Service Layer (src/lib/services/*)"]
  Facade --> Plugins["VENDOR_SERVER_PLUGINS Registry (src/lib/services/vendors/)"]
  Plugins --> Clients["Vendor API Clients, Cloud Logs & Display Extractors (src/lib/vendors/)"]
  Facade --> DB["Drizzle ORM + PostgreSQL (Neon)"]
  UI --> Display["VENDOR_DISPLAY_EXTRACTORS (src/lib/vendors/display-registry.ts)"]
```

### Database Schema (`src/db/schema.ts`)

PostgreSQL schema managed with Drizzle ORM (`npm run db:push`) and idempotent startup self-healing:

1. `rooms` — Room definitions with custom icon, color, and comfort target ranges (temperature/humidity min/max).
2. `devices` — Unified physical device inventory, category, network metadata (`ip_address`, `mac_address`), DP config, alert/badge preferences, and latest cached telemetry.
3. `device_vendor_links` — Many-to-one mapping between vendor external IDs (`(vendor, external_id)`) and canonical devices, supporting multi-vendor deduplication.
4. `vendor_connections` — Per-vendor mode, sync status, AES-256-GCM encrypted OAuth/QR tokens, and error state.
5. `metric_readings` — Time-series telemetry (power, voltage, energy, temperature, humidity, contact state, cover position), automatically rolled up after `METRICS_RAW_RETENTION_DAYS` (default 90d) and pruned after `METRICS_DAILY_RETENTION_DAYS` (default 730d).
6. `meter_readings` — Enedis Linky meter curves (`daily_kwh`, `load_curve_30m`, `max_power_daily`).
7. `device_events` — Unified deduplicated event journal (`contact`, `cover`, `hvac`, `security`) combining native Cloud logs and collection state-diffs, pruned after `EVENTS_RETENTION_DAYS` (default 90d).
8. `tariff_periods` — Electricity pricing contracts (`BASE`, `HP/HC`, `TEMPO`), HT rates, VAT rates, monthly subscriptions, and configurable Contributions & Taxes.
9. `collection_logs` — Audit trail for manual and scheduled collection runs (keeps latest 500 runs).
10. `automations` — Synced cloud rules, triggers, and actions.
11. `alert_events` — Outbound alerting deduplication & retention schedule state.
12. `login_rate_limits` — Serverless-safe persistent login brute-force tracking.

---

## Quick Start

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables (optional for Demo Mode)

```bash
cp .env.example .env.local
```

> **Demo Mode:** If `DATABASE_URL` is not set, Home Cockpit automatically boots into an in-memory **Demo Mode** with preloaded multi-vendor rooms, devices, telemetry, and sample connections.

### 3. Push database schema & start dev server

```bash
npm run db:push
npm run dev
```

Open `http://localhost:3000`. Use the **Setup Guide** tab inside the app for interactive vendor-by-vendor configuration snippets and copyable OAuth callback URLs.

---

## Environment Variables Reference

See [`.env.example`](.env.example) for the complete annotated template.

| Group | Variable | Required | Description |
| :--- | :--- | :--- | :--- |
| **Core** | `DATABASE_URL` | For live persistence | PostgreSQL / Neon connection string (omit for Demo Mode) |
| **Core** | `DB_DRIVER` | Optional | Force DB driver (`neon` / `neon-http` or `pg` / `postgres` / `node-postgres`; auto-detected from host) |
| **Core** | `APP_PASSWORD` | Optional if OIDC is used | Password protecting the cockpit login (`hc_session` cookie) |
| **Core** | `AUTH_SESSION_SECRET` | Recommended with OIDC | Secret used to sign `hc_session` & OIDC transactions (falls back to `APP_PASSWORD` if set) |
| **IdP / OIDC** | `AUTH_OIDC_ISSUER`, `AUTH_OIDC_CLIENT_ID`, `AUTH_OIDC_CLIENT_SECRET` | For SSO login | OpenID Connect issuer (e.g. `https://accounts.google.com`) and OAuth client credentials (see [`docs/AUTH_IDP.md`](docs/AUTH_IDP.md)) |
| **IdP / OIDC** | `AUTH_OIDC_PROVIDER_NAME`, `AUTH_ALLOWED_EMAILS`, `AUTH_ALLOWED_DOMAINS`, `AUTH_ALLOW_ANY_AUTHENTICATED` | Strongly recommended | SSO button label (`Google` auto-detected) and fail-closed user authorization policy |
| **Core** | `SCHEDULE_SECRET` | For cron collection | Bearer secret checked by `GET/POST /api/schedule/collect` |
| **Core** | `NEXT_PUBLIC_APP_URL` | Recommended | Public base URL used for OAuth redirect URI generation |
| **Core** | `TOKEN_ENCRYPTION_KEY` | Optional (Recommended) | 64-char hex AES-256-GCM key for encrypting tokens in `vendor_connections` |
| **Tuya** | `TUYA_ACCESS_ID`, `TUYA_ACCESS_SECRET` | For Tuya | Tuya Cloud IoT project credentials |
| **Tuya** | `TUYA_REGION`, `TUYA_USER_UID` | For Tuya | Regional code (`eu`, `weu`, `us`, `eus`, `cn`, `in`) and linked app UID |
| **Google Home** | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | For Google Home | Google Cloud OAuth 2.0 credentials |
| **Google Home** | `GOOGLE_HOME_MODE` | Optional | `mcp` (default), `sdm`, or `off` |
| **Google Home** | `GOOGLE_SDM_PROJECT_ID`, `GOOGLE_REDIRECT_URI` | For SDM / custom callback | Device Access UUID (`sdm`) and optional OAuth callback override |
| **Kasa** | `KASA_EMAIL`, `KASA_PASSWORD`, `KASA_REGION` | For TP-Link Kasa | Kasa Cloud credentials and region (`eu`, `us`, `ap`, `global`) |
| **Home Connect** | `SIEMENS_HOME_CONNECT_CLIENT_ID`, `SIEMENS_HOME_CONNECT_CLIENT_SECRET` | For Home Connect | Bosch/Siemens Home Connect OAuth credentials |
| **Home Connect** | `SIEMENS_HOME_CONNECT_ENV`, `SIEMENS_HOME_CONNECT_REDIRECT_URI` | Optional | `prod`, `simulator`, or `cn`, plus optional callback URL override |
| **Somfy** | `SOMFY_EMAIL`, `SOMFY_PASSWORD`, `SOMFY_REGION` | For Somfy Overkiz | Account credentials and region (`eu`, `na`, `oc`) |
| **Somfy** | `SOMFY_CLOUD_URL`, `SOMFY_GATEWAY_IP`, `SOMFY_GATEWAY_MAC` | Optional | Overkiz API URL and local gateway fallback metadata |
| **Daikin** | `DAIKIN_CLIENT_ID`, `DAIKIN_CLIENT_SECRET`, `DAIKIN_REDIRECT_URI` | For Daikin Onecta | Daikin Developer Portal OAuth credentials |
| **X-Sense** | `XSENSE_EMAIL`, `XSENSE_PASSWORD` | For X-Sense | Dedicated secondary shared-account credentials |
| **Xiaomi** | `XIAOMI_USERNAME`, `XIAOMI_PASSWORD`, `XIAOMI_REGION` | Optional (`env` auth) | Xiaomi account fallback (`de`, `cn`, `us`, `sg`, `ru`, `i2`); interactive 2FA/QR also supported in UI |
| **Conso API** | `CONSO_API_PRM`, `CONSO_API_TOKEN`, `CONSO_API_SUBSCRIBED_KVA` | For Linky | Enedis PRM (14 digits) & `conso.boris.sh` token (or configure encrypted in UI) |
| **Conso API** | `CONSO_API_BASE_URL` | Optional | Override API base URL (default `https://conso.boris.sh/api`) |
| **Alerting** | `ALERT_WEBHOOK_URL`, `ALERT_WEBHOOK_SECRET` | Optional | Generic JSON POST webhook and optional `X-Home-Cockpit-Secret` header |
| **Alerting** | `ALERT_TELEGRAM_BOT_TOKEN`, `ALERT_TELEGRAM_CHAT_ID` | Optional | Telegram Bot alert delivery |
| **Alerting** | `ALERT_DISCORD_WEBHOOK_URL`, `ALERT_NTFY_URL`, `ALERT_NTFY_TOKEN` | Optional | Discord webhook and `ntfy` push alert delivery |
| **Alerting** | `ALERT_COOLDOWN_MINUTES`, `ALERT_LOW_BATTERY_PCT`, `ALERT_POWER_PEAK_W` | Optional | Anti-spam cooldown (`180` min), low-battery threshold (`15%`), optional power peak alert (W) |
| **Retention & Cron** | `METRICS_RAW_RETENTION_DAYS`, `METRICS_DAILY_RETENTION_DAYS`, `EVENTS_RETENTION_DAYS`, `COLLECTION_TIME_BUDGET_MS` | Optional | Auto-rollup (90d), metrics prune (730d), `device_events` prune (90d), cron time budget (45s) |

---

## Production Deployment (Vercel + Neon + Cron)

1. Provision a serverless PostgreSQL database on **Neon** and set `DATABASE_URL`.
2. Deploy the Next.js application to **Vercel** and configure the environment variables above in your Vercel Project Settings.
3. Run `npm run db:push` once against your production database.
4. Configure a free scheduled job (e.g. on **cron-job.org**) every **30 minutes** (`*/30 * * * *`):
   - **URL:** `https://<your-domain>/api/schedule/collect`
   - **Method:** `GET` or `POST`
   - **Header:** `Authorization: Bearer <YOUR_SCHEDULE_SECRET>`
5. *(Optional)* Automate off-site encrypted Gzip backups using the same secret:
   - **URL:** `https://<your-domain>/api/backup/export?metrics=90d`
   - **Method:** `GET`
   - **Header:** `Authorization: Bearer <YOUR_SCHEDULE_SECRET>`

### Branching & CI/CD Workflow

- Active development happens on the **`dev`** branch (Vercel preview deployments on `dev` are disabled via `vercel.json`).
- Pushing to `dev` automatically runs two blocking GitHub Actions jobs, each publishing a structured Markdown results-vs-thresholds summary table to `$GITHUB_STEP_SUMMARY` (`scripts/write-ci-summary.mjs`):
  - **`quality-and-build`** — `typecheck`, `lint`, `npm run test:coverage` (enforcing `>= 95%` lines / `>= 90%` statements & functions / `>= 75%` branches thresholds from `vitest.config.mts`), `npm run build`, `npm run check:ci` (secret hygiene scan & client JS bundle budget), Playwright E2E (`npm run test:e2e`, including WCAG 2.1 AA `axe-core` & Web Vitals checks), and blocking `npm audit` (global `high/critical` + production runtime `moderate+`).
  - **`postgres-integration`** — boots a real `postgres:16-alpine` service, runs Vitest PostgreSQL integration tests (`tests/postgres-integration.test.ts`), builds the production bundle, and runs Playwright `postgres-live` E2E (`npm run test:e2e:postgres`: room/device CRUD + live backup export, preview, and merge restore).
- When all checks pass on `dev`, `promote-to-main` automatically merges `dev` into `main` (triggering the production deployment on **Vercel**) and publishes the dynamic coverage JSON badge to the orphan **`badges`** branch (with its own `vercel.json` disabling Vercel deployments).

---

## Available Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start Next.js development server |
| `npm run build` | Build production bundle (`next build`) |
| `npm run start` | Run production server |
| `npm run lint` | Run ESLint 9 (`eslint .`) |
| `npm run typecheck` | Run TypeScript compiler check (`tsc --noEmit`) |
| `npm test` | Run automated Vitest test suite (`vitest run`) |
| `npm run test:coverage` | Run Vitest with V8 code coverage report & thresholds |
| `npm run coverage:badge` | Generate Shields.io endpoint JSON from `coverage/coverage-summary.json` |
| `npm run check:ci` | Run zero-dependency secret-hygiene scan and client JS bundle budget guard |
| `npm run test:e2e` | Run Playwright Chromium end-to-end suite (Demo Mode + WCAG 2.1 AA + Web Vitals) |
| `npm run test:e2e:postgres` | Run Playwright E2E persistence suite against a live PostgreSQL database (`E2E_DATABASE_URL`) |
| `npm run test:watch` | Run Vitest in interactive watch mode |
| `npm run db:push` | Push Drizzle schema directly to PostgreSQL |
| `npm run db:generate` | Generate Drizzle SQL migrations |
| `npm run db:studio` | Launch Drizzle Studio visual database explorer |

---

## Contributing

Want to add support for a new smart home ecosystem or integrate another vendor protocol?

Read the **[Vendor Contribution Guide](docs/ADDING_A_VENDOR.md)** to see how **Home Cockpit** uses `VENDOR_REGISTRY`, `VENDOR_SERVER_PLUGINS`, and `VENDOR_DISPLAY_EXTRACTORS` so new vendors automatically inherit unified device sync, dynamic `/api/vendors/[vendor]/{sync,disconnect}` endpoints, 30-minute telemetry collection, cross-vendor deduplication, room sync, and 5-language UI rendering.
