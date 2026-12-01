import { DEFAULT_LOCALE, type AppLocale } from './types';
import {
  formatDateTime,
  formatNumber,
  getIntlLocale,
  interpolateTranslation,
} from './client';
import { fr, type TranslationKey } from './dictionaries/fr';
import { en } from './dictionaries/en';
import { es } from './dictionaries/es';
import { de } from './dictionaries/de';
import { it } from './dictionaries/it';

export type { AppLocale, TranslationKey };
export {
  SUPPORTED_LOCALES,
  DEFAULT_LOCALE,
  LOCALE_COOKIE_NAME,
  LOCALE_STORAGE_KEY,
  LOCALE_META,
  normalizeLocale,
  detectBrowserLocale,
} from './types';
export { getIntlLocale, formatDateTime, formatNumber };

export const DICTIONARIES: Record<AppLocale, Record<TranslationKey, string>> = {
  en,
  fr,
  es,
  de,
  it,
};

export function getDictionary(locale: AppLocale): Record<TranslationKey, string> {
  return DICTIONARIES[locale] ?? DICTIONARIES[DEFAULT_LOCALE];
}

export function translate(
  locale: AppLocale,
  key: TranslationKey,
  vars?: Record<string, string | number>
): string {
  const dict = getDictionary(locale);
  const template = dict[key] ?? DICTIONARIES[DEFAULT_LOCALE][key] ?? String(key);
  return interpolateTranslation(template, vars);
}
