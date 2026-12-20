import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { vi } from 'vitest';
import { setDbForTesting, type AppDatabase } from '@/db';
import * as schema from '@/db/schema';
import {
  ensureSchemaInitialized,
  resetSchemaInitCache,
  resetSeedCheckCache,
} from '@/lib/services/shared';

export interface PgliteTestContext {
  db: AppDatabase;
  close: () => Promise<void>;
}

export async function createPgliteTestContext(): Promise<PgliteTestContext> {
  resetSchemaInitCache();
  resetSeedCheckCache();
  vi.stubEnv('DATABASE_URL', 'postgresql://pglite.test/home_cockpit');
  vi.stubEnv('APP_PASSWORD', 'test-password');
  vi.stubEnv(
    'TOKEN_ENCRYPTION_KEY',
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
  );

  const client = new PGlite();
  const db = drizzle(client, { schema }) as unknown as AppDatabase;
  setDbForTesting(db);
  await ensureSchemaInitialized(db);

  return {
    db,
    close: async () => {
      setDbForTesting(null);
      resetSchemaInitCache();
      resetSeedCheckCache();
      vi.unstubAllEnvs();
      await client.close();
    },
  };
}
