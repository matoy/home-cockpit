import crypto from 'node:crypto';
import { fetchWithTimeout } from '@/lib/http-utils';
import {
  authenticateCognitoSrp,
  calculateXSenseMac,
  decodeXSenseClientSecret,
  DEFAULT_XSENSE_CLIENT_SECRET,
  refreshCognitoSession,
  type XSenseSession,
} from './xsense/cognito-srp';
import {
  normalizeXSenseInventory,
  parseXSenseEventHistory,
  type XSenseHistoryEvent,
} from './xsense/inventory-parser';

export {
  calculateXSenseMac,
  decodeXSenseClientSecret,
  normalizeXSenseInventory,
  parseXSenseEventHistory,
  type XSenseHistoryEvent,
  type XSenseSession,
};
import { asRecord, toFiniteNumber as toNum } from '@/lib/utils';
import type { VendorInventoryResult } from './registry';

const DEFAULT_XSENSE_API_URL = 'https://api.x-sense-iot.com';
const DEFAULT_CLIENT_SECRET = DEFAULT_XSENSE_CLIENT_SECRET;
const X_SENSE_APP_VERSION = 'v1.22.0_20240914.1';
const X_SENSE_APP_CODE = '1220';
const X_SENSE_CLIENT_TYPE = '1';

export interface XSenseConfig {
  email: string;
  password: string;
  refreshToken: string | null;
  apiUrl: string;
  configured: boolean;
}

export function getXSenseConfig(): XSenseConfig {
  const email = process.env.XSENSE_EMAIL?.trim() || '';
  const password = process.env.XSENSE_PASSWORD?.trim() || '';
  const refreshToken = process.env.XSENSE_REFRESH_TOKEN?.trim() || null;
  const apiUrl = (process.env.XSENSE_API_URL?.trim() || DEFAULT_XSENSE_API_URL).replace(/\/+$/, '');

  return {
    email,
    password,
    refreshToken,
    apiUrl,
    configured: Boolean((email && password) || refreshToken),
  };
}

export function makeXSenseDeviceId(externalId: string): string {
  const safe = externalId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  return `xsense_${safe}`;
}

function toStr(val: unknown): string | null {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    return trimmed || null;
  }
  return null;
}

/**
 * Décode le clientSecret Base64 renvoyé par l'endpoint X-Sense `101001` (`value[4:-1]`).
 */
async function callXSenseApi(params: {
  apiUrl: string;
  bizCode: string;
  payload: Record<string, unknown>;
  accessToken?: string;
  clientSecret?: string;
  unauth?: boolean;
}): Promise<unknown> {
  const mac = params.unauth
    ? 'abcdefg'
    : calculateXSenseMac(params.payload, params.clientSecret);

  const bodyObj: Record<string, unknown> = {
    ...params.payload,
    clientType: X_SENSE_CLIENT_TYPE,
    mac,
    appVersion: X_SENSE_APP_VERSION,
    bizCode: params.bizCode,
    appCode: X_SENSE_APP_CODE,
  };

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (!params.unauth && params.accessToken) {
    headers.Authorization = params.accessToken;
  }

  const res = await fetchWithTimeout(`${params.apiUrl}/app`, {
    method: 'POST',
    headers,
    body: JSON.stringify(bodyObj),
    cache: 'no-store',
    signal: AbortSignal.timeout(12000),
  });

  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(`Erreur HTTP X-Sense (${res.status}) : ${toStr(json.message ?? json.reMsg) ?? 'requête refusée'}`);
  }
  const reCode = toNum(json.reCode);
  if (reCode !== null && reCode !== 200 && reCode !== 0) {
    const errCode = toStr(json.errCode);
    const reMsg = toStr(json.reMsg) ?? 'requête refusée';
    const isSessionError =
      errCode === '10000008' ||
      errCode === '10000020' ||
      /another device is logged in|session|expired|token/i.test(reMsg);
    if (isSessionError) {
      throw new XSenseSessionExpiredError(
        `Erreur API X-Sense (${reCode}) : ${reMsg} — X-Sense n’autorise qu’une session active par compte (utilisez un compte invité/partagé dédié dans l’app X-Sense).`
      );
    }
    throw new Error(`Erreur API X-Sense (${reCode}) : ${reMsg}`);
  }
  return json.reData ?? json;
}

class XSenseSessionExpiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XSenseSessionExpiredError';
  }
}

// ---------- AWS IoT SigV4 GET (Lecture seule des Shadows X-Sense) ----------

function hmacSha256Raw(key: Buffer | string, msg: string): Buffer {
  return crypto.createHmac('sha256', key).update(msg, 'utf8').digest();
}

function sha256Hex(msg: string): string {
  return crypto.createHash('sha256').update(msg, 'utf8').digest('hex');
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

async function fetchAwsIotShadowGet(params: {
  url: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
}): Promise<Record<string, unknown> | null> {
  const parsed = new URL(params.url);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const service = 'iotdata';
  const scope = `${dateStamp}/${params.region}/${service}/aws4_request`;

  const queryPairs: Array<[string, string]> = [];
  parsed.searchParams.forEach((v, k) => {
    queryPairs.push([k, v]);
  });
  queryPairs.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  const canonicalQuery = queryPairs
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join('&');

  const rawHeaders: Record<string, string> = {
    'content-type': 'application/x-amz-json-1.0',
    host: parsed.host,
    'user-agent': 'aws-sdk-iOS/2.26.5 iOS/17.3',
    'x-amz-date': amzDate,
    'x-amz-security-token': params.sessionToken,
  };
  const headerKeys = Object.keys(rawHeaders).sort();
  const canonicalHeaders = headerKeys.map((k) => `${k}:${rawHeaders[k]}\n`).join('');
  const signedHeaders = headerKeys.join(';');
  const payloadHash = sha256Hex('');

  const canonicalRequest = [
    'GET',
    parsed.pathname,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256Raw(`AWS4${params.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256Raw(kDate, params.region);
  const kService = hmacSha256Raw(kRegion, service);
  const kSigning = hmacSha256Raw(kService, 'aws4_request');
  const signature = crypto
    .createHmac('sha256', kSigning)
    .update(stringToSign, 'utf8')
    .digest('hex');

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${scope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetchWithTimeout(params.url, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/x-amz-json-1.0',
      'User-Agent': 'aws-sdk-iOS/2.26.5 iOS/17.3',
      'X-Amz-Date': amzDate,
      'X-Amz-Security-Token': params.sessionToken,
      Authorization: authorization,
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);

  if (!res || !res.ok) return null;
  const json = (await res.json().catch(() => null)) as unknown;
  const root = asRecord(json);
  const state = asRecord(root?.state);
  return asRecord(state?.reported);
}

// ---------- Normalisation des appareils ----------

export async function fetchXSenseInventoryWithSession(
  cachedSession?: XSenseSession | null
): Promise<{
  inventory: VendorInventoryResult;
  houseIds: string[];
  session: XSenseSession;
  sessionRenewed: boolean;
}> {
  const cfg = getXSenseConfig();
  if (!cfg.configured) {
    throw new Error(
      'Identifiants X-Sense manquants dans .env.local (XSENSE_EMAIL / XSENSE_PASSWORD).'
    );
  }

  async function createFreshSession(): Promise<XSenseSession> {
    const appInfo = asRecord(
      await callXSenseApi({
        apiUrl: cfg.apiUrl,
        bizCode: '101001',
        payload: {},
        unauth: true,
      })
    );

    const region = toStr(appInfo?.cgtRegion ?? appInfo?.region) ?? 'us-east-1';
    const userPoolId = toStr(appInfo?.userPoolId ?? appInfo?.cgtUserPoolId);
    const clientId = toStr(appInfo?.clientId ?? appInfo?.cgtClientId);
    const rawEncodedSecret = toStr(appInfo?.clientSecret ?? appInfo?.cgtClientSecret);
    const clientSecret = rawEncodedSecret
      ? decodeXSenseClientSecret(rawEncodedSecret)
      : DEFAULT_CLIENT_SECRET;

    if (cfg.refreshToken && clientId) {
      return refreshCognitoSession({
        idToken: '',
        accessToken: '',
        refreshToken: cfg.refreshToken,
        expiresAtMs: 0,
        email: cfg.email || undefined,
        clientId,
        userPoolId: userPoolId ?? undefined,
        region,
        clientSecret,
      });
    }
    if (userPoolId && clientId && cfg.email && cfg.password) {
      return authenticateCognitoSrp({
        region,
        userPoolId,
        clientId,
        email: cfg.email,
        password: cfg.password,
        clientSecret,
      });
    }
    throw new Error(
      'Impossible de récupérer les paramètres Cognito X-Sense ou identifiants incomplets.'
    );
  }

  let session = cachedSession ?? null;
  let sessionRenewed = false;
  const usedCachedSession = Boolean(session && (session.accessToken || session.refreshToken));

  const needNewLogin = !session || (!session.accessToken && !session.refreshToken);
  if (!needNewLogin && session && session.expiresAtMs - Date.now() < 120_000) {
    try {
      session = await refreshCognitoSession(session);
      sessionRenewed = true;
    } catch {
      session = null;
    }
  }

  if (!session) {
    session = await createFreshSession();
    sessionRenewed = true;
  }

  let secret = session.clientSecret ?? DEFAULT_CLIENT_SECRET;
  let housesData: unknown;
  try {
    housesData = await callXSenseApi({
      apiUrl: cfg.apiUrl,
      bizCode: '102007',
      payload: {
        utctimestamp: '0',
      },
      accessToken: session.accessToken,
      clientSecret: secret,
    });
  } catch (err) {
    if (usedCachedSession && err instanceof XSenseSessionExpiredError) {
      session = await createFreshSession();
      sessionRenewed = true;
      secret = session.clientSecret ?? DEFAULT_CLIENT_SECRET;
      housesData = await callXSenseApi({
        apiUrl: cfg.apiUrl,
        bizCode: '102007',
        payload: {
          utctimestamp: '0',
        },
        accessToken: session.accessToken,
        clientSecret: secret,
      });
    } else {
      throw err;
    }
  }

  const housesArr = Array.isArray(housesData)
    ? housesData
    : Array.isArray(asRecord(housesData)?.houses)
      ? (asRecord(housesData)!.houses as unknown[])
      : [];

  // Récupération optionnelle des credentials AWS STS temporaires pour lire les shadows GET (lecture seule)
  const stsUserName = session.email ?? cfg.email ?? session.userId;
  const awsCreds = stsUserName
    ? asRecord(
        await callXSenseApi({
          apiUrl: cfg.apiUrl,
          bizCode: '101003',
          payload: { userName: stsUserName },
          accessToken: session.accessToken,
          clientSecret: secret,
        }).catch(() => null)
      )
    : null;
  const awsAccessKey = toStr(awsCreds?.accessKeyId);
  const awsSecretKey = toStr(awsCreds?.secretAccessKey);
  const awsSessionToken = toStr(awsCreds?.sessionToken);

  const enrichedHouses: unknown[] = [];
  for (const hRaw of housesArr) {
    const h = asRecord(hRaw);
    if (!h) continue;
    const houseId = toStr(h.houseId ?? h.id);
    if (!houseId) {
      enrichedHouses.push(h);
      continue;
    }

    const [roomsData, stationsData] = await Promise.all([
      callXSenseApi({
        apiUrl: cfg.apiUrl,
        bizCode: '102008',
        payload: { houseId, utctimestamp: '0' },
        accessToken: session.accessToken,
        clientSecret: secret,
      }).catch(() => null),
      callXSenseApi({
        apiUrl: cfg.apiUrl,
        bizCode: '103007',
        payload: { houseId, utctimestamp: '0' },
        accessToken: session.accessToken,
        clientSecret: secret,
      }).catch(() => null),
    ]);

    const roomsObj = asRecord(roomsData);
    const houseRooms = roomsObj?.houseRooms ?? h.houseRooms;
    const rawStations = Array.isArray(stationsData)
      ? stationsData
      : Array.isArray(asRecord(stationsData)?.stations)
        ? (asRecord(stationsData)!.stations as unknown[])
        : Array.isArray(h.stations)
          ? h.stations
          : [];

    const mqttRegion = toStr(h.mqttRegion) ?? toStr(h.houseRegion);
    const houseShadowBySn: Record<string, Record<string, unknown>> = {};

    if (mqttRegion && awsAccessKey && awsSecretKey && awsSessionToken) {
      for (const page of ['mainpage', '2nd_mainpage']) {
        const rep = await fetchAwsIotShadowGet({
          url: `https://${mqttRegion}.x-sense-iot.com/things/${houseId}/shadow?name=${page}`,
          region: mqttRegion,
          accessKeyId: awsAccessKey,
          secretAccessKey: awsSecretKey,
          sessionToken: awsSessionToken,
        });
        if (rep) {
          for (const [snKey, snVal] of Object.entries(rep)) {
            const rec = asRecord(snVal);
            if (rec) houseShadowBySn[snKey] = { ...(houseShadowBySn[snKey] ?? {}), ...rec };
          }
        }
      }
    }

    const stationsWithShadows = await Promise.all(
      rawStations.map(async (stRaw) => {
        const st = asRecord(stRaw);
        if (!st) return stRaw;
        const stSn = toStr(st.stationSn ?? st.sn);
        const stType = toStr(st.category ?? st.stationType) ?? '';
        let stShadow: Record<string, unknown> = stSn ? { ...(houseShadowBySn[stSn] ?? {}) } : {};

        if (stSn && mqttRegion && awsAccessKey && awsSecretKey && awsSessionToken) {
          const prefix =
            stType === 'SBS10'
              ? ''
              : stType === 'XC04-WX' || stType === 'SC07-WX' || stType === 'SC06-WX'
                ? `${stType}-`
                : stType;

          const shadowPages = [
            `info_${stSn}`,
            `2nd_info_${stSn}`,
            '2nd_mainpage',
            'mainpage',
          ];
          const shadowResults = await Promise.all(
            shadowPages.map((pg) =>
              fetchAwsIotShadowGet({
                url: `https://${mqttRegion}.x-sense-iot.com/things/${encodeURIComponent(`${prefix}${stSn}`)}/shadow?name=${encodeURIComponent(pg)}`,
                region: mqttRegion,
                accessKeyId: awsAccessKey,
                secretAccessKey: awsSecretKey,
                sessionToken: awsSessionToken,
              })
            )
          );
          for (const sr of shadowResults) {
            if (!sr) continue;
            stShadow = { ...stShadow, ...sr };
          }
        }

        const shadowDevsMap = asRecord(stShadow.devs) ?? {};
        const childArr = Array.isArray(st.devs)
          ? st.devs
          : Array.isArray(st.devices)
            ? st.devices
            : [];
        const updatedChildren = childArr.map((childRaw) => {
          const child = asRecord(childRaw);
          if (!child) return childRaw;
          const childSn = toStr(child.deviceSn ?? child.sn);
          const childShadow = childSn ? asRecord(shadowDevsMap[childSn]) : null;
          return childShadow ? { ...child, shadow: childShadow } : child;
        });

        const stShadowWithoutDevs = { ...stShadow };
        delete stShadowWithoutDevs.devs;

        return {
          ...st,
          ...(Object.keys(stShadowWithoutDevs).length > 0 ? { shadow: stShadowWithoutDevs } : {}),
          ...(st.devices ? { devices: updatedChildren } : { devs: updatedChildren }),
        };
      })
    );

    enrichedHouses.push({
      ...h,
      ...(houseRooms ? { houseRooms } : {}),
      stations: stationsWithShadows,
    });
  }

  const devices = normalizeXSenseInventory({ houses: enrichedHouses });
  const roomNames = Array.from(
    new Set(devices.map((d) => d.roomName).filter((n): n is string => Boolean(n)))
  );

  return {
    inventory: {
      roomNames,
      devices,
    },
    houseIds: enrichedHouses
      .map((h) => toStr(asRecord(h)?.houseId ?? asRecord(h)?.id))
      .filter((id): id is string => Boolean(id)),
    session,
    sessionRenewed,
  };
}

export async function fetchXSenseEventHistory(params: {
  session: XSenseSession;
  houseId?: string;
  pageSize?: number;
}): Promise<XSenseHistoryEvent[]> {
  const cfg = getXSenseConfig();
  if (!cfg.configured || !params.session.accessToken) return [];
  const secret = params.session.clientSecret ?? DEFAULT_CLIENT_SECRET;

  try {
    const payload: Record<string, unknown> = {
      pageNo: 1,
      pageSize: Math.min(50, Math.max(10, params.pageSize ?? 30)),
      utctimestamp: '0',
      ...(params.houseId ? { houseId: params.houseId } : {}),
    };
    const data = await callXSenseApi({
      apiUrl: cfg.apiUrl,
      bizCode: '103001',
      payload,
      accessToken: params.session.accessToken,
      clientSecret: secret,
    });
    return parseXSenseEventHistory(data);
  } catch {
    return [];
  }
}
