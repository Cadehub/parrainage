'use client';

import Link from 'next/link';
import { PublicShell } from '@/components/layout/PublicShell';
import { useLanguage } from '@/components/providers/LanguageProvider';

export default function NotFoundPage() {
  const { dict } = useLanguage();

  return (
    <PublicShell>
      <div className="mx-auto max-w-xl px-4 py-24 text-center">
        <p className="font-mono text-sm font-medium text-gold-dark">404</p>
        <h1 className="mt-2 font-serif text-3xl font-medium text-ink">
          {dict.notFound.title}
        </h1>
        <p className="mt-3 text-sm text-ink-secondary">
          {dict.notFound.description}
        </p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <Link
            href="/"
            className="rounded-control bg-bordeaux-primary px-5 py-2.5 text-sm font-medium text-white hover:bg-bordeaux-institutional"
          >
            {dict.notFound.backHome}
          </Link>
          <Link
            href="/recherche"
            className="rounded-control border border-surface-border bg-white px-5 py-2.5 text-sm font-medium text-ink hover:bg-surface-secondary"
          >
            {dict.notFound.searchProfile}
          </Link>
        </div>
      </div>
    </PublicShell>
  );
}
