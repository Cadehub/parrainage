import { NextRequest, NextResponse } from 'next/server';
import type { Participant } from '@/types/database';
import { requireAdmin } from '@/lib/auth';
import { canonicalizeFiliereForDb, getFiliereFamily } from '@/lib/campaign-rules';
import { AppError, handleApiError } from '@/lib/errors';
import { normalizeName, sanitizePostgrestFilterValue } from '@/lib/normalization';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import {
  normalizePhoneForStorage,
  participantUpdateSchema,
  uuidParamSchema,
} from '@/lib/validation';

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
    let activeAssignmentMeta: {
      id: string;
      parrain_phone_raw: string | null;
      matching_status: string;
      matching_notes: string | null;
    } | null = null;
    let activeFilleuls: Participant[] = [];
    let assignmentHistory: Array<{
      id: string;
      status: string;
      assigned_at: string;
      ended_at?: string | null;
      updated_at: string;
      parrain_phone_raw?: string | null;
      change_reason?: string | null;
      matching_status?: string;
      parrain?: Pick<Participant, 'id' | 'full_name' | 'filiere' | 'phone'> | null;
      filleul?: Pick<Participant, 'id' | 'full_name' | 'filiere' | 'phone'> | null;
    }> = [];

    if (participant.role === 'FILLEUL') {
      const { data: history } = await supabase
        .from('assignments')
        .select(
          'id, status, assigned_at, ended_at, updated_at, parrain_phone_raw, change_reason, matching_status, matching_notes, parrain:participants!assignments_parrain_id_fkey(id, full_name, filiere, niveau, phone, phone_raw, sexe, formation)'
        )
        .eq('filleul_id', participant.id)
        .order('assigned_at', { ascending: false });

      assignmentHistory = (history ?? []) as unknown as typeof assignmentHistory;
      const active = (history ?? []).find((h) => h.status === 'ACTIVE');
      if (active) {
        activeParrain = (active.parrain as unknown as Participant) ?? null;
        activeAssignmentMeta = {
          id: active.id as string,
          parrain_phone_raw: (active.parrain_phone_raw as string | null) ?? null,
          matching_status: (active.matching_status as string) ?? 'MATCHED',
          matching_notes: (active.matching_notes as string | null) ?? null,
        };
      }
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
      activeAssignmentMeta,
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

    const nextFullName = parsed.full_name !== undefined ? parsed.full_name : existing.full_name;
    const nextPhoneRaw = parsed.phone !== undefined ? parsed.phone : (existing.phone ?? existing.phone_raw);

    if (!nextFullName && !nextPhoneRaw) {
      throw new AppError(
        'Un participant doit conserver au moins un nom ou un numéro de téléphone.',
        400,
        'MISSING_IDENTITY'
      );
    }

    const updatePayload: Record<string, unknown> = {};
    if (parsed.full_name !== undefined) {
      updatePayload.full_name = parsed.full_name || null;
      updatePayload.normalized_name = parsed.full_name ? normalizeName(parsed.full_name) : null;
    }
    if (parsed.phone !== undefined) {
      const phoneStored = normalizePhoneForStorage(parsed.phone);
      updatePayload.phone = phoneStored.phone;
      updatePayload.phone_raw = phoneStored.phone_raw;
      updatePayload.normalized_phone = phoneStored.normalized_phone;
      updatePayload.secondary_normalized_phones = phoneStored.secondary_normalized_phones;
    }
    if (parsed.role !== undefined) updatePayload.role = parsed.role;
    if (parsed.filiere !== undefined) {
      updatePayload.filiere = parsed.filiere ? canonicalizeFiliereForDb(parsed.filiere) : 'GI';
    }
    if (parsed.niveau !== undefined) updatePayload.niveau = parsed.niveau || null;
    if (parsed.langue !== undefined) updatePayload.langue = parsed.langue ?? null;
    if (parsed.sexe !== undefined) updatePayload.sexe = parsed.sexe ?? null;
    if (parsed.formation !== undefined) updatePayload.formation = parsed.formation || null;
    if (parsed.salle !== undefined) updatePayload.salle = parsed.salle || null;
    if (parsed.notes !== undefined) updatePayload.notes = parsed.notes || null;
    if (parsed.external_ref !== undefined) updatePayload.external_ref = parsed.external_ref || null;
    if (parsed.is_ambiguous !== undefined) updatePayload.is_ambiguous = parsed.is_ambiguous;
    if (parsed.ambiguity_note !== undefined) updatePayload.ambiguity_note = parsed.ambiguity_note || null;

    const checkName =
      typeof updatePayload.normalized_name === 'string' ? updatePayload.normalized_name : null;
    const checkPhone =
      typeof updatePayload.normalized_phone === 'string' ? updatePayload.normalized_phone : null;
    if (checkName || checkPhone) {
      const dupConds: string[] = [];
      if (checkName) dupConds.push(`normalized_name.eq.${sanitizePostgrestFilterValue(checkName)}`);
      if (checkPhone) dupConds.push(`normalized_phone.eq.${sanitizePostgrestFilterValue(checkPhone)}`);
      const { data: dupRow } = await supabase
        .from('participants')
        .select('id, full_name, normalized_phone')
        .neq('id', id)
        .or(dupConds.join(','))
        .limit(1);
      const firstDup = dupRow?.[0];
      if (firstDup) {
        throw new AppError(
          `Un autre participant utilise déjà ce nom ou ce numéro (${firstDup.full_name ?? firstDup.normalized_phone}).`,
          409,
          'DUPLICATE_PARTICIPANT'
        );
      }
    }

    const { data: updated, error: updateError } = await supabase
      .from('participants')
      .update(updatePayload)
      .eq('id', id)
      .select('*')
      .single<Participant>();

    if (updateError) {
      if (updateError.code === '23505') {
        throw new AppError(
          'Un autre participant utilise déjà ce nom, ce numéro de téléphone ou cette référence externe.',
          409,
          'DUPLICATE_PARTICIPANT'
        );
      }
      throw new AppError('Impossible de mettre à jour ce participant.', 500, 'DB_ERROR');
    }

    // Synchronisation complète dans toute la plateforme (eligible_parrains, assignments, whatsapp_consents)
    if (updated.role === 'PARRAIN') {
      const syncedFamily = getFiliereFamily(updated.filiere);
      if (syncedFamily) {
        await supabase
          .from('eligible_parrains')
          .update({ family: syncedFamily })
          .eq('participant_id', updated.id)
          .eq('status', 'ACTIVE');
      }
      if (parsed.phone !== undefined) {
        await supabase
          .from('assignments')
          .update({
            parrain_phone_raw: updated.phone_raw ?? updated.phone,
            parrain_phone_normalized: updated.normalized_phone,
          })
          .eq('parrain_id', updated.id)
          .eq('status', 'ACTIVE');
      }
    }
    if (parsed.phone !== undefined && updated.normalized_phone) {
      const { data: existingConsent } = await supabase
        .from('whatsapp_consents')
        .select('status')
        .eq('participant_id', updated.id)
        .maybeSingle();
      if (existingConsent?.status !== 'REVOKED') {
        await supabase.from('whatsapp_consents').upsert(
          {
            participant_id: updated.id,
            phone_e164: updated.normalized_phone,
            status: 'GRANTED',
            category: 'OFFICIAL_SPONSORSHIP',
            consent_source: 'ADMIN_OFFICIALLY_ENROLLED',
            consented_at: new Date().toISOString(),
            policy_version: 'v1-2026',
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'participant_id' }
        );
      }
    }

    await supabase.from('audit_logs').insert({
      admin_id: admin.id,
      action: 'PARTICIPANT_UPDATED',
      entity_type: 'participant',
      entity_id: updated.id,
      previous_values: {
        full_name: existing.full_name,
        phone: existing.phone,
        phone_raw: existing.phone_raw,
        role: existing.role,
        filiere: existing.filiere,
        niveau: existing.niveau,
        langue: existing.langue,
        sexe: existing.sexe,
        formation: existing.formation,
        salle: existing.salle,
        is_ambiguous: existing.is_ambiguous,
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
