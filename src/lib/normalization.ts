import type { ParticipantLangue } from '@/types/database';

/**
 * Normalisation des noms et numéros de téléphone (Cameroun / International)
 * pour la recherche tolérante, le rapprochement multi-fichiers CSV et la confidentialité.
 */

const INVALID_PLACEHOLDER_NAMES = new Set([
  'null',
  'undefined',
  'inconnu',
  'inconnue',
  'unknown',
  'nom non renseigne',
  'non renseigne',
  'non disponible',
  'indisponible',
  'n a',
  'na',
  'none',
  'aucun',
  'aucune',
]);

/**
 * Vérifie si un nom étudiant est réellement exploitable (rejette null, vide, "???", "Inconnu", etc.).
 * Ne reconstitue ni n'invente jamais un nom manquant ou corrompu.
 */
export function isUsableHumanName(input: string | null | undefined): input is string {
  if (!input || typeof input !== 'string') return false;
  const trimmed = input.trim();
  if (trimmed.length < 2) return false;
  // Rejette les chaînes composées majoritairement de '?' (encodage irrécupérable ex: "?????????? ????????")
  const letters = trimmed.replace(/[^a-zA-ZÀ-ÿ]/g, '');
  if (letters.length < 2) return false;
  if (/\?{3,}/.test(trimmed)) return false;

  const norm = normalizeName(trimmed);
  if (!norm || norm.length < 2) return false;
  if (INVALID_PLACEHOLDER_NAMES.has(norm)) return false;
  return true;
}

export function normalizeName(input: string | null | undefined): string {
  if (!input || typeof input !== 'string') return '';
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

export function tokenizeNormalizedName(input: string | null | undefined): string[] {
  const norm = normalizeName(input);
  if (!norm) return [];
  return norm.split(' ').filter((t) => t.length > 0);
}

/**
 * Calcule un score de pertinence entre une requête utilisateur et un nom normalisé.
 * Gère les accents, la casse, les espaces multiples et l'ordre inversé nom/prénom.
 */
export function scoreNameMatch(query: string, targetNormalizedName: string | null | undefined): number {
  if (!targetNormalizedName) return 0;
  const qNorm = normalizeName(query);
  if (!qNorm || qNorm.length < 2) return 0;

  if (targetNormalizedName === qNorm) return 100;
  if (targetNormalizedName.startsWith(qNorm)) return 90;

  const qTokens = tokenizeNormalizedName(qNorm);
  const tTokens = tokenizeNormalizedName(targetNormalizedName);
  if (qTokens.length === 0 || tTokens.length === 0) return 0;

  const allTokensExact = qTokens.every((qt) => tTokens.includes(qt));
  if (allTokensExact) {
    return qTokens.length === tTokens.length ? 95 : 85;
  }

  const allTokensPrefix = qTokens.every((qt) => tTokens.some((tt) => tt.startsWith(qt)));
  if (allTokensPrefix) return 75;

  if (targetNormalizedName.includes(qNorm)) return 65;

  const allTokensSubstring = qTokens.every(
    (qt) => qt.length >= 2 && tTokens.some((tt) => tt.includes(qt))
  );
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
 * Détecte une valeur numérique tronquée en notation scientifique Excel (ex: "2,37677E+11").
 * Les chiffres de fin ayant été perdus par Excel, un tel numéro ne doit jamais être reconstitué arbitrairement.
 */
export function isScientificNotationPhone(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== 'string') return false;
  return /^\s*[+-]?\d+[.,]\d+e[+-]?\d+\s*$/i.test(raw);
}

/**
 * Normalise un numéro de téléphone unique (formats camerounais prioritaires + internationaux E.164).
 */
export function normalizePhone(raw: string | null | undefined): NormalizedPhoneResult {
  if (!raw || typeof raw !== 'string') {
    return { valid: false, normalized: null, display: null, reason: 'Numéro vide' };
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, normalized: null, display: null, reason: 'Numéro vide' };
  }

  if (isScientificNotationPhone(trimmed)) {
    return {
      valid: false,
      normalized: null,
      display: null,
      reason: 'Numéro tronqué en notation scientifique Excel (précision perdue)',
    };
  }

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

  if (workingDigits.startsWith('237')) {
    return {
      valid: false,
      normalized: null,
      display: null,
      reason: 'Numéro camerounais invalide (9 chiffres attendus après 237)',
    };
  }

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

export interface ExtractedPhonesResult {
  rawTrimmed: string | null;
  primaryNormalized: string | null;
  primaryDisplay: string | null;
  secondaryNormalized: string[];
  allNormalized: string[];
  isScientificNotation: boolean;
  hasUnrecognizedSegment: boolean;
}

/**
 * Extrait et normalise un champ téléphone pouvant contenir plusieurs numéros séparés par `/` ou `|`
 * (ex: "6 94 99 86 36 /6 20 18 79 20", "671104689/682278361") tout en conservant la valeur originale.
 */
export function extractPhoneCandidates(raw: string | null | undefined): ExtractedPhonesResult {
  if (!raw || typeof raw !== 'string') {
    return {
      rawTrimmed: null,
      primaryNormalized: null,
      primaryDisplay: null,
      secondaryNormalized: [],
      allNormalized: [],
      isScientificNotation: false,
      hasUnrecognizedSegment: false,
    };
  }

  const rawTrimmed = raw.trim();
  if (!rawTrimmed) {
    return {
      rawTrimmed: null,
      primaryNormalized: null,
      primaryDisplay: null,
      secondaryNormalized: [],
      allNormalized: [],
      isScientificNotation: false,
      hasUnrecognizedSegment: false,
    };
  }

  if (isScientificNotationPhone(rawTrimmed)) {
    return {
      rawTrimmed,
      primaryNormalized: null,
      primaryDisplay: null,
      secondaryNormalized: [],
      allNormalized: [],
      isScientificNotation: true,
      hasUnrecognizedSegment: true,
    };
  }

  const segments = rawTrimmed
    .split(/[\/|;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const normalizedList: string[] = [];
  let primaryDisplay: string | null = null;
  let hasUnrecognizedSegment = false;

  for (const seg of segments) {
    const res = normalizePhone(seg);
    if (res.valid && res.normalized) {
      if (!normalizedList.includes(res.normalized)) {
        normalizedList.push(res.normalized);
      }
      if (!primaryDisplay && res.display) {
        primaryDisplay = res.display;
      }
    } else {
      hasUnrecognizedSegment = true;
    }
  }

  return {
    rawTrimmed,
    primaryNormalized: normalizedList[0] ?? null,
    primaryDisplay: segments.length > 1 ? rawTrimmed : (primaryDisplay ?? rawTrimmed),
    secondaryNormalized: normalizedList.slice(1),
    allNormalized: normalizedList,
    isScientificNotation: false,
    hasUnrecognizedSegment,
  };
}

function formatCameroonDisplay(nineDigits: string): string {
  return `+237 ${nineDigits.slice(0, 1)}${nineDigits.slice(1, 3)} ${nineDigits.slice(3, 5)} ${nineDigits.slice(5, 7)} ${nineDigits.slice(7, 9)}`;
}

/**
 * Masque un numéro normalisé ou brut pour les résultats de recherche publics (confidentialité).
 * Ex: +237690123456 -> +237 6** *** *56
 */
export function maskPhone(phoneOrNormalized: string | null | undefined): string {
  if (!phoneOrNormalized) return '';
  const digits = phoneOrNormalized.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('237')) {
    const local = digits.slice(3);
    return `+237 ${local.slice(0, 1)}** *** *${local.slice(-2)}`;
  }
  if (digits.length === 9) {
    return `${digits.slice(0, 1)}** *** *${digits.slice(-2)}`;
  }
  if (digits.length >= 6) {
    return `+${digits.slice(0, 2)} *** ${digits.slice(-2)}`;
  }
  return '';
}

export function looksLikePhoneQuery(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return false;
  const digits = trimmed.replace(/\D/g, '');
  const letters = trimmed.replace(/[^a-zA-ZÀ-ÿ]/g, '');
  return digits.length >= 6 && letters.length === 0;
}

export interface FormattedParrainIdentity {
  hasName: boolean;
  /**
   * Cas 1 (nom disponible) : nom complet du parrain (ex: "Françoise Kamga")
   * Cas 2 (nom indisponible) : "Parrain : 699123456" (ou "Mentor : 699123456" en EN)
   * Jamais "Nom non renseigné", "Inconnu", "null" ou "undefined".
   */
  displayTitle: string;
  contactPhone: string | null;
}

export function formatParrainIdentifier(
  parrain:
    | {
        full_name?: string | null;
        phone?: string | null;
        phone_raw?: string | null;
      }
    | null
    | undefined,
  fallbackRawPhone?: string | null,
  locale: ParticipantLangue = 'FR'
): FormattedParrainIdentity {
  const rawContact =
    fallbackRawPhone?.trim() ||
    parrain?.phone_raw?.trim() ||
    parrain?.phone?.trim() ||
    null;
  const displayContact = parrain?.phone?.trim() || rawContact;

  if (parrain && isUsableHumanName(parrain.full_name)) {
    return {
      hasName: true,
      displayTitle: parrain.full_name.trim(),
      contactPhone: displayContact,
    };
  }

  const label = locale === 'EN' ? 'Mentor' : 'Parrain';
  // Pour le Cas 2, privilégie le numéro original tel qu'il apparaît dans le fichier d'attribution
  const numberForTitle = rawContact || displayContact;
  return {
    hasName: false,
    displayTitle: numberForTitle ? `${label} : ${numberForTitle}` : label,
    contactPhone: numberForTitle,
  };
}
