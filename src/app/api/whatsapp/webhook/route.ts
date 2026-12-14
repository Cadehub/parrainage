import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  logWhatsappActivity,
  sendGowaInteractiveButtons,
  sendGowaText,
  verifyGowaWebhookSignature,
} from '@/lib/gowa';
import { extractE164FromJid } from '@/lib/phone-e164';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import {
  buildInteractiveExplanationReply,
  normalizeParticipantLanguage,
  type WhatsappLanguage,
} from '@/lib/whatsapp-templates';

export const dynamic = 'force-dynamic';

const OPT_OUT_KEYWORDS = new Set(['STOP', 'ARRET', 'ARRÊT', 'DESINSCRIPTION', 'DÉSINSCRIPTION']);

function extractSelectedButtonId(payload: Record<string, unknown>, bodyText: string): string | null {
  const selection = payload.selection as Record<string, unknown> | undefined;
  if (selection?.selected_id && typeof selection.selected_id === 'string') {
    return selection.selected_id.trim();
  }

  const interactiveReply = payload.interactive_reply as Record<string, unknown> | undefined;
  if (interactiveReply?.id && typeof interactiveReply.id === 'string') {
    return interactiveReply.id.trim();
  }
  if (interactiveReply?.response_json && typeof interactiveReply.response_json === 'string') {
    try {
      const parsed = JSON.parse(interactiveReply.response_json) as Record<string, unknown>;
      if (typeof parsed.id === 'string' && parsed.id.trim()) return parsed.id.trim();
    } catch {
      // ignore invalid response_json
    }
  }

  const lower = bodyText.toLowerCase();
  if (lower.includes('selected option why_parrain_en')) return 'why_parrain_en';
  if (lower.includes('selected option why_parrain_fr')) return 'why_parrain_fr';
  if (lower.includes('selected option how_publish_en')) return 'how_publish_en';
  if (lower.includes('selected option how_publish_fr')) return 'how_publish_fr';
  return null;
}

function detectTopicFromInput(
  selectedId: string | null,
  bodyText: string
): 'WHY_PARRAIN' | 'HOW_PUBLISH' | 'WELCOME' {
  const idLower = (selectedId ?? '').toLowerCase();
  if (idLower.startsWith('why_parrain')) return 'WHY_PARRAIN';
  if (idLower.startsWith('how_publish')) return 'HOW_PUBLISH';

  const trimmed = bodyText.trim().toLowerCase();
  if (trimmed === '1' || trimmed.includes('quoi sert') || trimmed.includes('what is a mentor') || trimmed.includes('role du parrain') || trimmed.includes('why mentor')) {
    return 'WHY_PARRAIN';
  }
  if (trimmed === '2' || trimmed.includes('comment ça marche') || trimmed.includes('comment ca marche') || trimmed.includes('how does it work') || trimmed.includes('comment recevoir')) {
    return 'HOW_PUBLISH';
  }
  return 'WELCOME';
}

async function resolveSenderLanguage(
  supabase: ReturnType<typeof createServiceSupabaseClient>,
  senderE164: string,
  selectedId: string | null,
  bodyText: string
): Promise<WhatsappLanguage> {
  if (selectedId?.endsWith('_en')) return 'EN';
  if (selectedId?.endsWith('_fr')) return 'FR';

  const { data: parts } = await supabase
    .from('participants')
    .select('langue')
    .or(`normalized_phone.eq.${senderE164},secondary_normalized_phones.cs.{${senderE164}}`)
    .limit(5);

  if (parts && parts.length > 0) {
    const firstValid = parts.find((p) => p.langue === 'EN' || p.langue === 'FR');
    if (firstValid) return normalizeParticipantLanguage(firstValid.langue);
  }

  const lower = bodyText.toLowerCase();
  if (/\b(hello|hi|mentor|what|how|english|help|please)\b/i.test(lower)) {
    return 'EN';
  }
  return 'FR';
}

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const signature = request.headers.get('x-hub-signature-256');

  if (!verifyGowaWebhookSignature(rawBody, signature)) {
    await logWhatsappActivity({
      actorType: 'WEBHOOK',
      action: 'WEBHOOK_SIGNATURE_REJECTED',
      result: 'DENIED',
      errorReason: 'Signature HMAC-SHA256 invalide ou absente',
    });
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const supabase = createServiceSupabaseClient();
  const eventType = String(body.event || 'message');
  const payload = (body.payload as Record<string, unknown> | undefined) ?? body;

  const eventId =
    (payload.id as string | undefined) ||
    (body.id as string | undefined) ||
    crypto.createHash('sha256').update(rawBody).digest('hex');

  const senderJid = String(payload.from ?? payload.chat_id ?? payload.sender ?? '');

  // Déduplication idempotente des événements webhook
  const { error: dedupError } = await supabase.from('whatsapp_webhook_events').insert({
    event_id: `${eventType}:${eventId}`,
    event_type: eventType,
    sender_jid: senderJid ? senderJid.slice(0, 64) : null,
    signature_valid: true,
    payload_summary: {
      event: eventType,
      is_from_me: Boolean(payload.is_from_me),
      has_body: Boolean(payload.body),
    },
  });

  if (dedupError?.code === '23505') {
    return NextResponse.json({ status: 'duplicate_ignored' });
  }

  await supabase
    .from('whatsapp_settings')
    .update({ last_webhook_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', 1);

  // Événements de statut d'appareil GOWA (déconnexion, timelock WhatsApp, reconnexion)
  if (
    eventType === 'device.logged_out' ||
    eventType === 'device.disconnected' ||
    eventType === 'device.temporary_ban' ||
    eventType === 'device.reachout_timelock'
  ) {
    const nowIso = new Date().toISOString();
    const endsAtRaw = typeof payload.ends_at === 'string' ? payload.ends_at : null;
    const endsAtDouala = endsAtRaw
      ? new Date(endsAtRaw).toLocaleString('fr-FR', {
          timeZone: 'Africa/Douala',
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })
      : null;

    const reasonText =
      eventType === 'device.reachout_timelock'
        ? `Restriction anti-spam WhatsApp active${endsAtDouala ? ` jusqu’à ${endsAtDouala} (Douala)` : ''}. Patientez puis reconnectez l’appareil.`
        : eventType === 'device.temporary_ban'
        ? `Suspension temporaire WhatsApp détectée. Vérifiez le compte sur le téléphone.`
        : `Appareil WhatsApp déconnecté (${String(payload.reason ?? eventType)}). Reconnectez via QR code ou jumelage dans Diagnostic GOWA.`;

    await supabase
      .from('whatsapp_settings')
      .update({
        device_status: 'disconnected',
        last_error: reasonText,
        last_checked_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', 1);

    await supabase
      .from('whatsapp_campaigns')
      .update({
        status: 'PAUSED',
        paused_at: nowIso,
        pause_reason: reasonText,
        updated_at: nowIso,
      })
      .eq('status', 'RUNNING');

    await logWhatsappActivity({
      actorType: 'WEBHOOK',
      action: `GOWA_${eventType.toUpperCase().replace(/\./g, '_')}`,
      targetType: 'device',
      targetId: String(payload.device_id ?? 'iut-gi-parrainage'),
      result: 'FAILED',
      errorReason: reasonText,
    });

    return NextResponse.json({ status: 'device_disconnect_handled', eventType });
  }

  if (eventType === 'device.connected' || eventType === 'device.paired') {
    const nowIso = new Date().toISOString();
    await supabase
      .from('whatsapp_settings')
      .update({
        device_status: 'connected',
        last_error: null,
        last_checked_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', 1);

    await logWhatsappActivity({
      actorType: 'WEBHOOK',
      action: `GOWA_${eventType.toUpperCase().replace(/\./g, '_')}`,
      targetType: 'device',
      targetId: String(payload.device_id ?? 'iut-gi-parrainage'),
      result: 'SUCCESS',
    });

    return NextResponse.json({ status: 'device_connected_handled', eventType });
  }

  // Corrélation des accusés de réception (message.ack) pour les campagnes WhatsApp
  if (eventType === 'message.ack' || eventType === 'ack') {
    const ackMessageIds: string[] = Array.isArray(payload.ids)
      ? payload.ids.map(String)
      : payload.message_id
      ? [String(payload.message_id)]
      : payload.id
      ? [String(payload.id)]
      : [];
    const ackStatusRaw = String(
      payload.receipt_type ?? payload.ack ?? payload.status ?? ''
    ).toLowerCase();
    const mappedStatus =
      ackStatusRaw.includes('read') || ackStatusRaw === 'played' || ackStatusRaw === '3' || ackStatusRaw === '4'
        ? 'read'
        : ackStatusRaw.includes('deliver') || ackStatusRaw === '2' || ackStatusRaw === 'server'
        ? 'delivered'
        : null;

    if (mappedStatus && ackMessageIds.length > 0) {
      const nowIso = new Date().toISOString();
      const patch: Record<string, unknown> = { status: mappedStatus, updated_at: nowIso };
      if (mappedStatus === 'delivered') patch.delivered_at = nowIso;
      if (mappedStatus === 'read') patch.read_at = nowIso;

      await supabase
        .from('whatsapp_message_queue')
        .update(patch)
        .in('gowa_message_id', ackMessageIds);
    }
    return NextResponse.json({ status: 'ack_processed' });
  }

  if (payload.is_from_me === true) {
    return NextResponse.json({ status: 'self_ignored' });
  }

  if (
    senderJid.endsWith('@g.us') ||
    senderJid.endsWith('@broadcast') ||
    senderJid.endsWith('@newsletter')
  ) {
    return NextResponse.json({ status: 'group_ignored' });
  }

  const senderE164 =
    extractE164FromJid(senderJid) ??
    extractE164FromJid(String(payload.sender_alt ?? payload.chat_id ?? ''));
  const bodyText = String(payload.body ?? payload.message ?? payload.text ?? '').trim();
  const normalizedUpper = bodyText.toUpperCase().replace(/[^A-ZÀ-Ÿ]/g, '');
  const selectedButtonId = extractSelectedButtonId(payload, bodyText);

  // Gestion des désinscriptions STOP / ARRET pour les campagnes officielles
  if (OPT_OUT_KEYWORDS.has(normalizedUpper) && senderE164) {
    const lang = await resolveSenderLanguage(supabase, senderE164, null, bodyText);
    const nowIso = new Date().toISOString();
    const { data: matchingParticipants } = await supabase
      .from('participants')
      .select('id')
      .eq('normalized_phone', senderE164);

    for (const part of matchingParticipants ?? []) {
      await supabase.from('whatsapp_consents').upsert(
        {
          participant_id: part.id,
          phone_e164: senderE164,
          status: 'REVOKED',
          category: 'OFFICIAL_SPONSORSHIP',
          consent_source: 'WHATSAPP_STOP',
          revoked_at: nowIso,
          revocation_reason: `Demande entrante : ${bodyText.slice(0, 40)}`,
          updated_at: nowIso,
        },
        { onConflict: 'participant_id' }
      );
    }

    await supabase
      .from('whatsapp_message_queue')
      .update({ status: 'cancelled', error_message: 'Désinscription STOP/ARRET', updated_at: nowIso })
      .eq('phone_e164', senderE164)
      .eq('status', 'pending');

    await sendGowaText({
      phoneE164: senderE164,
      message:
        lang === 'EN'
          ? 'Your opt-out request has been recorded. You will no longer receive WhatsApp campaign notifications.'
          : 'Votre demande de désinscription a bien été enregistrée. Vous ne recevrez plus de notifications de campagne WhatsApp.',
    });

    await logWhatsappActivity({
      actorType: 'WEBHOOK',
      action: 'WHATSAPP_OPT_OUT',
      targetType: 'phone',
      targetId: senderE164,
      result: 'SUCCESS',
    });

    return NextResponse.json({ status: 'opt_out_recorded' });
  }

  // Réponse automatique (clic sur bouton natif ou message entrant) dans la langue du participant
  if ((bodyText || selectedButtonId) && senderE164) {
    const lang = await resolveSenderLanguage(supabase, senderE164, selectedButtonId, bodyText);
    const topic = detectTopicFromInput(selectedButtonId, bodyText);
    const replyContent = buildInteractiveExplanationReply(topic, lang);

    const allowExperimentalInteractive =
      process.env.GOWA_ALLOW_EXPERIMENTAL_INTERACTIVE === 'true';

    const replyRes = allowExperimentalInteractive
      ? await sendGowaInteractiveButtons({
          phoneE164: senderE164,
          body: replyContent.text,
          footer: replyContent.footer,
          buttons: replyContent.buttons,
          fallbackText: replyContent.text,
        })
      : await sendGowaText({
          phoneE164: senderE164,
          message: replyContent.text,
        });

    await logWhatsappActivity({
      actorType: 'WEBHOOK',
      action: selectedButtonId ? 'WHATSAPP_INTERACTIVE_BUTTON_CLICK' : 'WHATSAPP_BOT_AUTO_REPLY',
      targetType: 'phone',
      targetId: senderE164,
      result: replyRes.ok ? 'SUCCESS' : 'FAILED',
      errorReason: replyRes.error,
      metadata: {
        topic,
        language: lang,
        selectedButtonId,
        usedFallback: replyRes.usedFallback,
      },
    });

    return NextResponse.json({
      status: selectedButtonId ? 'interactive_reply_sent' : 'auto_reply_sent',
      topic,
      language: lang,
      sent: replyRes.ok,
    });
  }

  return NextResponse.json({ status: 'message_ignored_empty_or_no_phone' });
}
