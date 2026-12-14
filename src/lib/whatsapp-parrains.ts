import { getFiliereFamily } from '@/lib/campaign-rules';
import { logWhatsappActivity } from '@/lib/gowa';
import { normalizePhoneToE164 } from '@/lib/phone-e164';
import { createServiceSupabaseClient, fetchAllRows } from '@/lib/supabase/admin';

export interface AuthorizeParrainsResult {
  campaignId: string;
  totalOfficialParrains: number;
  newlyEligible: number;
  accessRecordsSynced: number;
  validCount: number;
  needsReviewCount: number;
}

/**
 * Autorise de façon idempotente TOUS les parrains officiels (role = 'PARRAIN', filière GI/GRT)
 * à participer à la campagne de réattribution, y compris ceux sans filleul dans les anciens CSV.
 * Normalise leurs numéros en E.164 et signale les doublons / numéros invalides / absents.
 */
export async function authorizeAllOfficialParrains(
  campaignId: string,
  adminId: string | null
): Promise<AuthorizeParrainsResult> {
  const supabase = createServiceSupabaseClient();

  const [parrains, existingEligible, existingAccess] = await Promise.all([
    fetchAllRows<{
      id: string;
      full_name: string | null;
      phone: string | null;
      phone_raw: string | null;
      filiere: string | null;
    }>((from, to) =>
      supabase
        .from('participants')
        .select('id, full_name, phone, phone_raw, filiere')
        .eq('role', 'PARRAIN')
        .range(from, to)
    ),
    fetchAllRows<{ id: string; participant_id: string; status: string }>((from, to) =>
      supabase
        .from('eligible_parrains')
        .select('id, participant_id, status')
        .eq('campaign_id', campaignId)
        .range(from, to)
    ),
    fetchAllRows<{
      eligible_parrain_id: string;
      authorized: boolean;
      suspended_at: string | null;
      whatsapp_jid: string | null;
      whatsapp_lid: string | null;
    }>((from, to) =>
      supabase
        .from('sponsor_whatsapp_access')
        .select('eligible_parrain_id, authorized, suspended_at, whatsapp_jid, whatsapp_lid')
        .eq('campaign_id', campaignId)
        .range(from, to)
    ),
  ]);

  const officialParrains = parrains.filter((p) => getFiliereFamily(p.filiere) !== null);
  const existingMap = new Map(existingEligible.map((e) => [e.participant_id, e]));

  const toInsertEligible: Array<{
    campaign_id: string;
    participant_id: string;
    family: 'GI' | 'GRT';
    status: 'ACTIVE';
    added_by: string | null;
  }> = [];

  for (const p of officialParrains) {
    const fam = getFiliereFamily(p.filiere);
    if (!fam) continue;
    if (!existingMap.has(p.id)) {
      toInsertEligible.push({
        campaign_id: campaignId,
        participant_id: p.id,
        family: fam,
        status: 'ACTIVE',
        added_by: adminId,
      });
    }
  }

  if (toInsertEligible.length > 0) {
    for (let i = 0; i < toInsertEligible.length; i += 200) {
      await supabase
        .from('eligible_parrains')
        .upsert(toInsertEligible.slice(i, i + 200), {
          onConflict: 'campaign_id,participant_id',
          ignoreDuplicates: true,
        });
    }
  }

  // Recharger la liste complète des eligible_parrains de la campagne
  const allEligible = await fetchAllRows<{
    id: string;
    participant_id: string;
    status: string;
  }>((from, to) =>
    supabase
      .from('eligible_parrains')
      .select('id, participant_id, status')
      .eq('campaign_id', campaignId)
      .range(from, to)
  );

  const participantMap = new Map(parrains.map((p) => [p.id, p]));
  const accessMap = new Map(existingAccess.map((a) => [a.eligible_parrain_id, a]));

  // Compter les occurrences E.164 pour détecter les numéros dupliqués
  const e164Counts = new Map<string, number>();
  const parsedByParticipant = new Map<string, ReturnType<typeof normalizePhoneToE164>>();

  for (const e of allEligible) {
    const p = participantMap.get(e.participant_id);
    const parsed = normalizePhoneToE164(p?.phone ?? p?.phone_raw);
    parsedByParticipant.set(e.participant_id, parsed);
    if (parsed.status === 'VALID' && parsed.e164) {
      e164Counts.set(parsed.e164, (e164Counts.get(parsed.e164) ?? 0) + 1);
    }
  }

  const upserts: Array<Record<string, unknown>> = [];
  let validCount = 0;
  let needsReviewCount = 0;

  for (const e of allEligible) {
    const parsed = parsedByParticipant.get(e.participant_id);
    const prev = accessMap.get(e.id);

    let phoneStatus: string = 'UNVERIFIED';
    let needsReview = false;
    let reviewNote: string | null = null;

    if (!parsed || parsed.status === 'MISSING') {
      phoneStatus = 'MISSING';
      needsReview = true;
      reviewNote = 'Numéro absent dans les listes officielles';
    } else if (parsed.status === 'INVALID') {
      phoneStatus = 'INVALID';
      needsReview = true;
      reviewNote = parsed.reason ?? 'Numéro E.164 invalide';
    } else if (parsed.e164 && (e164Counts.get(parsed.e164) ?? 0) > 1) {
      phoneStatus = 'DUPLICATE';
      needsReview = true;
      reviewNote = `Numéro partagé par ${e164Counts.get(parsed.e164)} parrains : vérification administrative requise`;
    } else {
      phoneStatus = 'VALID';
      needsReview = false;
      validCount += 1;
    }

    if (needsReview) needsReviewCount += 1;

    upserts.push({
      eligible_parrain_id: e.id,
      participant_id: e.participant_id,
      campaign_id: campaignId,
      phone_e164: parsed?.e164 ?? null,
      phone_status: phoneStatus,
      whatsapp_jid: prev?.whatsapp_jid ?? parsed?.whatsappJid ?? null,
      whatsapp_lid: prev?.whatsapp_lid ?? null,
      authorized: prev ? prev.authorized : e.status === 'ACTIVE',
      needs_review: needsReview,
      review_note: reviewNote,
      updated_at: new Date().toISOString(),
    });
  }

  for (let i = 0; i < upserts.length; i += 200) {
    await supabase
      .from('sponsor_whatsapp_access')
      .upsert(upserts.slice(i, i + 200), { onConflict: 'eligible_parrain_id' });
  }

  await logWhatsappActivity({
    actorType: adminId ? 'ADMIN' : 'SYSTEM',
    actorId: adminId,
    action: 'GLOBAL_PARRAIN_AUTHORIZATION',
    targetType: 'selection_campaign',
    targetId: campaignId,
    result: 'SUCCESS',
    metadata: {
      total_official: officialParrains.length,
      newly_eligible: toInsertEligible.length,
      valid_phones: validCount,
      needs_review: needsReviewCount,
    },
  });

  return {
    campaignId,
    totalOfficialParrains: officialParrains.length,
    newlyEligible: toInsertEligible.length,
    accessRecordsSynced: upserts.length,
    validCount,
    needsReviewCount,
  };
}
