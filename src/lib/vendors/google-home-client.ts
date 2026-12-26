import crypto from 'node:crypto';
import { fetchWithTimeout } from '@/lib/http-utils';
import type { GoogleHomeMode, RawDpStatus } from '@/types';
import type { NormalizedVendorDevice, VendorInventoryResult } from './registry';
import {
  extractMcpToolPayload,
  firstNonEmptyString,
  inferNormalizedCategory,
  parseGoogleMcpHomeResources,
  parseGoogleMcpStates,
  parseGoogleMcpStructures,
  parseMcpRpcEnvelope,
} from './google-home/mcp-parser';

export {
  extractMcpToolPayload,
  parseGoogleMcpHomeResources,
  parseGoogleMcpStates,
  parseGoogleMcpStructures,
  parseMcpRpcEnvelope,
};

const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_HOME_MCP_URL = 'https://home.googleapis.com/mcp';
const GOOGLE_SDM_BASE_URL = 'https://smartdevicemanagement.googleapis.com/v1';

export const GOOGLE_MCP_SCOPE = 'https://www.googleapis.com/auth/home.platform.v2';
export const GOOGLE_SDM_SCOPE = 'https://www.googleapis.com/auth/sdm.service';

export interface GoogleHomeConfig {
  apiEnabled: boolean;
  configured: boolean;
  clientId: string;
  clientSecret: string;
  sdmProjectId: string;
  defaultMode: GoogleHomeMode;
}

export function getGoogleHomeConfig(): GoogleHomeConfig {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() ?? '';
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() ?? '';
  const sdmProjectId = process.env.GOOGLE_SDM_PROJECT_ID?.trim() ?? '';
  const rawMode = process.env.GOOGLE_HOME_MODE?.trim().toLowerCase() ?? '';
  const apiEnabled = rawMode === 'mcp' || rawMode === 'sdm';
  const defaultMode: GoogleHomeMode = rawMode === 'sdm' ? 'sdm' : 'mcp';

  return {
    apiEnabled,
    configured: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
    sdmProjectId,
    defaultMode,
  };
}

export function makeGoogleDeviceId(externalId: string): string {
  const hash = crypto.createHash('sha256').update(externalId).digest('hex').slice(0, 16);
  return `gh_${hash}`;
}

export function buildGoogleOAuthAuthorizeUrl(params: {
  mode: GoogleHomeMode;
  redirectUri: string;
  state: string;
}): string {
  const cfg = getGoogleHomeConfig();
  if (!cfg.apiEnabled) {
    throw new Error(
      "L'intégration API Google Home (MCP/SDM) est désactivée (GOOGLE_HOME_MODE=off ou non défini)."
    );
  }
  if (!cfg.configured) {
    throw new Error(
      'GOOGLE_CLIENT_ID et GOOGLE_CLIENT_SECRET doivent être configurés dans les variables d’environnement.'
    );
  }

  if (params.mode === 'sdm') {
    if (!cfg.sdmProjectId) {
      throw new Error(
        'GOOGLE_SDM_PROJECT_ID est requis pour utiliser le mode Google Nest SDM API.'
      );
    }
    const qs = new URLSearchParams({
      redirect_uri: params.redirectUri,
      access_type: 'offline',
      prompt: 'consent',
      client_id: cfg.clientId,
      response_type: 'code',
      scope: GOOGLE_SDM_SCOPE,
      state: params.state,
    });
    return `https://nestservices.google.com/partnerconnections/${encodeURIComponent(cfg.sdmProjectId)}/auth?${qs.toString()}`;
  }

  const qs = new URLSearchParams({
    redirect_uri: params.redirectUri,
    access_type: 'offline',
    prompt: 'consent',
    client_id: cfg.clientId,
    response_type: 'code',
    scope: GOOGLE_MCP_SCOPE,
    state: params.state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${qs.toString()}`;
}

export interface GoogleTokenResponse {
  accessToken: string;
  refreshToken: string | null;
  expiresInSec: number;
}

export async function exchangeGoogleCodeForTokens(params: {
  code: string;
  redirectUri: string;
}): Promise<GoogleTokenResponse> {
  const cfg = getGoogleHomeConfig();
  if (!cfg.configured) {
    throw new Error('Identifiants Google OAuth non configurés.');
  }

  const body = new URLSearchParams({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    code: params.code,
    grant_type: 'authorization_code',
    redirect_uri: params.redirectUri,
  });

  const res = await fetchWithTimeout(GOOGLE_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    cache: 'no-store',
  });

  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };

  if (!res.ok || !json.access_token) {
    throw new Error(
      `Échec échange OAuth Google : ${json.error_description || json.error || res.statusText}`
    );
  }

  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? null,
    expiresInSec: typeof json.expires_in === 'number' ? json.expires_in : 3600,
  };
}

export async function refreshGoogleAccessToken(
  refreshToken: string
): Promise<GoogleTokenResponse> {
  const cfg = getGoogleHomeConfig();
  if (!cfg.configured) {
    throw new Error('Identifiants Google OAuth non configurés.');
  }

  const body = new URLSearchParams({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });

  const res = await fetchWithTimeout(GOOGLE_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    cache: 'no-store',
  });

  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };

  if (!res.ok || !json.access_token) {
    throw new Error(
      `Échec renouvellement token Google : ${json.error_description || json.error || res.statusText}`
    );
  }

  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? refreshToken,
    expiresInSec: typeof json.expires_in === 'number' ? json.expires_in : 3600,
  };
}

let mcpRequestSeq = 1;

async function callGoogleMcp(params: {
  accessToken: string;
  method: string;
  rpcParams?: Record<string, unknown>;
  sessionId?: string | null;
  toolLabel?: string;
  isNotification?: boolean;
}): Promise<{ payload: Record<string, unknown>; rawText: string; sessionId: string | null }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${params.accessToken}`,
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  if (params.sessionId) {
    headers['Mcp-Session-Id'] = params.sessionId;
  }

  const rpcBody: Record<string, unknown> = {
    jsonrpc: '2.0',
    method: params.method,
    params: params.rpcParams ?? {},
  };
  if (!params.isNotification) {
    rpcBody.id = mcpRequestSeq++;
  }

  const res = await fetchWithTimeout(GOOGLE_HOME_MCP_URL, {
    method: 'POST',
    headers,
    body: JSON.stringify(rpcBody),
    cache: 'no-store',
  });

  const nextSessionId = res.headers.get('mcp-session-id') ?? params.sessionId ?? null;
  const rawBody = await res.text();

  if (!res.ok) {
    if (res.status === 401) {
      throw new Error('Session Google OAuth expirée. Reconnectez Google Home.');
    }
    if (res.status === 403) {
      throw new Error(
        'Accès refusé par Google Home MCP (vérifiez que votre compte dispose bien de Google Home Premium Advanced et que la Home API est activée).'
      );
    }
    throw new Error(`Erreur Google Home MCP (${res.status}) : ${rawBody.slice(0, 220)}`);
  }

  if (params.isNotification && !rawBody.trim()) {
    return { payload: {}, rawText: '', sessionId: nextSessionId };
  }

  const rpcJson = parseMcpRpcEnvelope(rawBody);

  if (rpcJson?.error) {
    throw new Error(`Google Home MCP : ${rpcJson.error.message || 'erreur inconnue'}`);
  }

  const extracted = extractMcpToolPayload(rpcJson?.result);
  if (extracted.isError) {
    const label = params.toolLabel || params.method;
    throw new Error(`Google Home MCP (${label}) : ${extracted.errorText || 'erreur outil'}`);
  }

  return {
    payload: extracted.payload,
    rawText: extracted.rawText,
    sessionId: nextSessionId,
  };
}

async function fetchPaginatedMcpResourcesForStructure(params: {
  accessToken: string;
  structureId: string;
  sessionId: string | null;
}): Promise<{ payloads: Array<Record<string, unknown>>; sessionId: string | null }> {
  let sessionId = params.sessionId;
  let argKey: 'structureId' | 'structure_id' | 'home_id' = 'structureId';
  let pageToken: string | null = null;
  const payloads: Array<Record<string, unknown>> = [];

  for (let page = 0; page < 10; page++) {
    const args: Record<string, unknown> = { [argKey]: params.structureId };
    if (pageToken) args.pageToken = pageToken;

    let res;
    try {
      res = await callGoogleMcp({
        accessToken: params.accessToken,
        method: 'tools/call',
        rpcParams: { name: 'list_home_resources', arguments: args },
        sessionId,
        toolLabel: 'list_home_resources',
      });
    } catch (err) {
      if (page === 0 && argKey === 'structureId') {
        const msg = err instanceof Error ? err.message : '';
        if (/home_id|structure_id|argument|invalid|required/i.test(msg)) {
          argKey = msg.toLowerCase().includes('home_id') ? 'home_id' : 'structure_id';
          res = await callGoogleMcp({
            accessToken: params.accessToken,
            method: 'tools/call',
            rpcParams: {
              name: 'list_home_resources',
              arguments: { [argKey]: params.structureId },
            },
            sessionId,
            toolLabel: 'list_home_resources',
          });
        } else {
          throw err;
        }
      } else {
        throw err;
      }
    }

    sessionId = res.sessionId;
    payloads.push(res.payload);

    const nextToken = firstNonEmptyString(res.payload.nextPageToken, res.payload.next_page_token);
    if (!nextToken) break;
    pageToken = nextToken;
  }

  return { payloads, sessionId };
}

/**
 * Synchronise l'inventaire Google Home en mode MCP (100 % lecture seule).
 */
export async function fetchGoogleHomeViaMcp(accessToken: string): Promise<VendorInventoryResult> {
  const initRes = await callGoogleMcp({
    accessToken,
    method: 'initialize',
    rpcParams: {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'home-cockpit', version: '1.0.0' },
    },
    toolLabel: 'initialize',
  });
  let sessionId = initRes.sessionId;

  await callGoogleMcp({
    accessToken,
    method: 'notifications/initialized',
    rpcParams: {},
    sessionId,
    toolLabel: 'notifications/initialized',
    isNotification: true,
  }).catch(() => null);

  const homesRes = await callGoogleMcp({
    accessToken,
    method: 'tools/call',
    rpcParams: { name: 'list_homes', arguments: {} },
    sessionId,
    toolLabel: 'list_homes',
  });
  sessionId = homesRes.sessionId;

  const structureIds = parseGoogleMcpStructures(homesRes.payload, homesRes.rawText);

  if (structureIds.length === 0) {
    const keys = Object.keys(homesRes.payload).join(', ') || 'aucune';
    const rawPreview = homesRes.rawText.trim().slice(0, 140);
    const detail = rawPreview ? ` · texte : ${rawPreview}` : '';
    return {
      roomNames: [],
      devices: [],
      warning: `list_homes n'a retourné aucune maison (clés reçues : ${keys}${detail}).`,
    };
  }

  const allResourcePayloads: Array<Record<string, unknown>> = [];
  const mergedStates = new Map<string, Record<string, unknown>>();

  for (const structureId of structureIds) {
    const [resourcesRes, statesRes] = await Promise.all([
      fetchPaginatedMcpResourcesForStructure({
        accessToken,
        structureId,
        sessionId,
      }),
      callGoogleMcp({
        accessToken,
        method: 'tools/call',
        rpcParams: { name: 'list_home_states', arguments: { structureId } },
        sessionId,
        toolLabel: 'list_home_states',
      }).catch(() => ({ payload: {}, rawText: '', sessionId })),
    ]);

    sessionId = resourcesRes.sessionId ?? statesRes.sessionId;
    allResourcePayloads.push(...resourcesRes.payloads);

    const parsedStates = parseGoogleMcpStates(statesRes.payload);
    for (const [k, v] of parsedStates.entries()) {
      mergedStates.set(k, v);
    }
  }

  const parsed = parseGoogleMcpHomeResources(allResourcePayloads, mergedStates);

  let warning: string | undefined;
  if (parsed.devices.length === 0 && parsed.roomNames.length === 0) {
    const keys = Array.from(
      new Set(allResourcePayloads.flatMap((p) => Object.keys(p)))
    )
      .join(', ')
      .slice(0, 180);
    warning = `list_home_resources n'a remonté aucune pièce ni appareil exploitable pour ${structureIds.length} maison(s) (clés reçues : ${keys || 'aucune'}).`;
  }

  return {
    roomNames: parsed.roomNames,
    devices: parsed.devices,
    warning,
  };
}

interface SdmDeviceResponse {
  name: string;
  type?: string;
  assignee?: string;
  traits?: Record<string, Record<string, unknown>>;
  parentRelations?: Array<{ parent?: string; displayName?: string }>;
}

/**
 * Synchronise l'inventaire Google Nest via l'API Smart Device Management (SDM) — 100 % lecture seule.
 */
export async function fetchGoogleHomeViaSdm(
  accessToken: string,
  projectId: string
): Promise<VendorInventoryResult> {
  if (!projectId) {
    throw new Error('GOOGLE_SDM_PROJECT_ID est requis pour interroger l’API SDM.');
  }

  const headers = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };

  const roomNameSet = new Set<string>();
  const roomPathToName = new Map<string, string>();

  const structRes = await fetchWithTimeout(
    `${GOOGLE_SDM_BASE_URL}/enterprises/${encodeURIComponent(projectId)}/structures`,
    { headers, cache: 'no-store' }
  );

  if (structRes.status === 401) {
    throw new Error('Session Google OAuth expirée. Reconnectez Google Home.');
  }

  if (structRes.ok) {
    const structJson = (await structRes.json()) as {
      structures?: Array<{ name?: string; traits?: Record<string, Record<string, unknown>> }>;
    };
    for (const s of structJson.structures ?? []) {
      if (!s.name) continue;
      const roomsRes = await fetchWithTimeout(`${GOOGLE_SDM_BASE_URL}/${s.name}/rooms`, {
        headers,
        cache: 'no-store',
      }).catch(() => null);
      if (roomsRes?.ok) {
        const roomsJson = (await roomsRes.json()) as {
          rooms?: Array<{ name?: string; traits?: Record<string, Record<string, unknown>> }>;
        };
        for (const r of roomsJson.rooms ?? []) {
          const roomName =
            typeof r.traits?.['sdm.devices.traits.RoomInfo']?.customName === 'string'
              ? String(r.traits['sdm.devices.traits.RoomInfo'].customName).trim()
              : null;
          if (roomName) {
            roomNameSet.add(roomName);
            if (r.name) roomPathToName.set(r.name, roomName);
          }
        }
      }
    }
  }

  const devRes = await fetchWithTimeout(
    `${GOOGLE_SDM_BASE_URL}/enterprises/${encodeURIComponent(projectId)}/devices`,
    { headers, cache: 'no-store' }
  );

  if (!devRes.ok) {
    const errText = await devRes.text().catch(() => devRes.statusText);
    if (devRes.status === 401) {
      throw new Error('Session Google OAuth expirée. Reconnectez Google Home.');
    }
    throw new Error(`Erreur API Google SDM (${devRes.status}) : ${errText.slice(0, 200)}`);
  }

  const devJson = (await devRes.json()) as { devices?: SdmDeviceResponse[] };
  const devices: NormalizedVendorDevice[] = [];

  for (const raw of devJson.devices ?? []) {
    const traits = raw.traits ?? {};
    const infoName =
      typeof traits['sdm.devices.traits.Info']?.customName === 'string'
        ? String(traits['sdm.devices.traits.Info'].customName).trim()
        : '';
    const parentRel = raw.parentRelations?.[0];
    const roomFromParent =
      (raw.assignee ? roomPathToName.get(raw.assignee) : undefined) ??
      (parentRel?.parent ? roomPathToName.get(parentRel.parent) : undefined) ??
      (typeof parentRel?.displayName === 'string' ? parentRel.displayName.trim() : null) ??
      null;

    if (roomFromParent) roomNameSet.add(roomFromParent);

    const shortType = raw.type?.split('.').pop() ?? 'Nest Device';
    const name = infoName || (roomFromParent ? `${shortType} ${roomFromParent}` : shortType);

    const connStatus = traits['sdm.devices.traits.Connectivity']?.status;
    const isOnline = typeof connStatus === 'string' ? connStatus.toUpperCase() === 'ONLINE' : true;

    const rawTemp = traits['sdm.devices.traits.Temperature']?.ambientTemperatureCelsius;
    const tempC =
      typeof rawTemp === 'number' && Number.isFinite(rawTemp)
        ? Math.round(rawTemp * 100) / 100
        : null;

    const rawHum = traits['sdm.devices.traits.Humidity']?.ambientHumidityPercent;
    const humidityPct =
      typeof rawHum === 'number' && Number.isFinite(rawHum) ? Math.round(rawHum * 10) / 10 : null;

    const rawTraits: RawDpStatus[] = Object.entries(traits).map(([code, value]) => ({
      code,
      value,
    }));

    devices.push({
      externalId: raw.name,
      name,
      roomName: roomFromParent,
      manufacturer: 'Google Nest',
      model: shortType,
      deviceType: raw.type ?? null,
      category: inferNormalizedCategory({ powerW: null, tempC, humidityPct, contactOpen: null }),
      isOnline,
      tempC,
      humidityPct,
      batteryPct: null,
      contactOpen: null,
      powerW: null,
      rawTraits,
    });
  }

  return {
    roomNames: Array.from(roomNameSet),
    devices,
  };
}

export async function fetchGoogleHomeInventory(params: {
  accessToken: string;
  mode: GoogleHomeMode;
  projectId?: string;
}): Promise<VendorInventoryResult> {
  if (params.mode === 'sdm') {
    return fetchGoogleHomeViaSdm(params.accessToken, params.projectId || getGoogleHomeConfig().sdmProjectId);
  }
  return fetchGoogleHomeViaMcp(params.accessToken);
}
