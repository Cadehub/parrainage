import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { extractPhoneCandidates } from '@/lib/normalization';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { reassignSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin('EDITOR');
    const body = await request.json();
    const { filleul_id, parrain_id, parrain_phone_raw, reason } = reassignSchema.parse(body);

    const extractedPhone = parrain_phone_raw ? extractPhoneCandidates(parrain_phone_raw) : null;

    const supabase = createServiceSupabaseClient();

    // Appelle la fonction PostgreSQL transactionnelle (verrou + archivage + historique + audit)
    const { data, error } = await supabase.rpc('admin_reassign_filleul', {
      p_filleul_id: filleul_id,
      p_new_parrain_id: parrain_id ?? null,
      p_admin_id: admin.id,
      p_reason: reason ?? null,
      p_new_parrain_phone_raw: extractedPhone?.rawTrimmed ?? null,
      p_new_parrain_phone_norm: extractedPhone?.primaryNormalized ?? null,
    });

    if (error) {
      throw new AppError(error.message || 'Impossible de modifier cette attribution.', 400, 'REASSIGN_FAILED');
    }

    return NextResponse.json({ result: data });
  } catch (error) {
    return handleApiError(error);
  }
}
