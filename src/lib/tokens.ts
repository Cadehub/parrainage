import crypto from 'crypto';
import type { ParticipantRole } from '@/types/database';

export interface AccessTokenPayload {
  pid: string;
  role: ParticipantRole;
  exp: number;
  verifiedByPhone?: boolean;
}

const DEFAULT_TTL_SECONDS = 60 * 30; // 30 minutes

function getSigningSecret(): string {
  const secret = process.env.ATTESTATION_SIGNING_SECRET;
  if (secret && secret.length >= 16) {
    return secret;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('ATTESTATION_SIGNING_SECRET doit être configuré en production (>= 16 caractères).');
  }
  // Secret déterministe de développement/test uniquement (jamais utilisé en prod)
  return 'dev-only-iut-gi-parrainage-signing-secret-change-me';
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

/**
 * Crée un jeton d'accès opaque signé HMAC-SHA256 pour empêcher l'énumération
 * d'identifiants sur /filleul/[identifiant], /parrain/[identifiant] et /api/public/attestation.
 */
export function createAccessToken(
  payload: Omit<AccessTokenPayload, 'exp'>,
  ttlSeconds: number = DEFAULT_TTL_SECONDS
): string {
  const fullPayload: AccessTokenPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encodedPayload = base64UrlEncode(JSON.stringify(fullPayload));
  const signature = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encodedPayload)
    .digest();
  const encodedSig = base64UrlEncode(signature);
  return `${encodedPayload}.${encodedSig}`;
}

export function verifyAccessToken(
  token: string,
  expectedRole?: ParticipantRole
): AccessTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encodedPayload, encodedSig] = parts;
  if (!encodedPayload || !encodedSig) return null;

  try {
    const expectedSig = crypto
      .createHmac('sha256', getSigningSecret())
      .update(encodedPayload)
      .digest();
    const providedSig = base64UrlDecode(encodedSig);

    if (expectedSig.length !== providedSig.length) return null;
    if (!crypto.timingSafeEqual(expectedSig, providedSig)) return null;

    const decoded = JSON.parse(base64UrlDecode(encodedPayload).toString('utf8')) as AccessTokenPayload;
    if (!decoded || typeof decoded.pid !== 'string' || typeof decoded.exp !== 'number') {
      return null;
    }
    if (decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    if (expectedRole && decoded.role !== expectedRole) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}
