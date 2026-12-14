import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { bulkAssignSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin('EDITOR');
    const body = await request.json();
    const { filleul_ids, parrain_id, overwrite_existing, reason } = bulkAssignSchema.parse(body);

    const supabase = createServiceSupabaseClient();

    const { data, error } = await supabase.rpc('admin_bulk_assign_filleuls', {
      p_filleul_ids: filleul_ids,
      p_parrain_id: parrain_id,
      p_admin_id: admin.id,
      p_overwrite: overwrite_existing,
      p_reason: reason ?? null,
    });

    if (error) {
      throw new AppError(error.message || 'Échec de l’attribution multiple.', 400, 'BULK_ASSIGN_FAILED');
    }

    return NextResponse.json({ result: data });
  } catch (error) {
    return handleApiError(error);
  }
}
