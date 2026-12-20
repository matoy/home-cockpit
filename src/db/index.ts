import { neon } from '@neondatabase/serverless';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle as drizzleNeon } from 'drizzle-orm/neon-http';
import { drizzle as drizzleNodePg } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

export type AppDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;

let cachedDb: AppDatabase | null = null;
let cachedPool: Pool | null = null;
let cachedUrl: string | undefined;
let testDbOverride: AppDatabase | null = null;

export function shouldUseNeonHttpDriver(
  databaseUrl: string,
  driverOverride = process.env.DB_DRIVER
): boolean {
  const override = driverOverride?.trim().toLowerCase();
  if (override === 'neon' || override === 'neon-http') {
    return true;
  }
  if (override === 'pg' || override === 'postgres' || override === 'node-postgres') {
    return false;
  }

  try {
    const hostname = new URL(databaseUrl).hostname.toLowerCase();
    return hostname === 'neon.tech' || hostname.endsWith('.neon.tech');
  } catch {
    return false;
  }
}

export function setDbForTesting(db: AppDatabase | null): void {
  testDbOverride = db;
}

export function isDatabaseConfigured(): boolean {
  if (testDbOverride) return true;
  const url = process.env.DATABASE_URL?.trim();
  return Boolean(url && (url.startsWith('postgres://') || url.startsWith('postgresql://')));
}

export function getDb(): AppDatabase | null {
  if (testDbOverride) {
    return testDbOverride;
  }
  if (!isDatabaseConfigured()) {
    return null;
  }

  const url = process.env.DATABASE_URL!.trim();
  if (cachedDb && cachedUrl === url) {
    return cachedDb;
  }

  if (cachedPool) {
    void cachedPool.end().catch(() => undefined);
    cachedPool = null;
  }

  if (shouldUseNeonHttpDriver(url)) {
    const sql = neon(url);
    cachedDb = drizzleNeon(sql, { schema });
  } else {
    cachedPool = new Pool({ connectionString: url });
    cachedDb = drizzleNodePg(cachedPool, { schema }) as unknown as AppDatabase;
  }

  cachedUrl = url;
  return cachedDb;
}
