import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { revokeAssignmentSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin('EDITOR');
    const body = await request.json();
    const { assignment_id, reason } = revokeAssignmentSchema.parse(body);

    const supabase = createServiceSupabaseClient();

    const { data, error } = await supabase.rpc('admin_revoke_assignment', {
      p_assignment_id: assignment_id,
      p_admin_id: admin.id,
      p_reason: reason ?? null,
    });

    if (error) {
      throw new AppError(error.message || 'Impossible de retirer cette attribution.', 400, 'REVOKE_FAILED');
    }

    return NextResponse.json({ result: data });
  } catch (error) {
    return handleApiError(error);
  }
}
