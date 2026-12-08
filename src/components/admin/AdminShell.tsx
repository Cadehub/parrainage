'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  ArrowLeftRight,
  ExternalLink,
  FileCheck2,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type { AdminProfile } from '@/types/database';
import { OfficialLogos } from '@/components/brand/OfficialLogos';
import { LanguageSwitcher } from '@/components/brand/LanguageSwitcher';
import { Badge } from '@/components/ui/badge';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { cn } from '@/lib/utils';

export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { dict } = useLanguage();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [admin, setAdmin] = useState<AdminProfile | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/admin/auth/me')
      .then((res) => {
        if (res.status === 401 || res.status === 403) {
          if (active) {
            router.replace('/admin/login?reason=unauthorized');
          }
          return null;
        }
        return res.ok ? res.json() : null;
      })
      .then((data) => {
        if (active && data?.admin) setAdmin(data.admin);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [router]);

  const navLinks = [
    { href: '/admin/dashboard', label: dict.admin.navDashboard, icon: LayoutDashboard },
    { href: '/admin/participants', label: dict.admin.navParticipants, icon: Users },
    { href: '/admin/attributions', label: dict.admin.navAttributions, icon: ArrowLeftRight },
    { href: '/admin/import', label: dict.admin.navImport, icon: Upload },
    { href: '/admin/attestations', label: dict.admin.navAttestations, icon: FileCheck2 },
    { href: '/admin/historique', label: dict.admin.navHistory, icon: History },
    { href: '/admin/parametres', label: dict.admin.navSettings, icon: Settings },
  ];

  async function handleLogout() {
    await fetch('/api/admin/auth/logout', { method: 'POST' });
    toast.success(dict.admin.logout);
    router.push('/admin/login');
    router.refresh();
  }

  const sidebarContent = (
    <div className="flex h-full flex-col bg-white">
      <div className="border-b border-surface-border px-4 py-4">
        <Link
          href="/admin/dashboard"
          className="flex items-center gap-3"
          onClick={() => setSidebarOpen(false)}
        >
          <OfficialLogos size="sm" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-bordeaux-primary">
              {dict.common.brandShort}
            </p>
            <p className="truncate text-xs text-ink-secondary">{dict.admin.brandSubtitle}</p>
          </div>
        </Link>
      </div>

      <nav aria-label={dict.admin.adminNavAria} className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {navLinks.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setSidebarOpen(false)}
              className={cn(
                'flex items-center gap-3 rounded-control px-3 py-2 text-sm font-medium transition-colors duration-150',
                active
                  ? 'bg-bordeaux-primary text-white'
                  : 'text-ink-secondary hover:bg-surface-secondary hover:text-bordeaux-primary'
              )}
            >
              <Icon className="h-4 w-4 shrink-0" strokeWidth={1.6} />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="space-y-2 border-t border-surface-border p-3">
        <Link
          href="/"
          className="flex items-center gap-2.5 rounded-control px-3 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-secondary hover:text-bordeaux-primary"
        >
          <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.6} />
          <span>{dict.admin.backToPortal}</span>
        </Link>
        <button
          type="button"
          onClick={handleLogout}
          className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-xs font-medium text-[#991B1B] transition-colors hover:bg-[#FEF2F2]"
        >
          <LogOut className="h-3.5 w-3.5" strokeWidth={1.6} />
          <span>{dict.admin.logout}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-surface-secondary/55">
      {/* Desktop Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-surface-border lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-ink/40"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 flex w-72 max-w-[85vw] flex-col border-r border-surface-border bg-white shadow-elevated">
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              aria-label={dict.nav.menuClose}
              className="absolute right-3 top-4 rounded-control p-1.5 text-ink-secondary hover:bg-surface-secondary"
            >
              <X className="h-5 w-5" strokeWidth={1.6} />
            </button>
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content Wrapper */}
      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-surface-border bg-white/95 px-4 backdrop-blur-sm sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label={dict.nav.menuOpen}
              className="inline-flex h-10 w-10 items-center justify-center rounded-control border border-surface-border text-ink hover:bg-surface-secondary lg:hidden"
            >
              <Menu className="h-5 w-5" strokeWidth={1.6} />
            </button>
            <span className="hidden text-xs font-medium text-ink-secondary sm:inline">
              {dict.common.departmentFull}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <LanguageSwitcher />
            {admin && (
              <div className="hidden items-center gap-2.5 border-l border-surface-border pl-3 sm:flex">
                <div className="text-right">
                  <p className="text-xs font-medium text-ink">{admin.full_name}</p>
                  <p className="text-[11px] text-ink-secondary">{admin.email}</p>
                </div>
                <Badge variant="bordeaux">{admin.role}</Badge>
              </div>
            )}
          </div>
        </header>

        <main id="main-content" className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
