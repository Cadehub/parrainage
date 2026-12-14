import React from 'react';
import { PublicHeader } from '@/components/layout/PublicHeader';
import { PublicFooter } from '@/components/layout/PublicFooter';
import { ItSupportButton } from '@/components/public/ItSupportButton';

export function PublicShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <PublicHeader />
      <main id="main-content" className="flex-1 pb-20 sm:pb-0">
        {children}
      </main>
      <PublicFooter />
      <ItSupportButton variant="floating" />
    </div>
  );
}
