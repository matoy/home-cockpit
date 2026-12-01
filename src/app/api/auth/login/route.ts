import { NextResponse } from 'next/server';
import { getDb } from '@/db';
import { localizedApiError } from '@/lib/api-i18n';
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

export async function POST(request: Request) {
  if (process.env.NODE_ENV === 'production' && !isAnyAuthConfigured()) {
    return localizedApiError(request, 'api.authNotConfigured', 503);
  }

  if (!isAppPasswordConfigured() && isOidcConfigured()) {
    return localizedApiError(request, 'api.passwordAuthDisabled', 403);
  }

  const db = getDb();
  const now = Date.now();
  const ip = getClientIp(request);
  const rateState = await checkLoginRateLimit(db, ip, now);

  if (rateState.blocked) {
    return localizedApiError(
      request,
      'api.rateLimitedMinutes',
      429,
      { minutes: Math.ceil(rateState.retryAfterSec / 60) },
      { 'Retry-After': String(rateState.retryAfterSec) }
    );
  }

  try {
    const body = (await request.json()) as { password?: string };
    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length > MAX_PASSWORD_LENGTH) {
      return localizedApiError(request, 'api.passwordTooLong', 400);
    }

    if (!verifyAppPassword(password)) {
      await new Promise((resolve) => setTimeout(resolve, 400));

      const failure = await recordLoginFailure(db, ip, Date.now());
      if (failure.locked) {
        return localizedApiError(
          request,
          'api.rateLimitedLocked',
          429,
          undefined,
          { 'Retry-After': String(failure.retryAfterSec) }
        );
      }

      return localizedApiError(request, 'api.invalidPassword', 401);
    }

    await clearLoginRateLimit(db, ip);

    const token = createSessionToken();
    const response = NextResponse.json(
      { ok: true },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
    response.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 24 * 14, // 14 jours
    });
    return response;
  } catch {
    return localizedApiError(request, 'api.invalidRequest', 400);
  }
}
