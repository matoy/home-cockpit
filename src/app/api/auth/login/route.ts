import { NextResponse } from 'next/server';
import { getDb } from '@/db';
import {
  createSessionToken,
  isAnyAuthConfigured,
  isAppPasswordConfigured,
  isOidcConfigured,
  SESSION_COOKIE_NAME,
  verifyAppPassword,
} from '@/lib/auth';
import {
  checkLoginRateLimit,
  clearLoginRateLimit,
  getClientIp,
  recordLoginFailure,
} from '@/lib/login-rate-limit';

const MAX_PASSWORD_LENGTH = 256;

function jsonNoStore(
  body: Record<string, unknown>,
  status: number,
  extraHeaders?: Record<string, string>
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', ...extraHeaders },
  });
}

export async function POST(request: Request) {
  if (process.env.NODE_ENV === 'production' && !isAnyAuthConfigured()) {
    return jsonNoStore(
      { error: 'APP_PASSWORD ou AUTH_OIDC_* doit être configuré en production.' },
      503
    );
  }

  if (!isAppPasswordConfigured() && isOidcConfigured()) {
    return jsonNoStore(
      { error: "La connexion par mot de passe est désactivée ; utilisez votre fournisseur d'identité." },
      403
    );
  }

  const db = getDb();
  const now = Date.now();
  const ip = getClientIp(request);
  const rateState = await checkLoginRateLimit(db, ip, now);

  if (rateState.blocked) {
    return jsonNoStore(
      {
        error: `Trop de tentatives échouées. Réessayez dans ${Math.ceil(rateState.retryAfterSec / 60)} min.`,
      },
      429,
      { 'Retry-After': String(rateState.retryAfterSec) }
    );
  }

  try {
    const body = (await request.json()) as { password?: string };
    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length > MAX_PASSWORD_LENGTH) {
      return jsonNoStore({ error: 'Mot de passe trop long.' }, 400);
    }

    if (!verifyAppPassword(password)) {
      await new Promise((resolve) => setTimeout(resolve, 400));

      const failure = await recordLoginFailure(db, ip, Date.now());
      if (failure.locked) {
        return jsonNoStore(
          { error: 'Trop de tentatives échouées. Compte temporairement bloqué (15 min).' },
          429,
          { 'Retry-After': String(failure.retryAfterSec) }
        );
      }

      return jsonNoStore({ error: 'Mot de passe incorrect' }, 401);
    }

    await clearLoginRateLimit(db, ip);

    const token = createSessionToken();
    const response = jsonNoStore({ ok: true }, 200);
    response.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 24 * 14, // 14 jours
    });
    return response;
  } catch {
    return jsonNoStore({ error: 'Requête invalide' }, 400);
  }
}
