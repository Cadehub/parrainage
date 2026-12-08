import { PublicShell } from '@/components/layout/PublicShell';
import { AboutView } from '@/components/public/AboutView';
import { getPlatformSettings } from '@/lib/settings';

export const dynamic = 'force-dynamic';

export default async function AboutPage() {
  const settings = await getPlatformSettings();
  return (
    <PublicShell>
      <AboutView settings={settings} />
    </PublicShell>
  );
}
