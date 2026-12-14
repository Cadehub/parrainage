import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

const formLinkSchema = z.object({
  campaign_id: z.string().uuid(),
  action: z.enum(['generate', 'disable']).default('generate'),
  custom_slug: z.string().trim().max(64).optional(),
});

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin('ADMIN');
    const body = await request.json();
    const parsed = formLinkSchema.parse(body);

    const supabase = createServiceSupabaseClient();
    const { data, error } = await supabase.rpc('admin_manage_form_link', {
      p_campaign: parsed.campaign_id,
      p_action: parsed.action,
      p_token: parsed.custom_slug ?? null,
      p_admin: admin.id,
    });

    if (error) {
      throw new AppError(error.message || 'Impossible de gérer le lien.', 400, 'FORM_LINK_FAILED');
    }

    return NextResponse.json({ result: data });
  } catch (error) {
    return handleApiError(error);
  }
}
