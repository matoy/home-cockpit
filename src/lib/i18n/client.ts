import { DEFAULT_LOCALE, LOCALE_META, type AppLocale } from './types';
import type { TranslationKey } from './dictionaries/fr';

export type Dictionary = Record<TranslationKey, string>;

export function getIntlLocale(locale: AppLocale): string {
  return (LOCALE_META[locale] ?? LOCALE_META[DEFAULT_LOCALE]).intl;
}

export function interpolateTranslation(
  template: string,
  vars?: Record<string, string | number>
): string {
  if (!vars) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, token: string) => {
    if (Object.prototype.hasOwnProperty.call(vars, token)) {
      return String(vars[token]);
    }
    return match;
  });
}

export function formatDateTime(
  locale: AppLocale,
  value: string | number | Date | null | undefined,
  options?: Intl.DateTimeFormatOptions
): string {
  if (value === null || value === undefined || value === '') return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return typeof value === 'string' ? value : '—';
  }
  return date.toLocaleString(getIntlLocale(locale), options);
}

export function formatNumber(
  locale: AppLocale,
  value: number,
  options?: Intl.NumberFormatOptions
): string {
  if (!Number.isFinite(value)) return '—';
  return value.toLocaleString(getIntlLocale(locale), options);
}

export async function loadDictionaryClient(locale: AppLocale): Promise<Dictionary> {
  switch (locale) {
    case 'fr': {
      const mod = await import('./dictionaries/fr');
      return mod.fr;
    }
    case 'en': {
      const mod = await import('./dictionaries/en');
      return mod.en;
    }
    case 'es': {
      const mod = await import('./dictionaries/es');
      return mod.es;
    }
    case 'de': {
      const mod = await import('./dictionaries/de');
      return mod.de;
    }
    case 'it': {
      const mod = await import('./dictionaries/it');
      return mod.it;
    }
    default: {
      const mod = await import('./dictionaries/fr');
      return mod.fr;
    }
  }
}

