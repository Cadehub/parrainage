import { NextRequest, NextResponse } from 'next/server';
import type { Participant, PublicSearchCandidate } from '@/types/database';
import { AppError, handleApiError } from '@/lib/errors';
import {
  looksLikePhoneQuery,
  maskPhone,
  normalizeName,
  normalizePhone,
  sanitizePostgrestFilterValue,
  scoreNameMatch,
  tokenizeNormalizedName,
} from '@/lib/normalization';
import { checkRateLimit, getClientIpFromHeaders, RATE_LIMITS } from '@/lib/rate-limit';
import { isSupabaseServiceConfigured } from '@/lib/supabase/config';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { createAccessToken } from '@/lib/tokens';
import { publicSearchSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

const MAX_PUBLIC_CANDIDATES = 5;

export async function POST(request: NextRequest) {
  try {
    const ip = getClientIpFromHeaders(request.headers);
    const rate = checkRateLimit(`public_search:${ip}`, RATE_LIMITS.PUBLIC_SEARCH);
    if (!rate.allowed) {
      return NextResponse.json(
        {
          status: 'rate_limited',
          retryAfterSeconds: rate.retryAfterSeconds,
          error: {
            code: 'RATE_LIMITED',
            message: 'Trop de tentatives. Patientez quelques instants avant de réessayer.',
          },
        },
        {
          status: 429,
          headers: { 'Retry-After': String(rate.retryAfterSeconds) },
        }
      );
    }

    const body = await request.json();
    const parsed = publicSearchSchema.parse(body);

    if (!isSupabaseServiceConfigured()) {
      return NextResponse.json({
        status: 'not_configured',
        candidates: [],
      });
    }

    const supabase = createServiceSupabaseClient();
    const usePhoneMode =
      parsed.mode === 'phone' || (parsed.mode === 'auto' && looksLikePhoneQuery(parsed.query));

    if (usePhoneMode) {
      const phoneRes = normalizePhone(parsed.query);
      if (!phoneRes.valid || !phoneRes.normalized) {
        throw new AppError(
          phoneRes.reason ?? 'Format de numéro de téléphone invalide.',
          400,
          'INVALID_PHONE'
        );
      }

      const { data, error } = await supabase
        .from('participants')
        .select('id, full_name, filiere, niveau, langue, normalized_phone, role')
        .eq('role', parsed.role)
        .eq('normalized_phone', phoneRes.normalized)
        .limit(2);

      if (error) {
        throw new AppError('Erreur lors de la recherche.', 500, 'DB_ERROR');
      }

      const rows = (data ?? []) as Array<
        Pick<Participant, 'id' | 'full_name' | 'filiere' | 'niveau' | 'langue' | 'normalized_phone' | 'role'>
      >;

      if (rows.length === 0) {
        return NextResponse.json({ status: 'not_found', candidates: [] });
      }

      const candidates: PublicSearchCandidate[] = rows.map((p) => ({
        token: createAccessToken({ pid: p.id, role: p.role, verifiedByPhone: true }),
        full_name: p.full_name,
        filiere: p.filiere,
        niveau: p.niveau,
        langue: p.langue,
        masked_phone: maskPhone(p.normalized_phone),
      }));

      return NextResponse.json({
        status: candidates.length === 1 ? 'single' : 'multiple',
        candidates,
      });
    }

    // Recherche par nom (insensible à la casse, aux accents et aux variantes d'espaces)
    const normalizedQuery = normalizeName(parsed.query);
    const tokens = tokenizeNormalizedName(normalizedQuery);
    if (tokens.length === 0 || normalizedQuery.length < 2) {
      throw new AppError('Veuillez saisir au moins 2 caractères.', 400, 'QUERY_TOO_SHORT');
    }

    // Filtre DB via le token le plus spécifique (le plus long) pour limiter les lignes ramenées
    const anchorToken = sanitizePostgrestFilterValue(
      [...tokens].sort((a, b) => b.length - a.length)[0] ?? normalizedQuery
    );
    if (anchorToken.length < 2) {
      throw new AppError('Veuillez saisir au moins 2 caractères alphanumériques.', 400, 'QUERY_TOO_SHORT');
    }

    const { data, error } = await supabase
      .from('participants')
      .select('id, full_name, normalized_name, filiere, niveau, langue, normalized_phone, role')
      .eq('role', parsed.role)
      .ilike('normalized_name', `%${anchorToken}%`)
      .limit(30);

    if (error) {
      throw new AppError('Erreur lors de la recherche.', 500, 'DB_ERROR');
    }

    const rows = (data ?? []) as Array<
      Pick<
        Participant,
        'id' | 'full_name' | 'normalized_name' | 'filiere' | 'niveau' | 'langue' | 'normalized_phone' | 'role'
      >
    >;

    const scored = rows
      .map((p) => ({
        participant: p,
        score: scoreNameMatch(parsed.query, p.normalized_name),
      }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_PUBLIC_CANDIDATES);

    if (scored.length === 0) {
      return NextResponse.json({ status: 'not_found', candidates: [] });
    }

    const candidates: PublicSearchCandidate[] = scored.map(({ participant: p }) => ({
      token: createAccessToken({ pid: p.id, role: p.role, verifiedByPhone: false }),
      full_name: p.full_name,
      filiere: p.filiere,
      niveau: p.niveau,
      langue: p.langue,
      masked_phone: maskPhone(p.normalized_phone),
    }));

    return NextResponse.json({
      status: candidates.length === 1 ? 'single' : 'multiple',
      candidates,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
