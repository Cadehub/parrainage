import { describe, expect, it } from 'vitest';
import { AppError } from '@/lib/errors';
import {
  DEFAULT_LOGO_GI_URL,
  DEFAULT_LOGO_IUT_URL,
  isSafeLogoUrl,
  resolveSafeLogoUrl,
} from '@/lib/platform-defaults';
import { fetchAllRows, SUPABASE_PAGE_SIZE } from '@/lib/supabase/admin';
import { safeLogoPathSchema } from '@/lib/validation';

describe('Pagination Supabase (fetchAllRows > 1 000 lignes)', () => {
  it('retourne un tableau vide en une seule requête lorsque la table est vide', async () => {
    const ranges: Array<[number, number]> = [];
    const rows = await fetchAllRows<{ id: string }>(async (from, to) => {
      ranges.push([from, to]);
      return { data: [], error: null };
    });

    expect(rows).toEqual([]);
    expect(ranges).toEqual([[0, SUPABASE_PAGE_SIZE - 1]]);
  });

  it('lit toutes les tranches au-delà de 1 000 lignes (ex. 2 350 lignes)', async () => {
    const dataset = Array.from({ length: 2350 }, (_, i) => ({ id: `row-${i}` }));
    const ranges: Array<[number, number]> = [];

    const rows = await fetchAllRows<{ id: string }>(async (from, to) => {
      ranges.push([from, to]);
      return { data: dataset.slice(from, to + 1), error: null };
    });

    expect(rows).toHaveLength(2350);
    expect(rows[0]?.id).toBe('row-0');
    expect(rows[2349]?.id).toBe('row-2349');
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });

  it('gère proprement la frontière exacte d’une page complète (1 000 lignes)', async () => {
    const dataset = Array.from({ length: 1000 }, (_, i) => ({ id: `exact-${i}` }));
    const ranges: Array<[number, number]> = [];

    const rows = await fetchAllRows<{ id: string }>(async (from, to) => {
      ranges.push([from, to]);
      return { data: dataset.slice(from, to + 1), error: null };
    });

    expect(rows).toHaveLength(1000);
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  it('lève une AppError 500 DB_ERROR dès qu’une page retourne une erreur SQL', async () => {
    await expect(
      fetchAllRows<{ id: string }>(
        async (from, to) => {
          if (from === 0) {
            return {
              data: Array.from({ length: to - from + 1 }, (_, i) => ({ id: `ok-${i}` })),
              error: null,
            };
          }
          return { data: null, error: { message: 'connection reset', code: '08006' } };
        },
        { pageSize: 10, errorMessage: 'Erreur SQL de test.' }
      )
    ).rejects.toMatchObject({
      name: 'AppError',
      statusCode: 500,
      code: 'DB_ERROR',
      message: 'Erreur SQL de test.',
    });

    await expect(
      fetchAllRows<{ id: string }>(async () => ({
        data: null,
        error: { message: 'boom' },
      }))
    ).rejects.toBeInstanceOf(AppError);
  });

  it('gère data: null sans erreur comme fin de pagination', async () => {
    const rows = await fetchAllRows<{ id: string }>(async () => ({
      data: null,
      error: null,
    }));
    expect(rows).toEqual([]);
  });

  it('lève une erreur DB_PAGINATION_LIMIT si maxPages est atteint avec des tranches pleines (pas de troncature silencieuse)', async () => {
    const dataset = Array.from({ length: 30 }, (_, i) => ({ id: `cap-${i}` }));
    await expect(
      fetchAllRows<{ id: string }>(
        async (from, to) => ({
          data: dataset.slice(from, to + 1),
          error: null,
        }),
        { pageSize: 10, maxPages: 2, errorMessage: 'Lecture test' }
      )
    ).rejects.toMatchObject({
      statusCode: 500,
      code: 'DB_PAGINATION_LIMIT',
    });
  });
});

describe('Résolution sûre des URLs de logos (resolveSafeLogoUrl & safeLogoPathSchema)', () => {
  it('accepte les chemins locaux /images/... et les URLs https:// valides', () => {
    expect(resolveSafeLogoUrl('/images/logo_iut.png', DEFAULT_LOGO_IUT_URL)).toBe(
      '/images/logo_iut.png'
    );
    expect(resolveSafeLogoUrl('  /images/custom-gi_2027.webp  ', DEFAULT_LOGO_GI_URL)).toBe(
      '/images/custom-gi_2027.webp'
    );
    expect(
      resolveSafeLogoUrl('https://cdn.univ-douala.cm/logos/iut.png', DEFAULT_LOGO_IUT_URL)
    ).toBe('https://cdn.univ-douala.cm/logos/iut.png');
    expect(isSafeLogoUrl('https://cdn.univ-douala.cm/logos/iut.png')).toBe(true);
    expect(safeLogoPathSchema.safeParse('https://cdn.univ-douala.cm/logos/iut.png').success).toBe(
      true
    );
  });

  it('retombe sur le logo officiel par défaut et rejette dans Zod les valeurs vides, malformées ou dangereuses', () => {
    const invalidInputs = [
      '',
      '/images/../secret.png',
      'javascript:alert(1)',
      'http://insecure.example.com/logo.png',
      'data:image/png;base64,AAA',
      '/etc/passwd',
      'https://::invalid',
      'https://[broken',
      'https://',
    ];

    for (const candidate of invalidInputs) {
      expect(resolveSafeLogoUrl(candidate, DEFAULT_LOGO_IUT_URL), candidate).toBe(
        DEFAULT_LOGO_IUT_URL
      );
      expect(isSafeLogoUrl(candidate), candidate).toBe(false);
      expect(safeLogoPathSchema.safeParse(candidate).success, candidate).toBe(false);
    }

    expect(resolveSafeLogoUrl(null, DEFAULT_LOGO_GI_URL)).toBe(DEFAULT_LOGO_GI_URL);
  });
});
