import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getDb,
  isDatabaseConfigured,
  setDbForTesting,
  shouldUseNeonHttpDriver,
  type AppDatabase,
} from '@/db';

describe('database driver & connection helpers', () => {
  afterEach(() => {
    setDbForTesting(null);
    vi.unstubAllEnvs();
  });

  it('uses Neon HTTP driver for neon.tech hosts', () => {
    expect(
      shouldUseNeonHttpDriver(
        'postgresql://user:pass@ep-cool-123.eu-central-1.aws.neon.tech/neondb?sslmode=require',
        undefined
      )
    ).toBe(true);
    expect(shouldUseNeonHttpDriver('postgresql://user:pass@neon.tech/neondb', undefined)).toBe(true);
  });

  it('uses node-postgres driver for standard TCP PostgreSQL hosts', () => {
    expect(
      shouldUseNeonHttpDriver('postgresql://postgres:postgres@127.0.0.1:5432/home_cockpit', undefined)
    ).toBe(false);
    expect(
      shouldUseNeonHttpDriver('postgresql://postgres:postgres@localhost:5432/home_cockpit', undefined)
    ).toBe(false);
    expect(
      shouldUseNeonHttpDriver('postgresql://postgres:postgres@postgres:5432/home_cockpit', undefined)
    ).toBe(false);
  });

  it('respects explicit DB_DRIVER overrides', () => {
    expect(
      shouldUseNeonHttpDriver('postgresql://postgres:postgres@db.internal:5432/home_cockpit', 'neon')
    ).toBe(true);
    expect(
      shouldUseNeonHttpDriver('postgresql://postgres:postgres@db.internal:5432/home_cockpit', 'neon-http')
    ).toBe(true);
    expect(
      shouldUseNeonHttpDriver(
        'postgresql://user:pass@ep-cool-123.eu-central-1.aws.neon.tech/neondb',
        'pg'
      )
    ).toBe(false);
    expect(
      shouldUseNeonHttpDriver(
        'postgresql://user:pass@ep-cool-123.eu-central-1.aws.neon.tech/neondb',
        'postgres'
      )
    ).toBe(false);
    expect(
      shouldUseNeonHttpDriver(
        'postgresql://user:pass@ep-cool-123.eu-central-1.aws.neon.tech/neondb',
        'node-postgres'
      )
    ).toBe(false);
  });

  it('falls back to node-postgres for invalid URLs', () => {
    expect(shouldUseNeonHttpDriver('not-a-valid-url', undefined)).toBe(false);
  });

  it('detects DATABASE_URL configuration and respects test DB overrides', () => {
    vi.stubEnv('DATABASE_URL', '');
    expect(isDatabaseConfigured()).toBe(false);
    expect(getDb()).toBeNull();

    vi.stubEnv('DATABASE_URL', 'mysql://user:pass@localhost/db');
    expect(isDatabaseConfigured()).toBe(false);

    vi.stubEnv('DATABASE_URL', 'postgresql://postgres:postgres@127.0.0.1:5432/home_cockpit');
    expect(isDatabaseConfigured()).toBe(true);

    const fakeDb = {} as AppDatabase;
    setDbForTesting(fakeDb);
    expect(isDatabaseConfigured()).toBe(true);
    expect(getDb()).toBe(fakeDb);
  });

  it('caches and swaps Neon HTTP and node-postgres clients cleanly on URL changes', () => {
    vi.stubEnv('DB_DRIVER', '');
    vi.stubEnv('DATABASE_URL', 'postgresql://user:pass@ep-demo.eu-central-1.aws.neon.tech/neondb');
    const neon1 = getDb();
    const neon2 = getDb();
    expect(neon1).toBeTruthy();
    expect(neon1).toBe(neon2);

    vi.stubEnv('DATABASE_URL', 'postgresql://postgres:postgres@127.0.0.1:5432/home_cockpit');
    const pg1 = getDb();
    const pg2 = getDb();
    expect(pg1).toBeTruthy();
    expect(pg1).not.toBe(neon1);
    expect(pg1).toBe(pg2);

    // Switch URL again to verify closing previous cached Pool branch
    vi.stubEnv('DATABASE_URL', 'postgresql://user:pass@ep-demo.eu-central-1.aws.neon.tech/neondb');
    const neon3 = getDb();
    expect(neon3).toBeTruthy();
    expect(neon3).not.toBe(pg1);
  });
});
