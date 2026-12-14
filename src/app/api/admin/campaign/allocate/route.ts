import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { adminManualAllocationSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin('ADMIN');
    const body = await request.json();
    const parsed = adminManualAllocationSchema.parse(body);

    const supabase = createServiceSupabaseClient();
    const { data, error } = await supabase.rpc('admin_set_allocation', {
      p_campaign: parsed.campaign_id,
      p_filleul: parsed.filleul_id,
      p_eligible: parsed.eligible_parrain_id,
      p_admin: admin.id,
      p_reason: parsed.reason ?? null,
    });

    if (error) {
      throw new AppError(error.message || 'Impossible de modifier l’attribution.', 400, 'ALLOCATION_FAILED');
    }

    return NextResponse.json({ result: data });
  } catch (error) {
    return handleApiError(error);
  }
}
