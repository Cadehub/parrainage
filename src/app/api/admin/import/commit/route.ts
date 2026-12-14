import { NextRequest, NextResponse } from 'next/server';
import type { ImportRowIssue, Participant, ParticipantRole } from '@/types/database';
import { requireAdmin } from '@/lib/auth';
import { parseCsvBuffer, validateCsvRows } from '@/lib/csv-engine';
import { AppError, handleApiError } from '@/lib/errors';
import { normalizePhone } from '@/lib/normalization';
import { createServiceSupabaseClient, fetchAllRows } from '@/lib/supabase/admin';
import { csvColumnMappingSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

const MAX_CSV_BYTES = 20 * 1024 * 1024;

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin('ADMIN');

    const formData = await request.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      throw new AppError('Aucun fichier CSV fourni.', 400, 'MISSING_FILE');
    }
    if (file.size === 0 || file.size > MAX_CSV_BYTES) {
      throw new AppError('Taille de fichier CSV invalide.', 400, 'INVALID_FILE_SIZE');
    }

    const mappingRaw = formData.get('mapping');
    if (!mappingRaw) {
      throw new AppError('La correspondance des colonnes est requise.', 400, 'MISSING_MAPPING');
    }

    const mapping = csvColumnMappingSchema.parse(JSON.parse(String(mappingRaw)));
    const delimiterRaw = formData.get('delimiter');
    const forcedDelimiter =
      delimiterRaw === ',' || delimiterRaw === ';' || delimiterRaw === '\t'
        ? delimiterRaw
        : undefined;
    const defaultRoleRaw = formData.get('defaultRole');
    const defaultRole: ParticipantRole | null =
      defaultRoleRaw === 'PARRAIN' || defaultRoleRaw === 'FILLEUL' ? defaultRoleRaw : null;

    // Par défaut, n'écrase jamais les données ou attributions existantes sans confirmation explicite
    const updateExisting = formData.get('updateExisting') === 'true';
    const overwriteAssignments = formData.get('overwriteAssignments') === 'true';

    const buffer = new Uint8Array(await file.arrayBuffer());
    const parsed = parseCsvBuffer(buffer, forcedDelimiter);

    const supabase = createServiceSupabaseClient();

    const existingRows = await fetchAllRows<
      Pick<Participant, 'id' | 'role' | 'full_name' | 'normalized_phone' | 'external_ref'>
    >(
      (from, to) =>
        supabase
          .from('participants')
          .select('id, role, full_name, normalized_phone, external_ref')
          .order('id', { ascending: true })
          .range(from, to),
      { errorMessage: 'Impossible de charger les participants existants avant importation.' }
    );

    const existingByPhone = new Map<string, Pick<Participant, 'id' | 'role' | 'full_name'>>();
    const existingByRef = new Map<string, Pick<Participant, 'id' | 'role' | 'full_name'>>();

    for (const row of existingRows) {
      if (row.normalized_phone) existingByPhone.set(row.normalized_phone, row);
      if (row.external_ref) existingByRef.set(row.external_ref.toLowerCase(), row);
    }

    const report = validateCsvRows({
      rows: parsed.rows,
      mapping,
      defaultRole,
      existingByPhone,
      existingByRef,
      updateExisting,
    });

    const runtimeIssues: ImportRowIssue[] = [...report.issues];
    let importedCount = 0;
    let skippedCount = report.skippedRows.length;
    let rejectedCount = report.rejectedRowNumbers.length;
    let assignmentsCreated = 0;

    // 1. Insère ou met à jour les participants (PARRAIN en premier pour résoudre parrain_ref)
    const orderedValid = [
      ...report.validRows.filter((r) => r.role === 'PARRAIN'),
      ...report.validRows.filter((r) => r.role === 'FILLEUL'),
    ];

    const participantIdByPhone = new Map<string, string>(
      Array.from(existingByPhone.entries()).map(([k, v]) => [k, v.id])
    );
    const participantIdByRef = new Map<string, string>(
      Array.from(existingByRef.entries()).map(([k, v]) => [k, v.id])
    );

    const pendingRelations: Array<{ rowNumber: number; filleulId: string; parrainRef: string }> = [];

    for (const row of orderedValid) {
      if (row.existsInDb && row.existingParticipantId) {
        if (!updateExisting) {
          skippedCount++;
          continue;
        }
        // Ne remplace les champs facultatifs que si la colonne correspondante est mappée dans le CSV
        // afin de ne jamais écraser par null des données complétées manuellement en administration.
        const updatePayload: Record<string, unknown> = {
          full_name: row.full_name,
          normalized_name: row.normalized_name,
          phone: row.phone,
          normalized_phone: row.normalized_phone,
          role: row.role,
          filiere: row.filiere,
          niveau: row.niveau,
        };
        if (mapping.langue) updatePayload.langue = row.langue;
        if (mapping.external_ref && row.external_ref !== null) updatePayload.external_ref = row.external_ref;
        if (mapping.sexe && row.sexe !== null) updatePayload.sexe = row.sexe;
        if (mapping.formation && row.formation !== null) updatePayload.formation = row.formation;
        if (mapping.salle && row.salle !== null) updatePayload.salle = row.salle;

        const { error } = await supabase
          .from('participants')
          .update(updatePayload)
          .eq('id', row.existingParticipantId);

        if (error) {
          rejectedCount++;
          runtimeIssues.push({
            rowNumber: row.rowNumber,
            severity: 'error',
            code: 'DB_UPDATE_ERROR',
            message: `Erreur mise à jour pour ${row.full_name} : ${error.message}`,
          });
          continue;
        }

        importedCount++;
        participantIdByPhone.set(row.normalized_phone, row.existingParticipantId);
        if (row.external_ref) {
          participantIdByRef.set(row.external_ref.toLowerCase(), row.existingParticipantId);
        }
        if (row.role === 'FILLEUL' && row.parrain_ref) {
          pendingRelations.push({
            rowNumber: row.rowNumber,
            filleulId: row.existingParticipantId,
            parrainRef: row.parrain_ref,
          });
        }
      } else {
        const insertPayload = {
          external_ref: row.external_ref,
          full_name: row.full_name,
          normalized_name: row.normalized_name,
          phone: row.phone,
          normalized_phone: row.normalized_phone,
          role: row.role,
          filiere: row.filiere,
          niveau: row.niveau,
          langue: row.langue,
          sexe: row.sexe,
          formation: row.formation,
          salle: row.salle,
        };

        const { data: inserted, error } = await supabase
          .from('participants')
          .insert(insertPayload)
          .select('id')
          .single<{ id: string }>();

        if (error || !inserted) {
          rejectedCount++;
          runtimeIssues.push({
            rowNumber: row.rowNumber,
            severity: 'error',
            code: 'DB_INSERT_ERROR',
            message: `Erreur insertion pour ${row.full_name} : ${error?.message ?? 'inconnue'}`,
          });
          continue;
        }

        importedCount++;
        participantIdByPhone.set(row.normalized_phone, inserted.id);
        if (row.external_ref) {
          participantIdByRef.set(row.external_ref.toLowerCase(), inserted.id);
        }
        if (row.role === 'FILLEUL' && row.parrain_ref) {
          pendingRelations.push({
            rowNumber: row.rowNumber,
            filleulId: inserted.id,
            parrainRef: row.parrain_ref,
          });
        }
      }
    }

    // Permet également d'établir les attributions manquantes pour les filleuls déjà présents en base
    // sans écraser leurs fiches ni leurs attributions actives existantes.
    for (const skipped of report.skippedRows) {
      if (skipped.role === 'FILLEUL' && skipped.parrain_ref && skipped.existingParticipantId) {
        pendingRelations.push({
          rowNumber: skipped.rowNumber,
          filleulId: skipped.existingParticipantId,
          parrainRef: skipped.parrain_ref,
        });
      }
    }

    // 2. Établit les relations UNIQUEMENT via identifiants fiables (external_ref ou téléphone normalisé exact)
    // Jamais par similarité de nom !
    for (const rel of pendingRelations) {
      let parrainId = participantIdByRef.get(rel.parrainRef.toLowerCase());
      if (!parrainId) {
        const phoneParsed = normalizePhone(rel.parrainRef);
        if (phoneParsed.valid && phoneParsed.normalized) {
          parrainId = participantIdByPhone.get(phoneParsed.normalized);
        }
      }

      if (!parrainId) {
        runtimeIssues.push({
          rowNumber: rel.rowNumber,
          severity: 'warning',
          field: 'parrain_ref',
          code: 'PARRAIN_REF_NOT_FOUND',
          message: `Référence parrain "${rel.parrainRef}" introuvable par identifiant fiable (aucune association approximative effectuée).`,
        });
        continue;
      }

      if (parrainId === rel.filleulId) {
        runtimeIssues.push({
          rowNumber: rel.rowNumber,
          severity: 'error',
          field: 'parrain_ref',
          code: 'SELF_ASSIGNMENT',
          message: 'Auto-attribution ignorée.',
        });
        continue;
      }

      // Vérifie si une attribution active existe déjà pour ce filleul
      const { data: existingAssign } = await supabase
        .from('assignments')
        .select('id, parrain_id')
        .eq('filleul_id', rel.filleulId)
        .eq('status', 'ACTIVE')
        .maybeSingle<{ id: string; parrain_id: string }>();

      if (existingAssign && !overwriteAssignments) {
        runtimeIssues.push({
          rowNumber: rel.rowNumber,
          severity: 'warning',
          field: 'parrain_ref',
          code: 'EXISTING_ASSIGNMENT_PRESERVED',
          message: 'Attribution active existante préservée (option de remplacement non cochée).',
        });
        continue;
      }

      const { data: rpcData, error: rpcError } = await supabase.rpc('admin_reassign_filleul', {
        p_filleul_id: rel.filleulId,
        p_new_parrain_id: parrainId,
        p_admin_id: admin.id,
      });

      if (rpcError) {
        runtimeIssues.push({
          rowNumber: rel.rowNumber,
          severity: 'warning',
          field: 'parrain_ref',
          code: 'ASSIGNMENT_ERROR',
          message: `Attribution ignorée : ${rpcError.message}`,
        });
      } else if ((rpcData as { changed?: boolean } | null)?.changed !== false) {
        assignmentsCreated++;
      }
    }

    const status =
      rejectedCount === 0 && importedCount > 0
        ? 'COMPLETED'
        : importedCount > 0
          ? 'PARTIAL'
          : rejectedCount > 0
            ? 'FAILED'
            : 'COMPLETED';

    const { data: job } = await supabase
      .from('import_jobs')
      .insert({
        admin_id: admin.id,
        file_name: file.name,
        status,
        total_rows: parsed.totalRows,
        imported_rows: importedCount,
        skipped_rows: skippedCount,
        rejected_rows: rejectedCount,
        column_mapping: mapping,
        error_report: runtimeIssues.slice(0, 500),
      })
      .select('*')
      .single();

    await supabase.from('audit_logs').insert({
      admin_id: admin.id,
      action: 'CSV_IMPORT_EXECUTED',
      entity_type: 'import_job',
      entity_id: job?.id ?? null,
      new_values: {
        file_name: file.name,
        total_rows: parsed.totalRows,
        imported_rows: importedCount,
        skipped_rows: skippedCount,
        rejected_rows: rejectedCount,
        assignments_created: assignmentsCreated,
      },
    });

    return NextResponse.json({
      job,
      summary: {
        totalRows: parsed.totalRows,
        importedRows: importedCount,
        skippedRows: skippedCount,
        rejectedRows: rejectedCount,
        assignmentsCreated,
      },
      issues: runtimeIssues,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
