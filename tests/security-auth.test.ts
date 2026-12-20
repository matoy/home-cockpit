import { afterEach, describe, expect, it, vi } from 'vitest';

const mockCookiesMap = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = mockCookiesMap.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
    set: (name: string, value: string) => {
      mockCookiesMap.set(name, value);
    },
    delete: (name: string) => {
      mockCookiesMap.delete(name);
    },
  }),
}));

import {
  createSessionToken,
  getCurrentSessionUser,
  hasSessionSecretConfigured,
  isAnyAuthConfigured,
  isAppPasswordConfigured,
  isOidcConfigured,
  isRequestAuthenticated,
  parseSessionToken,
  verifyAppPassword,
  verifyScheduleSecret,
  verifySessionToken,
} from '@/lib/auth';
import {
  SESSION_CLOCK_SKEW_SECONDS,
  SESSION_TTL_SECONDS,
} from '@/lib/auth-constants';
import { fetchWithTimeout, getPublicOrigin, safeEqualString } from '@/lib/http-utils';

describe('security/auth & http-utils', () => {
  afterEach(() => {
    mockCookiesMap.clear();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('creates and verifies signed v2 session tokens with expiration bounds', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_PASSWORD', 'my-strong-cockpit-secret');
    vi.stubEnv('SCHEDULE_SECRET', 'cron-secret');

    const baseNow = 1_700_000_000;
    const token = createSessionToken(baseNow);
    expect(token.startsWith('v2.')).toBe(true);
    expect(verifySessionToken(token, baseNow)).toBe(true);
    expect(verifySessionToken(token, baseNow + SESSION_TTL_SECONDS)).toBe(true);

    // Expired token must fail
    expect(verifySessionToken(token, baseNow + SESSION_TTL_SECONDS + 1)).toBe(false);

    // Token issued too far in the future must fail
    const futureToken = createSessionToken(baseNow + SESSION_CLOCK_SKEW_SECONDS + 5);
    expect(verifySessionToken(futureToken, baseNow)).toBe(false);

    // Tampered signature must fail
    const parts = token.split('.');
    parts[3] = `${parts[3].slice(0, -2)}00`;
    expect(verifySessionToken(parts.join('.'), baseNow)).toBe(false);

    // Legacy static v1 or malformed token must fail
    expect(verifySessionToken('authenticated-v1.deadbeef')).toBe(false);
    expect(verifySessionToken(undefined)).toBe(false);
  });

  it('denies verification when APP_PASSWORD is missing in production, allows in dev', () => {
    vi.stubEnv('APP_PASSWORD', '');
    expect(isAppPasswordConfigured()).toBe(false);

    vi.stubEnv('NODE_ENV', 'development');
    expect(verifySessionToken(undefined)).toBe(true);
    expect(verifyAppPassword('')).toBe(true);

    vi.stubEnv('NODE_ENV', 'production');
    expect(verifySessionToken('anything')).toBe(false);
    expect(verifyAppPassword('')).toBe(false);
  });

  it('validates APP_PASSWORD and SCHEDULE_SECRET headers safely', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_PASSWORD', 'pass-123');
    vi.stubEnv('SCHEDULE_SECRET', 'sched-xyz');

    expect(verifyAppPassword('pass-123')).toBe(true);
    expect(verifyAppPassword('wrong')).toBe(false);

    const bearerReq = new Request('https://cockpit.local/api/schedule/collect', {
      headers: { authorization: 'Bearer sched-xyz' },
    });
    expect(verifyScheduleSecret(bearerReq)).toBe(true);

    const customHeaderReq = new Request('https://cockpit.local/api/schedule/collect', {
      headers: { 'x-schedule-secret': 'sched-xyz' },
    });
    expect(verifyScheduleSecret(customHeaderReq)).toBe(true);

    const invalidReq = new Request('https://cockpit.local/api/schedule/collect', {
      headers: { authorization: 'Bearer wrong' },
    });
    expect(verifyScheduleSecret(invalidReq)).toBe(false);
  });

  it('hardens getPublicOrigin against x-forwarded-host injection and respects NEXT_PUBLIC_APP_URL', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', '');

    const validFwd = new Request('http://internal:3000/api/auth', {
      headers: {
        'x-forwarded-host': 'cockpit.example.com, proxy.internal',
        'x-forwarded-proto': 'https',
      },
    });
    expect(getPublicOrigin(validFwd)).toBe('https://cockpit.example.com');

    const spoofedAtHost = new Request('https://app.homecockpit.local/callback', {
      headers: {
        'x-forwarded-host': 'user@evil.com',
        'x-forwarded-proto': 'javascript',
      },
    });
    expect(getPublicOrigin(spoofedAtHost)).toBe('https://app.homecockpit.local');

    const spoofedSlashHost = new Request('https://app.homecockpit.local/callback', {
      headers: {
        'x-forwarded-host': 'evil.com/path',
        'x-forwarded-proto': 'http',
      },
    });
    expect(getPublicOrigin(spoofedSlashHost)).toBe('https://app.homecockpit.local');

    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://prod.homecockpit.org/subpath');
    expect(getPublicOrigin(validFwd)).toBe('https://prod.homecockpit.org');
  });

  it('performs constant-time equality checks and aborts slow requests via fetchWithTimeout', async () => {
    expect(safeEqualString('abc123', 'abc123')).toBe(true);
    expect(safeEqualString('abc123', 'abc124')).toBe(false);
    expect(safeEqualString('short', 'longer')).toBe(false);

    const slowFetch = vi.fn((_input: string | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('The operation was aborted');
          err.name = 'TimeoutError';
          reject(err);
        });
      });
    });
    vi.stubGlobal('fetch', slowFetch);

    await expect(fetchWithTimeout('https://vendor.example/api', {}, 25)).rejects.toThrow(/aborted/i);
  });

  it('covers auth.ts token edge cases, OIDC config detection, and header/cookie auth helpers', async () => {
    vi.stubEnv('AUTH_OIDC_ISSUER', 'not-a-url');
    vi.stubEnv('AUTH_OIDC_CLIENT_ID', 'cid');
    expect(isOidcConfigured()).toBe(false);

    vi.stubEnv('AUTH_OIDC_ISSUER', 'https://auth.example.com');
    vi.stubEnv('AUTH_SESSION_SECRET', 'test-session-secret-0123456789');
    expect(isOidcConfigured()).toBe(true);
    expect(isAnyAuthConfigured()).toBe(true);
    expect(hasSessionSecretConfigured()).toBe(true);

    vi.stubEnv('AUTH_OIDC_ISSUER', 'http://localhost:8080/realms/dev');
    vi.stubEnv('NODE_ENV', 'production');
    expect(isOidcConfigured()).toBe(false);

    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('APP_PASSWORD', 'test-password');
    vi.stubEnv('AUTH_OIDC_ISSUER', 'https://auth.example.com');
    expect(verifySessionToken('bad')).toBe(false);
    expect(verifySessionToken('v2.abc.def.00')).toBe(false);
    expect(verifySessionToken('v3.1.2.!!!.deadbeef')).toBe(false);
    expect(verifySessionToken('v2.9999999999.9999999999.deadbeef')).toBe(false);

    const nowSec = Math.floor(Date.now() / 1000);
    const v3 = createSessionToken(nowSec, { email: 'a@b.c', name: 'Alice', provider: 'SSO', sub: 's1' });
    expect(verifySessionToken(v3, nowSec)).toBe(true);
    expect(verifySessionToken(v3, nowSec + 60 * 60 * 24 * 60)).toBe(false);
    expect(parseSessionToken('v3.1.9999999999.' + Buffer.from('[]').toString('base64url') + '.aa')).toBeNull();
    expect(parseSessionToken('v2.100.50.aa')).toBeNull();

    vi.stubEnv('APP_PASSWORD', '');
    vi.stubEnv('AUTH_OIDC_ISSUER', '');
    vi.stubEnv('AUTH_OIDC_CLIENT_ID', '');
    vi.stubEnv('AUTH_SESSION_SECRET', '');
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', '');
    vi.stubEnv('SCHEDULE_SECRET', '');
    vi.stubEnv('NODE_ENV', 'test');
    expect(parseSessionToken(undefined)?.valid).toBe(true);
    expect(verifyAppPassword('anything')).toBe(true);
    expect(verifyScheduleSecret(new Request('https://x/api/schedule/collect'))).toBe(true);
    expect(await getCurrentSessionUser()).toBeNull();
    expect(await isRequestAuthenticated()).toBe(true);

    vi.stubEnv('NODE_ENV', 'production');
    expect(parseSessionToken(undefined)).toBeNull();
    expect(verifyAppPassword('anything')).toBe(false);
    expect(verifyScheduleSecret(new Request('https://x/api/schedule/collect'))).toBe(false);

    vi.stubEnv('AUTH_OIDC_ISSUER', 'https://idp.example.com');
    vi.stubEnv('AUTH_OIDC_CLIENT_ID', 'cid');
    expect(parseSessionToken('v2.1.2.aa')).toBeNull();
    expect(await isRequestAuthenticated()).toBe(false);

    vi.stubEnv('AUTH_SESSION_SECRET', 'sec');
    vi.stubEnv('SCHEDULE_SECRET', 'cron-hdr-secret');
    expect(
      verifyScheduleSecret(
        new Request('https://x/api/schedule/collect', {
          headers: { 'x-schedule-secret': 'cron-hdr-secret' },
        })
      )
    ).toBe(true);
    expect(
      verifyScheduleSecret(
        new Request('https://x/api/schedule/collect', {
          headers: { 'x-schedule-secret': 'wrong' },
        })
      )
    ).toBe(false);
  });
});
