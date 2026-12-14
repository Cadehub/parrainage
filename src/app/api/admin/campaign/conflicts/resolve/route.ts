import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { adminResolveConflictSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin('ADMIN');
    const body = await request.json();
    const parsed = adminResolveConflictSchema.parse(body);

    const supabase = createServiceSupabaseClient();
    const { data, error } = await supabase.rpc('admin_resolve_conflict', {
      p_campaign: parsed.campaign_id,
      p_filleul: parsed.filleul_id,
      p_winner: parsed.winner_eligible_parrain_id,
      p_admin: admin.id,
      p_reason: parsed.reason ?? null,
    });

    if (error) {
      throw new AppError(error.message || 'Impossible de résoudre le conflit.', 400, 'CONFLICT_RESOLVE_FAILED');
    }

    return NextResponse.json({ result: data });
  } catch (error) {
    return handleApiError(error);
  }
}
