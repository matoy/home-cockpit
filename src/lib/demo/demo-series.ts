import { buildEventDedupKey } from '../device-events';
import type {
  CollectionLogRecord,
  DeviceEventRecord,
  DeviceRecord,
  MeterReadingRecord,
  MetricReadingRecord,
} from '@/types';

export function pseudoNoise(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

export function generateDemoReadingsAndSyncDevices(
  alignedNow: Date,
  devices: DeviceRecord[]
): { readings: MetricReadingRecord[]; nextReadingId: number } {
  // Génération de 30 jours au pas de 30 minutes (1 440 points par appareil)
  const readings: MetricReadingRecord[] = [];
  let nextReadingId = 1;
  const totalSteps = 30 * 48;

  const cumulativeAddEle = new Map<string, number>([
    ['bf81a2c9salonplug01', 12.0],
    ['bf81a2c9bureaudesk1', 20.0],
    ['bf81a2c9cuisinefrigo', 28.0],
    ['kasa_demo_hs110_lavelinge', 14.0],
    ['xiaomi_demo_plug_bureau', 16.0],
  ]);

  for (let step = totalSteps; step >= 0; step--) {
    const ts = new Date(alignedNow.getTime() - step * 30 * 60_000);
    const tsIso = ts.toISOString();
    const hour = ts.getHours() + ts.getMinutes() / 60;
    const dayPhase = Math.sin(((hour - 6) / 24) * 2 * Math.PI);

    // 1. Salon Plug (TV soirée + box H24 ~28W)
    {
      const noise = pseudoNoise(step * 1.1);
      const isEvening = hour >= 18.5 && hour <= 23.5;
      const isDay = hour >= 9 && hour < 18.5;
      const base = isEvening ? 135 : isDay ? 52 : 28;
      const powerW = Math.round((base + noise * 32) * 10) / 10;
      const prevAdd = cumulativeAddEle.get('bf81a2c9salonplug01') ?? 12;
      const kwh = Math.round((powerW / 1000) * 0.5 * 10000) / 10000;
      cumulativeAddEle.set('bf81a2c9salonplug01', prevAdd + kwh);
      readings.push({
        id: nextReadingId++,
        deviceId: 'bf81a2c9salonplug01',
        roomId: 1,
        recordedAt: tsIso,
        powerW,
        voltageV: 230 + Math.round(noise * 40) / 10,
        energyKwh: kwh,
        energySource: 'add_ele',
        tempC: null,
        humidityPct: null,
        contactOpen: null,
      });
    }

    // 2. Salon Climate
    {
      const noise = pseudoNoise(step * 1.3);
      const tempC = Math.round((20.8 + dayPhase * 1.1 + (noise - 0.5) * 0.4) * 10) / 10;
      const humidityPct = Math.round(49 - dayPhase * 3 + (noise - 0.5) * 4);
      readings.push({
        id: nextReadingId++,
        deviceId: 'bf81a2c9salonclim01',
        roomId: 1,
        recordedAt: tsIso,
        powerW: null,
        voltageV: null,
        energyKwh: null,
        energySource: null,
        tempC,
        humidityPct,
        contactOpen: null,
      });
    }

    // 3. Bureau Plug (PC journée 09h-18h + veille 18W)
    {
      const noise = pseudoNoise(step * 1.7);
      const dayOfWeek = ts.getDay();
      const isWorkday = dayOfWeek >= 1 && dayOfWeek <= 5;
      const isWorking = isWorkday && hour >= 9 && hour <= 18.5;
      const isEveningGaming = hour >= 20.5 && hour <= 22.5 && noise > 0.35;
      const base = isWorking ? 210 : isEveningGaming ? 280 : 18;
      const powerW = Math.round((base + noise * (isWorking ? 75 : 8)) * 10) / 10;
      const prevAdd = cumulativeAddEle.get('bf81a2c9bureaudesk1') ?? 20;
      const kwh = Math.round((powerW / 1000) * 0.5 * 10000) / 10000;
      cumulativeAddEle.set('bf81a2c9bureaudesk1', prevAdd + kwh);
      readings.push({
        id: nextReadingId++,
        deviceId: 'bf81a2c9bureaudesk1',
        roomId: 2,
        recordedAt: tsIso,
        powerW,
        voltageV: 230.5 + Math.round(noise * 30) / 10,
        energyKwh: kwh,
        energySource: 'add_ele',
        tempC: null,
        humidityPct: null,
        contactOpen: null,
      });
    }

    // 4. Bureau Climate
    {
      const noise = pseudoNoise(step * 2.1);
      const isWorkHours = hour >= 9 && hour <= 19;
      const pcHeat = isWorkHours ? 0.9 : 0;
      const tempC = Math.round((20.4 + pcHeat + dayPhase * 0.9 + (noise - 0.5) * 0.4) * 10) / 10;
      const humidityPct = Math.round(45 - dayPhase * 2 + (noise - 0.5) * 3);
      readings.push({
        id: nextReadingId++,
        deviceId: 'bf81a2c9bureauclim1',
        roomId: 2,
        recordedAt: tsIso,
        powerW: null,
        voltageV: null,
        energyKwh: null,
        energySource: null,
        tempC,
        humidityPct,
        contactOpen: null,
      });
    }

    // 5. Cuisine Frigo
    {
      const noise = pseudoNoise(step * 2.7);
      const compressorOn = step % 3 !== 0 || noise > 0.6;
      const powerW = Math.round((compressorOn ? 88 + noise * 18 : 4 + noise * 2) * 10) / 10;
      const prevAdd = cumulativeAddEle.get('bf81a2c9cuisinefrigo') ?? 28;
      const kwh = Math.round((powerW / 1000) * 0.5 * 10000) / 10000;
      cumulativeAddEle.set('bf81a2c9cuisinefrigo', prevAdd + kwh);
      readings.push({
        id: nextReadingId++,
        deviceId: 'bf81a2c9cuisinefrigo',
        roomId: 3,
        recordedAt: tsIso,
        powerW,
        voltageV: 231.2,
        energyKwh: kwh,
        energySource: 'add_ele',
        tempC: null,
        humidityPct: null,
        contactOpen: null,
      });
    }

    // 6. Chambre Convecteur
    {
      const noise = pseudoNoise(step * 3.1);
      const isColdWindow = hour >= 20 || hour <= 7.5;
      const powerW = isColdWindow
        ? Math.round((280 + noise * 450) * 10) / 10
        : Math.round((2 + noise * 3) * 10) / 10;
      const kwh = Math.round((powerW / 1000) * 0.5 * 10000) / 10000;
      readings.push({
        id: nextReadingId++,
        deviceId: 'bf81a2c9chambreelec',
        roomId: 4,
        recordedAt: tsIso,
        powerW,
        voltageV: 229.6,
        energyKwh: kwh,
        energySource: 'integration',
        tempC: null,
        humidityPct: null,
        contactOpen: null,
      });
    }

    // 7. Chambre Climate
    {
      const noise = pseudoNoise(step * 3.5);
      const tempC = Math.round((18.8 + dayPhase * 0.8 + (noise - 0.5) * 0.3) * 10) / 10;
      const humidityPct = Math.round(53 + (noise - 0.5) * 4);
      readings.push({
        id: nextReadingId++,
        deviceId: 'bf81a2c9chambreclim',
        roomId: 4,
        recordedAt: tsIso,
        powerW: null,
        voltageV: null,
        energyKwh: null,
        energySource: null,
        tempC,
        humidityPct,
        contactOpen: null,
      });
    }

    // 8. Salle de Bain Climate
    {
      const noise = pseudoNoise(step * 3.9);
      const showerMorning = hour >= 7 && hour <= 8.5;
      const showerEvening = hour >= 20 && hour <= 21.5;
      const humSpike = showerMorning ? 20 : showerEvening ? 16 : 0;
      const tempC =
        Math.round((21.2 + (showerMorning || showerEvening ? 1.4 : 0) + (noise - 0.5) * 0.5) * 10) /
        10;
      const humidityPct = Math.min(88, Math.round(54 + humSpike + (noise - 0.5) * 4));
      readings.push({
        id: nextReadingId++,
        deviceId: 'bf81a2c9sdbclim001',
        roomId: 5,
        recordedAt: tsIso,
        powerW: null,
        voltageV: null,
        energyKwh: null,
        energySource: null,
        tempC,
        humidityPct,
        contactOpen: null,
      });
    }

    // 9. Capteur Porte Entrée
    {
      const noise = pseudoNoise(step * 4.3);
      const isDay = hour >= 8 && hour <= 21;
      const open = step > 0 && isDay && noise > 0.91;
      readings.push({
        id: nextReadingId++,
        deviceId: 'bf81a2c9entree001',
        roomId: 1,
        recordedAt: tsIso,
        powerW: null,
        voltageV: null,
        energyKwh: null,
        energySource: null,
        tempC: null,
        humidityPct: null,
        contactOpen: open,
      });
    }

    // 10. Capteur Baie Vitrée Salon
    {
      const noise = pseudoNoise(step * 4.7);
      const open = step === 0 || (hour >= 13 && hour <= 17.5 && noise > 0.65);
      readings.push({
        id: nextReadingId++,
        deviceId: 'bf81a2c9salonbaie',
        roomId: 1,
        recordedAt: tsIso,
        powerW: null,
        voltageV: null,
        energyKwh: null,
        energySource: null,
        tempC: null,
        humidityPct: null,
        contactOpen: open,
      });
    }

    // 11. Capteur Fenêtre Chambre
    {
      const noise = pseudoNoise(step * 5.1);
      const open = step > 0 && hour >= 8 && hour <= 9.5 && noise > 0.35;
      readings.push({
        id: nextReadingId++,
        deviceId: 'bf81a2c9chambrefen',
        roomId: 4,
        recordedAt: tsIso,
        powerW: null,
        voltageV: null,
        energyKwh: null,
        energySource: null,
        tempC: null,
        humidityPct: null,
        contactOpen: open,
      });
    }

    // 12. Kasa Lave-Linge HS110
    {
      const noise = pseudoNoise(step * 5.7);
      const isWashWindow = step % 48 >= 18 && step % 48 <= 21 && (step % 3 === 0 || noise > 0.45);
      const powerW = Math.round((isWashWindow ? 420 + noise * 950 : 2.2 + noise * 1.4) * 10) / 10;
      const prevAdd = cumulativeAddEle.get('kasa_demo_hs110_lavelinge') ?? 14;
      const kwh = Math.round((powerW / 1000) * 0.5 * 10000) / 10000;
      cumulativeAddEle.set('kasa_demo_hs110_lavelinge', prevAdd + kwh);
      readings.push({
        id: nextReadingId++,
        deviceId: 'kasa_demo_hs110_lavelinge',
        roomId: 5,
        recordedAt: tsIso,
        powerW,
        voltageV: 230.2 + Math.round(noise * 20) / 10,
        energyKwh: kwh,
        energySource: 'add_ele',
        tempC: null,
        humidityPct: null,
        contactOpen: null,
      });
    }

    // 13. Volet Roulant Salon (Somfy io)
    {
      const noise = pseudoNoise(step * 6.1);
      const isDay = hour >= 8 && hour <= 20.5;
      const coverOpenPct =
        step === 0
          ? 75
          : isDay
            ? hour >= 13 && hour <= 16.5 && noise > 0.4
              ? 55
              : 100
            : 0;
      const coverState: MetricReadingRecord['coverState'] =
        coverOpenPct === 0 ? 'closed' : coverOpenPct === 100 ? 'open' : 'partial';
      readings.push({
        id: nextReadingId++,
        deviceId: 'somfy_demo_volet_salon',
        roomId: 1,
        recordedAt: tsIso,
        powerW: null,
        voltageV: null,
        energyKwh: null,
        energySource: null,
        tempC: null,
        humidityPct: null,
        contactOpen: null,
        coverState,
        coverOpenPct,
      });
    }

    // 14. Volet Bureau Tubular Motor (Tuya cl)
    {
      const noise = pseudoNoise(step * 6.5);
      const isDay = hour >= 8.5 && hour <= 19.5;
      const coverOpenPct = step === 0 ? 100 : isDay ? (noise > 0.7 ? 80 : 100) : 0;
      const coverState: MetricReadingRecord['coverState'] =
        coverOpenPct === 0 ? 'closed' : coverOpenPct === 100 ? 'open' : 'partial';
      readings.push({
        id: nextReadingId++,
        deviceId: 'bf81a2c9tubularbureau',
        roomId: 2,
        recordedAt: tsIso,
        powerW: null,
        voltageV: null,
        energyKwh: null,
        energySource: null,
        tempC: null,
        humidityPct: null,
        contactOpen: null,
        coverState,
        coverOpenPct,
      });
    }

    // 15. Daikin Stylish Salon
    {
      const noise = pseudoNoise(step * 6.9);
      const isHeatingWindow = (hour >= 6.5 && hour <= 9.5) || (hour >= 17.5 && hour <= 23);
      const kwh = isHeatingWindow
        ? Math.round((0.14 + noise * 0.22) * 1000) / 1000
        : Math.round((0.02 + noise * 0.03) * 1000) / 1000;
      const tempC =
        step === 0
          ? 21.3
          : Math.round(
              (20.8 + dayPhase * 0.8 + (isHeatingWindow ? 0.5 : 0) + (noise - 0.5) * 0.3) * 10
            ) / 10;
      const humidityPct = step === 0 ? 47 : Math.round(47 + (noise - 0.5) * 4);
      const prevAdd = cumulativeAddEle.get('daikin_demo_stylish_salon') ?? 240;
      cumulativeAddEle.set('daikin_demo_stylish_salon', prevAdd + kwh);
      readings.push({
        id: nextReadingId++,
        deviceId: 'daikin_demo_stylish_salon',
        roomId: 1,
        recordedAt: tsIso,
        powerW: null,
        voltageV: null,
        energyKwh: kwh,
        energySource: 'add_ele',
        tempC,
        humidityPct,
        contactOpen: null,
      });
    }

    // 16. Daikin Perfera Chambre
    {
      const noise = pseudoNoise(step * 7.3);
      const isEvening = hour >= 19.5 && hour <= 22.5;
      const kwh = isEvening
        ? Math.round((0.09 + noise * 0.14) * 1000) / 1000
        : Math.round((0.01 + noise * 0.015) * 1000) / 1000;
      const tempC =
        step === 0 ? 18.9 : Math.round((18.5 + dayPhase * 0.6 + (noise - 0.5) * 0.3) * 10) / 10;
      const humidityPct = step === 0 ? 51 : Math.round(51 + (noise - 0.5) * 4);
      const prevAdd = cumulativeAddEle.get('daikin_demo_perfera_chambre') ?? 140;
      cumulativeAddEle.set('daikin_demo_perfera_chambre', prevAdd + kwh);
      readings.push({
        id: nextReadingId++,
        deviceId: 'daikin_demo_perfera_chambre',
        roomId: 4,
        recordedAt: tsIso,
        powerW: null,
        voltageV: null,
        energyKwh: kwh,
        energySource: 'add_ele',
        tempC,
        humidityPct,
        contactOpen: null,
      });
    }

    // 17. X-Sense STH51 Bureau
    {
      const noise = pseudoNoise(step * 7.7);
      const tempC =
        step === 0 ? 20.6 : Math.round((20.2 + dayPhase * 0.7 + (noise - 0.5) * 0.3) * 10) / 10;
      const humidityPct = step === 0 ? 48 : Math.round(48 + (noise - 0.5) * 4);
      readings.push({
        id: nextReadingId++,
        deviceId: 'xsense_demo_sth51_bureau',
        roomId: 5,
        recordedAt: tsIso,
        powerW: null,
        voltageV: null,
        energyKwh: null,
        energySource: null,
        tempC,
        humidityPct,
        contactOpen: null,
      });
    }

    // 18. Xiaomi Mi Temp & Humidity Monitor 2 Chambre
    {
      const noise = pseudoNoise(step * 8.1);
      const tempC =
        step === 0 ? 19.1 : Math.round((18.8 + dayPhase * 0.5 + (noise - 0.5) * 0.3) * 10) / 10;
      const humidityPct = step === 0 ? 50 : Math.round(50 + (noise - 0.5) * 4);
      readings.push({
        id: nextReadingId++,
        deviceId: 'xiaomi_demo_thermo_chambre',
        roomId: 4,
        recordedAt: tsIso,
        powerW: null,
        voltageV: null,
        energyKwh: null,
        energySource: null,
        tempC,
        humidityPct,
        contactOpen: null,
      });
    }

    // 19. Xiaomi Smart Plug Wi-Fi Bureau
    {
      const noise = pseudoNoise(step * 8.5);
      const isWorkHours = hour >= 8.5 && hour <= 19;
      const powerW = isWorkHours
        ? Math.round((38 + noise * 22) * 10) / 10
        : Math.round((4 + noise * 3) * 10) / 10;
      const kwh = Math.round((powerW / 1000) * 0.5 * 10000) / 10000;
      const prevAdd = cumulativeAddEle.get('xiaomi_demo_plug_bureau') ?? 16;
      cumulativeAddEle.set('xiaomi_demo_plug_bureau', prevAdd + kwh);
      readings.push({
        id: nextReadingId++,
        deviceId: 'xiaomi_demo_plug_bureau',
        roomId: 5,
        recordedAt: tsIso,
        powerW,
        voltageV: 231,
        energyKwh: kwh,
        energySource: 'add_ele',
        tempC: null,
        humidityPct: null,
        contactOpen: null,
      });
    }

    // 20. Xiaomi Capteur Porte Entrée
    {
      const daySlot = step % 48;
      const isOpen = step > 0 && (daySlot === 16 || daySlot === 35);
      readings.push({
        id: nextReadingId++,
        deviceId: 'xiaomi_demo_door_entree',
        roomId: 3,
        recordedAt: tsIso,
        powerW: null,
        voltageV: null,
        energyKwh: null,
        energySource: null,
        tempC: null,
        humidityPct: null,
        contactOpen: isOpen,
      });
    }

    // 21. Xiaomi Smart Air Purifier 4 Salon
    {
      const noise = pseudoNoise(step * 8.9);
      const tempC =
        step === 0 ? 21.5 : Math.round((21.1 + dayPhase * 0.7 + (noise - 0.5) * 0.3) * 10) / 10;
      const humidityPct = step === 0 ? 46 : Math.round(46 + (noise - 0.5) * 3);
      readings.push({
        id: nextReadingId++,
        deviceId: 'xiaomi_demo_purifier_salon',
        roomId: 1,
        recordedAt: tsIso,
        powerW: null,
        voltageV: null,
        energyKwh: null,
        energySource: null,
        tempC,
        humidityPct,
        contactOpen: null,
      });
    }
  }

  // Synchroniser les dernières valeurs des appareils avec la fin de la série générée
  const lastByDevice = new Map<string, MetricReadingRecord>();
  for (const r of readings) {
    lastByDevice.set(r.deviceId, r);
  }
  for (const dev of devices) {
    const last = lastByDevice.get(dev.id);
    if (last) {
      dev.lastSeenAt = last.recordedAt;
      if (last.powerW !== null) dev.lastPowerW = last.powerW;
      if (last.voltageV !== null) dev.lastVoltageV = last.voltageV;
      if (last.tempC !== null) dev.lastTempC = last.tempC;
      if (last.humidityPct !== null) dev.lastHumidityPct = last.humidityPct;
      if (last.contactOpen !== null) dev.lastContactOpen = last.contactOpen;
    }
    const finalAdd = cumulativeAddEle.get(dev.id);
    if (finalAdd !== undefined) {
      dev.lastAddEleKwh = Math.round(finalAdd * 1000) / 1000;
    }
  }

  return { readings, nextReadingId };
}

export function generateDemoMeterReadings(
  now: Date,
  readings: MetricReadingRecord[],
  demoPrm: string
): { meterReadings: MeterReadingRecord[]; nextMeterReadingId: number } {
  const meterReadings: MeterReadingRecord[] = [];
  let nextMeterReadingId = 1;
  const parisDateFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const todayParisKey = parisDateFormatter.format(now);
  const isoToDateKey = new Map<string, string>();
  const getParisDateKey = (iso: string): string => {
    let key = isoToDateKey.get(iso);
    if (!key) {
      key = parisDateFormatter.format(new Date(iso));
      isoToDateKey.set(iso, key);
    }
    return key;
  };

  const daySlotEnergyMap = new Map<string, Map<string, number>>();
  const dayTotalEnergyMap = new Map<string, number>();
  const dayPeakMeasuredPowerMap = new Map<string, number>();
  const slotTotalPowerMap = new Map<string, number>();

  for (const r of readings) {
    const dKey = getParisDateKey(r.recordedAt);
    if (dKey >= todayParisKey) continue;
    if (r.energyKwh !== null && r.energyKwh > 0) {
      dayTotalEnergyMap.set(dKey, (dayTotalEnergyMap.get(dKey) ?? 0) + r.energyKwh);
      const slotMap = daySlotEnergyMap.get(dKey) ?? new Map<string, number>();
      slotMap.set(r.recordedAt, (slotMap.get(r.recordedAt) ?? 0) + r.energyKwh);
      daySlotEnergyMap.set(dKey, slotMap);
    }
    if (r.powerW !== null && r.powerW > 0) {
      slotTotalPowerMap.set(r.recordedAt, (slotTotalPowerMap.get(r.recordedAt) ?? 0) + r.powerW);
    }
  }
  for (const [iso, slotPower] of slotTotalPowerMap.entries()) {
    const dKey = getParisDateKey(iso);
    const prevPeak = dayPeakMeasuredPowerMap.get(dKey) ?? 0;
    if (slotPower > prevPeak) {
      dayPeakMeasuredPowerMap.set(dKey, slotPower);
    }
  }

  const publishedDates = Array.from(dayTotalEnergyMap.keys()).sort();
  const recentCurveDates = new Set(publishedDates.slice(-7));

  for (let dIdx = 0; dIdx < publishedDates.length; dIdx++) {
    const dateKey = publishedDates[dIdx];
    const measuredKwh = dayTotalEnergyMap.get(dateKey) ?? 0;
    let meterDailyKwh = 0;

    if (recentCurveDates.has(dateKey)) {
      const slotMap = daySlotEnergyMap.get(dateKey) ?? new Map<string, number>();
      const slots = Array.from(slotMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
      for (let sIdx = 0; sIdx < slots.length; sIdx++) {
        const [slotIso, slotMeasuredKwh] = slots[sIdx];
        const noise = pseudoNoise(dIdx * 100 + sIdx + 3);
        const baseUnmeasured = 0.08 + noise * 0.12;
        const slotMeterKwh = Math.round((slotMeasuredKwh * 1.15 + baseUnmeasured) * 10000) / 10000;
        meterDailyKwh += slotMeterKwh;
        meterReadings.push({
          id: nextMeterReadingId++,
          pointId: demoPrm,
          granularity: 'load_curve_30m',
          recordedAt: slotIso,
          dateKey,
          energyKwh: slotMeterKwh,
          powerW: Math.round(slotMeterKwh * 2000 * 10) / 10,
        });
      }
    } else {
      const noise = pseudoNoise(dIdx * 17 + 9);
      meterDailyKwh = measuredKwh * 1.28 + 3.2 + noise * 1.4;
    }

    const [yy, mm, dd] = dateKey.split('-').map(Number);
    const noonIso = new Date(Date.UTC(yy, mm - 1, dd, 11, 0, 0)).toISOString();
    meterReadings.push({
      id: nextMeterReadingId++,
      pointId: demoPrm,
      granularity: 'daily_kwh',
      recordedAt: noonIso,
      dateKey,
      energyKwh: Math.round(meterDailyKwh * 1000) / 1000,
      powerW: null,
    });

    const peakMeasuredW = dayPeakMeasuredPowerMap.get(dateKey) ?? 1800;
    const peakNoise = pseudoNoise(dIdx * 31 + 5);
    const maxPowerVa = Math.round(Math.max(3600, peakMeasuredW * 1.35 + 1100 + peakNoise * 1300));
    const peakIso = new Date(Date.UTC(yy, mm - 1, dd, 18, 30, 0)).toISOString();
    meterReadings.push({
      id: nextMeterReadingId++,
      pointId: demoPrm,
      granularity: 'max_power_daily',
      recordedAt: peakIso,
      dateKey,
      energyKwh: null,
      powerW: maxPowerVa,
    });
  }

  return { meterReadings, nextMeterReadingId };
}

export function createDemoLogs(alignedNow: Date, devicesCount: number): CollectionLogRecord[] {
  return [
    {
      id: 1,
      executedAt: alignedNow.toISOString(),
      trigger: 'schedule',
      devicesCount,
      readingsInserted: devicesCount,
      status: 'success',
      errorMessage: null,
      durationMs: 312,
    },
    {
      id: 2,
      executedAt: new Date(alignedNow.getTime() - 30 * 60_000).toISOString(),
      trigger: 'schedule',
      devicesCount,
      readingsInserted: devicesCount,
      status: 'success',
      errorMessage: null,
      durationMs: 289,
    },
    {
      id: 3,
      executedAt: new Date(alignedNow.getTime() - 60 * 60_000).toISOString(),
      trigger: 'schedule',
      devicesCount,
      readingsInserted: devicesCount,
      status: 'success',
      errorMessage: null,
      durationMs: 304,
    },
  ];
}

export function createDemoDeviceEvents(now: Date): DeviceEventRecord[] {
  const nowMs = now.getTime();
  return [
    {
      id: 1,
      deviceId: 'bf81a2c9entree001',
      roomId: 1,
      vendor: 'tuya',
      domain: 'contact',
      eventType: 'contact_open',
      severity: 'warning',
      source: 'cloud_log',
      origin: 'Tuya Cloud',
      summary: 'Ouverture détectée (log intermédiaire Tuya)',
      prevValue: 'Fermé',
      newValue: 'Ouvert',
      metadata: null,
      dedupKey: buildEventDedupKey('bf81a2c9entree001', 'contact_open', nowMs - 2 * 3_600_000),
      occurredAt: new Date(nowMs - 2 * 3_600_000).toISOString(),
    },
    {
      id: 2,
      deviceId: 'bf81a2c9entree001',
      roomId: 1,
      vendor: 'tuya',
      domain: 'contact',
      eventType: 'contact_closed',
      severity: 'info',
      source: 'cloud_log',
      origin: 'Tuya Cloud',
      summary: 'Fermeture détectée (log intermédiaire Tuya)',
      prevValue: 'Ouvert',
      newValue: 'Fermé',
      metadata: null,
      dedupKey: buildEventDedupKey('bf81a2c9entree001', 'contact_closed', nowMs - 115 * 60_000),
      occurredAt: new Date(nowMs - 115 * 60_000).toISOString(),
    },
    {
      id: 3,
      deviceId: 'somfy_demo_volet_salon',
      roomId: 1,
      vendor: 'somfy',
      domain: 'cover',
      eventType: 'cover_command',
      severity: 'info',
      source: 'cloud_execution',
      origin: 'Somfy · Scénario « Fermeture soir »',
      summary: 'Commande fermeture complète (setClosure 100%)',
      prevValue: 'Ouvert',
      newValue: 'Fermé',
      metadata: null,
      dedupKey: buildEventDedupKey('somfy_demo_volet_salon', 'cover_command', nowMs - 5 * 3_600_000),
      occurredAt: new Date(nowMs - 5 * 3_600_000).toISOString(),
    },
    {
      id: 4,
      deviceId: 'somfy_demo_store_terrasse',
      roomId: 1,
      vendor: 'somfy',
      domain: 'cover',
      eventType: 'cover_command',
      severity: 'info',
      source: 'cloud_execution',
      origin: 'Somfy · App TaHoma (RTS)',
      summary: 'Commande repli RTS exécutée (up)',
      prevValue: null,
      newValue: 'Repli demandé',
      metadata: null,
      dedupKey: buildEventDedupKey('somfy_demo_store_terrasse', 'cover_command', nowMs - 3 * 3_600_000),
      occurredAt: new Date(nowMs - 3 * 3_600_000).toISOString(),
    },
    {
      id: 5,
      deviceId: 'daikin_demo_stylish_salon',
      roomId: 1,
      vendor: 'daikin',
      domain: 'hvac',
      eventType: 'hvac_mode',
      severity: 'info',
      source: 'state_diff',
      origin: 'Diff collecte Daikin',
      summary: 'Passage en mode Chauffage · Consigne 21.0°C',
      prevValue: 'Auto (20.0°C)',
      newValue: 'Chauffage (21.0°C)',
      metadata: null,
      dedupKey: buildEventDedupKey('daikin_demo_stylish_salon', 'hvac_mode', nowMs - 4 * 3_600_000),
      occurredAt: new Date(nowMs - 4 * 3_600_000).toISOString(),
    },
    {
      id: 6,
      deviceId: 'daikin_demo_perfera_chambre',
      roomId: 4,
      vendor: 'daikin',
      domain: 'hvac',
      eventType: 'hvac_power',
      severity: 'info',
      source: 'state_diff',
      origin: 'Diff collecte Daikin',
      summary: 'Unité allumée (Chauffage · Mode Silence)',
      prevValue: 'Arrêt',
      newValue: 'Allumé (Chauffage)',
      metadata: null,
      dedupKey: buildEventDedupKey('daikin_demo_perfera_chambre', 'hvac_power', nowMs - 90 * 60_000),
      occurredAt: new Date(nowMs - 90 * 60_000).toISOString(),
    },
    {
      id: 7,
      deviceId: 'xsense_demo_sc07_salon',
      roomId: 1,
      vendor: 'xsense',
      domain: 'security',
      eventType: 'security_test',
      severity: 'info',
      source: 'cloud_log',
      origin: 'X-Sense Cloud',
      summary: 'Auto-test détecteur Fumée & CO réussi',
      prevValue: 'Normal',
      newValue: 'Test OK',
      metadata: null,
      dedupKey: buildEventDedupKey('xsense_demo_sc07_salon', 'security_test', nowMs - 6 * 3_600_000),
      occurredAt: new Date(nowMs - 6 * 3_600_000).toISOString(),
    },
    {
      id: 8,
      deviceId: 'xiaomi_demo_wleak_sdb',
      roomId: 5,
      vendor: 'xiaomi',
      domain: 'security',
      eventType: 'low_battery',
      severity: 'warning',
      source: 'state_diff',
      origin: 'Diff collecte Xiaomi',
      summary: 'Batterie capteur fuite d’eau faible (18%)',
      prevValue: '24%',
      newValue: '18%',
      metadata: null,
      dedupKey: buildEventDedupKey('xiaomi_demo_wleak_sdb', 'low_battery', nowMs - 8 * 3_600_000),
      occurredAt: new Date(nowMs - 8 * 3_600_000).toISOString(),
    },
    {
      id: 9,
      deviceId: 'tuya_demo_pir_entree',
      roomId: 1,
      vendor: 'tuya',
      domain: 'security',
      eventType: 'motion_detected',
      severity: 'info',
      source: 'cloud_log',
      origin: 'Tuya Cloud',
      summary: 'Mouvement détecté (log Cloud)',
      prevValue: 'RAS',
      newValue: 'Mouvement',
      metadata: null,
      dedupKey: buildEventDedupKey('tuya_demo_pir_entree', 'motion_detected', nowMs - 5 * 3_600_000),
      occurredAt: new Date(nowMs - 5 * 3_600_000).toISOString(),
    },
    {
      id: 10,
      deviceId: 'tuya_demo_pir_entree',
      roomId: 1,
      vendor: 'tuya',
      domain: 'security',
      eventType: 'motion_cleared',
      severity: 'info',
      source: 'cloud_log',
      origin: 'Tuya Cloud',
      summary: 'Fin de mouvement (log Cloud)',
      prevValue: 'Mouvement',
      newValue: 'RAS',
      metadata: null,
      dedupKey: buildEventDedupKey('tuya_demo_pir_entree', 'motion_cleared', nowMs - 4 * 3_600_000 - 58 * 60_000),
      occurredAt: new Date(nowMs - 4 * 3_600_000 - 58 * 60_000).toISOString(),
    },
    {
      id: 11,
      deviceId: 'tuya_demo_pir_entree',
      roomId: 1,
      vendor: 'tuya',
      domain: 'security',
      eventType: 'motion_detected',
      severity: 'info',
      source: 'cloud_log',
      origin: 'Tuya Cloud',
      summary: 'Mouvement détecté (log Cloud)',
      prevValue: 'RAS',
      newValue: 'Mouvement',
      metadata: null,
      dedupKey: buildEventDedupKey('tuya_demo_pir_entree', 'motion_detected', nowMs - 85 * 60_000),
      occurredAt: new Date(nowMs - 85 * 60_000).toISOString(),
    },
    {
      id: 12,
      deviceId: 'tuya_demo_hps_bureau',
      roomId: 2,
      vendor: 'tuya',
      domain: 'security',
      eventType: 'presence_detected',
      severity: 'info',
      source: 'cloud_log',
      origin: 'Tuya Cloud',
      summary: 'Présence détectée (log Cloud)',
      prevValue: 'RAS',
      newValue: 'Présence',
      metadata: null,
      dedupKey: buildEventDedupKey('tuya_demo_hps_bureau', 'presence_detected', nowMs - 3 * 3_600_000),
      occurredAt: new Date(nowMs - 3 * 3_600_000).toISOString(),
    },
    {
      id: 13,
      deviceId: 'tuya_demo_hps_bureau',
      roomId: 2,
      vendor: 'tuya',
      domain: 'security',
      eventType: 'presence_cleared',
      severity: 'info',
      source: 'cloud_log',
      origin: 'Tuya Cloud',
      summary: 'Fin de présence (log Cloud)',
      prevValue: 'Présence',
      newValue: 'RAS',
      metadata: null,
      dedupKey: buildEventDedupKey('tuya_demo_hps_bureau', 'presence_cleared', nowMs - 110 * 60_000),
      occurredAt: new Date(nowMs - 110 * 60_000).toISOString(),
    },
    {
      id: 14,
      deviceId: 'tuya_demo_hps_bureau',
      roomId: 2,
      vendor: 'tuya',
      domain: 'security',
      eventType: 'presence_detected',
      severity: 'info',
      source: 'state_diff',
      origin: 'Diff collecte Tuya',
      summary: 'Présence détectée',
      prevValue: 'RAS',
      newValue: 'Présence',
      metadata: null,
      dedupKey: buildEventDedupKey('tuya_demo_hps_bureau', 'presence_detected', nowMs - 25 * 60_000),
      occurredAt: new Date(nowMs - 25 * 60_000).toISOString(),
    },
  ];
}
