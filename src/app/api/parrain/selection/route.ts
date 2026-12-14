import { NextRequest, NextResponse } from 'next/server';
import { AppError, handleApiError } from '@/lib/errors';
import { requireAuthenticatedParrain } from '@/lib/parrain-auth';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { parrainSelectionSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuthenticatedParrain();
    const body = await request.json();
    const parsed = parrainSelectionSchema.parse(body);

    // Déduplication tout en préservant l'ordre de sélection
    const uniqueIds = Array.from(new Set(parsed.filleul_ids));

    const supabase = createServiceSupabaseClient();
    const { data, error } = await supabase.rpc('parrain_save_selection', {
      p_eligible: auth.eligibleParrainId,
      p_filleul_ids: uniqueIds,
    });

    if (error) {
      const isConflict = error.message?.includes("vient d'être sélectionné");
      throw new AppError(
        error.message || 'Impossible d’enregistrer votre sélection.',
        isConflict ? 409 : 400,
        isConflict ? 'CONCURRENT_RESERVATION' : 'SELECTION_FAILED'
      );
    }

    return NextResponse.json({
      saved: true,
      result: data,
      message:
        'Votre sélection a bien été enregistrée. Elle sera prise en compte lors de la validation finale des attributions.',
    });
  } catch (error) {
    return handleApiError(error);
  }
}
