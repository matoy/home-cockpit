import { describe, expect, it } from 'vitest';
import { shouldUseNeonHttpDriver } from '@/db';

describe('shouldUseNeonHttpDriver', () => {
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
});
