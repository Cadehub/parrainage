import type {
  AssignmentMatchingStatus,
  ParticipantLangue,
  ParticipantSexe,
} from '@/types/database';
import {
  parseCsvBuffer,
  parseSexeValue,
  suggestColumnMapping,
} from '@/lib/csv-engine';
import {
  extractPhoneCandidates,
  isUsableHumanName,
  normalizeName,
} from '@/lib/normalization';

/**
 * Moteur officiel de rapprochement des 6 fichiers CSV de référence :
 * - Catégorie A (Attributions de référence) : `filleul-parrain-2.csv`, `filleul-parrain-3.csv`
 * - Catégorie B (Listes globales d'étudiants) : `LISTE GLOBAL GI1.csv`, `GI2.csv`, `GRT1.csv`, `GRT2.csv`
 *
 * Respecte strictement les règles métier :
 * 1. Ne refait jamais la répartition, n'invente jamais un nom, un numéro ou une filière.
 * 2. Normalise les numéros pour le rapprochement tout en conservant la valeur originale (`phone_raw`).
 * 3. Correspondance unique -> récupère les informations du parrain (sauf nom corrompu type "???", conservé à null).
 * 4. Plusieurs étudiants distincts partageant le même numéro -> signale comme `AMBIGUOUS_PHONE` sans fusionner ni trancher arbitrairement.
 * 5. Aucune correspondance -> conserve l'attribution avec `UNMATCHED_PHONE` et le numéro original du parrain.
 */

export interface GlobalStudentRecord {
  sourceFile: string;
  rowNumber: number;
  full_name: string | null;
  normalized_name: string | null;
  phone_raw: string | null;
  phone_display: string | null;
  primary_normalized_phone: string | null;
  all_normalized_phones: string[];
  filiere: string | null;
  niveau: string | null;
  sexe: ParticipantSexe | null;
  langue: ParticipantLangue | null;
  formation: string | null;
  salle: string | null;
  has_corrupted_name: boolean;
  has_scientific_phone: boolean;
}

export interface ReconciledParrainCandidate {
  key: string;
  full_name: string | null;
  normalized_name: string | null;
  phone_raw: string | null;
  phone_display: string | null;
  normalized_phone: string | null;
  secondary_normalized_phones: string[];
  filiere: string | null;
  niveau: string | null;
  sexe: ParticipantSexe | null;
  langue: ParticipantLangue | null;
  formation: string | null;
  salle: string | null;
  source_file: string;
}

export interface ReconciledFilleulAttribution {
  sourceFile: string;
  rowNumber: number;
  filleul: {
    full_name: string | null;
    normalized_name: string | null;
    phone_raw: string | null;
    phone_display: string | null;
    normalized_phone: string | null;
    secondary_normalized_phones: string[];
    filiere: string | null;
    niveau: string | null;
    langue: ParticipantLangue | null;
    sexe: ParticipantSexe | null;
    formation: string | null;
    salle: string | null;
  };
  parrain_phone_raw: string | null;
  parrain_phone_normalized: string | null;
  has_initial_assignment: boolean;
  matching_status: AssignmentMatchingStatus | 'NO_PARRAIN_IN_FILE';
  matched_parrain: ReconciledParrainCandidate | null;
  ambiguous_candidates: ReconciledParrainCandidate[];
  matching_notes: string | null;
}

export interface ReconciliationSummaryReport {
  globalRecordsCount: number;
  distinctParrainProfiles: ReconciledParrainCandidate[];
  attributions: ReconciledFilleulAttribution[];
  stats: {
    totalFilleulRows: number;
    withParrainPhone: number;
    withoutParrainPhone: number;
    matchedUniqueWithName: number;
    matchedUniqueWithoutUsableName: number;
    ambiguousMatches: number;
    unmatchedParrainPhones: number;
    filleulsMissingPhone: number;
  };
}

function parseOptionalLangue(raw: string | undefined): ParticipantLangue | null {
  const norm = normalizeName(raw ?? '');
  if (!norm) return null;
  if (['anglais', 'english', 'en', 'eng', 'anglophone'].includes(norm)) return 'EN';
  if (['francais', 'french', 'fr', 'fra', 'francophone'].includes(norm)) return 'FR';
  return null;
}

function cleanOptionalText(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /^\?{2,}/.test(trimmed)) return null;
  return trimmed;
}

export function parseGlobalStudentCsv(
  fileName: string,
  buffer: Uint8Array
): GlobalStudentRecord[] {
  const parsed = parseCsvBuffer(buffer);
  const mapping = suggestColumnMapping(parsed.headers);
  const records: GlobalStudentRecord[] = [];

  parsed.rows.forEach((row, idx) => {
    const get = (col: string | null | undefined) => (col ? (row[col] ?? '').trim() : '');
    const rawName = get(mapping.full_name);
    const rawPhone = get(mapping.phone);
    const filiere = cleanOptionalText(get(mapping.filiere));
    const niveau = cleanOptionalText(get(mapping.niveau));
    const sexe = parseSexeValue(get(mapping.sexe));
    const langue = parseOptionalLangue(get(mapping.langue));
    const formation = cleanOptionalText(get(mapping.formation));
    const salle = cleanOptionalText(get(mapping.salle));

    if (!rawName && !rawPhone) return;

    const usableName = isUsableHumanName(rawName) ? rawName.trim() : null;
    const phones = extractPhoneCandidates(rawPhone);

    records.push({
      sourceFile: fileName,
      rowNumber: idx + 2,
      full_name: usableName,
      normalized_name: usableName ? normalizeName(usableName) : null,
      phone_raw: phones.rawTrimmed,
      phone_display: phones.isScientificNotation ? null : phones.primaryDisplay,
      primary_normalized_phone: phones.primaryNormalized,
      all_normalized_phones: phones.allNormalized,
      filiere,
      niveau,
      sexe,
      langue,
      formation,
      salle,
      has_corrupted_name: Boolean(rawName) && !usableName,
      has_scientific_phone: phones.isScientificNotation,
    });
  });

  return records;
}

/**
 * Rapproche les fichiers officiels d'attribution (Catégorie A) avec les listes globales (Catégorie B)
 * sans jamais inventer d'information ni fusionner arbitrairement deux étudiants distincts.
 */
export function reconcileReferenceCsvFiles(params: {
  attributionFiles: Array<{ fileName: string; buffer: Uint8Array; defaultNiveau?: string | null }>;
  globalFiles: Array<{ fileName: string; buffer: Uint8Array; isSeniorList?: boolean }>;
}): ReconciliationSummaryReport {
  const allGlobalRecords: Array<GlobalStudentRecord & { isSeniorList: boolean }> = [];

  for (const gf of params.globalFiles) {
    const isSenior =
      gf.isSeniorList ?? (/2\.csv$/i.test(gf.fileName) || /GI2|GRT2/i.test(gf.fileName));
    const parsedRecords = parseGlobalStudentCsv(gf.fileName, gf.buffer);
    for (const rec of parsedRecords) {
      allGlobalRecords.push({ ...rec, isSeniorList: isSenior });
    }
  }

  // Indexe les candidats parrains (listes Niveau 2 prioritaires) par numéro normalisé
  // Déduplique UNIQUEMENT les doublons exacts de la même personne (même nom normalisé + même sexe),
  // mais conserve séparément deux étudiants distincts partageant un même numéro !
  const seniorByPhone = new Map<string, ReconciledParrainCandidate[]>();
  const juniorByPhone = new Map<string, GlobalStudentRecord[]>();
  const juniorByNameAndFiliere = new Map<string, GlobalStudentRecord[]>();
  const distinctParrainsByKey = new Map<string, ReconciledParrainCandidate>();

  for (const rec of allGlobalRecords) {
    if (rec.isSeniorList) {
      const personIdentity = rec.normalized_name
        ? `${rec.normalized_name}|${rec.sexe ?? ''}`
        : `noname|${rec.primary_normalized_phone ?? rec.phone_raw ?? rec.rowNumber}`;

      let candidate = distinctParrainsByKey.get(personIdentity);
      if (!candidate) {
        candidate = {
          key: personIdentity,
          full_name: rec.full_name,
          normalized_name: rec.normalized_name,
          phone_raw: rec.phone_raw,
          phone_display: rec.phone_display,
          normalized_phone: rec.primary_normalized_phone,
          secondary_normalized_phones: rec.all_normalized_phones.slice(1),
          filiere: rec.filiere,
          niveau: rec.niveau,
          sexe: rec.sexe,
          langue: rec.langue,
          formation: rec.formation,
          salle: rec.salle,
          source_file: rec.sourceFile,
        };
        distinctParrainsByKey.set(personIdentity, candidate);
      } else {
        // Complète uniquement un champ vide si la même personne apparaît dans GI2 et GRT2 (ex: Mekong Emmanuel Pharel)
        if (!candidate.filiere && rec.filiere) candidate.filiere = rec.filiere;
        if (!candidate.salle && rec.salle) candidate.salle = rec.salle;
      }

      for (const normPhone of rec.all_normalized_phones) {
        const list = seniorByPhone.get(normPhone) ?? [];
        if (!list.some((existing) => existing.key === candidate!.key)) {
          list.push(candidate);
          seniorByPhone.set(normPhone, list);
        }
      }
    } else {
      for (const normPhone of rec.all_normalized_phones) {
        const list = juniorByPhone.get(normPhone) ?? [];
        list.push(rec);
        juniorByPhone.set(normPhone, list);
      }
      if (rec.normalized_name) {
        const key = `${rec.normalized_name}|${(rec.filiere ?? '').toUpperCase()}`;
        const list = juniorByNameAndFiliere.get(key) ?? [];
        list.push(rec);
        juniorByNameAndFiliere.set(key, list);
      }
    }
  }

  const attributions: ReconciledFilleulAttribution[] = [];
  let withParrainPhone = 0;
  let withoutParrainPhone = 0;
  let matchedUniqueWithName = 0;
  let matchedUniqueWithoutUsableName = 0;
  let ambiguousMatches = 0;
  let unmatchedParrainPhones = 0;
  let filleulsMissingPhone = 0;

  for (const af of params.attributionFiles) {
    const parsed = parseCsvBuffer(af.buffer);
    const mapping = suggestColumnMapping(parsed.headers);

    // Détecte formation/niveau implicites depuis la bannière officielle si présente (ex: "LISTE DE LA FILIERE GI1 FA 2026/2027")
    const bannerText = (parsed.bannerLines ?? []).join(' ');
    const bannerNiveau = af.defaultNiveau ?? (/\b(GI|GRT)\s*1\b/i.test(bannerText) ? '1' : null);

    parsed.rows.forEach((row, idx) => {
      const get = (col: string | null | undefined) => (col ? (row[col] ?? '').trim() : '');
      const rawFilleulName = get(mapping.full_name);
      const rawFilleulPhone = get(mapping.phone);
      const rawFiliere = cleanOptionalText(get(mapping.filiere));
      const rawParrainPhone = get(mapping.parrain_ref);

      if (!rawFilleulName && !rawFilleulPhone && !rawParrainPhone) return;

      const filleulName = isUsableHumanName(rawFilleulName) ? rawFilleulName.trim() : null;
      const filleulNormName = filleulName ? normalizeName(filleulName) : null;
      const filleulPhones = extractPhoneCandidates(rawFilleulPhone);

      if (!filleulPhones.rawTrimmed) {
        filleulsMissingPhone++;
      }

      // Enrichissement facultatif et non-ambigu du filleul depuis LISTE GLOBAL GI1 / GRT1 (salle, langue, sexe, formation)
      let enrichedJunior: GlobalStudentRecord | null = null;
      if (filleulPhones.primaryNormalized) {
        const byPhone = juniorByPhone.get(filleulPhones.primaryNormalized) ?? [];
        if (byPhone.length === 1) {
          enrichedJunior = byPhone[0]!;
        } else if (byPhone.length > 1 && filleulNormName) {
          const exactByName = byPhone.filter((r) => r.normalized_name === filleulNormName);
          if (exactByName.length === 1) enrichedJunior = exactByName[0]!;
        }
      } else if (filleulNormName && rawFiliere) {
        const byName =
          juniorByNameAndFiliere.get(`${filleulNormName}|${rawFiliere.toUpperCase()}`) ?? [];
        if (byName.length === 1) enrichedJunior = byName[0]!;
      }

      const parrainPhones = extractPhoneCandidates(rawParrainPhone);
      if (!parrainPhones.rawTrimmed) {
        withoutParrainPhone++;
        attributions.push({
          sourceFile: af.fileName,
          rowNumber: idx + 2,
          filleul: {
            full_name: filleulName,
            normalized_name: filleulNormName,
            phone_raw: filleulPhones.rawTrimmed,
            phone_display: filleulPhones.isScientificNotation ? null : filleulPhones.primaryDisplay,
            normalized_phone: filleulPhones.primaryNormalized,
            secondary_normalized_phones: filleulPhones.secondaryNormalized,
            filiere: rawFiliere ?? enrichedJunior?.filiere ?? null,
            niveau: cleanOptionalText(get(mapping.niveau)) ?? enrichedJunior?.niveau ?? bannerNiveau,
            langue: parseOptionalLangue(get(mapping.langue)) ?? enrichedJunior?.langue ?? null,
            sexe: parseSexeValue(get(mapping.sexe)) ?? enrichedJunior?.sexe ?? null,
            formation: cleanOptionalText(get(mapping.formation)) ?? enrichedJunior?.formation ?? null,
            salle: cleanOptionalText(get(mapping.salle)) ?? enrichedJunior?.salle ?? null,
          },
          parrain_phone_raw: null,
          parrain_phone_normalized: null,
          has_initial_assignment: false,
          matching_status: 'NO_PARRAIN_IN_FILE',
          matched_parrain: null,
          ambiguous_candidates: [],
          matching_notes: null,
        });
        return;
      }

      withParrainPhone++;
      const matchedMap = new Map<string, ReconciledParrainCandidate>();
      for (const normP of parrainPhones.allNormalized) {
        for (const cand of seniorByPhone.get(normP) ?? []) {
          matchedMap.set(cand.key, cand);
        }
      }

      const candidates = Array.from(matchedMap.values());
      let matchingStatus: AssignmentMatchingStatus = 'UNMATCHED_PHONE';
      let matchedParrain: ReconciledParrainCandidate | null = null;
      let matchingNotes: string | null = null;

      if (candidates.length === 1) {
        matchingStatus = 'MATCHED';
        matchedParrain = candidates[0]!;
        if (matchedParrain.full_name) {
          matchedUniqueWithName++;
        } else {
          matchedUniqueWithoutUsableName++;
          matchingNotes = 'Correspondance trouvée dans la liste globale, mais le nom du parrain y est illisible ou absent.';
        }
      } else if (candidates.length > 1) {
        matchingStatus = 'AMBIGUOUS_PHONE';
        ambiguousMatches++;
        const namesList = candidates
          .map((c) => `${c.full_name ?? 'Sans nom'} (${c.filiere ?? '?'})`)
          .join(' / ');
        matchingNotes = `Numéro partagé par plusieurs étudiants dans les listes globales : ${namesList}`;
      } else {
        matchingStatus = 'UNMATCHED_PHONE';
        unmatchedParrainPhones++;
        matchingNotes = 'Numéro présent dans le fichier officiel d’attribution mais absent des listes globales Niveau 2.';
      }

      attributions.push({
        sourceFile: af.fileName,
        rowNumber: idx + 2,
        filleul: {
          full_name: filleulName,
          normalized_name: filleulNormName,
          phone_raw: filleulPhones.rawTrimmed,
          phone_display: filleulPhones.isScientificNotation ? null : filleulPhones.primaryDisplay,
          normalized_phone: filleulPhones.primaryNormalized,
          secondary_normalized_phones: filleulPhones.secondaryNormalized,
          filiere: rawFiliere ?? enrichedJunior?.filiere ?? null,
          niveau: cleanOptionalText(get(mapping.niveau)) ?? enrichedJunior?.niveau ?? bannerNiveau,
          langue: parseOptionalLangue(get(mapping.langue)) ?? enrichedJunior?.langue ?? null,
          sexe: parseSexeValue(get(mapping.sexe)) ?? enrichedJunior?.sexe ?? null,
          formation: cleanOptionalText(get(mapping.formation)) ?? enrichedJunior?.formation ?? null,
          salle: cleanOptionalText(get(mapping.salle)) ?? enrichedJunior?.salle ?? null,
        },
        parrain_phone_raw: parrainPhones.rawTrimmed,
        parrain_phone_normalized: parrainPhones.primaryNormalized,
        has_initial_assignment: true,
        matching_status: matchingStatus,
        matched_parrain: matchedParrain,
        ambiguous_candidates: candidates.length > 1 ? candidates : [],
        matching_notes: matchingNotes,
      });
    });
  }

  return {
    globalRecordsCount: allGlobalRecords.length,
    distinctParrainProfiles: Array.from(distinctParrainsByKey.values()),
    attributions,
    stats: {
      totalFilleulRows: attributions.length,
      withParrainPhone,
      withoutParrainPhone,
      matchedUniqueWithName,
      matchedUniqueWithoutUsableName,
      ambiguousMatches,
      unmatchedParrainPhones,
      filleulsMissingPhone,
    },
  };
}
