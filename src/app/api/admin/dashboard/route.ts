import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { createServiceSupabaseClient, fetchAllRows } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireAdmin('VIEWER');
    const supabase = createServiceSupabaseClient();

    const [parrains, filleuls, activeAssignments, recentLogsRes] = await Promise.all([
      fetchAllRows<{ id: string }>(
        (from, to) =>
          supabase
            .from('participants')
            .select('id')
            .eq('role', 'PARRAIN')
            .order('id', { ascending: true })
            .range(from, to),
        { errorMessage: 'Erreur lors du chargement des parrains.' }
      ),
      fetchAllRows<{ id: string }>(
        (from, to) =>
          supabase
            .from('participants')
            .select('id')
            .eq('role', 'FILLEUL')
            .order('id', { ascending: true })
            .range(from, to),
        { errorMessage: 'Erreur lors du chargement des filleuls.' }
      ),
      fetchAllRows<{
        id: string;
        filleul_id: string;
        parrain_id: string | null;
        matching_status?: string;
      }>(
        (from, to) =>
          supabase
            .from('assignments')
            .select('id, filleul_id, parrain_id, matching_status')
            .eq('status', 'ACTIVE')
            .order('id', { ascending: true })
            .range(from, to),
        { errorMessage: 'Erreur lors du chargement des attributions actives.' }
      ),
      supabase
        .from('audit_logs')
        .select(
          'id, action, entity_type, entity_id, previous_values, new_values, metadata, created_at, admin:admin_profiles(id, full_name, email, role)'
        )
        .order('created_at', { ascending: false })
        .limit(12),
    ]);

    if (recentLogsRes.error) {
      throw new AppError('Erreur lors du chargement du journal d’audit.', 500, 'DB_ERROR');
    }

    const parrainIds = parrains.map((p) => p.id);
    const filleulIds = filleuls.map((f) => f.id);

    const assignedFilleulSet = new Set(activeAssignments.map((a) => a.filleul_id));
    const assignedParrainSet = new Set(
      activeAssignments.map((a) => a.parrain_id).filter((id): id is string => Boolean(id))
    );

    const unassignedFilleuls = filleulIds.filter((id) => !assignedFilleulSet.has(id)).length;
    const unassignedParrains = parrainIds.filter((id) => !assignedParrainSet.has(id)).length;

    const unmatchedAssignments = activeAssignments.filter(
      (a) => !a.parrain_id || a.matching_status === 'UNMATCHED_PHONE'
    ).length;
    const ambiguousAssignments = activeAssignments.filter(
      (a) => a.matching_status === 'AMBIGUOUS_PHONE'
    ).length;

    return NextResponse.json({
      kpis: {
        totalParrains: parrainIds.length,
        totalFilleuls: filleulIds.length,
        totalAssignments: activeAssignments.length,
        unassignedFilleuls,
        unassignedParrains,
      },
      qualityMetrics: {
        unmatchedAssignments,
        ambiguousAssignments,
      },
      recentLogs: recentLogsRes.data ?? [],
    });
  } catch (error) {
    return handleApiError(error);
  }
}
