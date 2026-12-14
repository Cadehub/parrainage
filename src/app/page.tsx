import type { Metadata } from 'next';
import type { PublicStats } from '@/types/database';
import { CountdownView } from '@/components/public/CountdownView';
import { PublicHeader } from '@/components/layout/PublicHeader';
import { PublicFooter } from '@/components/layout/PublicFooter';
import { HomeView } from '@/components/public/HomeView';
import { getPlatformSettings } from '@/lib/settings';
import { isSupabaseServiceConfigured } from '@/lib/supabase/config';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { isSiteOpen, SITE_LAUNCH_AT } from '@/lib/site-launch';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  if (!isSiteOpen()) {
    return {
      title: 'Ouverture prochaine | Opening soon',
      robots: { index: false, follow: false },
    };
  }

  return {};
}

async function loadPublicStats(): Promise<PublicStats> {
  if (!isSupabaseServiceConfigured()) {
    return {
      configured: false,
      has_data: false,
      total_parrains: 0,
      total_filleuls: 0,
      total_assignments: 0,
    };
  }

  try {
    const supabase = createServiceSupabaseClient();
    const [parrainsRes, filleulsRes, assignmentsRes] = await Promise.all([
      supabase.from('participants').select('id', { count: 'exact', head: true }).eq('role', 'PARRAIN'),
      supabase.from('participants').select('id', { count: 'exact', head: true }).eq('role', 'FILLEUL'),
      supabase.from('assignments').select('id', { count: 'exact', head: true }).eq('status', 'ACTIVE'),
    ]);

    if (parrainsRes.error || filleulsRes.error || assignmentsRes.error) {
      throw new Error('Failed to load public stats from Supabase');
    }

    const total_parrains = parrainsRes.count ?? 0;
    const total_filleuls = filleulsRes.count ?? 0;
    const total_assignments = assignmentsRes.count ?? 0;

    return {
      configured: true,
      has_data: total_parrains > 0 || total_filleuls > 0 || total_assignments > 0,
      total_parrains,
      total_filleuls,
      total_assignments,
    };
  } catch {
    return {
      configured: false,
      has_data: false,
      total_parrains: 0,
      total_filleuls: 0,
      total_assignments: 0,
    };
  }
}

export default async function HomePage() {
  if (!isSiteOpen()) {
    return <CountdownView targetTime={SITE_LAUNCH_AT} initialTime={Date.now()} />;
  }

  const [stats, settings] = await Promise.all([loadPublicStats(), getPlatformSettings()]);

  return (
    <div className="flex min-h-screen flex-col">
      <PublicHeader />
      <div className="flex-1">
        <HomeView stats={stats} settings={settings} />
      </div>
      <PublicFooter />
    </div>
  );
}
