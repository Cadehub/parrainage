import crypto from 'crypto';
import {
  checkGowaConnection,
  isPhoneOnWhatsapp,
  logWhatsappActivity,
  sendGowaInteractiveButtons,
  sendGowaInteractiveUrl,
  sendGowaText,
} from '@/lib/gowa';
import { isUsableHumanName } from '@/lib/normalization';
import { normalizePhoneToE164, parseMultiplePhonesToE164 } from '@/lib/phone-e164';
import { createServiceSupabaseClient, fetchAllRows } from '@/lib/supabase/admin';
import { createAccessToken } from '@/lib/tokens';
import {
  buildGeneralAnnouncementContent,
  decodeQuickReplyButtonPayload,
  formatFilleulsListForParrain,
  formatParrainDisplayForMessage,
  normalizeParticipantLanguage,
  renderWhatsappTemplate,
} from '@/lib/whatsapp-templates';

export function collectParticipantPhonesE164(p: {
  phone?: string | null;
  phone_raw?: string | null;
  secondary_normalized_phones?: string[] | null;
} | null | undefined): string[] {
  if (!p) return [];
  const seen = new Set<string>();
  const addFromRaw = (raw: string | null | undefined) => {
    const res = parseMultiplePhonesToE164(raw);
    for (const num of res.allE164s) seen.add(num);
  };
  addFromRaw(p.phone_raw);
  addFromRaw(p.phone);
  for (const sec of p.secondary_normalized_phones ?? []) {
    const res = normalizePhoneToE164(sec);
    if (res.status === 'VALID' && res.e164) seen.add(res.e164);
  }
  return Array.from(seen);
}

/**
 * Convertit une date (YYYY-MM-DD) et heure (HH:mm) en heure locale Africa/Douala (UTC+1, sans heure d'été)
 * vers un timestamp ISO UTC.
 */
export function doualaLocalToUtcIso(dateStr: string, timeStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  if (!y || !m || !d || hh === undefined || mm === undefined || Number.isNaN(hh) || Number.isNaN(mm)) {
    throw new Error('Date ou heure invalide.');
  }
  // Africa/Douala = UTC+1 toute l'année -> UTC = local - 1 heure
  const utcMs = Date.UTC(y, m - 1, d, hh - 1, mm, 0, 0);
  return new Date(utcMs).toISOString();
}

export async function syncWhatsappConsentsFromOfficialData(adminId: string | null) {
  const supabase = createServiceSupabaseClient();

  const [participants, existingConsents] = await Promise.all([
    fetchAllRows<{
      id: string;
      phone: string | null;
      phone_raw: string | null;
      secondary_normalized_phones: string[] | null;
      source_file: string | null;
    }>((from, to) =>
      supabase
        .from('participants')
        .select('id, phone, phone_raw, secondary_normalized_phones, source_file')
        .range(from, to)
    ),
    fetchAllRows<{ participant_id: string; status: string }>((from, to) =>
      supabase.from('whatsapp_consents').select('participant_id, status').range(from, to)
    ),
  ]);

  const existingMap = new Map(existingConsents.map((c) => [c.participant_id, c.status]));
  const upserts: Array<Record<string, unknown>> = [];
  const nowIso = new Date().toISOString();

  for (const p of participants) {
    // Ne jamais écraser un désabonnement STOP/ARRET
    if (existingMap.get(p.id) === 'REVOKED') continue;

    const allPhones = collectParticipantPhonesE164(p);
    const hasAnyRaw = Boolean((p.phone ?? p.phone_raw)?.trim());
    const hasOfficialSource = Boolean(p.source_file);
    const status =
      allPhones.length > 0 ? 'GRANTED' : !hasAnyRaw ? 'MISSING' : 'UNVERIFIED';

    upserts.push({
      participant_id: p.id,
      phone_e164: allPhones[0] ?? null,
      status,
      category: 'OFFICIAL_SPONSORSHIP',
      consent_source: hasOfficialSource ? `OFFICIAL_FILE:${p.source_file}` : 'ADMIN_OFFICIALLY_ENROLLED',
      consented_at: status === 'GRANTED' ? nowIso : null,
      policy_version: 'v1-2026',
      updated_at: nowIso,
    });
  }

  for (let i = 0; i < upserts.length; i += 200) {
    await supabase
      .from('whatsapp_consents')
      .upsert(upserts.slice(i, i + 200), { onConflict: 'participant_id' });
  }

  await logWhatsappActivity({
    actorType: adminId ? 'ADMIN' : 'SYSTEM',
    actorId: adminId,
    action: 'WHATSAPP_CONSENTS_SYNCED',
    result: 'SUCCESS',
    metadata: { total_processed: upserts.length },
  });

  return { synced: upserts.length };
}

export interface CampaignReadinessReport {
  ready: boolean;
  anomalies: string[];
  stats: {
    filleulsEligible: number;
    filleulsExcluded: number;
    parrainsEligible: number;
    parrainsExcluded: number;
  };
}

export async function verifyCampaignReadinessForWhatsapp(
  selectionCampaignId: string,
  includeFilleuls: boolean,
  includeParrains: boolean
): Promise<CampaignReadinessReport> {
  const supabase = createServiceSupabaseClient();
  const anomalies: string[] = [];

  const { data: camp } = await supabase
    .from('selection_campaigns')
    .select('id, name, status')
    .eq('id', selectionCampaignId)
    .maybeSingle();

  if (!camp) {
    return {
      ready: false,
      anomalies: ['Campagne de réattribution introuvable.'],
      stats: { filleulsEligible: 0, filleulsExcluded: 0, parrainsEligible: 0, parrainsExcluded: 0 },
    };
  }

  if (camp.status !== 'FINALIZED') {
    anomalies.push(
      `La campagne « ${camp.name} » doit être FINALISÉE avant toute campagne WhatsApp (statut actuel : ${camp.status}).`
    );
  }

  const { data: validationReport } = await supabase.rpc('campaign_validation_report', {
    p_campaign: selectionCampaignId,
  });

  if (!validationReport?.ready) {
    anomalies.push('La validation finale de la campagne présente encore des erreurs non résolues.');
  }

  const [allocations, consents] = await Promise.all([
    fetchAllRows<{
      filleul_id: string;
      eligible_parrain_id: string;
      filleul: {
        id: string;
        full_name: string | null;
        phone: string | null;
        phone_raw: string | null;
        secondary_normalized_phones: string[] | null;
        filiere: string | null;
      } | null;
      parrain_rel: {
        id: string;
        participant_id: string;
        participant: {
          id: string;
          full_name: string | null;
          phone: string | null;
          phone_raw: string | null;
          secondary_normalized_phones: string[] | null;
          filiere: string | null;
        } | null;
      } | null;
    }>((from, to) =>
      supabase
        .from('campaign_allocations')
        .select(
          'filleul_id, eligible_parrain_id, filleul:participants!campaign_allocations_filleul_id_fkey(id, full_name, phone, phone_raw, secondary_normalized_phones, filiere), parrain_rel:eligible_parrains!campaign_allocations_eligible_parrain_id_fkey(id, participant_id, participant:participants!eligible_parrains_participant_id_fkey(id, full_name, phone, phone_raw, secondary_normalized_phones, filiere))'
        )
        .eq('campaign_id', selectionCampaignId)
        .eq('status', 'VALIDATED')
        .range(from, to)
        .returns<Array<{
          filleul_id: string;
          eligible_parrain_id: string;
          filleul: {
            id: string;
            full_name: string | null;
            phone: string | null;
            phone_raw: string | null;
            secondary_normalized_phones: string[] | null;
            filiere: string | null;
          } | null;
          parrain_rel: {
            id: string;
            participant_id: string;
            participant: {
              id: string;
              full_name: string | null;
              phone: string | null;
              phone_raw: string | null;
              secondary_normalized_phones: string[] | null;
              filiere: string | null;
            } | null;
          } | null;
        }>>()
    ),
    fetchAllRows<{ participant_id: string; status: string }>((from, to) =>
      supabase.from('whatsapp_consents').select('participant_id, status').range(from, to)
    ),
  ]);

  const consentMap = new Map(consents.map((c) => [c.participant_id, c.status]));

  let filleulsEligible = 0;
  let filleulsExcluded = 0;
  const seenParrains = new Set<string>();
  let parrainsEligible = 0;
  let parrainsExcluded = 0;

  for (const a of allocations) {
    if (includeFilleuls && a.filleul) {
      const fPhones = collectParticipantPhonesE164(a.filleul);
      const fConsent = consentMap.get(a.filleul.id);
      if (fPhones.length > 0 && fConsent !== 'REVOKED') {
        filleulsEligible += 1;
      } else {
        filleulsExcluded += 1;
      }
    }
    const pPart = a.parrain_rel?.participant;
    if (includeParrains && pPart && !seenParrains.has(pPart.id)) {
      seenParrains.add(pPart.id);
      const pPhones = collectParticipantPhonesE164(pPart);
      const pConsent = consentMap.get(pPart.id);
      if (pPhones.length > 0 && pConsent !== 'REVOKED') {
        parrainsEligible += 1;
      } else {
        parrainsExcluded += 1;
      }
    }
  }

  if (includeFilleuls && filleulsEligible === 0) {
    anomalies.push('Aucun filleul ne dispose d’un numéro E.164 valide avec consentement vérifié.');
  }
  if (includeParrains && parrainsEligible === 0) {
    anomalies.push('Aucun parrain ne dispose d’un numéro E.164 valide avec consentement vérifié.');
  }

  return {
    ready: anomalies.length === 0,
    anomalies,
    stats: { filleulsEligible, filleulsExcluded, parrainsEligible, parrainsExcluded },
  };
}

export async function createAndScheduleWhatsappCampaign(params: {
  adminId: string;
  selectionCampaignId: string;
  name: string;
  includeFilleuls: boolean;
  includeParrains: boolean;
  scheduledAtUtc: string;
  sendIntervalMs?: number;
  errorThreshold?: number;
}) {
  const supabase = createServiceSupabaseClient();

  const readiness = await verifyCampaignReadinessForWhatsapp(
    params.selectionCampaignId,
    params.includeFilleuls,
    params.includeParrains
  );

  if (!readiness.ready) {
    throw new Error(readiness.anomalies.join(' '));
  }

  const [{ data: selCamp }, { data: templates }, consents, allocations] = await Promise.all([
    supabase
      .from('selection_campaigns')
      .select('id, name')
      .eq('id', params.selectionCampaignId)
      .single(),
    supabase.from('whatsapp_message_templates').select('*'),
    fetchAllRows<{ participant_id: string; status: string }>((from, to) =>
      supabase.from('whatsapp_consents').select('participant_id, status').range(from, to)
    ),
    fetchAllRows<{
      filleul_id: string;
      eligible_parrain_id: string;
      filleul: {
        id: string;
        full_name: string | null;
        phone: string | null;
        phone_raw: string | null;
        secondary_normalized_phones: string[] | null;
        filiere: string | null;
      } | null;
      parrain_rel: {
        id: string;
        participant_id: string;
        participant: {
          id: string;
          full_name: string | null;
          phone: string | null;
          phone_raw: string | null;
          secondary_normalized_phones: string[] | null;
          filiere: string | null;
        } | null;
      } | null;
    }>((from, to) =>
      supabase
        .from('campaign_allocations')
        .select(
          'filleul_id, eligible_parrain_id, filleul:participants!campaign_allocations_filleul_id_fkey(id, full_name, phone, phone_raw, secondary_normalized_phones, filiere), parrain_rel:eligible_parrains!campaign_allocations_eligible_parrain_id_fkey(id, participant_id, participant:participants!eligible_parrains_participant_id_fkey(id, full_name, phone, phone_raw, secondary_normalized_phones, filiere))'
        )
        .eq('campaign_id', params.selectionCampaignId)
        .eq('status', 'VALIDATED')
        .range(from, to)
        .returns<Array<{
          filleul_id: string;
          eligible_parrain_id: string;
          filleul: {
            id: string;
            full_name: string | null;
            phone: string | null;
            phone_raw: string | null;
            secondary_normalized_phones: string[] | null;
            filiere: string | null;
          } | null;
          parrain_rel: {
            id: string;
            participant_id: string;
            participant: {
              id: string;
              full_name: string | null;
              phone: string | null;
              phone_raw: string | null;
              secondary_normalized_phones: string[] | null;
              filiere: string | null;
            } | null;
          } | null;
        }>>()
    ),
  ]);

  const consentMap = new Map(consents.map((c) => [c.participant_id, c.status]));
  const tmplFilleul = templates?.find((t) => t.template_key === 'FILLEUL_OFFICIAL');
  const tmplParrain = templates?.find((t) => t.template_key === 'PARRAIN_OFFICIAL');

  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const snapshotHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(allocations.map((a) => `${a.filleul_id}:${a.eligible_parrain_id}`)))
    .digest('hex');

  const { data: campaign, error: campErr } = await supabase
    .from('whatsapp_campaigns')
    .insert({
      selection_campaign_id: params.selectionCampaignId,
      name: params.name,
      status: 'SCHEDULED',
      include_filleuls: params.includeFilleuls,
      include_parrains: params.includeParrains,
      scheduled_at_utc: params.scheduledAtUtc,
      send_interval_ms: params.sendIntervalMs ?? 60000,
      error_threshold: params.errorThreshold ?? 5,
      snapshot_hash: snapshotHash,
      created_by: params.adminId,
    })
    .select('*')
    .single();

  if (campErr || !campaign) {
    throw new Error(campErr?.message ?? 'Impossible de créer la campagne WhatsApp.');
  }

  const recipientRows: Array<Record<string, unknown>> = [];
  const queueSeeds: Array<{
    participantId: string;
    role: 'FILLEUL' | 'PARRAIN';
    phoneE164: string;
    messageText: string;
    buttonLabel: string;
    buttonUrl: string;
    fallbackText: string;
  }> = [];

  // Grouper les filleuls par parrain pour les messages parrains
  const filleulsByParrain = new Map<
    string,
    {
      parrain: NonNullable<NonNullable<(typeof allocations)[number]['parrain_rel']>['participant']>;
      filleuls: Array<NonNullable<(typeof allocations)[number]['filleul']>>;
    }
  >();

  for (const a of allocations) {
    const f = a.filleul;
    const p = a.parrain_rel?.participant;
    if (!f || !p) continue;

    if (!filleulsByParrain.has(p.id)) {
      filleulsByParrain.set(p.id, { parrain: p, filleuls: [] });
    }
    filleulsByParrain.get(p.id)!.filleuls.push(f);

    if (params.includeFilleuls) {
      const fPhones = collectParticipantPhonesE164(f);
      const primaryFPhone = fPhones[0];
      if (primaryFPhone && consentMap.get(f.id) !== 'REVOKED') {
        const pInfo = formatParrainDisplayForMessage(p);
        const signedToken = createAccessToken({ pid: f.id, role: 'FILLEUL' }, 60 * 60 * 24 * 30);
        const attestationUrl = `${appUrl}/filleul/${encodeURIComponent(signedToken)}`;
        const filleulName = isUsableHumanName(f.full_name) ? f.full_name.trim() : primaryFPhone;

        const rendered = renderWhatsappTemplate(
          tmplFilleul?.body_template ?? '',
          {
            nom_filleul: filleulName,
            nom_parrain: pInfo.displayName,
            nom_parrain_attestation: pInfo.displayName,
            numero_parrain: pInfo.phoneDisplay,
            lien_attestation: attestationUrl,
            nom_campagne: selCamp?.name ?? params.name,
            departement: 'Département Génie Informatique',
            etablissement: "IUT de l'Université de Douala",
          }
        );

        if (rendered.ok) {
          recipientRows.push({
            whatsapp_campaign_id: campaign.id,
            participant_id: f.id,
            recipient_role: 'FILLEUL',
            phone_e164: primaryFPhone,
            display_name: filleulName,
            snapshot_payload: {
              parrain_id: p.id,
              parrain_name: pInfo.displayName,
              parrain_phone: pInfo.phoneDisplay,
              attestation_url: attestationUrl,
              all_phones_e164: fPhones,
            },
          });
          queueSeeds.push({
            participantId: f.id,
            role: 'FILLEUL',
            phoneE164: primaryFPhone,
            messageText: rendered.text,
            buttonLabel: tmplFilleul?.button_label || 'Consulter mon attestation',
            buttonUrl: attestationUrl,
            fallbackText: `${rendered.text}\n\nLien vers votre attestation :\n${attestationUrl}`,
          });
        }
      }
    }
  }

  if (params.includeParrains) {
    for (const { parrain, filleuls } of filleulsByParrain.values()) {
      const pPhones = collectParticipantPhonesE164(parrain);
      const primaryPPhone = pPhones[0];
      if (primaryPPhone && consentMap.get(parrain.id) !== 'REVOKED') {
        const pInfo = formatParrainDisplayForMessage(parrain);
        const signedToken = createAccessToken({ pid: parrain.id, role: 'PARRAIN' }, 60 * 60 * 24 * 30);
        const parrainUrl = `${appUrl}/parrain/${encodeURIComponent(signedToken)}`;
        const listeText = formatFilleulsListForParrain(filleuls);

        const rendered = renderWhatsappTemplate(
          tmplParrain?.body_template ?? '',
          {
            nom_parrain: pInfo.displayName,
            nom_parrain_attestation: pInfo.displayName,
            numero_parrain: pInfo.phoneDisplay,
            liste_filleuls: listeText,
            lien_espace_parrain: parrainUrl,
            nom_campagne: selCamp?.name ?? params.name,
            departement: 'Département Génie Informatique',
            etablissement: "IUT de l'Université de Douala",
          }
        );

        if (rendered.ok) {
          recipientRows.push({
            whatsapp_campaign_id: campaign.id,
            participant_id: parrain.id,
            recipient_role: 'PARRAIN',
            phone_e164: primaryPPhone,
            display_name: pInfo.displayName,
            snapshot_payload: {
              filleuls_ids: filleuls.map((fl) => fl.id),
              parrain_url: parrainUrl,
              all_phones_e164: pPhones,
            },
          });
          queueSeeds.push({
            participantId: parrain.id,
            role: 'PARRAIN',
            phoneE164: primaryPPhone,
            messageText: rendered.text,
            buttonLabel: tmplParrain?.button_label || 'Voir mes filleuls et mon attestation',
            buttonUrl: parrainUrl,
            fallbackText: `${rendered.text}\n\nAccéder à votre espace parrain :\n${parrainUrl}`,
          });
        }
      }
    }
  }

  if (recipientRows.length > 0) {
    const insertedRecipients: Array<{ id: string; participant_id: string; recipient_role: string }> = [];
    for (let i = 0; i < recipientRows.length; i += 200) {
      const { data: recs, error: recErr } = await supabase
        .from('whatsapp_campaign_recipients')
        .insert(recipientRows.slice(i, i + 200))
        .select('id, participant_id, recipient_role');
      if (recErr) throw new Error(recErr.message);
      if (recs) insertedRecipients.push(...recs);
    }

    const recMap = new Map(
      insertedRecipients.map((r) => [`${r.recipient_role}:${r.participant_id}`, r.id])
    );

    const queueRows = queueSeeds
      .map((q) => {
        const recipientId = recMap.get(`${q.role}:${q.participantId}`);
        if (!recipientId) return null;
        return {
          whatsapp_campaign_id: campaign.id,
          recipient_id: recipientId,
          participant_id: q.participantId,
          recipient_role: q.role,
          phone_e164: q.phoneE164,
          idempotency_key: `${campaign.id}:${q.role}:${q.participantId}`,
          message_text: q.messageText,
          button_label: q.buttonLabel,
          button_url: q.buttonUrl,
          fallback_text: q.fallbackText,
          status: 'pending',
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    for (let i = 0; i < queueRows.length; i += 200) {
      const { error: qErr } = await supabase
        .from('whatsapp_message_queue')
        .insert(queueRows.slice(i, i + 200));
      if (qErr) throw new Error(qErr.message);
    }
  }

  await logWhatsappActivity({
    actorType: 'ADMIN',
    actorId: params.adminId,
    action: 'WHATSAPP_CAMPAIGN_SCHEDULED',
    targetType: 'whatsapp_campaign',
    targetId: campaign.id,
    result: 'SUCCESS',
    metadata: {
      scheduled_at_utc: params.scheduledAtUtc,
      recipients_count: recipientRows.length,
    },
  });

  return { campaign, recipientsCount: recipientRows.length };
}

export interface GeneralAnnouncementReadiness {
  ready: boolean;
  anomalies: string[];
  stats: {
    filleulsEligible: number;
    filleulsExcluded: number;
    parrainsEligible: number;
    parrainsExcluded: number;
    totalUniquePhones: number;
    frCount: number;
    enCount: number;
    revokedExcluded: number;
  };
}

export async function verifyGeneralAnnouncementReadiness(
  includeFilleuls: boolean,
  includeParrains: boolean
): Promise<GeneralAnnouncementReadiness> {
  const supabase = createServiceSupabaseClient();
  const anomalies: string[] = [];

  if (!includeFilleuls && !includeParrains) {
    return {
      ready: false,
      anomalies: ['Sélectionnez au moins une catégorie de destinataires (filleuls ou parrains).'],
      stats: {
        filleulsEligible: 0,
        filleulsExcluded: 0,
        parrainsEligible: 0,
        parrainsExcluded: 0,
        totalUniquePhones: 0,
        frCount: 0,
        enCount: 0,
        revokedExcluded: 0,
      },
    };
  }

  const [participants, consents] = await Promise.all([
    fetchAllRows<{
      id: string;
      full_name: string | null;
      phone: string | null;
      phone_raw: string | null;
      secondary_normalized_phones: string[] | null;
      role: 'FILLEUL' | 'PARRAIN';
      langue: string | null;
    }>((from, to) =>
      supabase
        .from('participants')
        .select('id, full_name, phone, phone_raw, secondary_normalized_phones, role, langue')
        .order('role', { ascending: true })
        .range(from, to)
    ),
    fetchAllRows<{ participant_id: string; status: string }>((from, to) =>
      supabase.from('whatsapp_consents').select('participant_id, status').range(from, to)
    ),
  ]);

  const consentMap = new Map(consents.map((c) => [c.participant_id, c.status]));
  const seenPhones = new Map<string, { role: 'FILLEUL' | 'PARRAIN'; lang: 'FR' | 'EN' }>();
  let filleulsExcluded = 0;
  let parrainsExcluded = 0;
  let revokedExcluded = 0;

  for (const p of participants) {
    if (p.role === 'FILLEUL' && !includeFilleuls) continue;
    if (p.role === 'PARRAIN' && !includeParrains) continue;

    if (consentMap.get(p.id) === 'REVOKED') {
      revokedExcluded += 1;
      if (p.role === 'FILLEUL') filleulsExcluded += 1;
      else parrainsExcluded += 1;
      continue;
    }

    const allPhones = collectParticipantPhonesE164(p);
    if (allPhones.length === 0) {
      if (p.role === 'FILLEUL') filleulsExcluded += 1;
      else parrainsExcluded += 1;
      continue;
    }

    for (const phone of allPhones) {
      if (!seenPhones.has(phone)) {
        seenPhones.set(phone, {
          role: p.role,
          lang: normalizeParticipantLanguage(p.langue),
        });
      }
    }
  }

  let filleulsEligible = 0;
  let parrainsEligible = 0;
  let frCount = 0;
  let enCount = 0;

  for (const item of seenPhones.values()) {
    if (item.role === 'FILLEUL') filleulsEligible += 1;
    else parrainsEligible += 1;
    if (item.lang === 'EN') enCount += 1;
    else frCount += 1;
  }

  if (seenPhones.size === 0) {
    anomalies.push('Aucun contact avec un numéro E.164 valide et non désinscrit n’est disponible.');
  }

  return {
    ready: anomalies.length === 0,
    anomalies,
    stats: {
      filleulsEligible,
      filleulsExcluded,
      parrainsEligible,
      parrainsExcluded,
      totalUniquePhones: seenPhones.size,
      frCount,
      enCount,
      revokedExcluded,
    },
  };
}

export async function createAndScheduleGeneralAnnouncementCampaign(params: {
  adminId: string;
  selectionCampaignId: string;
  name: string;
  includeFilleuls: boolean;
  includeParrains: boolean;
  scheduledAtUtc: string;
  sendIntervalMs?: number;
  errorThreshold?: number;
  customFrBody?: string | null;
  customEnBody?: string | null;
  customFrButtonWhy?: string | null;
  customEnButtonWhy?: string | null;
  customFrButtonHow?: string | null;
  customEnButtonHow?: string | null;
}) {
  const supabase = createServiceSupabaseClient();

  const readiness = await verifyGeneralAnnouncementReadiness(
    params.includeFilleuls,
    params.includeParrains
  );

  if (!readiness.ready) {
    throw new Error(readiness.anomalies.join(' '));
  }

  const [participants, consents] = await Promise.all([
    fetchAllRows<{
      id: string;
      full_name: string | null;
      phone: string | null;
      phone_raw: string | null;
      secondary_normalized_phones: string[] | null;
      role: 'FILLEUL' | 'PARRAIN';
      langue: string | null;
      source_file: string | null;
    }>((from, to) =>
      supabase
        .from('participants')
        .select('id, full_name, phone, phone_raw, secondary_normalized_phones, role, langue, source_file')
        .order('role', { ascending: true })
        .range(from, to)
    ),
    fetchAllRows<{ participant_id: string; status: string }>((from, to) =>
      supabase.from('whatsapp_consents').select('participant_id, status').range(from, to)
    ),
  ]);

  const consentMap = new Map(consents.map((c) => [c.participant_id, c.status]));
  const selectedContacts: Array<{
    id: string;
    role: 'FILLEUL' | 'PARRAIN';
    phoneE164: string;
    allPhonesE164: string[];
    fullName: string | null;
    language: 'FR' | 'EN';
  }> = [];
  const seenPhones = new Set<string>();
  const missingConsentUpserts: Array<Record<string, unknown>> = [];
  const nowIso = new Date().toISOString();

  for (const p of participants) {
    if (p.role === 'FILLEUL' && !params.includeFilleuls) continue;
    if (p.role === 'PARRAIN' && !params.includeParrains) continue;

    const existingConsent = consentMap.get(p.id);
    if (existingConsent === 'REVOKED') continue;

    const allPhones = collectParticipantPhonesE164(p);
    if (allPhones.length === 0) continue;

    if (!existingConsent || existingConsent !== 'GRANTED') {
      missingConsentUpserts.push({
        participant_id: p.id,
        phone_e164: allPhones[0],
        status: 'GRANTED',
        category: 'OFFICIAL_SPONSORSHIP',
        consent_source: p.source_file ? `OFFICIAL_FILE:${p.source_file}` : 'ADMIN_OFFICIALLY_ENROLLED',
        consented_at: nowIso,
        policy_version: 'v1-2026',
        updated_at: nowIso,
      });
    }

    const freshPhones = allPhones.filter((ph) => !seenPhones.has(ph));
    if (freshPhones.length === 0) continue;
    for (const ph of freshPhones) seenPhones.add(ph);

    selectedContacts.push({
      id: p.id,
      role: p.role,
      phoneE164: freshPhones[0]!,
      allPhonesE164: freshPhones,
      fullName: p.full_name,
      language: normalizeParticipantLanguage(p.langue),
    });
  }

  for (let i = 0; i < missingConsentUpserts.length; i += 200) {
    await supabase
      .from('whatsapp_consents')
      .upsert(missingConsentUpserts.slice(i, i + 200), { onConflict: 'participant_id' });
  }

  const snapshotHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(selectedContacts.map((c) => `${c.id}:${c.phoneE164}:${c.language}`)))
    .digest('hex');

  const { data: campaign, error: campErr } = await supabase
    .from('whatsapp_campaigns')
    .insert({
      selection_campaign_id: params.selectionCampaignId,
      name: params.name,
      status: 'SCHEDULED',
      include_filleuls: params.includeFilleuls,
      include_parrains: params.includeParrains,
      scheduled_at_utc: params.scheduledAtUtc,
      send_interval_ms: params.sendIntervalMs ?? 60000,
      error_threshold: params.errorThreshold ?? 5,
      snapshot_hash: snapshotHash,
      created_by: params.adminId,
    })
    .select('*')
    .single();

  if (campErr || !campaign) {
    throw new Error(campErr?.message ?? 'Impossible de créer la campagne d’annonce WhatsApp.');
  }

  const recipientRows: Array<Record<string, unknown>> = [];
  const queueSeeds: Array<{
    participantId: string;
    role: 'FILLEUL' | 'PARRAIN';
    phoneE164: string;
    messageText: string;
    buttonLabel: string;
    buttonUrl: string;
    fallbackText: string;
  }> = [];

  for (const contact of selectedContacts) {
    const isEn = contact.language === 'EN';
    const content = buildGeneralAnnouncementContent({
      fullName: contact.fullName,
      phoneE164: contact.phoneE164,
      language: contact.language,
      customBody: isEn ? params.customEnBody : params.customFrBody,
      customButtonWhy: isEn ? params.customEnButtonWhy : params.customFrButtonWhy,
      customButtonHow: isEn ? params.customEnButtonHow : params.customFrButtonHow,
    });

    recipientRows.push({
      whatsapp_campaign_id: campaign.id,
      participant_id: contact.id,
      recipient_role: contact.role,
      phone_e164: contact.phoneE164,
      display_name: contact.fullName ?? contact.phoneE164,
      snapshot_payload: {
        mode: 'GENERAL_ANNOUNCEMENT',
        language: contact.language,
        no_link_upfront: true,
        buttons: content.buttons,
        all_phones_e164: contact.allPhonesE164,
      },
    });

    queueSeeds.push({
      participantId: contact.id,
      role: contact.role,
      phoneE164: contact.phoneE164,
      messageText: content.messageText,
      buttonLabel: content.buttons[0]?.displayText ?? 'En savoir plus',
      buttonUrl: content.encodedButtons,
      fallbackText: content.fallbackText,
    });
  }

  if (recipientRows.length > 0) {
    const insertedRecipients: Array<{ id: string; participant_id: string; recipient_role: string }> = [];
    for (let i = 0; i < recipientRows.length; i += 200) {
      const { data: recs, error: recErr } = await supabase
        .from('whatsapp_campaign_recipients')
        .insert(recipientRows.slice(i, i + 200))
        .select('id, participant_id, recipient_role');
      if (recErr) throw new Error(recErr.message);
      if (recs) insertedRecipients.push(...recs);
    }

    const recMap = new Map(
      insertedRecipients.map((r) => [`${r.recipient_role}:${r.participant_id}`, r.id])
    );

    const queueRows = queueSeeds
      .map((q) => {
        const recipientId = recMap.get(`${q.role}:${q.participantId}`);
        if (!recipientId) return null;
        return {
          whatsapp_campaign_id: campaign.id,
          recipient_id: recipientId,
          participant_id: q.participantId,
          recipient_role: q.role,
          phone_e164: q.phoneE164,
          idempotency_key: `${campaign.id}:${q.role}:${q.participantId}`,
          message_text: q.messageText,
          button_label: q.buttonLabel,
          button_url: q.buttonUrl,
          fallback_text: q.fallbackText,
          status: 'pending',
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    for (let i = 0; i < queueRows.length; i += 200) {
      const { error: qErr } = await supabase
        .from('whatsapp_message_queue')
        .insert(queueRows.slice(i, i + 200));
      if (qErr) throw new Error(qErr.message);
    }
  }

  await logWhatsappActivity({
    actorType: 'ADMIN',
    actorId: params.adminId,
    action: 'WHATSAPP_GENERAL_ANNOUNCEMENT_SCHEDULED',
    targetType: 'whatsapp_campaign',
    targetId: campaign.id,
    result: 'SUCCESS',
    metadata: {
      scheduled_at_utc: params.scheduledAtUtc,
      recipients_count: recipientRows.length,
      fr_count: readiness.stats.frCount,
      en_count: readiness.stats.enCount,
    },
  });

  return { campaign, recipientsCount: recipientRows.length };
}

/**
 * Exécute un cycle contrôlé du worker de file d'attente WhatsApp :
 * - Démarre les campagnes SCHEDULED dont scheduled_at_utc <= NOW().
 * - Vérifie la connexion GOWA avant tout envoi.
 * - Envoie au maximum `maxItems` messages séquentiellement avec temporisation.
 */
export async function processWhatsappQueueBatch(options?: {
  campaignId?: string | null;
  maxItems?: number;
}) {
  const supabase = createServiceSupabaseClient();
  const maxItems = Math.min(Math.max(options?.maxItems ?? 1, 1), 3);
  const nowIso = new Date().toISOString();

  // 1. Promouvoir les campagnes programmées arrivées à échéance
  const { data: dueCampaigns } = await supabase
    .from('whatsapp_campaigns')
    .select('id, selection_campaign_id, snapshot_hash')
    .eq('status', 'SCHEDULED')
    .lte('scheduled_at_utc', nowIso);

  for (const dc of dueCampaigns ?? []) {
    await supabase
      .from('whatsapp_campaigns')
      .update({ status: 'RUNNING', started_at: nowIso, updated_at: nowIso })
      .eq('id', dc.id);
    await logWhatsappActivity({
      actorType: 'WORKER',
      action: 'WHATSAPP_CAMPAIGN_STARTED',
      targetType: 'whatsapp_campaign',
      targetId: dc.id,
    });
  }

  // Vérifier s'il y a au moins une campagne RUNNING
  const { data: runningCamps } = await supabase
    .from('whatsapp_campaigns')
    .select('*')
    .eq('status', 'RUNNING');

  if (!runningCamps || runningCamps.length === 0) {
    // Maintenir le statut de connexion GOWA à jour en tâche de fond (toutes les 3 min)
    const { data: ws } = await supabase
      .from('whatsapp_settings')
      .select('last_checked_at')
      .eq('id', 1)
      .maybeSingle();
    const lastTs = ws?.last_checked_at ? new Date(ws.last_checked_at).getTime() : 0;
    if (!lastTs || Date.now() - lastTs > 180_000) {
      await checkGowaConnection();
    }
    return { processed: 0, status: 'idle' };
  }

  // 2. Vérifier la connexion GOWA avant envoi
  const diag = await checkGowaConnection();
  if (!diag.reachable || diag.deviceStatus !== 'connected') {
    for (const rc of runningCamps) {
      await supabase
        .from('whatsapp_campaigns')
        .update({
          status: 'PAUSED',
          paused_at: new Date().toISOString(),
          pause_reason: `Passerelle GOWA déconnectée (${diag.error ?? diag.deviceStatus})`,
          updated_at: new Date().toISOString(),
        })
        .eq('id', rc.id);
    }
    return { processed: 0, status: 'paused_gowa_disconnected' };
  }

  // 2b. Protection anti-spam globale : respecter le délai inter-messages (min 30s-60s + jitter humain)
  //     et ne jamais dépasser 30 nouveaux envois par heure glissante.
  const minRequiredCooldownMs = Math.max(
    ...runningCamps.map((c) => Number(c.send_interval_ms ?? 60000)),
    30000
  );
  const oneHourAgoIso = new Date(Date.now() - 3_600_000).toISOString();
  const [{ data: lastSentRow }, { count: sentLastHour }] = await Promise.all([
    supabase
      .from('whatsapp_message_queue')
      .select('submitted_at')
      .not('submitted_at', 'is', null)
      .order('submitted_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('whatsapp_message_queue')
      .select('id', { count: 'exact', head: true })
      .gte('submitted_at', oneHourAgoIso),
  ]);

  if ((sentLastHour ?? 0) >= 30) {
    return {
      processed: 0,
      status: 'hourly_rate_guard',
      sent_last_hour: sentLastHour ?? 30,
    };
  }

  if (lastSentRow?.submitted_at) {
    const elapsedMs = Date.now() - new Date(lastSentRow.submitted_at).getTime();
    if (elapsedMs < minRequiredCooldownMs) {
      return {
        processed: 0,
        status: 'cooldown_wait',
        wait_seconds: Math.max(1, Math.ceil((minRequiredCooldownMs - elapsedMs) / 1000)),
      };
    }
  }

  // Délai aléatoire humain (3 à 18 secondes) pour éviter une cadence robotique fixe à :00
  const humanJitterMs = 3000 + Math.floor(Math.random() * 15000);
  await new Promise((resolve) => setTimeout(resolve, humanJitterMs));

  let processed = 0;

  for (let i = 0; i < maxItems; i++) {
    const { data: claimedRows } = await supabase.rpc('claim_next_whatsapp_queue_item', {
      p_campaign_id: options?.campaignId ?? null,
    });
    const item = Array.isArray(claimedRows) ? claimedRows[0] : claimedRows;
    if (!item) break;

    // Vérifier consentement en temps réel (désinscription STOP éventuelle)
    const { data: consent } = await supabase
      .from('whatsapp_consents')
      .select('status')
      .eq('participant_id', item.participant_id)
      .maybeSingle();

    if (consent?.status === 'REVOKED') {
      await supabase
        .from('whatsapp_message_queue')
        .update({
          status: 'cancelled',
          error_message: 'Destinataire désinscrit (STOP/ARRET)',
          updated_at: new Date().toISOString(),
        })
        .eq('id', item.id);
      continue;
    }

    const quickButtons = decodeQuickReplyButtonPayload(item.button_url);
    const allowExperimentalInteractive =
      process.env.GOWA_ALLOW_EXPERIMENTAL_INTERACTIVE === 'true';

    const sendToSinglePhone = async (targetPhone: string) => {
      if (allowExperimentalInteractive && quickButtons) {
        return sendGowaInteractiveButtons({
          phoneE164: targetPhone,
          body: item.message_text,
          buttons: quickButtons,
          fallbackText: item.fallback_text,
        });
      }
      if (allowExperimentalInteractive && item.button_url && !quickButtons) {
        return sendGowaInteractiveUrl({
          phoneE164: targetPhone,
          text: item.message_text,
          displayText: item.button_label || 'Ouvrir',
          url: item.button_url,
          fallbackText: item.fallback_text,
        });
      }
      // Protocole standard WhatsApp Web (/send/message) : évite les nœuds business
      // non officiels qui déclenchent des déconnexions distantes 401 / REACHOUT_TIMELOCK.
      return sendGowaText({
        phoneE164: targetPhone,
        message: item.fallback_text || item.message_text,
      });
    };

    // Rassembler le numéro principal + d'éventuels numéros secondaires séparés par "/"
    const [{ data: recRow }, { data: partRow }] = await Promise.all([
      supabase
        .from('whatsapp_campaign_recipients')
        .select('snapshot_payload')
        .eq('id', item.recipient_id)
        .maybeSingle(),
      supabase
        .from('participants')
        .select('phone, phone_raw, secondary_normalized_phones')
        .eq('id', item.participant_id)
        .maybeSingle(),
    ]);
    const snapPhones = Array.isArray((recRow?.snapshot_payload as Record<string, unknown> | null)?.all_phones_e164)
      ? ((recRow?.snapshot_payload as Record<string, unknown>).all_phones_e164 as string[])
      : [];
    const candidatePhones = Array.from(
      new Set([
        item.phone_e164,
        ...snapPhones,
        ...collectParticipantPhonesE164(partRow),
      ])
    ).filter(Boolean);

    // Filtrer les numéros réellement inscrits sur WhatsApp
    const registeredPhones: string[] = [];
    for (const candidatePhone of candidatePhones) {
      const waCheck = await isPhoneOnWhatsapp(candidatePhone);
      if (waCheck.disconnectedError) {
        await supabase
          .from('whatsapp_message_queue')
          .update({
            status: 'pending',
            attempts: Math.max(0, (item.attempts ?? 1) - 1),
            locked_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', item.id);

        const refreshed = await checkGowaConnection();
        for (const rc of runningCamps) {
          await supabase
            .from('whatsapp_campaigns')
            .update({
              status: 'PAUSED',
              paused_at: new Date().toISOString(),
              pause_reason: refreshed.error ?? 'Appareil WhatsApp déconnecté (reconnectez via QR code).',
              updated_at: new Date().toISOString(),
            })
            .eq('id', rc.id);
        }
        return { processed, status: 'paused_gowa_disconnected' };
      }
      if (!waCheck.checked || waCheck.registered) {
        registeredPhones.push(candidatePhone);
      }
    }

    if (registeredPhones.length === 0) {
      await supabase
        .from('whatsapp_message_queue')
        .update({
          status: 'failed',
          error_message: 'Numéro(s) non inscrit(s) sur WhatsApp',
          updated_at: new Date().toISOString(),
        })
        .eq('id', item.id);

      await logWhatsappActivity({
        actorType: 'WORKER',
        action: 'MESSAGE_SKIPPED_NOT_ON_WHATSAPP',
        targetType: 'whatsapp_message_queue',
        targetId: item.id,
        result: 'SKIPPED',
        errorReason: 'Numéro(s) non inscrit(s) sur WhatsApp',
      });
      continue;
    }

    const sendRes = await sendToSinglePhone(registeredPhones[0]!);
    const itemNow = new Date().toISOString();

    if (sendRes.ok) {
      await supabase
        .from('whatsapp_message_queue')
        .update({
          status: 'submitted',
          gowa_message_id: sendRes.messageId,
          used_fallback: sendRes.usedFallback,
          submitted_at: itemNow,
          error_message: null,
          updated_at: itemNow,
        })
        .eq('id', item.id);

      await supabase
        .from('whatsapp_campaigns')
        .update({ consecutive_errors: 0, updated_at: itemNow })
        .eq('id', item.whatsapp_campaign_id);

      await logWhatsappActivity({
        actorType: 'WORKER',
        action: 'MESSAGE_SUBMITTED_TO_GOWA',
        targetType: 'whatsapp_message_queue',
        targetId: item.id,
        result: 'SUCCESS',
        metadata: {
          usedFallback: sendRes.usedFallback,
          gowaMessageId: sendRes.messageId,
          phone: registeredPhones[0],
        },
      });

      // Envoyer aussi aux numéros secondaires (séparés par "/") avec un bref délai anti-spam
      for (const extraPhone of registeredPhones.slice(1)) {
        await new Promise((resolve) => setTimeout(resolve, 4000 + Math.floor(Math.random() * 4000)));
        const secRes = await sendToSinglePhone(extraPhone);
        await logWhatsappActivity({
          actorType: 'WORKER',
          action: secRes.ok ? 'MESSAGE_SECONDARY_PHONE_SENT' : 'MESSAGE_SECONDARY_PHONE_FAILED',
          targetType: 'whatsapp_message_queue',
          targetId: item.id,
          result: secRes.ok ? 'SUCCESS' : 'FAILED',
          errorReason: secRes.error ?? null,
          metadata: { extraPhone, gowaMessageId: secRes.messageId },
        });
      }
    } else if (sendRes.uncertainTimeout) {
      // Timeout incertain : ne jamais renvoyer automatiquement sans réconciliation
      await supabase
        .from('whatsapp_message_queue')
        .update({
          status: 'unknown',
          error_message: sendRes.error ?? 'Timeout GOWA (état incertain)',
          updated_at: itemNow,
        })
        .eq('id', item.id);
    } else {
      const errLower = (sendRes.error ?? '').toLowerCase();
      const isDisconnectedCli =
        errLower.includes('invalid or empty') ||
        errLower.includes('invalid_wa_cli') ||
        errLower.includes('not initialized');

      if (isDisconnectedCli) {
        await supabase
          .from('whatsapp_message_queue')
          .update({
            status: 'pending',
            attempts: Math.max(0, (item.attempts ?? 1) - 1),
            locked_at: null,
            error_message: sendRes.error ?? 'Appareil WhatsApp déconnecté',
            updated_at: itemNow,
          })
          .eq('id', item.id);

        const refreshed = await checkGowaConnection();
        for (const rc of runningCamps) {
          await supabase
            .from('whatsapp_campaigns')
            .update({
              status: 'PAUSED',
              paused_at: itemNow,
              pause_reason: refreshed.error ?? 'Appareil WhatsApp déconnecté — reconnexion QR requise.',
              updated_at: itemNow,
            })
            .eq('id', rc.id);
        }
        return { processed, status: 'paused_gowa_disconnected' };
      }

      if (errLower.includes('not on whatsapp')) {
        await supabase
          .from('whatsapp_message_queue')
          .update({
            status: 'failed',
            next_retry_at: null,
            error_message: 'Numéro non inscrit sur WhatsApp',
            updated_at: itemNow,
          })
          .eq('id', item.id);

        await logWhatsappActivity({
          actorType: 'WORKER',
          action: 'MESSAGE_SKIPPED_NOT_ON_WHATSAPP',
          targetType: 'whatsapp_message_queue',
          targetId: item.id,
          result: 'SKIPPED',
          errorReason: 'Numéro non inscrit sur WhatsApp',
        });
        continue;
      }

      const canRetry = item.attempts < item.max_attempts;
      const backoffMs = Math.pow(2, item.attempts) * 30_000;
      await supabase
        .from('whatsapp_message_queue')
        .update({
          status: canRetry ? 'pending' : 'failed',
          next_retry_at: canRetry ? new Date(Date.now() + backoffMs).toISOString() : null,
          error_message: sendRes.error ?? 'Échec envoi GOWA',
          updated_at: itemNow,
        })
        .eq('id', item.id);

      const { data: camp } = await supabase
        .from('whatsapp_campaigns')
        .select('consecutive_errors, error_threshold')
        .eq('id', item.whatsapp_campaign_id)
        .single();

      const nextErrors = (camp?.consecutive_errors ?? 0) + 1;
      const shouldPause = nextErrors >= (camp?.error_threshold ?? 5);

      await supabase
        .from('whatsapp_campaigns')
        .update({
          consecutive_errors: nextErrors,
          ...(shouldPause
            ? {
                status: 'PAUSED',
                paused_at: itemNow,
                pause_reason: `Mise en pause automatique après ${nextErrors} erreurs consécutives.`,
              }
            : {}),
          updated_at: itemNow,
        })
        .eq('id', item.whatsapp_campaign_id);

      await logWhatsappActivity({
        actorType: 'WORKER',
        action: 'MESSAGE_SEND_FAILED',
        targetType: 'whatsapp_message_queue',
        targetId: item.id,
        result: 'FAILED',
        errorReason: sendRes.error ?? 'Erreur GOWA',
      });
    }

    processed += 1;

    // Cadence prudente anti-blocage WhatsApp entre messages d'un même lot (30s à 45s)
    const campCfg = runningCamps.find((c) => c.id === item.whatsapp_campaign_id);
    const intervalMs = campCfg?.send_interval_ms ?? 60000;
    if (i < maxItems - 1) {
      const jitter = Math.floor(Math.random() * 10000);
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(Math.max(intervalMs, 30000), 45000) + jitter)
      );
    }
  }

  // 3. Marquer comme COMPLETED les campagnes RUNNING sans plus aucun pending/processing
  for (const rc of runningCamps) {
    const { count } = await supabase
      .from('whatsapp_message_queue')
      .select('id', { count: 'exact', head: true })
      .eq('whatsapp_campaign_id', rc.id)
      .in('status', ['pending', 'processing']);

    if ((count ?? 0) === 0) {
      await supabase
        .from('whatsapp_campaigns')
        .update({
          status: 'COMPLETED',
          completed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', rc.id)
        .eq('status', 'RUNNING');
    }
  }

  return { processed, status: 'ok' };
}
