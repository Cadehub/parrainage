import React from 'react';
import { OfficialLogos } from '@/components/brand/OfficialLogos';
import { LanguageSwitcher } from '@/components/brand/LanguageSwitcher';
import { ItSupportButton } from '@/components/public/ItSupportButton';

/**
 * Enveloppe dédiée au formulaire de choix des filleuls (/choisir).
 * Aucun lien ni redirection vers le site public.
 */
export function FormShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <header className="sticky top-0 z-40 border-b border-surface-border bg-white/95 backdrop-blur-sm">
        <div className="h-1 w-full bg-bordeaux-institutional" aria-hidden="true" />
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-3.5 sm:gap-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <OfficialLogos size="sm" />
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold leading-tight text-bordeaux-primary sm:text-sm">
                Club GI • IUT de Douala
              </p>
              <p className="truncate text-[11px] leading-tight text-ink-secondary">
                Formulaire officiel de parrainage
              </p>
            </div>
          </div>
          <LanguageSwitcher />
        </div>
      </header>

      <main id="main-content" className="flex-1 pb-20 sm:pb-8">
        {children}
      </main>

      <footer className="border-t border-bordeaux-primary/15 bg-bordeaux-primary text-white">
        <div className="h-1 w-full bg-gold" aria-hidden="true" />
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-4 py-5 text-xs text-white/80 sm:flex-row sm:px-6 lg:px-8">
          <p>Département Génie Informatique — IUT de l’Université de Douala</p>
          <p className="font-mono">Club GI</p>
        </div>
      </footer>
      <ItSupportButton variant="floating" />
    </div>
  );
}
