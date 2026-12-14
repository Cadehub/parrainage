import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { createServiceSupabaseClient, fetchAllRows } from '@/lib/supabase/admin';
import type { FiliereFamily } from '@/types/database';

export const dynamic = 'force-dynamic';

export type ParrainTrackingStatus =
  | 'Non consulté'
  | 'Formulaire consulté'
  | 'Sélection en cours'
  | 'Sélection confirmée'
  | 'Sélection modifiée'
  | 'En attente de validation administrative'
  | 'Attribution finalisée';

export async function GET(request: NextRequest) {
  try {
    await requireAdmin('VIEWER');
    const campaignIdParam = request.nextUrl.searchParams.get('campaign_id');
    const parrainFilter = request.nextUrl.searchParams.get('parrain_id');
    const filleulFilter = request.nextUrl.searchParams.get('filleul_id');

    const supabase = createServiceSupabaseClient();

    let campaign: { id: string; name: string; status: string } | null = null;
    if (campaignIdParam) {
      const { data } = await supabase
        .from('selection_campaigns')
        .select('id, name, status')
        .eq('id', campaignIdParam)
        .maybeSingle();
      campaign = data;
    } else {
      const { data } = await supabase
        .from('selection_campaigns')
        .select('id, name, status')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      campaign = data;
    }

    if (!campaign) {
      return NextResponse.json({
        campaign: null,
        kpis: null,
        tracking: [],
        logs: [],
      });
    }

    const [eligible, participants, allocations, submissions, activityRows, admins] =
      await Promise.all([
        fetchAllRows<{
          id: string;
          participant_id: string;
          family: FiliereFamily;
          last_login_at: string | null;
        }>((from, to) =>
          supabase
            .from('eligible_parrains')
            .select('id, participant_id, family, last_login_at')
            .eq('campaign_id', campaign!.id)
            .eq('status', 'ACTIVE')
            .range(from, to)
        ),
        fetchAllRows<{
          id: string;
          full_name: string | null;
          phone: string | null;
          phone_raw: string | null;
          role: string;
          filiere: string | null;
          family: FiliereFamily | null;
        }>((from, to) =>
          supabase
            .from('participants')
            .select('id, full_name, phone, phone_raw, role, filiere, family')
            .range(from, to)
        ),
        fetchAllRows<{
          id: string;
          filleul_id: string;
          eligible_parrain_id: string;
          status: 'RESERVED' | 'VALIDATED' | 'RELEASED';
          source: string;
          created_at: string;
          released_at: string | null;
        }>((from, to) =>
          supabase
            .from('campaign_allocations')
            .select('id, filleul_id, eligible_parrain_id, status, source, created_at, released_at')
            .eq('campaign_id', campaign!.id)
            .range(from, to)
        ),
        fetchAllRows<{
          eligible_parrain_id: string;
          submitted_at: string;
          updated_at: string;
          submit_count: number;
        }>((from, to) =>
          supabase
            .from('parrain_submissions')
            .select('eligible_parrain_id, submitted_at, updated_at, submit_count')
            .eq('campaign_id', campaign!.id)
            .range(from, to)
        ),
        fetchAllRows<{
          id: string;
          eligible_parrain_id: string | null;
          filleul_id: string | null;
          admin_id: string | null;
          family: FiliereFamily | null;
          event_type: string;
          metadata: Record<string, unknown> | null;
          created_at: string;
        }>((from, to) => {
          let q = supabase
            .from('activity_logs')
            .select(
              'id, eligible_parrain_id, filleul_id, admin_id, family, event_type, metadata, created_at'
            )
            .eq('campaign_id', campaign!.id)
            .order('created_at', { ascending: false });
          if (parrainFilter) q = q.eq('eligible_parrain_id', parrainFilter);
          if (filleulFilter) q = q.eq('filleul_id', filleulFilter);
          return q.range(from, to);
        }),
        fetchAllRows<{ id: string; full_name: string }>((from, to) =>
          supabase.from('admin_profiles').select('id, full_name').range(from, to)
        ),
      ]);

    const participantMap = new Map(participants.map((p) => [p.id, p]));
    const eligibleParticipantMap = new Map(
      eligible.map((e) => [e.id, participantMap.get(e.participant_id) ?? null])
    );
    const adminMap = new Map(admins.map((a) => [a.id, a.full_name]));
    const submissionMap = new Map(submissions.map((s) => [s.eligible_parrain_id, s]));

    // Regrouper les événements par parrain
    const eventsByParrain = new Map<string, typeof activityRows>();
    for (const ev of activityRows) {
      if (!ev.eligible_parrain_id) continue;
      const list = eventsByParrain.get(ev.eligible_parrain_id) ?? [];
      list.push(ev);
      eventsByParrain.set(ev.eligible_parrain_id, list);
    }

    // Regrouper les réservations actives par parrain
    const activeAllocsByParrain = new Map<string, typeof allocations>();
    for (const al of allocations) {
      if (al.status === 'RELEASED') continue;
      const list = activeAllocsByParrain.get(al.eligible_parrain_id) ?? [];
      list.push(al);
      activeAllocsByParrain.set(al.eligible_parrain_id, list);
    }

    const tracking = eligible
      .map((e) => {
        const p = participantMap.get(e.participant_id);
        const sub = submissionMap.get(e.id);
        const myEvents = eventsByParrain.get(e.id) ?? [];
        const consultEvents = myEvents.filter((ev) => ev.event_type === 'FORM_CONSULTED');
        const startedEvents = myEvents.filter(
          (ev) =>
            ev.event_type === 'SELECTION_STARTED' ||
            ev.event_type === 'FILLEUL_SELECTED' ||
            ev.event_type === 'FILLEUL_REMOVED'
        );
        const myAllocs = activeAllocsByParrain.get(e.id) ?? [];
        const validatedCount = myAllocs.filter((a) => a.status === 'VALIDATED').length;
        const reservedCount = myAllocs.length;

        const consulted = consultEvents.length > 0;
        const firstConsultedAt =
          consultEvents.length > 0 ? consultEvents[consultEvents.length - 1]!.created_at : null;
        const lastConsultedAt = consultEvents.length > 0 ? consultEvents[0]!.created_at : null;
        const hasConfirmed = Boolean(sub);

        let status: ParrainTrackingStatus = 'Non consulté';
        if (campaign!.status === 'FINALIZED' && validatedCount > 0) {
          status = 'Attribution finalisée';
        } else if (hasConfirmed && (campaign!.status === 'CLOSED' || campaign!.status === 'RESOLUTION' || campaign!.status === 'VALIDATION')) {
          status = 'En attente de validation administrative';
        } else if (hasConfirmed && (sub?.submit_count ?? 1) > 1) {
          status = 'Sélection modifiée';
        } else if (hasConfirmed) {
          status = 'Sélection confirmée';
        } else if (startedEvents.length > 0) {
          status = 'Sélection en cours';
        } else if (consulted) {
          status = 'Formulaire consulté';
        }

        return {
          eligible_parrain_id: e.id,
          full_name: p?.full_name ?? 'Sans nom',
          phone: p?.phone ?? p?.phone_raw ?? null,
          family: e.family,
          filiere: p?.filiere ?? e.family,
          consulted,
          consult_count: consultEvents.length,
          first_consulted_at: firstConsultedAt,
          last_consulted_at: lastConsultedAt,
          has_selection: hasConfirmed,
          submitted_at: sub?.submitted_at ?? null,
          confirmed_at: sub?.updated_at ?? sub?.submitted_at ?? null,
          submit_count: sub?.submit_count ?? 0,
          reserved_count: reservedCount,
          validated_count: validatedCount,
          status,
          reserved_filleuls: myAllocs.map((a) => {
            const f = participantMap.get(a.filleul_id);
            return {
              filleul_id: a.filleul_id,
              full_name: f?.full_name ?? 'Sans nom',
              filiere: f?.filiere ?? null,
              status: a.status,
            };
          }),
        };
      })
      .sort((a, b) => a.family.localeCompare(b.family) || a.full_name.localeCompare(b.full_name));

    // KPIs séparés GI et GRT (strictement issus des enregistrements réels)
    const buildFamilyKpis = (fam: FiliereFamily) => {
      const famTracking = tracking.filter((t) => t.family === fam);
      const famFilleuls = participants.filter((p) => p.role === 'FILLEUL' && p.family === fam);
      const famFilleulIds = new Set(famFilleuls.map((f) => f.id));
      const famActiveAllocs = allocations.filter(
        (a) => famFilleulIds.has(a.filleul_id) && a.status !== 'RELEASED'
      );
      const famReserved = famActiveAllocs.filter((a) => a.status === 'RESERVED').length;
      const famValidated = famActiveAllocs.filter((a) => a.status === 'VALIDATED').length;
      const famReleased = allocations.filter(
        (a) => famFilleulIds.has(a.filleul_id) && a.status === 'RELEASED'
      ).length;

      return {
        parrains_total: famTracking.length,
        parrains_consulted: famTracking.filter((t) => t.consulted).length,
        parrains_not_consulted: famTracking.filter((t) => !t.consulted).length,
        parrains_confirmed: famTracking.filter((t) => t.has_selection).length,
        parrains_started_not_confirmed: famTracking.filter(
          (t) => !t.has_selection && t.status === 'Sélection en cours'
        ).length,
        filleuls_available: famFilleuls.length - famActiveAllocs.length,
        filleuls_reserved: famReserved,
        filleuls_validated: famValidated,
        reservations_released: famReleased,
      };
    };

    const logs = activityRows.map((ev) => {
      const parrainParticipant = ev.eligible_parrain_id
        ? eligibleParticipantMap.get(ev.eligible_parrain_id)
        : null;
      const filleulParticipant = ev.filleul_id ? participantMap.get(ev.filleul_id) : null;
      return {
        id: ev.id,
        eligible_parrain_id: ev.eligible_parrain_id,
        parrain_name: parrainParticipant?.full_name ?? null,
        filleul_id: ev.filleul_id,
        filleul_name: filleulParticipant?.full_name ?? null,
        admin_name: ev.admin_id ? adminMap.get(ev.admin_id) ?? 'Admin' : null,
        family: ev.family,
        event_type: ev.event_type,
        metadata: ev.metadata,
        created_at: ev.created_at,
      };
    });

    return NextResponse.json({
      campaign,
      kpis: {
        GI: buildFamilyKpis('GI'),
        GRT: buildFamilyKpis('GRT'),
      },
      tracking,
      logs,
    });
  } catch (error) {
    if (error instanceof AppError) return handleApiError(error);
    return handleApiError(error);
  }
}
