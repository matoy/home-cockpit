'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  DEFAULT_LOCALE,
  LOCALE_COOKIE_NAME,
  LOCALE_STORAGE_KEY,
  detectBrowserLocale,
  normalizeLocale,
  type AppLocale,
} from '@/lib/i18n/types';
import {
  formatDateTime as formatLocalizedDateTime,
  formatNumber as formatLocalizedNumber,
  getIntlLocale,
  interpolateTranslation,
  loadDictionaryClient,
  type Dictionary,
} from '@/lib/i18n/client';
import type { TranslationKey } from '@/lib/i18n/dictionaries/fr';

interface I18nContextValue {
  locale: AppLocale;
  intlLocale: string;
  setLocale: (next: AppLocale) => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
  formatDateTime: (
    value: string | number | Date | null | undefined,
    options?: Intl.DateTimeFormatOptions
  ) => string;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);
const dictionaryCache: Partial<Record<AppLocale, Dictionary>> = {};

function readCookieLocale(): string | null {
  if (typeof document === 'undefined') return null;
  const escaped = LOCALE_COOKIE_NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]+)`));
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

function persistLocaleClient(locale: AppLocale, dict?: Dictionary | null) {
  if (typeof document !== 'undefined') {
    document.cookie = `${LOCALE_COOKIE_NAME}=${encodeURIComponent(locale)}; path=/; max-age=31536000; SameSite=Lax`;
    document.documentElement.lang = locale;
    if (dict?.['meta.title']) {
      document.title = dict['meta.title'];
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
      // Ignorer si le stockage local est indisponible
    }
  }
}

export function I18nProvider({
  initialLocale = DEFAULT_LOCALE,
  initialMessages,
  children,
}: {
  initialLocale?: AppLocale;
  initialMessages?: Dictionary;
  children: ReactNode;
}) {
  const [locale, setLocaleState] = useState<AppLocale>(initialLocale);
  const [messages, setMessages] = useState<Dictionary | null>(() => initialMessages ?? null);
  const desiredLocaleRef = useRef<AppLocale>(initialLocale);

  const applyResolvedLocale = useCallback((target: AppLocale, activeCheck?: () => boolean) => {
    desiredLocaleRef.current = target;
    const cached = dictionaryCache[target];
    if (cached) {
      if (activeCheck && !activeCheck()) return;
      setLocaleState(target);
      setMessages(cached);
      persistLocaleClient(target, cached);
      return;
    }

    void loadDictionaryClient(target).then((dict) => {
      dictionaryCache[target] = dict;
      if (activeCheck && !activeCheck()) return;
      if (desiredLocaleRef.current !== target) return;
      setLocaleState(target);
      setMessages(dict);
      persistLocaleClient(target, dict);
    });
  }, []);

  useEffect(() => {
    let active = true;
    if (initialMessages && !dictionaryCache[initialLocale]) {
      dictionaryCache[initialLocale] = initialMessages;
    }
    const cookieVal = readCookieLocale();
    if (cookieVal) {
      const normalized = normalizeLocale(cookieVal);
      if (normalized !== initialLocale || !dictionaryCache[normalized]) {
        queueMicrotask(() => {
          applyResolvedLocale(normalized, () => active);
        });
      } else {
        persistLocaleClient(normalized, dictionaryCache[normalized]);
      }
      return () => {
        active = false;
      };
    }

    let candidate: AppLocale | null = null;
    try {
      const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
      if (stored) {
        candidate = normalizeLocale(stored);
      }
    } catch {
      candidate = null;
    }

    if (!candidate && typeof navigator !== 'undefined') {
      const browserLangs = navigator.languages?.length
        ? navigator.languages.join(',')
        : navigator.language;
      candidate = detectBrowserLocale(browserLangs);
    }

    const resolved = candidate ?? initialLocale;
    if (resolved !== initialLocale || !dictionaryCache[resolved]) {
      queueMicrotask(() => {
        applyResolvedLocale(resolved, () => active);
      });
    } else {
      persistLocaleClient(resolved, dictionaryCache[resolved]);
    }
    return () => {
      active = false;
    };
  }, [initialLocale, initialMessages, applyResolvedLocale]);

  const setLocale = useCallback(
    (next: AppLocale) => {
      const normalized = normalizeLocale(next);
      applyResolvedLocale(normalized);
    },
    [applyResolvedLocale]
  );

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
      if (messages?.['meta.title']) {
        document.title = messages['meta.title'];
      }
    }
  }, [locale, messages]);

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) => {
      const template = messages?.[key] ?? dictionaryCache[DEFAULT_LOCALE]?.[key] ?? String(key);
      return interpolateTranslation(template, vars);
    },
    [messages]
  );

  const formatDateTime = useCallback(
    (
      value: string | number | Date | null | undefined,
      options?: Intl.DateTimeFormatOptions
    ) => formatLocalizedDateTime(locale, value, options),
    [locale]
  );

  const formatNumber = useCallback(
    (value: number, options?: Intl.NumberFormatOptions) =>
      formatLocalizedNumber(locale, value, options),
    [locale]
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      intlLocale: getIntlLocale(locale),
      setLocale,
      t,
      formatDateTime,
      formatNumber,
    }),
    [locale, setLocale, t, formatDateTime, formatNumber]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    return {
      locale: DEFAULT_LOCALE,
      intlLocale: getIntlLocale(DEFAULT_LOCALE),
      setLocale: () => {},
      t: (key, vars) =>
        interpolateTranslation(dictionaryCache[DEFAULT_LOCALE]?.[key] ?? String(key), vars),
      formatDateTime: (value, options) =>
        formatLocalizedDateTime(DEFAULT_LOCALE, value, options),
      formatNumber: (value, options) =>
        formatLocalizedNumber(DEFAULT_LOCALE, value, options),
    };
  }
  return ctx;
}
