'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import { OfficialLogos } from '@/components/brand/OfficialLogos';
import { LanguageSwitcher } from '@/components/brand/LanguageSwitcher';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useSettings } from '@/components/providers/SettingsProvider';
import { cn } from '@/lib/utils';

export function PublicHeader() {
  const pathname = usePathname();
  const { dict } = useLanguage();
  const { settings } = useSettings();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems = [
    { href: '/', label: dict.nav.home },
    { href: '/recherche', label: dict.nav.search },
    { href: '/attestation', label: dict.nav.attestation },
  ];

  const isActive = (href: string) =>
    href === '/' ? pathname === '/' : pathname.startsWith(href);

  return (
    <header className="sticky top-0 z-40 border-b border-surface-border bg-white/95 backdrop-blur-sm">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-control focus:bg-bordeaux-primary focus:px-3 focus:py-2 focus:text-xs focus:text-white"
      >
        {dict.nav.skipToContent}
      </a>
      {/* Fine institutional top bar */}
      <div className="h-1 w-full bg-bordeaux-institutional" aria-hidden="true" />
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-3.5 sm:gap-4 sm:px-6 lg:px-8">
        <Link
          href="/"
          className="flex min-w-0 items-center gap-2 focus-visible:rounded-control sm:gap-3"
          onClick={() => setMobileOpen(false)}
        >
          <OfficialLogos size="sm" />
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold leading-tight text-bordeaux-primary sm:text-sm">
              {dict.common.brandShort}
            </p>
            <p className="hidden truncate text-xs leading-tight text-ink-secondary sm:block">
              {dict.common.academicYearLabel} {settings.academic_year}
            </p>
            <p className="truncate font-mono text-[10px] leading-tight text-ink-secondary sm:hidden">
              {settings.academic_year}
            </p>
          </div>
        </Link>

        {/* Desktop navigation */}
        <nav aria-label={dict.nav.mainNavAria} className="hidden items-center gap-1 md:flex">
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                'rounded-control px-3.5 py-2 text-sm font-medium transition-colors duration-150',
                isActive(item.href)
                  ? 'bg-bordeaux-light text-bordeaux-primary'
                  : 'text-ink-secondary hover:bg-surface-secondary hover:text-bordeaux-primary'
              )}
            >
              {item.label}
            </Link>
          ))}
        </nav>

        {/* Right actions */}
        <div className="hidden items-center gap-3 md:flex">
          <LanguageSwitcher />
        </div>

        {/* Mobile controls */}
        <div className="flex items-center gap-2 md:hidden">
          <LanguageSwitcher />
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? dict.nav.menuClose : dict.nav.menuOpen}
            className="inline-flex h-10 w-10 items-center justify-center rounded-control border border-surface-border text-ink hover:bg-surface-secondary"
          >
            {mobileOpen ? (
              <X className="h-5 w-5" strokeWidth={1.6} />
            ) : (
              <Menu className="h-5 w-5" strokeWidth={1.6} />
            )}
          </button>
        </div>
      </div>

      {/* Mobile menu */}
      {mobileOpen && (
        <div className="border-t border-surface-border bg-white px-4 py-4 md:hidden">
          <nav className="flex flex-col gap-1" aria-label={dict.nav.mobileNavAria}>
            {navItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  'rounded-control px-3.5 py-2.5 text-sm font-medium transition-colors',
                  isActive(item.href)
                    ? 'bg-bordeaux-light text-bordeaux-primary'
                    : 'text-ink-secondary hover:bg-surface-secondary hover:text-bordeaux-primary'
                )}
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
      )}
    </header>
  );
}
