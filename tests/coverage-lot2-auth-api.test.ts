import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  SESSION_COOKIE_NAME,
  createSessionToken,
  getCurrentSessionUser,
  hasSessionSecretConfigured,
  isAnyAuthConfigured,
  isOidcConfigured,
  isRequestAuthenticated,
  parseSessionToken,
  verifyAppPassword,
  verifyScheduleSecret,
  verifySessionToken,
} from '@/lib/auth';
import {
  authorizeOidcIdentity,
  clearOidcCaches,
  discoverOidcProvider,
  exchangeOidcCodeAndVerify,
  getOidcConfig,
  sanitizeReturnTo,
  signOidcLoginState,
  signOidcTransaction,
  verifyIdTokenJwt,
  verifyOidcLoginState,
  verifyOidcTransaction,
} from '@/lib/auth-oidc';
import { DELETE as devicesDelete, PATCH as devicesPatch, POST as devicesPost } from '@/app/api/devices/route';
import { DELETE as linksDelete, POST as linksPost } from '@/app/api/devices/links/route';
import { DELETE as roomsDelete, PATCH as roomsPatch, POST as roomsPost } from '@/app/api/rooms/route';
import { DELETE as tariffsDelete, PATCH as tariffsPatch, POST as tariffsPost } from '@/app/api/tariffs/route';
import { GET as oidcCallbackGet } from '@/app/api/auth/oidc/callback/route';
import { POST as daikinExchangePost } from '@/app/api/vendors/daikin/oauth/exchange/route';
import { POST as backupImportPost } from '@/app/api/backup/import/route';
import { POST as xiaomiLoginPost } from '@/app/api/vendors/xiaomi/auth/login/route';
import { POST as xiaomiQrPollPost } from '@/app/api/vendors/xiaomi/auth/qr/poll/route';
import { exportBackupArchive } from '@/lib/backup-service';
import { kasaCloudLogin } from '@/lib/vendors/kasa-client';
import {
  bulkMergeDevices,
  bulkToggleDeviceSystemTag,
  createManualDevice,
  createRoom,
} from '@/lib/data-service';

function signJwtRsa(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  privateKey: crypto.KeyObject,
  alg: 'RSA-SHA256' | 'RSA-SHA384' | 'RSA-SHA512',
  pss = false
): string {
  const h = Buffer.from(JSON.stringify(header)).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const input = Buffer.from(`${h}.${p}`, 'utf8');
  const sig = pss
    ? crypto.sign('sha256', input, {
        key: privateKey,
        padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
        saltLength: 32,
      })
    : crypto.sign(alg, input, privateKey);
  return `${h}.${p}.${sig.toString('base64url')}`;
}

function makeAuthCookie() {
  mockCookiesMap.set(SESSION_COOKIE_NAME, createSessionToken());
}

describe('Lot 2 coverage: auth, OIDC edge cases & CRUD API validation branches', () => {
  beforeEach(() => {
    mockCookiesMap.clear();
    clearOidcCaches();
    (globalThis as Record<string, unknown>).__tuyaDemoState = undefined;
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('APP_PASSWORD', 'test-password');
    vi.stubEnv('AUTH_SESSION_SECRET', 'test-session-secret-0123456789');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    mockCookiesMap.clear();
    clearOidcCaches();
  });

  it('covers auth.ts token edge cases & OIDC issuer/config helpers', () => {
    vi.stubEnv('AUTH_OIDC_ISSUER', 'not-a-url');
    vi.stubEnv('AUTH_OIDC_CLIENT_ID', 'cid');
    expect(isOidcConfigured()).toBe(false);

    vi.stubEnv('AUTH_OIDC_ISSUER', 'https://auth.example.com');
    expect(isOidcConfigured()).toBe(true);
    expect(isAnyAuthConfigured()).toBe(true);
    expect(hasSessionSecretConfigured()).toBe(true);

    vi.stubEnv('AUTH_OIDC_ISSUER', 'http://localhost:8080/realms/dev');
    vi.stubEnv('NODE_ENV', 'production');
    expect(isOidcConfigured()).toBe(false);

    // Malformed v2/v3 tokens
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

    // Production without secret / unconfigured auth / verifyAppPassword / verifyScheduleSecret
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

    vi.stubEnv('NODE_ENV', 'production');
    expect(parseSessionToken(undefined)).toBeNull();
    expect(verifyAppPassword('anything')).toBe(false);
    expect(verifyScheduleSecret(new Request('https://x/api/schedule/collect'))).toBe(false);

    vi.stubEnv('AUTH_OIDC_ISSUER', 'https://idp.example.com');
    vi.stubEnv('AUTH_OIDC_CLIENT_ID', 'cid');
    expect(parseSessionToken('v2.1.2.aa')).toBeNull();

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

  it('covers getCurrentSessionUser, isRequestAuthenticated, and OIDC ES384/JWKS error branches', async () => {
    vi.stubEnv('APP_PASSWORD', '');
    vi.stubEnv('AUTH_OIDC_ISSUER', '');
    vi.stubEnv('AUTH_OIDC_CLIENT_ID', '');
    vi.stubEnv('NODE_ENV', 'test');
    expect(await getCurrentSessionUser()).toBeNull();
    expect(await isRequestAuthenticated()).toBe(true);

    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AUTH_OIDC_ISSUER', 'https://idp.example.com');
    vi.stubEnv('AUTH_OIDC_CLIENT_ID', 'cid');
    vi.stubEnv('AUTH_SESSION_SECRET', '');
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', '');
    vi.stubEnv('SCHEDULE_SECRET', '');
    expect(await isRequestAuthenticated()).toBe(false);

    // ES384 + JWKS empty/500/retry-on-missing-kid + invalid sig + future iat
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-384' });
    const jwk = { ...(publicKey.export({ format: 'jwk' }) as Record<string, unknown>), kid: 'ec1', use: 'sig' };
    const nowSec = Math.floor(Date.now() / 1000);
    const makeEcJwt = (payload: Record<string, unknown>, kid = 'ec1') => {
      const h = Buffer.from(JSON.stringify({ alg: 'ES384', kid })).toString('base64url');
      const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
      const sig = crypto.sign('sha384', Buffer.from(`${h}.${p}`), { key: privateKey, dsaEncoding: 'ieee-p1363' });
      return `${h}.${p}.${sig.toString('base64url')}`;
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    fetchSpy.mockResolvedValueOnce(new Response('err', { status: 500 }));
    await expect(
      verifyIdTokenJwt({
        idToken: makeEcJwt({ iss: 'https://idp.example.com', aud: 'cid', sub: 'u', exp: nowSec + 60, nonce: 'n' }),
        expectedIssuer: 'https://idp.example.com',
        expectedAudience: 'cid',
        expectedNonce: 'n',
        jwksUri: 'https://jwks-err.example.com/jwks',
      })
    ).rejects.toThrow(/JWKS/i);

    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ keys: [] }), { status: 200 }));
    await expect(
      verifyIdTokenJwt({
        idToken: makeEcJwt({ iss: 'https://idp.example.com', aud: 'cid', sub: 'u', exp: nowSec + 60, nonce: 'n' }),
        expectedIssuer: 'https://idp.example.com',
        expectedAudience: 'cid',
        expectedNonce: 'n',
        jwksUri: 'https://jwks-empty.example.com/jwks',
      })
    ).rejects.toThrow(/vide/i);

    fetchSpy
      .mockResolvedValueOnce(new Response(JSON.stringify({ keys: [{ ...jwk, kid: 'old' }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ keys: [jwk] }), { status: 200 }));
    const claims = await verifyIdTokenJwt({
      idToken: makeEcJwt({ iss: 'https://idp.example.com', aud: 'cid', sub: 'u', exp: nowSec + 60, iat: nowSec, nonce: 'n' }, 'ec1'),
      expectedIssuer: 'https://idp.example.com',
      expectedAudience: 'cid',
      expectedNonce: 'n',
      jwksUri: 'https://jwks-rot.example.com/jwks',
      nowSec,
    });
    expect(claims.sub).toBe('u');

    await expect(
      verifyIdTokenJwt({
        idToken: makeEcJwt({ iss: 'https://idp.example.com', aud: 'cid', sub: 'u', exp: nowSec + 9999, iat: nowSec + 9000, nonce: 'n' }, 'ec1'),
        expectedIssuer: 'https://idp.example.com',
        expectedAudience: 'cid',
        expectedNonce: 'n',
        jwksUri: 'https://jwks-rot.example.com/jwks',
        nowSec,
      })
    ).rejects.toThrow(/iat/i);

    await expect(
      exchangeOidcCodeAndVerify({ code: 'c', codeVerifier: 'v', redirectUri: 'https://a/cb', expectedNonce: 'n' })
    ).rejects.toThrow();
  });

  it('covers auth-oidc.ts discovery, JWKS errors, PS256, userinfo fallback & allow-list policies', async () => {
    await expect(discoverOidcProvider('invalid-issuer')).rejects.toThrow(/invalide/i);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('err', { status: 500 }));
    await expect(discoverOidcProvider('https://idp.example.com')).rejects.toThrow(/500/);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ issuer: 'https://idp.example.com' }), { status: 200 })
    );
    await expect(discoverOidcProvider('https://idp.example.com')).rejects.toThrow(/incomplet/i);

    // Full RSA PS256 + userinfo fallback test
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...(publicKey.export({ format: 'jwk' }) as Record<string, unknown>), kid: 'k1', use: 'sig' };
    const nowSec = Math.floor(Date.now() / 1000);

    const idTokenPs256 = signJwtRsa(
      { alg: 'PS256', kid: 'k1' },
      {
        iss: 'https://idp.example.com',
        aud: ['cid-1'],
        sub: 'user-ps256',
        exp: nowSec + 300,
        iat: nowSec,
        nonce: 'nonce-ok',
      },
      privateKey,
      'RSA-SHA256',
      true
    );

    vi.stubEnv('AUTH_OIDC_ISSUER', 'https://idp.example.com');
    vi.stubEnv('AUTH_OIDC_CLIENT_ID', 'cid-1');
    vi.stubEnv('AUTH_OIDC_CLIENT_SECRET', 'csec-1');

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/.well-known/openid-configuration')) {
        return new Response(
          JSON.stringify({
            issuer: 'https://idp.example.com',
            authorization_endpoint: 'https://idp.example.com/auth',
            token_endpoint: 'https://idp.example.com/token',
            jwks_uri: 'https://idp.example.com/jwks',
            userinfo_endpoint: 'https://idp.example.com/userinfo',
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/token')) {
        return new Response(
          JSON.stringify({ id_token: idTokenPs256, access_token: 'acc-123' }),
          { status: 200 }
        );
      }
      if (url.endsWith('/jwks')) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      if (url.endsWith('/userinfo')) {
        return new Response(
          JSON.stringify({ email: 'Alice@Example.com', email_verified: true, name: 'Alice' }),
          { status: 200 }
        );
      }
      return new Response('not found', { status: 404 });
    });

    const verified = await exchangeOidcCodeAndVerify({
      code: 'code-1',
      codeVerifier: 'verifier-1',
      redirectUri: 'https://app.example.com/api/auth/oidc/callback',
      expectedNonce: 'nonce-ok',
    });
    expect(verified.email).toBe('alice@example.com');
    expect(verified.name).toBe('Alice');

    // Negative JWT checks
    await expect(
      verifyIdTokenJwt({
        idToken: 'bad.token',
        expectedIssuer: 'https://idp.example.com',
        expectedAudience: 'cid-1',
        expectedNonce: 'nonce-ok',
        jwksUri: 'https://idp.example.com/jwks',
      })
    ).rejects.toThrow(/malform/i);

    const unsupportedAlg = `${Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url')}.${Buffer.from('{}').toString('base64url')}.sig`;
    await expect(
      verifyIdTokenJwt({
        idToken: unsupportedAlg,
        expectedIssuer: 'https://idp.example.com',
        expectedAudience: 'cid-1',
        expectedNonce: 'nonce-ok',
        jwksUri: 'https://idp.example.com/jwks',
      })
    ).rejects.toThrow(/non support/i);

    await expect(
      verifyIdTokenJwt({
        idToken: idTokenPs256,
        expectedIssuer: 'https://wrong.example.com',
        expectedAudience: 'cid-1',
        expectedNonce: 'nonce-ok',
        jwksUri: 'https://idp.example.com/jwks',
      })
    ).rejects.toThrow(/iss/i);

    await expect(
      verifyIdTokenJwt({
        idToken: idTokenPs256,
        expectedIssuer: 'https://idp.example.com',
        expectedAudience: 'wrong-aud',
        expectedNonce: 'nonce-ok',
        jwksUri: 'https://idp.example.com/jwks',
      })
    ).rejects.toThrow(/aud/i);

    await expect(
      verifyIdTokenJwt({
        idToken: idTokenPs256,
        expectedIssuer: 'https://idp.example.com',
        expectedAudience: 'cid-1',
        expectedNonce: 'wrong-nonce',
        jwksUri: 'https://idp.example.com/jwks',
      })
    ).rejects.toThrow(/nonce/i);

    await expect(
      verifyIdTokenJwt({
        idToken: idTokenPs256,
        expectedIssuer: 'https://idp.example.com',
        expectedAudience: 'cid-1',
        expectedNonce: 'nonce-ok',
        jwksUri: 'https://idp.example.com/jwks',
        nowSec: nowSec + 10_000,
      })
    ).rejects.toThrow(/expir/i);

    fetchMock.mockRestore();

    // Authorization policies
    vi.stubEnv('AUTH_ALLOWED_DOMAINS', 'example.com');
    vi.stubEnv('AUTH_ALLOWED_EMAILS', '');
    vi.stubEnv('AUTH_ALLOW_ANY_AUTHENTICATED', 'false');
    const cfg = getOidcConfig();
    expect(authorizeOidcIdentity({ sub: '1', email: 'u@example.com', emailVerified: true }, cfg)).toEqual({ allowed: true });
    expect(authorizeOidcIdentity({ sub: '1', email: 'u@example.com', emailVerified: false }, cfg)).toEqual({
      allowed: false,
      reason: 'oidc_unauthorized',
    });
    expect(authorizeOidcIdentity({ sub: '1', email: 'u@other.com', emailVerified: true }, cfg)).toEqual({
      allowed: false,
      reason: 'oidc_unauthorized',
    });

    vi.stubEnv('AUTH_ALLOWED_DOMAINS', '');
    vi.stubEnv('AUTH_ALLOW_ANY_AUTHENTICATED', 'true');
    expect(authorizeOidcIdentity({ sub: '1', emailVerified: false }, getOidcConfig())).toEqual({ allowed: true });

    vi.stubEnv('AUTH_ALLOW_ANY_AUTHENTICATED', 'false');
    vi.stubEnv('NODE_ENV', 'production');
    expect(authorizeOidcIdentity({ sub: '1', emailVerified: false }, getOidcConfig())).toEqual({
      allowed: false,
      reason: 'oidc_config',
    });

    // Sanitize returnTo, OIDC HMAC sign/verify & missing signing secret in production
    expect(sanitizeReturnTo(null)).toBe('/');
    expect(sanitizeReturnTo('https://evil.example.com')).toBe('/');
    expect(sanitizeReturnTo('//evil.example.com')).toBe('/');
    expect(sanitizeReturnTo('/\\evil')).toBe('/');
    expect(sanitizeReturnTo('/?tab=energy')).toBe('/?tab=energy');

    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('AUTH_OIDC_ISSUER', 'https://accounts.google.com');
    vi.stubEnv('AUTH_OIDC_PROVIDER_NAME', '');
    expect(getOidcConfig().providerName).toBe('Google');

    const loginState = signOidcLoginState({ nonce: 'nonce-123456', returnTo: '/?tab=climate' });
    expect(verifyOidcLoginState(loginState)?.nonce).toBe('nonce-123456');
    expect(verifyOidcLoginState('invalid')).toBeNull();
    expect(verifyOidcLoginState('a.b')).toBeNull();
    const txToken = signOidcTransaction({
      nonce: 'nonce-123456',
      oidcNonce: 'oidc-nonce-123456',
      codeVerifier: 'verifier-123456',
      redirectUri: 'https://app/cb',
      returnTo: '/',
    });
    expect(verifyOidcTransaction(txToken)?.nonce).toBe('nonce-123456');
    expect(verifyOidcTransaction(null)).toBeNull();
    expect(verifyOidcTransaction(loginState)).toBeNull();

    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AUTH_SESSION_SECRET', '');
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', '');
    vi.stubEnv('APP_PASSWORD', '');
    vi.stubEnv('SCHEDULE_SECRET', '');
    vi.stubEnv('TUYA_ACCESS_SECRET', '');
    expect(() =>
      signOidcLoginState({ nonce: 'nonce-123456', returnTo: '/' })
    ).toThrow(/secret/i);
  });

  it('covers validation branches across /api/rooms, /api/devices, /api/devices/links, and /api/tariffs', async () => {
    makeAuthCookie();

    // /api/rooms validation branches
    expect((await roomsPost(new Request('https://x/api/rooms', { method: 'POST', body: JSON.stringify({ name: 'R', targetHumidityMin: 120 }) }))).status).toBe(400);
    expect((await roomsPost(new Request('https://x/api/rooms', { method: 'POST', body: JSON.stringify({ name: 'R', targetHumidityMax: -5 }) }))).status).toBe(400);
    expect((await roomsPost(new Request('https://x/api/rooms', { method: 'POST', body: JSON.stringify({ name: 'R', targetHumidityMin: 70, targetHumidityMax: 40 }) }))).status).toBe(400);
    expect((await roomsPost(new Request('https://x/api/rooms', { method: 'POST', body: JSON.stringify({ name: 'R', targetTempMin: 'bad' }) }))).status).toBe(400);
    expect((await roomsPost(new Request('https://x/api/rooms', { method: 'POST', body: JSON.stringify({ name: 'R', icon: 'x'.repeat(50) }) }))).status).toBe(400);
    expect((await roomsPost(new Request('https://x/api/rooms', { method: 'POST', body: JSON.stringify({ name: 'R', color: 'x'.repeat(40) }) }))).status).toBe(400);

    const createdRoom = await createRoom({ name: 'Temp Api Room' });
    expect((await roomsPatch(new Request('https://x/api/rooms', { method: 'PATCH', body: JSON.stringify({ id: 0 }) }))).status).toBe(400);
    expect((await roomsPatch(new Request('https://x/api/rooms', { method: 'PATCH', body: JSON.stringify({ id: createdRoom.id }) }))).status).toBe(400);
    expect((await roomsPatch(new Request('https://x/api/rooms', { method: 'PATCH', body: JSON.stringify({ id: createdRoom.id, icon: '' }) }))).status).toBe(400);
    expect((await roomsPatch(new Request('https://x/api/rooms', { method: 'PATCH', body: JSON.stringify({ id: createdRoom.id, color: '' }) }))).status).toBe(400);
    expect((await roomsPatch(new Request('https://x/api/rooms', { method: 'PATCH', body: JSON.stringify({ id: createdRoom.id, targetTempMin: 'bad' }) }))).status).toBe(400);
    expect((await roomsPatch(new Request('https://x/api/rooms', { method: 'PATCH', body: JSON.stringify({ id: 999999, name: 'Ghost' }) }))).status).toBe(404);
    expect((await roomsDelete(new Request('https://x/api/rooms?id=bad', { method: 'DELETE' }))).status).toBe(400);
    expect((await roomsDelete(new Request(`https://x/api/rooms?id=${createdRoom.id}`, { method: 'DELETE' }))).status).toBe(200);

    // /api/devices validation branches
    expect((await devicesPost(new Request('https://x/api/devices', { method: 'POST', body: JSON.stringify({ name: '' }) }))).status).toBe(400);
    expect((await devicesPost(new Request('https://x/api/devices', { method: 'POST', body: JSON.stringify({ name: 'Sanitized IP', ipAddress: 'not-an-ip' }) }))).status).toBe(201);
    expect((await devicesPost(new Request('https://x/api/devices', { method: 'POST', body: JSON.stringify({ name: 'Sanitized MAC', macAddress: 'zzzz' }) }))).status).toBe(201);
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: JSON.stringify({ id: '' }) }))).status).toBe(400);
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: JSON.stringify({ id: 'missing-id', customName: 'X' }) }))).status).toBe(404);
    expect((await devicesDelete(new Request('https://x/api/devices', { method: 'DELETE' }))).status).toBe(400);

    // /api/devices/links validation & bulk actions
    expect((await linksPost(new Request('https://x/api/devices/links', { method: 'POST', body: JSON.stringify({ action: 'unknown' }) }))).status).toBe(400);
    expect((await linksPost(new Request('https://x/api/devices/links', { method: 'POST', body: JSON.stringify({ action: 'toggle_system' }) }))).status).toBe(400);
    expect((await linksPost(new Request('https://x/api/devices/links', { method: 'POST', body: JSON.stringify({ action: 'bulk_toggle_system', deviceIds: [] }) }))).status).toBe(400);
    expect((await linksPost(new Request('https://x/api/devices/links', { method: 'POST', body: JSON.stringify({ action: 'merge' }) }))).status).toBe(400);
    expect((await linksPost(new Request('https://x/api/devices/links', { method: 'POST', body: JSON.stringify({ action: 'bulk_merge', pairs: [] }) }))).status).toBe(400);
    expect((await linksDelete(new Request('https://x/api/devices/links?deviceId=only', { method: 'DELETE' }))).status).toBe(400);

    const d1 = await createManualDevice({ name: 'Link A', primaryVendor: 'tuya', category: 'power' });
    const d2 = await createManualDevice({ name: 'Link B', primaryVendor: 'somfy', category: 'power' });
    expect((await linksPost(new Request('https://x/api/devices/links', {
      method: 'POST',
      body: JSON.stringify({ action: 'bulk_toggle_system', deviceIds: [d1.id], vendor: 'kasa', enabled: true }),
    }))).status).toBe(200);
    expect((await linksPost(new Request('https://x/api/devices/links', {
      method: 'POST',
      body: JSON.stringify({ action: 'bulk_merge', pairs: [{ targetDeviceId: d1.id, sourceDeviceId: d2.id }] }),
    }))).status).toBe(200);
    expect((await devicesDelete(new Request(`https://x/api/devices?id=${d1.id}`, { method: 'DELETE' }))).status).toBe(200);

    // Direct device-links-service demo edge cases (notFound, skippedPrimary, alreadySet, disable)
    const dt1 = await createManualDevice({ name: 'Toggle 1', primaryVendor: 'tuya', category: 'power' });
    const dt2 = await createManualDevice({ name: 'Toggle 2', primaryVendor: 'kasa', category: 'power' });
    const resAdd = await bulkToggleDeviceSystemTag({
      deviceIds: [dt1.id, 'missing-dev'],
      vendor: 'kasa',
      enabled: true,
    });
    expect(resAdd.updatedCount).toBe(1);
    expect(resAdd.notFoundCount).toBe(1);
    const resAlready = await bulkToggleDeviceSystemTag({
      deviceIds: [dt1.id],
      vendor: 'kasa',
      enabled: true,
    });
    expect(resAlready.alreadySetCount).toBe(1);
    const resRem = await bulkToggleDeviceSystemTag({
      deviceIds: [dt1.id, dt2.id, 'missing-dev'],
      vendor: 'kasa',
      enabled: false,
    });
    expect(resRem.updatedCount).toBe(1);
    expect(resRem.skippedPrimaryCount).toBe(1);
    const resRemAgain = await bulkToggleDeviceSystemTag({
      deviceIds: [dt1.id],
      vendor: 'kasa',
      enabled: false,
    });
    expect(resRemAgain.alreadySetCount).toBe(1);
    const resMergeSkip = await bulkMergeDevices({
      pairs: [
        { targetDeviceId: dt1.id, sourceDeviceId: dt1.id },
        { targetDeviceId: 'missing', sourceDeviceId: dt2.id },
      ],
    });
    expect(resMergeSkip.mergedCount).toBe(0);

    // /api/tariffs validation branches
    expect((await tariffsPost(new Request('https://x/api/tariffs', { method: 'POST', body: JSON.stringify({ label: '', startDate: '2026-01-01', mode: 'BASE' }) }))).status).toBe(400);
    expect((await tariffsPost(new Request('https://x/api/tariffs', { method: 'POST', body: JSON.stringify({ label: 'T', startDate: '2026-01-01', endDate: '2025-12-01', mode: 'BASE', baseRateEur: 0.2 }) }))).status).toBe(201);
    expect((await tariffsPost(new Request('https://x/api/tariffs', { method: 'POST', body: JSON.stringify({ label: 'T', startDate: '2026-01-01', mode: 'HP_HC', hpRateEur: -1, hcRateEur: 0.1 }) }))).status).toBe(400);
    expect((await tariffsPost(new Request('https://x/api/tariffs', { method: 'POST', body: JSON.stringify({ label: 'T', startDate: '2026-01-01', mode: 'BASE', baseRateEur: 0.2, contributions: [{ id: 'c1', name: 'Bad', kind: 'invalid', amountHtEur: 0.1, vatRatePct: 20 }] }) }))).status).toBe(400);
    expect((await tariffsPatch(new Request('https://x/api/tariffs', { method: 'PATCH', body: JSON.stringify({ id: -1 }) }))).status).toBe(400);
    expect((await tariffsPatch(new Request('https://x/api/tariffs', { method: 'PATCH', body: JSON.stringify({ id: 999999, label: 'Ghost' }) }))).status).toBe(200);
    expect((await tariffsPatch(new Request('https://x/api/tariffs', { method: 'PATCH', body: JSON.stringify({ id: 1, label: '' }) }))).status).toBe(400);
    expect((await tariffsPatch(new Request('https://x/api/tariffs', { method: 'PATCH', body: JSON.stringify({ id: 1, startDate: 'bad' }) }))).status).toBe(400);
    expect((await tariffsPatch(new Request('https://x/api/tariffs', { method: 'PATCH', body: JSON.stringify({ id: 1, endDate: 'bad' }) }))).status).toBe(400);
    expect((await tariffsPatch(new Request('https://x/api/tariffs', { method: 'PATCH', body: JSON.stringify({ id: 1, mode: 'INVALID' }) }))).status).toBe(400);
    expect((await tariffsPatch(new Request('https://x/api/tariffs', { method: 'PATCH', body: JSON.stringify({ id: 1, baseRateEur: -1 }) }))).status).toBe(400);
    expect((await tariffsPatch(new Request('https://x/api/tariffs', { method: 'PATCH', body: JSON.stringify({ id: 1, hpRateEur: -1 }) }))).status).toBe(400);
    expect((await tariffsPatch(new Request('https://x/api/tariffs', { method: 'PATCH', body: JSON.stringify({ id: 1, hcRateEur: -1 }) }))).status).toBe(400);
    expect((await tariffsPatch(new Request('https://x/api/tariffs', { method: 'PATCH', body: JSON.stringify({ id: 1, monthlySubscriptionEur: -1 }) }))).status).toBe(400);
    expect((await tariffsPatch(new Request('https://x/api/tariffs', { method: 'PATCH', body: JSON.stringify({ id: 1, vatRatePct: -1 }) }))).status).toBe(400);
    expect((await tariffsPatch(new Request('https://x/api/tariffs', { method: 'PATCH', body: JSON.stringify({ id: 1, subscriptionVatRatePct: 200 }) }))).status).toBe(400);
    expect((await tariffsPatch(new Request('https://x/api/tariffs', { method: 'PATCH', body: JSON.stringify({ id: 1, exciseRateEur: -1 }) }))).status).toBe(400);
    expect((await tariffsPatch(new Request('https://x/api/tariffs', { method: 'PATCH', body: JSON.stringify({ id: 1, hcSlots: 'bad' }) }))).status).toBe(400);
    expect((await tariffsPatch(new Request('https://x/api/tariffs', { method: 'PATCH', body: JSON.stringify({ id: 1, contributions: 'bad' }) }))).status).toBe(400);
    expect((await tariffsPatch(new Request('https://x/api/tariffs', { method: 'PATCH', body: JSON.stringify({ id: 1, label: 'Updated', endDate: '', mode: 'BASE', baseRateEur: 0.2 }) }))).status).toBe(200);
    expect((await tariffsPost(new Request('https://x/api/tariffs', {
      method: 'POST',
      body: JSON.stringify({
        label: 'Tempo Test',
        startDate: '2026-01-01',
        mode: 'TEMPO',
        tempoConfig: {
          blueHpEur: 0.16,
          blueHcEur: 0.13,
          whiteHpEur: 0.19,
          whiteHcEur: 0.15,
          redHpEur: 0.75,
          redHcEur: 0.16,
        },
      }),
    }))).status).toBe(400);
    expect((await tariffsDelete(new Request('https://x/api/tariffs?id=bad', { method: 'DELETE' }))).status).toBe(400);

    // Additional /api/devices bounds & PATCH validation
    expect((await devicesPost(new Request('https://x/api/devices', { method: 'POST', body: JSON.stringify({ name: 'x'.repeat(130) }) }))).status).toBe(400);
    expect((await devicesPost(new Request('https://x/api/devices', { method: 'POST', body: JSON.stringify({ name: 'Ok', customName: 'x'.repeat(130) }) }))).status).toBe(400);
    expect((await devicesPost(new Request('https://x/api/devices', { method: 'POST', body: JSON.stringify({ name: 'Ok', productName: 'x'.repeat(130) }) }))).status).toBe(400);
    expect((await devicesPost(new Request('https://x/api/devices', { method: 'POST', body: JSON.stringify({ name: 'Ok', ipAddress: 'x'.repeat(70) }) }))).status).toBe(400);
    expect((await devicesPost(new Request('https://x/api/devices', { method: 'POST', body: JSON.stringify({ name: 'Ok', macAddress: 'x'.repeat(40) }) }))).status).toBe(400);
    expect((await devicesPost(new Request('https://x/api/devices', { method: 'POST', body: JSON.stringify({ name: 'Ok', roomId: -5 }) }))).status).toBe(400);
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: 'null' }))).status).toBe(400);
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: JSON.stringify({ id: 'd', name: '' }) }))).status).toBe(400);
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: JSON.stringify({ id: 'd', customName: 123 }) }))).status).toBe(400);
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: JSON.stringify({ id: 'd', productName: 123 }) }))).status).toBe(400);
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: JSON.stringify({ id: 'd', ipAddress: 123 }) }))).status).toBe(400);
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: JSON.stringify({ id: 'd', macAddress: 123 }) }))).status).toBe(400);
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: JSON.stringify({ id: 'd', roomId: -2 }) }))).status).toBe(400);
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: JSON.stringify({ id: 'd', energyMode: 'bad' }) }))).status).toBe(400);
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: JSON.stringify({ id: 'd', category: 'bad' }) }))).status).toBe(400);
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: JSON.stringify({ id: 'd', isOnline: 'yes' }) }))).status).toBe(400);
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: JSON.stringify({ id: 'd', isMonitored: 'yes' }) }))).status).toBe(400);
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: JSON.stringify({ id: 'd', ignoreOfflineAlert: 'yes' }) }))).status).toBe(400);
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: JSON.stringify({ id: 'd', invertCoverBadge: 'yes' }) }))).status).toBe(400);
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: JSON.stringify({ id: 'd', excludeFromTotals: 'yes' }) }))).status).toBe(400);
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: JSON.stringify({ id: 'd', dpConfig: 'bad' }) }))).status).toBe(400);
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: JSON.stringify({ id: 'd', primaryVendor: 'unknown_vendor' }) }))).status).toBe(400);
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: JSON.stringify({ id: 'd', systems: 'bad' }) }))).status).toBe(400);
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: JSON.stringify({ id: 'd', invertCoverBadge: true, ignoreOfflineAlert: true }) }))).status).toBe(404);
    expect((await devicesDelete(new Request('https://x/api/devices', { method: 'DELETE', body: JSON.stringify({ ids: [] }) }))).status).toBe(400);
    expect((await devicesDelete(new Request('https://x/api/devices', { method: 'DELETE', body: JSON.stringify({ ids: ['missing-1'] }) }))).status).toBe(404);
    expect((await devicesDelete(new Request(`https://x/api/devices?id=${'x'.repeat(170)}`, { method: 'DELETE' }))).status).toBe(400);
    expect((await devicesDelete(new Request('https://x/api/devices?id=missing-1', { method: 'DELETE' }))).status).toBe(404);

    // Additional /api/tariffs PATCH valid/invalid branches
    expect((await tariffsPatch(new Request('https://x/api/tariffs', { method: 'PATCH', body: JSON.stringify({ id: 1, tempoConfig: { bad: true } }) }))).status).toBe(400);
    expect((await tariffsPatch(new Request('https://x/api/tariffs', { method: 'PATCH', body: JSON.stringify({ id: 1, tempoConfig: null, hpRateEur: 0.25, hcRateEur: 0.15, monthlySubscriptionEur: 12, vatRatePct: 20, subscriptionVatRatePct: 5.5, exciseRateEur: 0.02, hcSlots: [{ start: '22:00', end: '06:00' }], contributions: [] }) }))).status).toBe(200);
    expect((await tariffsPatch(new Request('https://x/api/tariffs', { method: 'PATCH', body: JSON.stringify({ id: 1, endDate: '2026-12-31' }) }))).status).toBe(200);
    expect((await tariffsDelete(new Request('https://x/api/tariffs?id=999999', { method: 'DELETE' }))).status).toBe(200);

    // Additional auth-oidc config & JWT alg branches
    vi.stubEnv('AUTH_OIDC_ISSUER', 'http://localhost:8080/realms/home');
    vi.stubEnv('AUTH_OIDC_CLIENT_ID', 'cid-local');
    vi.stubEnv('AUTH_OIDC_PROVIDER_NAME', '');
    expect(getOidcConfig().configured).toBe(true);
    vi.stubEnv('AUTH_OIDC_ISSUER', 'http://insecure.example.com');
    expect(getOidcConfig().configured).toBe(false);
    vi.stubEnv('AUTH_OIDC_ISSUER', 'not-a-valid-url');
    expect(getOidcConfig().configured).toBe(false);
    vi.stubEnv('AUTH_OIDC_ISSUER', 'https://accounts.google.com');
    expect(getOidcConfig().providerName).toBe('Google');

    const badAlg = Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url');
    const emptyPay = Buffer.from(JSON.stringify({})).toString('base64url');
    await expect(
      verifyIdTokenJwt({
        idToken: `${badAlg}.${emptyPay}.sig`,
        expectedIssuer: 'https://idp.example.com',
        expectedAudience: 'cid',
        expectedNonce: 'n',
        jwksUri: 'https://idp.example.com/jwks',
      })
    ).rejects.toThrow(/non support/i);
    const noAlg = Buffer.from(JSON.stringify({})).toString('base64url');
    await expect(
      verifyIdTokenJwt({
        idToken: `${noAlg}.${emptyPay}.sig`,
        expectedIssuer: 'https://idp.example.com',
        expectedAudience: 'cid',
        expectedNonce: 'n',
        jwksUri: 'https://idp.example.com/jwks',
      })
    ).rejects.toThrow(/invalide/i);
  });

  it('covers remaining validation and error paths in rooms, links, oidc callback, daikin exchange & backup import routes', async () => {
    makeAuthCookie();
    // /api/rooms PATCH/DELETE branches
    expect((await roomsPatch(new Request('https://x/api/rooms', { method: 'PATCH', body: JSON.stringify({ id: 999999, name: 'Ghost' }) }))).status).toBe(404);
    expect((await roomsPatch(new Request('https://x/api/rooms', { method: 'PATCH', body: JSON.stringify({ id: 1, name: '' }) }))).status).toBe(400);
    expect((await roomsPatch(new Request('https://x/api/rooms', { method: 'PATCH', body: JSON.stringify({ id: 1, targetTempMin: 'bad' }) }))).status).toBe(400);
    expect((await roomsPatch(new Request('https://x/api/rooms', { method: 'PATCH', body: JSON.stringify({ id: 1, targetTempMin: 25, targetTempMax: 18 }) }))).status).toBe(400);
    expect((await roomsDelete(new Request('https://x/api/rooms?id=bad', { method: 'DELETE' }))).status).toBe(400);

    // /api/devices/links 404 / error branches
    expect((await linksPost(new Request('https://x/api/devices/links', { method: 'POST', body: JSON.stringify({ action: 'toggle_system', deviceId: 'missing-id', vendor: 'kasa', enabled: true }) }))).status).toBe(404);
    expect((await linksPost(new Request('https://x/api/devices/links', { method: 'POST', body: JSON.stringify({ action: 'merge', targetDeviceId: 'missing-a', sourceDeviceId: 'missing-b' }) }))).status).toBe(404);
    expect((await linksPost(new Request('https://x/api/devices/links', { method: 'POST', body: JSON.stringify({ action: 'unknown' }) }))).status).toBe(400);
    expect((await linksDelete(new Request('https://x/api/devices/links?deviceId=missing-id&vendor=kasa', { method: 'DELETE' }))).status).toBe(404);

    // /api/auth/oidc/callback error redirects
    const oidcErr = await oidcCallbackGet(new Request('https://app.example.com/api/auth/oidc/callback?error=access_denied'));
    expect(oidcErr.status).toBe(307);
    expect(oidcErr.headers.get('location')).toContain('error=oidc_denied');
    vi.stubEnv('AUTH_OIDC_ISSUER', '');
    vi.stubEnv('AUTH_OIDC_CLIENT_ID', '');
    const oidcCfgErr = await oidcCallbackGet(new Request('https://app.example.com/api/auth/oidc/callback?code=c&state=s'));
    expect(oidcCfgErr.headers.get('location')).toContain('error=oidc_config');
    vi.stubEnv('AUTH_OIDC_ISSUER', 'https://idp.example.com');
    vi.stubEnv('AUTH_OIDC_CLIENT_ID', 'cid-1');
    const oidcMissingParams = await oidcCallbackGet(new Request('https://app.example.com/api/auth/oidc/callback'));
    expect(oidcMissingParams.headers.get('location')).toContain('error=oidc_csrf');

    // /api/vendors/daikin/oauth/exchange validation branches
    vi.stubEnv('DAIKIN_CLIENT_ID', 'dk-id');
    vi.stubEnv('DAIKIN_CLIENT_SECRET', 'dk-sec');
    expect((await daikinExchangePost(new Request('https://app.example.com/api/vendors/daikin/oauth/exchange', {
      method: 'POST',
      body: JSON.stringify({ input: 'https://app.example.com/cb?code=abc', redirectUri: 'https://evil.example.com/cb' }),
    }))).status).toBe(400);
    expect((await daikinExchangePost(new Request('https://app.example.com/api/vendors/daikin/oauth/exchange', {
      method: 'POST',
      body: JSON.stringify({ input: 'https://app.example.com/cb?code=abc', redirectUri: 'not-a-url' }),
    }))).status).toBe(400);
    expect((await daikinExchangePost(new Request('https://app.example.com/api/vendors/daikin/oauth/exchange', {
      method: 'POST',
      body: JSON.stringify({ input: '' }),
    }))).status).toBe(400);

    // /api/backup/import dryRun + invalid buffer error
    const exported = await exportBackupArchive({
      metricsRange: 'none',
      includeEncryptedSessions: false,
    });
    const dryForm = new FormData();
    dryForm.append('file', new File([new Uint8Array(exported.buffer)], 'backup.json.gz', { type: 'application/gzip' }));
    dryForm.append('dryRun', 'true');
    const dryRes = await backupImportPost(new Request('https://app.example.com/api/backup/import', { method: 'POST', body: dryForm }));
    expect(dryRes.status).toBe(200);

    const badForm = new FormData();
    badForm.append('file', new File([Buffer.from('not-gzip')], 'bad.gz', { type: 'application/gzip' }));
    const badRes = await backupImportPost(new Request('https://app.example.com/api/backup/import', { method: 'POST', body: badForm }));
    expect(badRes.status).toBe(400);

    // Extra coverage to lock >= 95.1%: RS384/RS512/ES512 alg dispatch, xiaomi auth error routes, devices/tariffs branches, kasa no-token/500
    const jwksFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/jwks')) {
        return new Response(JSON.stringify({ keys: [] }), { status: 200 });
      }
      if (url.includes('tplinkcloud.com')) {
        return new Response(JSON.stringify({ error_code: 0, result: {} }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });
    for (const alg of ['RS384', 'RS512', 'ES512']) {
      const hdr = Buffer.from(JSON.stringify({ alg, kid: 'missing' })).toString('base64url');
      const pay = Buffer.from(JSON.stringify({ iss: 'https://idp.example.com' })).toString('base64url');
      await expect(
        verifyIdTokenJwt({
          idToken: `${hdr}.${pay}.sig`,
          expectedIssuer: 'https://idp.example.com',
          expectedAudience: 'cid',
          expectedNonce: 'n',
          jwksUri: 'https://idp.example.com/jwks',
        })
      ).rejects.toThrow(/JWKS/i);
    }
    expect((await devicesPatch(new Request('https://x/api/devices', { method: 'PATCH', body: JSON.stringify({ id: 'missing-id', roomId: '' }) }))).status).toBe(404);
    expect((await tariffsPatch(new Request('https://x/api/tariffs', { method: 'PATCH', body: 'null' }))).status).toBe(400);
    expect((await xiaomiLoginPost(new Request('https://x/api/vendors/xiaomi/auth/login', { method: 'POST', body: JSON.stringify({}) }))).status).toBe(400);
    expect((await xiaomiQrPollPost(new Request('https://x/api/vendors/xiaomi/auth/qr/poll', { method: 'POST', body: JSON.stringify({ qrStateToken: 'invalid-token' }) }))).status).toBe(200);
    await expect(
      kasaCloudLogin({
        email: 'a@b.c',
        password: 'pw',
        region: 'eu',
        cloudUrl: 'https://eu-wap.tplinkcloud.com',
        explicitCloudUrl: true,
        terminalUuid: '00000000-0000-4000-8000-000000000000',
        configured: true,
      })
    ).rejects.toThrow(/Impossible de se connecter/i);
    jwksFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error_code: 0 }), { status: 500 })
    );
    await expect(
      kasaCloudLogin({
        email: 'a@b.c',
        password: 'pw',
        region: 'eu',
        cloudUrl: 'https://eu-wap.tplinkcloud.com',
        explicitCloudUrl: true,
        terminalUuid: '00000000-0000-4000-8000-000000000000',
        configured: true,
      })
    ).rejects.toThrow(/HTTP 500/i);
  });
});
