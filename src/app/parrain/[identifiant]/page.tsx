import { PublicShell } from '@/components/layout/PublicShell';
import { ParrainProfileView } from '@/components/public/ParrainProfileView';
import { safeDecodeURIComponent } from '@/lib/utils';

export default async function ParrainResultPage({
  params,
}: {
  params: Promise<{ identifiant: string }>;
}) {
  const { identifiant } = await params;
  return (
    <PublicShell>
      <ParrainProfileView token={safeDecodeURIComponent(identifiant)} />
    </PublicShell>
  );
}
