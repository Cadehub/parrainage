import type { PlatformSettings } from '@/types/database';

export const DEFAULT_LOGO_IUT_URL = '/images/logo_iut.png';
export const DEFAULT_LOGO_GI_URL = '/images/logo_gi.png';

export const DEFAULT_PLATFORM_SETTINGS: PlatformSettings = {
  id: 1,
  platform_name_fr: 'Plateforme de Parrainage — IUT Douala • Génie Informatique',
  platform_name_en: 'Mentorship Platform — IUT Douala • Computer Engineering',
  academic_year: '2026',
  institution_header_fr: 'UNIVERSITÉ DE DOUALA • INSTITUT UNIVERSITAIRE DE TECHNOLOGIE',
  institution_header_en: 'UNIVERSITY OF DOUALA • UNIVERSITY INSTITUTE OF TECHNOLOGY',
  department_header_fr: 'DÉPARTEMENT DE GÉNIE INFORMATIQUE — CLUB GI',
  department_header_en: 'DEPARTMENT OF COMPUTER ENGINEERING — CLUB GI',
  attestation_subtitle_fr: 'Année Académique 2026 — Cohésion, Excellence & Partage',
  attestation_subtitle_en: 'Academic Year 2026 — Cohesion, Excellence & Sharing',
  attestation_city: 'Douala',
  signature_left_title_fr: 'Le Président du Club GI',
  signature_left_title_en: 'President of Club GI',
  signature_right_title_fr: 'Visa du Chef de Département',
  signature_right_title_en: 'Head of Department Endorsement',
  seal_label: 'CLUB GI',
  contact_email: null,
  contact_phone: null,
  contact_location: 'Campus IUT, Université de Douala, Cameroun',
  intro_text_fr:
    "Parce que chaque parcours mérite d'être accompagné, retrouvez votre parrain ou vos filleuls en quelques instants.",
  intro_text_en:
    'Because every academic journey deserves guidance, find your academic mentor or mentees in moments.',
  default_language: 'FR',
  logo_iut_url: DEFAULT_LOGO_IUT_URL,
  logo_gi_url: DEFAULT_LOGO_GI_URL,
  updated_at: new Date(0).toISOString(),
  updated_by: null,
};

/**
 * Vérifie qu'un chemin de logo est soit un fichier local sûr (/images/...),
 * soit une URL https:// syntaxiquement valide avec un nom d'hôte non vide.
 */
export function isSafeLogoUrl(rawUrl: string | null | undefined): boolean {
  const candidate = (rawUrl ?? '').trim();
  if (!candidate) return false;

  if (/^\/images\/[a-zA-Z0-9._-]+$/.test(candidate) && !candidate.includes('..')) {
    return true;
  }

  if (/^https:\/\/[^\s]+$/.test(candidate)) {
    try {
      const parsed = new URL(candidate);
      return parsed.protocol === 'https:' && Boolean(parsed.hostname);
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * Valide un chemin de logo local (/images/...) ou une URL https:// sûre.
 * Retourne le chemin de repli officiel en cas de valeur vide, invalide ou dangereuse.
 */
export function resolveSafeLogoUrl(
  rawUrl: string | null | undefined,
  fallbackUrl: string
): string {
  const candidate = (rawUrl ?? '').trim();
  if (!isSafeLogoUrl(candidate)) return fallbackUrl;

  if (candidate.startsWith('/images/')) {
    return candidate;
  }

  return new URL(candidate).toString();
}
