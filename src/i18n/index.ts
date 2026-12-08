import { fr, type Dictionary } from '@/i18n/fr';
import { en } from '@/i18n/en';

export type Locale = 'FR' | 'EN';

export const DICTIONARIES: Record<Locale, Dictionary> = {
  FR: fr,
  EN: en,
};

export const LOCALE_COOKIE_NAME = 'gi_locale';

export function normalizeLocale(value: string | null | undefined): Locale {
  return value?.toUpperCase() === 'EN' ? 'EN' : 'FR';
}

export function getDictionary(locale: Locale): Dictionary {
  return DICTIONARIES[locale] ?? fr;
}

export function interpolate(
  template: string,
  params?: Record<string, string | number>
): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    params[key] !== undefined ? String(params[key]) : `{${key}}`
  );
}
