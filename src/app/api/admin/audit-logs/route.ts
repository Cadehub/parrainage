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
    const entityType = searchParams.get('entityType') ?? '';
    const action = searchParams.get('action') ?? '';
    const page = Math.max(1, Number.parseInt(searchParams.get('page') ?? '1', 10) || 1);
    const pageSize = Math.min(100, Math.max(10, Number.parseInt(searchParams.get('pageSize') ?? '25', 10) || 25));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    let query = supabase
      .from('audit_logs')
      .select(
        'id, admin_id, action, entity_type, entity_id, previous_values, new_values, metadata, created_at, admin:admin_profiles(id, full_name, email, role)',
        { count: 'exact' }
      );

    if (entityType) query = query.eq('entity_type', entityType);
    if (action) query = query.eq('action', action);

    const { data, count, error } = await query
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) {
      throw new AppError('Impossible de charger le journal d’audit.', 500, 'DB_ERROR');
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
