import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireAdmin('VIEWER');
    const supabase = createServiceSupabaseClient();

    const { data, error } = await supabase
      .from('import_jobs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(25);

    if (error) {
      throw new AppError('Impossible de charger l’historique des importations.', 500, 'DB_ERROR');
    }

    return NextResponse.json({ jobs: data ?? [] });
  } catch (error) {
    return handleApiError(error);
  }
}
