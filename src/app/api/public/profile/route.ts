import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import type { Participant, PublicFilleulProfile, PublicParrainProfile } from '@/types/database';
import { AppError, handleApiError } from '@/lib/errors';
import { normalizePhone } from '@/lib/normalization';
import { checkRateLimit, getClientIpFromHeaders, RATE_LIMITS } from '@/lib/rate-limit';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { createAccessToken, verifyAccessToken } from '@/lib/tokens';

export const dynamic = 'force-dynamic';

const verifyProfilePhoneSchema = z.object({
  token: z.string().min(10),
  phone: z.string().trim().min(6).max(30),
  role: z.enum(['FILLEUL', 'PARRAIN']).optional(),
});

async function buildProfilePayload(
  participant: Participant,
  supabase: ReturnType<typeof createServiceSupabaseClient>
): Promise<{ role: 'FILLEUL'; profile: PublicFilleulProfile } | { role: 'PARRAIN'; profile: PublicParrainProfile }> {
  if (participant.role === 'FILLEUL') {
    const { data: assignment } = await supabase
      .from('assignments')
      .select('id, assigned_at, parrain_id')
      .eq('filleul_id', participant.id)
      .eq('status', 'ACTIVE')
      .maybeSingle<{ id: string; assigned_at: string; parrain_id: string }>();

    let parrainInfo: PublicFilleulProfile['parrain'] = null;
    if (assignment?.parrain_id) {
      const { data: parrain } = await supabase
        .from('participants')
        .select('full_name, filiere, niveau, langue, phone, normalized_phone, sexe, formation')
        .eq('id', assignment.parrain_id)
        .maybeSingle<Participant>();

      if (parrain) {
        parrainInfo = {
          full_name: parrain.full_name,
          filiere: parrain.filiere,
          niveau: parrain.niveau,
          langue: parrain.langue,
          phone: parrain.phone,
          sexe: parrain.sexe,
          formation: parrain.formation,
        };
      }
    }

    const payload: PublicFilleulProfile = {
      full_name: participant.full_name,
      filiere: participant.filiere,
      niveau: participant.niveau,
      langue: participant.langue,
      formation: participant.formation,
      salle: participant.salle,
      verified_by_phone: true,
      has_assignment: Boolean(parrainInfo),
      parrain: parrainInfo,
      assigned_at: assignment?.assigned_at ?? null,
    };

    return { role: 'FILLEUL', profile: payload };
  }

  // Parcours PARRAIN
  const { data: activeAssignments } = await supabase
    .from('assignments')
    .select('id, assigned_at, filleul_id')
    .eq('parrain_id', participant.id)
    .eq('status', 'ACTIVE')
    .order('assigned_at', { ascending: true });

  const filleulIds = (activeAssignments ?? []).map((a) => a.filleul_id);
  const assignedAtMap = new Map((activeAssignments ?? []).map((a) => [a.filleul_id, a.assigned_at]));

  let filleuls: PublicParrainProfile['filleuls'] = [];
  if (filleulIds.length > 0) {
    const { data: filleulRows } = await supabase
      .from('participants')
      .select('id, full_name, filiere, niveau, langue, phone, normalized_phone, formation, salle')
      .in('id', filleulIds)
      .order('full_name', { ascending: true });

    filleuls = ((filleulRows ?? []) as Participant[]).map((f) => ({
      full_name: f.full_name,
      filiere: f.filiere,
      niveau: f.niveau,
      langue: f.langue,
      phone: f.phone,
      formation: f.formation,
      salle: f.salle,
      assigned_at: assignedAtMap.get(f.id) ?? '',
    }));
  }

  const payload: PublicParrainProfile = {
    full_name: participant.full_name,
    filiere: participant.filiere,
    niveau: participant.niveau,
    langue: participant.langue,
    sexe: participant.sexe,
    formation: participant.formation,
    verified_by_phone: true,
    filleuls_count: filleuls.length,
    filleuls,
  };

  return { role: 'PARRAIN', profile: payload };
}

export async function GET(request: NextRequest) {
  try {
    const ip = getClientIpFromHeaders(request.headers);
    const rate = checkRateLimit(`public_profile:${ip}`, RATE_LIMITS.PUBLIC_PROFILE);
    if (!rate.allowed) {
      throw new AppError('Trop de requêtes. Réessayez dans un instant.', 429, 'RATE_LIMITED');
    }

    const { searchParams } = new URL(request.url);
    const token = searchParams.get('token') ?? '';
    const roleParam = searchParams.get('role');
    const expectedRole = roleParam === 'FILLEUL' || roleParam === 'PARRAIN' ? roleParam : undefined;

    const decoded = verifyAccessToken(token, expectedRole);
    if (!decoded) {
      throw new AppError('Lien de consultation invalide ou expiré.', 403, 'INVALID_TOKEN');
    }

    const supabase = createServiceSupabaseClient();

    const { data: participant, error } = await supabase
      .from('participants')
      .select('id, full_name, filiere, niveau, langue, sexe, formation, salle, role, phone, normalized_phone')
      .eq('id', decoded.pid)
      .eq('role', decoded.role)
      .maybeSingle<Participant>();

    if (error || !participant) {
      throw new AppError('Profil introuvable.', 404, 'NOT_FOUND');
    }

    const result = await buildProfilePayload(participant, supabase);
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * Vérification complémentaire par téléphone pour déverrouiller les contacts complets
 * et le téléchargement d'attestation après une recherche initiale par nom.
 */
export async function POST(request: NextRequest) {
  try {
    const ip = getClientIpFromHeaders(request.headers);
    const rate = checkRateLimit(`public_profile:${ip}`, RATE_LIMITS.PUBLIC_PROFILE);
    if (!rate.allowed) {
      throw new AppError('Trop de requêtes. Réessayez dans un instant.', 429, 'RATE_LIMITED');
    }

    const body = await request.json();
    const parsed = verifyProfilePhoneSchema.parse(body);

    const decoded = verifyAccessToken(parsed.token, parsed.role);
    if (!decoded) {
      throw new AppError('Lien de consultation invalide ou expiré.', 403, 'INVALID_TOKEN');
    }

    const phoneRes = normalizePhone(parsed.phone);
    if (!phoneRes.valid || !phoneRes.normalized) {
      throw new AppError(phoneRes.reason ?? 'Format de numéro invalide.', 400, 'INVALID_PHONE');
    }

    const supabase = createServiceSupabaseClient();
    const { data: participant, error } = await supabase
      .from('participants')
      .select('id, full_name, filiere, niveau, langue, sexe, formation, salle, role, phone, normalized_phone')
      .eq('id', decoded.pid)
      .eq('role', decoded.role)
      .maybeSingle<Participant>();

    if (error || !participant) {
      throw new AppError('Profil introuvable.', 404, 'NOT_FOUND');
    }

    if (participant.normalized_phone !== phoneRes.normalized) {
      throw new AppError(
        'Le numéro saisi ne correspond pas au numéro enregistré pour ce profil.',
        403,
        'IDENTITY_MISMATCH'
      );
    }

    const upgradedToken = createAccessToken({
      pid: participant.id,
      role: participant.role,
      verifiedByPhone: true,
    });
    const result = await buildProfilePayload(participant, supabase);
    return NextResponse.json({ ...result, token: upgradedToken });
  } catch (error) {
    return handleApiError(error);
  }
}
