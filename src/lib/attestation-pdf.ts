import fs from 'fs/promises';
import path from 'path';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage } from 'pdf-lib';
import type {
  ParticipantLangue,
  ParticipantSexe,
  PlatformSettings,
} from '@/types/database';
import { formatParrainIdentifier, isUsableHumanName } from '@/lib/normalization';
import {
  DEFAULT_LOGO_GI_URL,
  DEFAULT_LOGO_IUT_URL,
  DEFAULT_PLATFORM_SETTINGS,
} from '@/lib/platform-defaults';
import { sanitizeFilenameSegment } from '@/lib/utils';

export interface AttestationPdfFilleulInput {
  full_name: string | null;
  filiere?: string | null;
  niveau?: string | null;
  formation?: string | null;
  salle?: string | null;
  langue?: ParticipantLangue | null;
}

export interface AttestationPdfParrainInput {
  full_name?: string | null;
  phone?: string | null;
  phone_raw?: string | null;
  filiere?: string | null;
  niveau?: string | null;
  sexe?: ParticipantSexe | null;
  formation?: string | null;
}

export interface AttestationPdfInput {
  filleul: AttestationPdfFilleulInput;
  parrain: AttestationPdfParrainInput;
  settings?: PlatformSettings;
  locale?: ParticipantLangue;
}

export interface AttestationPdfResult {
  bytes: Uint8Array;
  fileName: string;
}

export const OFFICIAL_TEMPLATE_RELATIVE_PATH = '/templates/attestation_template.pdf';

const COLOR_BORDEAUX = rgb(128 / 255, 0, 32 / 255); // #800020
const COLOR_WHITE = rgb(1, 1, 1);
const COLOR_INK_DARK = rgb(17 / 255, 17 / 255, 17 / 255); // #111111
const COLOR_INK_VALUE = rgb(34 / 255, 34 / 255, 34 / 255); // #222222

/**
 * Nettoie les caractères hors WinAnsi (Latin-1 + extensions Windows-1252) afin que
 * les polices standards PDF ne lèvent jamais d'erreur d'encodage sur un nom étudiant.
 */
export function sanitizePdfText(text: string | null | undefined): string {
  if (!text || typeof text !== 'string') return '';
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF\u2013\u2014\u2022\u0152\u0153\u0160\u0161\u0178\u017D\u017E]/g, (ch) => {
      const stripped = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      return /^[\x20-\x7E]$/.test(stripped) ? stripped : '';
    })
    .trim();
}

function fitFontSize(
  font: PDFFont,
  text: string,
  preferredSize: number,
  maxWidth: number,
  minSize = 8.5
): number {
  let size = preferredSize;
  while (size > minSize && font.widthOfTextAtSize(text, size) > maxWidth) {
    size -= 0.5;
  }
  return Math.max(minSize, size);
}

function drawCenteredTextAtPt(
  page: ReturnType<PDFDocument['getPage']>,
  pageWidth: number,
  font: PDFFont,
  rawText: string,
  yPt: number,
  preferredPt: number,
  color: ReturnType<typeof rgb>,
  maxWidthPt: number,
  minPt = 9.5
) {
  const text = sanitizePdfText(rawText);
  if (!text) return;
  const size = fitFontSize(font, text, preferredPt, maxWidthPt, minPt);
  const textWidth = font.widthOfTextAtSize(text, size);
  const x = (pageWidth - textWidth) / 2;
  page.drawText(text, { x, y: yPt, size, font, color });
}

async function loadPublicFileBytes(relativePath: string): Promise<Uint8Array | null> {
  try {
    if (!relativePath || relativePath.includes('..')) return null;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(relativePath)) return null;
    const publicRoot = path.resolve(process.cwd(), 'public');
    const cleanRel = relativePath.replace(/^\/+/, '');
    const fullPath = path.resolve(publicRoot, cleanRel);
    if (!fullPath.startsWith(publicRoot + path.sep)) {
      return null;
    }
    const data = await fs.readFile(fullPath);
    return new Uint8Array(data);
  } catch {
    return null;
  }
}

async function embedLogoImage(pdfDoc: PDFDocument, bytes: Uint8Array): Promise<PDFImage | null> {
  const isPng =
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47;
  if (isPng) {
    return pdfDoc.embedPng(bytes);
  }
  const isJpg = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8;
  if (isJpg) {
    return pdfDoc.embedJpg(bytes);
  }
  return null;
}

async function loadAndEmbedLogoWithFallback(
  pdfDoc: PDFDocument,
  configuredPath: string | null | undefined,
  fallbackPath: string
): Promise<PDFImage | null> {
  const candidates = Array.from(
    new Set([configuredPath?.trim() || '', fallbackPath].filter(Boolean))
  );
  for (const candidate of candidates) {
    const bytes = await loadPublicFileBytes(candidate);
    if (!bytes) continue;
    try {
      const embedded = await embedLogoImage(pdfDoc, bytes);
      if (embedded) return embedded;
    } catch {
      // Tente le fallback officiel intégré
    }
  }
  return null;
}

/**
 * Construit les détails académiques du filleul sans jamais inventer ni afficher de champ vide.
 */
export function buildFilleulAcademicLine(
  filleul: AttestationPdfInput['filleul'],
  locale: ParticipantLangue
): string {
  const parts: string[] = [];
  if (filleul.filiere?.trim()) {
    parts.push(`${locale === 'EN' ? 'Track' : 'Filière'} : ${filleul.filiere.trim()}`);
  }
  if (filleul.formation?.trim()) {
    parts.push(`${locale === 'EN' ? 'Program' : 'Formation'} : ${filleul.formation.trim()}`);
  } else if (filleul.niveau?.trim()) {
    parts.push(`${locale === 'EN' ? 'Level' : 'Niveau'} : ${filleul.niveau.trim()}`);
  }
  if (filleul.salle?.trim()) {
    parts.push(`${locale === 'EN' ? 'Room' : 'Salle'} : ${filleul.salle.trim()}`);
  }
  return parts.join('  |  ');
}

/**
 * Construit les coordonnées et détails académiques du parrain en adaptant les champs facultatifs.
 */
export function buildParrainDetailsLine(
  parrain: AttestationPdfInput['parrain'],
  locale: ParticipantLangue,
  options?: { omitPhone?: boolean }
): string {
  const parts: string[] = [];
  const phoneVal = parrain.phone?.trim() || parrain.phone_raw?.trim() || '';
  if (!options?.omitPhone && phoneVal) {
    const waLabel = locale === 'EN' ? 'WhatsApp Contact' : 'Contact WhatsApp';
    parts.push(`${waLabel} : ${phoneVal}`);
  }
  if (parrain.filiere?.trim()) {
    const extra = parrain.formation?.trim() || parrain.niveau?.trim();
    const label = locale === 'EN' ? 'Track' : 'Filière';
    parts.push(
      extra ? `${label} : ${parrain.filiere.trim()} (${extra})` : `${label} : ${parrain.filiere.trim()}`
    );
  }
  return parts.join('  •  ');
}

/**
 * Résout exactement les deux lignes d'identification du parrain sur l'attestation PDF :
 * - Cas 1 (nom disponible) : nom centré dans l'encadré bordeaux + ligne détails en dessous.
 * - Cas 2 (nom indisponible / corrompu) : "Parrain : <numéro>" centré dans l'encadré bordeaux,
 *   sans jamais afficher "Nom non renseigné", "Inconnu", "null", "undefined" ni doublonner le numéro.
 */
export function resolveParrainPdfDisplay(
  parrain: AttestationPdfInput['parrain'],
  locale: ParticipantLangue = 'FR'
): {
  hasName: boolean;
  mainIdentificationLine: string;
  secondaryDetailsLine: string;
  shouldMaskTemplateDetailsRow: boolean;
} {
  const hasAnyParrainInput = Boolean(
    (parrain.full_name && parrain.full_name.trim()) ||
      (parrain.phone && parrain.phone.trim()) ||
      (parrain.phone_raw && parrain.phone_raw.trim()) ||
      (parrain.filiere && parrain.filiere.trim()) ||
      (parrain.formation && parrain.formation.trim()) ||
      (parrain.niveau && parrain.niveau.trim())
  );

  // Modèle officiel vierge (aucune donnée fournie)
  if (!hasAnyParrainInput) {
    return {
      hasName: false,
      mainIdentificationLine: '',
      secondaryDetailsLine: '',
      shouldMaskTemplateDetailsRow: false,
    };
  }

  const formatted = formatParrainIdentifier(parrain, parrain.phone_raw, locale);

  if (formatted.hasName) {
    const parts: string[] = [];
    const phoneVal = parrain.phone?.trim() || parrain.phone_raw?.trim() || '';
    if (phoneVal) {
      parts.push(
        `${locale === 'EN' ? 'WhatsApp Contact' : 'Contact WhatsApp'} : ${phoneVal}`
      );
    }
    if (parrain.filiere?.trim()) {
      parts.push(`${locale === 'EN' ? 'Track' : 'Filière'} : ${parrain.filiere.trim()}`);
    }
    const formationOrLevel = parrain.formation?.trim() || parrain.niveau?.trim();
    if (formationOrLevel) {
      parts.push(`${locale === 'EN' ? 'Program' : 'Formation'} : ${formationOrLevel}`);
    }

    return {
      hasName: true,
      mainIdentificationLine: formatted.displayTitle,
      secondaryDetailsLine: parts.join('     •     '),
      shouldMaskTemplateDetailsRow: true,
    };
  }

  // Cas 2 : nom du parrain indisponible -> affiche uniquement "Parrain : <numéro>" au centre de l'encadré
  const nonPhoneAcademicParts: string[] = [];
  if (parrain.filiere?.trim()) {
    nonPhoneAcademicParts.push(
      `${locale === 'EN' ? 'Track' : 'Filière'} : ${parrain.filiere.trim()}`
    );
  }
  const formationOrLevel = parrain.formation?.trim() || parrain.niveau?.trim();
  if (formationOrLevel) {
    nonPhoneAcademicParts.push(
      `${locale === 'EN' ? 'Program' : 'Formation'} : ${formationOrLevel}`
    );
  }

  return {
    hasName: false,
    mainIdentificationLine: formatted.displayTitle,
    secondaryDetailsLine: nonPhoneAcademicParts.join('     •     '),
    shouldMaskTemplateDetailsRow: true,
  };
}

/**
 * Génère l'attestation officielle de parrainage directement à partir du modèle PDF
 * officiel (`public/templates/attestation_template.pdf`) en conservant tous ses éléments
 * graphiques (logos IUT & GI, encadrement bordeaux/or, filigrane, sceau Club GI).
 */
export async function generateAttestationPdf(
  input: AttestationPdfInput
): Promise<AttestationPdfResult> {
  const settings = input.settings ?? DEFAULT_PLATFORM_SETTINGS;
  const locale: ParticipantLangue = input.locale ?? 'FR';

  const templateBytes = await loadPublicFileBytes(OFFICIAL_TEMPLATE_RELATIVE_PATH);
  if (!templateBytes) {
    throw new Error(
      `Modèle PDF officiel introuvable : public${OFFICIAL_TEMPLATE_RELATIVE_PATH}`
    );
  }

  const filleulDisplayName = isUsableHumanName(input.filleul.full_name)
    ? input.filleul.full_name.trim()
    : '';

  const pdfDoc = await PDFDocument.load(templateBytes);
  pdfDoc.setTitle(
    sanitizePdfText(
      filleulDisplayName
        ? `${locale === 'EN' ? 'Mentorship Certificate' : 'Attestation de Parrainage'} — ${filleulDisplayName}`
        : locale === 'EN'
          ? 'Mentorship Certificate'
          : 'Attestation de Parrainage'
    )
  );
  pdfDoc.setAuthor(sanitizePdfText(settings.department_header_fr));
  pdfDoc.setSubject(
    sanitizePdfText(`Programme Officiel de Parrainage ${settings.academic_year} — IUT de Douala`)
  );
  pdfDoc.setCreator('Plateforme Officielle de Parrainage IUT Douala — Génie Informatique');
  pdfDoc.setCreationDate(new Date());

  const page = pdfDoc.getPage(0);
  const { width: pageW } = page.getSize();

  const serifBold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
  const sansRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const sansBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // 1. Intégration des deux logos officiels en haut à gauche (IUT) et en haut à droite (GI)
  const [imgIut, imgGi] = await Promise.all([
    loadAndEmbedLogoWithFallback(pdfDoc, settings.logo_iut_url, DEFAULT_LOGO_IUT_URL),
    loadAndEmbedLogoWithFallback(pdfDoc, settings.logo_gi_url, DEFAULT_LOGO_GI_URL),
  ]);

  const targetLogoHeight = 86;
  const logoY = 470;
  const logoMarginX = 56;

  if (imgIut) {
    const ratio = imgIut.width / imgIut.height;
    const drawW = targetLogoHeight * ratio;
    page.drawImage(imgIut, {
      x: logoMarginX,
      y: logoY,
      width: drawW,
      height: targetLogoHeight,
    });
  }

  if (imgGi) {
    const ratio = imgGi.width / imgGi.height;
    const drawW = targetLogoHeight * ratio;
    page.drawImage(imgGi, {
      x: pageW - logoMarginX - drawW,
      y: logoY,
      width: drawW,
      height: targetLogoHeight,
    });
  }

  // 2. Nom complet du filleul — centré au-dessus de la ligne dorée (y = 307.28 pt)
  if (filleulDisplayName) {
    drawCenteredTextAtPt(
      page,
      pageW,
      serifBold,
      filleulDisplayName,
      318,
      26,
      COLOR_INK_DARK,
      450,
      13
    );
  }

  // 3. Champs académiques du filleul alignés dans les espaces du modèle (y = 280.28 pt)
  const filleulRowY = 280.28;
  const baseLabelX = 270.8609;
  const prefixFiliere = 'Filière :';
  const prefixFormation = 'Filière :                         Formation :';
  const prefixSalle = 'Filière :                         Formation :                         Salle :';

  const filiereValX = baseLabelX + sansRegular.widthOfTextAtSize(prefixFiliere, 12) + 5;
  const formationLabelStartX =
    baseLabelX + sansRegular.widthOfTextAtSize('Filière :                         ', 12);
  const formationValX = baseLabelX + sansRegular.widthOfTextAtSize(prefixFormation, 12) + 5;
  const salleLabelStartX =
    baseLabelX +
    sansRegular.widthOfTextAtSize('Filière :                         Formation :                         ', 12);
  const salleValX = baseLabelX + sansRegular.widthOfTextAtSize(prefixSalle, 12) + 5;

  const filiereMaxW = Math.max(40, formationLabelStartX - filiereValX - 6);
  const formationMaxW = Math.max(40, salleLabelStartX - formationValX - 6);
  const salleMaxW = Math.max(60, pageW - 68 - salleValX);

  const filleulFiliereVal = sanitizePdfText(input.filleul.filiere);
  if (filleulFiliereVal) {
    const size = fitFontSize(sansBold, filleulFiliereVal, 11.5, filiereMaxW, 8);
    page.drawText(filleulFiliereVal, {
      x: filiereValX,
      y: filleulRowY,
      size,
      font: sansBold,
      color: COLOR_INK_VALUE,
    });
  }

  const filleulFormationVal = sanitizePdfText(
    input.filleul.formation?.trim() || input.filleul.niveau?.trim() || ''
  );
  if (filleulFormationVal) {
    const size = fitFontSize(sansBold, filleulFormationVal, 11.5, formationMaxW, 8);
    page.drawText(filleulFormationVal, {
      x: formationValX,
      y: filleulRowY,
      size,
      font: sansBold,
      color: COLOR_INK_VALUE,
    });
  }

  const filleulSalleVal = sanitizePdfText(input.filleul.salle);
  if (filleulSalleVal) {
    const size = fitFontSize(sansBold, filleulSalleVal, 11.5, salleMaxW, 8);
    page.drawText(filleulSalleVal, {
      x: salleValX,
      y: filleulRowY,
      size,
      font: sansBold,
      color: COLOR_INK_VALUE,
    });
  }

  // 4. Identification du parrain dans l'encadré bordeaux (Cas 1 : Nom • Cas 2 : "Parrain : <numéro>")
  const parrainDisplay = resolveParrainPdfDisplay(input.parrain, locale);
  if (parrainDisplay.mainIdentificationLine) {
    drawCenteredTextAtPt(
      page,
      pageW,
      serifBold,
      parrainDisplay.mainIdentificationLine,
      208.5,
      parrainDisplay.hasName ? 22 : 20.5,
      COLOR_BORDEAUX,
      485,
      12
    );
  }

  // 5. Ligne secondaire sous l'encadré bordeaux (masque proprement les libellés pré-imprimés vides)
  if (parrainDisplay.shouldMaskTemplateDetailsRow || filleulDisplayName) {
    page.drawRectangle({
      x: 70,
      y: 145,
      width: pageW - 140,
      height: 22,
      color: COLOR_WHITE,
    });
    if (parrainDisplay.secondaryDetailsLine) {
      drawCenteredTextAtPt(
        page,
        pageW,
        sansBold,
        parrainDisplay.secondaryDetailsLine,
        153.28,
        12,
        COLOR_INK_DARK,
        680,
        9
      );
    }
  }

  const bytes = await pdfDoc.save();
  const cleanName = sanitizeFilenameSegment(filleulDisplayName || 'Etudiant');
  const fileName = `Attestation_Parrainage_${cleanName}.pdf`;

  return { bytes, fileName };
}
