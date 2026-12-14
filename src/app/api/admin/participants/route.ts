import { NextRequest, NextResponse } from 'next/server';
import type { Participant } from '@/types/database';
import { requireAdmin } from '@/lib/auth';
import { canonicalizeFiliereForDb } from '@/lib/campaign-rules';
import { AppError, handleApiError } from '@/lib/errors';
import {
  looksLikePhoneQuery,
  normalizeName,
  normalizePhone,
  sanitizePostgrestFilterValue,
} from '@/lib/normalization';
import { createServiceSupabaseClient, fetchAllRows } from '@/lib/supabase/admin';
import { normalizePhoneForStorage, participantCreateSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

const ALLOWED_SORT_COLUMNS = new Set([
  'full_name',
  'role',
  'filiere',
  'niveau',
  'langue',
  'created_at',
  'updated_at',
]);

export async function GET(request: NextRequest) {
  try {
    await requireAdmin('VIEWER');
    const supabase = createServiceSupabaseClient();

    const { searchParams } = new URL(request.url);
    const search = (searchParams.get('search') ?? '').trim();
    const role = searchParams.get('role') ?? '';
    const filiere = searchParams.get('filiere') ?? '';
    const niveau = searchParams.get('niveau') ?? '';
    const langue = searchParams.get('langue') ?? '';
    const missingInfo = searchParams.get('missingInfo') === '1';
    const missingName = searchParams.get('missingName') === '1';
    const missingPhone = searchParams.get('missingPhone') === '1';
    const missingNameOrPhone = searchParams.get('missingNameOrPhone') === '1';
    const sortBy = ALLOWED_SORT_COLUMNS.has(searchParams.get('sortBy') ?? '')
      ? (searchParams.get('sortBy') as string)
      : 'created_at';
    const sortOrder = searchParams.get('sortOrder') === 'asc';
    const page = Math.max(1, Number.parseInt(searchParams.get('page') ?? '1', 10) || 1);
    const pageSize = Math.min(100, Math.max(5, Number.parseInt(searchParams.get('pageSize') ?? '20', 10) || 20));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    let query = supabase
      .from('participants')
      .select('*', { count: 'exact' });

    if (role === 'PARRAIN' || role === 'FILLEUL') {
      query = query.eq('role', role);
    }
    if (filiere === '__MISSING__') {
      query = query.is('filiere', null);
    } else if (filiere) {
      query = query.eq('filiere', filiere);
    }
    if (niveau) {
      query = query.eq('niveau', niveau);
    }
    if (langue === 'FR' || langue === 'EN') {
      query = query.eq('langue', langue);
    }
    if (missingInfo) {
      query = query.or('full_name.is.null,phone.is.null,filiere.is.null,is_ambiguous.eq.true');
    }
    if (missingName) {
      query = query.is('full_name', null);
    }
    if (missingPhone) {
      query = query.is('phone', null);
    }
    if (missingNameOrPhone) {
      query = query.or('full_name.is.null,phone.is.null');
    }

    if (search) {
      if (looksLikePhoneQuery(search)) {
        const phoneRes = normalizePhone(search);
        const digits = sanitizePostgrestFilterValue(search.replace(/\D/g, ''));
        if (phoneRes.valid && phoneRes.normalized) {
          query = query.or(
            `normalized_phone.eq.${phoneRes.normalized},secondary_normalized_phones.cs.{${phoneRes.normalized}}`
          );
        } else if (digits) {
          query = query.or(`normalized_phone.ilike.%${digits}%,phone_raw.ilike.%${digits}%`);
        }
      } else {
        const norm = sanitizePostgrestFilterValue(normalizeName(search));
        const safeRaw = sanitizePostgrestFilterValue(search);
        if (norm && safeRaw) {
          query = query.or(
            `normalized_name.ilike.%${norm}%,normalized_phone.ilike.%${safeRaw}%,phone_raw.ilike.%${safeRaw}%`
          );
        } else if (norm) {
          query = query.ilike('normalized_name', `%${norm}%`);
        } else if (safeRaw) {
          query = query.or(`normalized_phone.ilike.%${safeRaw}%,phone_raw.ilike.%${safeRaw}%`);
        }
      }
    }

    const { data, count, error } = await query
      .order(sortBy, { ascending: sortOrder })
      .order('id', { ascending: true })
      .range(from, to);

    if (error) {
      throw new AppError('Erreur lors du chargement des participants.', 500, 'DB_ERROR');
    }

    const facets = await fetchAllRows<{ filiere: string | null; niveau: string | null }>(
      (fFrom, fTo) =>
        supabase
          .from('participants')
          .select('filiere, niveau')
          .order('id', { ascending: true })
          .range(fFrom, fTo),
      { errorMessage: 'Erreur lors du chargement des filtres participants.' }
    );

    const filieres = Array.from(
      new Set(facets.map((f) => f.filiere).filter((v): v is string => Boolean(v)))
    ).sort();
    const niveaux = Array.from(
      new Set(facets.map((f) => f.niveau).filter((v): v is string => Boolean(v)))
    ).sort();

    return NextResponse.json({
      items: (data ?? []) as Participant[],
      total: count ?? 0,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil((count ?? 0) / pageSize)),
      facets: { filieres, niveaux },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin('EDITOR');
    const body = await request.json();
    const parsed = participantCreateSchema.parse(body);

    const phoneStored = normalizePhoneForStorage(parsed.phone);
    const supabase = createServiceSupabaseClient();

    const insertPayload = {
      external_ref: parsed.external_ref || null,
      full_name: parsed.full_name || null,
      normalized_name: parsed.full_name ? normalizeName(parsed.full_name) : null,
      phone: phoneStored.phone,
      phone_raw: phoneStored.phone_raw,
      normalized_phone: phoneStored.normalized_phone,
      secondary_normalized_phones: phoneStored.secondary_normalized_phones,
      role: parsed.role,
      filiere: canonicalizeFiliereForDb(parsed.filiere),
      niveau: parsed.niveau || null,
      langue: parsed.langue ?? null,
      sexe: parsed.sexe ?? null,
      formation: parsed.formation || null,
      salle: parsed.salle || null,
      notes: parsed.notes || null,
      is_ambiguous: parsed.is_ambiguous ?? false,
      ambiguity_note: parsed.ambiguity_note || null,
    };

    if (insertPayload.normalized_name || insertPayload.normalized_phone) {
      const dupConds: string[] = [];
      if (insertPayload.normalized_name) {
        dupConds.push(`normalized_name.eq.${sanitizePostgrestFilterValue(insertPayload.normalized_name)}`);
      }
      if (insertPayload.normalized_phone) {
        dupConds.push(`normalized_phone.eq.${sanitizePostgrestFilterValue(insertPayload.normalized_phone)}`);
      }
      const { data: dupCheck } = await supabase
        .from('participants')
        .select('id, full_name, normalized_phone')
        .or(dupConds.join(','))
        .limit(1);
      const firstDup = dupCheck?.[0];
      if (firstDup) {
        throw new AppError(
          `Un participant existe déjà avec ce nom ou ce numéro (${firstDup.full_name ?? firstDup.normalized_phone}).`,
          409,
          'DUPLICATE_PARTICIPANT'
        );
      }
    }

    const { data, error } = await supabase
      .from('participants')
      .insert(insertPayload)
      .select('*')
      .single<Participant>();

    if (error) {
      if (error.code === '23505') {
        throw new AppError(
          'Un participant existe déjà avec ce nom, ce numéro de téléphone ou ce matricule.',
          409,
          'DUPLICATE_PARTICIPANT'
        );
      }
      throw new AppError('Impossible de créer ce participant.', 500, 'DB_ERROR');
    }

    if (data.normalized_phone) {
      await supabase.from('whatsapp_consents').upsert(
        {
          participant_id: data.id,
          phone_e164: data.normalized_phone,
          status: 'GRANTED',
          category: 'OFFICIAL_SPONSORSHIP',
          consent_source: 'ADMIN_OFFICIALLY_ENROLLED',
          consented_at: new Date().toISOString(),
          policy_version: 'v1-2026',
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'participant_id' }
      );
    }

    await supabase.from('audit_logs').insert({
      admin_id: admin.id,
      action: 'PARTICIPANT_CREATED',
      entity_type: 'participant',
      entity_id: data.id,
      new_values: insertPayload,
    });

    return NextResponse.json({ participant: data }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
