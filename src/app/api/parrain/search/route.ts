import { NextRequest, NextResponse } from 'next/server';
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
import { createServiceSupabaseClient, fetchAllRows } from '@/lib/supabase/admin';
import { parrainSearchSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const ip = getClientIpFromHeaders(request.headers);
    const rate = checkRateLimit(`parrain-search:${ip}`, RATE_LIMITS.PARRAIN_SEARCH);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: { code: 'RATE_LIMITED', message: 'Trop de recherches. Veuillez patienter.' } },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } }
      );
    }

    const body = await request.json();
    const { query, form_token } = {
      ...parrainSearchSchema.parse(body),
      form_token: typeof body?.form_token === 'string' ? body.form_token.trim() : '',
    };

    const supabase = createServiceSupabaseClient();

    // Trouver la campagne correspondant au lien actif (ou la campagne active si déjà dans le portail)
    let campaignQuery = supabase
      .from('selection_campaigns')
      .select('id, status, name, form_link_active')
      .neq('status', 'FINALIZED');

    if (form_token) {
      campaignQuery = campaignQuery.eq('form_token', form_token);
    } else {
      campaignQuery = campaignQuery.order('created_at', { ascending: false }).limit(1);
    }

    const { data: campaign } = await campaignQuery.maybeSingle();

    if (!campaign || (form_token && !campaign.form_link_active)) {
      return NextResponse.json({ campaign: null, candidates: [] });
    }

    // Charger les parrains autorisés actifs de cette campagne avec leur fiche participant
    const rows = await fetchAllRows<{
      id: string;
      family: 'GI' | 'GRT';
      access_code_hash: string | null;
      can_complete: boolean;
      participant: {
        id: string;
        full_name: string | null;
        normalized_name: string | null;
        phone: string | null;
        phone_raw: string | null;
        normalized_phone: string | null;
        secondary_normalized_phones: string[] | null;
        filiere: string | null;
        niveau: string | null;
      } | null;
    }>((from, to) =>
      supabase
        .from('eligible_parrains')
        .select(
          'id, family, access_code_hash, can_complete, participant:participants!eligible_parrains_participant_id_fkey(id, full_name, normalized_name, phone, phone_raw, normalized_phone, secondary_normalized_phones, filiere, niveau)'
        )
        .eq('campaign_id', campaign.id)
        .eq('status', 'ACTIVE')
        .range(from, to)
        .returns<
          Array<{
            id: string;
            family: 'GI' | 'GRT';
            access_code_hash: string | null;
            can_complete: boolean;
            participant: {
              id: string;
              full_name: string | null;
              normalized_name: string | null;
              phone: string | null;
              phone_raw: string | null;
              normalized_phone: string | null;
              secondary_normalized_phones: string[] | null;
              filiere: string | null;
              niveau: string | null;
            } | null;
          }>
        >()
    );

    const isPhone = looksLikePhoneQuery(query);
    const phoneNorm = isPhone ? normalizePhone(query).normalized : null;
    const rawDigits = sanitizePostgrestFilterValue(query.replace(/\D/g, ''));
    const normQuery = normalizeName(query);
    const tokens = tokenizeNormalizedName(normQuery);

    if (!isPhone && tokens.length === 0) {
      throw new AppError('Veuillez saisir un nom ou un numéro valide.', 400, 'INVALID_QUERY');
    }

    const matched = rows
      .filter((r) => r.participant !== null)
      .map((r) => {
        const p = r.participant!;
        let score = 0;

        if (isPhone) {
          const allPhones = [p.normalized_phone, ...(p.secondary_normalized_phones ?? [])].filter(
            Boolean
          ) as string[];
          if (phoneNorm && allPhones.includes(phoneNorm)) {
            score = 100;
          } else if (rawDigits.length >= 4) {
            const rawJoined = `${p.phone_raw ?? ''} ${p.phone ?? ''} ${p.normalized_phone ?? ''}`.replace(/\D/g, '');
            if (rawJoined.includes(rawDigits)) score = 80;
          }
        } else {
          const normTarget = p.normalized_name || normalizeName(p.full_name);
          score = scoreNameMatch(query, normTarget);
          if (score === 0 && normQuery && normTarget.includes(normQuery)) {
            score = 40;
          }
        }

        return {
          eligible_parrain_id: r.id,
          full_name: p.full_name ?? 'Profil sans nom',
          masked_phone: maskPhone(p.normalized_phone ?? p.phone_raw ?? p.phone),
          filiere: p.filiere ?? r.family,
          family: r.family,
          niveau: p.niveau ?? '2',
          has_access_code: Boolean(r.access_code_hash),
          score,
        };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.full_name.localeCompare(b.full_name))
      .slice(0, 20)
      .map((item) => ({
        eligible_parrain_id: item.eligible_parrain_id,
        full_name: item.full_name,
        masked_phone: item.masked_phone,
        filiere: item.filiere,
        family: item.family,
        niveau: item.niveau,
        has_access_code: item.has_access_code,
      }));

    return NextResponse.json({
      campaign: {
        id: campaign.id,
        name: campaign.name,
        status: campaign.status,
      },
      candidates: matched,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
