import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { DEFAULT_PLATFORM_SETTINGS } from '@/lib/platform-defaults';
import {
  buildFilleulAcademicLine,
  buildParrainDetailsLine,
  generateAttestationPdf,
  resolveParrainPdfDisplay,
  sanitizePdfText,
} from '@/lib/attestation-pdf';

describe('Moteur de génération PDF officiel (Attestation de Parrainage)', () => {
  it('génère un véritable document PDF A4 paysage haute définition avec les deux logos officiels', async () => {
    const result = await generateAttestationPdf({
      filleul: {
        full_name: 'Élodie-Claire Ndiaye',
        filiere: 'Génie Logiciel',
        niveau: 'Niveau 1',
        formation: 'FI1',
        salle: 'Amphi B',
        langue: 'FR',
      },
      parrain: {
        full_name: 'Françoise Kamga',
        phone: '+237 690 12 34 56',
        filiere: 'Génie Logiciel',
        niveau: 'Niveau 2',
        sexe: 'F',
        formation: 'FI2',
      },
      locale: 'FR',
    });

    expect(result.fileName).toBe('Attestation_Parrainage_Elodie_Claire_Ndiaye.pdf');
    expect(result.bytes.byteLength).toBeGreaterThan(20_000); // contient les 2 PNG officiels

    // Vérifie la signature PDF réelle (pas un PNG renommé)
    const header = new TextDecoder('ascii').decode(result.bytes.slice(0, 5));
    expect(header).toBe('%PDF-');

    // Recharge le PDF généré avec pdf-lib pour vérifier dimensions et intégrité structurelle
    const reloaded = await PDFDocument.load(result.bytes);
    expect(reloaded.getPageCount()).toBe(1);
    const page = reloaded.getPage(0);
    const { width, height } = page.getSize();
    expect(Math.round(width)).toBe(842); // A4 paysage
    expect(Math.round(height)).toBe(595);
  });

  it('adapte intelligemment la mise en page lorsque les champs facultatifs (formation, salle, sexe) sont absents', async () => {
    const filleulLine = buildFilleulAcademicLine(
      {
        full_name: 'Test Technique',
        filiere: 'ASR',
        niveau: 'Niveau 1',
        formation: null,
        salle: null,
        langue: 'FR',
      },
      'FR'
    );
    expect(filleulLine).toBe('Filière : ASR  |  Niveau : Niveau 1');
    expect(filleulLine).not.toContain('null');
    expect(filleulLine).not.toContain('undefined');

    const parrainLine = buildParrainDetailsLine(
      {
        full_name: 'Test Parrain',
        phone: '+237 677 00 00 00',
        filiere: 'ASR',
        niveau: 'Niveau 2',
        sexe: null,
        formation: null,
      },
      'FR'
    );
    expect(parrainLine).toBe('Contact WhatsApp : +237 677 00 00 00  •  Filière : ASR (Niveau 2)');

    const parrainLineEn = buildParrainDetailsLine(
      {
        full_name: 'Test Mentor',
        phone: '+237 677 00 00 00',
        filiere: 'ASR',
        niveau: 'Level 2',
        sexe: null,
        formation: null,
      },
      'EN'
    );
    expect(parrainLineEn).toBe('WhatsApp Contact : +237 677 00 00 00  •  Track : ASR (Level 2)');

    // Vérifie que le PDF génère sans erreur en mode EN et avec champs facultatifs null
    const pdfEn = await generateAttestationPdf({
      filleul: {
        full_name: 'Very Long Student Full Name To Test Auto Font Scaling On Certificate',
        filiere: 'Data Science',
        niveau: 'Level 1',
        formation: null,
        salle: null,
        langue: 'EN',
      },
      parrain: {
        full_name: 'Senior Academic Mentor Name',
        phone: '+237 677 11 22 33',
        filiere: 'Data Science',
        niveau: 'Level 2',
        sexe: null,
        formation: null,
      },
      locale: 'EN',
    });
    expect(pdfEn.bytes.byteLength).toBeGreaterThan(20_000);
  });

  it('nettoie proprement les caractères spéciaux hors WinAnsi sans perdre les accents français', () => {
    expect(sanitizePdfText('Université de Douala — Club GI • Année 2026')).toBe(
      'Université de Douala — Club GI • Année 2026'
    );
    expect(sanitizePdfText("L’excellence d’État")).toBe("L'excellence d'État");
  });

  it('se replie automatiquement sur les deux logos officiels intégrés si les URLs configurées sont distantes ou introuvables', async () => {
    const result = await generateAttestationPdf({
      filleul: {
        full_name: 'Mbarga Paul',
        filiere: 'GL',
        niveau: 'Niveau 1',
        formation: 'FI1',
        salle: null,
        langue: 'FR',
      },
      parrain: {
        full_name: 'Ngo Bell Claire',
        phone: '+237 699 00 11 22',
        filiere: 'GL',
        niveau: 'Niveau 2',
        sexe: 'F',
        formation: 'FI2',
      },
      settings: {
        ...DEFAULT_PLATFORM_SETTINGS,
        logo_iut_url: 'https://cdn.univ-douala.cm/custom-iut.png',
        logo_gi_url: '/images/inexistant_logo.png',
      },
      locale: 'FR',
    });

    // Un PDF sans logos pèse ~2 Ko ; avec les deux PNG officiels de repli il dépasse largement 20 Ko
    expect(result.bytes.byteLength).toBeGreaterThan(20_000);
    const reloaded = await PDFDocument.load(result.bytes);
    expect(reloaded.getPageCount()).toBe(1);
  });

  it('applique strictement le Cas 2 (parrain sans nom ou nom corrompu) : affiche uniquement "Parrain : <numéro>" sans "Inconnu" ni doublon', async () => {
    const displayFr = resolveParrainPdfDisplay(
      {
        full_name: null,
        phone: null,
        phone_raw: '699123456',
        filiere: null,
        niveau: null,
        sexe: null,
        formation: null,
      },
      'FR'
    );

    expect(displayFr.hasName).toBe(false);
    expect(displayFr.mainIdentificationLine).toBe('Parrain : 699123456');
    expect(displayFr.secondaryDetailsLine).toBe('');
    expect(displayFr.shouldMaskTemplateDetailsRow).toBe(true);
    expect(displayFr.mainIdentificationLine).not.toMatch(/inconnu|renseigné|null|undefined/i);

    const displayCorruptedEn = resolveParrainPdfDisplay(
      {
        full_name: '?????????? ????????',
        phone: null,
        phone_raw: '689303431',
        filiere: 'GI2',
        niveau: null,
      },
      'EN'
    );
    expect(displayCorruptedEn.hasName).toBe(false);
    expect(displayCorruptedEn.mainIdentificationLine).toBe('Mentor : 689303431');
    expect(displayCorruptedEn.secondaryDetailsLine).toBe('Track : GI2');
    expect(displayCorruptedEn.secondaryDetailsLine).not.toContain('689303431');

    // Génère le véritable PDF A4 paysage pour un parrain non identifié (Cas 2)
    const pdfCase2 = await generateAttestationPdf({
      filleul: {
        full_name: 'ATANGANA JEAN',
        filiere: 'GI1',
        niveau: 'Niveau 1',
        langue: 'FR',
      },
      parrain: {
        full_name: null,
        phone: null,
        phone_raw: '699123456',
      },
      locale: 'FR',
    });

    expect(pdfCase2.fileName).toBe('Attestation_Parrainage_ATANGANA_JEAN.pdf');
    expect(pdfCase2.bytes.byteLength).toBeGreaterThan(20_000);
    const reloaded = await PDFDocument.load(pdfCase2.bytes);
    expect(reloaded.getPageCount()).toBe(1);
  });
});
