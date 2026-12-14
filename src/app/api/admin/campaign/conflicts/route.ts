import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { createServiceSupabaseClient, fetchAllRows } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    await requireAdmin('VIEWER');
    const campaignId = request.nextUrl.searchParams.get('campaign_id');
    const supabase = createServiceSupabaseClient();

    let resolvedCampaignId = campaignId;
    if (!resolvedCampaignId) {
      const { data: camp } = await supabase
        .from('selection_campaigns')
        .select('id')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      resolvedCampaignId = camp?.id ?? null;
    }

    if (!resolvedCampaignId) {
      return NextResponse.json({ conflicts: [] });
    }

    const [prefs, allocations] = await Promise.all([
      fetchAllRows<{
        id: string;
        filleul_id: string;
        eligible_parrain_id: string;
        rank: number;
        created_at: string;
        filleul: {
          id: string;
          full_name: string | null;
          phone: string | null;
          phone_raw: string | null;
          filiere: string | null;
          niveau: string | null;
          family: string | null;
        } | null;
        eligible: {
          id: string;
          family: 'GI' | 'GRT';
          participant: {
            id: string;
            full_name: string | null;
            phone: string | null;
            phone_raw: string | null;
            filiere: string | null;
          } | null;
        } | null;
      }>((from, to) =>
        supabase
          .from('parrain_preferences')
          .select(
            'id, filleul_id, eligible_parrain_id, rank, created_at, filleul:participants!parrain_preferences_filleul_id_fkey(id, full_name, phone, phone_raw, filiere, niveau, family), eligible:eligible_parrains!parrain_preferences_eligible_parrain_id_fkey(id, family, participant:participants!eligible_parrains_participant_id_fkey(id, full_name, phone, phone_raw, filiere))'
          )
          .eq('campaign_id', resolvedCampaignId!)
          .eq('status', 'ACTIVE')
          .range(from, to)
          .returns<
            Array<{
              id: string;
              filleul_id: string;
              eligible_parrain_id: string;
              rank: number;
              created_at: string;
              filleul: {
                id: string;
                full_name: string | null;
                phone: string | null;
                phone_raw: string | null;
                filiere: string | null;
                niveau: string | null;
                family: string | null;
              } | null;
              eligible: {
                id: string;
                family: 'GI' | 'GRT';
                participant: {
                  id: string;
                  full_name: string | null;
                  phone: string | null;
                  phone_raw: string | null;
                  filiere: string | null;
                } | null;
              } | null;
            }>
          >()
      ),
      fetchAllRows<{ filleul_id: string; eligible_parrain_id: string }>((from, to) =>
        supabase
          .from('campaign_allocations')
          .select('filleul_id, eligible_parrain_id')
          .eq('campaign_id', resolvedCampaignId!)
          .range(from, to)
      ),
    ]);

    const allocatedFilleuls = new Set(allocations.map((a) => a.filleul_id));
    const allocCountByParrain = new Map<string, number>();
    for (const a of allocations) {
      allocCountByParrain.set(
        a.eligible_parrain_id,
        (allocCountByParrain.get(a.eligible_parrain_id) ?? 0) + 1
      );
    }

    const byFilleul = new Map<string, typeof prefs>();
    for (const pr of prefs) {
      if (allocatedFilleuls.has(pr.filleul_id)) continue;
      const list = byFilleul.get(pr.filleul_id) ?? [];
      list.push(pr);
      byFilleul.set(pr.filleul_id, list);
    }

    const conflicts = Array.from(byFilleul.entries())
      .filter(([, list]) => list.length >= 2)
      .map(([filleulId, list]) => {
        const f = list[0]?.filleul;
        return {
          filleul_id: filleulId,
          full_name: f?.full_name ?? 'Sans nom',
          phone: f?.phone ?? f?.phone_raw ?? null,
          filiere: f?.filiere ?? null,
          niveau: f?.niveau ?? null,
          family: f?.family ?? list[0]?.eligible?.family ?? null,
          requesters: list.map((pr) => ({
            eligible_parrain_id: pr.eligible_parrain_id,
            full_name: pr.eligible?.participant?.full_name ?? 'Sans nom',
            phone: pr.eligible?.participant?.phone ?? pr.eligible?.participant?.phone_raw ?? null,
            filiere: pr.eligible?.participant?.filiere ?? pr.eligible?.family ?? null,
            rank: pr.rank,
            current_allocations: allocCountByParrain.get(pr.eligible_parrain_id) ?? 0,
            requested_at: pr.created_at,
          })),
        };
      })
      .sort((a, b) => (a.family ?? '').localeCompare(b.family ?? '') || a.full_name.localeCompare(b.full_name));

    return NextResponse.json({ conflicts });
  } catch (error) {
    if (error instanceof AppError) return handleApiError(error);
    return handleApiError(error);
  }
}
