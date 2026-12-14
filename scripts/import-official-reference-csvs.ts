/**
 * Intégration officielle et non-destructive des 6 fichiers CSV de référence :
 *   Catégorie A (Attributions de référence) :
 *     - filleul-parrain-2.csv (GI1)
 *     - filleul-parrain-3.csv (GRT1)
 *   Catégorie B (Listes globales d'étudiants) :
 *     - LISTE GLOBAL GI1.csv
 *     - LISTE GLOBAL GI2.csv
 *     - LISTE GLOBAL GRT1.csv
 *     - LISTE GLOBAL GRT2.csv
 *
 * Usage :
 *   npx tsx scripts/import-official-reference-csvs.ts --dry-run
 *   npx tsx scripts/import-official-reference-csvs.ts --commit
 */
import fs from 'fs';
import path from 'path';
import { createClient } from '@supabase/supabase-js';
import { parseCsvBuffer } from '@/lib/csv-engine';
import { isScientificNotationPhone } from '@/lib/normalization';
import { reconcileReferenceCsvFiles } from '@/lib/reconciliation';

const DEFAULT_CSV_DIR = 'c:\\Users\\elisa\\Downloads\\WhatsApp Unknown 2026-12-09 at 05.51.38';
const FALLBACK_UPLOADED_DIR =
  'C:\\Users\\elisa\\.gemini\\antigravity\\brain\\b3c35b53-e7e9-44af-b933-8118aa10d481\\.user_uploaded';

const UPLOADED_FALLBACK_MAP: Record<string, string> = {
  'LISTE GLOBAL GI1.csv': 'media_1796793141899_5efe2ad6.csv',
  'LISTE GLOBAL GI2.csv': 'media_1796793157014_3f3cd342.csv',
  'LISTE GLOBAL GRT1.csv': 'media_1796793162885_35a81ecc.csv',
  'LISTE GLOBAL GRT2.csv': 'media_1796793168329_fee0b529.csv',
};

function loadDotEnvLocal() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

function readCsvFileReadOnly(csvDir: string, fileName: string): Uint8Array {
  const candidates = [path.join(csvDir, fileName)];
  const fallbackName = UPLOADED_FALLBACK_MAP[fileName];
  if (fallbackName) {
    candidates.push(path.join(FALLBACK_UPLOADED_DIR, fallbackName));
  }

  let lastErr: unknown = null;
  for (const fullPath of candidates) {
    try {
      const fd = fs.openSync(fullPath, 'r');
      try {
        const stat = fs.fstatSync(fd);
        const buf = Buffer.alloc(stat.size);
        fs.readSync(fd, buf, 0, stat.size, 0);
        return new Uint8Array(buf);
      } finally {
        fs.closeSync(fd);
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error(`Fichier CSV introuvable : ${fileName}`);
}

function resolveStoredPhone(
  phoneDisplay: string | null,
  phoneRaw: string | null
): string | null {
  if (phoneDisplay && phoneDisplay.trim()) return phoneDisplay.trim();
  if (!phoneRaw || !phoneRaw.trim()) return null;
  if (isScientificNotationPhone(phoneRaw)) return null;
  return phoneRaw.trim();
}

async function insertInBatches<T extends Record<string, unknown>, R>(
  items: T[],
  batchSize: number,
  inserter: (batch: T[]) => Promise<{ data: R[] | null; error: { message: string } | null }>,
  label: string
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const slice = items.slice(i, i + batchSize);
    const { data, error } = await inserter(slice);
    if (error || !data) {
      throw new Error(
        `Échec d'insertion [${label}] lot ${Math.floor(i / batchSize) + 1} : ${error?.message ?? 'Aucune donnée retournée'}`
      );
    }
    results.push(...data);
  }
  return results;
}

async function main() {
  loadDotEnvLocal();

  const args = process.argv.slice(2);
  const isCommit = args.includes('--commit');
  const isForce = args.includes('--force');
  const dirArg = args.find((a) => a.startsWith('--dir='));
  const csvDir = dirArg ? dirArg.slice('--dir='.length) : DEFAULT_CSV_DIR;

  console.log(`Mode : ${isCommit ? 'COMMIT (écriture Supabase)' : 'DRY-RUN (lecture seule)'}`);
  console.log(`Dossier source CSV : ${csvDir}`);

  const rawBuffers = {
    'filleul-parrain-2.csv': readCsvFileReadOnly(csvDir, 'filleul-parrain-2.csv'),
    'filleul-parrain-3.csv': readCsvFileReadOnly(csvDir, 'filleul-parrain-3.csv'),
    'LISTE GLOBAL GI1.csv': readCsvFileReadOnly(csvDir, 'LISTE GLOBAL GI1.csv'),
    'LISTE GLOBAL GI2.csv': readCsvFileReadOnly(csvDir, 'LISTE GLOBAL GI2.csv'),
    'LISTE GLOBAL GRT1.csv': readCsvFileReadOnly(csvDir, 'LISTE GLOBAL GRT1.csv'),
    'LISTE GLOBAL GRT2.csv': readCsvFileReadOnly(csvDir, 'LISTE GLOBAL GRT2.csv'),
  };

  const fileRowCounts: Record<string, number> = {};
  for (const [name, buf] of Object.entries(rawBuffers)) {
    fileRowCounts[name] = parseCsvBuffer(buf).rows.length;
  }

  const report = reconcileReferenceCsvFiles({
    attributionFiles: [
      { fileName: 'filleul-parrain-2.csv', buffer: rawBuffers['filleul-parrain-2.csv'] },
      { fileName: 'filleul-parrain-3.csv', buffer: rawBuffers['filleul-parrain-3.csv'] },
    ],
    globalFiles: [
      { fileName: 'LISTE GLOBAL GI1.csv', buffer: rawBuffers['LISTE GLOBAL GI1.csv'], isSeniorList: false },
      { fileName: 'LISTE GLOBAL GI2.csv', buffer: rawBuffers['LISTE GLOBAL GI2.csv'], isSeniorList: true },
      { fileName: 'LISTE GLOBAL GRT1.csv', buffer: rawBuffers['LISTE GLOBAL GRT1.csv'], isSeniorList: false },
      { fileName: 'LISTE GLOBAL GRT2.csv', buffer: rawBuffers['LISTE GLOBAL GRT2.csv'], isSeniorList: true },
    ],
  });

  // 1. Détection des numéros partagés entre plusieurs parrains distincts (sans fusion)
  const parrainPhoneOwners = new Map<string, typeof report.distinctParrainProfiles>();
  for (const p of report.distinctParrainProfiles) {
    const phones = [p.normalized_phone, ...p.secondary_normalized_phones].filter(
      (v): v is string => Boolean(v)
    );
    for (const ph of phones) {
      const list = parrainPhoneOwners.get(ph) ?? [];
      list.push(p);
      parrainPhoneOwners.set(ph, list);
    }
  }

  const parrainPayloads = report.distinctParrainProfiles.map((p) => {
    const phones = [p.normalized_phone, ...p.secondary_normalized_phones].filter(
      (v): v is string => Boolean(v)
    );
    const sharedWith = new Set<string>();
    for (const ph of phones) {
      for (const other of parrainPhoneOwners.get(ph) ?? []) {
        if (other.key !== p.key) {
          sharedWith.add(`${other.full_name ?? 'Sans nom'} (${ph})`);
        }
      }
    }

    const isScientific = Boolean(p.phone_raw && isScientificNotationPhone(p.phone_raw));
    const notesParts: string[] = [];
    if (sharedWith.size > 0) {
      notesParts.push(
        `Numéro partagé dans les listes globales Niveau 2 avec : ${Array.from(sharedWith).join(', ')}.`
      );
    }
    if (!p.full_name) {
      notesParts.push(
        `Nom illisible ou absent dans ${p.source_file} — à compléter par l'administration.`
      );
    }
    if (isScientific) {
      notesParts.push(
        `Numéro en notation scientifique Excel (${p.phone_raw}) dans ${p.source_file} — à compléter.`
      );
    }

    return {
      key: p.key,
      row: {
        full_name: p.full_name,
        normalized_name: p.normalized_name,
        phone: resolveStoredPhone(p.phone_display, p.phone_raw),
        phone_raw: p.phone_raw,
        normalized_phone: p.normalized_phone,
        secondary_normalized_phones: p.secondary_normalized_phones,
        role: 'PARRAIN' as const,
        filiere: p.filiere,
        niveau: p.niveau,
        langue: p.langue,
        sexe: p.sexe,
        formation: p.formation,
        salle: p.salle,
        is_ambiguous: sharedWith.size > 0,
        ambiguity_note: notesParts.length > 0 ? notesParts.join(' ') : null,
        source_file: p.source_file,
      },
    };
  });

  // 2. Détection des numéros partagés ou doublons potentiels parmi les filleuls (sans suppression d'aucune ligne)
  const filleulPhoneOwners = new Map<string, number[]>();
  report.attributions.forEach((a, idx) => {
    const ph = a.filleul.normalized_phone;
    if (!ph) return;
    const list = filleulPhoneOwners.get(ph) ?? [];
    list.push(idx);
    filleulPhoneOwners.set(ph, list);
  });

  const filleulPayloads = report.attributions.map((a, idx) => {
    const f = a.filleul;
    const samePhoneIndices = f.normalized_phone
      ? (filleulPhoneOwners.get(f.normalized_phone) ?? []).filter((i) => i !== idx)
      : [];

    let isAmbiguous = false;
    let ambiguityNote: string | null = null;
    if (samePhoneIndices.length > 0) {
      isAmbiguous = true;
      const peers = samePhoneIndices
        .map((i) => {
          const peer = report.attributions[i]!;
          return `${peer.filleul.full_name ?? 'Sans nom'} (${peer.sourceFile} L${peer.rowNumber})`;
        })
        .join(', ');
      ambiguityNote = `Numéro ${f.phone_raw ?? f.normalized_phone} également présent sur : ${peers}.`;
    }

    return {
      attribution: a,
      row: {
        full_name: f.full_name,
        normalized_name: f.normalized_name,
        phone: resolveStoredPhone(f.phone_display, f.phone_raw),
        phone_raw: f.phone_raw,
        normalized_phone: f.normalized_phone,
        secondary_normalized_phones: f.secondary_normalized_phones,
        role: 'FILLEUL' as const,
        filiere: f.filiere,
        niveau: f.niveau,
        langue: f.langue,
        sexe: f.sexe,
        formation: f.formation,
        salle: f.salle,
        is_ambiguous: isAmbiguous,
        ambiguity_note: ambiguityNote,
        source_file: a.sourceFile,
      },
    };
  });

  console.log('\n=== SYNTHÈSE DU RAPPROCHEMENT OFFICIEL ===');
  console.log(`Profils PARRAIN distincts (GI2 + GRT2) : ${parrainPayloads.length}`);
  console.log(`Profils FILLEUL officiels (GI1 + GRT1) : ${filleulPayloads.length}`);
  console.log(`Attributions initiales à créer         : ${report.stats.withParrainPhone}`);
  console.log(`  - Rapprochées avec nom (MATCHED)     : ${report.stats.matchedUniqueWithName}`);
  console.log(`  - Rapprochées sans nom lisible       : ${report.stats.matchedUniqueWithoutUsableName}`);
  console.log(`  - Numéro partagé (AMBIGUOUS_PHONE)   : ${report.stats.ambiguousMatches}`);
  console.log(`  - Numéro absent listes (UNMATCHED)   : ${report.stats.unmatchedParrainPhones}`);
  console.log(`Filleuls sans parrain dans le CSV      : ${report.stats.withoutParrainPhone}`);
  console.log(`Filleuls sans numéro de téléphone      : ${report.stats.filleulsMissingPhone}`);

  if (!isCommit) {
    console.log('\nPasse à blanc réussie (aucune écriture effectuée). Ajoutez --commit pour importer.');
    return;
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont requis dans .env.local.');
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { count: existingCount, error: countErr } = await supabase
    .from('participants')
    .select('id', { count: 'exact', head: true });

  if (countErr) {
    throw new Error(`Impossible de vérifier la table participants : ${countErr.message}`);
  }

  if ((existingCount ?? 0) > 0 && !isForce) {
    throw new Error(
      `La base contient déjà ${existingCount} participants. Import annulé par sécurité pour éviter tout doublon (utilisez --force uniquement si intentionnel).`
    );
  }

  const { data: adminProfile } = await supabase
    .from('admin_profiles')
    .select('id, email, full_name')
    .eq('is_active', true)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  const adminId = adminProfile?.id ?? null;
  console.log(
    `\nAdministrateur responsable de l'opération : ${adminProfile ? `${adminProfile.full_name} (${adminProfile.email})` : 'Système'}`
  );

  const insertedParticipantIds: string[] = [];
  const insertedAssignmentIds: string[] = [];

  try {
    // A. Insertion des 171 parrains (GI2 & GRT2)
    const insertedParrains = await insertInBatches(
      parrainPayloads.map((p) => p.row),
      200,
      async (batch) =>
        await supabase.from('participants').insert(batch).select('id, full_name, phone, phone_raw'),
      'participants:PARRAIN'
    );
    insertedParticipantIds.push(...insertedParrains.map((p) => p.id));

    const parrainKeyToRecord = new Map<
      string,
      { id: string; full_name: string | null; phone: string | null; phone_raw: string | null }
    >();
    parrainPayloads.forEach((payload, idx) => {
      parrainKeyToRecord.set(payload.key, insertedParrains[idx]!);
    });
    console.log(`✓ ${insertedParrains.length} parrains insérés.`);

    // B. Insertion des 883 filleuls (filleul-parrain-2.csv & filleul-parrain-3.csv)
    const insertedFilleuls = await insertInBatches(
      filleulPayloads.map((f) => f.row),
      200,
      async (batch) => await supabase.from('participants').insert(batch).select('id, full_name'),
      'participants:FILLEUL'
    );
    insertedParticipantIds.push(...insertedFilleuls.map((f) => f.id));
    console.log(`✓ ${insertedFilleuls.length} filleuls insérés.`);

    // C. Insertion des 882 attributions officielles initiales
    const assignmentsToInsert: Array<{
      filleul_id: string;
      parrain_id: string | null;
      parrain_phone_raw: string | null;
      parrain_phone_normalized: string | null;
      status: 'ACTIVE';
      matching_status: 'MATCHED' | 'AMBIGUOUS_PHONE' | 'UNMATCHED_PHONE' | 'MANUAL';
      matching_notes: string | null;
      created_by: string | null;
      change_reason: string;
      _sourceFile: string;
      _parrainName: string | null;
    }> = [];

    filleulPayloads.forEach((fp, idx) => {
      const a = fp.attribution;
      if (!a.has_initial_assignment || a.matching_status === 'NO_PARRAIN_IN_FILE') return;

      const filleulRow = insertedFilleuls[idx]!;
      const matchedRecord =
        a.matching_status === 'MATCHED' && a.matched_parrain
          ? parrainKeyToRecord.get(a.matched_parrain.key) ?? null
          : null;

      assignmentsToInsert.push({
        filleul_id: filleulRow.id,
        parrain_id: matchedRecord?.id ?? null,
        parrain_phone_raw: a.parrain_phone_raw,
        parrain_phone_normalized: a.parrain_phone_normalized,
        status: 'ACTIVE',
        matching_status: a.matching_status,
        matching_notes: a.matching_notes,
        created_by: adminId,
        change_reason: `Attribution officielle de référence (${a.sourceFile})`,
        _sourceFile: a.sourceFile,
        _parrainName: matchedRecord?.full_name ?? null,
      });
    });

    const insertedAssignments = await insertInBatches(
      assignmentsToInsert.map((a) => ({
        filleul_id: a.filleul_id,
        parrain_id: a.parrain_id,
        parrain_phone_raw: a.parrain_phone_raw,
        parrain_phone_normalized: a.parrain_phone_normalized,
        status: a.status,
        matching_status: a.matching_status,
        matching_notes: a.matching_notes,
        created_by: a.created_by,
        change_reason: a.change_reason,
      })),
      200,
      async (batch) =>
        await supabase
          .from('assignments')
          .insert(batch)
          .select('id, filleul_id, parrain_id, parrain_phone_raw, assigned_at'),
      'assignments'
    );
    insertedAssignmentIds.push(...insertedAssignments.map((a) => a.id));
    console.log(`✓ ${insertedAssignments.length} attributions officielles créées.`);

    // D. Journalisation dans assignment_history (traçabilité initiale obligatoire)
    const historyPayloads = insertedAssignments.map((ins, idx) => {
      const meta = assignmentsToInsert[idx]!;
      return {
        filleul_id: ins.filleul_id,
        previous_assignment_id: null,
        new_assignment_id: ins.id,
        previous_parrain_id: null,
        previous_parrain_name: null,
        previous_parrain_phone: null,
        new_parrain_id: ins.parrain_id,
        new_parrain_name: meta._parrainName,
        new_parrain_phone: ins.parrain_phone_raw,
        action: 'INITIAL_IMPORT' as const,
        reason: `Attribution officielle de référence (${meta._sourceFile})`,
        admin_id: adminId,
        changed_at: ins.assigned_at,
      };
    });

    const insertedHistory = await insertInBatches(
      historyPayloads,
      250,
      async (batch) => await supabase.from('assignment_history').insert(batch).select('id'),
      'assignment_history'
    );
    console.log(`✓ ${insertedHistory.length} entrées d'historique initial enregistrées.`);

    // E. Enregistrement des 6 fichiers dans import_jobs + entrée globale dans audit_logs
    const importJobRows = [
      {
        admin_id: adminId,
        file_name: 'LISTE GLOBAL GI2.csv',
        status: 'COMPLETED',
        total_rows: fileRowCounts['LISTE GLOBAL GI2.csv'] ?? 0,
        imported_rows: parrainPayloads.filter((p) => p.row.source_file === 'LISTE GLOBAL GI2.csv').length,
        skipped_rows:
          (fileRowCounts['LISTE GLOBAL GI2.csv'] ?? 0) -
          parrainPayloads.filter((p) => p.row.source_file === 'LISTE GLOBAL GI2.csv').length,
        rejected_rows: 0,
        column_mapping: { category: 'GLOBAL_STUDENT_LIST', level: 'GI2' },
      },
      {
        admin_id: adminId,
        file_name: 'LISTE GLOBAL GRT2.csv',
        status: 'COMPLETED',
        total_rows: fileRowCounts['LISTE GLOBAL GRT2.csv'] ?? 0,
        imported_rows: parrainPayloads.filter((p) => p.row.source_file === 'LISTE GLOBAL GRT2.csv').length,
        skipped_rows:
          (fileRowCounts['LISTE GLOBAL GRT2.csv'] ?? 0) -
          parrainPayloads.filter((p) => p.row.source_file === 'LISTE GLOBAL GRT2.csv').length,
        rejected_rows: 0,
        column_mapping: { category: 'GLOBAL_STUDENT_LIST', level: 'GRT2' },
      },
      {
        admin_id: adminId,
        file_name: 'LISTE GLOBAL GI1.csv',
        status: 'COMPLETED',
        total_rows: fileRowCounts['LISTE GLOBAL GI1.csv'] ?? 0,
        imported_rows: fileRowCounts['LISTE GLOBAL GI1.csv'] ?? 0,
        skipped_rows: 0,
        rejected_rows: 0,
        column_mapping: { category: 'GLOBAL_ENRICHMENT_LIST', level: 'GI1' },
      },
      {
        admin_id: adminId,
        file_name: 'LISTE GLOBAL GRT1.csv',
        status: 'COMPLETED',
        total_rows: fileRowCounts['LISTE GLOBAL GRT1.csv'] ?? 0,
        imported_rows: fileRowCounts['LISTE GLOBAL GRT1.csv'] ?? 0,
        skipped_rows: 0,
        rejected_rows: 0,
        column_mapping: { category: 'GLOBAL_ENRICHMENT_LIST', level: 'GRT1' },
      },
      {
        admin_id: adminId,
        file_name: 'filleul-parrain-2.csv',
        status: 'COMPLETED',
        total_rows: fileRowCounts['filleul-parrain-2.csv'] ?? 0,
        imported_rows: filleulPayloads.filter((f) => f.row.source_file === 'filleul-parrain-2.csv').length,
        skipped_rows: 0,
        rejected_rows: 0,
        column_mapping: { category: 'OFFICIAL_ATTRIBUTION_REFERENCE', track: 'GI1' },
      },
      {
        admin_id: adminId,
        file_name: 'filleul-parrain-3.csv',
        status: 'COMPLETED',
        total_rows: fileRowCounts['filleul-parrain-3.csv'] ?? 0,
        imported_rows: filleulPayloads.filter((f) => f.row.source_file === 'filleul-parrain-3.csv').length,
        skipped_rows: 0,
        rejected_rows: 0,
        column_mapping: { category: 'OFFICIAL_ATTRIBUTION_REFERENCE', track: 'GRT1' },
      },
    ];

    const { error: jobsErr } = await supabase.from('import_jobs').insert(importJobRows);
    if (jobsErr) {
      throw new Error(`Échec d'enregistrement import_jobs : ${jobsErr.message}`);
    }

    const { error: auditErr } = await supabase.from('audit_logs').insert({
      admin_id: adminId,
      action: 'OFFICIAL_REFERENCE_CSVS_IMPORTED',
      entity_type: 'import_job',
      new_values: {
        inserted_parrains: insertedParrains.length,
        inserted_filleuls: insertedFilleuls.length,
        inserted_assignments: insertedAssignments.length,
        stats: report.stats,
      },
      metadata: {
        files: Object.keys(rawBuffers),
        encoding: 'ibm850',
      },
    });
    if (auditErr) {
      throw new Error(`Échec d'enregistrement audit_logs : ${auditErr.message}`);
    }

    console.log('✓ Journaux import_jobs (6 fichiers) et audit_logs enregistrés avec succès.');
    console.log('\n=== INTÉGRATION TERMINÉE AVEC SUCCÈS ===');
  } catch (err) {
    console.error('\n[ERREUR CRITIQUE — ANNULATION DES INSERTIONS PARTIELLES]', err);
    if (insertedAssignmentIds.length > 0) {
      await supabase.from('assignment_history').delete().in('new_assignment_id', insertedAssignmentIds);
      await supabase.from('assignments').delete().in('id', insertedAssignmentIds);
    }
    if (insertedParticipantIds.length > 0) {
      for (let i = 0; i < insertedParticipantIds.length; i += 200) {
        await supabase
          .from('participants')
          .delete()
          .in('id', insertedParticipantIds.slice(i, i + 200));
      }
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Erreur lors de l’importation officielle :', err);
  process.exit(1);
});
