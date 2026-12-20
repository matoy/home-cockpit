import { getDb } from '@/db';
import { parseAndValidateBackupBuffer } from './backup-parser';
import { importBackupIntoDemoStore } from './backup/import-demo';
import { importBackupIntoPostgres } from './backup/import-live';
import type { BackupImportMode, BackupImportResult } from '@/types';

export {
  computeBackupDataSha256,
  parseAndValidateBackupBuffer,
  type BackupArchiveIntegrity,
  type BackupArchiveV1,
} from './backup-parser';

export {
  exportBackupArchive,
  previewBackupArchive,
  type BackupExportOutput,
} from './backup/export';

/**
 * Restaure une archive `.json.gz` / `.json` dans PostgreSQL ou dans le store Démo en mémoire.
 */
export async function importBackupArchive(
  rawBuffer: Buffer,
  options?: {
    mode?: BackupImportMode;
    importMetrics?: boolean;
    importEncryptedSessions?: boolean;
  }
): Promise<BackupImportResult> {
  const mode: BackupImportMode = options?.mode === 'replace' ? 'replace' : 'merge';
  const parsed = parseAndValidateBackupBuffer(rawBuffer);
  const { archive } = parsed;
  const importMetrics =
    options?.importMetrics !== undefined
      ? Boolean(options.importMetrics)
      : archive.data.metricReadings.length > 0;
  const importEncryptedSessions = Boolean(options?.importEncryptedSessions);

  const imported = {
    rooms: 0,
    devices: 0,
    deviceVendorLinks: 0,
    tariffPeriods: 0,
    automations: 0,
    vendorConnections: 0,
    metricReadings: 0,
    deviceEvents: 0,
    collectionLogs: 0,
  };

  const db = getDb();
  if (!db) {
    return importBackupIntoDemoStore({
      archive,
      mode,
      importMetrics,
      warnings: parsed.warnings,
      imported,
    });
  }

  return importBackupIntoPostgres({
    db,
    archive,
    mode,
    importMetrics,
    importEncryptedSessions,
    warnings: parsed.warnings,
    imported,
  });
}
