import { NextRequest, NextResponse } from 'next/server';
import type { Assignment, Participant } from '@/types/database';
import { generateAttestationPdf } from '@/lib/attestation-pdf';
import { AppError, handleApiError } from '@/lib/errors';
import { normalizePhone, scoreNameMatch } from '@/lib/normalization';
import { checkRateLimit, getClientIpFromHeaders, RATE_LIMITS } from '@/lib/rate-limit';
import { getPlatformSettings } from '@/lib/settings';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { isPublicAttributionPublished } from '@/lib/public-visibility';
import { verifyAccessToken } from '@/lib/tokens';
import { publicAttestationRequestSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const ip = getClientIpFromHeaders(request.headers);
    const rate = checkRateLimit(`public_attestation:${ip}`, RATE_LIMITS.PUBLIC_ATTESTATION);
    if (!rate.allowed) {
      throw new AppError(
        'Trop de demandes de génération d’attestation. Veuillez patienter.',
        429,
        'RATE_LIMITED'
      );
    }

    const body = await request.json();
    const parsed = publicAttestationRequestSchema.parse(body);

    // 1. Validation cryptographique & contrôle d'identité AVANT tout accès base de données
    let verifiedPid: string | null = null;
    let requiredNormalizedPhone: string | null = null;

    if (parsed.token) {
      // Vérifie que le jeton signé appartient STRICTEMENT à un FILLEUL.
      // Un parrain ne peut jamais utiliser son jeton pour télécharger l'attestation d'un filleul.
      const decoded = verifyAccessToken(parsed.token, 'FILLEUL');
      if (!decoded || decoded.pid.startsWith('phone:')) {
        throw new AppError(
          'Jeton invalide, expiré ou non autorisé pour la génération d’attestation.',
          403,
          'INVALID_TOKEN'
        );
      }

      verifiedPid = decoded.pid;
    } else if (parsed.full_name && parsed.phone) {
      const phoneRes = normalizePhone(parsed.phone);
      if (!phoneRes.valid || !phoneRes.normalized) {
        throw new AppError(
          phoneRes.reason ?? 'Numéro de téléphone invalide.',
          400,
          'INVALID_PHONE'
        );
      }
      requiredNormalizedPhone = phoneRes.normalized;
    }

    const supabase = createServiceSupabaseClient();
    const published = await isPublicAttributionPublished(supabase);
    if (!published) {
      throw new AppError(
        'Les attributions officielles ne sont pas encore publiées. Les attestations seront disponibles après validation finale de la campagne par l’administration.',
        403,
        'ATTESTATIONS_NOT_PUBLISHED'
      );
    }

    let filleul: Participant | null = null;

    if (verifiedPid) {
      const { data } = await supabase
        .from('participants')
        .select('*')
        .eq('id', verifiedPid)
        .eq('role', 'FILLEUL')
        .maybeSingle<Participant>();

      if (data && requiredNormalizedPhone && data.normalized_phone !== requiredNormalizedPhone) {
        throw new AppError(
          'Le numéro de téléphone saisi ne correspond pas au profil enregistré.',
          403,
          'IDENTITY_MISMATCH'
        );
      }

      filleul = data ?? null;
    } else if (parsed.full_name && requiredNormalizedPhone) {
      // Supporte le cas où plusieurs étudiants partagent un même numéro de téléphone
      const { data: candidates } = await supabase
        .from('participants')
        .select('*')
        .or(
          `normalized_phone.eq.${requiredNormalizedPhone},secondary_normalized_phones.cs.{${requiredNormalizedPhone}}`
        )
        .limit(10);

      const allRows = (candidates ?? []) as Participant[];
      if (allRows.length === 0) {
        throw new AppError(
          'Aucun profil filleul ne correspond à ces informations.',
          404,
          'NOT_FOUND'
        );
      }

      const filleulRows = allRows.filter((r) => r.role === 'FILLEUL');
      if (filleulRows.length === 0) {
        throw new AppError(
          'Les attestations de parrainage sont réservées exclusivement aux filleuls.',
          403,
          'FILLEUL_ONLY'
        );
      }

      const best = filleulRows
        .map((row) => ({ row, score: scoreNameMatch(parsed.full_name!, row.normalized_name) }))
        .sort((a, b) => b.score - a.score)[0];

      if (!best || best.score < 65) {
        throw new AppError(
          'Le nom saisi ne correspond pas au numéro de téléphone enregistré.',
          403,
          'IDENTITY_MISMATCH'
        );
      }

      filleul = best.row;
    }

    if (!filleul) {
      throw new AppError('Profil filleul introuvable.', 404, 'NOT_FOUND');
    }

    // Récupère toujours l'attribution ACTIVE en direct depuis la base de données
    const { data: activeAssignment } = await supabase
      .from('assignments')
      .select('id, parrain_id, parrain_phone_raw, parrain_phone_normalized')
      .eq('filleul_id', filleul.id)
      .eq('status', 'ACTIVE')
      .maybeSingle<Pick<Assignment, 'id' | 'parrain_id' | 'parrain_phone_raw' | 'parrain_phone_normalized'>>();

    if (!activeAssignment) {
      throw new AppError(
        'Aucune attribution active n’est disponible pour ce filleul pour le moment.',
        404,
        'NO_ACTIVE_ASSIGNMENT'
      );
    }

    let parrain: Participant | null = null;
    if (activeAssignment.parrain_id) {
      const { data: parrainRow } = await supabase
        .from('participants')
        .select('*')
        .eq('id', activeAssignment.parrain_id)
        .maybeSingle<Participant>();
      parrain = parrainRow ?? null;
    }

    const fallbackPhone =
      activeAssignment.parrain_phone_raw ||
      parrain?.phone_raw ||
      parrain?.phone ||
      activeAssignment.parrain_phone_normalized ||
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
            phone_raw: activeAssignment.parrain_phone_raw || parrain.phone_raw || parrain.phone,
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
      locale: parsed.locale,
    });

    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'Cache-Control': 'no-store, max-age=0',
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
