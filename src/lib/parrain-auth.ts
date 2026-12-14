import crypto from 'crypto';
import { cookies } from 'next/headers';
import { AppError } from '@/lib/errors';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import type { FiliereFamily } from '@/types/database';

export const PARRAIN_SESSION_COOKIE = 'parrain_session';
const SESSION_TTL_SECONDS = 60 * 60 * 4; // 4 heures

// Alphabet sans ambiguïté (sans O/0, I/1/L)
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

function getSessionSecret(): string {
  const secret = process.env.ATTESTATION_SIGNING_SECRET;
  if (secret && secret.length >= 16) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('ATTESTATION_SIGNING_SECRET doit être configuré en production.');
  }
  return 'dev-only-iut-gi-parrainage-signing-secret-change-me';
}

/**
 * Génère un code d'accès personnel lisible (ex: GI7K-M9Q4).
 * Le code en clair n'est jamais stocké en base : seul son hash scrypt salé est conservé.
 */
export function generatePersonalAccessCode(): string {
  const bytes = crypto.randomBytes(8);
  let raw = '';
  for (let i = 0; i < 8; i++) {
    raw += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

export function normalizeAccessCodeInput(code: string): string {
  return code.trim().toUpperCase().replace(/[\s-]+/g, '');
}

export function hashAccessCode(plainCode: string): string {
  const normalized = normalizeAccessCodeInput(plainCode);
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(normalized, salt, 32).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyAccessCodeHash(plainCode: string, storedHash: string | null | undefined): boolean {
  if (!plainCode || !storedHash) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;

  try {
    const normalized = normalizeAccessCodeInput(plainCode);
    const derived = crypto.scryptSync(normalized, salt, 32);
    const expected = Buffer.from(hexHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export interface ParrainSessionPayload {
  eid: string; // eligible_parrain_id
  cid: string; // campaign_id
  pid: string; // participant_id
  fam: FiliereFamily;
  ver: number; // access_code_version (pour révocation immédiate)
  exp: number;
}

function b64u(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function unb64u(input: string): Buffer {
  const norm = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  return Buffer.from(norm + pad, 'base64');
}

export function signParrainSession(payload: Omit<ParrainSessionPayload, 'exp'>): string {
  const full: ParrainSessionPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  const encoded = b64u(JSON.stringify(full));
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest();
  return `${encoded}.${b64u(sig)}`;
}

export function verifyParrainSessionToken(token: string | undefined | null): ParrainSessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  try {
    const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest();
    const providedSig = unb64u(sig);
    if (expectedSig.length !== providedSig.length) return null;
    if (!crypto.timingSafeEqual(expectedSig, providedSig)) return null;

    const decoded = JSON.parse(unb64u(encoded).toString('utf8')) as ParrainSessionPayload;
    if (
      !decoded ||
      typeof decoded.eid !== 'string' ||
      typeof decoded.cid !== 'string' ||
      typeof decoded.pid !== 'string' ||
      typeof decoded.ver !== 'number' ||
      typeof decoded.exp !== 'number'
    ) {
      return null;
    }
    if (decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return decoded;
  } catch {
    return null;
  }
}

export interface AuthenticatedParrainContext {
  eligibleParrainId: string;
  campaignId: string;
  participantId: string;
  family: FiliereFamily;
  canComplete: boolean;
}

/**
 * Vérifie côté serveur le cookie signé ET la validité active du parrain + version du code en base.
 * Garantit qu'un code révoqué ou réinitialisé invalide immédiatement toute session existante.
 */
export async function requireAuthenticatedParrain(): Promise<AuthenticatedParrainContext> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PARRAIN_SESSION_COOKIE)?.value;
  const payload = verifyParrainSessionToken(token);

  if (!payload) {
    throw new AppError(
      'Session parrain expirée ou invalide. Veuillez vous identifier avec votre code personnel.',
      401,
      'PARRAIN_UNAUTHORIZED'
    );
  }

  const supabase = createServiceSupabaseClient();
  const { data: eligible, error } = await supabase
    .from('eligible_parrains')
    .select('id, campaign_id, participant_id, family, status, access_code_version, access_code_hash, can_complete')
    .eq('id', payload.eid)
    .maybeSingle();

  if (error || !eligible) {
    throw new AppError('Profil parrain introuvable.', 401, 'PARRAIN_UNAUTHORIZED');
  }

  if (
    eligible.status !== 'ACTIVE' ||
    eligible.access_code_version !== payload.ver
  ) {
    throw new AppError(
      'Session parrain expirée ou révoquée. Veuillez resélectionner votre profil.',
      401,
      'PARRAIN_SESSION_REVOKED'
    );
  }

  return {
    eligibleParrainId: eligible.id,
    campaignId: eligible.campaign_id,
    participantId: eligible.participant_id,
    family: eligible.family as FiliereFamily,
    canComplete: Boolean(eligible.can_complete),
  };
}
