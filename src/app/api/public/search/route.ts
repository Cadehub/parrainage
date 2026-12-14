import { NextRequest, NextResponse } from 'next/server';
import type { Assignment, Participant, PublicSearchCandidate } from '@/types/database';
import { AppError, handleApiError } from '@/lib/errors';
import {
  formatParrainIdentifier,
  isUsableHumanName,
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

const MAX_PUBLIC_CANDIDATES = 8;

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
      const rawDigits = parsed.query.replace(/\D/g, '');

      if (!phoneRes.valid && rawDigits.length < 8) {
        throw new AppError(
          phoneRes.reason ?? 'Format de numéro de téléphone invalide.',
          400,
          'INVALID_PHONE'
        );
      }

      const normTarget = phoneRes.normalized;
      let queryBuilder = supabase
        .from('participants')
        .select('id, full_name, filiere, niveau, langue, phone, phone_raw, normalized_phone, role')
        .eq('role', parsed.role);

      if (normTarget) {
        queryBuilder = queryBuilder.or(
          `normalized_phone.eq.${normTarget},secondary_normalized_phones.cs.{${normTarget}}`
        );
      } else {
        const safeDigits = sanitizePostgrestFilterValue(rawDigits);
        queryBuilder = queryBuilder.ilike('phone_raw', `%${safeDigits}%`);
      }

      const { data, error } = await queryBuilder.limit(MAX_PUBLIC_CANDIDATES);

      if (error) {
        throw new AppError('Erreur lors de la recherche.', 500, 'DB_ERROR');
      }

      const rows = (data ?? []) as Array<
        Pick<
          Participant,
          | 'id'
          | 'full_name'
          | 'filiere'
          | 'niveau'
          | 'langue'
          | 'phone'
          | 'phone_raw'
          | 'normalized_phone'
          | 'role'
        >
      >;

      const candidates: PublicSearchCandidate[] = rows.map((p) => {
        const displayName =
          p.role === 'PARRAIN'
            ? formatParrainIdentifier(p, p.phone_raw).displayTitle
            : isUsableHumanName(p.full_name)
              ? p.full_name.trim()
              : p.phone_raw || p.phone || 'Étudiant';

        return {
          token: createAccessToken({ pid: p.id, role: p.role, verifiedByPhone: true }),
          full_name: displayName,
          filiere: p.filiere,
          niveau: p.niveau,
          langue: p.langue,
          masked_phone: maskPhone(p.normalized_phone ?? p.phone_raw ?? p.phone),
        };
      });

      // Si un parrain recherche son numéro et qu'il est uniquement référencé par numéro
      // dans les fichiers officiels d'attribution (parrain_id IS NULL), lui permettre quand même
      // de consulter la liste de ses filleuls attribués !
      if (parsed.role === 'PARRAIN' && candidates.length === 0) {
        let assignQuery = supabase
          .from('assignments')
          .select('id, parrain_phone_raw, parrain_phone_normalized')
          .eq('status', 'ACTIVE')
          .is('parrain_id', null);

        if (normTarget) {
          assignQuery = assignQuery.eq('parrain_phone_normalized', normTarget);
        } else {
          const safeDigits = sanitizePostgrestFilterValue(rawDigits);
          assignQuery = assignQuery.ilike('parrain_phone_raw', `%${safeDigits}%`);
        }

        const { data: unmatchedAssigns } = await assignQuery.limit(1);
        const firstMatch = (unmatchedAssigns ?? [])[0] as
          | Pick<Assignment, 'id' | 'parrain_phone_raw' | 'parrain_phone_normalized'>
          | undefined;

        if (firstMatch) {
          const phoneKey = firstMatch.parrain_phone_normalized ?? firstMatch.parrain_phone_raw!;
          const rawDisplay = firstMatch.parrain_phone_raw ?? phoneKey;
          candidates.push({
            token: createAccessToken({
              pid: `phone:${phoneKey}`,
              role: 'PARRAIN',
              verifiedByPhone: true,
            }),
            full_name: `Parrain : ${rawDisplay}`,
            filiere: null,
            niveau: null,
            langue: null,
            masked_phone: maskPhone(phoneKey),
          });
        }
      }

      if (candidates.length === 0) {
        return NextResponse.json({ status: 'not_found', candidates: [] });
      }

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

    const anchorToken = sanitizePostgrestFilterValue(
      [...tokens].sort((a, b) => b.length - a.length)[0] ?? normalizedQuery
    );
    if (anchorToken.length < 2) {
      throw new AppError('Veuillez saisir au moins 2 caractères alphanumériques.', 400, 'QUERY_TOO_SHORT');
    }

    const { data, error } = await supabase
      .from('participants')
      .select(
        'id, full_name, normalized_name, filiere, niveau, langue, phone, phone_raw, normalized_phone, role'
      )
      .eq('role', parsed.role)
      .not('normalized_name', 'is', null)
      .ilike('normalized_name', `%${anchorToken}%`)
      .limit(30);

    if (error) {
      throw new AppError('Erreur lors de la recherche.', 500, 'DB_ERROR');
    }

    const rows = (data ?? []) as Array<
      Pick<
        Participant,
        | 'id'
        | 'full_name'
        | 'normalized_name'
        | 'filiere'
        | 'niveau'
        | 'langue'
        | 'phone'
        | 'phone_raw'
        | 'normalized_phone'
        | 'role'
      >
    >;

    const scored = rows
      .filter((p) => isUsableHumanName(p.full_name))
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
      full_name: p.full_name!.trim(),
      filiere: p.filiere,
      niveau: p.niveau,
      langue: p.langue,
      masked_phone: maskPhone(p.normalized_phone ?? p.phone_raw ?? p.phone),
    }));

    return NextResponse.json({
      status: candidates.length === 1 ? 'single' : 'multiple',
      candidates,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
