import { describe, expect, it } from 'vitest';
import { parseCsvBuffer, suggestColumnMapping } from '@/lib/csv-engine';
import {
  extractPhoneCandidates,
  formatParrainIdentifier,
  isScientificNotationPhone,
  isUsableHumanName,
} from '@/lib/normalization';
import { reconcileReferenceCsvFiles } from '@/lib/reconciliation';
import {
  participantCreateSchema,
  participantUpdateSchema,
  reassignSchema,
} from '@/lib/validation';

describe('Normalisation des numéros réels, noms incomplets et identifiant parrain', () => {
  it('extrait proprement les numéros multiples séparés par / tout en conservant phone_raw', () => {
    const multi1 = extractPhoneCandidates('6 94 99 86 36 /6 20 18 79 20');
    expect(multi1.rawTrimmed).toBe('6 94 99 86 36 /6 20 18 79 20');
    expect(multi1.primaryNormalized).toBe('+237694998636');
    expect(multi1.secondaryNormalized).toEqual(['+237620187920']);
    expect(multi1.allNormalized).toEqual(['+237694998636', '+237620187920']);

    const multi2 = extractPhoneCandidates('671104689/682278361');
    expect(multi2.primaryNormalized).toBe('+237671104689');
    expect(multi2.secondaryNormalized).toEqual(['+237682278361']);
  });

  it('détecte et rejette les notations scientifiques Excel tronquées', () => {
    expect(isScientificNotationPhone('2,37677E+11')).toBe(true);
    expect(isScientificNotationPhone('2.37694E+11')).toBe(true);
    const extracted = extractPhoneCandidates('2,37677E+11');
    expect(extracted.isScientificNotation).toBe(true);
    expect(extracted.allNormalized).toEqual([]);
  });

  it('rejette les noms corrompus ou fictifs ("???", "Inconnu", "Nom non renseigné", "null")', () => {
    expect(isUsableHumanName('?????????? ????????')).toBe(false);
    expect(isUsableHumanName('Inconnu')).toBe(false);
    expect(isUsableHumanName('Nom non renseigné')).toBe(false);
    expect(isUsableHumanName('null')).toBe(false);
    expect(isUsableHumanName('undefined')).toBe(false);
    expect(isUsableHumanName('KAMGA FRANÇOISE')).toBe(true);
  });

  it('formate strictement le parrain selon Cas 1 (nom disponible) vs Cas 2 (Parrain : <numéro>)', () => {
    const case1 = formatParrainIdentifier(
      { full_name: 'Ngo Bell Claire', phone: '+237 699 12 34 56' },
      '699123456',
      'FR'
    );
    expect(case1.hasName).toBe(true);
    expect(case1.displayTitle).toBe('Ngo Bell Claire');

    const case2Unmatched = formatParrainIdentifier(null, '699123456', 'FR');
    expect(case2Unmatched.hasName).toBe(false);
    expect(case2Unmatched.displayTitle).toBe('Parrain : 699123456');

    const case2En = formatParrainIdentifier(
      { full_name: '?????????? ????????', phone: null, phone_raw: '689303431' },
      '689303431',
      'EN'
    );
    expect(case2En.hasName).toBe(false);
    expect(case2En.displayTitle).toBe('Mentor : 689303431');
  });
});

describe('Décodage CSV réel (CP850, bannières de titre et colonnes vides Excel)', () => {
  it('décode correctement les accents CP850/IBM850 (0x82=é, 0x8A=è, 0x87=ç) sans mojibake', () => {
    // "NOMS ET PRENOMS;CONTACT;FILIERE\nHélène François;699112233;Génie Informatique" en CP850
    // é = 0x82, è = 0x8A, ç = 0x87
    const header = Buffer.from('NOMS ET PRENOMS;CONTACT;FILIERE\r\n', 'ascii');
    const rowBytes = Buffer.from([
      0x48, 0x82, 0x6c, 0x8a, 0x6e, 0x65, 0x20, // Hélène
      0x46, 0x72, 0x61, 0x6e, 0x87, 0x6f, 0x69, 0x73, // François
      0x3b, // ;
      ...Buffer.from('699112233;G', 'ascii'),
      0x82, // é
      ...Buffer.from('nie Informatique\r\n', 'ascii'),
    ]);
    const cp850Buffer = new Uint8Array(Buffer.concat([header, rowBytes]));

    const parsed = parseCsvBuffer(cp850Buffer);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.['NOMS ET PRENOMS']).toBe('Hélène François');
    expect(parsed.rows[0]?.['FILIERE']).toBe('Génie Informatique');
  });

  it('ignore la bannière de section L1 et élague des milliers de points-virgules vides en fin de ligne', () => {
    const trailingSemicolons = ';'.repeat(500);
    const csvText = [
      `LISTE DE LA FILIERE GI1 FA 2026/2027${trailingSemicolons}`,
      trailingSemicolons,
      `NOMS ET PRENOMS ;CONTACT;FILIERE;parrains${trailingSemicolons}`,
      `ATANGANA JEAN;670112233;GI1;699123456${trailingSemicolons}`,
    ].join('\r\n');

    const parsed = parseCsvBuffer(new TextEncoder().encode(csvText));
    expect(parsed.headers).toEqual(['NOMS ET PRENOMS', 'CONTACT', 'FILIERE', 'parrains']);
    expect(parsed.rows).toHaveLength(1);
    const mapping = suggestColumnMapping(parsed.headers);
    expect(mapping.full_name).toBe('NOMS ET PRENOMS');
    expect(mapping.phone).toBe('CONTACT');
    expect(mapping.filiere).toBe('FILIERE');
    expect(mapping.parrain_ref).toBe('parrains');
  });
});

describe('Moteur de rapprochement des 6 fichiers CSV officiels (Catégorie A & B)', () => {
  it('gère correspondance unique, nom corrompu ???, numéro ambigu partagé, numéro absent des listes et filleul sans contact', () => {
    const enc = new TextEncoder();

    const globalGi2 = enc.encode(
      [
        'NOMS ET PRENOMS;CONTACT;FILIERE;SEXE',
        'MBARGA PAUL;6 90 11 22 33;GI2;M',
        '?????????? ????????;689303431;GI2;M',
        'ETUDIANT ALPHA;658102921;GI2;M',
        'ETUDIANT BETA;+237 658 10 29 21;GI2;F',
      ].join('\n')
    );

    const globalGi1 = enc.encode(
      [
        'NOMS ET PRENOMS;CONTACT;FILIERE;SEXE',
        'FILLEUL UN;677000001;GI1;F',
      ].join('\n')
    );

    const attributionCsv = enc.encode(
      [
        'LISTE DE LA FILIERE GI1 FA 2026/2027;;;;',
        ';;;;',
        'NOMS ET PRENOMS ;CONTACT;FILIERE;parrains',
        // 1. Correspondance unique normale (avec normalisation espaces/+237)
        'FILLEUL UN;677000001;GI1;+237 690-11-22-33',
        // 2. Correspondance unique sur nom corrompu "???" -> nom parrain reste null
        'FILLEUL DEUX;;GI1;689303431',
        // 3. Numéro partagé par deux étudiants distincts -> AMBIGUOUS_PHONE sans fusion
        'FILLEUL TROIS;677000003;GI1;658 10 29 21',
        // 4. Numéro absent des listes globales -> UNMATCHED_PHONE conservant parrain_phone_raw
        'FILLEUL QUATRE;677000004;GI1;699123456',
        // 5. Filleul sans numéro de parrain dans le fichier
        'HIOL FELICIEN KELMAN;677000005;GI1;',
      ].join('\n')
    );

    const report = reconcileReferenceCsvFiles({
      attributionFiles: [{ fileName: 'filleul-parrain-2.csv', buffer: attributionCsv }],
      globalFiles: [
        { fileName: 'LISTE GLOBAL GI1.csv', buffer: globalGi1 },
        { fileName: 'LISTE GLOBAL GI2.csv', buffer: globalGi2 },
      ],
    });

    expect(report.stats.totalFilleulRows).toBe(5);
    expect(report.stats.withParrainPhone).toBe(4);
    expect(report.stats.withoutParrainPhone).toBe(1);
    expect(report.stats.matchedUniqueWithName).toBe(1);
    expect(report.stats.matchedUniqueWithoutUsableName).toBe(1);
    expect(report.stats.ambiguousMatches).toBe(1);
    expect(report.stats.unmatchedParrainPhones).toBe(1);
    expect(report.stats.filleulsMissingPhone).toBe(1);

    // 1. MATCHED avec nom
    const a1 = report.attributions[0]!;
    expect(a1.matching_status).toBe('MATCHED');
    expect(a1.matched_parrain?.full_name).toBe('MBARGA PAUL');
    expect(a1.parrain_phone_raw).toBe('+237 690-11-22-33');
    expect(a1.filleul.sexe).toBe('F'); // Enrichi depuis LISTE GLOBAL GI1

    // 2. MATCHED sur nom corrompu -> full_name reste strictement null, filleul sans numéro conservé
    const a2 = report.attributions[1]!;
    expect(a2.matching_status).toBe('MATCHED');
    expect(a2.matched_parrain?.full_name).toBeNull();
    expect(a2.filleul.phone_raw).toBeNull();
    expect(a2.has_initial_assignment).toBe(true);

    // 3. AMBIGUOUS_PHONE -> les 2 étudiants distincts sont préservés sans fusion
    const a3 = report.attributions[2]!;
    expect(a3.matching_status).toBe('AMBIGUOUS_PHONE');
    expect(a3.matched_parrain).toBeNull();
    expect(a3.ambiguous_candidates).toHaveLength(2);
    expect(a3.ambiguous_candidates.map((c) => c.full_name)).toEqual([
      'ETUDIANT ALPHA',
      'ETUDIANT BETA',
    ]);

    // 4. UNMATCHED_PHONE -> conserve parrain_phone_raw intact
    const a4 = report.attributions[3]!;
    expect(a4.matching_status).toBe('UNMATCHED_PHONE');
    expect(a4.matched_parrain).toBeNull();
    expect(a4.parrain_phone_raw).toBe('699123456');
    expect(a4.parrain_phone_normalized).toBe('+237699123456');

    // 5. NO_PARRAIN_IN_FILE -> profil filleul conservé sans attribution inventée
    const a5 = report.attributions[4]!;
    expect(a5.has_initial_assignment).toBe(false);
    expect(a5.matching_status).toBe('NO_PARRAIN_IN_FILE');
  });
});

describe('Validation des profils incomplets et réaffectations avec motif', () => {
  it('autorise un filleul sans téléphone, un parrain sans nom et une filière vide, mais refuse un profil totalement vide', () => {
    const filleulWithoutPhone = participantCreateSchema.safeParse({
      full_name: 'ATANGANA MARIE',
      phone: '',
      role: 'FILLEUL',
      filiere: '',
      niveau: 'GI1',
    });
    expect(filleulWithoutPhone.success).toBe(true);
    if (filleulWithoutPhone.success) {
      expect(filleulWithoutPhone.data.phone).toBeNull();
      expect(filleulWithoutPhone.data.filiere).toBeNull();
    }

    const parrainWithoutName = participantCreateSchema.safeParse({
      full_name: null,
      phone: '699123456',
      role: 'PARRAIN',
    });
    expect(parrainWithoutName.success).toBe(true);
    if (parrainWithoutName.success) {
      expect(parrainWithoutName.data.full_name).toBeNull();
      expect(parrainWithoutName.data.phone).toBe('699123456');
    }

    const completelyEmpty = participantCreateSchema.safeParse({
      full_name: '',
      phone: '',
      role: 'PARRAIN',
    });
    expect(completelyEmpty.success).toBe(false);

    const fakePlaceholderName = participantUpdateSchema.safeParse({
      full_name: 'Inconnu',
    });
    expect(fakePlaceholderName.success).toBe(false);
  });

  it('autorise une réaffectation soit vers un parrain_id identifié, soit vers un numéro brut avec motif', () => {
    const byId = reassignSchema.safeParse({
      filleul_id: '550e8400-e29b-41d4-a716-446655440000',
      parrain_id: '550e8400-e29b-41d4-a716-446655440001',
      reason: 'Correction suite à homonymie vérifiée au secrétariat',
    });
    expect(byId.success).toBe(true);

    const byRawPhone = reassignSchema.safeParse({
      filleul_id: '550e8400-e29b-41d4-a716-446655440000',
      parrain_id: null,
      parrain_phone_raw: '699123456',
      reason: 'Attribution officielle issue du fichier GI1',
    });
    expect(byRawPhone.success).toBe(true);

    const missingBoth = reassignSchema.safeParse({
      filleul_id: '550e8400-e29b-41d4-a716-446655440000',
      reason: 'Test invalide',
    });
    expect(missingBoth.success).toBe(false);
  });
});
