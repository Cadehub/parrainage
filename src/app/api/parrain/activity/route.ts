import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { handleApiError } from '@/lib/errors';
import { requireAuthenticatedParrain } from '@/lib/parrain-auth';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

const activityEventSchema = z.object({
  event_type: z.enum(['FORM_CONSULTED', 'SELECTION_STARTED', 'FILLEUL_SELECTED', 'FILLEUL_REMOVED']),
  filleul_id: z.string().uuid().optional(),
  metadata: z.record(z.unknown()).optional(),
});

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuthenticatedParrain();
    const body = await request.json();
    const parsed = activityEventSchema.parse(body);

    const supabase = createServiceSupabaseClient();
    const { error } = await supabase.rpc('log_parrain_activity', {
      p_campaign: auth.campaignId,
      p_eligible: auth.eligibleParrainId,
      p_filleul: parsed.filleul_id ?? null,
      p_admin: null,
      p_family: auth.family,
      p_event_type: parsed.event_type,
      p_metadata: parsed.metadata ?? null,
    });

    if (error) throw error;

    return NextResponse.json({ logged: true });
  } catch (error) {
    return handleApiError(error);
  }
}
