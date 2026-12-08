'use client';

import Link from 'next/link';
import { OfficialLogos } from '@/components/brand/OfficialLogos';
import { LanguageSwitcher } from '@/components/brand/LanguageSwitcher';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useSettings } from '@/components/providers/SettingsProvider';

export function PublicFooter() {
  const { dict } = useLanguage();
  const { settings } = useSettings();

  return (
    <footer className="border-t border-bordeaux-primary/15 bg-bordeaux-primary text-white">
      <div className="h-1 w-full bg-gold" aria-hidden="true" />
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid gap-10 md:grid-cols-12">
          {/* Institutional brand */}
          <div className="md:col-span-5">
            <OfficialLogos size="md" surface="framed" />
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-white/80">
              {dict.footer.description}
            </p>
          </div>

          {/* Navigation */}
          <div className="md:col-span-2">
            <h3 className="text-sm font-medium text-gold">{dict.footer.navigationTitle}</h3>
            <ul className="mt-3 space-y-2 text-sm text-white/80">
              <li>
                <Link href="/" className="transition-colors hover:text-white">
                  {dict.nav.home}
                </Link>
              </li>
              <li>
                <Link href="/recherche" className="transition-colors hover:text-white">
                  {dict.nav.search}
                </Link>
              </li>
              <li>
                <Link href="/attestation" className="transition-colors hover:text-white">
                  {dict.nav.attestation}
                </Link>
              </li>
              <li>
                <Link href="/a-propos" className="transition-colors hover:text-white">
                  {dict.nav.about}
                </Link>
              </li>
            </ul>
          </div>

          {/* Quick Access */}
          <div className="md:col-span-3">
            <h3 className="text-sm font-medium text-gold">{dict.footer.accessTitle}</h3>
            <ul className="mt-3 space-y-2 text-sm text-white/80">
              <li>
                <Link href="/recherche/filleul" className="transition-colors hover:text-white">
                  {dict.nav.findParrain}
                </Link>
              </li>
              <li>
                <Link href="/recherche/parrain" className="transition-colors hover:text-white">
                  {dict.nav.findFilleuls}
                </Link>
              </li>
              <li>
                <Link href="/admin/login" className="transition-colors hover:text-white">
                  {dict.nav.admin}
                </Link>
              </li>
            </ul>
          </div>

          {/* Language */}
          <div className="md:col-span-2">
            <h3 className="text-sm font-medium text-gold">{dict.footer.languageTitle}</h3>
            <div className="mt-3">
              <LanguageSwitcher />
            </div>
          </div>
        </div>

        <div className="mt-10 flex flex-col items-start justify-between gap-3 border-t border-white/15 pt-6 text-xs text-white/70 sm:flex-row sm:items-center">
          <p>{dict.footer.copyright}</p>
          <p className="font-mono tabular-nums">
            {settings.seal_label} • {settings.academic_year}
          </p>
        </div>
      </div>
    </footer>
  );
}
