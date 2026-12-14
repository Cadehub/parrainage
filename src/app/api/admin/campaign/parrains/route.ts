import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { canonicalizeFiliereForDb, getFiliereFamily } from '@/lib/campaign-rules';
import { AppError, handleApiError } from '@/lib/errors';
import { normalizeName } from '@/lib/normalization';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { adminAddEligibleParrainSchema, normalizePhoneForStorage } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin('ADMIN');
    const body = await request.json();
    const parsed = adminAddEligibleParrainSchema.parse(body);
    const supabase = createServiceSupabaseClient();

    if (parsed.action === 'authorize_all') {
      const { data, error } = await supabase.rpc('admin_authorize_all_parrains', {
        p_campaign: parsed.campaign_id,
        p_admin: admin.id,
      });
      if (error) throw new AppError(error.message, 400, 'AUTHORIZE_ALL_FAILED');
      return NextResponse.json({ result: data });
    }

    if (parsed.action === 'remove') {
      if (!parsed.eligible_parrain_id) {
        throw new AppError('eligible_parrain_id requis.', 400, 'BAD_REQUEST');
      }
      const { data, error } = await supabase.rpc('admin_remove_eligible_parrain', {
        p_eligible: parsed.eligible_parrain_id,
        p_admin: admin.id,
      });
      if (error) throw new AppError(error.message, 400, 'REMOVE_FAILED');
      return NextResponse.json({ result: data });
    }

    if (parsed.action === 'add') {
      if (!parsed.participant_id || !parsed.family) {
        throw new AppError('participant_id et family (GI/GRT) requis.', 400, 'BAD_REQUEST');
      }
      const { data, error } = await supabase.rpc('admin_add_eligible_parrain', {
        p_campaign: parsed.campaign_id,
        p_participant: parsed.participant_id,
        p_family: parsed.family,
        p_admin: admin.id,
      });
      if (error) throw new AppError(error.message, 400, 'ADD_FAILED');
      return NextResponse.json({ result: data });
    }

    // action === 'create_and_add' : ajout manuel d'un parrain absent des CSV
    if (!parsed.full_name) {
      throw new AppError('Nom complet requis pour créer un parrain.', 400, 'BAD_REQUEST');
    }
    const family = parsed.family ?? getFiliereFamily(parsed.filiere);
    if (!family) {
      throw new AppError('Famille de filière (GI ou GRT) requise.', 400, 'BAD_REQUEST');
    }
    const filiere = canonicalizeFiliereForDb(parsed.filiere?.trim() || `${family}2`);
    const niveau = parsed.niveau?.trim() || '2';
    const phoneData = normalizePhoneForStorage(parsed.phone ?? null);

    const { data: createdParticipant, error: insertErr } = await supabase
      .from('participants')
      .insert({
        full_name: parsed.full_name.trim(),
        normalized_name: normalizeName(parsed.full_name),
        phone: phoneData.phone,
        phone_raw: phoneData.phone_raw,
        normalized_phone: phoneData.normalized_phone,
        secondary_normalized_phones: phoneData.secondary_normalized_phones,
        role: 'PARRAIN',
        filiere,
        niveau,
        langue: 'FR',
        source_file: 'MANUAL_ADMIN_CAMPAIGN',
      })
      .select('id')
      .single();

    if (insertErr || !createdParticipant) {
      const isDup = insertErr?.code === '23505';
      throw new AppError(
        isDup
          ? 'Un participant existe déjà avec ce nom ou ce numéro de téléphone.'
          : insertErr?.message || 'Impossible de créer le parrain.',
        isDup ? 409 : 400,
        isDup ? 'DUPLICATE_PARTICIPANT' : 'CREATE_PARRAIN_FAILED'
      );
    }

    const { data: added, error: addErr } = await supabase.rpc('admin_add_eligible_parrain', {
      p_campaign: parsed.campaign_id,
      p_participant: createdParticipant.id,
      p_family: family,
      p_admin: admin.id,
    });

    if (addErr) {
      throw new AppError(addErr.message, 400, 'ADD_FAILED');
    }

    return NextResponse.json(
      { participant_id: createdParticipant.id, eligible: added },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error);
  }
}
