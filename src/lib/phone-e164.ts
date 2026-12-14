import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { isScientificNotationPhone } from '@/lib/normalization';

export type E164Status = 'VALID' | 'MISSING' | 'INVALID';

export interface E164ParseResult {
  status: E164Status;
  e164: string | null;
  whatsappDigits: string | null;
  whatsappJid: string | null;
  reason: string | null;
}

export interface MultiE164Result {
  primary: E164ParseResult;
  secondaryE164s: string[];
  allE164s: string[];
}

function parseSinglePhoneToE164(raw: string): E164ParseResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { status: 'MISSING', e164: null, whatsappDigits: null, whatsappJid: null, reason: 'Numéro vide' };
  }

  if (isScientificNotationPhone(trimmed)) {
    return {
      status: 'INVALID',
      e164: null,
      whatsappDigits: null,
      whatsappJid: null,
      reason: 'Notation scientifique Excel tronquée',
    };
  }

  // Nettoyer préfixe 00 -> +
  let candidate = trimmed.replace(/[\s().-]+/g, '');
  if (candidate.startsWith('00')) {
    candidate = `+${candidate.slice(2)}`;
  }

  // Si commence par 237 sans +
  if (!candidate.startsWith('+') && candidate.startsWith('237') && candidate.length >= 12) {
    candidate = `+${candidate}`;
  }

  const parsed = parsePhoneNumberFromString(candidate, 'CM');
  if (!parsed || !parsed.isValid()) {
    return {
      status: 'INVALID',
      e164: null,
      whatsappDigits: null,
      whatsappJid: null,
      reason: 'Format E.164 invalide',
    };
  }

  const e164 = parsed.number;
  const digits = e164.replace(/^\+/, '');
  return {
    status: 'VALID',
    e164,
    whatsappDigits: digits,
    whatsappJid: `${digits}@s.whatsapp.net`,
    reason: null,
  };
}

/**
 * Normalise un champ téléphone pouvant contenir plusieurs numéros séparés par "/", ";", "|" ou ",".
 * Retourne le numéro principal E.164 et la liste des numéros secondaires valides.
 */
export function parseMultiplePhonesToE164(raw: string | null | undefined): MultiE164Result {
  if (!raw || typeof raw !== 'string' || !raw.trim()) {
    return {
      primary: { status: 'MISSING', e164: null, whatsappDigits: null, whatsappJid: null, reason: 'Numéro absent' },
      secondaryE164s: [],
      allE164s: [],
    };
  }

  const parts = raw
    .split(/[\/;|,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return {
      primary: { status: 'MISSING', e164: null, whatsappDigits: null, whatsappJid: null, reason: 'Numéro vide' },
      secondaryE164s: [],
      allE164s: [],
    };
  }

  const validResults: E164ParseResult[] = [];
  for (const part of parts) {
    const res = parseSinglePhoneToE164(part);
    if (res.status === 'VALID' && res.e164) {
      if (!validResults.some((v) => v.e164 === res.e164)) {
        validResults.push(res);
      }
    }
  }

  if (validResults.length === 0) {
    return {
      primary: parseSinglePhoneToE164(parts[0]!),
      secondaryE164s: [],
      allE164s: [],
    };
  }

  return {
    primary: validResults[0]!,
    secondaryE164s: validResults.slice(1).map((v) => v.e164!),
    allE164s: validResults.map((v) => v.e164!),
  };
}

/**
 * Normalise un numéro de téléphone au format international E.164 via libphonenumber-js.
 * Gère également les champs contenant plusieurs numéros séparés par "/".
 */
export function normalizePhoneToE164(raw: string | null | undefined): E164ParseResult {
  return parseMultiplePhonesToE164(raw).primary;
}

/**
 * Retourne null pour les groupes (@g.us) ou LID (@lid) qui doivent être résolus séparément.
 */
export function extractE164FromJid(jid: string | null | undefined): string | null {
  if (!jid || typeof jid !== 'string') return null;
  const clean = jid.trim().toLowerCase();
  if (clean.endsWith('@g.us') || clean.endsWith('@broadcast') || clean.endsWith('@newsletter')) {
    return null;
  }
  if (clean.endsWith('@lid')) {
    return null;
  }
  const userPart = clean.split('@')[0]?.split(':')[0]?.replace(/\D/g, '') ?? '';
  if (!userPart || userPart.length < 8) return null;
  const parsed = normalizePhoneToE164(`+${userPart}`);
  return parsed.status === 'VALID' ? parsed.e164 : null;
}
