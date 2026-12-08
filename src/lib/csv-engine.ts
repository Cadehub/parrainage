import type {
  ImportRowIssue,
  Participant,
  ParticipantLangue,
  ParticipantRole,
  ParticipantSexe,
} from '@/types/database';
import type { CsvColumnMapping } from '@/lib/validation';
import { normalizeName, normalizePhone } from '@/lib/normalization';

export interface ParsedCsvDocument {
  encoding: 'utf-8' | 'utf-8-bom' | 'windows-1252';
  delimiter: ',' | ';' | '\t';
  headers: string[];
  rows: Record<string, string>[];
  totalRows: number;
}

export interface ValidatedParticipantRow {
  rowNumber: number;
  external_ref: string | null;
  full_name: string;
  normalized_name: string;
  phone: string;
  normalized_phone: string;
  role: ParticipantRole;
  filiere: string;
  niveau: string;
  langue: ParticipantLangue;
  sexe: ParticipantSexe | null;
  formation: string | null;
  salle: string | null;
  parrain_ref: string | null;
  existsInDb: boolean;
  existingParticipantId?: string;
}

export interface CsvValidationReport {
  totalRows: number;
  validRows: ValidatedParticipantRow[];
  skippedRows: ValidatedParticipantRow[];
  rejectedRowNumbers: number[];
  issues: ImportRowIssue[];
  duplicatePhonesInFile: string[];
  existingPhonesInDb: string[];
  previewRows: Array<{
    rowNumber: number;
    status: 'valid' | 'duplicate_db' | 'error';
    data: Partial<ValidatedParticipantRow>;
    errors: string[];
  }>;
}

/**
 * Décode un buffer CSV en détectant UTF-8 BOM, UTF-8 strict ou Windows-1252 (Excel FR).
 */
export function decodeCsvBuffer(buffer: Uint8Array): {
  text: string;
  encoding: 'utf-8' | 'utf-8-bom' | 'windows-1252';
} {
  // Vérifie UTF-8 BOM (EF BB BF)
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    const decoder = new TextDecoder('utf-8', { fatal: false });
    return {
      text: decoder.decode(buffer.subarray(3)),
      encoding: 'utf-8-bom',
    };
  }

  // Tente UTF-8 strict
  try {
    const strictUtf8 = new TextDecoder('utf-8', { fatal: true });
    return {
      text: strictUtf8.decode(buffer),
      encoding: 'utf-8',
    };
  } catch {
    // Repli vers Windows-1252 (encodage Excel courant en francophonie)
    const win1252 = new TextDecoder('windows-1252', { fatal: false });
    return {
      text: win1252.decode(buffer),
      encoding: 'windows-1252',
    };
  }
}

/**
 * Détecte automatiquement le séparateur dominant (virgule, point-virgule ou tabulation).
 */
export function detectCsvDelimiter(text: string): ',' | ';' | '\t' {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim().length > 0) ?? '';
  const candidates: Array<',' | ';' | '\t'> = [';', ',', '\t'];

  let best: ',' | ';' | '\t' = ',';
  let bestCount = -1;

  for (const delim of candidates) {
    let inQuotes = false;
    let count = 0;
    for (let i = 0; i < firstLine.length; i++) {
      const ch = firstLine[i];
      if (ch === '"') inQuotes = !inQuotes;
      else if (!inQuotes && ch === delim) count++;
    }
    if (count > bestCount) {
      bestCount = count;
      best = delim;
    }
  }

  return bestCount > 0 ? best : ',';
}

/**
 * Parseur RFC-4180 complet supportant les champs entre guillemets, guillemets doublés et sauts de ligne.
 */
export function parseCsvText(
  text: string,
  forcedDelimiter?: ',' | ';' | '\t'
): Omit<ParsedCsvDocument, 'encoding'> {
  const delimiter = forcedDelimiter ?? detectCsvDelimiter(text);
  const rawRows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        currentRow.push(currentField.trim());
        currentField = '';
      } else if (ch === '\r' && next === '\n') {
        currentRow.push(currentField.trim());
        rawRows.push(currentRow);
        currentRow = [];
        currentField = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        currentRow.push(currentField.trim());
        rawRows.push(currentRow);
        currentRow = [];
        currentField = '';
      } else {
        currentField += ch;
      }
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    rawRows.push(currentRow);
  }

  const nonEmptyRows = rawRows.filter((r) => r.some((cell) => cell.trim() !== ''));
  if (nonEmptyRows.length === 0) {
    return { delimiter, headers: [], rows: [], totalRows: 0 };
  }

  const rawHeaders = nonEmptyRows[0] ?? [];
  const headers = rawHeaders.map((h, idx) => (h.trim() ? h.trim() : `colonne_${idx + 1}`));
  const dataRows = nonEmptyRows.slice(1).map((cols) => {
    const obj: Record<string, string> = {};
    headers.forEach((header, idx) => {
      obj[header] = (cols[idx] ?? '').trim();
    });
    return obj;
  });

  return {
    delimiter,
    headers,
    rows: dataRows,
    totalRows: dataRows.length,
  };
}

export function parseCsvBuffer(
  buffer: Uint8Array,
  forcedDelimiter?: ',' | ';' | '\t'
): ParsedCsvDocument {
  const { text, encoding } = decodeCsvBuffer(buffer);
  const parsed = parseCsvText(text, forcedDelimiter);
  return { encoding, ...parsed };
}

/**
 * Suggère automatiquement un mappage de colonnes flexible à partir des en-têtes détectés.
 */
export function suggestColumnMapping(headers: string[]): Partial<CsvColumnMapping> {
  const findMatch = (patterns: RegExp[]): string | undefined =>
    headers.find((h) => patterns.some((p) => p.test(normalizeName(h))));

  return {
    role: findMatch([/^role$/, /^type$/, /^statut$/, /^profil$/, /parrain.*filleul/, /categorie/]) ?? null,
    full_name: findMatch([/nom.*complet/, /full.*name/, /^noms?$/, /^etudiant$/, /^participant$/, /^name$/]),
    phone: findMatch([/telephone/, /^tel$/, /whatsapp/, /phone/, /contact/, /numero/, /mobile/]),
    filiere: findMatch([/filiere/, /specialite/, /parcours/, /option/, /track/, /major/]),
    niveau: findMatch([/niveau/, /level/, /annee/, /classe/, /^niv$/]),
    langue: findMatch([/langue/, /language/, /^lang$/]) ?? null,
    sexe: findMatch([/sexe/, /genre/, /gender/, /sex/]) ?? null,
    formation: findMatch([/formation/, /cycle/, /program/]) ?? null,
    salle: findMatch([/salle/, /room/, /amphi/, /groupe/]) ?? null,
    external_ref: findMatch([/matricule/, /^id$/, /reference/, /^ref$/, /code.*etudiant/, /external.*ref/]) ?? null,
    parrain_ref: findMatch([/parrain.*id/, /parrain.*ref/, /ref.*parrain/, /id.*parrain/, /matricule.*parrain/, /tel.*parrain/, /mentor.*id/]) ?? null,
  };
}

function parseRoleValue(raw: string | undefined, defaultRole?: ParticipantRole | null): ParticipantRole | null {
  const val = normalizeName(raw ?? '');
  if (!val) return defaultRole ?? null;
  if (['parrain', 'marraine', 'mentor', 'senior', 'p'].includes(val)) return 'PARRAIN';
  if (['filleul', 'filleule', 'mentee', 'junior', 'f'].includes(val)) return 'FILLEUL';
  return null;
}

function parseLangueValue(raw: string | undefined): ParticipantLangue {
  const val = normalizeName(raw ?? '');
  if (['en', 'eng', 'english', 'anglais', 'anglophone'].includes(val)) return 'EN';
  return 'FR';
}

function parseSexeValue(raw: string | undefined): ParticipantSexe | null {
  const val = normalizeName(raw ?? '');
  if (!val) return null;
  if (['f', 'feminin', 'femme', 'female', 'fille', 'marraine'].includes(val)) return 'F';
  if (['m', 'h', 'masculin', 'homme', 'male', 'garcon', 'parrain'].includes(val)) return 'M';
  return null;
}

/**
 * Valide un ensemble de lignes CSV sans rien écrire en base (mode prévisualisation/dry-run).
 * Détecte : champs obligatoires manquants, numéros invalides, doublons intra-fichier et conflits DB.
 */
export function validateCsvRows(params: {
  rows: Record<string, string>[];
  mapping: CsvColumnMapping;
  defaultRole?: ParticipantRole | null;
  existingByPhone?: Map<string, Pick<Participant, 'id' | 'role' | 'full_name'>>;
  existingByRef?: Map<string, Pick<Participant, 'id' | 'role' | 'full_name'>>;
  updateExisting?: boolean;
}): CsvValidationReport {
  const {
    rows,
    mapping,
    defaultRole = null,
    existingByPhone = new Map(),
    existingByRef = new Map(),
    updateExisting = false,
  } = params;

  const issues: ImportRowIssue[] = [];
  const validRows: ValidatedParticipantRow[] = [];
  const skippedRows: ValidatedParticipantRow[] = [];
  const rejectedRowNumbers: number[] = [];
  const seenPhones = new Set<string>();
  const seenRefs = new Set<string>();
  const duplicatePhonesInFile: string[] = [];
  const existingPhonesInDb: string[] = [];
  const previewRows: CsvValidationReport['previewRows'] = [];

  rows.forEach((rawRow, index) => {
    const rowNumber = index + 2; // +1 header, +1 1-based index
    const rowErrors: string[] = [];

    const get = (col: string | null | undefined) => (col ? (rawRow[col] ?? '').trim() : '');

    const fullName = get(mapping.full_name);
    const rawPhone = get(mapping.phone);
    const filiere = get(mapping.filiere);
    const niveau = get(mapping.niveau);
    const rawRole = get(mapping.role);
    const rawLangue = get(mapping.langue);
    const rawSexe = get(mapping.sexe);
    const formation = get(mapping.formation) || null;
    const salle = get(mapping.salle) || null;
    const externalRef = get(mapping.external_ref) || null;
    const parrainRef = get(mapping.parrain_ref) || null;

    if (!fullName || fullName.length < 2) {
      const msg = 'Nom complet obligatoire (minimum 2 caractères).';
      rowErrors.push(msg);
      issues.push({ rowNumber, severity: 'error', field: 'full_name', code: 'MISSING_NAME', message: msg });
    }

    const phoneResult = normalizePhone(rawPhone);
    if (!phoneResult.valid || !phoneResult.normalized || !phoneResult.display) {
      const msg = `Numéro invalide (${rawPhone || 'vide'}) : ${phoneResult.reason ?? 'format non reconnu'}.`;
      rowErrors.push(msg);
      issues.push({ rowNumber, severity: 'error', field: 'phone', code: 'INVALID_PHONE', message: msg });
    }

    const role = parseRoleValue(rawRole, defaultRole);
    if (!role) {
      const msg = `Rôle invalide ou manquant (${rawRole || 'vide'}). Valeurs attendues : PARRAIN ou FILLEUL.`;
      rowErrors.push(msg);
      issues.push({ rowNumber, severity: 'error', field: 'role', code: 'INVALID_ROLE', message: msg });
    }

    if (!filiere) {
      const msg = 'Filière obligatoire.';
      rowErrors.push(msg);
      issues.push({ rowNumber, severity: 'error', field: 'filiere', code: 'MISSING_FILIERE', message: msg });
    }

    if (!niveau) {
      const msg = 'Niveau obligatoire.';
      rowErrors.push(msg);
      issues.push({ rowNumber, severity: 'error', field: 'niveau', code: 'MISSING_NIVEAU', message: msg });
    }

    // Détection doublon intra-fichier par téléphone normalisé
    if (phoneResult.normalized) {
      if (seenPhones.has(phoneResult.normalized)) {
        const msg = `Doublon dans le fichier pour le téléphone ${phoneResult.display}.`;
        rowErrors.push(msg);
        duplicatePhonesInFile.push(phoneResult.normalized);
        issues.push({
          rowNumber,
          severity: 'error',
          field: 'phone',
          code: 'DUPLICATE_IN_FILE',
          message: msg,
        });
      } else {
        seenPhones.add(phoneResult.normalized);
      }
    }

    // Détection doublon intra-fichier par référence externe
    if (externalRef) {
      const refKey = externalRef.toLowerCase();
      if (seenRefs.has(refKey)) {
        const msg = `Doublon dans le fichier pour l'identifiant externe "${externalRef}".`;
        rowErrors.push(msg);
        issues.push({
          rowNumber,
          severity: 'error',
          field: 'external_ref',
          code: 'DUPLICATE_REF_IN_FILE',
          message: msg,
        });
      } else {
        seenRefs.add(refKey);
      }
    }

    if (rowErrors.length > 0) {
      rejectedRowNumbers.push(rowNumber);
      previewRows.push({
        rowNumber,
        status: 'error',
        data: { full_name: fullName, phone: rawPhone, filiere, niveau, role: role ?? undefined },
        errors: rowErrors,
      });
      return;
    }

    const existing =
      existingByPhone.get(phoneResult.normalized!) ??
      (externalRef ? existingByRef.get(externalRef.toLowerCase()) : undefined);

    const validated: ValidatedParticipantRow = {
      rowNumber,
      external_ref: externalRef,
      full_name: fullName,
      normalized_name: normalizeName(fullName),
      phone: phoneResult.display!,
      normalized_phone: phoneResult.normalized!,
      role: role!,
      filiere,
      niveau,
      langue: parseLangueValue(rawLangue),
      sexe: parseSexeValue(rawSexe),
      formation,
      salle,
      parrain_ref: parrainRef,
      existsInDb: Boolean(existing),
      existingParticipantId: existing?.id,
    };

    if (existing) {
      existingPhonesInDb.push(validated.normalized_phone);
      if (!updateExisting) {
        issues.push({
          rowNumber,
          severity: 'warning',
          field: 'phone',
          code: 'EXISTING_IN_DB_SKIPPED',
          message: `Participant déjà présent en base (${existing.full_name}) : ignoré sauf confirmation explicite de mise à jour.`,
        });
        skippedRows.push(validated);
        previewRows.push({
          rowNumber,
          status: 'duplicate_db',
          data: validated,
          errors: [],
        });
        return;
      }
    }

    validRows.push(validated);
    previewRows.push({
      rowNumber,
      status: existing ? 'duplicate_db' : 'valid',
      data: validated,
      errors: [],
    });
  });

  return {
    totalRows: rows.length,
    validRows,
    skippedRows,
    rejectedRowNumbers,
    issues,
    duplicatePhonesInFile,
    existingPhonesInDb,
    previewRows: previewRows.slice(0, 100),
  };
}

function escapeCsvCell(value: string | null | undefined): string {
  const str = (value ?? '').toString();
  // Neutralise l'injection de formules tableur tout en préservant les numéros +237
  const safe =
    /^[=@\t\r]/.test(str) || (/^[+-]/.test(str) && !/^\+\d/.test(str)) ? `'${str}` : str;
  if (/[;"\n\r,]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Exporte la liste des participants et leurs attributions actives en CSV UTF-8 BOM compatible Excel.
 */
export function generateParticipantsCsv(
  rows: Array<{
    participant: Participant;
    parrainName?: string | null;
    parrainPhone?: string | null;
  }>
): string {
  const headers = [
    'external_ref',
    'role',
    'full_name',
    'phone',
    'normalized_phone',
    'filiere',
    'niveau',
    'langue',
    'sexe',
    'formation',
    'salle',
    'parrain_attribue',
    'parrain_telephone',
  ];

  const lines = [headers.join(';')];
  for (const item of rows) {
    const p = item.participant;
    lines.push(
      [
        p.external_ref,
        p.role,
        p.full_name,
        p.phone,
        p.normalized_phone,
        p.filiere,
        p.niveau,
        p.langue,
        p.sexe,
        p.formation,
        p.salle,
        item.parrainName ?? '',
        item.parrainPhone ?? '',
      ]
        .map(escapeCsvCell)
        .join(';')
    );
  }

  return `\uFEFF${lines.join('\r\n')}`;
}
