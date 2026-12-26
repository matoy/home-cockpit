import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { safeEqualString } from './http-utils';
import { contributionHtToTtc, sanitizeTariffContributions } from './tariff-engine';
import { isValidVendorId, normalizeSystems } from './vendors/registry';
import type {
  AutomationAction,
  AutomationCondition,
  AutomationEffectiveTime,
  AutomationMatchType,
  AutomationRecord,
  AutomationRuleType,
  BackupMetricsRange,
  BackupStats,
  CollectionLogRecord,
  DeviceCategory,
  DeviceEventRecord,
  DeviceRecord,
  DeviceVendorLinkRecord,
  DpConfig,
  EnergyMode,
  EnergySource,
  HcSlot,
  MeterReadingGranularity,
  MeterReadingRecord,
  MetricReadingRecord,
  RawDpStatus,
  RoomRecord,
  TariffMode,
  TariffPeriodRecord,
  VendorId,
} from '@/types';

export const BACKUP_FORMAT = 'home-cockpit-backup' as const;
export const BACKUP_VERSION = 1;
export const MAX_GUNZIP_BYTES = 100 * 1024 * 1024; // 100 Mo décompressés max

export interface BackupVendorConnectionItem {
  vendor: VendorId;
  mode: string;
  status: string;
  accessToken: string | null;
  refreshToken: string | null;
  tokenExpiresAt: string | null;
  config: Record<string, unknown>;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface BackupVendorLinkItem extends DeviceVendorLinkRecord {
  vendorMetadata?: Record<string, unknown> | null;
}

export interface BackupArchiveIntegrity {
  algorithm: 'sha256';
  dataSha256: string;
}

export interface BackupArchiveV1 {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  sourceMode: 'live' | 'demo';
  options: {
    includeMetrics: boolean;
    metricsRange: BackupMetricsRange;
    includeEncryptedSessions: boolean;
  };
  integrity?: BackupArchiveIntegrity;
  stats: BackupStats;
  data: {
    rooms: RoomRecord[];
    devices: Array<Omit<DeviceRecord, 'vendorLinks'>>;
    deviceVendorLinks: BackupVendorLinkItem[];
    tariffPeriods: TariffPeriodRecord[];
    automations: AutomationRecord[];
    vendorConnections: BackupVendorConnectionItem[];
    metricReadings: MetricReadingRecord[];
    meterReadings?: MeterReadingRecord[];
    deviceEvents?: DeviceEventRecord[];
    collectionLogs: CollectionLogRecord[];
  };
}

export function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

export function toFiniteNumber(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

export function toNullableNumber(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

export function toStringOrNull(val: unknown): string | null {
  return typeof val === 'string' && val.trim() !== '' ? val : null;
}

export function normalizeIsoDate(val: unknown, fallbackIso?: string): string {
  if (typeof val === 'string' && val.trim()) {
    const parsed = new Date(val);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return fallbackIso ?? new Date().toISOString();
}

export function normalizeIsoDateOrNull(val: unknown): string | null {
  if (typeof val === 'string' && val.trim()) {
    const parsed = new Date(val);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return null;
}

export function computeStatsFromData(
  data: BackupArchiveV1['data']
): BackupStats {
  let minIso: string | null = null;
  let maxIso: string | null = null;
  for (const r of data.metricReadings) {
    if (!minIso || r.recordedAt < minIso) minIso = r.recordedAt;
    if (!maxIso || r.recordedAt > maxIso) maxIso = r.recordedAt;
  }
  const encryptedSessionsCount = data.vendorConnections.filter((vc) =>
    Boolean(vc.accessToken || vc.refreshToken)
  ).length;

  return {
    rooms: data.rooms.length,
    devices: data.devices.length,
    deviceVendorLinks: data.deviceVendorLinks.length,
    tariffPeriods: data.tariffPeriods.length,
    automations: data.automations.length,
    vendorConnections: data.vendorConnections.length,
    encryptedSessionsCount,
    metricReadings: data.metricReadings.length,
    deviceEvents: data.deviceEvents?.length ?? 0,
    collectionLogs: data.collectionLogs.length,
    metricsDateMin: minIso,
    metricsDateMax: maxIso,
  };
}

export function computeBackupDataSha256(data: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(data), 'utf8').digest('hex');
}

export function sanitizeCategory(raw: unknown): DeviceCategory {
  if (
    raw === 'power' ||
    raw === 'climate' ||
    raw === 'contact' ||
    raw === 'motion' ||
    raw === 'hybrid'
  ) {
    return raw;
  }
  return 'other';
}

export function sanitizeEnergyMode(raw: unknown): EnergyMode {
  if (raw === 'add_ele' || raw === 'integration') return raw;
  return 'hybrid';
}

export function sanitizeEnergySource(raw: unknown): EnergySource | null {
  if (raw === 'add_ele' || raw === 'integration') return raw;
  return null;
}

export function sanitizeCoverState(
  raw: unknown
): 'open' | 'partial' | 'closed' | 'unknown' | null {
  if (raw === 'open' || raw === 'partial' || raw === 'closed' || raw === 'unknown') {
    return raw;
  }
  return null;
}

/**
 * Décompresse (si Gzip) et valide un fichier d'archive `.json.gz` ou `.json`.
 */
export function parseAndValidateBackupBuffer(rawBuffer: Buffer): {
  archive: BackupArchiveV1;
  compressed: boolean;
  compressedBytes: number;
  uncompressedBytes: number;
  warnings: string[];
} {
  if (!rawBuffer || rawBuffer.length === 0) {
    throw new Error('Le fichier d’archive est vide.');
  }

  const isGzip = rawBuffer.length >= 2 && rawBuffer[0] === 0x1f && rawBuffer[1] === 0x8b;
  let uncompressedBuf: Buffer;
  try {
    uncompressedBuf = isGzip
      ? zlib.gunzipSync(rawBuffer, { maxOutputLength: MAX_GUNZIP_BYTES })
      : rawBuffer;
  } catch (err) {
    throw new Error(
      `Impossible de décompresser l’archive Gzip : ${err instanceof Error ? err.message : 'fichier corrompu ou trop volumineux'}`
    );
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(uncompressedBuf.toString('utf8'));
  } catch {
    throw new Error('Le fichier fourni n’est pas un JSON valide.');
  }

  const root = asRecord(parsedRaw);
  if (!root || root.format !== BACKUP_FORMAT) {
    throw new Error(
      'Format de sauvegarde non reconnu (attendu : format="home-cockpit-backup").'
    );
  }
  if (root.version !== BACKUP_VERSION) {
    throw new Error(
      `Version de sauvegarde non supportée (${String(root.version ?? 'inconnue')}). Attendue : v${BACKUP_VERSION}.`
    );
  }

  const dataRec = asRecord(root.data);
  if (!dataRec) {
    throw new Error('Archive invalide : section "data" manquante.');
  }

  let parsedIntegrity: BackupArchiveIntegrity | undefined;
  let missingChecksumWarning = false;
  const rawIntegrity = asRecord(root.integrity);
  if (rawIntegrity) {
    const alg = toStringOrNull(rawIntegrity.algorithm);
    const expectedHash = toStringOrNull(rawIntegrity.dataSha256);
    if (alg !== 'sha256' || !expectedHash || !/^[0-9a-f]{64}$/i.test(expectedHash)) {
      throw new Error('Empreinte d’intégrité de l’archive invalide (algorithme SHA-256 attendu).');
    }
    const actualHash = computeBackupDataSha256(root.data);
    if (!safeEqualString(actualHash.toLowerCase(), expectedHash.toLowerCase())) {
      throw new Error('Intégrité de l’archive compromise : empreinte SHA-256 invalide.');
    }
    parsedIntegrity = { algorithm: 'sha256', dataSha256: actualHash };
  } else {
    missingChecksumWarning = true;
  }

  const unknownVendors = new Set<string>();
  const trackVendor = (rawVendor: unknown) => {
    if (typeof rawVendor === 'string') {
      const trimmed = rawVendor.trim();
      if (trimmed && !isValidVendorId(trimmed)) {
        unknownVendors.add(trimmed);
      }
    }
  };

  const rawRooms = Array.isArray(dataRec.rooms) ? dataRec.rooms : [];
  const rawDevices = Array.isArray(dataRec.devices) ? dataRec.devices : [];
  const rawLinks = Array.isArray(dataRec.deviceVendorLinks) ? dataRec.deviceVendorLinks : [];
  const rawTariffs = Array.isArray(dataRec.tariffPeriods) ? dataRec.tariffPeriods : [];
  const rawAutomations = Array.isArray(dataRec.automations) ? dataRec.automations : [];
  const rawConns = Array.isArray(dataRec.vendorConnections) ? dataRec.vendorConnections : [];
  const rawReadings = Array.isArray(dataRec.metricReadings) ? dataRec.metricReadings : [];
  const rawMeterReadings = Array.isArray(dataRec.meterReadings) ? dataRec.meterReadings : [];
  const rawLogs = Array.isArray(dataRec.collectionLogs) ? dataRec.collectionLogs : [];

  const parsedRooms: RoomRecord[] = [];
  for (const item of rawRooms) {
    const rec = asRecord(item);
    const id = toNullableNumber(rec?.id);
    const name = toStringOrNull(rec?.name);
    if (!rec || id === null || !name) continue;
    parsedRooms.push({
      id: Math.trunc(id),
      name: name.trim(),
      icon: toStringOrNull(rec.icon) ?? 'Home',
      color: toStringOrNull(rec.color) ?? '#3b82f6',
      targetTempMin: toFiniteNumber(rec.targetTempMin, 19),
      targetTempMax: toFiniteNumber(rec.targetTempMax, 22),
      targetHumidityMin: toFiniteNumber(rec.targetHumidityMin, 40),
      targetHumidityMax: toFiniteNumber(rec.targetHumidityMax, 60),
      createdAt: normalizeIsoDate(rec.createdAt),
    });
  }

  const parsedDevices: Array<Omit<DeviceRecord, 'vendorLinks'>> = [];
  for (const item of rawDevices) {
    const rec = asRecord(item);
    const id = toStringOrNull(rec?.id);
    const name = toStringOrNull(rec?.name);
    if (!rec || !id || !name) continue;
    trackVendor(rec.primaryVendor);
    if (Array.isArray(rec.systems)) {
      rec.systems.forEach(trackVendor);
    }
    const primaryVendor: VendorId = isValidVendorId(rec.primaryVendor)
      ? rec.primaryVendor
      : 'tuya';
    parsedDevices.push({
      id,
      name,
      customName: toStringOrNull(rec.customName),
      primaryVendor,
      systems: normalizeSystems(rec.systems, primaryVendor),
      roomId: toNullableNumber(rec.roomId) !== null ? Math.trunc(toNullableNumber(rec.roomId)!) : null,
      category: sanitizeCategory(rec.category),
      tuyaCategory: toStringOrNull(rec.tuyaCategory),
      productName: toStringOrNull(rec.productName),
      ipAddress: toStringOrNull(rec.ipAddress),
      macAddress: toStringOrNull(rec.macAddress),
      isOnline: typeof rec.isOnline === 'boolean' ? rec.isOnline : true,
      isMonitored: typeof rec.isMonitored === 'boolean' ? rec.isMonitored : true,
      ignoreOfflineAlert:
        typeof rec.ignoreOfflineAlert === 'boolean' ? rec.ignoreOfflineAlert : false,
      invertCoverBadge:
        typeof rec.invertCoverBadge === 'boolean' ? rec.invertCoverBadge : false,
      excludeFromTotals: typeof rec.excludeFromTotals === 'boolean' ? rec.excludeFromTotals : false,
      energyMode: sanitizeEnergyMode(rec.energyMode),
      dpConfig: (asRecord(rec.dpConfig) as DpConfig) ?? {},
      lastRawStatus: Array.isArray(rec.lastRawStatus)
        ? (rec.lastRawStatus as RawDpStatus[])
        : null,
      lastSeenAt: normalizeIsoDateOrNull(rec.lastSeenAt),
      lastPowerW: toNullableNumber(rec.lastPowerW),
      lastVoltageV: toNullableNumber(rec.lastVoltageV),
      lastAddEleKwh: toNullableNumber(rec.lastAddEleKwh),
      lastTempC: toNullableNumber(rec.lastTempC),
      lastHumidityPct: toNullableNumber(rec.lastHumidityPct),
      lastBatteryPct: toNullableNumber(rec.lastBatteryPct),
      lastContactOpen: typeof rec.lastContactOpen === 'boolean' ? rec.lastContactOpen : null,
    });
  }

  const parsedLinks: BackupVendorLinkItem[] = [];
  for (const item of rawLinks) {
    const rec = asRecord(item);
    const deviceId = toStringOrNull(rec?.deviceId);
    const externalId = toStringOrNull(rec?.externalId);
    trackVendor(rec?.vendor);
    if (!rec || !deviceId || !externalId || !isValidVendorId(rec.vendor)) continue;
    parsedLinks.push({
      id: Math.trunc(toFiniteNumber(rec.id, parsedLinks.length + 1)),
      deviceId,
      vendor: rec.vendor,
      externalId,
      externalName: toStringOrNull(rec.externalName),
      vendorMetadata: asRecord(rec.vendorMetadata),
      isPrimaryTelemetry: typeof rec.isPrimaryTelemetry === 'boolean' ? rec.isPrimaryTelemetry : false,
      linkedAt: normalizeIsoDate(rec.linkedAt),
    });
  }

  const parsedTariffs: TariffPeriodRecord[] = [];
  for (const item of rawTariffs) {
    const rec = asRecord(item);
    const label = toStringOrNull(rec?.label);
    const startDate = toStringOrNull(rec?.startDate);
    if (!rec || !label || !startDate) continue;
    const mode: TariffMode =
      rec.mode === 'TEMPO' ? 'TEMPO' : rec.mode === 'HP_HC' ? 'HP_HC' : 'BASE';
    const slots: HcSlot[] = Array.isArray(rec.hcSlots)
      ? rec.hcSlots
          .map(asRecord)
          .filter(
            (s): s is Record<string, unknown> =>
              s !== null && typeof s.start === 'string' && typeof s.end === 'string'
          )
          .map((s) => ({ start: s.start as string, end: s.end as string }))
      : [];
    const parsedVatRatePct = toFiniteNumber(rec.vatRatePct, 20);
    const legacyExciseRateEur = toFiniteNumber(rec.exciseRateEur, 0);
    let parsedContributions = sanitizeTariffContributions(rec.contributions);
    let baseRateEur = toNullableNumber(rec.baseRateEur);
    let hpRateEur = toNullableNumber(rec.hpRateEur);
    let hcRateEur = toNullableNumber(rec.hcRateEur);
    const rawTempo = asRecord(rec.tempoConfig) as TariffPeriodRecord['tempoConfig'] | null;
    let tempoConfig: TariffPeriodRecord['tempoConfig'] = rawTempo ? { ...rawTempo } : null;
    let finalExciseRateEur = legacyExciseRateEur;

    // Rétrocompatibilité des anciennes sauvegardes : convertir exciseRateEur > 0 en ligne de contribution dédiée
    if (parsedContributions.length === 0 && legacyExciseRateEur > 0) {
      const legacyExciseTtc = contributionHtToTtc(legacyExciseRateEur, parsedVatRatePct);
      parsedContributions = [
        {
          id: 'excise',
          name: "Accise sur l'électricité",
          kind: 'per_kwh',
          amountHtEur: legacyExciseRateEur,
          vatRatePct: parsedVatRatePct,
        },
      ];
      const stripExcise = (val: number | null) =>
        val !== null ? Math.max(0, Math.round((val - legacyExciseTtc) * 1_000_000) / 1_000_000) : null;
      baseRateEur = stripExcise(baseRateEur);
      hpRateEur = stripExcise(hpRateEur);
      hcRateEur = stripExcise(hcRateEur);
      if (tempoConfig) {
        tempoConfig = {
          ...tempoConfig,
          blueHpRateEur: stripExcise(tempoConfig.blueHpRateEur) ?? 0,
          blueHcRateEur: stripExcise(tempoConfig.blueHcRateEur) ?? 0,
          whiteHpRateEur: stripExcise(tempoConfig.whiteHpRateEur) ?? 0,
          whiteHcRateEur: stripExcise(tempoConfig.whiteHcRateEur) ?? 0,
          redHpRateEur: stripExcise(tempoConfig.redHpRateEur) ?? 0,
          redHcRateEur: stripExcise(tempoConfig.redHcRateEur) ?? 0,
        };
      }
      finalExciseRateEur = 0;
    }

    parsedTariffs.push({
      id: Math.trunc(toFiniteNumber(rec.id, parsedTariffs.length + 1)),
      label,
      startDate,
      endDate: toStringOrNull(rec.endDate),
      mode,
      baseRateEur,
      hpRateEur,
      hcRateEur,
      hcSlots: slots,
      tempoConfig,
      monthlySubscriptionEur: toFiniteNumber(rec.monthlySubscriptionEur, 0),
      vatRatePct: parsedVatRatePct,
      subscriptionVatRatePct: toFiniteNumber(rec.subscriptionVatRatePct, 20),
      exciseRateEur: finalExciseRateEur,
      contributions: parsedContributions,
      createdAt: normalizeIsoDate(rec.createdAt),
    });
  }

  const parsedAutomations: AutomationRecord[] = [];
  for (const item of rawAutomations) {
    const rec = asRecord(item);
    const id = toStringOrNull(rec?.id);
    const name = toStringOrNull(rec?.name);
    if (!rec || !id || !name) continue;
    trackVendor(rec.vendor);
    const ruleType: AutomationRuleType = rec.ruleType === 'scene' ? 'scene' : 'automation';
    const matchType: AutomationMatchType =
      rec.matchType === 'all' || rec.matchType === 'any' || rec.matchType === 'manual'
        ? rec.matchType
        : 'any';
    parsedAutomations.push({
      id,
      homeId: toStringOrNull(rec.homeId),
      vendor: isValidVendorId(rec.vendor) ? rec.vendor : 'tuya',
      name,
      ruleType,
      enabled: typeof rec.enabled === 'boolean' ? rec.enabled : true,
      matchType,
      effectiveTime: (asRecord(rec.effectiveTime) as AutomationEffectiveTime | null) ?? null,
      conditions: Array.isArray(rec.conditions)
        ? (rec.conditions as AutomationCondition[])
        : [],
      actions: Array.isArray(rec.actions) ? (rec.actions as AutomationAction[]) : [],
      rawPayload: rec.rawPayload ?? null,
      syncedAt: normalizeIsoDate(rec.syncedAt),
    });
  }

  const parsedConns: BackupVendorConnectionItem[] = [];
  for (const item of rawConns) {
    const rec = asRecord(item);
    trackVendor(rec?.vendor);
    if (!rec || !isValidVendorId(rec.vendor)) continue;
    parsedConns.push({
      vendor: rec.vendor,
      mode: toStringOrNull(rec.mode) ?? 'cloud_account',
      status: toStringOrNull(rec.status) ?? 'disconnected',
      accessToken: typeof rec.accessToken === 'string' ? rec.accessToken : null,
      refreshToken: typeof rec.refreshToken === 'string' ? rec.refreshToken : null,
      tokenExpiresAt: normalizeIsoDateOrNull(rec.tokenExpiresAt),
      config: asRecord(rec.config) ?? {},
      lastSyncedAt: normalizeIsoDateOrNull(rec.lastSyncedAt),
      lastError: toStringOrNull(rec.lastError),
    });
  }

  const parsedReadings: MetricReadingRecord[] = [];
  for (const item of rawReadings) {
    const rec = asRecord(item);
    const deviceId = toStringOrNull(rec?.deviceId);
    const recordedAt = normalizeIsoDateOrNull(rec?.recordedAt);
    if (!rec || !deviceId || !recordedAt) continue;
    parsedReadings.push({
      id: Math.trunc(toFiniteNumber(rec.id, parsedReadings.length + 1)),
      deviceId,
      roomId: toNullableNumber(rec.roomId) !== null ? Math.trunc(toNullableNumber(rec.roomId)!) : null,
      recordedAt,
      powerW: toNullableNumber(rec.powerW),
      voltageV: toNullableNumber(rec.voltageV),
      energyKwh: toNullableNumber(rec.energyKwh),
      energySource: sanitizeEnergySource(rec.energySource),
      tempC: toNullableNumber(rec.tempC),
      humidityPct: toNullableNumber(rec.humidityPct),
      contactOpen: typeof rec.contactOpen === 'boolean' ? rec.contactOpen : null,
      coverState: sanitizeCoverState(rec.coverState),
      coverOpenPct: toNullableNumber(rec.coverOpenPct),
    });
  }

  const parsedMeterReadings: MeterReadingRecord[] = [];
  for (const item of rawMeterReadings) {
    const rec = asRecord(item);
    const pointId = toStringOrNull(rec?.pointId);
    const recordedAt = normalizeIsoDateOrNull(rec?.recordedAt);
    const dateKey = toStringOrNull(rec?.dateKey);
    if (!rec || !pointId || !recordedAt || !dateKey) continue;
    const rawGran = toStringOrNull(rec.granularity);
    const granularity: MeterReadingGranularity =
      rawGran === 'load_curve_30m' || rawGran === 'max_power_daily' ? rawGran : 'daily_kwh';
    parsedMeterReadings.push({
      id: Math.trunc(toFiniteNumber(rec.id, parsedMeterReadings.length + 1)),
      pointId,
      granularity,
      recordedAt,
      dateKey,
      energyKwh: toNullableNumber(rec.energyKwh),
      powerW: toNullableNumber(rec.powerW),
    });
  }

  const parsedLogs: CollectionLogRecord[] = [];
  for (const item of rawLogs) {
    const rec = asRecord(item);
    const executedAt = normalizeIsoDateOrNull(rec?.executedAt);
    if (!rec || !executedAt) continue;
    parsedLogs.push({
      id: Math.trunc(toFiniteNumber(rec.id, parsedLogs.length + 1)),
      executedAt,
      trigger: rec.trigger === 'manual' ? 'manual' : 'schedule',
      devicesCount: Math.max(0, Math.trunc(toFiniteNumber(rec.devicesCount, 0))),
      readingsInserted: Math.max(0, Math.trunc(toFiniteNumber(rec.readingsInserted, 0))),
      status: rec.status === 'error' ? 'error' : 'success',
      errorMessage: toStringOrNull(rec.errorMessage),
      durationMs: toNullableNumber(rec.durationMs) !== null ? Math.trunc(toNullableNumber(rec.durationMs)!) : null,
    });
  }

  const rawDeviceEvents = Array.isArray(dataRec.deviceEvents) ? dataRec.deviceEvents : [];
  const parsedDeviceEvents: DeviceEventRecord[] = [];
  for (const item of rawDeviceEvents) {
    const rec = asRecord(item);
    const deviceId = toStringOrNull(rec?.deviceId);
    const eventType = toStringOrNull(rec?.eventType);
    const summary = toStringOrNull(rec?.summary);
    const dedupKey = toStringOrNull(rec?.dedupKey);
    const occurredAt = normalizeIsoDateOrNull(rec?.occurredAt);
    if (!rec || !deviceId || !eventType || !summary || !dedupKey || !occurredAt) continue;
    parsedDeviceEvents.push({
      id: Math.trunc(toFiniteNumber(rec.id, parsedDeviceEvents.length + 1)),
      deviceId,
      roomId: toNullableNumber(rec.roomId) !== null ? Math.trunc(toNullableNumber(rec.roomId)!) : null,
      vendor: isValidVendorId(rec.vendor) ? rec.vendor : 'tuya',
      domain:
        rec.domain === 'contact' ||
        rec.domain === 'cover' ||
        rec.domain === 'hvac' ||
        rec.domain === 'security'
          ? rec.domain
          : 'security',
      eventType,
      severity:
        rec.severity === 'critical' || rec.severity === 'warning' ? rec.severity : 'info',
      source:
        rec.source === 'cloud_log' || rec.source === 'cloud_execution'
          ? rec.source
          : 'state_diff',
      origin: toStringOrNull(rec.origin),
      summary,
      prevValue: toStringOrNull(rec.prevValue),
      newValue: toStringOrNull(rec.newValue),
      metadata: asRecord(rec.metadata),
      dedupKey,
      occurredAt,
    });
  }

  const data: BackupArchiveV1['data'] = {
    rooms: parsedRooms,
    devices: parsedDevices,
    deviceVendorLinks: parsedLinks,
    tariffPeriods: parsedTariffs,
    automations: parsedAutomations,
    vendorConnections: parsedConns,
    metricReadings: parsedReadings,
    ...(parsedMeterReadings.length > 0 ? { meterReadings: parsedMeterReadings } : {}),
    ...(parsedDeviceEvents.length > 0 ? { deviceEvents: parsedDeviceEvents } : {}),
    collectionLogs: parsedLogs,
  };

  const stats = computeStatsFromData(data);
  const optRec = asRecord(root.options);
  const rawRange = optRec?.metricsRange;
  const metricsRange: BackupMetricsRange =
    rawRange === 'none' ||
    rawRange === '30d' ||
    rawRange === '90d' ||
    rawRange === '365d' ||
    rawRange === 'all'
      ? rawRange
      : stats.metricReadings > 0
        ? 'all'
        : 'none';

  const archive: BackupArchiveV1 = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: normalizeIsoDate(root.exportedAt),
    sourceMode: root.sourceMode === 'live' ? 'live' : 'demo',
    options: {
      includeMetrics: stats.metricReadings > 0,
      metricsRange,
      includeEncryptedSessions: stats.encryptedSessionsCount > 0,
    },
    ...(parsedIntegrity ? { integrity: parsedIntegrity } : {}),
    stats,
    data,
  };

  const warnings: string[] = [];
  if (missingChecksumWarning) {
    warnings.push(
      'Archive sans empreinte SHA-256 (format hérité) : intégrité des données non vérifiée cryptographiquement.'
    );
  }
  if (unknownVendors.size > 0) {
    warnings.push(
      `${unknownVendors.size} fournisseur(s) non reconnu(s) sur cette instance (${Array.from(unknownVendors).join(', ')}) : certaines liaisons ou connexions seront ignorées.`
    );
  }
  if (stats.encryptedSessionsCount > 0) {
    warnings.push(
      `Cette archive contient ${stats.encryptedSessionsCount} session(s) chiffrée(s) (AES-256-GCM). La restauration de ces jetons nécessite la même TOKEN_ENCRYPTION_KEY / APP_PASSWORD.`
    );
  }
  if (stats.metricReadings === 0) {
    warnings.push('Archive de configuration uniquement (0 relevé métrique inclus).');
  }

  return {
    archive,
    compressed: isGzip,
    compressedBytes: rawBuffer.length,
    uncompressedBytes: uncompressedBuf.length,
    warnings,
  };
}
