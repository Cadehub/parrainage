import { NextRequest, NextResponse } from 'next/server';
import { getFiliereFamily } from '@/lib/campaign-rules';
import { AppError, handleApiError } from '@/lib/errors';
import {
  looksLikePhoneQuery,
  normalizeName,
  normalizePhone,
  scoreNameMatch,
} from '@/lib/normalization';
import { requireAuthenticatedParrain } from '@/lib/parrain-auth';
import { createServiceSupabaseClient, fetchAllRows } from '@/lib/supabase/admin';
import { parrainFilleulSearchSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuthenticatedParrain();
    const body = await request.json();
    const { query } = parrainFilleulSearchSchema.parse(body);

    const supabase = createServiceSupabaseClient();

    // Affiche tous les filleuls disponibles (GI et GRT), sauf ceux déjà réservés par un autre parrain
    const [filleuls, allocations] = await Promise.all([
      fetchAllRows<{
        id: string;
        full_name: string | null;
        normalized_name: string | null;
        phone: string | null;
        phone_raw: string | null;
        normalized_phone: string | null;
        secondary_normalized_phones: string[] | null;
        filiere: string | null;
        niveau: string | null;
        formation: string | null;
        family: string | null;
      }>((from, to) =>
        supabase
          .from('participants')
          .select(
            'id, full_name, normalized_name, phone, phone_raw, normalized_phone, secondary_normalized_phones, filiere, niveau, formation, family'
          )
          .eq('role', 'FILLEUL')
          .order('full_name', { ascending: true })
          .range(from, to)
      ),
      fetchAllRows<{ filleul_id: string; eligible_parrain_id: string }>((from, to) =>
        supabase
          .from('campaign_allocations')
          .select('filleul_id, eligible_parrain_id')
          .eq('campaign_id', auth.campaignId)
          .in('status', ['RESERVED', 'VALIDATED'])
          .range(from, to)
      ),
    ]);

    const reservedByOthersSet = new Set(
      allocations
        .filter((a) => a.eligible_parrain_id !== auth.eligibleParrainId)
        .map((a) => a.filleul_id)
    );
    const reservedByMeSet = new Set(
      allocations
        .filter((a) => a.eligible_parrain_id === auth.eligibleParrainId)
        .map((a) => a.filleul_id)
    );

    const trimmed = query.trim();
    const isPhone = trimmed.length > 0 && looksLikePhoneQuery(trimmed);
    const phoneNorm = isPhone ? normalizePhone(trimmed).normalized : null;
    const rawDigits = trimmed.replace(/\D/g, '');
    const normQuery = normalizeName(trimmed);

    const results = filleuls
      .filter((f) => !reservedByOthersSet.has(f.id))
      .map((f) => {
        let score = 1;
        if (trimmed.length > 0) {
          if (isPhone) {
            const allPhones = [f.normalized_phone, ...(f.secondary_normalized_phones ?? [])].filter(
              Boolean
            ) as string[];
            if (phoneNorm && allPhones.includes(phoneNorm)) {
              score = 100;
            } else if (rawDigits.length >= 3) {
              const joined = `${f.phone_raw ?? ''} ${f.phone ?? ''} ${f.normalized_phone ?? ''}`.replace(/\D/g, '');
              score = joined.includes(rawDigits) ? 80 : 0;
            } else {
              score = 0;
            }
          } else if (normQuery.length >= 1) {
            const normTarget = f.normalized_name || normalizeName(f.full_name);
            score = scoreNameMatch(trimmed, normTarget);
            if (score === 0 && normTarget.includes(normQuery)) {
              score = 40;
            }
          }
        }

        const resolvedFamily = f.family ?? getFiliereFamily(f.filiere) ?? 'GI';
        return {
          id: f.id,
          full_name: f.full_name ?? 'Sans nom',
          phone: f.phone ?? f.phone_raw ?? null,
          filiere: f.filiere ?? resolvedFamily,
          niveau: f.niveau ?? '1',
          formation: f.formation ?? null,
          family: resolvedFamily,
          already_allocated: reservedByMeSet.has(f.id),
          score,
        };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.full_name.localeCompare(b.full_name))
      .slice(0, trimmed.length === 0 ? 1000 : 200)
      .map((item) => ({
        id: item.id,
        full_name: item.full_name,
        phone: item.phone,
        filiere: item.filiere,
        niveau: item.niveau,
        formation: item.formation,
        family: item.family,
        already_allocated: item.already_allocated,
      }));

    return NextResponse.json({
      family: auth.family,
      total_in_family: filleuls.length,
      unavailable_ids: Array.from(reservedByOthersSet),
      results,
    });
  } catch (error) {
    if (error instanceof AppError) return handleApiError(error);
    return handleApiError(error);
  }
}
