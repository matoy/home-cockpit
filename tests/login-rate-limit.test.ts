import { beforeEach, describe, expect, it } from 'vitest';
import {
  checkLoginRateLimit,
  clearLoginRateLimit,
  getClientIp,
  LOCK_DURATION_MS,
  MAX_FAILED_ATTEMPTS,
  recordLoginFailure,
  resetInMemoryLoginRateLimits,
  WINDOW_MS,
} from '@/lib/login-rate-limit';

describe('login rate limit helper', () => {
  beforeEach(() => {
    resetInMemoryLoginRateLimits();
  });

  it('extracts client IP following proxy header precedence', () => {
    const reqVercel = new Request('https://cockpit.local/api/auth/login', {
      headers: {
        'x-vercel-forwarded-for': '203.0.113.10, 10.0.0.1',
        'x-real-ip': '198.51.100.2',
        'x-forwarded-for': '192.0.2.3',
      },
    });
    expect(getClientIp(reqVercel)).toBe('203.0.113.10');

    const reqReal = new Request('https://cockpit.local/api/auth/login', {
      headers: {
        'x-real-ip': '198.51.100.2',
        'x-forwarded-for': '192.0.2.3',
      },
    });
    expect(getClientIp(reqReal)).toBe('198.51.100.2');

    const reqFwd = new Request('https://cockpit.local/api/auth/login', {
      headers: { 'x-forwarded-for': '192.0.2.3, 192.0.2.4' },
    });
    expect(getClientIp(reqFwd)).toBe('192.0.2.3');

    const reqUnknown = new Request('https://cockpit.local/api/auth/login');
    expect(getClientIp(reqUnknown)).toBe('unknown');
  });

  it('locks after MAX_FAILED_ATTEMPTS failures and clears on success or window reset', async () => {
    const ip = '203.0.113.42';
    const t0 = 1_700_000_000_000;

    for (let i = 1; i < MAX_FAILED_ATTEMPTS; i++) {
      const failure = await recordLoginFailure(null, ip, t0 + i * 1_000);
      expect(failure.locked).toBe(false);
      expect(failure.count).toBe(i);
      const status = await checkLoginRateLimit(null, ip, t0 + i * 1_000);
      expect(status.blocked).toBe(false);
    }

    const fifth = await recordLoginFailure(null, ip, t0 + 10_000);
    expect(fifth.locked).toBe(true);
    expect(fifth.count).toBe(MAX_FAILED_ATTEMPTS);
    expect(fifth.retryAfterSec).toBe(Math.ceil(LOCK_DURATION_MS / 1000));

    const blocked = await checkLoginRateLimit(null, ip, t0 + 20_000);
    expect(blocked.blocked).toBe(true);
    expect(blocked.retryAfterSec).toBeGreaterThan(800);

    // Clear resets lock state immediately
    await clearLoginRateLimit(null, ip);
    expect((await checkLoginRateLimit(null, ip, t0 + 25_000)).blocked).toBe(false);

    // Window expiration resets failure counter to 1
    await recordLoginFailure(null, ip, t0 + 30_000);
    const afterWindow = await recordLoginFailure(null, ip, t0 + 30_000 + WINDOW_MS + 1);
    expect(afterWindow.locked).toBe(false);
    expect(afterWindow.count).toBe(1);
  });
});
