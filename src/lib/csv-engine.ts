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
  encoding: 'utf-8' | 'utf-8-bom' | 'windows-1252' | 'ibm850';
  delimiter: ',' | ';' | '\t';
  headers: string[];
  rows: Record<string, string>[];
  totalRows: number;
  bannerLines?: string[];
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

// Table complète CP850 / IBM850 (0x80..0xFF) indépendante d'ICU pour garantir le décodage
// exact des exports OEM/Excel (LISTE GLOBAL GI1/GI2/GRT2) sur tout environnement Node/Edge.
const CP850_HIGH_CHARS =
  '\u00C7\u00FC\u00E9\u00E2\u00E4\u00E0\u00E5\u00E7\u00EA\u00EB\u00E8\u00EF\u00EE\u00EC\u00C4\u00C5' +
  '\u00C9\u00E6\u00C6\u00F4\u00F6\u00F2\u00FB\u00F9\u00FF\u00D6\u00DC\u00F8\u00A3\u00D8\u00D7\u0192' +
  '\u00E1\u00ED\u00F3\u00FA\u00F1\u00D1\u00AA\u00BA\u00BF\u00AE\u00AC\u00BD\u00BC\u00A1\u00AB\u00BB' +
  '\u2591\u2592\u2593\u2502\u2524\u00C1\u00C2\u00C0\u00A9\u2563\u2551\u2557\u255D\u00A2\u00A5\u2510' +
  '\u2514\u2534\u252C\u251C\u2500\u253C\u00E3\u00C3\u255A\u2554\u2569\u2566\u2560\u2550\u256C\u00A4' +
  '\u00F0\u00D0\u00CA\u00CB\u00C8\u0131\u00CD\u00CE\u00CF\u2518\u250C\u2588\u2584\u00A6\u00CC\u2580' +
  '\u00D3\u00DF\u00D4\u00D2\u00F5\u00D5\u00B5\u00FE\u00DE\u00DA\u00DB\u00D9\u00FD\u00DD\u00AF\u00B4' +
  '\u00AD\u00B1\u2017\u00BE\u00B6\u00A7\u00F7\u00B8\u00B0\u00A8\u00B7\u00B9\u00B3\u00B2\u25A0\u00A0';

function decodeCp850Buffer(buffer: Uint8Array): string {
  const chunks: string[] = [];
  let current = '';
  for (let i = 0; i < buffer.length; i++) {
    const b = buffer[i]!;
    current += b < 0x80 ? String.fromCharCode(b) : CP850_HIGH_CHARS[b - 0x80]!;
    if (current.length >= 8192) {
      chunks.push(current);
      current = '';
    }
  }
  if (current) chunks.push(current);
  return chunks.join('');
}

/**
 * Décode un buffer CSV en détectant UTF-8 BOM, UTF-8 strict, CP850/IBM850 (exports DOS/Excel OEM
 * où é=0x82, è=0x8A, ç=0x87) ou Windows-1252 (Excel FR standard où é=0xE9, É=0xC9).
 */
export function decodeCsvBuffer(buffer: Uint8Array): {
  text: string;
  encoding: 'utf-8' | 'utf-8-bom' | 'windows-1252' | 'ibm850';
} {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    const decoder = new TextDecoder('utf-8', { fatal: false });
    return {
      text: decoder.decode(buffer.subarray(3)),
      encoding: 'utf-8-bom',
    };
  }

  try {
    const strictUtf8 = new TextDecoder('utf-8', { fatal: true });
    return {
      text: strictUtf8.decode(buffer),
      encoding: 'utf-8',
    };
  } catch {
    // Détecte les octets typiques CP850 (minuscules ET majuscules accentuées françaises :
    // 0x80=Ç, 0x82=é, 0x83=â, 0x85=à, 0x87=ç, 0x88=ê, 0x89=ë, 0x8A=è, 0x8B=ï, 0x8C=î,
    // 0x90=É, 0x93=ô, 0x96=û, 0x97=ù, 0x9A=Ü) sur l'ensemble du buffer (même après >64 Ko de ';;;').
    // En Windows-1252, la plage 0x80..0x9F ne contient aucune lettre accentuée française (hormis Œ/œ/Ÿ).
    let cp850Markers = 0;
    let win1252LowerAccents = 0;
    for (let i = 0; i < buffer.length; i++) {
      const b = buffer[i]!;
      if (b < 0x80) continue;
      if (
        b === 0x80 ||
        b === 0x82 ||
        b === 0x83 ||
        b === 0x85 ||
        b === 0x87 ||
        b === 0x88 ||
        b === 0x89 ||
        b === 0x8a ||
        b === 0x8b ||
        b === 0x8c ||
        b === 0x90 ||
        b === 0x93 ||
        b === 0x96 ||
        b === 0x97 ||
        b === 0x9a
      ) {
        cp850Markers++;
      } else if (
        b === 0xe0 || // à
        b === 0xe2 || // â
        b === 0xe7 || // ç
        b === 0xe8 || // è
        b === 0xe9 || // é
        b === 0xea || // ê
        b === 0xeb || // ë
        b === 0xee || // î
        b === 0xef || // ï
        b === 0xf4 || // ô
        b === 0xf9 || // ù
        b === 0xfb || // û
        b === 0xc9 // É
      ) {
        win1252LowerAccents++;
      }
    }

    if (cp850Markers > 0 && cp850Markers >= win1252LowerAccents) {
      return {
        text: decodeCp850Buffer(buffer),
        encoding: 'ibm850',
      };
    }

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
  const sampleLines = text
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .slice(0, 5);
  const candidates: Array<',' | ';' | '\t'> = [';', ',', '\t'];

  let best: ',' | ';' | '\t' = ',';
  let bestCount = -1;

  for (const delim of candidates) {
    let count = 0;
    for (const line of sampleLines) {
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') inQuotes = !inQuotes;
        else if (!inQuotes && ch === delim) count++;
      }
    }
    if (count > bestCount) {
      bestCount = count;
      best = delim;
    }
  }

  return bestCount > 0 ? best : ',';
}

function trimTrailingEmptyCells(row: string[]): string[] {
  let end = row.length;
  while (end > 0 && (row[end - 1] ?? '').trim() === '') {
    end--;
  }
  return row.slice(0, end);
}

/**
 * Parseur RFC-4180 complet supportant :
 * - les champs entre guillemets et guillemets doublés,
 * - l'élagage automatique des milliers de colonnes `;` vides exportées par Excel (colonnes XFD),
 * - l'ignorance des lignes bannières de titre (ex: "LISTE DE LA FILIERE GI1 FA 2026/2027") placées avant l'en-tête réel.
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
        const trimmedRow = trimTrailingEmptyCells(currentRow);
        if (trimmedRow.length > 0) rawRows.push(trimmedRow);
        currentRow = [];
        currentField = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        currentRow.push(currentField.trim());
        const trimmedRow = trimTrailingEmptyCells(currentRow);
        if (trimmedRow.length > 0) rawRows.push(trimmedRow);
        currentRow = [];
        currentField = '';
      } else {
        currentField += ch;
      }
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    const trimmedRow = trimTrailingEmptyCells(currentRow);
    if (trimmedRow.length > 0) rawRows.push(trimmedRow);
  }

  if (rawRows.length === 0) {
    return { delimiter, headers: [], rows: [], totalRows: 0, bannerLines: [] };
  }

  // Saute les lignes de titre / bannières mono-colonne situées avant un en-tête multi-colonnes
  const bannerLines: string[] = [];
  let headerIndex = 0;
  while (
    headerIndex < rawRows.length - 1 &&
    rawRows[headerIndex]!.filter((c) => c !== '').length <= 1 &&
    rawRows.slice(headerIndex + 1, headerIndex + 6).some((r) => r.filter((c) => c !== '').length >= 2)
  ) {
    bannerLines.push(rawRows[headerIndex]!.find((c) => c !== '') ?? '');
    headerIndex++;
  }

  const rawHeaders = rawRows[headerIndex] ?? [];
  const headers = rawHeaders.map((h, idx) => (h.trim() ? h.trim() : `colonne_${idx + 1}`));
  const dataRows = rawRows.slice(headerIndex + 1).map((cols) => {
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
    bannerLines,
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
  const findMatch = (patterns: RegExp[], exclude?: RegExp): string | undefined =>
    headers.find((h) => {
      const norm = normalizeName(h);
      if (exclude && exclude.test(norm)) return false;
      return patterns.some((p) => p.test(norm));
    });

  return {
    role: findMatch([/^role$/, /^type$/, /^statut$/, /^profil$/, /parrain.*filleul/, /categorie/]) ?? null,
    full_name: findMatch([/noms?.*prenoms?/, /nom.*complet/, /full.*name/, /^noms?$/, /^etudiant$/, /^participant$/, /^name$/]),
    phone: findMatch([/telephone/, /^tel$/, /whatsapp/, /phone/, /^contact$/, /numero/, /mobile/], /parrain|mentor/),
    filiere: findMatch([/filiere/, /specialite/, /parcours/, /option/, /track/, /major/]),
    niveau: findMatch([/niveau/, /level/, /annee/, /classe/, /^niv$/]),
    langue: findMatch([/langue/, /language/, /^lang$/]) ?? null,
    sexe: findMatch([/sexe/, /genre/, /gender/, /sex/]) ?? null,
    formation: findMatch([/formation/, /cycle/, /program/]) ?? null,
    salle: findMatch([/salle/, /room/, /amphi/, /groupe/]) ?? null,
    external_ref: findMatch([/matricule/, /^id$/, /reference/, /^ref$/, /code.*etudiant/, /external.*ref/]) ?? null,
    parrain_ref:
      findMatch([
        /^parrains?$/,
        /numero.*parrains?/,
        /parrain.*id/,
        /parrain.*ref/,
        /ref.*parrain/,
        /id.*parrain/,
        /matricule.*parrain/,
        /tel.*parrain/,
        /mentor.*id/,
      ]) ?? null,
  };
}

export function parseRoleValue(
  raw: string | undefined,
  defaultRole?: ParticipantRole | null
): ParticipantRole | null {
  const val = normalizeName(raw ?? '');
  if (!val) return defaultRole ?? null;
  if (['parrain', 'marraine', 'mentor', 'senior', 'p'].includes(val)) return 'PARRAIN';
  if (['filleul', 'filleule', 'mentee', 'junior', 'f'].includes(val)) return 'FILLEUL';
  return null;
}

export function parseLangueValue(raw: string | undefined): ParticipantLangue | null {
  const val = normalizeName(raw ?? '');
  if (!val) return 'FR';
  if (['en', 'eng', 'english', 'anglais', 'anglophone'].includes(val)) return 'EN';
  if (['fr', 'fra', 'french', 'francais', 'francophone'].includes(val)) return 'FR';
  return 'FR';
}

export function parseSexeValue(raw: string | undefined): ParticipantSexe | null {
  const val = normalizeName(raw ?? '');
  if (!val) return null;
  if (['f', 'feminin', 'femme', 'female', 'fille', 'marraine'].includes(val)) return 'F';
  if (['m', 'h', 'masculin', 'homme', 'male', 'garcon', 'parrain'].includes(val)) return 'M';
  return null;
}

/**
 * Valide un ensemble de lignes CSV sans rien écrire en base (mode prévisualisation/dry-run).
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
    const rowNumber = index + 2;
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
      langue: parseLangueValue(rawLangue) ?? 'FR',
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
          message: `Participant déjà présent en base (${existing.full_name ?? validated.normalized_phone}) : ignoré sauf confirmation explicite de mise à jour.`,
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
        p.phone ?? p.phone_raw,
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
