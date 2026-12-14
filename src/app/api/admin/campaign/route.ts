import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { createServiceSupabaseClient, fetchAllRows } from '@/lib/supabase/admin';
import { campaignCreateSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireAdmin('VIEWER');
    const supabase = createServiceSupabaseClient();

    const { data: campaign, error: campErr } = await supabase
      .from('selection_campaigns')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (campErr) throw new AppError(campErr.message, 500, 'DB_ERROR');

    if (!campaign) {
      // Aussi renvoyer le décompte des participants disponibles pour la préparation
      const [parrainsRes, filleulsRes] = await Promise.all([
        supabase.from('participants').select('id', { count: 'exact', head: true }).eq('role', 'PARRAIN'),
        supabase.from('participants').select('id', { count: 'exact', head: true }).eq('role', 'FILLEUL'),
      ]);
      return NextResponse.json({
        campaign: null,
        overview: null,
        validation_report: null,
        eligible_parrains: [],
        available_parrains: [],
        unallocated_filleuls: [],
        participants_summary: {
          parrains_count: parrainsRes.count ?? 0,
          filleuls_count: filleulsRes.count ?? 0,
        },
      });
    }

    const [
      { data: overview, error: ovErr },
      { data: validationReport, error: valErr },
      eligibleRows,
      allParrains,
      allFilleuls,
      allocations,
      preferences,
      submissions,
    ] = await Promise.all([
      supabase.rpc('campaign_overview', { p_campaign: campaign.id }),
      supabase.rpc('campaign_validation_report', { p_campaign: campaign.id }),
      fetchAllRows<{
        id: string;
        campaign_id: string;
        participant_id: string;
        family: 'GI' | 'GRT';
        status: 'ACTIVE' | 'REMOVED';
        access_code_hash: string | null;
        access_code_version: number;
        access_code_generated_at: string | null;
        access_code_revoked_at: string | null;
        last_login_at: string | null;
        can_complete: boolean;
        created_at: string;
      }>((from, to) =>
        supabase
          .from('eligible_parrains')
          .select(
            'id, campaign_id, participant_id, family, status, access_code_hash, access_code_version, access_code_generated_at, access_code_revoked_at, last_login_at, can_complete, created_at'
          )
          .eq('campaign_id', campaign.id)
          .eq('status', 'ACTIVE')
          .range(from, to)
      ),
      fetchAllRows<{
        id: string;
        full_name: string | null;
        phone: string | null;
        phone_raw: string | null;
        filiere: string | null;
        niveau: string | null;
        family: 'GI' | 'GRT' | null;
        is_ambiguous: boolean | null;
      }>((from, to) =>
        supabase
          .from('participants')
          .select('id, full_name, phone, phone_raw, filiere, niveau, family, is_ambiguous')
          .eq('role', 'PARRAIN')
          .order('full_name', { ascending: true })
          .range(from, to)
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
      fetchAllRows<{
        id: string;
        filleul_id: string;
        eligible_parrain_id: string;
        source: string;
        status: string;
        reason: string | null;
      }>((from, to) =>
        supabase
          .from('campaign_allocations')
          .select('id, filleul_id, eligible_parrain_id, source, status, reason')
          .eq('campaign_id', campaign.id)
          .in('status', ['RESERVED', 'VALIDATED'])
          .range(from, to)
      ),
      fetchAllRows<{
        id: string;
        eligible_parrain_id: string;
        filleul_id: string;
        rank: number;
        status: string;
      }>((from, to) =>
        supabase
          .from('parrain_preferences')
          .select('id, eligible_parrain_id, filleul_id, rank, status')
          .eq('campaign_id', campaign.id)
          .neq('status', 'WITHDRAWN')
          .order('rank', { ascending: true })
          .range(from, to)
      ),
      fetchAllRows<{
        eligible_parrain_id: string;
        submitted_at: string;
        submit_count: number;
      }>((from, to) =>
        supabase
          .from('parrain_submissions')
          .select('eligible_parrain_id, submitted_at, submit_count')
          .eq('campaign_id', campaign.id)
          .range(from, to)
      ),
    ]);

    if (ovErr) throw new AppError(ovErr.message, 500, 'DB_ERROR');
    if (valErr) throw new AppError(valErr.message, 500, 'DB_ERROR');

    const parrainMap = new Map(allParrains.map((p) => [p.id, p]));
    const filleulMap = new Map(allFilleuls.map((f) => [f.id, f]));
    const submissionMap = new Map(submissions.map((s) => [s.eligible_parrain_id, s]));

    const allocsByEligible = new Map<string, typeof allocations>();
    const allocByFilleul = new Map<string, { parrain_name: string | null; status: string }>();
    const allocatedFilleulIds = new Set<string>();
    for (const a of allocations) {
      allocatedFilleulIds.add(a.filleul_id);
      const list = allocsByEligible.get(a.eligible_parrain_id) ?? [];
      list.push(a);
      allocsByEligible.set(a.eligible_parrain_id, list);
      const ep = eligibleRows.find((e) => e.id === a.eligible_parrain_id);
      const pInfo = ep ? parrainMap.get(ep.participant_id) : null;
      allocByFilleul.set(a.filleul_id, {
        parrain_name: pInfo?.full_name ?? null,
        status: a.status,
      });
    }

    const prefsByEligible = new Map<string, typeof preferences>();
    for (const pr of preferences) {
      const list = prefsByEligible.get(pr.eligible_parrain_id) ?? [];
      list.push(pr);
      prefsByEligible.set(pr.eligible_parrain_id, list);
    }

    const eligibleParticipantIds = new Set(eligibleRows.map((e) => e.participant_id));

    const eligibleParrains = eligibleRows
      .map((e) => {
        const p = parrainMap.get(e.participant_id);
        const sub = submissionMap.get(e.id);
        const myAllocs = allocsByEligible.get(e.id) ?? [];
        const myPrefs = prefsByEligible.get(e.id) ?? [];

        return {
          id: e.id,
          participant_id: e.participant_id,
          family: e.family,
          full_name: p?.full_name ?? 'Sans nom',
          phone: p?.phone ?? p?.phone_raw ?? null,
          filiere: p?.filiere ?? e.family,
          niveau: p?.niveau ?? '2',
          has_access_code: Boolean(e.access_code_hash),
          access_code_version: e.access_code_version,
          access_code_generated_at: e.access_code_generated_at,
          last_login_at: e.last_login_at,
          can_complete: e.can_complete,
          submitted: Boolean(sub),
          submitted_at: sub?.submitted_at ?? null,
          allocations_count: myAllocs.length,
          allocated_filleuls: myAllocs.map((a) => {
            const f = filleulMap.get(a.filleul_id);
            return {
              filleul_id: a.filleul_id,
              full_name: f?.full_name ?? 'Sans nom',
              filiere: f?.filiere ?? null,
              phone: f?.phone ?? f?.phone_raw ?? null,
              source: a.source,
            };
          }),
          preferences: myPrefs.map((pr) => {
            const f = filleulMap.get(pr.filleul_id);
            return {
              filleul_id: pr.filleul_id,
              full_name: f?.full_name ?? 'Sans nom',
              filiere: f?.filiere ?? null,
              status: pr.status,
              rank: pr.rank,
            };
          }),
        };
      })
      .sort((a, b) => a.family.localeCompare(b.family) || a.full_name.localeCompare(b.full_name));

    const availableParrains = allParrains.filter((p) => !eligibleParticipantIds.has(p.id));
    const unallocatedFilleuls = allFilleuls.filter((f) => !allocatedFilleulIds.has(f.id));
    const campaignFilleuls = allFilleuls.map((f) => {
      const alloc = allocByFilleul.get(f.id);
      return {
        id: f.id,
        full_name: f.full_name,
        phone: f.phone ?? f.phone_raw ?? null,
        filiere: f.filiere,
        niveau: f.niveau,
        family: f.family,
        allocation_status: alloc
          ? alloc.status === 'VALIDATED'
            ? 'Validé'
            : 'Réservé'
          : 'Disponible',
        parrain_name: alloc?.parrain_name ?? null,
      };
    });

    return NextResponse.json({
      campaign,
      overview,
      validation_report: validationReport,
      eligible_parrains: eligibleParrains,
      available_parrains: availableParrains,
      unallocated_filleuls: unallocatedFilleuls,
      all_filleuls: campaignFilleuls,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin('ADMIN');
    const body = await request.json();
    const { name, academic_year } = campaignCreateSchema.parse(body);

    const supabase = createServiceSupabaseClient();
    const { data, error } = await supabase.rpc('admin_campaign_create', {
      p_name: name,
      p_year: academic_year ?? null,
      p_admin: admin.id,
    });

    if (error) {
      throw new AppError(error.message || 'Impossible de créer la campagne.', 400, 'CAMPAIGN_CREATE_FAILED');
    }

    return NextResponse.json({ campaign: data }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
