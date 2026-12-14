import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { proposeFamilyDistribution } from '@/lib/campaign-rules';
import { AppError, handleApiError } from '@/lib/errors';
import { createServiceSupabaseClient, fetchAllRows } from '@/lib/supabase/admin';
import { adminApplyDistributionSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    await requireAdmin('VIEWER');
    const campaignId = request.nextUrl.searchParams.get('campaign_id');
    const supabase = createServiceSupabaseClient();

    let resolvedId = campaignId;
    if (!resolvedId) {
      const { data: camp } = await supabase
        .from('selection_campaigns')
        .select('id')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      resolvedId = camp?.id ?? null;
    }

    if (!resolvedId) {
      throw new AppError('Aucune campagne trouvée.', 404, 'CAMPAIGN_NOT_FOUND');
    }

    const [eligible, filleuls, allocations] = await Promise.all([
      fetchAllRows<{
        id: string;
        participant_id: string;
        family: 'GI' | 'GRT';
        participant: {
          full_name: string | null;
          phone: string | null;
          phone_raw: string | null;
          filiere: string | null;
        } | null;
      }>((from, to) =>
        supabase
          .from('eligible_parrains')
          .select(
            'id, participant_id, family, participant:participants!eligible_parrains_participant_id_fkey(full_name, phone, phone_raw, filiere)'
          )
          .eq('campaign_id', resolvedId!)
          .eq('status', 'ACTIVE')
          .range(from, to)
          .returns<
            Array<{
              id: string;
              participant_id: string;
              family: 'GI' | 'GRT';
              participant: {
                full_name: string | null;
                phone: string | null;
                phone_raw: string | null;
                filiere: string | null;
              } | null;
            }>
          >()
      ),
      fetchAllRows<{
        id: string;
        full_name: string | null;
        phone: string | null;
        phone_raw: string | null;
        filiere: string | null;
        niveau: string | null;
        family: 'GI' | 'GRT' | null;
      }>((from, to) =>
        supabase
          .from('participants')
          .select('id, full_name, phone, phone_raw, filiere, niveau, family')
          .eq('role', 'FILLEUL')
          .order('full_name', { ascending: true })
          .range(from, to)
      ),
      fetchAllRows<{ filleul_id: string; eligible_parrain_id: string }>((from, to) =>
        supabase
          .from('campaign_allocations')
          .select('filleul_id, eligible_parrain_id')
          .eq('campaign_id', resolvedId!)
          .in('status', ['RESERVED', 'VALIDATED'])
          .range(from, to)
      ),
    ]);

    const allocatedFilleulSet = new Set(allocations.map((a) => a.filleul_id));
    const countByParrain = new Map<string, number>();
    for (const a of allocations) {
      countByParrain.set(a.eligible_parrain_id, (countByParrain.get(a.eligible_parrain_id) ?? 0) + 1);
    }

    const distParrains = eligible.map((e) => ({
      eligibleParrainId: e.id,
      participantId: e.participant_id,
      fullName: e.participant?.full_name ?? null,
      phone: e.participant?.phone ?? e.participant?.phone_raw ?? null,
      filiere: e.participant?.filiere ?? e.family,
      family: e.family,
      currentCount: countByParrain.get(e.id) ?? 0,
    }));

    const unallocatedFilleuls = filleuls
      .filter((f) => !allocatedFilleulSet.has(f.id))
      .map((f) => ({
        filleulId: f.id,
        fullName: f.full_name,
        phone: f.phone ?? f.phone_raw ?? null,
        filiere: f.filiere,
        niveau: f.niveau,
        family: f.family,
      }));

    const giProposal = proposeFamilyDistribution({
      family: 'GI',
      parrains: distParrains,
      unallocatedFilleuls,
      totalFilleulsInFamily: filleuls.filter((f) => f.family === 'GI').length,
      maxPerParrain: null,
    });

    const grtProposal = proposeFamilyDistribution({
      family: 'GRT',
      parrains: distParrains,
      unallocatedFilleuls,
      totalFilleulsInFamily: filleuls.filter((f) => f.family === 'GRT').length,
      maxPerParrain: null,
    });

    return NextResponse.json({
      campaign_id: resolvedId,
      GI: giProposal,
      GRT: grtProposal,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin('ADMIN');
    const body = await request.json();
    const parsed = adminApplyDistributionSchema.parse(body);

    const supabase = createServiceSupabaseClient();
    const { data, error } = await supabase.rpc('admin_apply_distribution', {
      p_campaign: parsed.campaign_id,
      p_items: parsed.items,
      p_admin: admin.id,
      p_proposal: parsed.proposal_snapshot ?? null,
    });

    if (error) {
      throw new AppError(error.message || 'Impossible d’appliquer la répartition.', 400, 'DISTRIBUTION_FAILED');
    }

    return NextResponse.json({ result: data });
  } catch (error) {
    return handleApiError(error);
  }
}
