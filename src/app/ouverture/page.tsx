import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CountdownView } from '@/components/public/CountdownView';
import { isSiteOpen, SITE_LAUNCH_AT } from '@/lib/site-launch';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Ouverture prochaine | Opening soon',
  robots: { index: false, follow: false },
};

export default function OpeningPage() {
  if (isSiteOpen()) {
    redirect('/');
  }

  return <CountdownView targetTime={SITE_LAUNCH_AT} initialTime={Date.now()} />;
}
