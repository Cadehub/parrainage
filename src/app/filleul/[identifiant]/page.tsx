import { PublicShell } from '@/components/layout/PublicShell';
import { FilleulProfileView } from '@/components/public/FilleulProfileView';
import { safeDecodeURIComponent } from '@/lib/utils';

export default async function FilleulResultPage({
  params,
}: {
  params: Promise<{ identifiant: string }>;
}) {
  const { identifiant } = await params;
  return (
    <PublicShell>
      <FilleulProfileView token={safeDecodeURIComponent(identifiant)} />
    </PublicShell>
  );
}
