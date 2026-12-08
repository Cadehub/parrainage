import { NextRequest, NextResponse } from 'next/server';
import type { Participant } from '@/types/database';
import { requireAdmin } from '@/lib/auth';
import { handleApiError } from '@/lib/errors';
import { normalizeName } from '@/lib/normalization';
import { createServiceSupabaseClient, fetchAllRows } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

type ActiveRow = {
  id: string;
  filleul_id: string;
  parrain_id: string;
  status: string;
  assigned_at: string;
  updated_at: string;
  filleul: Participant;
  parrain: Participant;
};

export async function GET(request: NextRequest) {
  try {
    await requireAdmin('VIEWER');
    const supabase = createServiceSupabaseClient();

    const { searchParams } = new URL(request.url);
    const search = (searchParams.get('search') ?? '').trim();
    const normSearch = normalizeName(search);

    const [allActiveRaw, allFilleuls, allParrains] = await Promise.all([
      fetchAllRows(
        (from, to) =>
          supabase
            .from('assignments')
            .select(
              'id, filleul_id, parrain_id, status, assigned_at, updated_at, filleul:participants!assignments_filleul_id_fkey(*), parrain:participants!assignments_parrain_id_fkey(*)'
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
      const list = filleulsByParrain.get(a.parrain_id) ?? [];
      if (a.filleul) list.push(a.filleul);
      filleulsByParrain.set(a.parrain_id, list);
    }

    const matchesSearch = (p: Participant | null | undefined) => {
      if (!normSearch) return true;
      if (!p) return false;
      return (
        p.normalized_name.includes(normSearch) ||
        p.normalized_phone.includes(search.replace(/\D/g, '') || search)
      );
    };

    const activeAssignments = allActive.filter(
      (a) => matchesSearch(a.filleul) || matchesSearch(a.parrain)
    );

    const unassignedFilleuls = allFilleuls.filter(
      (f) => !assignedFilleulIds.has(f.id) && matchesSearch(f)
    );

    const parrainsSummary = allParrains
      .filter((p) => matchesSearch(p))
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
    });
  } catch (error) {
    return handleApiError(error);
  }
}
