'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, Shield, X } from 'lucide-react';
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
    { href: '/a-propos', label: dict.nav.about },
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
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link
          href="/"
          className="flex items-center gap-3 focus-visible:rounded-control"
          onClick={() => setMobileOpen(false)}
        >
          <OfficialLogos size="sm" />
          <div className="hidden sm:block">
            <p className="text-sm font-semibold leading-tight text-bordeaux-primary">
              {dict.common.brandShort}
            </p>
            <p className="text-xs leading-tight text-ink-secondary">
              {dict.common.academicYearLabel} {settings.academic_year}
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
          <Link
            href="/admin/login"
            className="inline-flex items-center gap-1.5 rounded-control px-3 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-secondary hover:text-bordeaux-primary"
          >
            <Shield className="h-3.5 w-3.5" strokeWidth={1.6} />
            <span>{dict.nav.admin}</span>
          </Link>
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
            <div className="my-2 border-t border-surface-border" />
            <Link
              href="/admin/login"
              onClick={() => setMobileOpen(false)}
              className="inline-flex items-center gap-2 rounded-control px-3.5 py-2.5 text-sm font-medium text-ink-secondary hover:bg-surface-secondary hover:text-bordeaux-primary"
            >
              <Shield className="h-4 w-4" strokeWidth={1.6} />
              <span>{dict.nav.admin}</span>
            </Link>
          </nav>
        </div>
      )}
    </header>
  );
}
