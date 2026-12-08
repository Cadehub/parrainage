import { NextRequest, NextResponse } from 'next/server';
import type { Participant } from '@/types/database';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { normalizeName, normalizePhone } from '@/lib/normalization';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { participantUpdateSchema, uuidParamSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin('VIEWER');
    const { id: rawId } = await context.params;
    const id = uuidParamSchema.parse(rawId);
    const supabase = createServiceSupabaseClient();

    const { data: participant, error } = await supabase
      .from('participants')
      .select('*')
      .eq('id', id)
      .maybeSingle<Participant>();

    if (error || !participant) {
      throw new AppError('Participant introuvable.', 404, 'NOT_FOUND');
    }

    let activeParrain: Participant | null = null;
    let activeFilleuls: Participant[] = [];
    let assignmentHistory: Array<{
      id: string;
      status: string;
      assigned_at: string;
      updated_at: string;
      parrain?: Pick<Participant, 'id' | 'full_name' | 'filiere' | 'phone'> | null;
      filleul?: Pick<Participant, 'id' | 'full_name' | 'filiere' | 'phone'> | null;
    }> = [];

    if (participant.role === 'FILLEUL') {
      const { data: history } = await supabase
        .from('assignments')
        .select('id, status, assigned_at, updated_at, parrain:participants!assignments_parrain_id_fkey(id, full_name, filiere, niveau, phone, sexe, formation)')
        .eq('filleul_id', participant.id)
        .order('assigned_at', { ascending: false });

      assignmentHistory = (history ?? []) as unknown as typeof assignmentHistory;
      const active = (history ?? []).find((h) => h.status === 'ACTIVE');
      activeParrain = (active?.parrain as unknown as Participant) ?? null;
    } else {
      const { data: activeRows } = await supabase
        .from('assignments')
        .select('id, status, assigned_at, updated_at, filleul:participants!assignments_filleul_id_fkey(*)')
        .eq('parrain_id', participant.id)
        .eq('status', 'ACTIVE')
        .order('assigned_at', { ascending: true });

      activeFilleuls = (activeRows ?? [])
        .map((r) => r.filleul as unknown as Participant)
        .filter(Boolean);
    }

    return NextResponse.json({
      participant,
      activeParrain,
      activeFilleuls,
      assignmentHistory,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireAdmin('EDITOR');
    const { id: rawId } = await context.params;
    const id = uuidParamSchema.parse(rawId);
    const body = await request.json();
    const parsed = participantUpdateSchema.parse(body);

    const supabase = createServiceSupabaseClient();

    const { data: existing, error: fetchError } = await supabase
      .from('participants')
      .select('*')
      .eq('id', id)
      .maybeSingle<Participant>();

    if (fetchError || !existing) {
      throw new AppError('Participant introuvable.', 404, 'NOT_FOUND');
    }

    // Empêche le changement de rôle si le participant a une attribution active
    if (parsed.role && parsed.role !== existing.role) {
      const { count } = await supabase
        .from('assignments')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'ACTIVE')
        .or(`filleul_id.eq.${id},parrain_id.eq.${id}`);

      if ((count ?? 0) > 0) {
        throw new AppError(
          'Impossible de modifier le rôle d’un participant ayant une attribution active. Retirez d’abord l’attribution.',
          409,
          'ACTIVE_ASSIGNMENT_CONFLICT'
        );
      }
    }

    const updatePayload: Record<string, unknown> = {};
    if (parsed.full_name !== undefined) {
      updatePayload.full_name = parsed.full_name;
      updatePayload.normalized_name = normalizeName(parsed.full_name);
    }
    if (parsed.phone !== undefined) {
      const phoneRes = normalizePhone(parsed.phone);
      if (!phoneRes.valid || !phoneRes.normalized || !phoneRes.display) {
        throw new AppError(phoneRes.reason ?? 'Numéro de téléphone invalide.', 400, 'INVALID_PHONE');
      }
      updatePayload.phone = phoneRes.display;
      updatePayload.normalized_phone = phoneRes.normalized;
    }
    if (parsed.role !== undefined) updatePayload.role = parsed.role;
    if (parsed.filiere !== undefined) updatePayload.filiere = parsed.filiere;
    if (parsed.niveau !== undefined) updatePayload.niveau = parsed.niveau;
    if (parsed.langue !== undefined) updatePayload.langue = parsed.langue;
    if (parsed.sexe !== undefined) updatePayload.sexe = parsed.sexe;
    if (parsed.formation !== undefined) updatePayload.formation = parsed.formation || null;
    if (parsed.salle !== undefined) updatePayload.salle = parsed.salle || null;
    if (parsed.notes !== undefined) updatePayload.notes = parsed.notes || null;
    if (parsed.external_ref !== undefined) updatePayload.external_ref = parsed.external_ref || null;

    const { data: updated, error: updateError } = await supabase
      .from('participants')
      .update(updatePayload)
      .eq('id', id)
      .select('*')
      .single<Participant>();

    if (updateError) {
      if (updateError.code === '23505') {
        throw new AppError(
          'Un autre participant utilise déjà ce numéro de téléphone ou cette référence externe.',
          409,
          'DUPLICATE_PARTICIPANT'
        );
      }
      throw new AppError('Impossible de mettre à jour ce participant.', 500, 'DB_ERROR');
    }

    await supabase.from('audit_logs').insert({
      admin_id: admin.id,
      action: 'PARTICIPANT_UPDATED',
      entity_type: 'participant',
      entity_id: updated.id,
      previous_values: {
        full_name: existing.full_name,
        phone: existing.phone,
        role: existing.role,
        filiere: existing.filiere,
        niveau: existing.niveau,
        langue: existing.langue,
        sexe: existing.sexe,
        formation: existing.formation,
        salle: existing.salle,
      },
      new_values: updatePayload,
    });

    return NextResponse.json({ participant: updated });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireAdmin('ADMIN');
    const { id: rawId } = await context.params;
    const id = uuidParamSchema.parse(rawId);
    const supabase = createServiceSupabaseClient();

    const { data: existing } = await supabase
      .from('participants')
      .select('*')
      .eq('id', id)
      .maybeSingle<Participant>();

    if (!existing) {
      throw new AppError('Participant introuvable.', 404, 'NOT_FOUND');
    }

    // Protège la suppression si le participant est référencé par des attributions
    const { count } = await supabase
      .from('assignments')
      .select('id', { count: 'exact', head: true })
      .or(`filleul_id.eq.${id},parrain_id.eq.${id}`);

    if ((count ?? 0) > 0) {
      throw new AppError(
        'Ce participant est lié à une ou plusieurs attributions (actives ou archivées) et ne peut être supprimé pour préserver la traçabilité.',
        409,
        'ASSIGNMENTS_EXIST'
      );
    }

    const { error } = await supabase.from('participants').delete().eq('id', id);
    if (error) {
      throw new AppError('Impossible de supprimer ce participant.', 500, 'DB_ERROR');
    }

    await supabase.from('audit_logs').insert({
      admin_id: admin.id,
      action: 'PARTICIPANT_DELETED',
      entity_type: 'participant',
      entity_id: id,
      previous_values: {
        full_name: existing.full_name,
        phone: existing.phone,
        role: existing.role,
      },
    });

    return NextResponse.json({ deleted: true });
  } catch (error) {
    return handleApiError(error);
  }
}
