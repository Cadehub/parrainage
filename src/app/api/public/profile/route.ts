import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import type {
  Assignment,
  Participant,
  PublicFilleulProfile,
  PublicParrainProfile,
} from '@/types/database';
import { AppError, handleApiError } from '@/lib/errors';
import { isUsableHumanName, normalizePhone } from '@/lib/normalization';
import { checkRateLimit, getClientIpFromHeaders, RATE_LIMITS } from '@/lib/rate-limit';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { isPublicAttributionPublished } from '@/lib/public-visibility';
import { createAccessToken, verifyAccessToken } from '@/lib/tokens';

export const dynamic = 'force-dynamic';

const verifyProfilePhoneSchema = z.object({
  token: z.string().min(10),
  phone: z.string().trim().min(6).max(60),
  role: z.enum(['FILLEUL', 'PARRAIN']).optional(),
});

async function buildParrainProfileByPhoneOnly(
  phoneKey: string,
  supabase: ReturnType<typeof createServiceSupabaseClient>
): Promise<{ role: 'PARRAIN'; profile: PublicParrainProfile }> {
  const isNormalized = phoneKey.startsWith('+');
  let query = supabase
    .from('assignments')
    .select('id, assigned_at, filleul_id, parrain_phone_raw, parrain_phone_normalized')
    .eq('status', 'ACTIVE')
    .is('parrain_id', null);

  query = isNormalized
    ? query.eq('parrain_phone_normalized', phoneKey)
    : query.eq('parrain_phone_raw', phoneKey);

  const { data: activeAssignments } = await query.order('assigned_at', { ascending: true });
  const rows = (activeAssignments ?? []) as Array<
    Pick<Assignment, 'id' | 'assigned_at' | 'filleul_id' | 'parrain_phone_raw'>
  >;

  if (rows.length === 0) {
    throw new AppError('Profil introuvable.', 404, 'NOT_FOUND');
  }

  const rawDisplayPhone = rows[0]?.parrain_phone_raw ?? phoneKey;
  const filleulIds = rows.map((a) => a.filleul_id);
  const assignedAtMap = new Map(rows.map((a) => [a.filleul_id, a.assigned_at]));

  let filleuls: PublicParrainProfile['filleuls'] = [];
  if (filleulIds.length > 0) {
    const { data: filleulRows } = await supabase
      .from('participants')
      .select('id, full_name, filiere, niveau, langue, phone, phone_raw, formation, salle')
      .in('id', filleulIds)
      .order('full_name', { ascending: true });

    filleuls = ((filleulRows ?? []) as Participant[]).map((f) => ({
      full_name: isUsableHumanName(f.full_name) ? f.full_name : null,
      filiere: f.filiere,
      niveau: f.niveau,
      langue: f.langue,
      phone: f.phone ?? f.phone_raw ?? null,
      formation: f.formation,
      salle: f.salle,
      assigned_at: assignedAtMap.get(f.id) ?? '',
    }));
  }

  return {
    role: 'PARRAIN',
    profile: {
      full_name: null,
      phone: rawDisplayPhone,
      filiere: null,
      niveau: null,
      langue: null,
      sexe: null,
      formation: null,
      verified_by_phone: true,
      filleuls_count: filleuls.length,
      filleuls,
    },
  };
}

async function buildProfilePayload(
  participant: Participant,
  supabase: ReturnType<typeof createServiceSupabaseClient>,
  published: boolean
): Promise<{ role: 'FILLEUL'; profile: PublicFilleulProfile } | { role: 'PARRAIN'; profile: PublicParrainProfile }> {
  if (participant.role === 'FILLEUL') {
    if (!published) {
      const payload: PublicFilleulProfile = {
        full_name: isUsableHumanName(participant.full_name) ? participant.full_name : null,
        filiere: participant.filiere,
        niveau: participant.niveau,
        langue: participant.langue,
        formation: participant.formation,
        salle: participant.salle,
        verified_by_phone: true,
        has_assignment: false,
        publication_pending: true,
        parrain: null,
        assigned_at: null,
      };
      return { role: 'FILLEUL', profile: payload };
    }

    const { data: assignment } = await supabase
      .from('assignments')
      .select('id, assigned_at, parrain_id, parrain_phone_raw, parrain_phone_normalized, matching_status')
      .eq('filleul_id', participant.id)
      .eq('status', 'ACTIVE')
      .maybeSingle<
        Pick<
          Assignment,
          | 'id'
          | 'assigned_at'
          | 'parrain_id'
          | 'parrain_phone_raw'
          | 'parrain_phone_normalized'
          | 'matching_status'
        >
      >();

    let parrainInfo: PublicFilleulProfile['parrain'] = null;
    if (assignment) {
      let parrainRow: Participant | null = null;
      if (assignment.parrain_id) {
        const { data: fetched } = await supabase
          .from('participants')
          .select('full_name, filiere, niveau, langue, phone, phone_raw, normalized_phone, sexe, formation')
          .eq('id', assignment.parrain_id)
          .maybeSingle<Participant>();
        parrainRow = fetched ?? null;
      }

      const rawPhone =
        assignment.parrain_phone_raw ||
        parrainRow?.phone_raw ||
        parrainRow?.phone ||
        assignment.parrain_phone_normalized ||
        null;

      if (parrainRow || rawPhone) {
        parrainInfo = {
          full_name: isUsableHumanName(parrainRow?.full_name) ? parrainRow!.full_name : null,
          filiere: parrainRow?.filiere ?? null,
          niveau: parrainRow?.niveau ?? null,
          langue: parrainRow?.langue ?? null,
          phone: parrainRow?.phone ?? rawPhone,
          phone_raw: rawPhone,
          sexe: parrainRow?.sexe ?? null,
          formation: parrainRow?.formation ?? null,
          matching_status: assignment.matching_status,
        };
      }
    }

    const payload: PublicFilleulProfile = {
      full_name: isUsableHumanName(participant.full_name) ? participant.full_name : null,
      filiere: participant.filiere,
      niveau: participant.niveau,
      langue: participant.langue,
      formation: participant.formation,
      salle: participant.salle,
      verified_by_phone: true,
      has_assignment: Boolean(assignment && parrainInfo),
      parrain: parrainInfo,
      assigned_at: assignment?.assigned_at ?? null,
    };

    return { role: 'FILLEUL', profile: payload };
  }

  if (!published) {
    const payload: PublicParrainProfile = {
      full_name: isUsableHumanName(participant.full_name) ? participant.full_name : null,
      phone: participant.phone ?? participant.phone_raw ?? null,
      filiere: participant.filiere,
      niveau: participant.niveau,
      langue: participant.langue,
      sexe: participant.sexe,
      formation: participant.formation,
      verified_by_phone: true,
      publication_pending: true,
      filleuls_count: 0,
      filleuls: [],
    };
    return { role: 'PARRAIN', profile: payload };
  }

  // Parcours PARRAIN : inclut les attributions liées par parrain_id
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
      .select('id, full_name, filiere, niveau, langue, phone, phone_raw, normalized_phone, formation, salle')
      .in('id', filleulIds)
      .order('full_name', { ascending: true });

    filleuls = ((filleulRows ?? []) as Participant[]).map((f) => ({
      full_name: isUsableHumanName(f.full_name) ? f.full_name : null,
      filiere: f.filiere,
      niveau: f.niveau,
      langue: f.langue,
      phone: f.phone ?? f.phone_raw ?? null,
      formation: f.formation,
      salle: f.salle,
      assigned_at: assignedAtMap.get(f.id) ?? '',
    }));
  }

  const payload: PublicParrainProfile = {
    full_name: isUsableHumanName(participant.full_name) ? participant.full_name : null,
    phone: participant.phone ?? participant.phone_raw ?? null,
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
    const published = await isPublicAttributionPublished(supabase);

    if (decoded.role === 'PARRAIN' && decoded.pid.startsWith('phone:')) {
      if (!published) {
        throw new AppError('Profil introuvable.', 404, 'NOT_FOUND');
      }
      const phoneKey = decoded.pid.slice('phone:'.length);
      const phoneOnlyResult = await buildParrainProfileByPhoneOnly(phoneKey, supabase);
      return NextResponse.json(phoneOnlyResult);
    }

    const { data: participant, error } = await supabase
      .from('participants')
      .select(
        'id, full_name, filiere, niveau, langue, sexe, formation, salle, role, phone, phone_raw, normalized_phone'
      )
      .eq('id', decoded.pid)
      .eq('role', decoded.role)
      .maybeSingle<Participant>();

    if (error || !participant) {
      throw new AppError('Profil introuvable.', 404, 'NOT_FOUND');
    }

    const result = await buildProfilePayload(participant, supabase, published);
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}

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
    if (!decoded || decoded.pid.startsWith('phone:')) {
      throw new AppError('Lien de consultation invalide ou expiré.', 403, 'INVALID_TOKEN');
    }

    const phoneRes = normalizePhone(parsed.phone);
    if (!phoneRes.valid || !phoneRes.normalized) {
      throw new AppError(phoneRes.reason ?? 'Format de numéro invalide.', 400, 'INVALID_PHONE');
    }

    const supabase = createServiceSupabaseClient();
    const { data: participant, error } = await supabase
      .from('participants')
      .select(
        'id, full_name, filiere, niveau, langue, sexe, formation, salle, role, phone, phone_raw, normalized_phone, secondary_normalized_phones'
      )
      .eq('id', decoded.pid)
      .eq('role', decoded.role)
      .maybeSingle<Participant>();

    if (error || !participant) {
      throw new AppError('Profil introuvable.', 404, 'NOT_FOUND');
    }

    const allKnownPhones = [
      participant.normalized_phone,
      ...(participant.secondary_normalized_phones ?? []),
    ].filter(Boolean);

    if (!allKnownPhones.includes(phoneRes.normalized)) {
      throw new AppError(
        'Le numéro saisi ne correspond pas au numéro enregistré pour ce profil.',
        403,
        'IDENTITY_MISMATCH'
      );
    }

    const published = await isPublicAttributionPublished(supabase);
    const upgradedToken = createAccessToken({
      pid: participant.id,
      role: participant.role,
      verifiedByPhone: true,
    });
    const result = await buildProfilePayload(participant, supabase, published);
    return NextResponse.json({ ...result, token: upgradedToken });
  } catch (error) {
    return handleApiError(error);
  }
}
