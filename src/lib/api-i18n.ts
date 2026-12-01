import { NextResponse } from 'next/server';
import {
  DEFAULT_LOCALE,
  detectBrowserLocale,
  LOCALE_COOKIE_NAME,
  normalizeLocale,
  translate,
  type AppLocale,
  type TranslationKey,
} from '@/lib/i18n';

function readCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === name) {
      const raw = part.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
  }
  return null;
}

/**
 * Détermine la langue préférée d'une requête API (`hc_locale` cookie, puis `Accept-Language`, repli `fr`).
 */
export function resolveRequestLocale(request?: Request | null): AppLocale {
  if (!request) return DEFAULT_LOCALE;
  const cookieLocale = readCookieValue(request.headers.get('cookie'), LOCALE_COOKIE_NAME);
  if (cookieLocale) {
    return normalizeLocale(cookieLocale);
  }
  const acceptLang = request.headers.get('accept-language');
  if (acceptLang && acceptLang.trim() !== '') {
    return detectBrowserLocale(acceptLang);
  }
  return DEFAULT_LOCALE;
}

export function translateApiMessage(
  request: Request | null | undefined,
  key: TranslationKey,
  params?: Record<string, string | number>
): string {
  return translate(resolveRequestLocale(request), key, params);
}

export function localizedApiError(
  request: Request | null | undefined,
  key: TranslationKey,
  status: number,
  params?: Record<string, string | number>,
  extraHeaders?: Record<string, string>
): NextResponse {
  return NextResponse.json(
    {
      error: translateApiMessage(request, key, params),
      code: key,
    },
    {
      status,
      headers: {
        'Cache-Control': 'no-store',
        ...extraHeaders,
      },
    }
  );
}
