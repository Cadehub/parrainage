import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { adminFinalizeCampaignSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin('ADMIN');
    const body = await request.json();
    const parsed = adminFinalizeCampaignSchema.parse(body);

    const supabase = createServiceSupabaseClient();
    const { data, error } = await supabase.rpc('admin_finalize_campaign', {
      p_campaign: parsed.campaign_id,
      p_admin: admin.id,
    });

    if (error) {
      throw new AppError(error.message || 'Validation finale bloquée.', 400, 'FINALIZE_FAILED');
    }

    return NextResponse.json({ result: data });
  } catch (error) {
    return handleApiError(error);
  }
}
