/**
 * Normalisation des noms et numéros de téléphone (Cameroun / International)
 * pour la recherche tolérante, la déduplication CSV et le masquage de confidentialité.
 */

export function normalizeName(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/œ/gi, 'oe')
    .replace(/æ/gi, 'ae')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Neutralise les méta-caractères PostgREST / SQL ILIKE (%, _, \, ,, (, ))
 * pour prévenir l'injection de filtres et les recherches wildcard abusives.
 */
export function sanitizePostgrestFilterValue(input: string): string {
  return input
    .replace(/[,()\\*]/g, ' ')
    .replace(/[%_]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeNormalizedName(input: string): string[] {
  const norm = normalizeName(input);
  if (!norm) return [];
  return norm.split(' ').filter((t) => t.length > 0);
}

/**
 * Calcule un score de pertinence entre une requête utilisateur et un nom normalisé.
 * Gère les accents, la casse, les espaces multiples et l'ordre inversé nom/prénom.
 */
export function scoreNameMatch(query: string, targetNormalizedName: string): number {
  const qNorm = normalizeName(query);
  if (!qNorm || qNorm.length < 2) return 0;

  if (targetNormalizedName === qNorm) return 100;
  if (targetNormalizedName.startsWith(qNorm)) return 90;

  const qTokens = tokenizeNormalizedName(qNorm);
  const tTokens = tokenizeNormalizedName(targetNormalizedName);
  if (qTokens.length === 0 || tTokens.length === 0) return 0;

  // Tous les mots saisis correspondent à des mots (ou préfixes de mots) du nom complet
  const allTokensExact = qTokens.every((qt) => tTokens.includes(qt));
  if (allTokensExact) {
    return qTokens.length === tTokens.length ? 95 : 85;
  }

  const allTokensPrefix = qTokens.every((qt) => tTokens.some((tt) => tt.startsWith(qt)));
  if (allTokensPrefix) return 75;

  if (targetNormalizedName.includes(qNorm)) return 65;

  // Correspondance partielle si au moins 2 tokens ou 1 token >= 3 chars match en sous-chaîne
  const allTokensSubstring =
    qTokens.every((qt) => qt.length >= 2 && tTokens.some((tt) => tt.includes(qt)));
  if (allTokensSubstring) return 50;

  return 0;
}

export interface NormalizedPhoneResult {
  valid: boolean;
  normalized: string | null;
  display: string | null;
  reason?: string;
}

/**
 * Normalise un numéro de téléphone (formats camerounais prioritaires + internationaux E.164).
 * Formats camerounais acceptés :
 *  - +237 6XX XX XX XX -> +2376XXXXXXXX
 *  - 237 6XX XX XX XX  -> +2376XXXXXXXX
 *  - 00237 6XX XX XX XX -> +2376XXXXXXXX
 *  - 6XX XX XX XX      -> +2376XXXXXXXX (9 chiffres commençant par 6 ou 2)
 *  - Séparateurs espaces, tirets, points, parenthèses ignorés.
 * Ne confond jamais deux numéros distincts et rejette les valeurs invalides.
 */
export function normalizePhone(raw: string): NormalizedPhoneResult {
  if (!raw || typeof raw !== 'string') {
    return { valid: false, normalized: null, display: null, reason: 'Numéro vide' };
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, normalized: null, display: null, reason: 'Numéro vide' };
  }

  // Rejette les lettres (sauf préfixes/espaces/séparateurs autorisés)
  if (/[a-zA-Z]/.test(trimmed)) {
    return {
      valid: false,
      normalized: null,
      display: null,
      reason: 'Le numéro ne doit pas contenir de lettres',
    };
  }

  const hasLeadingPlus = trimmed.startsWith('+');
  const digitsOnly = trimmed.replace(/\D/g, '');

  if (digitsOnly.length < 8 || digitsOnly.length > 15) {
    return {
      valid: false,
      normalized: null,
      display: null,
      reason: 'Longueur du numéro invalide',
    };
  }

  // Format international avec 00
  let workingDigits = digitsOnly;
  let explicitIntl = hasLeadingPlus;
  if (!hasLeadingPlus && workingDigits.startsWith('00')) {
    workingDigits = workingDigits.slice(2);
    explicitIntl = true;
  }

  // Cas Cameroun : 9 chiffres locaux commençant par 6 (mobile) ou 2 (fixe)
  if (!explicitIntl && workingDigits.length === 9 && /^[62]\d{8}$/.test(workingDigits)) {
    const normalized = `+237${workingDigits}`;
    return {
      valid: true,
      normalized,
      display: formatCameroonDisplay(workingDigits),
    };
  }

  // Cas Cameroun avec indicatif 237 + 9 chiffres commençant par 6 ou 2
  if (workingDigits.length === 12 && /^237[62]\d{8}$/.test(workingDigits)) {
    const local = workingDigits.slice(3);
    const normalized = `+237${local}`;
    return {
      valid: true,
      normalized,
      display: formatCameroonDisplay(local),
    };
  }

  // Rejette un indicatif 237 suivi d'un mauvais nombre de chiffres
  if (workingDigits.startsWith('237')) {
    return {
      valid: false,
      normalized: null,
      display: null,
      reason: 'Numéro camerounais invalide (9 chiffres attendus après 237)',
    };
  }

  // Autres numéros internationaux E.164 explicites (+ ou 00, 10 à 15 chiffres)
  if (explicitIntl && workingDigits.length >= 10 && workingDigits.length <= 15) {
    return {
      valid: true,
      normalized: `+${workingDigits}`,
      display: `+${workingDigits}`,
    };
  }

  return {
    valid: false,
    normalized: null,
    display: null,
    reason: 'Format de numéro non reconnu (utilisez +237 6XX XX XX XX ou 6XX XX XX XX)',
  };
}

function formatCameroonDisplay(nineDigits: string): string {
  return `+237 ${nineDigits.slice(0, 1)}${nineDigits.slice(1, 3)} ${nineDigits.slice(3, 5)} ${nineDigits.slice(5, 7)} ${nineDigits.slice(7, 9)}`;
}

/**
 * Masque un numéro normalisé pour les résultats de recherche publics (confidentialité).
 * Ex: +237690123456 -> +237 6** *** 56
 */
export function maskPhone(normalizedPhone: string): string {
  const digits = normalizedPhone.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('237')) {
    const local = digits.slice(3);
    return `+237 ${local.slice(0, 1)}** *** *${local.slice(-2)}`;
  }
  if (digits.length >= 6) {
    return `+${digits.slice(0, 2)} *** ${digits.slice(-2)}`;
  }
  return '***';
}

export function looksLikePhoneQuery(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return false;
  const digits = trimmed.replace(/\D/g, '');
  const letters = trimmed.replace(/[^a-zA-ZÀ-ÿ]/g, '');
  return digits.length >= 6 && letters.length === 0;
}
