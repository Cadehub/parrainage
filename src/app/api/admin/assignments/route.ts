import { NextRequest, NextResponse } from 'next/server';
import type { AssignmentMatchingStatus, Participant } from '@/types/database';
import { requireAdmin } from '@/lib/auth';
import { handleApiError } from '@/lib/errors';
import { isUsableHumanName, normalizeName } from '@/lib/normalization';
import { createServiceSupabaseClient, fetchAllRows } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

type ActiveRow = {
  id: string;
  filleul_id: string;
  parrain_id: string | null;
  parrain_phone_raw?: string | null;
  parrain_phone_normalized?: string | null;
  matching_status?: AssignmentMatchingStatus;
  matching_notes?: string | null;
  change_reason?: string | null;
  status: string;
  assigned_at: string;
  updated_at: string;
  filleul: Participant;
  parrain: Participant | null;
};

export async function GET(request: NextRequest) {
  try {
    await requireAdmin('VIEWER');
    const supabase = createServiceSupabaseClient();

    const { searchParams } = new URL(request.url);
    const search = (searchParams.get('search') ?? '').trim();
    const normSearch = normalizeName(search);
    const digitsSearch = search.replace(/\D/g, '');

    const [allActiveRaw, allFilleuls, allParrains] = await Promise.all([
      fetchAllRows(
        (from, to) =>
          supabase
            .from('assignments')
            .select(
              'id, filleul_id, parrain_id, parrain_phone_raw, parrain_phone_normalized, matching_status, matching_notes, change_reason, status, assigned_at, updated_at, filleul:participants!assignments_filleul_id_fkey(*), parrain:participants!assignments_parrain_id_fkey(*)'
            )
            .eq('status', 'ACTIVE')
            .order('assigned_at', { ascending: false })
            .order('id', { ascending: true })
            .range(from, to),
        { errorMessage: 'Erreur lors du chargement des attributions.' }
      ),
      fetchAllRows<Participant>(
        (from, to) =>
          supabase
            .from('participants')
            .select('*')
            .eq('role', 'FILLEUL')
            .order('full_name', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to),
        { errorMessage: 'Erreur lors du chargement des filleuls.' }
      ),
      fetchAllRows<Participant>(
        (from, to) =>
          supabase
            .from('participants')
            .select('*')
            .eq('role', 'PARRAIN')
            .order('full_name', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to),
        { errorMessage: 'Erreur lors du chargement des parrains.' }
      ),
    ]);

    const allActive = allActiveRaw as unknown as ActiveRow[];

    const assignedFilleulIds = new Set(allActive.map((a) => a.filleul_id));
    const filleulsByParrain = new Map<string, Participant[]>();
    for (const a of allActive) {
      if (!a.parrain_id) continue;
      const list = filleulsByParrain.get(a.parrain_id) ?? [];
      if (a.filleul) list.push(a.filleul);
      filleulsByParrain.set(a.parrain_id, list);
    }

    const matchesParticipant = (p: Participant | null | undefined) => {
      if (!search) return true;
      if (!p) return false;
      const nameHit = Boolean(normSearch && p.normalized_name?.includes(normSearch));
      const phoneHit = Boolean(
        (digitsSearch &&
          (p.normalized_phone?.includes(digitsSearch) ||
            p.phone?.replace(/\D/g, '').includes(digitsSearch) ||
            p.phone_raw?.replace(/\D/g, '').includes(digitsSearch))) ||
          p.phone?.includes(search) ||
          p.phone_raw?.includes(search)
      );
      return nameHit || phoneHit;
    };

    const matchesAssignment = (a: ActiveRow) => {
      if (!search) return true;
      if (matchesParticipant(a.filleul) || matchesParticipant(a.parrain)) return true;
      const rawPhone = a.parrain_phone_raw ?? '';
      const normPhone = a.parrain_phone_normalized ?? '';
      return Boolean(
        rawPhone.includes(search) ||
          (digitsSearch &&
            (rawPhone.replace(/\D/g, '').includes(digitsSearch) ||
              normPhone.includes(digitsSearch)))
      );
    };

    const activeAssignments = allActive.filter((a) => matchesAssignment(a));

    const unassignedFilleuls = allFilleuls.filter(
      (f) => !assignedFilleulIds.has(f.id) && matchesParticipant(f)
    );

    const parrainsSummary = allParrains
      .filter((p) => matchesParticipant(p))
      .map((p) => {
        const assignedList = filleulsByParrain.get(p.id) ?? [];
        return {
          parrain: p,
          filleuls_count: assignedList.length,
          filleuls: assignedList,
        };
      });

    const totalUnassignedFilleuls = allFilleuls.filter(
      (f) => !assignedFilleulIds.has(f.id)
    ).length;

    const incompleteAssignmentsCount = allActive.filter(
      (a) =>
        !a.parrain_id ||
        !isUsableHumanName(a.parrain?.full_name) ||
        a.matching_status === 'UNMATCHED_PHONE' ||
        a.matching_status === 'AMBIGUOUS_PHONE'
    ).length;

    return NextResponse.json({
      activeAssignments,
      unassignedFilleuls,
      parrainsSummary,
      allParrains,
      totals: {
        active: allActive.length,
        unassignedFilleuls: totalUnassignedFilleuls,
        parrains: allParrains.length,
      },
      diagnostics: {
        incompleteOrAmbiguousAssignments: incompleteAssignmentsCount,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
