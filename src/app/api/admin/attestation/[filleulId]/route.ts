import { NextRequest, NextResponse } from 'next/server';
import type { Assignment, Participant, ParticipantLangue } from '@/types/database';
import { generateAttestationPdf } from '@/lib/attestation-pdf';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { getPlatformSettings } from '@/lib/settings';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { uuidParamSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ filleulId: string }> }
) {
  try {
    await requireAdmin('VIEWER');
    const { filleulId: rawFilleulId } = await context.params;
    const filleulId = uuidParamSchema.parse(rawFilleulId);
    const { searchParams } = new URL(request.url);
    const locale: ParticipantLangue = searchParams.get('locale') === 'EN' ? 'EN' : 'FR';
    const inline = searchParams.get('inline') === '1';

    const supabase = createServiceSupabaseClient();

    const { data: filleul } = await supabase
      .from('participants')
      .select('*')
      .eq('id', filleulId)
      .maybeSingle<Participant>();

    if (!filleul) {
      throw new AppError('Filleul introuvable.', 404, 'NOT_FOUND');
    }

    if (filleul.role !== 'FILLEUL') {
      throw new AppError('Une attestation ne peut être générée que pour un filleul.', 400, 'FILLEUL_ONLY');
    }

    const { data: active } = await supabase
      .from('assignments')
      .select('id, parrain_id, parrain_phone_raw, parrain_phone_normalized')
      .eq('filleul_id', filleul.id)
      .eq('status', 'ACTIVE')
      .maybeSingle<Pick<Assignment, 'id' | 'parrain_id' | 'parrain_phone_raw' | 'parrain_phone_normalized'>>();

    if (!active) {
      throw new AppError('Ce filleul ne possède aucune attribution active.', 404, 'NO_ACTIVE_ASSIGNMENT');
    }

    let parrain: Participant | null = null;
    if (active.parrain_id) {
      const { data: parrainRow } = await supabase
        .from('participants')
        .select('*')
        .eq('id', active.parrain_id)
        .maybeSingle<Participant>();
      parrain = parrainRow ?? null;
    }

    const fallbackPhone =
      active.parrain_phone_raw ||
      parrain?.phone_raw ||
      parrain?.phone ||
      active.parrain_phone_normalized ||
      null;

    if (!parrain && !fallbackPhone) {
      throw new AppError('Informations du parrain attribué introuvables.', 404, 'PARRAIN_NOT_FOUND');
    }

    const settings = await getPlatformSettings();
    const { bytes, fileName } = await generateAttestationPdf({
      filleul,
      parrain: parrain
        ? {
            ...parrain,
            phone_raw: active.parrain_phone_raw || parrain.phone_raw || parrain.phone,
          }
        : {
            full_name: null,
            phone: fallbackPhone,
            phone_raw: fallbackPhone,
            filiere: null,
            niveau: null,
            sexe: null,
            formation: null,
          },
      settings,
      locale,
    });

    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${fileName}"`,
        'Cache-Control': 'no-store, max-age=0',
        'X-Frame-Options': 'SAMEORIGIN',
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
