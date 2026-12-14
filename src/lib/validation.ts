import { z } from 'zod';
import {
  extractPhoneCandidates,
  isScientificNotationPhone,
  isUsableHumanName,
  normalizePhone,
} from '@/lib/normalization';
import { isSafeLogoUrl } from '@/lib/platform-defaults';

export const participantRoleSchema = z.enum(['PARRAIN', 'FILLEUL']);
export const participantLangueSchema = z.enum(['FR', 'EN']);
export const participantSexeSchema = z.enum(['M', 'F']).nullable().optional();

/**
 * Valide un champ téléphone saisi manuellement ou édité par l'administration :
 * - Autorise un numéro standard camerounais/international,
 * - Autorise les contacts multiples séparés par `/` (ex: "671104689/682278361"),
 * - Autorise la conservation d'un numéro brut numérique de 8 à 15 chiffres issu des listes (ex: "68805217", "793607470"),
 * - Rejette les chaînes alphabétiques ("abc") ou notations scientifiques tronquées ("2,37E+11").
 */
export function isAcceptableAdminPhoneInput(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (isScientificNotationPhone(trimmed)) return false;
  if (/[a-zA-Z]/.test(trimmed)) return false;

  const extracted = extractPhoneCandidates(trimmed);
  if (extracted.allNormalized.length > 0) return true;

  // Autorise un numéro brut purement numérique (8 à 15 chiffres) issu des fichiers officiels
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15;
}

export const phoneFieldSchema = z
  .string()
  .trim()
  .min(6, 'Numéro de téléphone requis')
  .max(60, 'Numéro de téléphone trop long')
  .refine((val) => isAcceptableAdminPhoneInput(val), {
    message: 'Format de numéro invalide (+237 6XX XX XX XX ou 6XX XX XX XX)',
  });

export const optionalPhoneFieldSchema = z
  .union([z.literal(''), z.null(), phoneFieldSchema])
  .optional()
  .transform((v) => (v === undefined ? undefined : v && v.trim() ? v.trim() : null));

export const optionalHumanNameSchema = z
  .union([
    z.literal(''),
    z.null(),
    z
      .string()
      .trim()
      .min(2, 'Nom complet trop court (min. 2 caractères)')
      .max(150)
      .refine((v) => isUsableHumanName(v), {
        message: 'Nom invalide (ne pas utiliser "Inconnu", "???" ou une valeur fictive)',
      }),
  ])
  .optional()
  .transform((v) => (v === undefined ? undefined : v && v.trim() ? v.trim() : null));

export const optionalTextFieldSchema = (maxLen: number) =>
  z
    .union([z.literal(''), z.null(), z.string().trim().max(maxLen)])
    .optional()
    .transform((v) => (v === undefined ? undefined : v && v.trim() ? v.trim() : null));

export const participantCreateSchema = z
  .object({
    external_ref: optionalTextFieldSchema(80),
    full_name: optionalHumanNameSchema,
    phone: optionalPhoneFieldSchema,
    role: participantRoleSchema,
    filiere: optionalTextFieldSchema(80),
    niveau: optionalTextFieldSchema(40),
    langue: participantLangueSchema.nullable().optional().default('FR'),
    sexe: participantSexeSchema,
    formation: optionalTextFieldSchema(100),
    salle: optionalTextFieldSchema(60),
    notes: optionalTextFieldSchema(500),
    is_ambiguous: z.boolean().optional(),
    ambiguity_note: optionalTextFieldSchema(500),
  })
  .refine((d) => Boolean(d.full_name) || Boolean(d.phone), {
    message: 'Un participant doit posséder au moins un nom ou un numéro de téléphone.',
    path: ['full_name'],
  });

export const participantUpdateSchema = z
  .object({
    external_ref: optionalTextFieldSchema(80),
    full_name: optionalHumanNameSchema,
    phone: optionalPhoneFieldSchema,
    role: participantRoleSchema.optional(),
    filiere: optionalTextFieldSchema(80),
    niveau: optionalTextFieldSchema(40),
    langue: participantLangueSchema.nullable().optional(),
    sexe: participantSexeSchema,
    formation: optionalTextFieldSchema(100),
    salle: optionalTextFieldSchema(60),
    notes: optionalTextFieldSchema(500),
    is_ambiguous: z.boolean().optional(),
    ambiguity_note: optionalTextFieldSchema(500),
  })
  .refine(
    (data) => Object.values(data).some((v) => v !== undefined),
    { message: 'Au moins un champ doit être fourni pour la mise à jour' }
  );

export const publicSearchSchema = z.object({
  role: participantRoleSchema,
  mode: z.enum(['name', 'phone', 'auto']).default('auto'),
  query: z.string().trim().min(2, 'Saisissez au moins 2 caractères').max(120),
});

export const publicAttestationRequestSchema = z
  .object({
    token: z.string().min(10).optional(),
    full_name: z.string().trim().min(2).max(150).optional(),
    phone: z.string().trim().min(6).max(60).optional(),
    locale: participantLangueSchema.default('FR'),
  })
  .refine(
    (data) => Boolean(data.token) || (Boolean(data.full_name) && Boolean(data.phone)),
    { message: 'Jeton valide ou vérification par nom complet et téléphone requis.' }
  );

export const reassignSchema = z
  .object({
    filleul_id: z.string().uuid('Identifiant filleul invalide'),
    parrain_id: z.string().uuid('Identifiant parrain invalide').nullable().optional(),
    parrain_phone_raw: optionalPhoneFieldSchema,
    reason: optionalTextFieldSchema(500),
  })
  .refine((d) => Boolean(d.parrain_id) || Boolean(d.parrain_phone_raw), {
    message: 'Sélectionnez un parrain ou renseignez son numéro de téléphone.',
    path: ['parrain_id'],
  })
  .refine((d) => !d.parrain_id || d.filleul_id !== d.parrain_id, {
    message: 'Un participant ne peut pas être attribué à lui-même.',
    path: ['parrain_id'],
  });

export const bulkAssignSchema = z
  .object({
    filleul_ids: z
      .array(z.string().uuid('Identifiant filleul invalide'))
      .min(1, 'Sélectionnez au moins un filleul')
      .max(200, 'Maximum 200 filleuls par opération'),
    parrain_id: z.string().uuid('Identifiant parrain invalide'),
    overwrite_existing: z.boolean().default(false),
    reason: optionalTextFieldSchema(500),
  })
  .refine((d) => !d.filleul_ids.includes(d.parrain_id), {
    message: 'Le parrain ne peut pas figurer dans la liste des filleuls.',
    path: ['filleul_ids'],
  });

export const revokeAssignmentSchema = z.object({
  assignment_id: z.string().uuid("Identifiant d'attribution invalide"),
  reason: optionalTextFieldSchema(500),
});

export const adminLoginSchema = z.object({
  email: z.string().trim().email('Adresse email invalide'),
  password: z.string().min(6, 'Mot de passe requis'),
});

export const uuidParamSchema = z.string().uuid('Identifiant UUID invalide');

export const safeLogoPathSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine((val) => isSafeLogoUrl(val), {
    message: 'Chemin de logo invalide (utilisez /images/... ou une URL https://)',
  });

export const platformSettingsUpdateSchema = z.object({
  platform_name_fr: z.string().trim().min(3).max(200),
  platform_name_en: z.string().trim().min(3).max(200),
  academic_year: z.string().trim().min(4).max(20),
  institution_header_fr: z.string().trim().min(3).max(200),
  institution_header_en: z.string().trim().min(3).max(200),
  department_header_fr: z.string().trim().min(3).max(200),
  department_header_en: z.string().trim().min(3).max(200),
  attestation_subtitle_fr: z.string().trim().min(3).max(200),
  attestation_subtitle_en: z.string().trim().min(3).max(200),
  attestation_city: z.string().trim().min(2).max(80),
  signature_left_title_fr: z.string().trim().min(2).max(120),
  signature_left_title_en: z.string().trim().min(2).max(120),
  signature_right_title_fr: z.string().trim().min(2).max(120),
  signature_right_title_en: z.string().trim().min(2).max(120),
  seal_label: z.string().trim().min(2).max(40),
  contact_email: z.string().trim().email().or(z.literal('')).nullable().optional(),
  contact_phone: z.string().trim().max(40).nullable().optional(),
  contact_location: z.string().trim().max(200).nullable().optional(),
  intro_text_fr: z.string().trim().max(500).nullable().optional(),
  intro_text_en: z.string().trim().max(500).nullable().optional(),
  default_language: participantLangueSchema,
  logo_iut_url: safeLogoPathSchema.optional(),
  logo_gi_url: safeLogoPathSchema.optional(),
});

export const csvColumnMappingSchema = z.object({
  role: z.string().nullable().optional(),
  full_name: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  filiere: z.string().nullable().optional(),
  niveau: z.string().nullable().optional(),
  langue: z.string().nullable().optional(),
  sexe: z.string().nullable().optional(),
  formation: z.string().nullable().optional(),
  salle: z.string().nullable().optional(),
  external_ref: z.string().nullable().optional(),
  parrain_ref: z.string().nullable().optional(),
});

export type CsvColumnMapping = z.infer<typeof csvColumnMappingSchema>;

export function normalizePhoneForStorage(raw: string | null | undefined) {
  const extracted = extractPhoneCandidates(raw);
  if (!extracted.rawTrimmed) {
    return {
      phone: null,
      phone_raw: null,
      normalized_phone: null,
      secondary_normalized_phones: [] as string[],
    };
  }
  const single = normalizePhone(extracted.rawTrimmed);
  return {
    phone: single.valid && single.display ? single.display : extracted.rawTrimmed,
    phone_raw: extracted.rawTrimmed,
    normalized_phone: extracted.primaryNormalized,
    secondary_normalized_phones: extracted.secondaryNormalized,
  };
}

export const filiereFamilySchema = z.enum(['GI', 'GRT']);

export const parrainSearchSchema = z.object({
  query: z.string().trim().min(2, 'Saisissez au moins 2 caractères.').max(120),
});

export const parrainLoginSchema = z.object({
  eligible_parrain_id: z.string().uuid('Identifiant parrain invalide.'),
  access_code: z.string().trim().min(4, 'Code d’accès invalide.').max(32),
});

export const parrainFilleulSearchSchema = z.object({
  query: z.string().trim().max(120).optional().default(''),
});

export const parrainSelectionSchema = z.object({
  filleul_ids: z
    .array(z.string().uuid('Identifiant de filleul invalide.'))
    .min(1, 'Sélectionnez au moins un filleul.'),
});

export const campaignCreateSchema = z.object({
  name: z.string().trim().min(2, 'Nom de campagne requis.').max(150),
  academic_year: z.string().trim().max(32).nullable().optional(),
});

export const campaignTransitionSchema = z.object({
  campaign_id: z.string().uuid(),
  to: z.enum(['OPEN', 'CLOSED', 'RESOLUTION', 'VALIDATION']),
});

export const adminAddEligibleParrainSchema = z.object({
  campaign_id: z.string().uuid(),
  action: z.enum(['add', 'create_and_add', 'remove', 'authorize_all']),
  participant_id: z.string().uuid().optional(),
  eligible_parrain_id: z.string().uuid().optional(),
  family: filiereFamilySchema.optional(),
  full_name: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  filiere: z.string().trim().max(40).optional(),
  niveau: z.string().trim().max(40).optional(),
});

export const adminAccessCodeSchema = z.object({
  campaign_id: z.string().uuid(),
  action: z.enum(['generate', 'revoke', 'generate_missing']),
  eligible_parrain_id: z.string().uuid().optional(),
});

export const adminResolveConflictSchema = z.object({
  campaign_id: z.string().uuid(),
  filleul_id: z.string().uuid(),
  winner_eligible_parrain_id: z.string().uuid(),
  reason: z.string().trim().max(500).nullable().optional(),
});

export const adminManualAllocationSchema = z.object({
  campaign_id: z.string().uuid(),
  filleul_id: z.string().uuid(),
  eligible_parrain_id: z.string().uuid().nullable(),
  reason: z.string().trim().max(500).nullable().optional(),
});

export const adminApplyDistributionSchema = z.object({
  campaign_id: z.string().uuid(),
  items: z
    .array(
      z.object({
        filleul_id: z.string().uuid(),
        eligible_parrain_id: z.string().uuid(),
        edited: z.boolean().optional(),
      })
    )
    .min(1, 'Aucune attribution à appliquer.'),
  proposal_snapshot: z.unknown().optional(),
});

export const adminFinalizeCampaignSchema = z.object({
  campaign_id: z.string().uuid(),
});

