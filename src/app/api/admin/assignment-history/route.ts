import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    await requireAdmin('VIEWER');
    const supabase = createServiceSupabaseClient();

    const { searchParams } = new URL(request.url);
    const filleulId = searchParams.get('filleulId')?.trim() ?? '';
    const action = searchParams.get('action')?.trim() ?? '';
    const page = Math.max(1, Number.parseInt(searchParams.get('page') ?? '1', 10) || 1);
    const pageSize = Math.min(
      100,
      Math.max(10, Number.parseInt(searchParams.get('pageSize') ?? '25', 10) || 25)
    );
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    let query = supabase
      .from('assignment_history')
      .select(
        'id, filleul_id, previous_assignment_id, new_assignment_id, previous_parrain_id, previous_parrain_name, previous_parrain_phone, new_parrain_id, new_parrain_name, new_parrain_phone, action, reason, admin_id, changed_at, filleul:participants!assignment_history_filleul_id_fkey(id, full_name, filiere, niveau, phone, phone_raw), admin:admin_profiles!assignment_history_admin_id_fkey(id, full_name, email, role)',
        { count: 'exact' }
      );

    if (filleulId) query = query.eq('filleul_id', filleulId);
    if (action) query = query.eq('action', action);

    const { data, count, error } = await query
      .order('changed_at', { ascending: false })
      .range(from, to);

    if (error) {
      throw new AppError(
        'Impossible de charger l’historique des modifications d’attributions.',
        500,
        'DB_ERROR'
      );
    }

    return NextResponse.json({
      items: data ?? [],
      total: count ?? 0,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil((count ?? 0) / pageSize)),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
