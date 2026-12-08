import { describe, expect, it } from 'vitest';
import { fr } from '@/i18n/fr';
import { en } from '@/i18n/en';
import { getDictionary, interpolate, normalizeLocale } from '@/i18n';

function collectKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectKeys(v as Record<string, unknown>, full));
    } else {
      keys.push(full);
    }
  }
  return keys.sort();
}

describe('Système bilingue FR / EN', () => {
  it('garantit une parité stricte à 100 % entre les clés FR et EN', () => {
    const frKeys = collectKeys(fr as unknown as Record<string, unknown>);
    const enKeys = collectKeys(en as unknown as Record<string, unknown>);
    expect(enKeys).toEqual(frKeys);
    expect(frKeys.length).toBeGreaterThan(150);
  });

  it('ne contient aucune traduction vide dans FR ou EN', () => {
    for (const [lang, dict] of [
      ['FR', fr],
      ['EN', en],
    ] as const) {
      const check = (node: Record<string, unknown>, path = '') => {
        for (const [k, v] of Object.entries(node)) {
          const p = path ? `${path}.${k}` : k;
          if (typeof v === 'string') {
            expect(v.trim().length, `${lang}:${p} should not be empty`).toBeGreaterThan(0);
          } else if (v && typeof v === 'object') {
            check(v as Record<string, unknown>, p);
          }
        }
      };
      check(dict as unknown as Record<string, unknown>);
    }
  });

  it('utilise FR par défaut et interpole les variables proprement', () => {
    expect(normalizeLocale(undefined)).toBe('FR');
    expect(normalizeLocale('en')).toBe('EN');
    expect(getDictionary('FR').home.heroTitle).toBe('Un parcours. Des rencontres. Une communauté.');
    expect(interpolate('Page {page} sur {total}', { page: 2, total: 5 })).toBe('Page 2 sur 5');
  });
});
