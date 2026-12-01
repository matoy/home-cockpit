import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as loginPost } from '@/app/api/auth/login/route';
import { resolveRequestLocale, translateApiMessage } from '@/lib/api-i18n';
import {
  formatLocalizedAutomationDiagnostic,
  formatLocalizedTriggerCategory,
} from '@/lib/automation-i18n';
import { translate } from '@/lib/i18n';
import { resetInMemoryLoginRateLimits } from '@/lib/login-rate-limit';

describe('backend API & automation diagnostics i18n', () => {
  beforeEach(() => {
    resetInMemoryLoginRateLimits();
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('APP_PASSWORD', 'secret-pass');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetInMemoryLoginRateLimits();
  });

  it('resolves locale from hc_locale cookie first, then Accept-Language, then fr fallback', () => {
    const reqCookie = new Request('https://cockpit.local/api/rooms', {
      headers: {
        cookie: 'other=1; hc_locale=en',
        'accept-language': 'de-DE,de;q=0.9',
      },
    });
    expect(resolveRequestLocale(reqCookie)).toBe('en');

    const reqAccept = new Request('https://cockpit.local/api/rooms', {
      headers: { 'accept-language': 'es-ES,es;q=0.9,en;q=0.8' },
    });
    expect(resolveRequestLocale(reqAccept)).toBe('es');

    const reqDefault = new Request('https://cockpit.local/api/rooms');
    expect(resolveRequestLocale(reqDefault)).toBe('fr');
    expect(translateApiMessage(reqAccept, 'api.unauthenticated')).toBe('No autenticado');
  });

  it('returns localized 400/401/429 error messages on POST /api/auth/login', async () => {
    const badEn = await loginPost(
      new Request('https://cockpit.local/api/auth/login', {
        method: 'POST',
        headers: { cookie: 'hc_locale=en', 'x-real-ip': '198.51.100.70' },
        body: JSON.stringify({ password: 'x'.repeat(257) }),
      })
    );
    expect(badEn.status).toBe(400);
    expect(await badEn.json()).toEqual({ error: 'Password too long.', code: 'api.passwordTooLong' });

    const failEn = await loginPost(
      new Request('https://cockpit.local/api/auth/login', {
        method: 'POST',
        headers: { 'accept-language': 'en-US,en;q=0.9', 'x-real-ip': '198.51.100.71' },
        body: JSON.stringify({ password: 'wrong' }),
      })
    );
    expect(failEn.status).toBe(401);
    expect(await failEn.json()).toEqual({ error: 'Incorrect password', code: 'api.invalidPassword' });

    for (let i = 0; i < 3; i++) {
      await loginPost(
        new Request('https://cockpit.local/api/auth/login', {
          method: 'POST',
          headers: { cookie: 'hc_locale=en', 'x-real-ip': '198.51.100.71' },
          body: JSON.stringify({ password: 'wrong' }),
        })
      );
    }

    const lockedEn = await loginPost(
      new Request('https://cockpit.local/api/auth/login', {
        method: 'POST',
        headers: { cookie: 'hc_locale=en', 'x-real-ip': '198.51.100.71' },
        body: JSON.stringify({ password: 'wrong' }),
      })
    );
    expect(lockedEn.status).toBe(429);
    expect(await lockedEn.json()).toMatchObject({ code: 'api.rateLimitedLocked' });

    const blockedFr = await loginPost(
      new Request('https://cockpit.local/api/auth/login', {
        method: 'POST',
        headers: { cookie: 'hc_locale=fr', 'x-real-ip': '198.51.100.71' },
        body: JSON.stringify({ password: 'wrong' }),
      })
    );
    expect(blockedFr.status).toBe(429);
    expect(await blockedFr.json()).toMatchObject({ code: 'api.rateLimitedMinutes' });
  });

  it('localizes automation diagnostics and trigger categories across locales', () => {
    const tFr = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) =>
      translate('fr', key, params);
    const tEn = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) =>
      translate('en', key, params);

    const offlineDiag = {
      id: 'r1-offline-d1',
      ruleId: 'r1',
      ruleName: 'Règle',
      severity: 'warning' as const,
      kind: 'offline_dependency' as const,
      message: 'Dépendance hors-ligne : « Capteur » est actuellement déconnecté.',
      params: { name: 'Capteur' },
    };

    expect(formatLocalizedAutomationDiagnostic(offlineDiag, tFr)).toContain('Capteur');
    expect(formatLocalizedAutomationDiagnostic(offlineDiag, tEn)).toBe(
      'Offline dependency: “Capteur” is currently disconnected.'
    );
    expect(formatLocalizedTriggerCategory('timer', 'Horaire', tEn)).toBe('Schedule');
    expect(formatLocalizedTriggerCategory('device', 'Capteur', tFr)).toBe('Capteur / Appareil');
  });
});
