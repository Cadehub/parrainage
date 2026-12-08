import fs from 'fs/promises';
import path from 'path';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage } from 'pdf-lib';
import type { Participant, ParticipantLangue, PlatformSettings } from '@/types/database';
import {
  DEFAULT_LOGO_GI_URL,
  DEFAULT_LOGO_IUT_URL,
  DEFAULT_PLATFORM_SETTINGS,
} from '@/lib/platform-defaults';
import { sanitizeFilenameSegment } from '@/lib/utils';

export interface AttestationPdfInput {
  filleul: Pick<
    Participant,
    'full_name' | 'filiere' | 'niveau' | 'formation' | 'salle' | 'langue'
  >;
  parrain: Pick<
    Participant,
    'full_name' | 'phone' | 'filiere' | 'niveau' | 'sexe' | 'formation'
  >;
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
export function sanitizePdfText(text: string): string {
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

/**
 * Charge et intègre un logo local dans le PDF avec repli garanti vers le logo
 * officiel intégré si le chemin configuré est distant (`https://`), introuvable ou invalide.
 */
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
  locale: ParticipantLangue
): string {
  const parts: string[] = [];
  if (parrain.phone?.trim()) {
    const waLabel = locale === 'EN' ? 'WhatsApp Contact' : 'Contact WhatsApp';
    parts.push(`${waLabel} : ${parrain.phone.trim()}`);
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
 * Construit la ligne d'informations du parrain fidèle aux libellés du modèle PDF officiel :
 * `Contact WhatsApp : ...   •   Filière : ...   •   Formation : ...`
 */
function buildTemplateParrainLine(parrain: AttestationPdfInput['parrain']): string {
  const parts: string[] = [];
  if (parrain.phone?.trim()) {
    parts.push(`Contact WhatsApp : ${parrain.phone.trim()}`);
  }
  if (parrain.filiere?.trim()) {
    parts.push(`Filière : ${parrain.filiere.trim()}`);
  }
  const formationOrLevel = parrain.formation?.trim() || parrain.niveau?.trim();
  if (formationOrLevel) {
    parts.push(`Formation : ${formationOrLevel}`);
  }
  return parts.join('     •     ');
}

/**
 * Génère l'attestation officielle de parrainage directement à partir du modèle PDF
 * officiel (`public/templates/attestation_template.pdf`) en y injectant :
 * - les deux logos officiels (IUT de Douala & Département Génie Informatique),
 * - toutes les informations du filleul et du parrain issues de la base/CSV.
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

  const pdfDoc = await PDFDocument.load(templateBytes);
  pdfDoc.setTitle(
    sanitizePdfText(
      `${locale === 'EN' ? 'Mentorship Certificate' : 'Attestation de Parrainage'} — ${input.filleul.full_name}`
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
  drawCenteredTextAtPt(
    page,
    pageW,
    serifBold,
    input.filleul.full_name,
    318,
    26,
    COLOR_INK_DARK,
    450,
    13
  );

  // 3. Champs académiques du filleul alignés exactement dans les espaces du modèle :
  //    Ligne du modèle à x = 270.8609, y = 280.2756 (Helvetica 12 pt) :
  //    "Filière :                         Formation :                         Salle :"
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

  const filleulFiliereVal = sanitizePdfText(input.filleul.filiere || '');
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

  const filleulSalleVal = sanitizePdfText(input.filleul.salle || '');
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

  // 4. Nom complet du parrain / de la marraine — centré dans l'encadré bordeaux au-dessus
  //    de la ligne dorée interne (y = 200.28 pt, plafond encadré y = 237.28 pt)
  drawCenteredTextAtPt(
    page,
    pageW,
    serifBold,
    input.parrain.full_name,
    208.5,
    22,
    COLOR_BORDEAUX,
    475,
    13
  );

  // 5. Contact WhatsApp, Filière & Formation du parrain (y = 153.28 pt, zone fond blanc pur
  //    hors filigrane) : masque proprement les libellés vides pour éviter tout chevauchement
  //    avec les numéros internationaux (+237 6XX XX XX XX) et redessine la ligne centrée.
  const parrainLine = buildTemplateParrainLine(input.parrain);
  if (parrainLine) {
    page.drawRectangle({
      x: 70,
      y: 145,
      width: pageW - 140,
      height: 22,
      color: COLOR_WHITE,
    });
    drawCenteredTextAtPt(
      page,
      pageW,
      sansBold,
      parrainLine,
      153.28,
      12,
      COLOR_INK_DARK,
      680,
      9
    );
  }

  const bytes = await pdfDoc.save();
  const cleanName = sanitizeFilenameSegment(input.filleul.full_name);
  const fileName = `Attestation_Parrainage_${cleanName}.pdf`;

  return { bytes, fileName };
}
