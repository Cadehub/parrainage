import { NextResponse } from 'next/server';
import { handleApiError } from '@/lib/errors';
import { requireAuthenticatedParrain } from '@/lib/parrain-auth';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const auth = await requireAuthenticatedParrain();
    const supabase = createServiceSupabaseClient();

    const [
      { data: campaign },
      { data: participant },
      { data: submission },
      { data: prefs },
      { data: allocations },
    ] = await Promise.all([
      supabase
        .from('selection_campaigns')
        .select('id, name, academic_year, status, max_filleuls_per_parrain, grt_max_filleuls_per_parrain, opened_at, closed_at, finalized_at')
        .eq('id', auth.campaignId)
        .single(),
      supabase
        .from('participants')
        .select('id, full_name, phone, phone_raw, filiere, niveau, formation, langue')
        .eq('id', auth.participantId)
        .single(),
      supabase
        .from('parrain_submissions')
        .select('submitted_at, updated_at, submit_count')
        .eq('eligible_parrain_id', auth.eligibleParrainId)
        .maybeSingle(),
      supabase
        .from('parrain_preferences')
        .select(
          'id, filleul_id, rank, status, decided_at, filleul:participants!parrain_preferences_filleul_id_fkey(id, full_name, phone, phone_raw, filiere, niveau, formation)'
        )
        .eq('eligible_parrain_id', auth.eligibleParrainId)
        .neq('status', 'WITHDRAWN')
        .order('rank', { ascending: true }),
      supabase
        .from('campaign_allocations')
        .select(
          'id, filleul_id, source, status, created_at, filleul:participants!campaign_allocations_filleul_id_fkey(id, full_name, phone, phone_raw, filiere, niveau, formation)'
        )
        .eq('eligible_parrain_id', auth.eligibleParrainId)
        .in('status', ['RESERVED', 'VALIDATED']),
    ]);

    const canEdit = Boolean(campaign) && campaign!.status === 'OPEN';

    return NextResponse.json({
      parrain: {
        eligible_parrain_id: auth.eligibleParrainId,
        participant_id: auth.participantId,
        full_name: participant?.full_name ?? 'Parrain',
        phone: participant?.phone ?? participant?.phone_raw ?? null,
        filiere: participant?.filiere ?? auth.family,
        family: auth.family,
        niveau: participant?.niveau ?? '2',
        can_complete: auth.canComplete,
      },
      campaign: campaign
        ? {
            ...campaign,
            max_filleuls_per_parrain: null,
            unlimited: true,
          }
        : null,
      can_edit: canEdit,
      submission: submission ?? null,
      preferences: prefs ?? [],
      allocations: allocations ?? [],
    });
  } catch (error) {
    return handleApiError(error);
  }
}
