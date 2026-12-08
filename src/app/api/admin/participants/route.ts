import { NextRequest, NextResponse } from 'next/server';
import type { Participant } from '@/types/database';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import {
  looksLikePhoneQuery,
  normalizeName,
  normalizePhone,
  sanitizePostgrestFilterValue,
} from '@/lib/normalization';
import { createServiceSupabaseClient, fetchAllRows } from '@/lib/supabase/admin';
import { participantCreateSchema } from '@/lib/validation';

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
    if (filiere) {
      query = query.eq('filiere', filiere);
    }
    if (niveau) {
      query = query.eq('niveau', niveau);
    }
    if (langue === 'FR' || langue === 'EN') {
      query = query.eq('langue', langue);
    }

    if (search) {
      if (looksLikePhoneQuery(search)) {
        const phoneRes = normalizePhone(search);
        const digits = search.replace(/\D/g, '');
        if (phoneRes.valid && phoneRes.normalized) {
          query = query.eq('normalized_phone', phoneRes.normalized);
        } else if (digits) {
          query = query.ilike('normalized_phone', `%${digits}%`);
        }
      } else {
        const norm = sanitizePostgrestFilterValue(normalizeName(search));
        const safeRaw = sanitizePostgrestFilterValue(search);
        if (norm && safeRaw) {
          query = query.or(`normalized_name.ilike.%${norm}%,normalized_phone.ilike.%${safeRaw}%`);
        } else if (norm) {
          query = query.ilike('normalized_name', `%${norm}%`);
        } else if (safeRaw) {
          query = query.ilike('normalized_phone', `%${safeRaw}%`);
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

    // Récupère les valeurs distinctes de filtres (filières & niveaux existants) sur toute la table
    const facets = await fetchAllRows<{ filiere: string | null; niveau: string | null }>(
      (from, to) =>
        supabase
          .from('participants')
          .select('filiere, niveau')
          .order('id', { ascending: true })
          .range(from, to),
      { errorMessage: 'Erreur lors du chargement des filtres participants.' }
    );

    const filieres = Array.from(new Set(facets.map((f) => f.filiere).filter((v): v is string => Boolean(v)))).sort();
    const niveaux = Array.from(new Set(facets.map((f) => f.niveau).filter((v): v is string => Boolean(v)))).sort();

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

    const phoneRes = normalizePhone(parsed.phone);
    if (!phoneRes.valid || !phoneRes.normalized || !phoneRes.display) {
      throw new AppError(phoneRes.reason ?? 'Numéro de téléphone invalide.', 400, 'INVALID_PHONE');
    }

    const supabase = createServiceSupabaseClient();

    const insertPayload = {
      external_ref: parsed.external_ref || null,
      full_name: parsed.full_name,
      normalized_name: normalizeName(parsed.full_name),
      phone: phoneRes.display,
      normalized_phone: phoneRes.normalized,
      role: parsed.role,
      filiere: parsed.filiere,
      niveau: parsed.niveau,
      langue: parsed.langue,
      sexe: parsed.sexe ?? null,
      formation: parsed.formation || null,
      salle: parsed.salle || null,
      notes: parsed.notes || null,
    };

    const { data, error } = await supabase
      .from('participants')
      .insert(insertPayload)
      .select('*')
      .single<Participant>();

    if (error) {
      if (error.code === '23505') {
        throw new AppError(
          'Un participant avec ce numéro de téléphone ou cette référence externe existe déjà.',
          409,
          'DUPLICATE_PARTICIPANT'
        );
      }
      throw new AppError('Impossible de créer ce participant.', 500, 'DB_ERROR');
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
