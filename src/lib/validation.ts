import { z } from 'zod';
import { normalizePhone } from '@/lib/normalization';
import { isSafeLogoUrl } from '@/lib/platform-defaults';

export const participantRoleSchema = z.enum(['PARRAIN', 'FILLEUL']);
export const participantLangueSchema = z.enum(['FR', 'EN']);
export const participantSexeSchema = z.enum(['M', 'F']).nullable().optional();

export const phoneFieldSchema = z
  .string()
  .trim()
  .min(6, 'Numéro de téléphone requis')
  .max(30, 'Numéro de téléphone trop long')
  .refine((val) => normalizePhone(val).valid, {
    message: 'Format de numéro invalide (+237 6XX XX XX XX ou 6XX XX XX XX)',
  });

export const participantCreateSchema = z.object({
  external_ref: z.string().trim().max(80).nullable().optional(),
  full_name: z.string().trim().min(2, 'Nom complet requis (min. 2 caractères)').max(150),
  phone: phoneFieldSchema,
  role: participantRoleSchema,
  filiere: z.string().trim().min(1, 'Filière requise').max(80),
  niveau: z.string().trim().min(1, 'Niveau requis').max(40),
  langue: participantLangueSchema.default('FR'),
  sexe: participantSexeSchema,
  formation: z.string().trim().max(100).nullable().optional(),
  salle: z.string().trim().max(60).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const participantUpdateSchema = participantCreateSchema.partial().refine(
  (data) => Object.keys(data).length > 0,
  { message: 'Au moins un champ doit être fourni pour la mise à jour' }
);

export const publicSearchSchema = z.object({
  role: participantRoleSchema,
  mode: z.enum(['name', 'phone', 'auto']).default('auto'),
  query: z.string().trim().min(2, 'Saisissez au moins 2 caractères').max(120),
});

export const publicAttestationRequestSchema = z.object({
  token: z.string().min(10).optional(),
  full_name: z.string().trim().min(2).max(150).optional(),
  phone: z.string().trim().min(6).max(30).optional(),
  locale: participantLangueSchema.default('FR'),
}).refine(
  (data) => Boolean(data.token) || (Boolean(data.full_name) && Boolean(data.phone)),
  { message: 'Jeton valide ou vérification par nom complet et téléphone requis.' }
);

export const reassignSchema = z
  .object({
    filleul_id: z.string().uuid('Identifiant filleul invalide'),
    parrain_id: z.string().uuid('Identifiant parrain invalide'),
  })
  .refine((d) => d.filleul_id !== d.parrain_id, {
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
  })
  .refine((d) => !d.filleul_ids.includes(d.parrain_id), {
    message: 'Le parrain ne peut pas figurer dans la liste des filleuls.',
    path: ['filleul_ids'],
  });

export const revokeAssignmentSchema = z.object({
  assignment_id: z.string().uuid('Identifiant d\'attribution invalide'),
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
  full_name: z.string().min(1, 'La colonne Nom complet doit être mappée'),
  phone: z.string().min(1, 'La colonne Téléphone doit être mappée'),
  filiere: z.string().min(1, 'La colonne Filière doit être mappée'),
  niveau: z.string().min(1, 'La colonne Niveau doit être mappée'),
  langue: z.string().nullable().optional(),
  sexe: z.string().nullable().optional(),
  formation: z.string().nullable().optional(),
  salle: z.string().nullable().optional(),
  external_ref: z.string().nullable().optional(),
  parrain_ref: z.string().nullable().optional(),
});

export type CsvColumnMapping = z.infer<typeof csvColumnMappingSchema>;
