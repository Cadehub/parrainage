import type { GowaQuickReplyButton } from '@/lib/gowa';
import { formatParrainIdentifier, isUsableHumanName } from '@/lib/normalization';
import { normalizePhoneToE164 } from '@/lib/phone-e164';

export interface TemplateVariables {
  nom_filleul?: string;
  nom_parrain?: string;
  numero_parrain?: string;
  nom_parrain_attestation?: string;
  liste_filleuls?: string;
  lien_attestation?: string;
  lien_espace_parrain?: string;
  nom_campagne?: string;
  departement?: string;
  etablissement?: string;
}

export const SUPPORTED_TEMPLATE_VARIABLES = [
  '{{nom_filleul}}',
  '{{nom_parrain}}',
  '{{numero_parrain}}',
  '{{nom_parrain_attestation}}',
  '{{liste_filleuls}}',
  '{{lien_attestation}}',
  '{{lien_espace_parrain}}',
  '{{nom_campagne}}',
  '{{departement}}',
  '{{etablissement}}',
] as const;

export function formatParrainDisplayForMessage(
  parrain: { full_name?: string | null; phone?: string | null; phone_raw?: string | null } | null,
  rawPhoneFallback?: string | null
): { displayName: string; phoneDisplay: string } {
  const ident = formatParrainIdentifier(parrain, rawPhoneFallback, 'FR');
  const e164 = normalizePhoneToE164(ident.contactPhone ?? rawPhoneFallback);
  const phoneDisplay = e164.e164 ?? ident.contactPhone ?? 'Non renseigné';

  if (parrain && isUsableHumanName(parrain.full_name)) {
    return { displayName: parrain.full_name.trim(), phoneDisplay };
  }
  // Règle métier : ne jamais écrire "Inconnu", utiliser l'identifiant officiel (numéro)
  return { displayName: ident.displayTitle, phoneDisplay };
}

export function formatFilleulsListForParrain(
  filleuls: Array<{ full_name: string | null; phone: string | null; phone_raw?: string | null; filiere?: string | null }>
): string {
  return filleuls
    .map((f, idx) => {
      const name = isUsableHumanName(f.full_name) ? f.full_name.trim() : f.phone ?? `Filleul #${idx + 1}`;
      const e164 = normalizePhoneToE164(f.phone ?? f.phone_raw);
      const phonePart = e164.e164 ?? f.phone ?? 'Numéro non renseigné';
      const waLink = e164.whatsappDigits ? ` — https://wa.me/${e164.whatsappDigits}` : '';
      const filierePart = f.filiere ? ` (${f.filiere})` : '';
      return `${idx + 1}. ${name}${filierePart}\n   Tél : ${phonePart}${waLink}`;
    })
    .join('\n\n');
}

export interface RenderedMessageResult {
  ok: boolean;
  text: string;
  missingVariables: string[];
}

/**
 * Remplace les variables dynamiques et vérifie qu'aucune variable vide ou {{...}} non résolue ne subsiste.
 */
export function renderWhatsappTemplate(
  template: string,
  variables: TemplateVariables
): RenderedMessageResult {
  const missing: string[] = [];

  const text = template.replace(/\{\{([a-z0-9_]+)\}\}/gi, (fullMatch, key: string) => {
    const val = (variables as Record<string, string | undefined>)[key];
    if (!val || !val.trim()) {
      missing.push(fullMatch);
      return '';
    }
    return val.trim();
  });

  const leftover = text.match(/\{\{[a-z0-9_]+\}\}/gi);
  if (leftover) {
    for (const token of leftover) {
      if (!missing.includes(token)) missing.push(token);
    }
  }

  return {
    ok: missing.length === 0 && text.trim().length > 0,
    text: text.trim(),
    missingVariables: missing,
  };
}

export type WhatsappLanguage = 'FR' | 'EN';

export function normalizeParticipantLanguage(langue?: string | null): WhatsappLanguage {
  return langue?.trim().toUpperCase() === 'EN' ? 'EN' : 'FR';
}

export const QUICK_REPLIES_PREFIX = 'quick_replies:';

export function encodeQuickReplyButtonPayload(buttons: GowaQuickReplyButton[]): string {
  return `${QUICK_REPLIES_PREFIX}${JSON.stringify(buttons)}`;
}

export function decodeQuickReplyButtonPayload(
  buttonUrl: string | null | undefined
): GowaQuickReplyButton[] | null {
  if (!buttonUrl || !buttonUrl.startsWith(QUICK_REPLIES_PREFIX)) return null;
  try {
    const parsed = JSON.parse(buttonUrl.slice(QUICK_REPLIES_PREFIX.length));
    if (!Array.isArray(parsed)) return null;
    const valid = parsed.filter(
      (b): b is GowaQuickReplyButton =>
        Boolean(b && typeof b.id === 'string' && typeof b.displayText === 'string' && b.id && b.displayText)
    );
    return valid.length > 0 ? valid : null;
  } catch {
    return null;
  }
}

export const DEFAULT_GENERAL_ANNOUNCEMENT_TEMPLATES = {
  FR: {
    body:
      "Bonjour {{nom_participant}},\n\n" +
      "Ici le bot WhatsApp officiel du *Parrainage — Club GI (IUT de l’Université de Douala)*.\n\n" +
      "Nous vous informons que *c’est exclusivement ce numéro officiel* qui publiera et vous transmettra prochainement votre attribution de parrainage.\n\n" +
      "🔒 Aucun lien n’est encore envoyé pour le moment : conservez simplement ce contact pour recevoir votre notification personnelle dès la publication officielle.\n\n" +
      "💬 Pour en savoir plus, choisissez une option ci-dessous :",
    buttonWhy: 'À quoi sert un parrain ?',
    buttonHow: 'Comment ça marche ?',
    footer: 'Club GI • IUT de Douala',
  },
  EN: {
    body:
      'Hello {{nom_participant}},\n\n' +
      'This is the official WhatsApp bot for the *Mentorship Program — Club GI (IUT, University of Douala)*.\n\n' +
      'Please note that *this official number* will publish and send you your mentorship assignment when results are released.\n\n' +
      '🔒 No link is being sent yet: simply save this contact so you can receive your personal notification right here on publication day.\n\n' +
      '💬 To learn more, choose an option below:',
    buttonWhy: 'What is a mentor for?',
    buttonHow: 'How does it work?',
    footer: 'Club GI • IUT of Douala',
  },
} as const;

export function buildGeneralAnnouncementContent(params: {
  fullName?: string | null;
  phoneE164: string;
  language: WhatsappLanguage;
  customBody?: string | null;
  customButtonWhy?: string | null;
  customButtonHow?: string | null;
}): {
  messageText: string;
  buttons: GowaQuickReplyButton[];
  encodedButtons: string;
  fallbackText: string;
  footer: string;
} {
  const isEn = params.language === 'EN';
  const defaults = isEn
    ? DEFAULT_GENERAL_ANNOUNCEMENT_TEMPLATES.EN
    : DEFAULT_GENERAL_ANNOUNCEMENT_TEMPLATES.FR;

  const participantName = isUsableHumanName(params.fullName)
    ? params.fullName.trim()
    : isEn
    ? 'Student'
    : 'Étudiant(e)';

  const template = params.customBody?.trim() || defaults.body;
  const rendered = template
    .replace(/\{\{nom_participant\}\}/gi, participantName)
    .replace(/\{\{nom_filleul\}\}/gi, participantName)
    .replace(/\{\{nom_parrain\}\}/gi, participantName)
    .replace(/\{\{departement\}\}/gi, isEn ? 'Computer Engineering Department' : 'Département Génie Informatique')
    .replace(/\{\{etablissement\}\}/gi, isEn ? 'IUT, University of Douala' : "IUT de l'Université de Douala")
    .trim();

  const btnWhyLabel = (params.customButtonWhy?.trim() || defaults.buttonWhy).slice(0, 25);
  const btnHowLabel = (params.customButtonHow?.trim() || defaults.buttonHow).slice(0, 25);

  const buttons: GowaQuickReplyButton[] = [
    { id: isEn ? 'why_parrain_en' : 'why_parrain_fr', displayText: btnWhyLabel },
    { id: isEn ? 'how_publish_en' : 'how_publish_fr', displayText: btnHowLabel },
  ];

  const fallbackInstruction = isEn
    ? `\n\nReply:\n• *1* — ${btnWhyLabel}\n• *2* — ${btnHowLabel}`
    : `\n\nRépondez :\n• *1* — ${btnWhyLabel}\n• *2* — ${btnHowLabel}`;

  return {
    messageText: rendered,
    buttons,
    encodedButtons: encodeQuickReplyButtonPayload(buttons),
    fallbackText: `${rendered}${fallbackInstruction}`,
    footer: defaults.footer,
  };
}

export function buildInteractiveExplanationReply(
  topic: 'WHY_PARRAIN' | 'HOW_PUBLISH' | 'WELCOME',
  language: WhatsappLanguage
): {
  text: string;
  buttons: GowaQuickReplyButton[];
  footer: string;
} {
  const isEn = language === 'EN';

  if (topic === 'WHY_PARRAIN') {
    return isEn
      ? {
          text:
            '🎓 *What is a mentor (parrain) for?*\n\n' +
            'Every Level 1 mentee (filleul) at IUT Douala (GI / GRT) is paired with an experienced Level 2 student to help you succeed throughout the academic year:\n\n' +
            '1️⃣ *Academic support:* guidance on courses, practical labs, study methods, and exam preparation.\n' +
            '2️⃣ *Campus integration:* understanding IUT & Club GI rules, rooms, workshops, and avoiding first-year pitfalls.\n' +
            '3️⃣ *Technical & project guidance:* advice on coding, networks/telecoms, and student tech projects.\n' +
            '4️⃣ *Ongoing support:* a trusted senior student you can always reach out to with questions.\n\n' +
            '💬 Reply *2* to see how assignments will be published.',
          buttons: [{ id: 'how_publish_en', displayText: 'How does it work?' }],
          footer: 'Club GI • IUT of Douala',
        }
      : {
          text:
            '🎓 *À quoi servent les parrains pour chaque filleul ?*\n\n' +
            'Chaque filleul de Niveau 1 (GI1 / GRT1) est accompagné par un(e) parrain/marraine de Niveau 2 pour réussir son année à l’IUT :\n\n' +
            '1️⃣ *Accompagnement académique :* conseils sur les cours, TP, méthodes de travail et préparation aux examens.\n' +
            '2️⃣ *Intégration sur le campus :* repères à l’IUT de Douala et au Club GI (salles, ateliers, fonctionnement).\n' +
            '3️⃣ *Entraide technique :* orientation sur la programmation, les réseaux/télécoms et les projets étudiants.\n' +
            '4️⃣ *Un référent disponible :* un aîné de confiance vers qui vous tourner tout au long de l’année.\n\n' +
            '⏳ Votre attribution officielle vous sera envoyée directement ici dès la publication.\n\n' +
            '💬 Répondez *2* pour savoir comment se fera la publication.',
          buttons: [{ id: 'how_publish_fr', displayText: 'Comment ça marche ?' }],
          footer: 'Club GI • IUT de Douala',
        };
  }

  if (topic === 'HOW_PUBLISH') {
    return isEn
      ? {
          text:
            '📢 *How will assignments be published?*\n\n' +
            '• All final mentor–mentee pairings are currently being finalized by the Club GI administration.\n' +
            '• Once validated, *this official WhatsApp bot* will automatically message every mentee and mentor with their assigned details and personal PDF certificate access.\n' +
            '• You do not need to click any link right now—just keep this number saved.\n\n' +
            '🛠 Technical support: +237 6 54 01 60 97 / +237 6 74 13 74 91\n\n' +
            '💬 Reply *1* to learn what a mentor is for.',
          buttons: [{ id: 'why_parrain_en', displayText: 'What is a mentor for?' }],
          footer: 'Club GI • IUT of Douala',
        }
      : {
          text:
            '📢 *Comment seront publiées les attributions ?*\n\n' +
            '• Les attributions finales sont en cours de préparation par l’administration du Club GI.\n' +
            '• Dès la validation définitive, *ce bot WhatsApp officiel* vous enverra automatiquement votre message personnel avec les coordonnées de votre parrain / vos filleuls et l’accès à votre attestation.\n' +
            '• Aucun lien n’est distribué avant la publication officielle : gardez simplement ce numéro enregistré.\n\n' +
            '🛠 Assistance Unité Informatique : +237 6 54 01 60 97 / +237 6 74 13 74 91\n\n' +
            '💬 Répondez *1* pour savoir à quoi sert un parrain.',
          buttons: [{ id: 'why_parrain_fr', displayText: 'À quoi sert un parrain ?' }],
          footer: 'Club GI • IUT de Douala',
        };
  }

  return isEn
    ? {
        text:
          'Hello 👋 You are messaging the official *Mentorship Bot — Club GI (IUT, University of Douala)*.\n\n' +
          '• This official number is active 24/7 and will publish your mentorship assignment on publication day.\n' +
          '• Reply *1* (What is a mentor for?) or *2* (How does it work?), or contact the IT Unit (+237 6 54 01 60 97 / +237 6 74 13 74 91).',
        buttons: [
          { id: 'why_parrain_en', displayText: 'What is a mentor for?' },
          { id: 'how_publish_en', displayText: 'How does it work?' },
        ],
        footer: 'Club GI • IUT of Douala',
      }
    : {
        text:
          'Bonjour 👋 Vous êtes bien en contact avec le bot WhatsApp officiel du *Parrainage — Club GI (IUT de l’Université de Douala)*.\n\n' +
          '• Ce numéro officiel est actif 24h/24 et publiera vos attributions et attestations le moment venu.\n' +
          '• Répondez *1* (À quoi sert un parrain ?) ou *2* (Comment ça marche ?), ou contactez l’Unité Informatique (+237 6 54 01 60 97 / +237 6 74 13 74 91).',
        buttons: [
          { id: 'why_parrain_fr', displayText: 'À quoi sert un parrain ?' },
          { id: 'how_publish_fr', displayText: 'Comment ça marche ?' },
        ],
        footer: 'Club GI • IUT de Douala',
      };
}
