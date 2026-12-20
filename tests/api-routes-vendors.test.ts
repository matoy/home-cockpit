import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSessionToken, SESSION_COOKIE_NAME } from '@/lib/auth';
import {
  signDaikinOAuthState,
  signHomeConnectOAuthState,
  signOAuthState,
} from '@/lib/vendors/crypto-store';

const cookieJar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => {
      const value = cookieJar.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
    set: (name: string, value: string) => {
      cookieJar.set(name, value);
    },
    delete: (name: string) => {
      cookieJar.delete(name);
    },
  })),
}));

import * as ghOAuthStart from '@/app/api/vendors/google-home/oauth/start/route';
import * as ghOAuthCallback from '@/app/api/vendors/google-home/oauth/callback/route';
import * as hcOAuthStart from '@/app/api/vendors/home-connect/oauth/start/route';
import * as hcOAuthCallback from '@/app/api/vendors/home-connect/oauth/callback/route';
import * as dkOAuthStart from '@/app/api/vendors/daikin/oauth/start/route';
import * as dkOAuthCallback from '@/app/api/vendors/daikin/oauth/callback/route';
import * as dkOAuthExchange from '@/app/api/vendors/daikin/oauth/exchange/route';
import * as xiaomiLogin from '@/app/api/vendors/xiaomi/auth/login/route';
import * as xiaomiQrStart from '@/app/api/vendors/xiaomi/auth/qr/start/route';
import * as xiaomiQrPoll from '@/app/api/vendors/xiaomi/auth/qr/poll/route';
import * as xiaomiVerify2fa from '@/app/api/vendors/xiaomi/auth/verify-2fa/route';
import * as consoConfig from '@/app/api/vendors/conso-api/config/route';

import * as tuyaSync from '@/app/api/tuya/sync/route';
import * as tuyaAutosSync from '@/app/api/tuya/automations/sync/route';
import * as consoSync from '@/app/api/vendors/conso-api/sync/route';
import * as consoDisconnect from '@/app/api/vendors/conso-api/disconnect/route';
import * as dkSync from '@/app/api/vendors/daikin/sync/route';
import * as dkDisconnect from '@/app/api/vendors/daikin/disconnect/route';
import * as ghSync from '@/app/api/vendors/google-home/sync/route';
import * as ghDisconnect from '@/app/api/vendors/google-home/disconnect/route';
import * as hcSync from '@/app/api/vendors/home-connect/sync/route';
import * as hcDisconnect from '@/app/api/vendors/home-connect/disconnect/route';
import * as kasaSync from '@/app/api/vendors/kasa/sync/route';
import * as somfySync from '@/app/api/vendors/somfy/sync/route';
import * as xiaomiSync from '@/app/api/vendors/xiaomi/sync/route';
import * as xiaomiDisconnect from '@/app/api/vendors/xiaomi/disconnect/route';
import * as xsenseSync from '@/app/api/vendors/xsense/sync/route';

function authenticateCookieJar() {
  cookieJar.clear();
  cookieJar.set(SESSION_COOKIE_NAME, createSessionToken());
}

describe('vendor API routes: OAuth, auth, config, sync & disconnect (Demo Mode)', () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).__tuyaDemoState = undefined;
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('APP_PASSWORD', 'test-password');
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv(
      'TOKEN_ENCRYPTION_KEY',
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    );
    authenticateCookieJar();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    cookieJar.clear();
  });

  it('covers Google Home OAuth start & callback routes', async () => {
    vi.stubEnv('GOOGLE_HOME_MODE', 'mcp');
    vi.stubEnv('GOOGLE_CLIENT_ID', 'cid');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'csec');

    const startRes = await ghOAuthStart.GET(
      new Request('http://localhost/api/vendors/google-home/oauth/start?mode=mcp&returnTab=systems')
    );
    expect(startRes.status).toBe(307);
    expect(startRes.headers.get('location')).toContain('accounts.google.com');

    // Callback error, missing params, bad nonce, success
    expect(
      (
        await ghOAuthCallback.GET(
          new Request('http://localhost/api/vendors/google-home/oauth/callback?error=denied')
        )
      ).headers.get('location')
    ).toContain('gh_error=');
    expect(
      (
        await ghOAuthCallback.GET(
          new Request('http://localhost/api/vendors/google-home/oauth/callback')
        )
      ).headers.get('location')
    ).toContain('gh_error=');

    const ghState = signOAuthState({ nonce: 'gh-nonce-1234', mode: 'mcp', returnTab: 'systems' });
    cookieJar.set('gh_oauth_nonce', 'wrong');
    expect(
      (
        await ghOAuthCallback.GET(
          new Request(
            `http://localhost/api/vendors/google-home/oauth/callback?code=c1&state=${encodeURIComponent(ghState)}`
          )
        )
      ).headers.get('location')
    ).toContain('gh_error=');

    cookieJar.set('gh_oauth_nonce', 'gh-nonce-1234');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ access_token: 'at1', refresh_token: 'rt1', expires_in: 3600 }),
          { status: 200 }
        )
      )
    );
    const okRes = await ghOAuthCallback.GET(
      new Request(
        `http://localhost/api/vendors/google-home/oauth/callback?code=c1&state=${encodeURIComponent(ghState)}`
      )
    );
    expect(okRes.headers.get('location')).toContain('gh=connected');
  });

  it('covers Home Connect OAuth start & callback routes', async () => {
    vi.stubEnv('SIEMENS_HOME_CONNECT_CLIENT_ID', 'hc-id');
    vi.stubEnv('SIEMENS_HOME_CONNECT_CLIENT_SECRET', 'hc-sec');

    const startRes = await hcOAuthStart.GET(
      new Request('http://localhost/api/vendors/home-connect/oauth/start?env=simulator')
    );
    expect(startRes.status).toBe(307);
    expect(startRes.headers.get('location')).toContain('simulator.home-connect.com');

    expect(
      (
        await hcOAuthCallback.GET(
          new Request('http://localhost/api/vendors/home-connect/oauth/callback?error=denied')
        )
      ).headers.get('location')
    ).toContain('hc_error=');
    expect(
      (
        await hcOAuthCallback.GET(
          new Request('http://localhost/api/vendors/home-connect/oauth/callback')
        )
      ).headers.get('location')
    ).toContain('hc_error=');

    const hcState = signHomeConnectOAuthState({
      nonce: 'hc-nonce-1234',
      env: 'simulator',
      returnTab: 'systems',
    });
    cookieJar.set('hc_oauth_nonce', 'hc-nonce-1234');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ access_token: 'at-hc', refresh_token: 'rt-hc', expires_in: 3600 }),
          { status: 200 }
        )
      )
    );
    const okRes = await hcOAuthCallback.GET(
      new Request(
        `http://localhost/api/vendors/home-connect/oauth/callback?code=c1&state=${encodeURIComponent(hcState)}`
      )
    );
    expect(okRes.headers.get('location')).toContain('hc=connected');
  });

  it('covers Daikin OAuth start, callback, and exchange routes', async () => {
    vi.stubEnv('DAIKIN_CLIENT_ID', 'dk-id');
    vi.stubEnv('DAIKIN_CLIENT_SECRET', 'dk-sec');
    vi.stubEnv('DAIKIN_REDIRECT_URI', 'https://example.com/api/vendors/daikin/oauth/callback');

    const startRes = await dkOAuthStart.GET(
      new Request('http://localhost/api/vendors/daikin/oauth/start?returnTab=systems')
    );
    expect(startRes.status).toBe(307);
    expect(startRes.headers.get('location')).toContain('idp.onecta.daikineurope.com');

    const dkState = signDaikinOAuthState({
      nonce: 'dk-nonce-1234',
      returnTab: 'systems',
      redirectUri: 'https://example.com/api/vendors/daikin/oauth/callback',
    });
    cookieJar.set('dk_oauth_nonce', 'dk-nonce-1234');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({ access_token: 'at-dk', refresh_token: 'rt-dk', expires_in: 3600 }),
          { status: 200 }
        )
      )
    );
    const cbRes = await dkOAuthCallback.GET(
      new Request(
        `http://localhost/api/vendors/daikin/oauth/callback?code=c1&state=${encodeURIComponent(dkState)}`
      )
    );
    expect(cbRes.headers.get('location')).toContain('dk=connected');

    const badExRes = await dkOAuthExchange.POST(
      new Request('http://localhost/api/vendors/daikin/oauth/exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: 'https://example.com/cb?code=c1',
          redirectUri: 'http://evil.example/cb',
        }),
      })
    );
    expect(badExRes.status).toBe(400);

    const exRes = await dkOAuthExchange.POST(
      new Request('http://localhost/api/vendors/daikin/oauth/exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: 'https://example.com/cb?code=c1' }),
      })
    );
    expect(exRes.status).toBe(200);
  });

  it('covers Xiaomi auth routes (qr/start, qr/poll, login, verify-2fa) and conso-api config', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          '&&&START&&&' +
            JSON.stringify({
              qr: 'https://account.xiaomi.com/qr.png',
              loginUrl: 'https://account.xiaomi.com/login',
              lp: 'https://account.xiaomi.com/lp',
            }),
          { status: 200 }
        )
      )
    );
    const qrRes = await xiaomiQrStart.POST(
      new Request('http://localhost/api/vendors/xiaomi/auth/qr/start', {
        method: 'POST',
        body: JSON.stringify({ region: 'de' }),
      })
    );
    expect(qrRes.status).toBe(200);
    const { qrStateToken } = (await qrRes.json()) as { qrStateToken: string };

    expect(
      (
        await xiaomiQrPoll.POST(
          new Request('http://localhost/api/vendors/xiaomi/auth/qr/poll', {
            method: 'POST',
            body: JSON.stringify({}),
          })
        )
      ).status
    ).toBe(400);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('&&&START&&&{"code":70016}', { status: 200 }))
    );
    const pollRes = await xiaomiQrPoll.POST(
      new Request('http://localhost/api/vendors/xiaomi/auth/qr/poll', {
        method: 'POST',
        body: JSON.stringify({ qrStateToken }),
      })
    );
    expect(pollRes.status).toBe(200);

    // Login -> 2FA required -> verify 2FA
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response('&&&START&&&{"_sign":"s1"}', { status: 200 }))
        .mockResolvedValueOnce(
          new Response(
            '&&&START&&&{"notificationUrl":"https://account.xiaomi.com/id?context=ctx"}',
            { status: 200 }
          )
        )
    );
    const loginRes = await xiaomiLogin.POST(
      new Request('http://localhost/api/vendors/xiaomi/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: 'u@example.com', password: 'pw', region: 'de' }),
      })
    );
    expect(loginRes.status).toBe(200);
    const { verifyStateToken } = (await loginRes.json()) as { verifyStateToken: string };

    expect(
      (
        await xiaomiVerify2fa.POST(
          new Request('http://localhost/api/vendors/xiaomi/auth/verify-2fa', {
            method: 'POST',
            body: JSON.stringify({}),
          })
        )
      ).status
    ).toBe(400);

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response('&&&START&&&{"location":"https://finish"}', { status: 200 })
        )
        .mockResolvedValueOnce(
          new Response(
            '&&&START&&&{"ssecurity":"s2","location":"https://sts.api.io.mi.com/sts","userId":"u1"}',
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response('', {
            status: 200,
            headers: { 'set-cookie': 'serviceToken=svc2; Path=/' },
          })
        )
    );
    const vRes = await xiaomiVerify2fa.POST(
      new Request('http://localhost/api/vendors/xiaomi/auth/verify-2fa', {
        method: 'POST',
        body: JSON.stringify({ verifyStateToken, code: '123456' }),
      })
    );
    expect(vRes.status).toBe(200);

    // Conso API config route
    const cfgRes = await consoConfig.POST(
      new Request('http://localhost/api/vendors/conso-api/config', {
        method: 'POST',
        body: JSON.stringify({ prm: '12345678901234', token: 'tok', subscribedKva: 9 }),
      })
    );
    expect(cfgRes.status).toBe(200);
  });

  it('covers all vendor sync and disconnect routes in Demo Mode', async () => {
    const syncHandlers = [
      tuyaSync.POST,
      tuyaAutosSync.POST,
      consoSync.POST,
      dkSync.POST,
      ghSync.POST,
      hcSync.POST,
      kasaSync.POST,
      somfySync.POST,
      xiaomiSync.POST,
      xsenseSync.POST,
    ];
    for (const handler of syncHandlers) {
      const res = await handler();
      expect(res.status).toBe(200);
    }

    const disconnectHandlers = [
      consoDisconnect.POST,
      dkDisconnect.POST,
      ghDisconnect.POST,
      hcDisconnect.POST,
      xiaomiDisconnect.POST,
    ];
    for (const handler of disconnectHandlers) {
      const res = await handler();
      expect(res.status).toBe(200);
    }
  });

  it('covers Daikin OAuth exchange redirect URI validation and Xiaomi auth error paths', async () => {
    vi.stubEnv('DAIKIN_CLIENT_ID', 'dk-id');
    vi.stubEnv('DAIKIN_CLIENT_SECRET', 'dk-sec');
    expect((await dkOAuthExchange.POST(new Request('https://app.example.com/api/vendors/daikin/oauth/exchange', {
      method: 'POST',
      body: JSON.stringify({ input: 'https://app.example.com/cb?code=abc', redirectUri: 'https://evil.example.com/cb' }),
    }))).status).toBe(400);
    expect((await dkOAuthExchange.POST(new Request('https://app.example.com/api/vendors/daikin/oauth/exchange', {
      method: 'POST',
      body: JSON.stringify({ input: 'https://app.example.com/cb?code=abc', redirectUri: 'not-a-url' }),
    }))).status).toBe(400);
    expect((await dkOAuthExchange.POST(new Request('https://app.example.com/api/vendors/daikin/oauth/exchange', {
      method: 'POST',
      body: JSON.stringify({ input: '' }),
    }))).status).toBe(400);

    expect((await xiaomiLogin.POST(new Request('https://x/api/vendors/xiaomi/auth/login', { method: 'POST', body: JSON.stringify({}) }))).status).toBe(400);
    expect((await xiaomiQrPoll.POST(new Request('https://x/api/vendors/xiaomi/auth/qr/poll', { method: 'POST', body: JSON.stringify({ qrStateToken: 'invalid-token' }) }))).status).toBe(200);
  });
});
