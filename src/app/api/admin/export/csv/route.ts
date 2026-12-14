import { NextResponse } from 'next/server';
import type { Participant } from '@/types/database';
import { requireAdmin } from '@/lib/auth';
import { generateParticipantsCsv } from '@/lib/csv-engine';
import { handleApiError } from '@/lib/errors';
import { createServiceSupabaseClient, fetchAllRows } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const admin = await requireAdmin('VIEWER');
    const supabase = createServiceSupabaseClient();

    const [participants, activeAssignments] = await Promise.all([
      fetchAllRows<Participant>(
        (from, to) =>
          supabase
            .from('participants')
            .select('*')
            .order('role', { ascending: true })
            .order('full_name', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to),
        { errorMessage: 'Impossible d’exporter les participants.' }
      ),
      fetchAllRows(
        (from, to) =>
          supabase
            .from('assignments')
            .select(
              'filleul_id, parrain_phone_raw, parrain:participants!assignments_parrain_id_fkey(full_name, phone)'
            )
            .eq('status', 'ACTIVE')
            .order('id', { ascending: true })
            .range(from, to),
        { errorMessage: 'Impossible d’exporter les attributions actives.' }
      ),
    ]);

    const parrainByFilleul = new Map<string, { full_name: string | null; phone: string | null }>();
    for (const row of activeAssignments as unknown as Array<{
      filleul_id: string;
      parrain_phone_raw?: string | null;
      parrain:
        | { full_name: string | null; phone: string | null }
        | Array<{ full_name: string | null; phone: string | null }>
        | null;
    }>) {
      const parrain = Array.isArray(row.parrain) ? row.parrain[0] : row.parrain;
      if (parrain || row.parrain_phone_raw) {
        parrainByFilleul.set(row.filleul_id, {
          full_name: parrain?.full_name ?? null,
          phone: parrain?.phone ?? row.parrain_phone_raw ?? null,
        });
      }
    }

    const csv = generateParticipantsCsv(
      participants.map((p) => {
        const parrain = p.role === 'FILLEUL' ? parrainByFilleul.get(p.id) : undefined;
        return {
          participant: p,
          parrainName: parrain?.full_name ?? null,
          parrainPhone: parrain?.phone ?? null,
        };
      })
    );

    await supabase.from('audit_logs').insert({
      admin_id: admin.id,
      action: 'CSV_EXPORT_DOWNLOADED',
      entity_type: 'participant',
      metadata: { row_count: participants.length },
    });

    const dateStamp = new Date().toISOString().slice(0, 10);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="iut_gi_parrainage_export_${dateStamp}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
