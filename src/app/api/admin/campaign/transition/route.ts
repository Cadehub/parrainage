import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { campaignTransitionSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin('ADMIN');
    const body = await request.json();
    const { campaign_id, to } = campaignTransitionSchema.parse(body);

    const supabase = createServiceSupabaseClient();
    const { data, error } = await supabase.rpc('admin_campaign_transition', {
      p_campaign: campaign_id,
      p_to: to,
      p_admin: admin.id,
    });

    if (error) {
      throw new AppError(error.message || 'Transition refusée.', 400, 'TRANSITION_FAILED');
    }

    return NextResponse.json({ result: data });
  } catch (error) {
    return handleApiError(error);
  }
}
