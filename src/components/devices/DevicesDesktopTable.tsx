'use client';

import { useMemo, type RefObject } from 'react';
import { Link2, Pencil, Sliders, Trash2, Wifi, WifiOff } from 'lucide-react';
import { buildDeviceVendorSummaryMap } from '@/lib/vendors/device-summaries';
import { VENDOR_REGISTRY } from '@/lib/vendors/registry';
import { useI18n } from '../I18nProvider';
import type { DashboardPayload, DeviceRecord, DpConfig, EnergyMode } from '@/types';

interface DevicesDesktopTableProps {
  filteredDevices: DeviceRecord[];
  rooms: DashboardPayload['rooms'];
  hasActiveFilters: boolean;
  onResetFilters: () => void;
  selectAllCheckboxRef: RefObject<HTMLInputElement | null>;
  allFilteredSelected: boolean;
  selectedDeviceIdSet: Set<string>;
  bulkSaving: boolean;
  lastShiftKeyRef: RefObject<boolean>;
  onToggleSelectAllFiltered: () => void;
  onToggleSelectDevice: (deviceId: string, shiftKey?: boolean) => void;
  onOpenEditManual: (dev: DeviceRecord) => void;
  onDeleteDevice: (dev: DeviceRecord) => void;
  onOpenInspector: (dev: DeviceRecord) => void;
  onOpenManageSystems: (dev: DeviceRecord) => void;
  onUpdateDevice: (
    deviceId: string,
    updates: Partial<{
      customName: string | null;
      roomId: number | null;
      ipAddress: string | null;
      macAddress: string | null;
      isMonitored: boolean;
      ignoreOfflineAlert: boolean;
      excludeFromTotals: boolean;
      energyMode: EnergyMode;
      dpConfig: DpConfig;
    }>
  ) => void;
}

export function DevicesDesktopTable({
  filteredDevices,
  rooms,
  hasActiveFilters,
  onResetFilters,
  selectAllCheckboxRef,
  allFilteredSelected,
  selectedDeviceIdSet,
  bulkSaving,
  lastShiftKeyRef,
  onToggleSelectAllFiltered,
  onToggleSelectDevice,
  onOpenEditManual,
  onDeleteDevice,
  onOpenInspector,
  onOpenManageSystems,
  onUpdateDevice,
}: DevicesDesktopTableProps) {
  const { t, locale } = useI18n();
  const deviceSummariesById = useMemo(
    () => buildDeviceVendorSummaryMap(filteredDevices, locale),
    [filteredDevices, locale]
  );

  return (
    <div className="hidden lg:block">
      <table className="w-full table-fixed text-left text-xs">
        <thead className="bg-slate-950/60 text-slate-400 uppercase tracking-wider text-[10.5px]">
          <tr>
            <th className="w-[21%] px-2.5 py-2.5">
              <div className="flex items-center gap-2">
                <input
                  ref={selectAllCheckboxRef}
                  type="checkbox"
                  checked={allFilteredSelected}
                  disabled={filteredDevices.length === 0 || bulkSaving}
                  onChange={onToggleSelectAllFiltered}
                  aria-label={t('devices.selectAllAria')}
                  title={
                    allFilteredSelected
                      ? t('devices.deselectAllTitle')
                      : t('devices.selectAllTitle')
                  }
                  className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-indigo-500 focus:ring-indigo-500 shrink-0 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                />
                <span>{t('devices.colDeviceName')}</span>
              </div>
            </th>
            <th className="w-[13%] px-2.5 py-2.5">{t('devices.colSystem')}</th>
            <th className="w-[12%] px-2.5 py-2.5">{t('devices.colIpMac')}</th>
            <th className="w-[13%] px-2.5 py-2.5">{t('devices.colRoom')}</th>
            <th className="w-[12%] px-2.5 py-2.5">{t('devices.colKwhMode')}</th>
            <th className="w-[11%] px-2.5 py-2.5">{t('devices.colValues')}</th>
            <th
              className="w-[5%] px-2 py-2.5 text-center"
              title={t('devices.colMonitoredTitle')}
            >
              {t('devices.colMonitored')}
            </th>
            <th
              className="w-[6%] px-2 py-2.5 text-center"
              title={t('devices.colExcludeTitle')}
            >
              {t('devices.colExclude')}
            </th>
            <th className="w-[7%] px-2.5 py-2.5 text-right">{t('devices.colActions')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800/80">
          {filteredDevices.length === 0 ? (
            <tr>
              <td colSpan={9} className="px-4 py-8 text-center text-xs text-slate-500">
                <div>{t('devices.noMatchingDevices')}</div>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={onResetFilters}
                    className="mt-2.5 inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-800 px-3 py-1 text-[11px] text-slate-200 transition"
                  >
                    {t('common.resetFilters')}
                  </button>
                )}
              </td>
            </tr>
          ) : (
            filteredDevices.map((dev) => {
              const isManual = dev.id.startsWith('manual_');
              const isSelected = selectedDeviceIdSet.has(dev.id);
              const summaries = deviceSummariesById.get(dev.id);
              const somfyNet = summaries?.somfySummary ?? null;
              const ipLabel = dev.ipAddress || '—';
              const macLabel =
                dev.macAddress ||
                (somfyNet?.gatewayId ? `GW ${somfyNet.gatewayId}` : '—');
              const gatewayName = somfyNet?.gatewayId || t('devices.somfyGatewayLabel');
              const ipTitle =
                dev.ipAddress && somfyNet?.isGatewayNetwork
                  ? t('devices.somfyGatewayIpTitle', {
                    gateway: gatewayName,
                    ip: dev.ipAddress,
                  })
                  : somfyNet && !dev.ipAddress
                    ? t('devices.somfyIpMissingTitle')
                    : dev.primaryVendor === 'home_connect' && !dev.ipAddress
                      ? t('devices.hcIpMissingTitle')
                      : ipLabel;
              const macTitle =
                dev.macAddress && somfyNet?.isGatewayNetwork
                  ? t('devices.somfyGatewayMacTitle', {
                    gateway: gatewayName,
                    mac: dev.macAddress,
                  })
                  : somfyNet && !dev.macAddress
                    ? t('devices.somfyMacMissingTitle')
                    : dev.primaryVendor === 'home_connect' && !dev.macAddress
                      ? t('devices.hcMacMissingTitle')
                      : macLabel;

              const hcSummary = summaries?.hcSummary ?? null;
              const dkSummary = summaries?.dkSummary ?? null;
              const xsSummary = summaries?.xsSummary ?? null;
              const miSummary = summaries?.miSummary ?? null;
              const motionSummary = summaries?.motionSummary ?? null;

              return (
                <tr
                  key={dev.id}
                  className={`align-top transition-colors ${isSelected
                    ? 'bg-indigo-500/10 hover:bg-indigo-500/15'
                    : 'hover:bg-slate-800/30'
                    }`}
                >
                  <td className="px-2.5 py-2.5 min-w-0">
                    <div className="flex items-start gap-1.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={bulkSaving}
                        onClick={(e) => {
                          lastShiftKeyRef.current = e.shiftKey;
                        }}
                        onChange={() => {
                          const shift = lastShiftKeyRef.current;
                          lastShiftKeyRef.current = false;
                          onToggleSelectDevice(dev.id, shift);
                        }}
                        aria-label={t('devices.selectDeviceAria', { name: dev.customName || dev.name })}
                        title={t('devices.selectDeviceTitle')}
                        className="mt-0.5 h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-indigo-500 focus:ring-indigo-500 shrink-0 cursor-pointer"
                      />
                      {dev.isOnline ? (
                        <Wifi className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <WifiOff className="h-3.5 w-3.5 text-slate-500 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-medium text-white truncate" title={dev.name}>
                            {dev.name}
                          </span>
                          {isManual && (
                            <span className="shrink-0 rounded border border-emerald-500/30 bg-emerald-500/15 px-1.5 py-0.2 text-[9.5px] font-medium text-emerald-300">
                              {t('devices.manualBadge')}
                            </span>
                          )}
                        </div>
                        <div
                          className="text-[10px] text-slate-500 font-mono truncate"
                          title={dev.productName || dev.tuyaCategory || dev.id}
                        >
                          {dev.productName || dev.tuyaCategory || dev.id}
                        </div>
                        <input
                          key={`name-${dev.id}-${dev.customName ?? ''}`}
                          type="text"
                          defaultValue={dev.customName ?? ''}
                          placeholder={t('devices.customNamePlaceholder')}
                          aria-label={t('devices.customNameAria', { name: dev.name })}
                          onBlur={(e) => {
                            const val = e.target.value.trim();
                            if (val !== (dev.customName ?? '')) {
                              onUpdateDevice(dev.id, { customName: val || null });
                            }
                          }}
                          className="w-full min-w-0 rounded-md border border-slate-700/80 bg-slate-950 px-2 py-1 text-[11px] text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                        />
                      </div>
                    </div>
                  </td>

                  <td className="px-2.5 py-2.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-1">
                      {dev.systems.map((sys) => {
                        const meta = VENDOR_REGISTRY[sys];
                        const isPrimary = sys === dev.primaryVendor;
                        return (
                          <span
                            key={sys}
                            title={
                              isPrimary
                                ? t('devices.primarySourceTitle', { vendor: meta.label })
                                : t('devices.linkedNoDupTitle', { vendor: meta.label })
                            }
                            className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${meta.badgeClass}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${meta.dotClass}`} />
                            {meta.label}
                          </span>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => onOpenManageSystems(dev)}
                        title={t('devices.manageSystemsTitle')}
                        className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-800/80 hover:border-slate-500 hover:bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 transition"
                      >
                        <Link2 className="h-2.5 w-2.5" />
                        {t('devices.linkBtn')}
                      </button>
                    </div>
                  </td>

                  <td className="px-2.5 py-2.5 font-mono text-[10.5px] leading-tight min-w-0">
                    <div className="text-slate-200 truncate" title={ipTitle}>
                      {ipLabel}
                    </div>
                    <div
                      className="text-[10px] text-slate-400 mt-0.5 truncate"
                      title={macTitle}
                    >
                      {macLabel}
                    </div>
                  </td>

                  <td className="px-2.5 py-2.5 min-w-0">
                    <select
                      value={dev.roomId ?? ''}
                      aria-label={t('devices.roomAria', { name: dev.name })}
                      onChange={(e) =>
                        onUpdateDevice(dev.id, {
                          roomId: e.target.value ? Number(e.target.value) : null,
                        })
                      }
                      className="w-full min-w-0 truncate rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200 focus:border-indigo-500 focus:outline-none"
                    >
                      <option value="">{t('common.unassigned')}</option>
                      {rooms.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </td>

                  <td className="px-2.5 py-2.5 min-w-0">
                    <select
                      value={dev.energyMode}
                      aria-label={t('devices.energyModeAria', { name: dev.name })}
                      onChange={(e) =>
                        onUpdateDevice(dev.id, {
                          energyMode: e.target.value as EnergyMode,
                        })
                      }
                      className="w-full min-w-0 truncate rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200 focus:border-indigo-500 focus:outline-none"
                    >
                      <option value="hybrid">{t('devices.energyHybrid')}</option>
                      <option value="add_ele">{t('devices.energyAddEle')}</option>
                      <option value="integration">{t('devices.energyIntegration')}</option>
                    </select>
                  </td>

                  <td className="px-2.5 py-2.5 font-mono text-[11px] text-slate-300 min-w-0">
                    <div className="flex flex-wrap gap-x-2 gap-y-0.5">
                      {dev.lastPowerW !== null && (
                        <span className="text-indigo-300">{dev.lastPowerW} W</span>
                      )}
                      {dev.lastTempC !== null && (
                        <span className="text-emerald-300">{dev.lastTempC} °C</span>
                      )}
                      {dev.lastHumidityPct !== null && (
                        <span className="text-sky-300">{dev.lastHumidityPct} %</span>
                      )}
                      {dev.lastContactOpen !== null && (
                        <span
                          className={
                            dev.lastContactOpen ? 'text-amber-300' : 'text-emerald-300'
                          }
                        >
                          {dev.lastContactOpen ? t('common.open') : t('common.closed')}
                        </span>
                      )}
                      {somfyNet?.cover && (
                        <span
                          title={`${somfyNet.cover.kindLabel} (${somfyNet.protocol})`}
                          className={
                            somfyNet.cover.state === 'closed'
                              ? 'text-emerald-300'
                              : somfyNet.cover.state === 'open'
                                ? 'text-sky-300'
                                : 'text-amber-300'
                          }
                        >
                          {somfyNet.compactBadge}
                        </span>
                      )}
                      {hcSummary?.operationLabel && (
                        <span
                          title={hcSummary.activeProgram ?? undefined}
                          className={
                            hcSummary.operationTone === 'cyan'
                              ? 'text-cyan-300'
                              : hcSummary.operationTone === 'emerald'
                                ? 'text-emerald-300'
                                : hcSummary.operationTone === 'amber'
                                  ? 'text-amber-300'
                                  : hcSummary.operationTone === 'rose'
                                    ? 'text-rose-300'
                                    : 'text-slate-400'
                          }
                        >
                          {hcSummary.operationLabel}
                          {hcSummary.progressPct !== null
                            ? ` · ${hcSummary.progressPct}%`
                            : ''}
                          {hcSummary.remainingLabel
                            ? ` · ${hcSummary.remainingLabel}`
                            : ''}
                        </span>
                      )}
                      {hcSummary?.tempsLabel && (
                        <span className="text-sky-300">{hcSummary.tempsLabel}</span>
                      )}
                      {hcSummary?.doorOpen && (
                        <span className="rounded bg-amber-500/15 border border-amber-500/30 px-1 py-0.2 text-[9.5px] text-amber-300">
                          {t('common.doorOpen')}
                        </span>
                      )}
                      {dkSummary && (
                        <span
                          title={dkSummary.compactText}
                          className={
                            dkSummary.modeTone === 'amber'
                              ? 'text-amber-300'
                              : dkSummary.modeTone === 'sky'
                                ? 'text-sky-300'
                                : dkSummary.modeTone === 'indigo'
                                  ? 'text-indigo-300'
                                  : 'text-slate-400'
                          }
                        >
                          {dkSummary.modeLabel}
                          {dkSummary.targetTempC !== null ? ` · Cible ${dkSummary.targetTempC}°C` : ''}
                          {dkSummary.outdoorTempC !== null ? ` · Ext ${dkSummary.outdoorTempC}°C` : ''}
                          {dkSummary.todayKwh !== null ? ` · ${dkSummary.todayKwh.toFixed(1)} kWh/j` : ''}
                        </span>
                      )}
                      {xsSummary && (
                        <span
                          title={xsSummary.compactText}
                          className={
                            xsSummary.isAlert
                              ? 'text-rose-300 font-semibold'
                              : xsSummary.alarmTone === 'amber'
                                ? 'text-amber-300'
                                : 'text-emerald-300'
                          }
                        >
                          {xsSummary.compactText}
                        </span>
                      )}
                      {miSummary && (
                        <span
                          title={miSummary.compactText}
                          className={
                            miSummary.isAlert ? 'text-rose-300 font-semibold' : 'text-orange-300'
                          }
                        >
                          {miSummary.compactText}
                        </span>
                      )}
                      {motionSummary && (
                        <span
                          title={`${motionSummary.kindLabel} · ${motionSummary.compactText}`}
                          className={
                            motionSummary.tamperAlert
                              ? 'text-rose-300 font-semibold'
                              : motionSummary.isActive
                                ? 'text-sky-300 font-medium'
                                : 'text-slate-400'
                          }
                        >
                          {motionSummary.compactText}
                        </span>
                      )}
                    </div>
                  </td>

                  <td className="px-2 py-2.5 text-center">
                    <div className="inline-flex flex-col items-center gap-1">
                      <input
                        type="checkbox"
                        checked={dev.isMonitored}
                        aria-label={t('devices.colMonitored') + ' ' + dev.name}
                        onChange={(e) =>
                          onUpdateDevice(dev.id, { isMonitored: e.target.checked })
                        }
                        className="h-4 w-4 rounded border-slate-600 bg-slate-950 text-indigo-600 focus:ring-indigo-500"
                      />
                      <label
                        className="inline-flex items-center gap-1 text-[10px] text-slate-400 cursor-pointer"
                        title={t('devices.ignoreOfflineTitle')}
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(dev.ignoreOfflineAlert)}
                          aria-label={t('devices.ignoreOfflineLabel') + ' ' + dev.name}
                          onChange={(e) =>
                            onUpdateDevice(dev.id, {
                              ignoreOfflineAlert: e.target.checked,
                            })
                          }
                          className="h-3 w-3 rounded border-slate-600 bg-slate-950 text-slate-400 focus:ring-slate-500"
                        />
                        <span className={dev.ignoreOfflineAlert ? 'text-slate-200 font-medium' : 'text-slate-500'}>
                          {t('devices.ignoreOfflineLabel')}
                        </span>
                      </label>
                    </div>
                  </td>

                  <td className="px-2 py-2.5 text-center">
                    <label
                      className="inline-flex flex-col items-center gap-0.5 cursor-pointer"
                      title={t('devices.colExcludeTitle')}
                    >
                      <input
                        type="checkbox"
                        checked={dev.excludeFromTotals}
                        aria-label={t('devices.colExclude') + ' ' + dev.name}
                        onChange={(e) =>
                          onUpdateDevice(dev.id, {
                            excludeFromTotals: e.target.checked,
                          })
                        }
                        className="h-4 w-4 rounded border-slate-600 bg-slate-950 text-amber-500 focus:ring-amber-500"
                      />
                      {dev.excludeFromTotals && (
                        <span className="rounded bg-amber-500/15 border border-amber-500/30 px-1 py-0.2 text-[9.5px] leading-tight text-amber-300">
                          {t('devices.colExclude')}
                        </span>
                      )}
                    </label>
                  </td>

                  <td className="px-2.5 py-2.5 text-right">
                    {isManual ? (
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => onOpenEditManual(dev)}
                          title={t('common.edit')}
                          className="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 p-1.5 text-slate-200 transition"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteDevice(dev)}
                          title={t('devices.deleteManualTitle')}
                          className="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 p-1.5 text-slate-300 transition"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ) : (
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => onOpenInspector(dev)}
                          title={t('devices.dpInspectorBtn')}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2 py-1 text-[11px] text-slate-200 transition"
                        >
                          <Sliders className="h-3 w-3" />
                          {t('devices.dpBtnShort')}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteDevice(dev)}
                          title={t('devices.deleteTitle')}
                          aria-label={t('devices.deleteTitle')}
                          className="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 p-1.5 text-slate-300 transition"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
