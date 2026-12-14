import { NextResponse } from 'next/server';
import type { PublicStats } from '@/types/database';
import { isSupabaseServiceConfigured } from '@/lib/supabase/config';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { isPublicAttributionPublished } from '@/lib/public-visibility';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!isSupabaseServiceConfigured()) {
    const empty: PublicStats = {
      configured: false,
      has_data: false,
      total_parrains: 0,
      total_filleuls: 0,
      total_assignments: 0,
    };
    return NextResponse.json(empty);
  }

  try {
    const supabase = createServiceSupabaseClient();

    const [parrainsRes, filleulsRes, assignmentsRes, published] = await Promise.all([
      supabase.from('participants').select('id', { count: 'exact', head: true }).eq('role', 'PARRAIN'),
      supabase.from('participants').select('id', { count: 'exact', head: true }).eq('role', 'FILLEUL'),
      supabase.from('assignments').select('id', { count: 'exact', head: true }).eq('status', 'ACTIVE'),
      isPublicAttributionPublished(supabase),
    ]);

    if (parrainsRes.error || filleulsRes.error || assignmentsRes.error) {
      throw new Error('Failed to load public stats from Supabase');
    }

    const total_parrains = parrainsRes.count ?? 0;
    const total_filleuls = filleulsRes.count ?? 0;
    const total_assignments = published ? (assignmentsRes.count ?? 0) : 0;

    const payload: PublicStats = {
      configured: true,
      has_data: total_parrains > 0 || total_filleuls > 0 || total_assignments > 0,
      total_parrains,
      total_filleuls,
      total_assignments,
    };

    return NextResponse.json(payload);
  } catch {
    const fallback: PublicStats = {
      configured: false,
      has_data: false,
      total_parrains: 0,
      total_filleuls: 0,
      total_assignments: 0,
    };
    return NextResponse.json(fallback);
  }
}
