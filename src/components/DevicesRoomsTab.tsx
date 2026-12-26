'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { normalizeSearchText } from '@/lib/utils';
import { useI18n } from './I18nProvider';
import { buildDeviceSearchHaystack } from './devices/device-search';
import { DevicesDesktopTable } from './devices/DevicesDesktopTable';
import { DevicesFilterBar } from './devices/DevicesFilterBar';
import { DevicesMobileList } from './devices/DevicesMobileList';
import { DeviceSystemsModal } from './devices/DeviceSystemsModal';
import { DpInspectorModal } from './devices/DpInspectorModal';
import { DuplicatesBanner } from './devices/DuplicatesBanner';
import { ManualDeviceModal } from './devices/ManualDeviceModal';
import type {
  DashboardPayload,
  DeviceCategory,
  DeviceRecord,
  DpConfig,
  EnergyMode,
  SystemFilter,
  VendorId,
} from '@/types';

interface DevicesRoomsTabProps {
  data: DashboardPayload;
  onRefresh: () => Promise<void>;
  initialRoomFilter?: string | null;
  onOpenRoomsTab?: () => void;
  onOpenSystemsTab?: () => void;
  onOpenBackupSection?: () => void;
}

export function DevicesRoomsTab({
  data,
  onRefresh,
  initialRoomFilter,
  onOpenRoomsTab,
  onOpenSystemsTab,
  onOpenBackupSection,
}: DevicesRoomsTabProps) {
  const { t, locale } = useI18n();
  const showKasa = data.env.kasaConfigured;
  const showHomeConnect = data.env.homeConnectConfigured;
  const showSomfy = data.env.somfyConfigured;
  const showDaikin = data.env.daikinConfigured;
  const showXSense = data.env.xsenseConfigured || data.env.mode === 'demo';
  const showXiaomi = true;
  const showGoogleHomeApi = data.env.googleHomeApiEnabled;
  const [syncMessage, setSyncMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [dismissedDuplicates, setDismissedDuplicates] = useState<string[]>([]);
  const [mergingId, setMergingId] = useState<string | null>(null);
  const [bulkMergingAll, setBulkMergingAll] = useState(false);

  // Sélection et liaison multi-systèmes en masse
  const [rawSelectedDeviceIds, setSelectedDeviceIds] = useState<string[]>([]);
  const [bulkPanelOpen, setBulkPanelOpen] = useState(false);
  const [bulkVendor, setBulkVendor] = useState<VendorId>('google_home');
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkFeedback, setBulkFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const lastSelectedIdRef = useRef<string | null>(null);
  const lastShiftKeyRef = useRef<boolean>(false);
  const selectAllCheckboxRef = useRef<HTMLInputElement | null>(null);

  // Inspecteur DP & réseau local (IP / MAC)
  const [inspectDevice, setInspectDevice] = useState<DeviceRecord | null>(null);
  const [dpDraft, setDpDraft] = useState<DpConfig>({});
  const [inspectorIp, setInspectorIp] = useState('');
  const [inspectorMac, setInspectorMac] = useState('');
  const [savingDp, setSavingDp] = useState(false);

  // Modale Systèmes & Fusion
  const [manageSystemsDeviceId, setManageSystemsDeviceId] = useState<string | null>(null);
  const [mergeSourceId, setMergeSourceId] = useState<string>('');
  const [savingLink, setSavingLink] = useState(false);
  const [linkFeedback, setLinkFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Modale Déclaration / Édition appareil manuel
  const [showManualModal, setShowManualModal] = useState(false);
  const [editingManualDeviceId, setEditingManualDeviceId] = useState<string | null>(null);
  const [manualName, setManualName] = useState('');
  const [manualCustomName, setManualCustomName] = useState('');
  const [manualProductName, setManualProductName] = useState('');
  const [manualRoomId, setManualRoomId] = useState<string>('');
  const [manualCategory, setManualCategory] = useState<DeviceCategory>('other');
  const [manualSystems, setManualSystems] = useState<VendorId[]>(['google_home']);
  const [manualPrimaryVendor, setManualPrimaryVendor] = useState<VendorId>('google_home');
  const [manualIpAddress, setManualIpAddress] = useState('');
  const [manualMacAddress, setManualMacAddress] = useState('');
  const [manualIsOnline, setManualIsOnline] = useState(true);
  const [manualIsMonitored, setManualIsMonitored] = useState(true);
  const [manualExcludeFromTotals, setManualExcludeFromTotals] = useState(false);
  const [savingManualDevice, setSavingManualDevice] = useState(false);
  const [manualFeedback, setManualFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Filtres des appareils (système, pièce, recherche textuelle)
  const [systemFilter, setSystemFilter] = useState<SystemFilter | 'multi' | 'manual'>(
    data.selectedSystem ?? 'all'
  );
  const [categoryFilter, setCategoryFilter] = useState<'all' | DeviceCategory>('all');
  const [roomFilter, setRoomFilter] = useState<string>(initialRoomFilter ?? 'all');
  const [searchQuery, setSearchQuery] = useState('');

  const [prevSelectedSystem, setPrevSelectedSystem] = useState(data.selectedSystem);
  if (data.selectedSystem !== prevSelectedSystem) {
    setPrevSelectedSystem(data.selectedSystem);
    setSystemFilter(data.selectedSystem ?? 'all');
  }

  const [prevInitialRoomFilter, setPrevInitialRoomFilter] = useState(initialRoomFilter);
  if (initialRoomFilter !== prevInitialRoomFilter) {
    setPrevInitialRoomFilter(initialRoomFilter);
    if (initialRoomFilter) {
      setRoomFilter(initialRoomFilter);
    }
  }

  function openCreateManualDeviceModal() {
    setEditingManualDeviceId(null);
    setManualName('');
    setManualCustomName('');
    setManualProductName('');
    setManualRoomId(roomFilter !== 'all' && roomFilter !== 'unassigned' ? roomFilter : '');
    setManualCategory('other');
    setManualSystems(['google_home']);
    setManualPrimaryVendor('google_home');
    setManualIpAddress('');
    setManualMacAddress('');
    setManualIsOnline(true);
    setManualIsMonitored(true);
    setManualExcludeFromTotals(false);
    setManualFeedback(null);
    setShowManualModal(true);
  }

  function openEditManualDeviceModal(dev: DeviceRecord) {
    setEditingManualDeviceId(dev.id);
    setManualName(dev.name);
    setManualCustomName(dev.customName ?? '');
    setManualProductName(dev.productName ?? '');
    setManualRoomId(dev.roomId !== null ? String(dev.roomId) : '');
    setManualCategory(dev.category);
    const nextSystems: VendorId[] = dev.systems.length > 0 ? [...dev.systems] : [dev.primaryVendor];
    setManualSystems(nextSystems);
    setManualPrimaryVendor(
      nextSystems.includes(dev.primaryVendor) ? dev.primaryVendor : nextSystems[0]
    );
    setManualIpAddress(dev.ipAddress ?? '');
    setManualMacAddress(dev.macAddress ?? '');
    setManualIsOnline(dev.isOnline);
    setManualIsMonitored(dev.isMonitored);
    setManualExcludeFromTotals(dev.excludeFromTotals);
    setManualFeedback(null);
    setShowManualModal(true);
  }

  function closeManualModal() {
    if (savingManualDevice) return;
    setShowManualModal(false);
    setEditingManualDeviceId(null);
    setManualFeedback(null);
  }

  function handleToggleManualSystem(vId: VendorId) {
    setManualSystems((prev) => {
      if (prev.includes(vId)) {
        if (prev.length === 1) return prev;
        const next = prev.filter((item) => item !== vId);
        if (manualPrimaryVendor === vId) {
          setManualPrimaryVendor(next[0]);
        }
        return next;
      }
      return [...prev, vId];
    });
  }

  async function handleSaveManualDevice(e: FormEvent) {
    e.preventDefault();
    const trimmedName = manualName.trim();
    if (!trimmedName) {
      setManualFeedback({ ok: false, text: t('devices.manualNameRequired') });
      return;
    }

    const activeSystems: VendorId[] =
      manualSystems.length > 0 ? manualSystems : [manualPrimaryVendor];
    const effectivePrimary: VendorId = activeSystems.includes(manualPrimaryVendor)
      ? manualPrimaryVendor
      : activeSystems[0];

    setSavingManualDevice(true);
    setManualFeedback(null);
    try {
      const payload = {
        ...(editingManualDeviceId ? { id: editingManualDeviceId } : {}),
        name: trimmedName,
        customName: manualCustomName.trim() || null,
        productName: manualProductName.trim() || null,
        roomId: manualRoomId ? Number(manualRoomId) : null,
        category: manualCategory,
        systems: activeSystems,
        primaryVendor: effectivePrimary,
        ipAddress: manualIpAddress.trim() || null,
        macAddress: manualMacAddress.trim() || null,
        isOnline: manualIsOnline,
        isMonitored: manualIsMonitored,
        excludeFromTotals: manualExcludeFromTotals,
      };

      const res = await fetch('/api/devices', {
        method: editingManualDeviceId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || t('devices.manualSaveError'));
      }

      setShowManualModal(false);
      setEditingManualDeviceId(null);
      setSyncMessage({
        ok: true,
        text: editingManualDeviceId
          ? t('devices.manualUpdated', { name: trimmedName })
          : t('devices.manualCreated', { name: trimmedName }),
      });
      await onRefresh();
    } catch (err) {
      setManualFeedback({
        ok: false,
        text: err instanceof Error ? err.message : t('devices.manualSaveError'),
      });
    } finally {
      setSavingManualDevice(false);
    }
  }

  async function handleDeleteDevice(dev: DeviceRecord) {
    const label = dev.customName || dev.name;
    const isManual = dev.id.startsWith('manual_');
    if (
      typeof window !== 'undefined' &&
      !window.confirm(
        t(isManual ? 'devices.manualDeleteConfirm' : 'devices.deleteConfirm', { name: label })
      )
    ) {
      return;
    }

    setSyncMessage(null);
    try {
      const res = await fetch(`/api/devices?id=${encodeURIComponent(dev.id)}`, {
        method: 'DELETE',
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || t('devices.manualDeleteError'));
      }
      setSelectedDeviceIds((prev) => prev.filter((id) => id !== dev.id));
      if (inspectDevice?.id === dev.id) setInspectDevice(null);
      if (manageSystemsDeviceId === dev.id) setManageSystemsDeviceId(null);
      setSyncMessage({
        ok: true,
        text: t(isManual ? 'devices.manualDeleted' : 'devices.deleted', { name: label }),
      });
      await onRefresh();
    } catch (err) {
      setSyncMessage({
        ok: false,
        text: err instanceof Error ? err.message : t('devices.manualDeleteError'),
      });
    }
  }

  const manageSystemsDevice = useMemo(
    () =>
      manageSystemsDeviceId
        ? data.devices.find((d) => d.id === manageSystemsDeviceId) ?? null
        : null,
    [data.devices, manageSystemsDeviceId]
  );

  const mergeableCandidatesForModal = useMemo(() => {
    if (!manageSystemsDevice) return [];
    return data.devices.filter((other) => {
      if (other.id === manageSystemsDevice.id) return false;
      return other.primaryVendor !== manageSystemsDevice.primaryVendor;
    });
  }, [data.devices, manageSystemsDevice]);

  const visibleDuplicateCandidates = useMemo(
    () => data.duplicateCandidates.filter((c) => !dismissedDuplicates.includes(c.sourceDeviceId)),
    [data.duplicateCandidates, dismissedDuplicates]
  );

  const { systemCounts, categoryCounts, unassignedCount, roomDeviceCounts, filteredDevices } =
    useMemo(() => {
    const sysCounts: Record<'all' | VendorId | 'multi' | 'manual', number> = {
      all: data.devices.length,
      tuya: 0,
      kasa: 0,
      home_connect: 0,
      somfy: 0,
      daikin: 0,
      xsense: 0,
      xiaomi: 0,
      google_home: 0,
      conso_api: 0,
      multi: 0,
      manual: 0,
    };

    const catCounts: Record<'all' | DeviceCategory, number> = {
      all: 0,
      power: 0,
      climate: 0,
      contact: 0,
      motion: 0,
      hybrid: 0,
      other: 0,
    };

    const roomNameById = new Map<number, string>(data.rooms.map((r) => [r.id, r.name]));
    const searchTokens = normalizeSearchText(searchQuery).trim().split(/\s+/).filter(Boolean);

    const matchesSystem = (dev: DeviceRecord): boolean => {
      if (systemFilter === 'all') return true;
      if (systemFilter === 'multi') return dev.systems.length > 1;
      if (systemFilter === 'manual') return dev.id.startsWith('manual_');
      return dev.systems.includes(systemFilter);
    };

    const matchesCategory = (dev: DeviceRecord): boolean =>
      categoryFilter === 'all' || dev.category === categoryFilter;

    const matchesSearch = (dev: DeviceRecord): boolean => {
      if (searchTokens.length === 0) return true;
      const haystack = buildDeviceSearchHaystack(
        dev,
        locale,
        dev.roomId !== null ? roomNameById.get(dev.roomId) : undefined
      );
      return searchTokens.every((token) => haystack.includes(token));
    };

    const counts = new Map<number, number>();
    let unassigned = 0;

    for (const dev of data.devices) {
      if (dev.systems.includes('tuya')) sysCounts.tuya += 1;
      if (dev.systems.includes('kasa')) sysCounts.kasa += 1;
      if (dev.systems.includes('home_connect')) sysCounts.home_connect += 1;
      if (dev.systems.includes('somfy')) sysCounts.somfy += 1;
      if (dev.systems.includes('daikin')) sysCounts.daikin += 1;
      if (dev.systems.includes('xsense')) sysCounts.xsense += 1;
      if (dev.systems.includes('xiaomi')) sysCounts.xiaomi += 1;
      if (dev.systems.includes('google_home')) sysCounts.google_home += 1;
      if (dev.systems.length > 1) sysCounts.multi += 1;
      if (dev.id.startsWith('manual_')) sysCounts.manual += 1;

      if (!matchesSystem(dev) || !matchesSearch(dev)) continue;

      catCounts.all += 1;
      catCounts[dev.category] = (catCounts[dev.category] ?? 0) + 1;

      if (!matchesCategory(dev)) continue;

      if (dev.roomId === null) {
        unassigned += 1;
      } else {
        counts.set(dev.roomId, (counts.get(dev.roomId) ?? 0) + 1);
      }
    }

    const filtered = data.devices.filter((dev) => {
      if (!matchesSystem(dev) || !matchesCategory(dev) || !matchesSearch(dev)) return false;
      if (roomFilter === 'all') return true;
      if (roomFilter === 'unassigned') return dev.roomId === null;
      return String(dev.roomId) === roomFilter;
    });

    return {
      systemCounts: sysCounts,
      categoryCounts: catCounts,
      unassignedCount: unassigned,
      roomDeviceCounts: counts,
      filteredDevices: filtered,
    };
  }, [data.devices, data.rooms, roomFilter, systemFilter, categoryFilter, searchQuery, locale]);

  const selectedDeviceIds = useMemo(() => {
    const validIds = new Set(data.devices.map((d) => d.id));
    return rawSelectedDeviceIds.filter((id) => validIds.has(id));
  }, [rawSelectedDeviceIds, data.devices]);

  const selectedDeviceIdSet = useMemo(
    () => new Set(selectedDeviceIds),
    [selectedDeviceIds]
  );

  const filteredDeviceIds = useMemo(
    () => filteredDevices.map((d) => d.id),
    [filteredDevices]
  );

  const selectedFilteredCount = useMemo(
    () => filteredDeviceIds.filter((id) => selectedDeviceIdSet.has(id)).length,
    [filteredDeviceIds, selectedDeviceIdSet]
  );

  const allFilteredSelected =
    filteredDeviceIds.length > 0 && selectedFilteredCount === filteredDeviceIds.length;

  const someFilteredSelected =
    selectedFilteredCount > 0 && !allFilteredSelected;

  const filteredNotLinkedToBulkVendorIds = useMemo(
    () =>
      filteredDevices
        .filter((d) => !d.systems.includes(bulkVendor))
        .map((d) => d.id),
    [filteredDevices, bulkVendor]
  );

  useEffect(() => {
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate = someFilteredSelected;
    }
  }, [someFilteredSelected]);

  const showBulkBar =
    bulkPanelOpen || selectedDeviceIds.length > 0 || bulkFeedback !== null;

  function toggleSelectDevice(deviceId: string, shiftKey = false) {
    setBulkFeedback(null);
    setSelectedDeviceIds((prev) => {
      const prevSet = new Set(prev);
      const targetChecked = !prevSet.has(deviceId);

      if (shiftKey && lastSelectedIdRef.current) {
        const startIdx = filteredDeviceIds.indexOf(lastSelectedIdRef.current);
        const endIdx = filteredDeviceIds.indexOf(deviceId);
        if (startIdx !== -1 && endIdx !== -1) {
          const low = Math.min(startIdx, endIdx);
          const high = Math.max(startIdx, endIdx);
          for (let i = low; i <= high; i++) {
            if (targetChecked) {
              prevSet.add(filteredDeviceIds[i]);
            } else {
              prevSet.delete(filteredDeviceIds[i]);
            }
          }
          return Array.from(prevSet);
        }
      }

      if (targetChecked) {
        prevSet.add(deviceId);
      } else {
        prevSet.delete(deviceId);
      }
      return Array.from(prevSet);
    });
    lastSelectedIdRef.current = deviceId;
  }

  function handleToggleSelectAllFiltered() {
    setBulkFeedback(null);
    setSelectedDeviceIds((prev) => {
      const filteredSet = new Set(filteredDeviceIds);
      if (allFilteredSelected) {
        return prev.filter((id) => !filteredSet.has(id));
      }
      return Array.from(new Set([...prev, ...filteredDeviceIds]));
    });
  }

  function handleSelectNotLinkedToBulkVendor() {
    setBulkFeedback(null);
    setBulkPanelOpen(true);
    setSelectedDeviceIds(filteredNotLinkedToBulkVendorIds);
  }

  async function handleBulkSystemAction(enabled: boolean) {
    if (selectedDeviceIds.length === 0) return;
    setBulkSaving(true);
    setBulkFeedback(null);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/devices/links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'bulk_toggle_system',
          deviceIds: selectedDeviceIds,
          vendor: bulkVendor,
          enabled,
        }),
      });
      const json = (await res.json()) as {
        updatedCount?: number;
        alreadySetCount?: number;
        skippedPrimaryCount?: number;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || t('devices.bulkError'));
      }

      const updatedCount = json.updatedCount ?? 0;
      const alreadySetCount = json.alreadySetCount ?? 0;
      const skippedPrimaryCount = json.skippedPrimaryCount ?? 0;
      const hasOnlyPrimarySkip =
        updatedCount === 0 && skippedPrimaryCount > 0 && alreadySetCount === 0;
      const ok = !hasOnlyPrimarySkip;
      const text = json.message || t('devices.bulkUpdated');

      setBulkFeedback({ ok, text });
      setSyncMessage({ ok, text });
      if (updatedCount > 0) {
        await onRefresh();
        setSelectedDeviceIds([]);
      }
    } catch (err) {
      const text = err instanceof Error ? err.message : t('devices.bulkError');
      setBulkFeedback({ ok: false, text });
      setSyncMessage({ ok: false, text });
    } finally {
      setBulkSaving(false);
    }
  }

  async function handleBulkDeleteDevices() {
    if (selectedDeviceIds.length === 0) return;
    if (
      typeof window !== 'undefined' &&
      !window.confirm(t('devices.bulkDeleteConfirm', { count: selectedDeviceIds.length }))
    ) {
      return;
    }

    const idsToDelete = [...selectedDeviceIds];
    setBulkSaving(true);
    setBulkFeedback(null);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/devices', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: idsToDelete }),
      });
      const json = (await res.json()) as { deletedCount?: number; error?: string };
      if (!res.ok) {
        throw new Error(json.error || t('devices.bulkDeleteError'));
      }

      const deletedSet = new Set(idsToDelete);
      if (inspectDevice && deletedSet.has(inspectDevice.id)) setInspectDevice(null);
      if (manageSystemsDeviceId && deletedSet.has(manageSystemsDeviceId)) {
        setManageSystemsDeviceId(null);
      }

      const text = t('devices.bulkDeleteDone', {
        count: json.deletedCount ?? idsToDelete.length,
      });
      setBulkFeedback({ ok: true, text });
      setSyncMessage({ ok: true, text });
      setSelectedDeviceIds([]);
      await onRefresh();
    } catch (err) {
      const text = err instanceof Error ? err.message : t('devices.bulkDeleteError');
      setBulkFeedback({ ok: false, text });
      setSyncMessage({ ok: false, text });
    } finally {
      setBulkSaving(false);
    }
  }

  async function handleBulkMergeDuplicates() {
    if (visibleDuplicateCandidates.length === 0) return;
    setBulkMergingAll(true);
    setSavingLink(true);
    setLinkFeedback(null);
    setSyncMessage(null);
    try {
      const pairs = visibleDuplicateCandidates.map((c) => ({
        targetDeviceId: c.targetDeviceId,
        sourceDeviceId: c.sourceDeviceId,
      }));
      const res = await fetch('/api/devices/links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'bulk_merge', pairs }),
      });
      const json = (await res.json()) as {
        mergedCount?: number;
        message?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || t('devices.bulkMergeError'));
      const ok = (json.mergedCount ?? 0) > 0;
      const text = json.message || t('devices.bulkMergeDone');
      setSyncMessage({ ok, text });
      setLinkFeedback({ ok, text });
      await onRefresh();
    } catch (err) {
      const text = err instanceof Error ? err.message : t('devices.bulkMergeError');
      setSyncMessage({ ok: false, text });
      setLinkFeedback({ ok: false, text });
    } finally {
      setBulkMergingAll(false);
      setSavingLink(false);
    }
  }

  async function handleMergeDevices(targetDeviceId: string, sourceDeviceId: string) {
    setMergingId(sourceDeviceId);
    setSavingLink(true);
    setLinkFeedback(null);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/devices/links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'merge', targetDeviceId, sourceDeviceId }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || t('devices.mergeError'));
      setMergeSourceId('');
      setLinkFeedback({
        ok: true,
        text: t('devices.mergeDone'),
      });
      setSyncMessage({
        ok: true,
        text: t('devices.mergeSyncMsg'),
      });
      await onRefresh();
    } catch (err) {
      const text = err instanceof Error ? err.message : t('devices.mergeError');
      setLinkFeedback({ ok: false, text });
      setSyncMessage({ ok: false, text });
    } finally {
      setMergingId(null);
      setSavingLink(false);
    }
  }

  async function handleToggleSystemTag(deviceId: string, vendor: VendorId, enabled: boolean) {
    setSavingLink(true);
    setLinkFeedback(null);
    try {
      const res = await fetch('/api/devices/links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle_system', deviceId, vendor, enabled }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || t('devices.toggleSystemError'));
      setLinkFeedback({ ok: true, text: t('devices.toggleSystemDone') });
      await onRefresh();
    } catch (err) {
      setLinkFeedback({
        ok: false,
        text: err instanceof Error ? err.message : t('devices.toggleSystemError'),
      });
    } finally {
      setSavingLink(false);
    }
  }

  async function handleUnlinkVendor(deviceId: string, vendor: VendorId) {
    setSavingLink(true);
    setLinkFeedback(null);
    try {
      const res = await fetch(
        `/api/devices/links?deviceId=${encodeURIComponent(deviceId)}&vendor=${encodeURIComponent(vendor)}`,
        { method: 'DELETE' }
      );
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || t('devices.unlinkError'));
      setLinkFeedback({ ok: true, text: t('devices.unlinkDone') });
      await onRefresh();
    } catch (err) {
      setLinkFeedback({
        ok: false,
        text: err instanceof Error ? err.message : t('devices.unlinkError'),
      });
    } finally {
      setSavingLink(false);
    }
  }

  function openManageSystems(dev: DeviceRecord) {
    setManageSystemsDeviceId(dev.id);
    setMergeSourceId('');
    setLinkFeedback(null);
  }

  async function handleDeviceUpdate(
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
  ) {
    await fetch('/api/devices', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: deviceId, ...updates }),
    });
    await onRefresh();
  }

  function openInspector(dev: DeviceRecord) {
    setInspectDevice(dev);
    setDpDraft(structuredClone(dev.dpConfig ?? {}));
    setInspectorIp(dev.ipAddress ?? '');
    setInspectorMac(dev.macAddress ?? '');
  }

  async function saveInspector() {
    if (!inspectDevice) return;
    setSavingDp(true);
    try {
      const updates: Parameters<typeof handleDeviceUpdate>[1] = {
        ipAddress: inspectorIp.trim() || null,
        macAddress: inspectorMac.trim() || null,
      };
      if (JSON.stringify(dpDraft) !== JSON.stringify(inspectDevice.dpConfig ?? {})) {
        updates.dpConfig = dpDraft;
      }
      await handleDeviceUpdate(inspectDevice.id, updates);
      setInspectDevice(null);
    } finally {
      setSavingDp(false);
    }
  }

  return (
    <div className="space-y-6">
      {syncMessage && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs ${syncMessage.ok
            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
            : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
            }`}
        >
          {syncMessage.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{syncMessage.text}</span>
        </div>
      )}

      {/* Bannière de déduplication multi-systèmes */}
      <DuplicatesBanner
        candidates={visibleDuplicateCandidates}
        mergingId={mergingId}
        bulkMergingAll={bulkMergingAll}
        onMergeOne={(targetId, sourceId) => void handleMergeDevices(targetId, sourceId)}
        onBulkMergeAll={() => void handleBulkMergeDuplicates()}
        onDismiss={(sourceDeviceId) =>
          setDismissedDuplicates((prev) => [...prev, sourceDeviceId])
        }
      />

      {/* Liste des appareils */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 overflow-hidden">
        <DevicesFilterBar
          filteredCount={filteredDevices.length}
          totalCount={data.devices.length}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          roomFilter={roomFilter}
          onRoomFilterChange={setRoomFilter}
          systemFilter={systemFilter}
          onSystemFilterChange={setSystemFilter}
          systemCounts={systemCounts}
          categoryFilter={categoryFilter}
          onCategoryFilterChange={setCategoryFilter}
          categoryCounts={categoryCounts}
          rooms={data.rooms}
          roomDeviceCounts={roomDeviceCounts}
          unassignedCount={unassignedCount}
          envMode={data.env.mode}
          showKasa={showKasa}
          showHomeConnect={showHomeConnect}
          showSomfy={showSomfy}
          showDaikin={showDaikin}
          showXSense={showXSense}
          showXiaomi={showXiaomi}
          showGoogleHomeApi={showGoogleHomeApi}
          bulkPanelOpen={bulkPanelOpen}
          onToggleBulkPanel={() => {
            if (bulkPanelOpen && selectedDeviceIds.length === 0) {
              setBulkPanelOpen(false);
              setBulkFeedback(null);
            } else {
              setBulkPanelOpen(true);
            }
          }}
          selectedDeviceIds={selectedDeviceIds}
          onClearSelected={() => {
            setSelectedDeviceIds([]);
            setBulkFeedback(null);
          }}
          onSelectAllVisible={() => {
            setBulkFeedback(null);
            setSelectedDeviceIds((prev) =>
              Array.from(new Set([...prev, ...filteredDeviceIds]))
            );
          }}
          filteredDevices={filteredDevices}
          selectedFilteredCount={selectedFilteredCount}
          bulkVendor={bulkVendor}
          onBulkVendorChange={(v) => {
            setBulkVendor(v);
            setBulkFeedback(null);
          }}
          bulkSaving={bulkSaving}
          filteredNotLinkedCount={filteredNotLinkedToBulkVendorIds.length}
          onSelectNotLinked={handleSelectNotLinkedToBulkVendor}
          onBulkSystemAction={(link) => void handleBulkSystemAction(link)}
          onBulkDeleteSelected={() => void handleBulkDeleteDevices()}
          onCloseBulkBar={() => {
            setBulkPanelOpen(false);
            setSelectedDeviceIds([]);
            setBulkFeedback(null);
          }}
          bulkFeedback={bulkFeedback}
          onClearBulkFeedback={() => setBulkFeedback(null)}
          showBulkBar={showBulkBar}
          onOpenSystemsTab={onOpenSystemsTab}
          onOpenBackupSection={onOpenBackupSection}
          onOpenRoomsTab={onOpenRoomsTab}
          onCreateManualDevice={openCreateManualDeviceModal}
        />

        {/* Vue Desktop sans scrollbar horizontale (table-fixed 100 %) */}
        <DevicesDesktopTable
          filteredDevices={filteredDevices}
          rooms={data.rooms}
          hasActiveFilters={
            roomFilter !== 'all' ||
            systemFilter !== 'all' ||
            categoryFilter !== 'all' ||
            searchQuery.trim() !== ''
          }
          onResetFilters={() => {
            setSearchQuery('');
            setRoomFilter('all');
            setSystemFilter('all');
            setCategoryFilter('all');
          }}
          selectAllCheckboxRef={selectAllCheckboxRef}
          allFilteredSelected={allFilteredSelected}
          selectedDeviceIdSet={selectedDeviceIdSet}
          bulkSaving={bulkSaving}
          lastShiftKeyRef={lastShiftKeyRef}
          onToggleSelectAllFiltered={handleToggleSelectAllFiltered}
          onToggleSelectDevice={toggleSelectDevice}
          onOpenEditManual={openEditManualDeviceModal}
          onDeleteDevice={(dev) => void handleDeleteDevice(dev)}
          onOpenInspector={openInspector}
          onOpenManageSystems={openManageSystems}
          onUpdateDevice={(id, updates) => void handleDeviceUpdate(id, updates)}
        />

        {/* Vue Mobile / Tablette (< 1024px) empilée sans scrollbar */}
        <DevicesMobileList
          filteredDevices={filteredDevices}
          rooms={data.rooms}
          hasActiveFilters={
            roomFilter !== 'all' ||
            systemFilter !== 'all' ||
            categoryFilter !== 'all' ||
            searchQuery.trim() !== ''
          }
          onResetFilters={() => {
            setSearchQuery('');
            setRoomFilter('all');
            setSystemFilter('all');
            setCategoryFilter('all');
          }}
          selectedDeviceIdSet={selectedDeviceIdSet}
          bulkSaving={bulkSaving}
          lastShiftKeyRef={lastShiftKeyRef}
          onToggleSelectDevice={toggleSelectDevice}
          onOpenEditManual={openEditManualDeviceModal}
          onDeleteDevice={(dev) => void handleDeleteDevice(dev)}
          onOpenInspector={openInspector}
          onOpenManageSystems={openManageSystems}
          onUpdateDevice={(id, updates) => void handleDeviceUpdate(id, updates)}
        />
      </div>

      {/* Modale Inspecteur DP */}
      {inspectDevice && (
        <DpInspectorModal
          device={inspectDevice}
          inspectorIp={inspectorIp}
          inspectorMac={inspectorMac}
          dpDraft={dpDraft}
          savingDp={savingDp}
          onChangeIp={setInspectorIp}
          onChangeMac={setInspectorMac}
          onChangeDpDraft={setDpDraft}
          onClose={() => setInspectDevice(null)}
          onSave={saveInspector}
        />
      )}

      {/* Modale Systèmes & Fusion (Multi-Vendors sans doublon) */}
      {manageSystemsDevice && (
        <DeviceSystemsModal
          device={manageSystemsDevice}
          rooms={data.rooms}
          mergeableCandidates={mergeableCandidatesForModal}
          mergeSourceId={mergeSourceId}
          savingLink={savingLink}
          linkFeedback={linkFeedback}
          onChangeMergeSourceId={setMergeSourceId}
          onToggleSystemTag={(deviceId, vendor, enabled) =>
            void handleToggleSystemTag(deviceId, vendor, enabled)
          }
          onMergeDevices={(targetId, sourceId) =>
            void handleMergeDevices(targetId, sourceId)
          }
          onUnlinkVendor={(deviceId, vendor) =>
            void handleUnlinkVendor(deviceId, vendor)
          }
          onClose={() => setManageSystemsDeviceId(null)}
        />
      )}

      {/* Modale Déclaration / Édition appareil manuel */}
      {showManualModal && (
        <ManualDeviceModal
          editingDeviceId={editingManualDeviceId}
          rooms={data.rooms}
          name={manualName}
          customName={manualCustomName}
          productName={manualProductName}
          roomId={manualRoomId}
          category={manualCategory}
          ipAddress={manualIpAddress}
          macAddress={manualMacAddress}
          systems={manualSystems}
          primaryVendor={manualPrimaryVendor}
          isOnline={manualIsOnline}
          isMonitored={manualIsMonitored}
          excludeFromTotals={manualExcludeFromTotals}
          saving={savingManualDevice}
          feedback={manualFeedback}
          onChangeName={setManualName}
          onChangeCustomName={setManualCustomName}
          onChangeProductName={setManualProductName}
          onChangeRoomId={setManualRoomId}
          onChangeCategory={setManualCategory}
          onChangeIpAddress={setManualIpAddress}
          onChangeMacAddress={setManualMacAddress}
          onToggleSystem={handleToggleManualSystem}
          onChangePrimaryVendor={setManualPrimaryVendor}
          onChangeIsOnline={setManualIsOnline}
          onChangeIsMonitored={setManualIsMonitored}
          onChangeExcludeFromTotals={setManualExcludeFromTotals}
          onClose={closeManualModal}
          onSubmit={handleSaveManualDevice}
        />
      )}
    </div>
  );
}
