import { describe, expect, it } from 'vitest';
import {
  generateParticipantsCsv,
  parseCsvBuffer,
  suggestColumnMapping,
  validateCsvRows,
} from '@/lib/csv-engine';
import type { Participant } from '@/types/database';

describe('Moteur d importation et d exportation CSV', () => {
  it('détecte UTF-8 BOM, séparateur point-virgule et suggère le mappage de colonnes', () => {
    const csvContent =
      '\uFEFFMatricule;Type;Nom Complet;WhatsApp;Filière;Niveau;Langue;Sexe;Formation;Salle;Ref_Parrain\r\n' +
      'GI-P01;Parrain;Étudiant Technique P1;+237 690 00 00 01;GL;Niveau 2;FR;F;FI2;;\r\n' +
      'GI-F01;Filleul;Étudiant Technique F1;690000002;GL;Niveau 1;FR;M;FI1;B12;GI-P01\r\n';

    const buf = new TextEncoder().encode(csvContent);
    const parsed = parseCsvBuffer(buf);

    expect(parsed.encoding).toBe('utf-8-bom');
    expect(parsed.delimiter).toBe(';');
    expect(parsed.totalRows).toBe(2);

    const suggested = suggestColumnMapping(parsed.headers);
    expect(suggested.full_name).toBe('Nom Complet');
    expect(suggested.phone).toBe('WhatsApp');
    expect(suggested.role).toBe('Type');
    expect(suggested.filiere).toBe('Filière');
    expect(suggested.niveau).toBe('Niveau');
    expect(suggested.external_ref).toBe('Matricule');
    expect(suggested.parrain_ref).toBe('Ref_Parrain');
  });

  it('décode proprement un fichier encodé en Windows-1252 (accents Excel FR)', () => {
    // "Nom;Téléphone\nÉlodie;690111222" encodé en Windows-1252 (É = 0xC9, é = 0xE9)
    const bytes = new Uint8Array([
      0x4e, 0x6f, 0x6d, 0x3b, 0x54, 0xe9, 0x6c, 0xe9, 0x70, 0x68, 0x6f, 0x6e, 0x65, 0x0a,
      0xc9, 0x6c, 0x6f, 0x64, 0x69, 0x65, 0x3b, 0x36, 0x39, 0x30, 0x31, 0x31, 0x31, 0x32, 0x32, 0x32,
    ]);
    const parsed = parseCsvBuffer(bytes);
    expect(parsed.encoding).toBe('windows-1252');
    expect(parsed.headers).toEqual(['Nom', 'Téléphone']);
    expect(parsed.rows[0]?.['Nom']).toBe('Élodie');
  });

  it('détecte les champs manquants, numéros invalides, doublons intra-fichier et conflits DB', () => {
    const csv = [
      'role,full_name,phone,filiere,niveau,langue',
      'PARRAIN,Tech Parrain One,690100001,GL,Niv 2,FR',
      'FILLEUL,Tech Filleul DuplicatePhone,+237 690 10 00 01,GL,Niv 1,FR', // doublon intra-fichier
      'FILLEUL,Tech Filleul BadPhone,1234,ASR,Niv 1,FR', // téléphone invalide
      'FILLEUL,,690100003,GRT,Niv 1,EN', // nom manquant
      'FILLEUL,Tech Already In DB,690100099,DS,Niv 1,FR', // déjà en base -> ignoré par défaut
      'FILLEUL,Tech Valid Filleul,690100004,IA,Niv 1,EN',
    ].join('\n');

    const parsed = parseCsvBuffer(new TextEncoder().encode(csv));
    const existingByPhone = new Map([
      ['+237690100099', { id: 'existing-id', role: 'FILLEUL' as const, full_name: 'Tech Already In DB' }],
    ]);

    const report = validateCsvRows({
      rows: parsed.rows,
      mapping: {
        role: 'role',
        full_name: 'full_name',
        phone: 'phone',
        filiere: 'filiere',
        niveau: 'niveau',
        langue: 'langue',
      },
      existingByPhone,
      updateExisting: false,
    });

    expect(report.totalRows).toBe(6);
    expect(report.validRows).toHaveLength(2);
    expect(report.skippedRows).toHaveLength(1);
    expect(report.rejectedRowNumbers).toHaveLength(3);
    expect(report.duplicatePhonesInFile).toEqual(['+237690100001']);
    expect(report.existingPhonesInDb).toEqual(['+237690100099']);
  });

  it('génère un export CSV UTF-8 BOM valide avec neutralisation des formules dangereuses', () => {
    const sample: Participant = {
      id: 'id-1',
      external_ref: 'REF-1',
      full_name: '=CMD|Test',
      normalized_name: 'cmd test',
      phone: '+237 690 00 00 01',
      normalized_phone: '+237690000001',
      role: 'FILLEUL',
      filiere: 'GL',
      niveau: 'Niveau 1',
      langue: 'FR',
      sexe: 'M',
      formation: 'FI1',
      salle: 'A1',
      notes: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const csv = generateParticipantsCsv([
      { participant: sample, parrainName: 'Tech Parrain', parrainPhone: '+237 699 00 00 01' },
    ]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain("'=CMD|Test");
    expect(csv).toContain('+237 690 00 00 01');
    expect(csv).toContain('Tech Parrain');
  });
});
