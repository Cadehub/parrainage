import crypto from 'crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  sendGowaInteractiveButtons,
  sendGowaInteractiveUrl,
  verifyGowaWebhookSignature,
} from '@/lib/gowa';
import { extractE164FromJid, normalizePhoneToE164, parseMultiplePhonesToE164 } from '@/lib/phone-e164';
import { collectParticipantPhonesE164, doualaLocalToUtcIso } from '@/lib/whatsapp-campaigns';
import {
  buildGeneralAnnouncementContent,
  buildInteractiveExplanationReply,
  decodeQuickReplyButtonPayload,
  formatFilleulsListForParrain,
  formatParrainDisplayForMessage,
  normalizeParticipantLanguage,
  renderWhatsappTemplate,
} from '@/lib/whatsapp-templates';

describe('Normalisation E.164 et extraction JID', () => {
  it('normalise un numéro camerounais local, 00237 et +237 en E.164', () => {
    expect(normalizePhoneToE164('699 00 00 01').e164).toBe('+237699000001');
    expect(normalizePhoneToE164('00237 699 00 00 02').e164).toBe('+237699000002');
    expect(normalizePhoneToE164('+237699000001').whatsappJid).toBe('237699000001@s.whatsapp.net');
  });

  it('gère les numéros multiples séparés par "/"', () => {
    const res = parseMultiplePhonesToE164('6 94 99 86 36 /6 20 18 79 20');
    expect(res.primary.status).toBe('VALID');
    expect(res.primary.e164).toBe('+237694998636');
    expect(res.secondaryE164s).toEqual(['+237620187920']);
  });

  it('détecte les numéros absents, invalides ou tronqués Excel', () => {
    expect(normalizePhoneToE164(null).status).toBe('MISSING');
    expect(normalizePhoneToE164('').status).toBe('MISSING');
    expect(normalizePhoneToE164('2,37677E+11').status).toBe('INVALID');
    expect(normalizePhoneToE164('123').status).toBe('INVALID');
  });

  it('extrait le E.164 d’un JID individuel et rejette les groupes/LID', () => {
    expect(extractE164FromJid('237699000001@s.whatsapp.net')).toBe('+237699000001');
    expect(extractE164FromJid('237699000001:12@s.whatsapp.net')).toBe('+237699000001');
    expect(extractE164FromJid('120363000000000@g.us')).toBeNull();
    expect(extractE164FromJid('987654321@lid')).toBeNull();
  });
});

describe('Sécurité Webhook GOWA (HMAC-SHA256)', () => {
  it('valide une signature X-Hub-Signature-256 authentique et rejette les autres', () => {
    const secret = 'test_super_secret_gowa_key_123456';
    const rawBody = JSON.stringify({ event: 'message', payload: { from: '237699000001@s.whatsapp.net' } });
    const sig = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');

    expect(verifyGowaWebhookSignature(rawBody, `sha256=${sig}`, secret)).toBe(true);
    expect(verifyGowaWebhookSignature(`${rawBody} `, `sha256=${sig}`, secret)).toBe(false);
    expect(verifyGowaWebhookSignature(rawBody, 'sha256=0000', secret)).toBe(false);
    expect(verifyGowaWebhookSignature(rawBody, null, secret)).toBe(false);
  });
});

describe('Modèles de messages et règles d’affichage', () => {
  it('remplace toutes les variables dynamiques sans laisser de {{...}}', () => {
    const res = renderWhatsappTemplate(
      'Bonjour {{nom_filleul}}, votre parrain est {{nom_parrain}} ({{numero_parrain}}).',
      {
        nom_filleul: 'Jean Dupont',
        nom_parrain: 'Marie Curie',
        numero_parrain: '+237699000001',
      }
    );
    expect(res.ok).toBe(true);
    expect(res.missingVariables).toEqual([]);
    expect(res.text).toContain('Jean Dupont');
  });

  it('signale toute variable manquante pour bloquer les envois incomplets', () => {
    const res = renderWhatsappTemplate('Bonjour {{nom_filleul}}, lien : {{lien_attestation}}', {
      nom_filleul: 'Jean Dupont',
    });
    expect(res.ok).toBe(false);
    expect(res.missingVariables).toContain('{{lien_attestation}}');
  });

  it('n’invente jamais "Inconnu" si le nom du parrain est absent', () => {
    const disp = formatParrainDisplayForMessage({ full_name: null, phone: '+237699000001' });
    expect(disp.displayName.toLowerCase()).not.toContain('inconnu');
    expect(disp.phoneDisplay).toBe('+237699000001');
  });

  it('formate la liste des filleuls avec lien WhatsApp direct', () => {
    const list = formatFilleulsListForParrain([
      { full_name: 'Alice', phone: '+237699000001', filiere: 'GI1' },
    ]);
    expect(list).toContain('1. Alice (GI1)');
    expect(list).toContain('https://wa.me/237699000001');
  });
});

describe('Fuseau horaire Africa/Douala -> UTC', () => {
  it('convertit 09:00 Africa/Douala (UTC+1) en 08:00 UTC', () => {
    expect(doualaLocalToUtcIso('2026-12-10', '09:00')).toBe('2026-12-10T08:00:00.000Z');
  });
});

describe('Connecteur GOWA interactif et repli texte', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.GOWA_BASE_URL;
  });

  it('bascule en message texte si /send/interactive retourne 404', async () => {
    process.env.GOWA_BASE_URL = 'http://127.0.0.1:3030';
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ results: { message_id: 'msg_fallback_1' } }), { status: 200 })
      );

    const res = await sendGowaInteractiveUrl({
      phoneE164: '+237699000001',
      text: 'Bonjour',
      displayText: 'Ouvrir',
      url: 'https://example.org',
      fallbackText: 'Bonjour : https://example.org',
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res.ok).toBe(true);
    expect(res.usedFallback).toBe(true);
    expect(res.messageId).toBe('msg_fallback_1');
  });

  it('envoie des boutons natifs quick_reply avec le champ body requis par GOWA', async () => {
    process.env.GOWA_BASE_URL = 'http://127.0.0.1:3030';
    let capturedBody: Record<string, unknown> | null = null;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(JSON.stringify({ results: { message_id: 'msg_qr_1' } }), { status: 200 });
    });

    const res = await sendGowaInteractiveButtons({
      phoneE164: '+237699000001',
      body: 'Message général',
      buttons: [{ id: 'why_parrain_fr', displayText: 'À quoi sert un parrain ?' }],
      fallbackText: 'Fallback',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(true);
    expect(res.usedFallback).toBe(false);
    expect(res.messageId).toBe('msg_qr_1');
    expect(capturedBody).toMatchObject({
      phone: '237699000001@s.whatsapp.net',
      body: 'Message général',
      buttons: [
        { name: 'quick_reply', params: { id: 'why_parrain_fr', display_text: 'À quoi sert un parrain ?' } },
      ],
    });
  });
});

describe('Annonce générale bilingue FR/EN sans lien et réponses boutons natifs', () => {
  it('reconnaît la langue FR/EN et génère un message sans lien avec boutons natifs encodés', () => {
    expect(normalizeParticipantLanguage('EN')).toBe('EN');
    expect(normalizeParticipantLanguage('en')).toBe('EN');
    expect(normalizeParticipantLanguage('FR')).toBe('FR');
    expect(normalizeParticipantLanguage(null)).toBe('FR');

    const fr = buildGeneralAnnouncementContent({
      fullName: 'Alice Kamga',
      phoneE164: '+237699000001',
      language: 'FR',
    });
    expect(fr.messageText).toContain('Alice Kamga');
    expect(fr.messageText).not.toMatch(/https?:\/\//i);
    const decodedFr = decodeQuickReplyButtonPayload(fr.encodedButtons);
    expect(decodedFr?.map((b) => b.id)).toEqual(['why_parrain_fr', 'how_publish_fr']);

    const en = buildGeneralAnnouncementContent({
      fullName: 'John Ngwa',
      phoneE164: '+237699000002',
      language: 'EN',
    });
    expect(en.messageText).toContain('John Ngwa');
    expect(en.messageText).toContain('Mentorship Program');
    expect(en.messageText).not.toMatch(/https?:\/\//i);
    const decodedEn = decodeQuickReplyButtonPayload(en.encodedButtons);
    expect(decodedEn?.map((b) => b.id)).toEqual(['why_parrain_en', 'how_publish_en']);
  });

  it('fournit l’explication du rôle des parrains en FR et en EN', () => {
    const whyFr = buildInteractiveExplanationReply('WHY_PARRAIN', 'FR');
    expect(whyFr.text).toContain('Accompagnement académique');

    const whyEn = buildInteractiveExplanationReply('WHY_PARRAIN', 'EN');
    expect(whyEn.text).toContain('Academic support');
  });

  it('collecte tous les numéros E.164 d’un participant même séparés par "/"', () => {
    expect(
      collectParticipantPhonesE164({
        phone: '6 94 99 86 36 /6 20 18 79 20',
        phone_raw: '6 94 99 86 36 /6 20 18 79 20',
        secondary_normalized_phones: ['+237620187920'],
      })
    ).toEqual(['+237694998636', '+237620187920']);
  });
});
