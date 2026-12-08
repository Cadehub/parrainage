import { NextRequest, NextResponse } from 'next/server';
import type { Participant } from '@/types/database';
import { generateAttestationPdf } from '@/lib/attestation-pdf';
import { AppError, handleApiError } from '@/lib/errors';
import { normalizePhone, scoreNameMatch } from '@/lib/normalization';
import { checkRateLimit, getClientIpFromHeaders, RATE_LIMITS } from '@/lib/rate-limit';
import { getPlatformSettings } from '@/lib/settings';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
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
      // Les informations figurant sur l'attestation proviennent directement des données
      // officielles importées (CSV) en base — aucune ressaisie n'est demandée au filleul.
      const decoded = verifyAccessToken(parsed.token, 'FILLEUL');
      if (!decoded) {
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
      // Double vérification identitaire : numéro normalisé exact + correspondance de nom
      const { data } = await supabase
        .from('participants')
        .select('*')
        .eq('normalized_phone', requiredNormalizedPhone)
        .maybeSingle<Participant>();

      if (!data) {
        throw new AppError(
          'Aucun profil filleul ne correspond à ces informations.',
          404,
          'NOT_FOUND'
        );
      }

      if (data.role !== 'FILLEUL') {
        throw new AppError(
          'Les attestations de parrainage sont réservées exclusivement aux filleuls.',
          403,
          'FILLEUL_ONLY'
        );
      }

      const matchScore = scoreNameMatch(parsed.full_name, data.normalized_name);
      if (matchScore < 65) {
        throw new AppError(
          'Le nom saisi ne correspond pas au numéro de téléphone enregistré.',
          403,
          'IDENTITY_MISMATCH'
        );
      }

      filleul = data;
    }

    if (!filleul) {
      throw new AppError('Profil filleul introuvable.', 404, 'NOT_FOUND');
    }

    // Récupère toujours l'attribution ACTIVE en direct depuis la base de données
    const { data: activeAssignment } = await supabase
      .from('assignments')
      .select('id, parrain_id')
      .eq('filleul_id', filleul.id)
      .eq('status', 'ACTIVE')
      .maybeSingle<{ id: string; parrain_id: string }>();

    if (!activeAssignment) {
      throw new AppError(
        'Aucune attribution active n’est disponible pour ce filleul pour le moment.',
        404,
        'NO_ACTIVE_ASSIGNMENT'
      );
    }

    const { data: parrain } = await supabase
      .from('participants')
      .select('*')
      .eq('id', activeAssignment.parrain_id)
      .maybeSingle<Participant>();

    if (!parrain) {
      throw new AppError('Parrain attribué introuvable.', 404, 'PARRAIN_NOT_FOUND');
    }

    const settings = await getPlatformSettings();
    const { bytes, fileName } = await generateAttestationPdf({
      filleul,
      parrain,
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
