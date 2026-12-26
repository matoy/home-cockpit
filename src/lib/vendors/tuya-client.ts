import crypto from 'node:crypto';
import { fetchWithTimeout } from '@/lib/http-utils';
import {
  normalizeTuyaRule,
  type TuyaAutomationsResult,
} from './tuya/automations-parser';
import {
  autoDetectDpConfig,
  extractMetricsFromStatus,
  formatMacAddress,
  type ExtractedMetrics,
  type TuyaDpSpec,
} from './tuya/dp-parser';

export {
  autoDetectDpConfig,
  extractMetricsFromStatus,
  formatMacAddress,
  normalizeTuyaRule,
  type ExtractedMetrics,
  type TuyaAutomationsResult,
  type TuyaDpSpec,
};
import type { AutomationRecord, RawDpStatus } from '@/types';

const TUYA_REGION_ENDPOINTS: Record<string, string> = {
  eu: 'https://openapi.tuyaeu.com',
  weu: 'https://openapi-weaz.tuyaeu.com',
  us: 'https://openapi.tuyaus.com',
  eus: 'https://openapi-ueaz.tuyaus.com',
  cn: 'https://openapi.tuyacn.com',
  in: 'https://openapi.tuyain.com',
};

export interface TuyaRawDevice {
  id: string;
  name: string;
  category: string;
  product_name?: string;
  ip?: string;
  mac?: string;
  online?: boolean;
  uid?: string;
  owner_id?: string | number;
  status?: RawDpStatus[];
}

interface TuyaTokenCache {
  accessToken: string;
  expiresAtMs: number;
  baseUrl: string;
}

let tokenCache: TuyaTokenCache | null = null;

export function getTuyaConfig() {
  const accessId = process.env.TUYA_ACCESS_ID?.trim() ?? '';
  const accessSecret = process.env.TUYA_ACCESS_SECRET?.trim() ?? '';
  const region = (process.env.TUYA_REGION?.trim() || 'eu').toLowerCase();
  const userUid = process.env.TUYA_USER_UID?.trim() ?? '';
  const baseUrl = TUYA_REGION_ENDPOINTS[region] ?? TUYA_REGION_ENDPOINTS.eu;

  return {
    configured: Boolean(accessId && accessSecret),
    accessId,
    accessSecret,
    region,
    userUid,
    baseUrl,
  };
}

function sha256Hex(payload: string): string {
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

function hmacSha256Hex(message: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(message, 'utf8').digest('hex').toUpperCase();
}

function canonicalizePathWithQuery(pathWithQuery: string): string {
  const qIdx = pathWithQuery.indexOf('?');
  if (qIdx === -1) return pathWithQuery;

  const path = pathWithQuery.slice(0, qIdx);
  const query = pathWithQuery.slice(qIdx + 1);
  if (!query) return path;

  const map = new Map<string, string>();
  for (const segment of query.split('&')) {
    if (!segment) continue;
    const eqIdx = segment.indexOf('=');
    const rawKey = eqIdx === -1 ? segment : segment.slice(0, eqIdx);
    const rawVal = eqIdx === -1 ? '' : segment.slice(eqIdx + 1);
    const key = decodeURIComponent(rawKey);
    const val = decodeURIComponent(rawVal);
    map.set(key, val);
  }

  const sortedKeys = Array.from(map.keys()).sort();
  const pairs = sortedKeys.map((key) => `${key}=${map.get(key) ?? ''}`);
  return `${path}?${pairs.join('&')}`;
}

function buildSignHeaders(params: {
  method: string;
  pathWithQuery: string;
  body?: string;
  accessToken?: string;
  accessId: string;
  accessSecret: string;
}) {
  const { method, pathWithQuery, body = '', accessToken, accessId, accessSecret } = params;
  const t = Date.now().toString();
  const nonce = crypto.randomUUID();
  const contentHash = sha256Hex(body);
  const canonicalUrl = canonicalizePathWithQuery(pathWithQuery);
  const stringToSign = [method.toUpperCase(), contentHash, '', canonicalUrl].join('\n');
  const signPayload = accessToken
    ? accessId + accessToken + t + nonce + stringToSign
    : accessId + t + nonce + stringToSign;
  const sign = hmacSha256Hex(signPayload, accessSecret);

  const headers: Record<string, string> = {
    client_id: accessId,
    sign,
    t,
    sign_method: 'HMAC-SHA256',
    nonce,
    'Content-Type': 'application/json',
  };

  if (accessToken) {
    headers.access_token = accessToken;
  }

  return headers;
}

async function getAccessToken(): Promise<string> {
  const cfg = getTuyaConfig();
  if (!cfg.configured) {
    throw new Error('Identifiants Tuya manquants (TUYA_ACCESS_ID / TUYA_ACCESS_SECRET).');
  }

  if (tokenCache && tokenCache.baseUrl === cfg.baseUrl && tokenCache.expiresAtMs > Date.now() + 60_000) {
    return tokenCache.accessToken;
  }

  const pathWithQuery = '/v1.0/token?grant_type=1';
  const headers = buildSignHeaders({
    method: 'GET',
    pathWithQuery,
    accessId: cfg.accessId,
    accessSecret: cfg.accessSecret,
  });

  const res = await fetchWithTimeout(`${cfg.baseUrl}${pathWithQuery}`, {
    method: 'GET',
    headers,
    cache: 'no-store',
  });

  const data = (await res.json()) as {
    success: boolean;
    msg?: string;
    code?: number;
    result?: { access_token: string; expire_time: number };
  };

  if (!res.ok || !data.success || !data.result?.access_token) {
    throw new Error(`Erreur auth Tuya (${data.code ?? res.status}): ${data.msg ?? 'Token refusé'}`);
  }

  tokenCache = {
    accessToken: data.result.access_token,
    expiresAtMs: Date.now() + data.result.expire_time * 1000,
    baseUrl: cfg.baseUrl,
  };

  return tokenCache.accessToken;
}

async function tuyaRequest<T>(pathWithQuery: string, method = 'GET', body?: unknown): Promise<T> {
  const cfg = getTuyaConfig();
  const accessToken = await getAccessToken();
  const bodyStr = body ? JSON.stringify(body) : '';

  const headers = buildSignHeaders({
    method,
    pathWithQuery,
    body: bodyStr,
    accessToken,
    accessId: cfg.accessId,
    accessSecret: cfg.accessSecret,
  });

  const res = await fetchWithTimeout(`${cfg.baseUrl}${pathWithQuery}`, {
    method,
    headers,
    body: bodyStr || undefined,
    cache: 'no-store',
  });

  const data = (await res.json()) as {
    success: boolean;
    msg?: string;
    code?: number;
    result: T;
  };

  if (!res.ok || !data.success) {
    if (data.code === 1010) {
      tokenCache = null;
    }
    throw new Error(`Erreur Tuya API [${pathWithQuery}] (${data.code ?? res.status}): ${data.msg ?? 'Échec'}`);
  }

  return data.result;
}

export async function fetchTuyaDevices(): Promise<TuyaRawDevice[]> {
  const cfg = getTuyaConfig();
  if (cfg.userUid) {
    try {
      const devices = await tuyaRequest<TuyaRawDevice[]>(
        `/v1.0/users/${encodeURIComponent(cfg.userUid)}/devices`
      );
      if (Array.isArray(devices)) {
        return devices;
      }
    } catch {
      // Si TUYA_USER_UID est invalide ou incomplet, on bascule sur associated-users
    }
  }

  // Pagination sur les appareils associés au projet Cloud
  const collected: TuyaRawDevice[] = [];
  let lastRowKey = '';
  for (let page = 0; page < 5; page++) {
    const query = lastRowKey
      ? `/v1.0/iot-01/associated-users/devices?last_row_key=${encodeURIComponent(lastRowKey)}&size=50`
      : '/v1.0/iot-01/associated-users/devices?size=50';
    const res = await tuyaRequest<{ devices?: TuyaRawDevice[]; last_row_key?: string; has_more?: boolean }>(
      query
    );
    if (res.devices?.length) {
      collected.push(...res.devices);
    }
    if (!res.has_more || !res.last_row_key) break;
    lastRowKey = res.last_row_key;
  }
  return collected;
}

export interface TuyaRoomMappingResult {
  roomNames: string[];
  deviceRoomMap: Map<string, string>;
  warning?: string;
}

interface TuyaHomeInfo {
  home_id?: number | string;
  id?: number | string;
  name?: string;
}

interface TuyaRoomInfo {
  room_id?: number | string;
  id?: number | string;
  name?: string;
}

interface TuyaSpaceNode {
  space_id?: number | string;
  id?: number | string;
  name?: string;
}

async function collectRoomsViaV2Space(
  spaceId: string | null,
  roomNamesSet: Set<string>,
  deviceRoomMap: Map<string, string>
): Promise<boolean> {
  const path = spaceId
    ? `/v2.0/cloud/space/child?space_id=${encodeURIComponent(spaceId)}`
    : '/v2.0/cloud/space/child';
  const res = await tuyaRequest<
    Array<string | number | TuyaSpaceNode> | { data?: Array<string | number | TuyaSpaceNode> }
  >(path);

  const items = Array.isArray(res) ? res : res?.data ?? [];
  if (items.length === 0) return false;

  let foundAny = false;
  for (const item of items) {
    let childId = '';
    let childName = '';

    if (typeof item === 'string' || typeof item === 'number') {
      childId = String(item);
      const detail = await tuyaRequest<TuyaSpaceNode>(
        `/v2.0/cloud/space/${encodeURIComponent(childId)}`
      ).catch(() => null);
      childName = detail?.name?.trim() ?? '';
    } else {
      const rawId = item.space_id ?? item.id;
      childId = rawId !== undefined && rawId !== null ? String(rawId) : '';
      childName = item.name?.trim() ?? '';
      if (childId && !childName) {
        const detail = await tuyaRequest<TuyaSpaceNode>(
          `/v2.0/cloud/space/${encodeURIComponent(childId)}`
        ).catch(() => null);
        childName = detail?.name?.trim() ?? '';
      }
    }

    if (!childId || !childName) continue;
    foundAny = true;
    roomNamesSet.add(childName);

    const devRes = await tuyaRequest<
      Array<{ id?: string }> | { data?: Array<{ id?: string }>; list?: Array<{ id?: string }> }
    >(
      `/v2.0/cloud/thing/space/device?is_recursion=false&page_size=50&space_ids=${encodeURIComponent(childId)}`
    );
    const devList = Array.isArray(devRes) ? devRes : devRes?.data ?? devRes?.list ?? [];
    for (const d of devList) {
      if (d.id) {
        deviceRoomMap.set(d.id, childName);
      }
    }
  }

  return foundAny;
}

export async function resolveTuyaHomeIds(
  rawDevices: TuyaRawDevice[] = []
): Promise<{ homeIds: string[]; lastError?: string }> {
  const cfg = getTuyaConfig();
  const homeIds = new Set<string>();
  const uids = new Set<string>();

  if (cfg.userUid) uids.add(cfg.userUid);
  for (const dev of rawDevices) {
    if (dev.owner_id !== undefined && dev.owner_id !== null && String(dev.owner_id).trim()) {
      homeIds.add(String(dev.owner_id).trim());
    }
    if (dev.uid?.trim()) {
      uids.add(dev.uid.trim());
    }
  }

  let lastError: string | undefined;

  for (const uid of uids) {
    try {
      const homes = await tuyaRequest<TuyaHomeInfo[]>(
        `/v1.0/users/${encodeURIComponent(uid)}/homes`
      );
      for (const h of homes ?? []) {
        const hid = h.home_id ?? h.id;
        if (hid !== undefined && hid !== null && String(hid).trim()) {
          homeIds.add(String(hid).trim());
        }
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return { homeIds: Array.from(homeIds), lastError };
}

export async function fetchTuyaRoomMapping(
  rawDevices: TuyaRawDevice[]
): Promise<TuyaRoomMappingResult> {
  const { homeIds, lastError: homeErr } = await resolveTuyaHomeIds(rawDevices);
  let lastError = homeErr;

  const roomNamesSet = new Set<string>();
  const deviceRoomMap = new Map<string, string>();

  if (homeIds.length === 0) {
    try {
      await collectRoomsViaV2Space(null, roomNamesSet, deviceRoomMap);
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  for (const homeId of homeIds) {
    let loadedViaV2 = false;
    try {
      loadedViaV2 = await collectRoomsViaV2Space(homeId, roomNamesSet, deviceRoomMap);
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }

    if (loadedViaV2) continue;

    // Repli sur l'API Smart Home v1.0 si disponible
    try {
      const res = await tuyaRequest<
        TuyaRoomInfo[] | { rooms?: TuyaRoomInfo[] }
      >(`/v1.0/homes/${encodeURIComponent(homeId)}/rooms`);

      const roomsList = Array.isArray(res) ? res : res?.rooms ?? [];
      for (const room of roomsList) {
        const roomId = room.room_id ?? room.id;
        const roomName = room.name?.trim();
        if (!roomId || !roomName) continue;

        roomNamesSet.add(roomName);
        try {
          const roomDevices = await tuyaRequest<Array<{ id?: string }>>(
            `/v1.0/homes/${encodeURIComponent(homeId)}/rooms/${encodeURIComponent(String(roomId))}/devices`
          );
          for (const rd of roomDevices ?? []) {
            if (rd.id) {
              deviceRoomMap.set(rd.id, roomName);
            }
          }
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
        }
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  if (roomNamesSet.size === 0 && lastError) {
    return {
      roomNames: [],
      deviceRoomMap,
      warning: `Pièces Tuya non importées (vérifiez IoT Core / Smart Home Basic Service sur iot.tuya.com) : ${lastError}`,
    };
  }

  return {
    roomNames: Array.from(roomNamesSet),
    deviceRoomMap,
  };
}

export async function fetchTuyaAutomations(
  rawDevices?: TuyaRawDevice[]
): Promise<TuyaAutomationsResult> {
  const devicesSource = rawDevices ?? (await fetchTuyaDevices().catch(() => []));
  const { homeIds, lastError: homeErr } = await resolveTuyaHomeIds(devicesSource);
  let lastError = homeErr;

  const collected = new Map<string, AutomationRecord>();
  const nowIso = new Date().toISOString();

  for (const homeId of homeIds) {
    let foundViaV2 = false;

    for (const ruleKind of ['automation', 'scene'] as const) {
      try {
        const res = await tuyaRequest<
          | Array<Record<string, unknown>>
          | { list?: Array<Record<string, unknown>>; data?: Array<Record<string, unknown>> }
        >(
          `/v2.0/cloud/scene/rule?page_no=1&page_size=50&space_id=${encodeURIComponent(homeId)}&type=${ruleKind}`
        );

        const list = Array.isArray(res) ? res : res?.list ?? res?.data ?? [];
        if (list.length > 0) foundViaV2 = true;

        for (const item of list) {
          let fullItem = item;
          const rid = item.rule_id ?? item.id;
          const hasConds = Array.isArray(item.conditions) && item.conditions.length > 0;
          const hasActs = Array.isArray(item.actions) && item.actions.length > 0;

          if (rid && (!hasActs || (ruleKind === 'automation' && !hasConds))) {
            const detail = await tuyaRequest<Record<string, unknown>>(
              `/v2.0/cloud/scene/rule/${encodeURIComponent(String(rid))}`
            ).catch(() => null);
            if (detail && typeof detail === 'object') {
              fullItem = { ...item, ...detail };
            }
          }

          const normalized = normalizeTuyaRule(fullItem, homeId, ruleKind, nowIso);
          if (normalized) {
            collected.set(normalized.id, normalized);
          }
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    if (foundViaV2) continue;

    // Repli v1.0 : automations + scenes
    try {
      const autoList = await tuyaRequest<Array<Record<string, unknown>>>(
        `/v1.0/homes/${encodeURIComponent(homeId)}/automations`
      );
      for (const item of autoList ?? []) {
        let fullItem = item;
        const aid = item.automation_id ?? item.id;
        const hasConds = Array.isArray(item.conditions) && item.conditions.length > 0;
        const hasActs = Array.isArray(item.actions) && item.actions.length > 0;
        if (aid && (!hasConds || !hasActs)) {
          const detail = await tuyaRequest<Record<string, unknown>>(
            `/v1.0/homes/${encodeURIComponent(homeId)}/automations/${encodeURIComponent(String(aid))}`
          ).catch(() => null);
          if (detail && typeof detail === 'object') {
            fullItem = { ...item, ...detail };
          }
        }
        const normalized = normalizeTuyaRule(fullItem, homeId, 'automation', nowIso);
        if (normalized) collected.set(normalized.id, normalized);
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }

    try {
      const sceneList = await tuyaRequest<Array<Record<string, unknown>>>(
        `/v1.0/homes/${encodeURIComponent(homeId)}/scenes`
      );
      for (const item of sceneList ?? []) {
        const normalized = normalizeTuyaRule(item, homeId, 'scene', nowIso);
        if (normalized) collected.set(normalized.id, normalized);
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  if (collected.size === 0 && lastError) {
    return {
      automations: [],
      warning: `Scénarios Tuya non importés (vérifiez IoT Core / Smart Home Scene Linkage sur iot.tuya.com) : ${lastError}`,
    };
  }

  return {
    automations: Array.from(collected.values()),
  };
}

export async function fetchDeviceSpecification(deviceId: string): Promise<Record<string, TuyaDpSpec>> {
  try {
    const res = await tuyaRequest<{
      status?: Array<{ code: string; type: string; values?: string }>;
      functions?: Array<{ code: string; type: string; values?: string }>;
    }>(`/v1.0/iot-03/devices/${encodeURIComponent(deviceId)}/specification`);

    const map: Record<string, TuyaDpSpec> = {};
    for (const item of [...(res.status ?? []), ...(res.functions ?? [])]) {
      let scale: number | undefined;
      let unit: string | undefined;
      if (item.values) {
        try {
          const parsed = JSON.parse(item.values) as { scale?: number; unit?: string };
          if (typeof parsed.scale === 'number') scale = parsed.scale;
          if (typeof parsed.unit === 'string') unit = parsed.unit;
        } catch {
          // Ignore malformed values JSON
        }
      }
      map[item.code] = { code: item.code, type: item.type, scale, unit };
    }
    return map;
  } catch {
    return {};
  }
}

export interface TuyaBatchStatusItem {
  id: string;
  status: RawDpStatus[];
}

export function mergeRawDpStatuses(
  ...lists: Array<RawDpStatus[] | undefined | null>
): RawDpStatus[] {
  const merged: RawDpStatus[] = [];
  const indexByCode = new Map<string, number>();

  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || typeof item.code !== 'string') continue;
      const code = item.code.trim();
      if (!code || item.value === undefined) continue;
      const key = code.toLowerCase();
      const existingIdx = indexByCode.get(key);
      if (existingIdx === undefined) {
        indexByCode.set(key, merged.length);
        merged.push({ code, value: item.value });
      } else if (merged[existingIdx].value === null && item.value !== null) {
        merged[existingIdx] = { code: merged[existingIdx].code, value: item.value };
      }
    }
  }

  return merged;
}

export async function fetchDeviceShadowProperties(deviceId: string): Promise<RawDpStatus[]> {
  if (!deviceId) return [];
  const encodedId = encodeURIComponent(deviceId);

  try {
    const shadow = await tuyaRequest<
      | { properties?: Array<{ code?: string; value?: unknown }> }
      | Array<{ code?: string; value?: unknown }>
    >(`/v2.0/cloud/thing/${encodedId}/shadow/properties`);

    const props = Array.isArray(shadow) ? shadow : shadow?.properties ?? [];
    const normalized: RawDpStatus[] = [];
    for (const p of props) {
      if (p && typeof p.code === 'string' && p.code.trim() !== '' && p.value !== undefined) {
        normalized.push({ code: p.code.trim(), value: p.value });
      }
    }
    if (normalized.length > 0) {
      return normalized;
    }
  } catch {
    // Repli sur l'endpoint v1.0 si la permission Thing Shadow v2.0 n'est pas activée
  }

  try {
    const legacy = await tuyaRequest<Array<{ code?: string; value?: unknown }>>(
      `/v1.0/devices/${encodedId}/status`
    );
    const normalized: RawDpStatus[] = [];
    for (const item of legacy ?? []) {
      if (
        item &&
        typeof item.code === 'string' &&
        item.code.trim() !== '' &&
        item.value !== undefined
      ) {
        normalized.push({ code: item.code.trim(), value: item.value });
      }
    }
    return normalized;
  } catch {
    return [];
  }
}

export async function fetchBatchStatuses(deviceIds: string[]): Promise<Map<string, RawDpStatus[]>> {
  const result = new Map<string, RawDpStatus[]>();
  if (deviceIds.length === 0) return result;

  // Lots de 20 appareils pour optimiser le quota gratuit Tuya IoT Core
  for (let i = 0; i < deviceIds.length; i += 20) {
    const chunk = deviceIds.slice(i, i + 20);
    const idsParam = chunk.join(',');
    const items = await tuyaRequest<TuyaBatchStatusItem[]>(
      `/v1.0/iot-03/devices/status?device_ids=${idsParam}`
    );
    for (const item of items ?? []) {
      result.set(item.id, item.status ?? []);
    }
  }

  return result;
}

export async function fetchBatchFactoryInfos(
  deviceIds: string[]
): Promise<Map<string, { mac: string | null }>> {
  const result = new Map<string, { mac: string | null }>();
  if (deviceIds.length === 0) return result;

  for (let i = 0; i < deviceIds.length; i += 20) {
    const chunk = deviceIds.slice(i, i + 20);
    try {
      const items = await tuyaRequest<Array<{ id?: string; mac?: string }>>(
        `/v1.0/devices/factory-infos?device_ids=${chunk.join(',')}`
      );
      for (const item of items ?? []) {
        if (item.id) {
          result.set(item.id, { mac: formatMacAddress(item.mac) });
        }
      }
    } catch {
      // Ignore si la permission factory-infos n'est pas autorisée sur le projet Tuya
    }
  }

  return result;
}

export interface TuyaReportLogEntry {
  code: string;
  value: unknown;
  eventTimeMs: number;
  eventId?: number;
}

export async function fetchTuyaDeviceReportLogs(params: {
  deviceId: string;
  codes: string[];
  startTimeMs: number;
  endTimeMs: number;
  size?: number;
  maxPages?: number;
}): Promise<TuyaReportLogEntry[]> {
  if (
    !getTuyaConfig().configured ||
    params.codes.length === 0 ||
    !Number.isFinite(params.startTimeMs) ||
    !Number.isFinite(params.endTimeMs) ||
    params.endTimeMs <= params.startTimeMs
  ) {
    return [];
  }

  const pageSize = Math.min(100, Math.max(10, params.size ?? 50));
  const maxPages = Math.min(5, Math.max(1, params.maxPages ?? 3));
  const entries: TuyaReportLogEntry[] = [];
  let lastRowKey: string | undefined;

  try {
    for (let page = 0; page < maxPages; page++) {
      const query = new URLSearchParams({
        codes: params.codes.join(','),
        start_time: String(Math.floor(params.startTimeMs)),
        end_time: String(Math.floor(params.endTimeMs)),
        size: String(pageSize),
      });
      if (lastRowKey) {
        query.set('last_row_key', lastRowKey);
      }

      const res = await tuyaRequest<
        | {
            has_more?: boolean;
            last_row_key?: string;
            next_row_key?: string;
            logs?: Array<{ code?: string; value?: unknown; event_time?: number | string }>;
          }
        | Array<{ code?: string; value?: unknown; event_time?: number | string }>
      >(`/v1.0/iot-03/devices/${encodeURIComponent(params.deviceId)}/report-logs?${query.toString()}`);

      const rawLogs = Array.isArray(res) ? res : (res?.logs ?? []);
      if (rawLogs.length === 0) break;

      for (const item of rawLogs) {
        if (!item || typeof item.code !== 'string') continue;
        const rawTs = Number(item.event_time);
        if (!Number.isFinite(rawTs) || rawTs <= 0) continue;
        const eventTimeMs = rawTs < 1e12 ? rawTs * 1000 : rawTs;
        entries.push({
          code: item.code,
          value: item.value,
          eventTimeMs,
        });
      }

      if (Array.isArray(res)) break;
      const nextKey = res?.last_row_key || res?.next_row_key;
      if (!res?.has_more || !nextKey || nextKey === lastRowKey || rawLogs.length < pageSize) {
        break;
      }
      lastRowKey = nextKey;
    }

    entries.sort((a, b) => a.eventTimeMs - b.eventTimeMs);
    return entries;
  } catch {
    entries.sort((a, b) => a.eventTimeMs - b.eventTimeMs);
    return entries;
  }
}

export async function fetchTuyaDeviceLogs(params: {
  deviceId: string;
  startTimeMs: number;
  endTimeMs: number;
  types?: string;
  size?: number;
}): Promise<TuyaReportLogEntry[]> {
  if (
    !getTuyaConfig().configured ||
    !Number.isFinite(params.startTimeMs) ||
    !Number.isFinite(params.endTimeMs) ||
    params.endTimeMs <= params.startTimeMs
  ) {
    return [];
  }

  const query = new URLSearchParams({
    type: params.types ?? '1,2,3,4,7',
    start_time: String(Math.floor(params.startTimeMs)),
    end_time: String(Math.floor(params.endTimeMs)),
    size: String(Math.min(50, Math.max(10, params.size ?? 40))),
  });

  try {
    const res = await tuyaRequest<
      | {
          logs?: Array<{
            code?: string;
            value?: unknown;
            event_time?: number | string;
            event_id?: number;
          }>;
        }
      | Array<{
          code?: string;
          value?: unknown;
          event_time?: number | string;
          event_id?: number;
        }>
    >(`/v1.0/devices/${encodeURIComponent(params.deviceId)}/logs?${query.toString()}`);

    const rawLogs = Array.isArray(res) ? res : (res?.logs ?? []);
    const entries: TuyaReportLogEntry[] = [];
    for (const item of rawLogs) {
      if (!item || typeof item.code !== 'string') continue;
      const rawTs = Number(item.event_time);
      if (!Number.isFinite(rawTs) || rawTs <= 0) continue;
      const eventTimeMs = rawTs < 1e12 ? rawTs * 1000 : rawTs;
      entries.push({
        code: item.code,
        value: item.value,
        eventTimeMs,
        ...(typeof item.event_id === 'number' ? { eventId: item.event_id } : {}),
      });
    }
    entries.sort((a, b) => a.eventTimeMs - b.eventTimeMs);
    return entries;
  } catch {
    return [];
  }
}
