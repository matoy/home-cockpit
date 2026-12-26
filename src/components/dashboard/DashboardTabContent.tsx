'use client';

import dynamic from 'next/dynamic';
import { OverviewTab } from '@/components/OverviewTab';
import { AlertBanner, Button } from '@/components/ui';
import { useI18n } from '@/components/I18nProvider';
import type { DashboardPayload, DeviceRecord, TabId } from '@/types';

function TabLoadingFallback() {
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 animate-pulse space-y-4">
      <div className="h-5 w-48 rounded bg-slate-800" />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="h-24 rounded-xl bg-slate-800/70" />
        <div className="h-24 rounded-xl bg-slate-800/70" />
        <div className="h-24 rounded-xl bg-slate-800/70" />
      </div>
      <div className="h-48 rounded-xl bg-slate-800/50" />
    </div>
  );
}

const EnergyTab = dynamic(() => import('@/components/EnergyTab').then((m) => m.EnergyTab), {
  loading: () => <TabLoadingFallback />,
});
const HealthTab = dynamic(() => import('@/components/HealthTab').then((m) => m.HealthTab), {
  loading: () => <TabLoadingFallback />,
});
const ClimateTab = dynamic(() => import('@/components/ClimateTab').then((m) => m.ClimateTab), {
  loading: () => <TabLoadingFallback />,
});
const ContactsTab = dynamic(() => import('@/components/ContactsTab').then((m) => m.ContactsTab), {
  loading: () => <TabLoadingFallback />,
});
const CoversTab = dynamic(() => import('@/components/CoversTab').then((m) => m.CoversTab), {
  loading: () => <TabLoadingFallback />,
});
const HvacTab = dynamic(() => import('@/components/HvacTab').then((m) => m.HvacTab), {
  loading: () => <TabLoadingFallback />,
});
const SecurityTab = dynamic(() => import('@/components/SecurityTab').then((m) => m.SecurityTab), {
  loading: () => <TabLoadingFallback />,
});
const AutomationsTab = dynamic(
  () => import('@/components/AutomationsTab').then((m) => m.AutomationsTab),
  { loading: () => <TabLoadingFallback /> }
);
const TariffsTab = dynamic(() => import('@/components/TariffsTab').then((m) => m.TariffsTab), {
  loading: () => <TabLoadingFallback />,
});
const DevicesRoomsTab = dynamic(
  () => import('@/components/DevicesRoomsTab').then((m) => m.DevicesRoomsTab),
  { loading: () => <TabLoadingFallback /> }
);
const RoomsTab = dynamic(() => import('@/components/RoomsTab').then((m) => m.RoomsTab), {
  loading: () => <TabLoadingFallback />,
});
const SystemsTab = dynamic(() => import('@/components/SystemsTab').then((m) => m.SystemsTab), {
  loading: () => <TabLoadingFallback />,
});
const SetupGuideTab = dynamic(
  () => import('@/components/SetupGuideTab').then((m) => m.SetupGuideTab),
  { loading: () => <TabLoadingFallback /> }
);

interface DashboardTabContentProps {
  data: DashboardPayload;
  activeTab: TabId;
  toast: string | null;
  devicesRoomFilter: string | null;
  onSelectRoom: (roomId: string) => void;
  onNavigateTab: (tab: TabId) => void;
  onRefresh: () => Promise<void>;
  onResetGlobalFilters: () => void;
  onDevicePatched: (updated: Partial<DeviceRecord> & { id: string }) => void;
  onOpenRoomDevices: (roomId: string) => void;
  onOpenSetupSection: (sectionId: string, detailsId?: string) => void;
}

export function DashboardTabContent({
  data,
  activeTab,
  toast,
  devicesRoomFilter,
  onSelectRoom,
  onNavigateTab,
  onRefresh,
  onResetGlobalFilters,
  onDevicePatched,
  onOpenRoomDevices,
  onOpenSetupSection,
}: DashboardTabContentProps) {
  const { t } = useI18n();

  return (
    <main className="flex-1 w-full mx-auto max-w-7xl px-4 sm:px-6 py-6 space-y-5">
      {data.env.mode === 'demo' && (
        <AlertBanner
          tone="warning"
          className="rounded-2xl px-4 py-3"
          action={
            <Button
              size="sm"
              onClick={() => onNavigateTab('guide')}
              className="border-amber-400/40 bg-amber-400/15 text-amber-100 hover:bg-amber-400/25"
            >
              {t('common.openGuideSetup')}
            </Button>
          }
        >
          <strong>{t('header.demoBannerTitle')}</strong> {t('header.demoBannerBody')}
        </AlertBanner>
      )}

      {toast && <AlertBanner tone="info">{toast}</AlertBanner>}

      {activeTab === 'overview' && (
        <OverviewTab
          data={data}
          onSelectRoom={onSelectRoom}
          onNavigateTab={onNavigateTab}
        />
      )}
      {activeTab === 'health' && (
        <HealthTab data={data} onNavigateTab={onNavigateTab} onRefresh={onRefresh} />
      )}
      {activeTab === 'energy' && <EnergyTab data={data} />}
      {activeTab === 'climate' && <ClimateTab data={data} />}
      {activeTab === 'contacts' && (
        <ContactsTab data={data} onNavigateTab={onNavigateTab} />
      )}
      {activeTab === 'covers' && (
        <CoversTab
          data={data}
          onNavigateTab={onNavigateTab}
          onResetGlobalFilters={onResetGlobalFilters}
          onDevicePatched={onDevicePatched}
          onRefresh={onRefresh}
        />
      )}
      {activeTab === 'hvac' && (
        <HvacTab
          data={data}
          onNavigateTab={onNavigateTab}
          onResetGlobalFilters={onResetGlobalFilters}
        />
      )}
      {activeTab === 'security' && (
        <SecurityTab
          data={data}
          onNavigateTab={onNavigateTab}
          onResetGlobalFilters={onResetGlobalFilters}
        />
      )}
      {activeTab === 'automations' && (
        <AutomationsTab data={data} onRefresh={onRefresh} />
      )}
      {activeTab === 'devices' && (
        <DevicesRoomsTab
          data={data}
          onRefresh={onRefresh}
          initialRoomFilter={devicesRoomFilter}
          onOpenRoomsTab={() => onNavigateTab('rooms')}
          onOpenSystemsTab={() => onNavigateTab('systems')}
          onOpenBackupSection={() => onOpenSetupSection('setup-backup-restore')}
        />
      )}
      {activeTab === 'rooms' && (
        <RoomsTab
          data={data}
          onRefresh={onRefresh}
          onOpenRoomDevices={onOpenRoomDevices}
          onOpenGoogleGuide={
            data.env.googleHomeApiEnabled
              ? () => onOpenSetupSection('setup-google-home')
              : undefined
          }
        />
      )}
      {activeTab === 'systems' && (
        <SystemsTab
          data={data}
          onRefresh={onRefresh}
          onOpenDevicesTab={() => onNavigateTab('devices')}
          onOpenKasaGuide={() => onOpenSetupSection('setup-kasa-cloud', 'setup-kasa-details')}
          onOpenHomeConnectGuide={() =>
            onOpenSetupSection('setup-home-connect', 'setup-home-connect-details')
          }
          onOpenSomfyGuide={() => onOpenSetupSection('setup-somfy', 'setup-somfy-details')}
          onOpenDaikinGuide={() => onOpenSetupSection('setup-daikin', 'setup-daikin-details')}
          onOpenXSenseGuide={() => onOpenSetupSection('setup-xsense', 'setup-xsense-details')}
          onOpenXiaomiGuide={() => onOpenSetupSection('setup-xiaomi', 'setup-xiaomi-details')}
          onOpenGoogleGuide={() => onOpenSetupSection('setup-google-home')}
          onOpenConsoApiGuide={() =>
            onOpenSetupSection('setup-conso-api', 'setup-conso-api-details')
          }
        />
      )}
      {activeTab === 'tariffs' && <TariffsTab data={data} onRefresh={onRefresh} />}
      {activeTab === 'guide' && (
        <SetupGuideTab data={data} onNavigateTab={onNavigateTab} onRefresh={onRefresh} />
      )}
    </main>
  );
}
