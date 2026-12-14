'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Clock,
  Phone,
  Search,
  ShieldCheck,
  User,
  WifiOff,
} from 'lucide-react';
import type { ParticipantRole, PublicSearchCandidate } from '@/types/database';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { cn } from '@/lib/utils';

type SearchState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'multiple'; candidates: PublicSearchCandidate[] }
  | { kind: 'not_found' }
  | { kind: 'not_configured' }
  | { kind: 'rate_limited'; retryAfterSeconds?: number }
  | { kind: 'error'; message: string };

export function SearchFlow({ role }: { role: ParticipantRole }) {
  const router = useRouter();
  const { dict } = useLanguage();
  const [mode, setMode] = useState<'name' | 'phone'>('name');
  const [query, setQuery] = useState('');
  const [state, setState] = useState<SearchState>({ kind: 'idle' });

  const isFilleul = role === 'FILLEUL';
  const profileBase = isFilleul ? '/filleul' : '/parrain';

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = query.trim();
    if (cleaned.length < 2) return;

    setState({ kind: 'loading' });

    try {
      const res = await fetch('/api/public/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role, mode, query: cleaned }),
      });

      const data = await res.json().catch(() => null);

      if (res.status === 429) {
        setState({ kind: 'rate_limited', retryAfterSeconds: data?.retryAfterSeconds });
        return;
      }

      if (!res.ok) {
        setState({
          kind: 'error',
          message: data?.error?.message ?? dict.search.networkErrorDesc,
        });
        return;
      }

      if (data.status === 'not_configured') {
        setState({ kind: 'not_configured' });
        return;
      }

      if (data.status === 'not_found' || !data.candidates?.length) {
        setState({ kind: 'not_found' });
        return;
      }

      if (data.status === 'single' && data.candidates.length === 1) {
        const candidate = data.candidates[0] as PublicSearchCandidate;
        router.push(`${profileBase}/${encodeURIComponent(candidate.token)}`);
        return;
      }

      setState({ kind: 'multiple', candidates: data.candidates });
    } catch {
      setState({ kind: 'error', message: dict.search.networkErrorDesc });
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
      <Link
        href="/recherche"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-secondary transition-colors hover:text-bordeaux-primary"
      >
        <ArrowLeft className="h-4 w-4" strokeWidth={1.6} />
        <span>{dict.common.back}</span>
      </Link>

      <div className="mt-6">
        <Badge variant="bordeaux">
          {isFilleul ? dict.common.roleFilleul : dict.common.roleParrain}
        </Badge>
        <h1 className="signature-rule mt-3 font-serif text-3xl font-medium text-ink sm:text-4xl">
          {isFilleul ? dict.search.filleulPageTitle : dict.search.parrainPageTitle}
        </h1>
        <p className="mt-4 text-sm leading-relaxed text-ink-secondary sm:text-base">
          {isFilleul ? dict.search.filleulPageSubtitle : dict.search.parrainPageSubtitle}
        </p>
      </div>

      {/* Search card */}
      <div className="mt-6 rounded-panel border border-surface-border bg-white p-4 shadow-elevated sm:mt-8 sm:p-8">
        {/* Mode selector */}
        <div
          role="tablist"
          aria-label={dict.nav.search}
          className="grid grid-cols-2 gap-1.5 rounded-control bg-surface-secondary p-1 sm:gap-2"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'name'}
            onClick={() => {
              setMode('name');
              setState({ kind: 'idle' });
            }}
            className={cn(
              'inline-flex items-center justify-center gap-1.5 rounded-[6px] px-2 py-2.5 text-xs font-medium transition-colors sm:gap-2 sm:px-3 sm:text-sm',
              mode === 'name'
                ? 'bg-bordeaux-primary text-white shadow-subtle'
                : 'text-ink-secondary hover:text-bordeaux-primary'
            )}
          >
            <User className="h-4 w-4 shrink-0" strokeWidth={1.6} />
            <span className="truncate">{dict.search.modeName}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'phone'}
            onClick={() => {
              setMode('phone');
              setState({ kind: 'idle' });
            }}
            className={cn(
              'inline-flex items-center justify-center gap-1.5 rounded-[6px] px-2 py-2.5 text-xs font-medium transition-colors sm:gap-2 sm:px-3 sm:text-sm',
              mode === 'phone'
                ? 'bg-bordeaux-primary text-white shadow-subtle'
                : 'text-ink-secondary hover:text-bordeaux-primary'
            )}
          >
            <Phone className="h-4 w-4 shrink-0" strokeWidth={1.6} />
            <span className="truncate">{dict.search.modePhone}</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label
              htmlFor="public-search-input"
              className="block text-sm font-medium text-ink"
            >
              {mode === 'name' ? dict.search.modeName : dict.search.modePhone}
            </label>
            <div className="relative mt-2">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                strokeWidth={1.6}
              />
              <Input
                id="public-search-input"
                type={mode === 'phone' ? 'tel' : 'text'}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  mode === 'name' ? dict.search.namePlaceholder : dict.search.phonePlaceholder
                }
                autoComplete={mode === 'phone' ? 'tel' : 'name'}
                required
                minLength={2}
                className="h-12 pl-10 text-base"
              />
            </div>
            <p className="mt-2 text-xs text-ink-secondary">
              {mode === 'name' ? dict.search.nameHint : dict.search.phoneHint}
            </p>
          </div>

          <Button
            type="submit"
            size="lg"
            className="w-full"
            disabled={state.kind === 'loading' || query.trim().length < 2}
          >
            <Search className="h-4 w-4" strokeWidth={1.75} />
            <span>
              {state.kind === 'loading' ? dict.common.searching : dict.search.submitButton}
            </span>
          </Button>
        </form>

        <div className="mt-5 flex items-start gap-2 rounded-control bg-surface-subtle px-3.5 py-2.5 text-xs text-ink-secondary">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-bordeaux-primary" strokeWidth={1.6} />
          <span>{dict.search.privacyNote}</span>
        </div>
      </div>

      {/* Results & States */}
      <div className="mt-6" aria-live="polite">
        {state.kind === 'loading' && (
          <div className="space-y-3 rounded-card border border-surface-border bg-white p-6">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        )}

        {state.kind === 'multiple' && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3 }}
            className="rounded-card border border-surface-border bg-white p-6 shadow-subtle"
          >
            <h2 className="font-serif text-xl font-medium text-ink">
              {dict.search.multipleTitle}
            </h2>
            <p className="mt-1 text-sm text-ink-secondary">{dict.search.multipleDesc}</p>
            <ul className="mt-5 divide-y divide-surface-border">
              {state.candidates.map((cand) => (
                <li
                  key={cand.token}
                  className="flex flex-col justify-between gap-3 py-4 sm:flex-row sm:items-center"
                >
                  <div>
                    <p className="font-medium text-ink">{cand.full_name}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
                      {cand.filiere && <Badge variant="neutral">{cand.filiere}</Badge>}
                      {cand.niveau && <Badge variant="neutral">{cand.niveau}</Badge>}
                      {cand.langue && <Badge variant="neutral">{cand.langue}</Badge>}
                      {cand.masked_phone && (
                        <span className="font-mono tabular-nums">{cand.masked_phone}</span>
                      )}
                    </div>
                  </div>
                  <Link
                    href={`${profileBase}/${encodeURIComponent(cand.token)}`}
                    className="inline-flex items-center justify-center gap-1.5 rounded-control bg-bordeaux-primary px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-bordeaux-institutional"
                  >
                    <span>{dict.search.openProfile}</span>
                    <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </Link>
                </li>
              ))}
            </ul>
          </motion.div>
        )}

        {state.kind === 'not_found' && (
          <div className="rounded-card border border-surface-border bg-white p-6 shadow-subtle">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-bordeaux-primary" strokeWidth={1.6} />
              <div>
                <h2 className="font-serif text-lg font-medium text-ink">
                  {dict.search.notFoundTitle}
                </h2>
                <p className="mt-1 text-sm leading-relaxed text-ink-secondary">
                  {dict.search.notFoundDesc}
                </p>
              </div>
            </div>
          </div>
        )}

        {state.kind === 'not_configured' && (
          <div className="rounded-card border border-gold/40 bg-gold-soft/45 p-6">
            <div className="flex items-start gap-3">
              <Clock className="mt-0.5 h-5 w-5 shrink-0 text-gold-dark" strokeWidth={1.6} />
              <div>
                <h2 className="font-serif text-lg font-medium text-ink">
                  {dict.search.notConfiguredTitle}
                </h2>
                <p className="mt-1 text-sm leading-relaxed text-ink-secondary">
                  {dict.search.notConfiguredDesc}
                </p>
              </div>
            </div>
          </div>
        )}

        {state.kind === 'rate_limited' && (
          <div className="rounded-card border border-[#FECACA] bg-[#FEF2F2] p-6">
            <div className="flex items-start gap-3">
              <Clock className="mt-0.5 h-5 w-5 shrink-0 text-[#991B1B]" strokeWidth={1.6} />
              <div>
                <h2 className="font-serif text-lg font-medium text-[#991B1B]">
                  {dict.search.rateLimitedTitle}
                </h2>
                <p className="mt-1 text-sm text-[#7F1D1D]">{dict.search.rateLimitedDesc}</p>
              </div>
            </div>
          </div>
        )}

        {state.kind === 'error' && (
          <div className="rounded-card border border-[#FECACA] bg-[#FEF2F2] p-6">
            <div className="flex items-start gap-3">
              <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-[#991B1B]" strokeWidth={1.6} />
              <div>
                <h2 className="font-serif text-lg font-medium text-[#991B1B]">
                  {dict.search.networkErrorTitle}
                </h2>
                <p className="mt-1 text-sm text-[#7F1D1D]">{state.message}</p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
