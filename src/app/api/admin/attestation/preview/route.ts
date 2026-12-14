import { NextRequest, NextResponse } from 'next/server';
import type { Assignment, Participant, ParticipantLangue } from '@/types/database';
import { generateAttestationPdf } from '@/lib/attestation-pdf';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { getPlatformSettings } from '@/lib/settings';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { uuidParamSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

/**
 * Route d'aperçu PDF réservée aux administrateurs connectés.
 * - Sans `filleulId` : génère en direct le modèle officiel avec les deux logos IUT & GI
 *   intégrés (sans aucune donnée étudiante fictive).
 * - Avec `filleulId` : charge les données réelles du filleul et de son parrain actif en base
 *   (y compris lorsque le nom du parrain est indisponible -> affiche "Parrain : <numéro>").
 */
export async function GET(request: NextRequest) {
  try {
    await requireAdmin('VIEWER');
    const { searchParams } = new URL(request.url);
    const locale: ParticipantLangue = searchParams.get('locale') === 'EN' ? 'EN' : 'FR';
    const download = searchParams.get('download') === '1';
    const rawFilleulId = searchParams.get('filleulId')?.trim();

    const settings = await getPlatformSettings();

    if (rawFilleulId) {
      const filleulId = uuidParamSchema.parse(rawFilleulId);
      const supabase = createServiceSupabaseClient();

      const { data: filleul } = await supabase
        .from('participants')
        .select('*')
        .eq('id', filleulId)
        .maybeSingle<Participant>();

      if (!filleul || filleul.role !== 'FILLEUL') {
        throw new AppError('Filleul introuvable.', 404, 'NOT_FOUND');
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
          'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${fileName}"`,
          'Cache-Control': 'no-store, max-age=0',
          'X-Frame-Options': 'SAMEORIGIN',
        },
      });
    }

    // Modèle officiel vierge avec les deux logos officiels (zéro donnée fictive)
    const { bytes } = await generateAttestationPdf({
      filleul: {
        full_name: '',
        filiere: '',
        niveau: '',
        formation: null,
        salle: null,
        langue: locale,
      },
      parrain: {
        full_name: '',
        phone: '',
        filiere: '',
        niveau: '',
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
        'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="Apercu_Modele_Attestation_Club_GI.pdf"`,
        'Cache-Control': 'no-store, max-age=0',
        'X-Frame-Options': 'SAMEORIGIN',
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
