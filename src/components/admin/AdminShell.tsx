'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  ArrowLeftRight,
  Download,
  ExternalLink,
  FileCheck2,
  History,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  MessageCircle,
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

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { dict } = useLanguage();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [admin, setAdmin] = useState<AdminProfile | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);

  useEffect(() => {
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
    setIsStandalone(standalone);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/admin-sw.js', { scope: '/admin/' }).catch(() => {});
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      setIsStandalone(true);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  async function handleInstallApp() {
    if (installPrompt) {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setInstallPrompt(null);
        toast.success('Application Admin installée.');
      }
      return;
    }
    toast.info(
      'Sur Chrome/Edge : cliquez sur l’icône d’installation dans la barre d’adresse. Sur iPhone/iPad : Partager → Sur l’écran d’accueil.'
    );
  }

  useEffect(() => {
    let active = true;
    fetch('/api/admin/auth/me')
      .then((res) => {
        if (res.status === 401 || res.status === 403) {
          if (active) {
            router.replace('/');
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

  const navLinks =
    admin?.role === 'EDITOR'
      ? [
          { href: '/admin/dashboard', label: dict.admin.navDashboard, icon: LayoutDashboard },
          { href: '/admin/participants', label: dict.admin.navParticipants, icon: Users },
        ]
      : [
          { href: '/admin/dashboard', label: dict.admin.navDashboard, icon: LayoutDashboard },
          { href: '/admin/campagne', label: 'Campagne de choix', icon: ListChecks },
          { href: '/admin/whatsapp', label: 'Campagnes WhatsApp', icon: MessageCircle },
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
    router.push('/');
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
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-2 border-b border-surface-border bg-white/95 px-3.5 backdrop-blur-sm sm:gap-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label={dict.nav.menuOpen}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-control border border-surface-border text-ink hover:bg-surface-secondary lg:hidden"
            >
              <Menu className="h-5 w-5" strokeWidth={1.6} />
            </button>
            <span className="truncate text-xs font-semibold text-bordeaux-primary sm:hidden">
              {dict.common.brandShort}
            </span>
            <span className="hidden text-xs font-medium text-ink-secondary sm:inline">
              {dict.common.departmentFull}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            {!isStandalone && (
              <button
                type="button"
                onClick={handleInstallApp}
                aria-label="Télécharger l’application"
                className="inline-flex h-9 items-center gap-1.5 rounded-control border border-bordeaux-primary/30 bg-bordeaux-tint px-2.5 py-1.5 text-xs font-medium text-bordeaux-primary transition-colors hover:border-bordeaux-primary hover:bg-bordeaux-light sm:px-3"
              >
                <Download className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
                <span className="hidden sm:inline">Télécharger l’app</span>
              </button>
            )}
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

        <main id="main-content" className="mx-auto max-w-7xl px-3.5 py-5 sm:px-6 sm:py-8 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
