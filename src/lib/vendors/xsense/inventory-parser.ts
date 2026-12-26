import { asRecord, toBool, toFiniteNumber as toNum } from '@/lib/utils';
import { formatMacAddress } from '@/lib/vendors/tuya/dp-parser';
import type { DeviceCategory, RawDpStatus } from '@/types';
import type { NormalizedVendorDevice } from '../registry';

function toStr(val: unknown): string | null {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    return trimmed || null;
  }
  return null;
}

function convertBatteryLevel(batInfo: unknown, directPct?: unknown): number | null {
  const pct = toNum(directPct);
  if (pct !== null && pct >= 0 && pct <= 100) return Math.round(pct);

  const lvl = toNum(batInfo);
  if (lvl === null) return null;
  if (lvl > 3 && lvl <= 100) return Math.round(lvl);
  if (lvl >= 3) return 100;
  if (lvl === 2) return 75;
  if (lvl === 1) return 35;
  if (lvl === 0) return 10;
  return null;
}

function classifyXSenseUnitType(
  rawType: string | null,
  rawModel: string | null
): 'baseStation' | 'smokeCoDetector' | 'waterLeakSensor' | 'thermoHygrometer' {
  const combined = `${rawType ?? ''} ${rawModel ?? ''}`.toUpperCase();
  if (combined.includes('SBS50') || combined.includes('SBS10') || combined.includes('BASE') || combined.includes('STATION')) {
    return 'baseStation';
  }
  if (combined.includes('STH') || combined.includes('HYGRO') || combined.includes('THERM')) {
    return 'thermoHygrometer';
  }
  if (combined.includes('SWS') || combined.includes('WATER') || combined.includes('LEAK')) {
    return 'waterLeakSensor';
  }
  return 'smokeCoDetector';
}

function parseDeviceStatusBlock(
  rawStatusInput: unknown,
  unitType: 'baseStation' | 'smokeCoDetector' | 'waterLeakSensor' | 'thermoHygrometer'
): {
  tempC: number | null;
  humidityPct: number | null;
  coPpm: number | null;
  smokeDetected: boolean;
  coDetected: boolean;
  waterLeakDetected: boolean;
  isMuted: boolean;
  alarmStatus: 'normal' | 'smoke' | 'co' | 'water_leak' | 'muted' | 'fault';
  rfLevel: number | null;
  wifiRssi: number | null;
  batteryPct: number | null;
  isOnline: boolean;
} {
  const raw = asRecord(rawStatusInput) ?? {};
  // Les Shadows X-Sense STH51 / STH0A encodent les propriétés sous a/b/c/d
  const status: Record<string, unknown> = { ...raw };
  if (unitType === 'thermoHygrometer') {
    if (status.a !== undefined && status.alarmStatus === undefined) status.alarmStatus = status.a;
    if (status.b !== undefined && status.temperature === undefined) status.temperature = status.b;
    if (status.c !== undefined && status.humidity === undefined) status.humidity = status.c;
    if (status.d !== undefined && status.tempUnit === undefined) status.tempUnit = status.d;
  }

  const tempRaw =
    toNum(status.temperature) ??
    toNum(status.temp) ??
    toNum(status.tempC) ??
    toNum(status.t);
  const tempUnitRaw = toStr(status.tempUnit ?? status.temperatureUnit ?? status.unit)?.toUpperCase();
  let tempC = tempRaw;
  if (tempC !== null && (tempUnitRaw === 'F' || tempUnitRaw === '0')) {
    // Sous X-Sense STH, temperatureUnit === "0" ou "F" peut indiquer Fahrenheit uniquement si unit explicitement F
    if (tempUnitRaw === 'F') {
      tempC = Math.round(((tempC - 32) * (5 / 9)) * 10) / 10;
    } else {
      tempC = Math.round(tempC * 10) / 10;
    }
  } else if (tempC !== null) {
    tempC = Math.round(tempC * 10) / 10;
  }

  const humRaw = toNum(status.humidity) ?? toNum(status.hum) ?? toNum(status.h);
  const humidityPct = humRaw !== null ? Math.round(humRaw * 10) / 10 : null;

  const coPpm = toNum(status.coPpm ?? status.co ?? status.ppm);
  const isMuted = toBool(status.isMuted ?? status.muteStatus ?? status.silenced) ?? false;

  const alarmFlag = toBool(status.alarmStatus ?? status.isAlarm ?? status.alarm) ?? false;
  const smokeDetected =
    (toBool(status.smokeAlarm ?? status.smokeDetected ?? status.smoke) ?? false) ||
    (alarmFlag && unitType === 'smokeCoDetector' && !(coPpm !== null && coPpm >= 30));
  const coDetected =
    (toBool(status.coAlarm ?? status.coDetected) ?? false) ||
    (coPpm !== null && coPpm >= 30);
  const waterLeakDetected =
    (toBool(status.waterLeak ?? status.leakStatus ?? status.waterAlarm ?? status.water) ?? false) ||
    (alarmFlag && unitType === 'waterLeakSensor');
  const fault = toBool(status.fault ?? status.isFault ?? status.sensorFault) ?? false;

  let alarmStatus: 'normal' | 'smoke' | 'co' | 'water_leak' | 'muted' | 'fault' = 'normal';
  if (smokeDetected) alarmStatus = 'smoke';
  else if (coDetected) alarmStatus = 'co';
  else if (waterLeakDetected) alarmStatus = 'water_leak';
  else if (isMuted) alarmStatus = 'muted';
  else if (fault) alarmStatus = 'fault';

  const rfLevel = toNum(status.rfLevel ?? status.rf);
  const wifiRssi = toNum(status.wifiRSSI ?? status.wifiRssi ?? status.rssi);
  const batteryPct = convertBatteryLevel(
    status.batInfo ?? status.batteryLevel,
    status.batteryPct ?? status.battery
  );

  const onlineRaw = toBool(status.online ?? status.onLine ?? status.isOnline);
  const isOnline = onlineRaw !== null ? onlineRaw : true;

  return {
    tempC,
    humidityPct,
    coPpm,
    smokeDetected,
    coDetected,
    waterLeakDetected,
    isMuted,
    alarmStatus,
    rfLevel,
    wifiRssi,
    batteryPct,
    isOnline,
  };
}

/**
 * Normalise la topologie X-Sense Cloud (maisons -> stations SBS50 / appareils Wi-Fi -> capteurs RF)
 * vers les appareils normalisés du cockpit.
 */
export function normalizeXSenseInventory(rawPayload: unknown): NormalizedVendorDevice[] {
  const root = asRecord(rawPayload) ?? {};
  const houses = Array.isArray(root.houses)
    ? root.houses
    : Array.isArray(rawPayload)
      ? rawPayload
      : [root];

  const results: NormalizedVendorDevice[] = [];
  const seenIds = new Set<string>();

  for (const hRaw of houses) {
    const house = asRecord(hRaw);
    if (!house) continue;
    const houseName = toStr(house.houseName ?? house.name);
    const roomNameById = new Map<string, string>();
    const roomsList = Array.isArray(house.rooms) ? house.rooms : [];
    for (const rRaw of roomsList) {
      const rr = asRecord(rRaw);
      const rid = toStr(rr?.roomId ?? rr?.id);
      const rName = toStr(rr?.roomName ?? rr?.name);
      if (rid && rName) roomNameById.set(rid, rName);
    }
    const houseRoomsObj = asRecord(house.houseRooms);
    if (houseRoomsObj) {
      for (const [rid, rVal] of Object.entries(houseRoomsObj)) {
        const rName = toStr(asRecord(rVal)?.roomName ?? asRecord(rVal)?.name ?? rVal);
        if (rid && rName) roomNameById.set(rid, rName);
      }
    }

    const stations = Array.isArray(house.stations)
      ? house.stations
      : Array.isArray(house.stationList)
        ? house.stationList
        : [];
    const standaloneDevices = Array.isArray(house.devices) ? house.devices : [];

    const processNode = (nodeRaw: unknown, parentStationName: string | null) => {
      const node = asRecord(nodeRaw);
      if (!node) return;
      const extId =
        toStr(node.deviceId ?? node.stationId ?? node.deviceSn ?? node.stationSn ?? node.id);
      if (!extId || seenIds.has(extId)) return;
      seenIds.add(extId);

      const model =
        toStr(node.deviceType ?? node.stationType ?? node.category ?? node.model) ?? 'X-Sense';
      const unitType = classifyXSenseUnitType(
        toStr(node.unitType ?? node.deviceType ?? node.stationType ?? node.category),
        model
      );
      const name =
        toStr(node.deviceName ?? node.stationName ?? node.name) ?? `${model} (${extId.slice(-4)})`;
      const roomIdStr = toStr(node.roomId);
      const roomName =
        toStr(node.roomName) ?? (roomIdStr ? roomNameById.get(roomIdStr) ?? null : null);

      const mergedStatus = {
        ...node,
        ...(asRecord(node.shadow) ?? {}),
        ...(asRecord(node.status) ?? {}),
        ...(asRecord(asRecord(node.shadow)?.status) ?? {}),
      };
      const parsed = parseDeviceStatusBlock(mergedStatus, unitType);

      const category: DeviceCategory =
        unitType === 'thermoHygrometer' && (parsed.tempC !== null || parsed.humidityPct !== null)
          ? 'climate'
          : 'other';

      const serialNumber = toStr(node.deviceSn ?? node.stationSn ?? node.sn);
      const firmware = toStr(mergedStatus.swMain ?? mergedStatus.sw ?? node.firmwareVersion ?? node.version);
      const wifiSsid = toStr(mergedStatus.ssid ?? mergedStatus.wifiSsid ?? node.ssid);
      const ipAddress = toStr(mergedStatus.ip ?? mergedStatus.ipAddress ?? node.ip);
      const macAddress = formatMacAddress(
        toStr(mergedStatus.mac ?? mergedStatus.wifiMac ?? node.mac ?? node.wifiMac)
      );

      const rawTraits: RawDpStatus[] = [
        { code: 'xsense:unitType', value: unitType },
        { code: 'xsense:model', value: model },
        { code: 'xsense:alarmStatus', value: parsed.alarmStatus },
        { code: 'xsense:smokeDetected', value: parsed.smokeDetected },
        { code: 'xsense:coDetected', value: parsed.coDetected },
        { code: 'xsense:waterLeakDetected', value: parsed.waterLeakDetected },
        { code: 'xsense:isMuted', value: parsed.isMuted },
        ...(parsed.coPpm !== null ? [{ code: 'xsense:coPpm', value: parsed.coPpm }] : []),
        ...(parsed.rfLevel !== null ? [{ code: 'xsense:rfLevel', value: parsed.rfLevel }] : []),
        ...(parsed.wifiRssi !== null ? [{ code: 'xsense:wifiRssi', value: parsed.wifiRssi }] : []),
        ...(parentStationName ? [{ code: 'xsense:stationName', value: parentStationName }] : []),
        ...(houseName ? [{ code: 'xsense:houseName', value: houseName }] : []),
        ...(serialNumber ? [{ code: 'xsense:serialNumber', value: serialNumber }] : []),
        ...(firmware ? [{ code: 'xsense:firmware', value: firmware }] : []),
        ...(wifiSsid ? [{ code: 'xsense:wifiSsid', value: wifiSsid }] : []),
        ...(parsed.tempC !== null ? [{ code: 'xsense:tempC', value: parsed.tempC }] : []),
        ...(parsed.humidityPct !== null
          ? [{ code: 'xsense:humidityPct', value: parsed.humidityPct }]
          : []),
      ];

      results.push({
        externalId: extId,
        name,
        roomName,
        manufacturer: 'X-Sense',
        model,
        deviceType: unitType,
        category,
        isOnline: parsed.isOnline,
        tempC: parsed.tempC,
        humidityPct: parsed.humidityPct,
        batteryPct: parsed.batteryPct,
        contactOpen: null,
        powerW: null,
        voltageV: null,
        addEleKwh: null,
        macAddress,
        ipAddress,
        rawTraits,
      });

      const subDevices = Array.isArray(node.devs)
        ? node.devs
        : Array.isArray(node.devices)
          ? node.devices
          : [];
      for (const childRaw of subDevices) {
        processNode(childRaw, name);
      }
    };

    for (const st of stations) {
      processNode(st, null);
    }
    for (const dev of standaloneDevices) {
      processNode(dev, null);
    }
  }

  return results;
}

/**
 * Récupère l'inventaire complet X-Sense Cloud (REST + Shadows AWS IoT en GET uniquement)
 * en mode strictement lecture seule.
 */

export interface XSenseHistoryEvent {
  deviceSn: string | null;
  deviceName: string | null;
  eventType: string;
  title: string;
  detail: string;
  severity: 'info' | 'warning' | 'critical';
  timestampMs: number;
}

export function parseXSenseEventHistory(raw: unknown): XSenseHistoryEvent[] {
  const root = asRecord(raw);
  const arr = Array.isArray(raw)
    ? raw
    : Array.isArray(root?.list)
      ? root.list
      : Array.isArray(root?.records)
        ? root.records
        : Array.isArray(root?.messages)
          ? root.messages
          : [];
  const results: XSenseHistoryEvent[] = [];

  for (const itemRaw of arr) {
    const item = asRecord(itemRaw);
    if (!item) continue;

    const rawTime = Number(
      item.createTime ?? item.eventTime ?? item.timestamp ?? item.alarmTime ?? item.time
    );
    if (!Number.isFinite(rawTime) || rawTime <= 0) continue;
    const timestampMs = rawTime < 1e12 ? rawTime * 1000 : rawTime;

    const deviceSn = toStr(item.deviceSn ?? item.sn ?? item.stationSn ?? item.devSn);
    const deviceName = toStr(item.deviceName ?? item.name);
    const rawType = toStr(item.msgType ?? item.eventType ?? item.type ?? item.alarmType) ?? 'event';
    const title =
      toStr(item.title ?? item.msgTitle ?? item.content ?? item.message) ??
      `Événement X-Sense (${rawType})`;
    const detail = toStr(item.content ?? item.desc ?? item.detail ?? item.message) ?? '';

    const combined = `${rawType} ${title} ${detail}`.toLowerCase();
    let severity: 'info' | 'warning' | 'critical' = 'info';
    if (/(smoke|fum[eé]e|co |monoxyde|leak|fuite|alarm|siren|fire)/i.test(combined)) {
      severity = /test|normal|cancel|clear|mute/i.test(combined) ? 'info' : 'critical';
    } else if (/(fault|offline|hors ligne|battery|batterie|mute|silence|warn)/i.test(combined)) {
      severity = 'warning';
    }

    results.push({
      deviceSn,
      deviceName,
      eventType: rawType,
      title,
      detail,
      severity,
      timestampMs,
    });
  }

  results.sort((a, b) => a.timestampMs - b.timestampMs);
  return results;
}
