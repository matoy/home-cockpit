import crypto from 'node:crypto';
import { eq, lt } from 'drizzle-orm';
import type { AppDatabase } from '@/db';
import { loginRateLimits } from '@/db/schema';
import { ensureSchemaInitialized } from './services/shared';

export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_DURATION_MS = 15 * 60_000;
export const WINDOW_MS = 15 * 60_000;

interface AttemptRecord {
  count: number;
  lastAttemptAt: number;
  lockedUntil: number;
}

const failedAttempts = new Map<string, AttemptRecord>();

export function getClientIp(request: Request): string {
  const vercelFwd = request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim();
  if (vercelFwd) return vercelFwd;
  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return 'unknown';
}

function hashRateLimitKey(ip: string): string {
  return crypto.createHash('sha256').update(`login:${ip}`, 'utf8').digest('hex').slice(0, 48);
}

function pruneExpiredMemoryAttempts(now: number): void {
  if (failedAttempts.size <= 500) return;
  for (const [key, rec] of failedAttempts.entries()) {
    if (rec.lockedUntil < now && now - rec.lastAttemptAt > WINDOW_MS) {
      failedAttempts.delete(key);
    }
  }
}

function checkMemoryRateLimit(key: string, now: number): { blocked: boolean; retryAfterSec: number } {
  pruneExpiredMemoryAttempts(now);
  const current = failedAttempts.get(key);
  if (current && current.lockedUntil > now) {
    return {
      blocked: true,
      retryAfterSec: Math.max(1, Math.ceil((current.lockedUntil - now) / 1000)),
    };
  }
  return { blocked: false, retryAfterSec: 0 };
}

function recordMemoryFailure(
  key: string,
  now: number
): { locked: boolean; retryAfterSec: number; count: number } {
  const current = failedAttempts.get(key);
  const resetWindow = !current || now - current.lastAttemptAt > WINDOW_MS;
  const nextCount = resetWindow ? 1 : current.count + 1;
  const lockedUntil = nextCount >= MAX_FAILED_ATTEMPTS ? now + LOCK_DURATION_MS : 0;

  failedAttempts.set(key, {
    count: nextCount,
    lastAttemptAt: now,
    lockedUntil,
  });

  return {
    locked: lockedUntil > 0,
    retryAfterSec: lockedUntil > 0 ? Math.ceil(LOCK_DURATION_MS / 1000) : 0,
    count: nextCount,
  };
}

export function resetInMemoryLoginRateLimits(): void {
  failedAttempts.clear();
}

export async function checkLoginRateLimit(
  db: AppDatabase | null,
  ip: string,
  now = Date.now()
): Promise<{ blocked: boolean; retryAfterSec: number }> {
  const key = hashRateLimitKey(ip);
  if (!db) {
    return checkMemoryRateLimit(key, now);
  }

  try {
    await ensureSchemaInitialized(db);
    const rows = await db
      .select()
      .from(loginRateLimits)
      .where(eq(loginRateLimits.key, key))
      .limit(1);
    const row = rows[0];
    if (row?.lockedUntil && row.lockedUntil.getTime() > now) {
      return {
        blocked: true,
        retryAfterSec: Math.max(1, Math.ceil((row.lockedUntil.getTime() - now) / 1000)),
      };
    }
    return { blocked: false, retryAfterSec: 0 };
  } catch {
    return checkMemoryRateLimit(key, now);
  }
}

export async function recordLoginFailure(
  db: AppDatabase | null,
  ip: string,
  now = Date.now()
): Promise<{ locked: boolean; retryAfterSec: number; count: number }> {
  const key = hashRateLimitKey(ip);
  if (!db) {
    return recordMemoryFailure(key, now);
  }

  try {
    await ensureSchemaInitialized(db);
    const rows = await db
      .select()
      .from(loginRateLimits)
      .where(eq(loginRateLimits.key, key))
      .limit(1);
    const current = rows[0];
    const lastMs = current?.lastAttemptAt ? current.lastAttemptAt.getTime() : 0;
    const resetWindow = !current || now - lastMs > WINDOW_MS;
    const nextCount = resetWindow ? 1 : current.failedCount + 1;
    const lockedUntilDate =
      nextCount >= MAX_FAILED_ATTEMPTS ? new Date(now + LOCK_DURATION_MS) : null;
    const nowDate = new Date(now);

    await db
      .insert(loginRateLimits)
      .values({
        key,
        failedCount: nextCount,
        lastAttemptAt: nowDate,
        lockedUntil: lockedUntilDate,
      })
      .onConflictDoUpdate({
        target: loginRateLimits.key,
        set: {
          failedCount: nextCount,
          lastAttemptAt: nowDate,
          lockedUntil: lockedUntilDate,
        },
      });

    if (Math.random() < 0.05) {
      const staleCutoff = new Date(now - (WINDOW_MS + LOCK_DURATION_MS));
      await db
        .delete(loginRateLimits)
        .where(lt(loginRateLimits.lastAttemptAt, staleCutoff))
        .catch(() => undefined);
    }

    return {
      locked: lockedUntilDate !== null,
      retryAfterSec: lockedUntilDate ? Math.ceil(LOCK_DURATION_MS / 1000) : 0,
      count: nextCount,
    };
  } catch {
    return recordMemoryFailure(key, now);
  }
}

export async function clearLoginRateLimit(db: AppDatabase | null, ip: string): Promise<void> {
  const key = hashRateLimitKey(ip);
  failedAttempts.delete(key);
  if (!db) return;

  try {
    await ensureSchemaInitialized(db);
    await db.delete(loginRateLimits).where(eq(loginRateLimits.key, key));
  } catch {
    // Repli silencieux : ne doit pas bloquer un login valide
  }
}
