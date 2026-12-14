import { notFound } from 'next/navigation';
import { AdminLoginForm } from '@/components/admin/AdminLoginForm';
import { getAdminPortalHash } from '@/lib/admin-portal';

export const dynamic = 'force-dynamic';

export default async function HashedAdminConnectPage({
  params,
}: {
  params: Promise<{ portalHash: string }>;
}) {
  const { portalHash } = await params;
  const expected = getAdminPortalHash();

  if (portalHash !== expected) {
    notFound();
  }

  return <AdminLoginForm />;
}
