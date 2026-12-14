import crypto from 'crypto';
import { extractE164FromJid } from '@/lib/phone-e164';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';

export interface ResolvedParrainMatch {
  status: 'MATCHED' | 'NOT_FOUND' | 'DUPLICATE_OR_AMBIGUOUS' | 'SUSPENDED' | 'NEEDS_REVIEW';
  eligibleParrainId?: string;
  campaignId?: string;
  participantId?: string;
  fullName?: string | null;
  phoneE164?: string | null;
  reason?: string;
}

/**
 * Résout un expéditeur WhatsApp vérifié (JID / LID fourni par GOWA) vers un UNIQUE parrain autorisé.
 * Ne se fie jamais au nom écrit dans le corps du message ou au nom de profil WhatsApp.
 */
export async function resolveSenderToAuthorizedParrain(
  senderJid: string,
  senderLid?: string | null
): Promise<ResolvedParrainMatch> {
  const supabase = createServiceSupabaseClient();

  const e164 = extractE164FromJid(senderJid);

  // Trouver la dernière campagne ouverte (ou en cours)
  const { data: activeCampaign } = await supabase
    .from('selection_campaigns')
    .select('id, status')
    .in('status', ['OPEN', 'CLOSED', 'RESOLUTION', 'VALIDATION', 'FINALIZED'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!activeCampaign) {
    return { status: 'NOT_FOUND', reason: 'Aucune campagne active trouvée.' };
  }

  let rows: Array<Record<string, unknown>> = [];

  if (e164) {
    // Chercher par numéro principal (phone_e164) OU numéro secondaire (séparé par "/" dans les CSV)
    const { data: primaryRows } = await supabase
      .from('sponsor_whatsapp_access')
      .select(
        'eligible_parrain_id, participant_id, campaign_id, phone_e164, phone_status, authorized, suspended_at, needs_review, participant:participants!sponsor_whatsapp_access_participant_id_fkey(full_name, secondary_normalized_phones)'
      )
      .eq('campaign_id', activeCampaign.id)
      .eq('phone_e164', e164);

    if (primaryRows && primaryRows.length > 0) {
      rows = primaryRows;
    } else {
      const { data: allCampAccess } = await supabase
        .from('sponsor_whatsapp_access')
        .select(
          'eligible_parrain_id, participant_id, campaign_id, phone_e164, phone_status, authorized, suspended_at, needs_review, participant:participants!sponsor_whatsapp_access_participant_id_fkey(full_name, secondary_normalized_phones)'
        )
        .eq('campaign_id', activeCampaign.id);

      rows = (allCampAccess ?? []).filter((r) => {
        const part = r.participant as { secondary_normalized_phones?: string[] | null } | null;
        return Array.isArray(part?.secondary_normalized_phones) &&
          part.secondary_normalized_phones.includes(e164);
      });
    }
  } else if (senderLid) {
    const { data: lidRows } = await supabase
      .from('sponsor_whatsapp_access')
      .select(
        'eligible_parrain_id, participant_id, campaign_id, phone_e164, phone_status, authorized, suspended_at, needs_review, participant:participants!sponsor_whatsapp_access_participant_id_fkey(full_name, secondary_normalized_phones)'
      )
      .eq('campaign_id', activeCampaign.id)
      .eq('whatsapp_lid', senderLid);
    rows = lidRows ?? [];
  } else {
    return { status: 'NOT_FOUND', reason: 'Identifiant expéditeur non vérifiable en E.164.' };
  }

  if (!rows || rows.length === 0) {
    return { status: 'NOT_FOUND', reason: 'Aucun parrain correspondant à ce numéro.' };
  }

  if (rows.length > 1) {
    return {
      status: 'DUPLICATE_OR_AMBIGUOUS',
      reason: 'Plusieurs profils parrains partagent ce numéro. Vérification administrative requise.',
    };
  }

  const row = rows[0] as unknown as {
    eligible_parrain_id: string;
    participant_id: string;
    campaign_id: string;
    phone_e164: string | null;
    phone_status: string;
    authorized: boolean;
    suspended_at: string | null;
    needs_review: boolean;
    participant: { full_name: string | null } | null;
  };

  if (row.phone_status === 'DUPLICATE' || row.phone_status === 'AMBIGUOUS' || row.needs_review) {
    return {
      status: 'NEEDS_REVIEW',
      eligibleParrainId: row.eligible_parrain_id,
      reason: 'Ce profil nécessite une vérification administrative préalable.',
    };
  }

  if (!row.authorized || row.suspended_at) {
    return {
      status: 'SUSPENDED',
      eligibleParrainId: row.eligible_parrain_id,
      reason: 'Votre accès parrain a été suspendu par l’administration.',
    };
  }

  return {
    status: 'MATCHED',
    eligibleParrainId: row.eligible_parrain_id,
    campaignId: row.campaign_id,
    participantId: row.participant_id,
    fullName: row.participant?.full_name ?? null,
    phoneE164: row.phone_e164,
  };
}

export function hashWhatsappToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

/**
 * Génère un jeton aléatoire de 256 bits (>= 32 octets), stocke uniquement son hash SHA-256
 * avec une durée de validité courte (5 minutes par défaut), usage unique.
 */
export async function createWhatsappAccessToken(params: {
  eligibleParrainId: string;
  campaignId: string;
  senderJid: string;
  ttlMinutes?: number;
}): Promise<{ rawToken: string; expiresAt: string; magicUrl: string }> {
  const supabase = createServiceSupabaseClient();
  const rawToken = crypto.randomBytes(32).toString('hex'); // 256 bits
  const tokenHash = hashWhatsappToken(rawToken);
  const ttlMs = (params.ttlMinutes ?? 5) * 60 * 1000;
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();

  const { error } = await supabase.from('whatsapp_access_tokens').insert({
    token_hash: tokenHash,
    eligible_parrain_id: params.eligibleParrainId,
    campaign_id: params.campaignId,
    sender_jid: params.senderJid,
    expires_at: expiresAt,
  });

  if (error) {
    throw new Error(`Impossible de créer le jeton d'accès : ${error.message}`);
  }

  // Incrémenter compteur de demandes sur sponsor_whatsapp_access
  const { data: acc } = await supabase
    .from('sponsor_whatsapp_access')
    .select('access_request_count')
    .eq('eligible_parrain_id', params.eligibleParrainId)
    .maybeSingle();

  await supabase
    .from('sponsor_whatsapp_access')
    .update({
      last_access_requested_at: new Date().toISOString(),
      access_request_count: (acc?.access_request_count ?? 0) + 1,
      updated_at: new Date().toISOString(),
    })
    .eq('eligible_parrain_id', params.eligibleParrainId);

  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const magicUrl = `${appUrl}/api/parrain/auth/whatsapp?token=${rawToken}`;

  return { rawToken, expiresAt, magicUrl };
}
