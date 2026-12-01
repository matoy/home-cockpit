import { neon } from '@neondatabase/serverless';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/neon-http';
import * as schema from './schema';

export type AppDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;

let cachedDb: AppDatabase | null = null;
let cachedUrl: string | undefined;
let testDbOverride: AppDatabase | null = null;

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

  const sql = neon(url);
  cachedDb = drizzle(sql, { schema });
  cachedUrl = url;
  return cachedDb;
}
