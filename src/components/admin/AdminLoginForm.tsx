'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { AlertTriangle, ArrowLeft, Lock, ShieldCheck } from 'lucide-react';
import { OfficialLogos } from '@/components/brand/OfficialLogos';
import { LanguageSwitcher } from '@/components/brand/LanguageSwitcher';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { sanitizeAdminRedirect } from '@/lib/utils';

function AdminLoginInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { dict } = useLanguage();
  const [hashValid, setHashValid] = useState<boolean | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const checkHash = () => {
      const h = window.location.hash.replace(/\/+$/, '');
      setHashValid(h === '#/connect');
    };
    checkHash();
    window.addEventListener('hashchange', checkHash);
    return () => window.removeEventListener('hashchange', checkHash);
  }, []);

  const reason = searchParams.get('reason');
  const notConfigured = reason === 'not_configured';
  const unauthorized = reason === 'unauthorized' || reason === 'auth_error';
  const redirectTo = sanitizeAdminRedirect(searchParams.get('redirect'));

  if (hashValid === null) {
    return <div className="min-h-screen bg-surface" />;
  }

  if (!hashValid) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-surface px-4 text-center">
        <p className="font-mono text-4xl font-semibold text-bordeaux-primary">404</p>
        <p className="mt-2 text-sm text-ink-secondary">Page introuvable.</p>
        <Link
          href="/"
          className="mt-6 rounded-control bg-bordeaux-primary px-4 py-2 text-sm font-medium text-white hover:bg-bordeaux-institutional"
        >
          Retour à l’accueil
        </Link>
      </div>
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setLoading(true);

    try {
      const res = await fetch('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const msg = data?.error?.message ?? dict.admin.invalidCredentials;
        setErrorMsg(msg);
        toast.error(msg);
        return;
      }

      toast.success(dict.admin.navDashboard);
      router.push(redirectTo);
      router.refresh();
    } catch {
      setErrorMsg(dict.search.networkErrorDesc);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-surface-secondary">
      <div className="h-1 w-full bg-bordeaux-institutional" aria-hidden="true" />
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-12">
        <div className="mb-6 flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-secondary hover:text-bordeaux-primary"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={1.6} />
            <span>{dict.admin.backToPortal}</span>
          </Link>
          <LanguageSwitcher />
        </div>

        <div className="rounded-panel border border-surface-border bg-white p-7 shadow-elevated sm:p-8">
          <div className="flex justify-center">
            <OfficialLogos size="md" />
          </div>

          <div className="mt-6 text-center">
            <h1 className="font-serif text-2xl font-medium text-ink">{dict.admin.loginTitle}</h1>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
              {dict.admin.loginSubtitle}
            </p>
          </div>

          {notConfigured && (
            <div className="mt-5 flex items-start gap-2.5 rounded-control border border-gold/50 bg-gold-soft/60 p-3.5 text-xs text-ink">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-gold-dark" strokeWidth={1.6} />
              <span>{dict.admin.supabaseNotConfiguredBanner}</span>
            </div>
          )}

          {unauthorized && (
            <div className="mt-5 flex items-start gap-2.5 rounded-control border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-xs text-[#991B1B]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#991B1B]" strokeWidth={1.6} />
              <span>{dict.admin.unauthorizedBanner}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label htmlFor="admin-email" className="block text-sm font-medium text-ink">
                {dict.admin.emailLabel}
              </label>
              <Input
                id="admin-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                placeholder="admin@clubgi-iut.cm"
                className="mt-1.5"
              />
            </div>

            <div>
              <label htmlFor="admin-password" className="block text-sm font-medium text-ink">
                {dict.admin.passwordLabel}
              </label>
              <Input
                id="admin-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
                className="mt-1.5"
              />
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="rounded-control border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]"
              >
                {errorMsg}
              </div>
            )}

            <Button type="submit" size="lg" className="w-full" disabled={loading}>
              <Lock className="h-4 w-4" strokeWidth={1.6} />
              <span>{loading ? dict.admin.loggingIn : dict.admin.loginButton}</span>
            </Button>
          </form>

          <div className="mt-6 flex items-start gap-2 rounded-control bg-surface-subtle px-3.5 py-2.5 text-xs text-ink-secondary">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-bordeaux-primary" strokeWidth={1.6} />
            <span>{dict.admin.noPublicSignup}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AdminLoginForm() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-surface-secondary" />}>
      <AdminLoginInner />
    </Suspense>
  );
}
