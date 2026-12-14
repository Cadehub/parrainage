'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Info,
  Search,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { PublicShell } from '@/components/layout/PublicShell';
import { OfficialLogos } from '@/components/brand/OfficialLogos';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useSettings } from '@/components/providers/SettingsProvider';
import type { ParticipantLangue, PublicSearchCandidate } from '@/types/database';

type LookupStatus =
  | 'idle'
  | 'searching'
  | 'multiple'
  | 'selected'
  | 'not_found'
  | 'not_configured'
  | 'rate_limited'
  | 'error';

export default function AttestationPage() {
  const { dict, locale } = useLanguage();
  const { settings } = useSettings();
  const [query, setQuery] = useState('');
  const [docLocale, setDocLocale] = useState<ParticipantLangue>(locale);
  const [lookupStatus, setLookupStatus] = useState<LookupStatus>('idle');
  const [candidates, setCandidates] = useState<PublicSearchCandidate[]>([]);
  const [selectedCandidate, setSelectedCandidate] = useState<PublicSearchCandidate | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleLookup(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = query.trim();
    if (cleaned.length < 2) return;

    setErrorMsg(null);
    setLookupStatus('searching');
    setCandidates([]);
    setSelectedCandidate(null);

    try {
      const res = await fetch('/api/public/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: 'FILLEUL',
          mode: 'auto',
          query: cleaned,
        }),
      });

      const json = await res.json().catch(() => null);
      if (res.status === 429) {
        setLookupStatus('rate_limited');
        setErrorMsg(dict.search.rateLimitedDesc);
        return;
      }

      if (!res.ok) {
        setLookupStatus('error');
        setErrorMsg(json?.error?.message ?? dict.search.networkErrorDesc);
        return;
      }

      if (json?.status === 'not_configured') {
        setLookupStatus('not_configured');
        return;
      }

      const list = (json?.candidates ?? []) as PublicSearchCandidate[];
      if (list.length === 0) {
        setLookupStatus('not_found');
        return;
      }

      if (list.length === 1) {
        setSelectedCandidate(list[0]!);
        setLookupStatus('selected');
        return;
      }

      setCandidates(list);
      setLookupStatus('multiple');
    } catch {
      setLookupStatus('error');
      setErrorMsg(dict.search.networkErrorDesc);
    }
  }

  async function handleDownloadForSelected() {
    if (!selectedCandidate) return;
    setErrorMsg(null);
    setDownloading(true);

    try {
      const res = await fetch('/api/public/attestation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: selectedCandidate.token,
          locale: docLocale,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => null);
        const msg = err?.error?.message ?? dict.profile.attestationError;
        setErrorMsg(msg);
        toast.error(msg);
        return;
      }

      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') ?? '';
      const match = disposition.match(/filename="([^"]+)"/);
      const fileName = match?.[1] ?? 'Attestation_Parrainage.pdf';

      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);

      toast.success(dict.profile.attestationSuccess);
    } catch {
      setErrorMsg(dict.search.networkErrorDesc);
      toast.error(dict.search.networkErrorDesc);
    } finally {
      setDownloading(false);
    }
  }

  return (
    <PublicShell>
      <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-16">
        <div className="grid gap-10 lg:grid-cols-12">
          {/* Left Column: Direct CSV-backed lookup & 1-click PDF download */}
          <div className="min-w-0 lg:col-span-7">
            <h1 className="signature-rule font-serif text-3xl font-medium text-ink sm:text-4xl">
              {dict.attestationPage.title}
            </h1>
            <p className="mt-4 text-sm leading-relaxed text-ink-secondary sm:text-base">
              {dict.attestationPage.subtitle}
            </p>

            <div className="mt-8 space-y-6 rounded-panel border border-surface-border bg-white p-6 shadow-elevated sm:p-8">
              <div>
                <h2 className="font-serif text-xl font-medium text-bordeaux-primary">
                  {dict.attestationPage.verifyTitle}
                </h2>
                <p className="mt-1 text-sm text-ink-secondary">
                  {dict.attestationPage.verifyDesc}
                </p>
              </div>

              <form onSubmit={handleLookup} className="space-y-4">
                <div>
                  <label htmlFor="att-search" className="block text-sm font-medium text-ink">
                    {dict.attestationPage.searchInputLabel}
                  </label>
                  <div className="relative mt-1.5">
                    <Search
                      className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                      strokeWidth={1.6}
                    />
                    <Input
                      id="att-search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={dict.attestationPage.searchInputPlaceholder}
                      required
                      minLength={2}
                      className="pl-10"
                    />
                  </div>
                  <p className="mt-1.5 text-xs text-ink-secondary">
                    {dict.attestationPage.autoFilledNotice}
                  </p>
                </div>

                <Button
                  type="submit"
                  size="lg"
                  variant={selectedCandidate ? 'outline' : 'primary'}
                  className="w-full"
                  disabled={lookupStatus === 'searching' || query.trim().length < 2}
                >
                  <Search className="h-4 w-4" strokeWidth={1.75} />
                  <span>
                    {lookupStatus === 'searching'
                      ? dict.attestationPage.searching
                      : dict.attestationPage.searchButton}
                  </span>
                </Button>
              </form>

              {/* Multiple matching candidates */}
              {lookupStatus === 'multiple' && candidates.length > 0 && (
                <div className="space-y-3 border-t border-surface-border pt-5">
                  <p className="text-sm font-medium text-ink">{dict.search.multipleTitle}</p>
                  <p className="text-xs text-ink-secondary">{dict.search.multipleDesc}</p>
                  <ul className="space-y-2.5">
                    {candidates.map((c) => (
                      <li key={c.token}>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCandidate(c);
                            setLookupStatus('selected');
                            setErrorMsg(null);
                          }}
                          className="flex w-full items-center justify-between gap-3 rounded-card border border-surface-border bg-surface-subtle p-4 text-left transition-colors hover:border-bordeaux-primary hover:bg-bordeaux-tint"
                        >
                          <div>
                            <p className="font-serif text-base font-medium text-ink">{c.full_name}</p>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                              {c.filiere && <Badge variant="bordeaux">{c.filiere}</Badge>}
                              {c.niveau && <Badge variant="neutral">{c.niveau}</Badge>}
                              {c.masked_phone && (
                                <span className="font-mono text-ink-secondary">{c.masked_phone}</span>
                              )}
                            </div>
                          </div>
                          <ArrowRight className="h-4 w-4 shrink-0 text-bordeaux-primary" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Selected profile -> instant 1-click PDF download */}
              {lookupStatus === 'selected' && selectedCandidate && (
                <div className="space-y-5 border-t border-surface-border pt-5">
                  <div className="rounded-card border border-bordeaux-primary/25 bg-bordeaux-tint p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge variant="gold">
                        <UserCheck className="h-3.5 w-3.5" strokeWidth={1.6} />
                        <span>{dict.attestationPage.selectedProfileLabel}</span>
                      </Badge>
                      {candidates.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCandidate(null);
                            setLookupStatus('multiple');
                            setErrorMsg(null);
                          }}
                          className="text-xs font-medium text-bordeaux-primary underline-offset-2 hover:underline"
                        >
                          {dict.attestationPage.changeProfile}
                        </button>
                      )}
                    </div>

                    <p className="mt-3 font-serif text-2xl font-medium text-bordeaux-institutional">
                      {selectedCandidate.full_name}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                      {selectedCandidate.filiere && (
                        <Badge variant="bordeaux">{selectedCandidate.filiere}</Badge>
                      )}
                      {selectedCandidate.niveau && (
                        <Badge variant="neutral">{selectedCandidate.niveau}</Badge>
                      )}
                      {selectedCandidate.langue && (
                        <Badge variant="neutral">
                          {selectedCandidate.langue === 'EN' ? dict.common.langEn : dict.common.langFr}
                        </Badge>
                      )}
                    </div>
                  </div>

                  <div>
                    <label htmlFor="att-lang" className="block text-sm font-medium text-ink">
                      {dict.attestationPage.documentLangLabel}
                    </label>
                    <Select
                      id="att-lang"
                      value={docLocale}
                      onChange={(e) => setDocLocale(e.target.value as ParticipantLangue)}
                      className="mt-1.5"
                    >
                      <option value="FR">
                        {dict.common.langFr} {dict.attestationPage.officialModelSuffix}
                      </option>
                      <option value="EN">{dict.common.langEn}</option>
                    </Select>
                  </div>

                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                    <Button
                      type="button"
                      size="lg"
                      onClick={handleDownloadForSelected}
                      disabled={downloading}
                      className="w-full sm:flex-1"
                    >
                      <Download className="h-4 w-4" strokeWidth={1.75} />
                      <span>
                        {downloading
                          ? dict.attestationPage.generating
                          : dict.attestationPage.generateButton}
                      </span>
                    </Button>
                    <Link
                      href={`/filleul/${encodeURIComponent(selectedCandidate.token)}`}
                      className="inline-flex h-12 items-center justify-center gap-1.5 rounded-control border border-surface-border px-4 text-sm font-medium text-bordeaux-primary transition-colors hover:bg-surface-secondary"
                    >
                      <span>{dict.attestationPage.viewFullProfile}</span>
                      <ArrowRight className="h-4 w-4" strokeWidth={1.6} />
                    </Link>
                  </div>
                </div>
              )}

              {/* Empty / Not found / Pending states */}
              {lookupStatus === 'not_found' && (
                <div className="flex items-start gap-3 rounded-card border border-surface-border bg-surface-subtle p-4 text-sm">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-bordeaux-primary" strokeWidth={1.6} />
                  <div>
                    <p className="font-medium text-ink">{dict.search.notFoundTitle}</p>
                    <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                      {dict.search.notFoundDesc}
                    </p>
                  </div>
                </div>
              )}

              {lookupStatus === 'not_configured' && (
                <div className="flex items-start gap-3 rounded-card border border-gold/40 bg-gold-soft/45 p-4 text-sm">
                  <Clock className="mt-0.5 h-4 w-4 shrink-0 text-gold-dark" strokeWidth={1.6} />
                  <div>
                    <p className="font-medium text-ink">{dict.search.notConfiguredTitle}</p>
                    <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                      {dict.search.notConfiguredDesc}
                    </p>
                  </div>
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-control border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#991B1B]"
                >
                  {errorMsg}
                </div>
              )}
            </div>
          </div>

          {/* Right column: Official specimen & authenticity info */}
          <div className="min-w-0 space-y-6 lg:col-span-5">
            <div className="relative rounded-panel border-2 border-bordeaux-institutional bg-white p-6 shadow-subtle">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-2 rounded-[10px] border border-gold/60"
              />
              <div className="relative z-10 text-center">
                <div className="flex justify-center">
                  <OfficialLogos size="sm" />
                </div>
                <p className="mt-4 font-serif text-lg font-medium text-bordeaux-institutional">
                  {dict.attestationPage.specimenTitle}
                </p>
                <p className="mt-1 text-xs text-gold-dark">
                  {locale === 'EN'
                    ? settings.attestation_subtitle_en || dict.attestationPage.specimenSubtitle
                    : settings.attestation_subtitle_fr || dict.attestationPage.specimenSubtitle}
                </p>
                <div className="mx-auto my-4 h-px w-24 bg-gold" />
                <div className="inline-flex items-center gap-2 rounded-control bg-bordeaux-tint px-3 py-1.5 text-xs font-medium text-bordeaux-primary">
                  <FileText className="h-3.5 w-3.5" strokeWidth={1.6} />
                  <span>{dict.attestationPage.specimenFormatBadge}</span>
                </div>
              </div>
            </div>

            <div className="rounded-card border border-surface-border bg-surface-subtle p-6">
              <h3 className="flex items-center gap-2 font-serif text-lg font-medium text-ink">
                <ShieldCheck className="h-5 w-5 text-bordeaux-primary" strokeWidth={1.6} />
                <span>{dict.attestationPage.infoTitle}</span>
              </h3>
              <ul className="mt-4 space-y-3 text-sm leading-relaxed text-ink-secondary">
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-gold-dark" strokeWidth={1.6} />
                  <span>{dict.attestationPage.infoPoint1}</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-gold-dark" strokeWidth={1.6} />
                  <span>{dict.attestationPage.infoPoint2}</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-gold-dark" strokeWidth={1.6} />
                  <span>{dict.attestationPage.infoPoint3}</span>
                </li>
              </ul>
            </div>

            <div className="flex items-start gap-3 rounded-card border border-bordeaux-primary/15 bg-bordeaux-tint p-4 text-xs leading-relaxed text-bordeaux-primary">
              <Info className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.6} />
              <span>{dict.attestationPage.onlyFilleulsNotice}</span>
            </div>
          </div>
        </div>
      </div>
    </PublicShell>
  );
}
