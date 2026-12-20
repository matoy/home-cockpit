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
  isAnyAuthConfigured,
  isOidcConfigured,
  parseSessionToken,
} from '@/lib/auth';
import { OIDC_TX_COOKIE_NAME } from '@/lib/auth-constants';
import {
  authorizeOidcIdentity,
  clearOidcCaches,
  discoverOidcProvider,
  exchangeOidcCodeAndVerify,
  generatePkcePair,
  getOidcConfig,
  sanitizeReturnTo,
  signOidcLoginState,
  signOidcTransaction,
  verifyIdTokenJwt,
  verifyOidcLoginState,
  verifyOidcTransaction,
} from '@/lib/auth-oidc';
import { GET as providersGet } from '@/app/api/auth/providers/route';
import { GET as oidcCallbackGet } from '@/app/api/auth/oidc/callback/route';
import { GET as oidcStartGet } from '@/app/api/auth/oidc/start/route';

function signJwt(params: {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  privateKey: crypto.KeyObject;
  alg: 'RS256' | 'ES256';
}): string {
  const h = Buffer.from(JSON.stringify(params.header), 'utf8').toString('base64url');
  const p = Buffer.from(JSON.stringify(params.payload), 'utf8').toString('base64url');
  const signingInput = Buffer.from(`${h}.${p}`, 'utf8');

  const sig =
    params.alg === 'ES256'
      ? crypto.sign('SHA256', signingInput, { key: params.privateKey, dsaEncoding: 'ieee-p1363' })
      : crypto.sign('RSA-SHA256', signingInput, params.privateKey);

  return `${h}.${p}.${sig.toString('base64url')}`;
}

describe('security/oidc IdP authentication & v3 sessions', () => {
  beforeEach(() => {
    mockCookiesMap.clear();
    clearOidcCaches();
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('APP_PASSWORD', '');
    vi.stubEnv('SCHEDULE_SECRET', '');
    vi.stubEnv('AUTH_SESSION_SECRET', 'super-oidc-session-secret-0123456789');
    vi.stubEnv('AUTH_OIDC_ISSUER', 'https://accounts.google.com');
    vi.stubEnv('AUTH_OIDC_CLIENT_ID', 'google-client-id.apps.googleusercontent.com');
    vi.stubEnv('AUTH_OIDC_CLIENT_SECRET', 'google-client-secret');
    vi.stubEnv('AUTH_OIDC_PROVIDER_NAME', '');
    vi.stubEnv('AUTH_ALLOWED_EMAILS', 'alice@gmail.com');
    vi.stubEnv('AUTH_ALLOWED_DOMAINS', '');
    vi.stubEnv('AUTH_ALLOW_ANY_AUTHENTICATED', 'false');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    clearOidcCaches();
    mockCookiesMap.clear();
  });

  it('creates and parses v3 user-bound session tokens in OIDC-only mode while preserving v2', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(isOidcConfigured()).toBe(true);
    expect(isAnyAuthConfigured()).toBe(true);

    const now = 1_700_000_000;
    const v3Token = createSessionToken(now, {
      email: 'alice@gmail.com',
      name: 'Alice',
      provider: 'Google',
      sub: 'sub-123',
    });
    expect(v3Token.startsWith('v3.')).toBe(true);

    const parsedV3 = parseSessionToken(v3Token, now);
    expect(parsedV3?.user).toEqual({
      email: 'alice@gmail.com',
      name: 'Alice',
      provider: 'Google',
      sub: 'sub-123',
      method: 'oidc',
    });

    // Tampered user payload must fail signature verification
    const parts = v3Token.split('.');
    parts[3] = Buffer.from(JSON.stringify({ e: 'evil@gmail.com' }), 'utf8').toString('base64url');
    expect(parseSessionToken(parts.join('.'), now)).toBeNull();

    // v2 token still works
    const v2Token = createSessionToken(now);
    expect(v2Token.startsWith('v2.')).toBe(true);
    expect(parseSessionToken(v2Token, now)?.user.method).toBe('password');
  });

  it('generates PKCE S256 pairs and guards returnTo against open redirects', () => {
    const { codeVerifier, codeChallenge } = generatePkcePair();
    const expected = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    expect(codeChallenge).toBe(expected);

    expect(sanitizeReturnTo('/?tab=systems')).toBe('/?tab=systems');
    expect(sanitizeReturnTo('//evil.com')).toBe('/');
    expect(sanitizeReturnTo('https://evil.com')).toBe('/');
    expect(sanitizeReturnTo('/\\evil')).toBe('/');
  });

  it('verifies RS256 and ES256 id_tokens cryptographically against JWKS and rejects bad claims', async () => {
    const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const rsaJwk = {
      ...(rsa.publicKey.export({ format: 'jwk' }) as Record<string, unknown>),
      kid: 'rsa-key-1',
      use: 'sig',
      alg: 'RS256',
    };

    const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const ecJwk = {
      ...(ec.publicKey.export({ format: 'jwk' }) as Record<string, unknown>),
      kid: 'ec-key-1',
      use: 'sig',
      alg: 'ES256',
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ keys: [rsaJwk, ecJwk] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    const nowSec = 1_700_000_000;
    const validRsaJwt = signJwt({
      header: { alg: 'RS256', kid: 'rsa-key-1', typ: 'JWT' },
      payload: {
        iss: 'https://accounts.google.com',
        aud: 'google-client-id.apps.googleusercontent.com',
        sub: 'google-sub-1',
        email: 'alice@gmail.com',
        email_verified: true,
        nonce: 'nonce-abc',
        iat: nowSec - 10,
        exp: nowSec + 300,
      },
      privateKey: rsa.privateKey,
      alg: 'RS256',
    });

    const rsaClaims = await verifyIdTokenJwt({
      idToken: validRsaJwt,
      expectedIssuer: 'https://accounts.google.com',
      expectedAudience: 'google-client-id.apps.googleusercontent.com',
      expectedNonce: 'nonce-abc',
      jwksUri: 'https://accounts.google.com/jwks',
      nowSec,
    });
    expect(rsaClaims.email).toBe('alice@gmail.com');

    const validEcJwt = signJwt({
      header: { alg: 'ES256', kid: 'ec-key-1', typ: 'JWT' },
      payload: {
        iss: 'https://accounts.google.com',
        aud: 'google-client-id.apps.googleusercontent.com',
        sub: 'ec-sub-1',
        nonce: 'nonce-ec',
        iat: nowSec - 10,
        exp: nowSec + 300,
      },
      privateKey: ec.privateKey,
      alg: 'ES256',
    });

    const ecClaims = await verifyIdTokenJwt({
      idToken: validEcJwt,
      expectedIssuer: 'https://accounts.google.com',
      expectedAudience: 'google-client-id.apps.googleusercontent.com',
      expectedNonce: 'nonce-ec',
      jwksUri: 'https://accounts.google.com/jwks',
      nowSec,
    });
    expect(ecClaims.sub).toBe('ec-sub-1');

    // Wrong audience
    await expect(
      verifyIdTokenJwt({
        idToken: validRsaJwt,
        expectedIssuer: 'https://accounts.google.com',
        expectedAudience: 'wrong-client-id',
        expectedNonce: 'nonce-abc',
        jwksUri: 'https://accounts.google.com/jwks',
        nowSec,
      })
    ).rejects.toThrow(/aud/i);

    // Expired token
    await expect(
      verifyIdTokenJwt({
        idToken: validRsaJwt,
        expectedIssuer: 'https://accounts.google.com',
        expectedAudience: 'google-client-id.apps.googleusercontent.com',
        expectedNonce: 'nonce-abc',
        jwksUri: 'https://accounts.google.com/jwks',
        nowSec: nowSec + 500,
      })
    ).rejects.toThrow(/expiré/i);

    // Wrong nonce
    await expect(
      verifyIdTokenJwt({
        idToken: validRsaJwt,
        expectedIssuer: 'https://accounts.google.com',
        expectedAudience: 'google-client-id.apps.googleusercontent.com',
        expectedNonce: 'wrong-nonce',
        jwksUri: 'https://accounts.google.com/jwks',
        nowSec,
      })
    ).rejects.toThrow(/nonce/i);
  });

  it('enforces fail-closed email/domain allow-list authorization policies', () => {
    const cfg = getOidcConfig();
    expect(cfg.providerName).toBe('Google');

    expect(
      authorizeOidcIdentity(
        { sub: '1', email: 'alice@gmail.com', emailVerified: true },
        cfg
      ).allowed
    ).toBe(true);

    // Unverified email rejected
    expect(
      authorizeOidcIdentity(
        { sub: '1', email: 'alice@gmail.com', emailVerified: false },
        cfg
      )
    ).toEqual({ allowed: false, reason: 'oidc_unauthorized' });

    // Unknown user rejected
    expect(
      authorizeOidcIdentity(
        { sub: '2', email: 'intruder@gmail.com', emailVerified: true },
        cfg
      )
    ).toEqual({ allowed: false, reason: 'oidc_unauthorized' });

    // Production without allow-list fails closed unless AUTH_ALLOW_ANY_AUTHENTICATED=true
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AUTH_ALLOWED_EMAILS', '');
    vi.stubEnv('AUTH_ALLOWED_DOMAINS', '');
    expect(
      authorizeOidcIdentity(
        { sub: '1', email: 'anyone@gmail.com', emailVerified: true },
        getOidcConfig()
      )
    ).toEqual({ allowed: false, reason: 'oidc_config' });

    vi.stubEnv('AUTH_ALLOWED_DOMAINS', 'example.org');
    expect(
      authorizeOidcIdentity(
        { sub: '1', email: 'bob@example.org', emailVerified: true },
        getOidcConfig()
      ).allowed
    ).toBe(true);
  });

  it('handles /api/auth/providers, /api/auth/oidc/start, and /api/auth/oidc/callback end-to-end', async () => {
    const providersRes = await providersGet();
    expect(providersRes.status).toBe(200);
    expect(await providersRes.json()).toEqual({
      passwordEnabled: false,
      oidcEnabled: true,
      oidcProviderName: 'Google',
    });

    const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const rsaJwk = {
      ...(rsa.publicKey.export({ format: 'jwk' }) as Record<string, unknown>),
      kid: 'google-kid-1',
      use: 'sig',
      alg: 'RS256',
    };

    const discoveryDoc = {
      issuer: 'https://accounts.google.com',
      authorization_endpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
      token_endpoint: 'https://oauth2.googleapis.com/token',
      jwks_uri: 'https://www.googleapis.com/oauth2/v3/certs',
    };

    let capturedOidcNonce = '';

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes('/.well-known/openid-configuration')) {
          return new Response(JSON.stringify(discoveryDoc), { status: 200 });
        }
        if (url === discoveryDoc.token_endpoint) {
          const nowSec = Math.floor(Date.now() / 1000);
          const idToken = signJwt({
            header: { alg: 'RS256', kid: 'google-kid-1', typ: 'JWT' },
            payload: {
              iss: discoveryDoc.issuer,
              aud: 'google-client-id.apps.googleusercontent.com',
              sub: 'sub-alice',
              email: 'alice@gmail.com',
              email_verified: true,
              name: 'Alice',
              nonce: capturedOidcNonce,
              iat: nowSec - 5,
              exp: nowSec + 300,
            },
            privateKey: rsa.privateKey,
            alg: 'RS256',
          });
          return new Response(JSON.stringify({ id_token: idToken, access_token: 'at' }), {
            status: 200,
          });
        }
        if (url === discoveryDoc.jwks_uri) {
          return new Response(JSON.stringify({ keys: [rsaJwk] }), { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      })
    );

    const startRes = await oidcStartGet(
      new Request('https://cockpit.local/api/auth/oidc/start?returnTo=/?tab=energy')
    );
    expect(startRes.status).toBe(307);
    const authLocation = new URL(startRes.headers.get('location')!);
    expect(authLocation.origin + authLocation.pathname).toBe(discoveryDoc.authorization_endpoint);
    const stateParam = authLocation.searchParams.get('state')!;
    capturedOidcNonce = authLocation.searchParams.get('nonce')!;

    // Extract tx cookie from Set-Cookie
    const setCookieHeader = startRes.headers.get('set-cookie') ?? '';
    const txMatch = setCookieHeader.match(new RegExp(`${OIDC_TX_COOKIE_NAME}=([^;]+)`));
    expect(txMatch?.[1]).toBeTruthy();

    // Missing tx cookie -> CSRF error redirect
    const csrfRes = await oidcCallbackGet(
      new Request(`https://cockpit.local/api/auth/oidc/callback?code=c1&state=${encodeURIComponent(stateParam)}`)
    );
    expect(csrfRes.status).toBe(307);
    expect(csrfRes.headers.get('location')).toContain('/login?error=oidc_csrf');

    // Valid tx cookie -> mints v3 hc_session and redirects to returnTo
    mockCookiesMap.set(OIDC_TX_COOKIE_NAME, decodeURIComponent(txMatch![1]));
    const cbRes = await oidcCallbackGet(
      new Request(`https://cockpit.local/api/auth/oidc/callback?code=c1&state=${encodeURIComponent(stateParam)}`)
    );
    expect(cbRes.status).toBe(307);
    expect(cbRes.headers.get('location')).toBe('https://cockpit.local/?tab=energy');

    const cbCookies = cbRes.headers.get('set-cookie') ?? '';
    const sessionMatch = cbCookies.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
    expect(sessionMatch?.[1]).toBeTruthy();
    const sessionToken = decodeURIComponent(sessionMatch![1]);
    expect(sessionToken.startsWith('v3.')).toBe(true);
    expect(parseSessionToken(sessionToken)?.user).toMatchObject({
      email: 'alice@gmail.com',
      name: 'Alice',
      provider: 'Google',
      method: 'oidc',
    });
  });

  it('covers ES384, PS256, RS384/RS512/ES512 alg dispatch, discovery/JWKS errors, userinfo fallback, allow-list policies & callback errors', async () => {
    const signJwtRsa = (
      header: Record<string, unknown>,
      payload: Record<string, unknown>,
      privateKey: crypto.KeyObject,
      alg: 'RSA-SHA256' | 'RSA-SHA384' | 'RSA-SHA512',
      pss = false
    ): string => {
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
    };

    const { publicKey: ecPub, privateKey: ecPriv } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-384' });
    const ecJwk = { ...(ecPub.export({ format: 'jwk' }) as Record<string, unknown>), kid: 'ec1', use: 'sig' };
    const nowSec = Math.floor(Date.now() / 1000);
    const makeEcJwt = (payload: Record<string, unknown>, kid = 'ec1') => {
      const h = Buffer.from(JSON.stringify({ alg: 'ES384', kid })).toString('base64url');
      const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
      const sig = crypto.sign('sha384', Buffer.from(`${h}.${p}`), { key: ecPriv, dsaEncoding: 'ieee-p1363' });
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
      .mockResolvedValueOnce(new Response(JSON.stringify({ keys: [{ ...ecJwk, kid: 'old' }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ keys: [ecJwk] }), { status: 200 }));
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

    await expect(discoverOidcProvider('invalid-issuer')).rejects.toThrow(/invalide/i);
    fetchSpy.mockResolvedValueOnce(new Response('err', { status: 500 }));
    await expect(discoverOidcProvider('https://idp.example.com')).rejects.toThrow(/500/);
    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ issuer: 'https://idp.example.com' }), { status: 200 }));
    await expect(discoverOidcProvider('https://idp.example.com')).rejects.toThrow(/incomplet/i);

    const { publicKey: rsaPub, privateKey: rsaPriv } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const rsaJwk = { ...(rsaPub.export({ format: 'jwk' }) as Record<string, unknown>), kid: 'k1', use: 'sig' };
    const idTokenPs256 = signJwtRsa(
      { alg: 'PS256', kid: 'k1' },
      { iss: 'https://idp.example.com', aud: ['cid-1'], sub: 'user-ps256', exp: nowSec + 300, iat: nowSec, nonce: 'nonce-ok' },
      rsaPriv,
      'RSA-SHA256',
      true
    );

    vi.stubEnv('AUTH_OIDC_ISSUER', 'https://idp.example.com');
    vi.stubEnv('AUTH_OIDC_CLIENT_ID', 'cid-1');
    vi.stubEnv('AUTH_OIDC_CLIENT_SECRET', 'csec-1');
    fetchSpy.mockImplementation(async (input) => {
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
        return new Response(JSON.stringify({ id_token: idTokenPs256, access_token: 'acc-123' }), { status: 200 });
      }
      if (url.endsWith('/jwks')) {
        return new Response(JSON.stringify({ keys: [rsaJwk] }), { status: 200 });
      }
      if (url.endsWith('/userinfo')) {
        return new Response(JSON.stringify({ email: 'Alice@Example.com', email_verified: true, name: 'Alice' }), { status: 200 });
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

    await expect(verifyIdTokenJwt({ idToken: 'bad.token', expectedIssuer: 'https://idp.example.com', expectedAudience: 'cid-1', expectedNonce: 'nonce-ok', jwksUri: 'https://idp.example.com/jwks' })).rejects.toThrow(/malform/i);
    const unsupportedAlg = `${Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url')}.${Buffer.from('{}').toString('base64url')}.sig`;
    await expect(verifyIdTokenJwt({ idToken: unsupportedAlg, expectedIssuer: 'https://idp.example.com', expectedAudience: 'cid-1', expectedNonce: 'nonce-ok', jwksUri: 'https://idp.example.com/jwks' })).rejects.toThrow(/non support/i);
    await expect(verifyIdTokenJwt({ idToken: idTokenPs256, expectedIssuer: 'https://wrong.example.com', expectedAudience: 'cid-1', expectedNonce: 'nonce-ok', jwksUri: 'https://idp.example.com/jwks' })).rejects.toThrow(/iss/i);
    await expect(verifyIdTokenJwt({ idToken: idTokenPs256, expectedIssuer: 'https://idp.example.com', expectedAudience: 'wrong-aud', expectedNonce: 'nonce-ok', jwksUri: 'https://idp.example.com/jwks' })).rejects.toThrow(/aud/i);
    await expect(verifyIdTokenJwt({ idToken: idTokenPs256, expectedIssuer: 'https://idp.example.com', expectedAudience: 'cid-1', expectedNonce: 'wrong-nonce', jwksUri: 'https://idp.example.com/jwks' })).rejects.toThrow(/nonce/i);
    await expect(verifyIdTokenJwt({ idToken: idTokenPs256, expectedIssuer: 'https://idp.example.com', expectedAudience: 'cid-1', expectedNonce: 'nonce-ok', jwksUri: 'https://idp.example.com/jwks', nowSec: nowSec + 10_000 })).rejects.toThrow(/expir/i);

    const badAlg = Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url');
    const emptyPay = Buffer.from(JSON.stringify({})).toString('base64url');
    await expect(verifyIdTokenJwt({ idToken: `${badAlg}.${emptyPay}.sig`, expectedIssuer: 'https://idp.example.com', expectedAudience: 'cid', expectedNonce: 'n', jwksUri: 'https://idp.example.com/jwks' })).rejects.toThrow(/non support/i);
    const noAlg = Buffer.from(JSON.stringify({})).toString('base64url');
    await expect(verifyIdTokenJwt({ idToken: `${noAlg}.${emptyPay}.sig`, expectedIssuer: 'https://idp.example.com', expectedAudience: 'cid', expectedNonce: 'n', jwksUri: 'https://idp.example.com/jwks' })).rejects.toThrow(/invalide/i);

    fetchSpy.mockImplementation(async () => new Response(JSON.stringify({ keys: [] }), { status: 200 }));
    for (const alg of ['RS384', 'RS512', 'ES512']) {
      const hdr = Buffer.from(JSON.stringify({ alg, kid: 'missing' })).toString('base64url');
      const pay = Buffer.from(JSON.stringify({ iss: 'https://idp.example.com' })).toString('base64url');
      await expect(verifyIdTokenJwt({ idToken: `${hdr}.${pay}.sig`, expectedIssuer: 'https://idp.example.com', expectedAudience: 'cid', expectedNonce: 'n', jwksUri: 'https://idp.example.com/jwks' })).rejects.toThrow(/JWKS/i);
    }
    fetchSpy.mockRestore();

    // Authorization policies & issuer/config checks
    vi.stubEnv('AUTH_ALLOWED_DOMAINS', 'example.com');
    vi.stubEnv('AUTH_ALLOWED_EMAILS', '');
    vi.stubEnv('AUTH_ALLOW_ANY_AUTHENTICATED', 'false');
    const cfg = getOidcConfig();
    expect(authorizeOidcIdentity({ sub: '1', email: 'u@example.com', emailVerified: true }, cfg)).toEqual({ allowed: true });
    expect(authorizeOidcIdentity({ sub: '1', email: 'u@example.com', emailVerified: false }, cfg)).toEqual({ allowed: false, reason: 'oidc_unauthorized' });
    expect(authorizeOidcIdentity({ sub: '1', email: 'u@other.com', emailVerified: true }, cfg)).toEqual({ allowed: false, reason: 'oidc_unauthorized' });

    vi.stubEnv('AUTH_ALLOWED_DOMAINS', '');
    vi.stubEnv('AUTH_ALLOW_ANY_AUTHENTICATED', 'true');
    expect(authorizeOidcIdentity({ sub: '1', emailVerified: false }, getOidcConfig())).toEqual({ allowed: true });

    vi.stubEnv('AUTH_ALLOW_ANY_AUTHENTICATED', 'false');
    vi.stubEnv('NODE_ENV', 'production');
    expect(authorizeOidcIdentity({ sub: '1', emailVerified: false }, getOidcConfig())).toEqual({ allowed: false, reason: 'oidc_config' });

    expect(sanitizeReturnTo(null)).toBe('/');
    expect(sanitizeReturnTo('https://evil.example.com')).toBe('/');
    expect(sanitizeReturnTo('//evil.example.com')).toBe('/');
    expect(sanitizeReturnTo('/\\evil')).toBe('/');
    expect(sanitizeReturnTo('/?tab=energy')).toBe('/?tab=energy');

    vi.stubEnv('NODE_ENV', 'test');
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

    // Callback error redirects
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

    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AUTH_SESSION_SECRET', '');
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', '');
    vi.stubEnv('APP_PASSWORD', '');
    vi.stubEnv('SCHEDULE_SECRET', '');
    vi.stubEnv('TUYA_ACCESS_SECRET', '');
    expect(() => signOidcLoginState({ nonce: 'nonce-123456', returnTo: '/' })).toThrow(/secret/i);
  });
});
