import type { Metadata } from 'next';
import { Lock } from 'lucide-react';
import { FormShell } from '@/components/layout/FormShell';
import { ParrainSelectionPortal } from '@/components/public/ParrainSelectionPortal';
import { requireAuthenticatedParrain } from '@/lib/parrain-auth';

export const metadata: Metadata = {
  title: 'Choisissez vos filleuls',
  description: 'Espace réservé — Retrouvez votre profil et sélectionnez vos filleuls.',
};

export default async function ChoisirFilleulsPage({
  searchParams,
}: {
  searchParams: Promise<{ lien?: string; wa_error?: string }>;
}) {
  const params = await searchParams;
  const lien = params.lien?.trim() || null;
  const waError = params.wa_error?.trim() || null;
  let hasParrainSession = false;
  try {
    await requireAuthenticatedParrain();
    hasParrainSession = true;
  } catch {
    hasParrainSession = false;
  }
  const canAccessPortal = Boolean(lien || hasParrainSession);

  return (
    <FormShell>
      {!canAccessPortal ? (
        <div className="mx-auto max-w-xl px-4 py-20 text-center sm:px-6">
          <div className="rounded-panel border border-surface-border bg-white p-8 shadow-subtle">
            <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-full bg-bordeaux-light text-bordeaux-primary">
              <Lock className="h-6 w-6" strokeWidth={1.6} />
            </div>
            <h1 className="mt-4 font-serif text-2xl font-medium text-ink">
              {waError === 'suspended'
                ? 'Accès parrain suspendu'
                : 'Accès réservé par lien officiel'}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
              {waError === 'suspended'
                ? 'Votre accès à la campagne a été suspendu par l’administration. Contactez le Club GI.'
                : 'Ce formulaire est uniquement accessible via le lien officiel transmis par l’administration du Club GI.'}
            </p>
          </div>
        </div>
      ) : (
        <ParrainSelectionPortal formToken={lien} />
      )}
    </FormShell>
  );
}
