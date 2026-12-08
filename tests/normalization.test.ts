import { describe, expect, it } from 'vitest';
import {
  looksLikePhoneQuery,
  maskPhone,
  normalizeName,
  normalizePhone,
  sanitizePostgrestFilterValue,
  scoreNameMatch,
} from '@/lib/normalization';

describe('Normalisation des noms & recherche tolérante', () => {
  it('supprime les accents, uniformise la casse et les espaces multiples', () => {
    expect(normalizeName('  Éléonore   MBÀ-Ndiaye  ')).toBe('eleonore mba ndiaye');
    expect(normalizeName("Cœur d'Or")).toBe('coeur d or');
  });

  it('reconnaît un nom quel que soit l ordre prénom/nom, les accents ou la casse', () => {
    const target = normalizeName('KAMGA Élodie-Claire');
    expect(scoreNameMatch('kamga elodie claire', target)).toBe(100);
    expect(scoreNameMatch('Élodie Kamga', target)).toBeGreaterThanOrEqual(85);
    expect(scoreNameMatch('elod kam', target)).toBeGreaterThanOrEqual(75);
    expect(scoreNameMatch('Dupont Jean', target)).toBe(0);
  });

  it('rejette les requêtes trop courtes (anti-énumération) et neutralise les wildcards/filtres PostgREST', () => {
    expect(scoreNameMatch('a', 'aboubakar')).toBe(0);
    expect(scoreNameMatch(' ', 'aboubakar')).toBe(0);
    expect(normalizeName('%%%')).toBe('');
    expect(sanitizePostgrestFilterValue('kamga,role.eq.PARRAIN%_(x)')).toBe('kamga role.eq.PARRAIN x');
  });
});

describe('Normalisation des numéros de téléphone', () => {
  it('normalise toutes les variantes camerounaises vers un format canonique unique', () => {
    const variants = [
      '+237690123456',
      '+237 690 12 34 56',
      '237690123456',
      '237-690-12-34-56',
      '00237 690.12.34.56',
      '690123456',
      '690 12 34 56',
      '(+237) 690 12 34 56',
    ];

    for (const raw of variants) {
      const res = normalizePhone(raw);
      expect(res.valid, `variant "${raw}" should be valid`).toBe(true);
      expect(res.normalized).toBe('+237690123456');
      expect(res.display).toBe('+237 690 12 34 56');
    }
  });

  it('ne confond jamais deux numéros différents', () => {
    const a = normalizePhone('690123456');
    const b = normalizePhone('690123457');
    expect(a.normalized).not.toBe(b.normalized);
  });

  it('rejette les numéros invalides, vides ou contenant des lettres', () => {
    expect(normalizePhone('').valid).toBe(false);
    expect(normalizePhone('12345').valid).toBe(false);
    expect(normalizePhone('69012345').valid).toBe(false); // 8 chiffres
    expect(normalizePhone('+237 690 12 34').valid).toBe(false);
    expect(normalizePhone('69012ABCD').valid).toBe(false);
    expect(normalizePhone('590123456').valid).toBe(false); // ne commence pas par 6 ou 2
  });

  it('masque correctement les numéros pour les résultats publics', () => {
    expect(maskPhone('+237690123456')).toBe('+237 6** *** *56');
  });

  it('détecte automatiquement une requête téléphonique vs nominative', () => {
    expect(looksLikePhoneQuery('+237 690 12 34 56')).toBe(true);
    expect(looksLikePhoneQuery('690123456')).toBe(true);
    expect(looksLikePhoneQuery('Ndiaye Paul')).toBe(false);
    expect(looksLikePhoneQuery('Paul 690')).toBe(false);
  });
});
