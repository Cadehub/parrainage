import { NextRequest, NextResponse } from 'next/server';
import type { Participant, ParticipantRole } from '@/types/database';
import { requireAdmin } from '@/lib/auth';
import {
  parseCsvBuffer,
  suggestColumnMapping,
  validateCsvRows,
} from '@/lib/csv-engine';
import { AppError, handleApiError } from '@/lib/errors';
import { createServiceSupabaseClient, fetchAllRows } from '@/lib/supabase/admin';
import { csvColumnMappingSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

const MAX_CSV_BYTES = 20 * 1024 * 1024; // 20 Mo

export async function POST(request: NextRequest) {
  try {
    await requireAdmin('EDITOR');

    const formData = await request.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      throw new AppError('Aucun fichier CSV fourni.', 400, 'MISSING_FILE');
    }

    if (file.size === 0) {
      throw new AppError('Le fichier CSV est vide.', 400, 'EMPTY_FILE');
    }
    if (file.size > MAX_CSV_BYTES) {
      throw new AppError('Le fichier dépasse la taille maximale autorisée (10 Mo).', 400, 'FILE_TOO_LARGE');
    }

    const buffer = new Uint8Array(await file.arrayBuffer());
    const delimiterRaw = formData.get('delimiter');
    const forcedDelimiter =
      delimiterRaw === ',' || delimiterRaw === ';' || delimiterRaw === '\t'
        ? delimiterRaw
        : undefined;

    const parsed = parseCsvBuffer(buffer, forcedDelimiter);
    if (parsed.headers.length === 0) {
      throw new AppError('Aucune colonne détectée dans ce fichier CSV.', 400, 'EMPTY_CSV');
    }

    const suggestedMapping = suggestColumnMapping(parsed.headers);
    const mappingRaw = formData.get('mapping');
    const inspectOnly = formData.get('inspectOnly') === 'true';

    if (inspectOnly || !mappingRaw) {
      return NextResponse.json({
        fileName: file.name,
        encoding: parsed.encoding,
        delimiter: parsed.delimiter,
        headers: parsed.headers,
        totalRows: parsed.totalRows,
        suggestedMapping,
        sampleRows: parsed.rows.slice(0, 8),
      });
    }

    const mapping = csvColumnMappingSchema.parse(JSON.parse(String(mappingRaw)));
    const defaultRoleRaw = formData.get('defaultRole');
    const defaultRole: ParticipantRole | null =
      defaultRoleRaw === 'PARRAIN' || defaultRoleRaw === 'FILLEUL' ? defaultRoleRaw : null;
    const updateExisting = formData.get('updateExisting') === 'true';

    // Charge tous les téléphones et références externes existants (paginé > 1 000 lignes) pour la détection de doublons (lecture seule)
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
      { errorMessage: 'Impossible de charger les participants existants pour validation.' }
    );

    const existingByPhone = new Map<string, Pick<Participant, 'id' | 'role' | 'full_name'>>();
    const existingByRef = new Map<string, Pick<Participant, 'id' | 'role' | 'full_name'>>();

    for (const row of existingRows) {
      if (row.normalized_phone) {
        existingByPhone.set(row.normalized_phone, row);
      }
      if (row.external_ref) {
        existingByRef.set(row.external_ref.toLowerCase(), row);
      }
    }

    const report = validateCsvRows({
      rows: parsed.rows,
      mapping,
      defaultRole,
      existingByPhone,
      existingByRef,
      updateExisting,
    });

    return NextResponse.json({
      fileName: file.name,
      encoding: parsed.encoding,
      delimiter: parsed.delimiter,
      headers: parsed.headers,
      totalRows: parsed.totalRows,
      summary: {
        valid: report.validRows.length,
        skipped: report.skippedRows.length,
        rejected: report.rejectedRowNumbers.length,
        duplicatePhonesInFile: report.duplicatePhonesInFile.length,
        existingInDb: report.existingPhonesInDb.length,
      },
      issues: report.issues,
      previewRows: report.previewRows,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
