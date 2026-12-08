'use client';

import Link from 'next/link';
import { ArrowRight, FileCheck2, GraduationCap, Users } from 'lucide-react';
import { PublicShell } from '@/components/layout/PublicShell';
import { useLanguage } from '@/components/providers/LanguageProvider';

export default function SearchChoicePage() {
  const { dict } = useLanguage();

  return (
    <PublicShell>
      <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 sm:py-16">
        <div className="max-w-2xl">
          <h1 className="signature-rule font-serif text-3xl font-medium text-ink sm:text-4xl">
            {dict.search.chooseTitle}
          </h1>
          <p className="mt-4 text-base leading-relaxed text-ink-secondary">
            {dict.search.chooseSubtitle}
          </p>
        </div>

        <div className="mt-10 grid gap-6 md:grid-cols-2">
          <Link
            href="/recherche/filleul"
            className="group flex flex-col justify-between rounded-panel border-2 border-bordeaux-primary bg-bordeaux-primary p-7 text-white shadow-elevated transition-colors hover:bg-bordeaux-institutional"
          >
            <div>
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-control bg-white/12 text-gold">
                <GraduationCap className="h-6 w-6" strokeWidth={1.6} />
              </span>
              <h2 className="mt-6 font-serif text-2xl font-medium text-white">
                {dict.home.cardFilleulTitle}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-white/80">
                {dict.home.cardFilleulDesc}
              </p>
            </div>
            <div className="mt-8 inline-flex items-center gap-2 text-sm font-medium text-gold">
              <span>{dict.home.cardFilleulAction}</span>
              <ArrowRight
                className="h-4 w-4 transition-transform group-hover:translate-x-1"
                strokeWidth={1.75}
              />
            </div>
          </Link>

          <Link
            href="/recherche/parrain"
            className="group flex flex-col justify-between rounded-panel border border-bordeaux-primary/25 bg-white p-7 text-ink shadow-subtle transition-colors hover:border-bordeaux-primary hover:bg-bordeaux-tint"
          >
            <div>
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-control bg-bordeaux-light text-bordeaux-primary">
                <Users className="h-6 w-6" strokeWidth={1.6} />
              </span>
              <h2 className="mt-6 font-serif text-2xl font-medium text-ink">
                {dict.home.cardParrainTitle}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
                {dict.home.cardParrainDesc}
              </p>
            </div>
            <div className="mt-8 inline-flex items-center gap-2 text-sm font-medium text-bordeaux-primary">
              <span>{dict.home.cardParrainAction}</span>
              <ArrowRight
                className="h-4 w-4 transition-transform group-hover:translate-x-1"
                strokeWidth={1.75}
              />
            </div>
          </Link>
        </div>

        <div className="mt-8 rounded-card border border-surface-border bg-surface-subtle p-5">
          <Link
            href="/attestation"
            className="flex items-center justify-between gap-4 text-sm font-medium text-bordeaux-primary hover:text-bordeaux-institutional"
          >
            <span className="inline-flex items-center gap-2.5">
              <FileCheck2 className="h-4 w-4 text-gold-dark" strokeWidth={1.6} />
              <span>{dict.home.quickAttestationLink}</span>
            </span>
            <ArrowRight className="h-4 w-4" strokeWidth={1.6} />
          </Link>
        </div>
      </div>
    </PublicShell>
  );
}
