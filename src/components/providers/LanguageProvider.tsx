'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  getDictionary,
  interpolate,
  LOCALE_COOKIE_NAME,
  normalizeLocale,
  type Locale,
} from '@/i18n';
import type { Dictionary } from '@/i18n/fr';

interface LanguageContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  dict: Dictionary;
  t: (template: string, params?: Record<string, string | number>) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({
  initialLocale = 'FR',
  children,
}: {
  initialLocale?: Locale;
  children: React.ReactNode;
}) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(LOCALE_COOKIE_NAME);
      if (saved) {
        const parsed = normalizeLocale(saved);
        setLocaleState(parsed);
        document.documentElement.lang = parsed.toLowerCase();
      } else {
        document.documentElement.lang = initialLocale.toLowerCase();
      }
    } catch {
      document.documentElement.lang = initialLocale.toLowerCase();
    }
  }, [initialLocale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    document.documentElement.lang = next.toLowerCase();
    try {
      window.localStorage.setItem(LOCALE_COOKIE_NAME, next);
      document.cookie = `${LOCALE_COOKIE_NAME}=${next}; path=/; max-age=31536000; SameSite=Lax`;
    } catch {
      // ignore storage errors
    }
  }, []);

  const value = useMemo<LanguageContextValue>(
    () => ({
      locale,
      setLocale,
      dict: getDictionary(locale),
      t: interpolate,
    }),
    [locale, setLocale]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used within LanguageProvider');
  }
  return ctx;
}
