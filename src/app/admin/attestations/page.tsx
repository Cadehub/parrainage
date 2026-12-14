'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Download, Eye, FileCheck2, Search } from 'lucide-react';
import type { AssignmentMatchingStatus, Participant, ParticipantLangue } from '@/types/database';
import { AdminShell } from '@/components/admin/AdminShell';
import {
  AttestationPreviewPanel,
  type PreviewFilleulOption,
} from '@/components/admin/AttestationPreviewPanel';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { formatParrainIdentifier } from '@/lib/normalization';

interface ActiveRow {
  id: string;
  filleul_id: string;
  parrain_phone_raw?: string | null;
  matching_status?: AssignmentMatchingStatus;
  filleul: Participant;
  parrain: Participant | null;
}

export default function AdminAttestationsPage() {
  const { dict, locale } = useLanguage();
  const [search, setSearch] = useState('');
  const [docLocale, setDocLocale] = useState<ParticipantLangue>('FR');
  const [rows, setRows] = useState<ActiveRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [previewFilleulId, setPreviewFilleulId] = useState('');

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const qs = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
        const res = await fetch(`/api/admin/assignments${qs}`);
        const json = await res.json().catch(() => null);
        if (!active) return;
        if (!res.ok) {
          toast.error(json?.error?.message ?? dict.admin.loadError);
          return;
        }
        setRows((json?.activeAssignments ?? []) as ActiveRow[]);
      } catch {
        if (active) toast.error(dict.search.networkErrorDesc);
      } finally {
        if (active) setLoading(false);
      }
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [search, dict.admin.loadError, dict.search.networkErrorDesc]);

  const previewOptions = useMemo<PreviewFilleulOption[]>(
    () =>
      rows
        .filter((r) => Boolean(r.filleul?.full_name))
        .map((r) => {
          const parrainIdent = formatParrainIdentifier(
            r.parrain,
            r.parrain_phone_raw,
            docLocale
          );
          return {
            filleulId: r.filleul_id,
            filleulName: r.filleul.full_name!,
            parrainName: parrainIdent.displayTitle,
          };
        }),
    [rows, docLocale]
  );

  return (
    <AdminShell>
      <div>
        <h1 className="signature-rule font-serif text-3xl font-medium text-ink">
          {dict.admin.attestationsAdminTitle}
        </h1>
        <p className="mt-3 text-sm text-ink-secondary">
          {dict.admin.attestationsAdminSubtitle}
        </p>
      </div>

      {/* Live Official PDF Preview */}
      <div className="mt-6">
        <AttestationPreviewPanel
          assignedOptions={previewOptions}
          selectedFilleulId={previewFilleulId}
          onSelectFilleulId={setPreviewFilleulId}
          docLocale={docLocale}
        />
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-card border border-surface-border bg-white p-4 shadow-subtle">
        <div className="relative w-full sm:w-80">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
            strokeWidth={1.6}
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={dict.admin.searchParticipantPlaceholder}
            aria-label={dict.admin.searchParticipantPlaceholder}
            className="h-10 pl-9"
          />
        </div>
        <div className="flex items-center gap-2 text-xs">
          <label htmlFor="admin-pdf-locale" className="text-ink-secondary">
            {dict.admin.pdfLanguageLabel}
          </label>
          <Select
            id="admin-pdf-locale"
            value={docLocale}
            onChange={(e) => setDocLocale(e.target.value as ParticipantLangue)}
            className="h-10 w-36"
          >
            <option value="FR">{dict.common.langFr}</option>
            <option value="EN">{dict.common.langEn}</option>
          </Select>
        </div>
      </div>

      <div className="mt-6 overflow-hidden rounded-panel border border-surface-border bg-white shadow-subtle">
        {loading ? (
          <div className="space-y-3 p-6">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : rows.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <FileCheck2 className="mx-auto h-8 w-8 text-ink-muted" strokeWidth={1.5} />
            <p className="mt-3 text-sm font-medium text-ink">{dict.admin.attributionsEmpty}</p>
            <p className="mt-1 text-xs text-ink-secondary">
              {dict.admin.attestationsEmptyHint}
            </p>
          </div>
        ) : (
          <>
            <div className="divide-y divide-surface-border md:hidden">
              {rows.map((row) => {
                const parrainIdent = formatParrainIdentifier(
                  row.parrain,
                  row.parrain_phone_raw,
                  locale
                );
                return (
                  <div key={row.id} className="space-y-3 p-4">
                    <div>
                      <p className="font-medium text-ink">
                        {row.filleul?.full_name ?? row.filleul?.phone ?? '—'}
                      </p>
                      <p className="text-xs text-ink-secondary">
                        {[row.filleul?.filiere, row.filleul?.niveau].filter(Boolean).join(' • ') || '—'}
                      </p>
                    </div>
                    <div className="text-xs">
                      <p className="font-medium text-bordeaux-primary">{parrainIdent.displayTitle}</p>
                      {parrainIdent.hasName && parrainIdent.contactPhone && (
                        <p className="font-mono text-ink-secondary">{parrainIdent.contactPhone}</p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="flex-1"
                        onClick={() => {
                          setPreviewFilleulId(row.filleul_id);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                      >
                        <Eye className="h-3.5 w-3.5" strokeWidth={1.6} />
                        <span>{dict.admin.attestationPreviewButton}</span>
                      </Button>
                      <a
                        href={`/api/admin/attestation/${row.filleul_id}?locale=${docLocale}`}
                        className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-control bg-bordeaux-primary px-3.5 text-xs font-medium text-white hover:bg-bordeaux-institutional"
                      >
                        <Download className="h-3.5 w-3.5" strokeWidth={1.6} />
                        <span>PDF ({docLocale})</span>
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
              <thead className="border-b border-surface-border bg-surface-subtle text-xs text-ink-secondary">
                <tr>
                  <th className="px-5 py-3.5 font-medium">{dict.common.roleFilleul}</th>
                  <th className="px-5 py-3.5 font-medium">{dict.admin.colParrainOrMarraine}</th>
                  <th className="px-5 py-3.5 font-medium">{dict.admin.colOptionalFields}</th>
                  <th className="px-5 py-3.5 text-right font-medium">{dict.admin.colPdfDocument}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-border">
                {rows.map((row) => {
                  const parrainIdent = formatParrainIdentifier(
                    row.parrain,
                    row.parrain_phone_raw,
                    locale
                  );
                  return (
                    <tr key={row.id} className="hover:bg-surface-subtle/60">
                      <td className="px-5 py-3.5">
                        <p className="font-medium text-ink">
                          {row.filleul?.full_name ?? row.filleul?.phone ?? '—'}
                        </p>
                        <p className="text-xs text-ink-secondary">
                          {[row.filleul?.filiere, row.filleul?.niveau].filter(Boolean).join(' • ') || '—'}
                        </p>
                      </td>
                      <td className="px-5 py-3.5">
                        <p className="font-medium text-bordeaux-primary">
                          {parrainIdent.displayTitle}
                        </p>
                        {parrainIdent.hasName && parrainIdent.contactPhone && (
                          <p className="font-mono text-xs text-ink-secondary">
                            {parrainIdent.contactPhone}
                          </p>
                        )}
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex flex-wrap gap-1.5">
                          <Badge variant={row.filleul?.formation ? 'success' : 'neutral'}>
                            {dict.admin.colFormation}: {row.filleul?.formation ?? '—'}
                          </Badge>
                          <Badge variant={row.filleul?.salle ? 'success' : 'neutral'}>
                            {dict.admin.colSalle}: {row.filleul?.salle ?? '—'}
                          </Badge>
                          <Badge variant={row.parrain?.sexe ? 'success' : 'neutral'}>
                            {dict.admin.parrainSexeLabel}: {row.parrain?.sexe ?? '—'}
                          </Badge>
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setPreviewFilleulId(row.filleul_id);
                              window.scrollTo({ top: 0, behavior: 'smooth' });
                            }}
                          >
                            <Eye className="h-3.5 w-3.5" strokeWidth={1.6} />
                            <span>{dict.admin.attestationPreviewButton}</span>
                          </Button>
                          <a
                            href={`/api/admin/attestation/${row.filleul_id}?locale=${docLocale}`}
                            className="inline-flex h-9 items-center gap-1.5 rounded-control bg-bordeaux-primary px-3.5 text-xs font-medium text-white hover:bg-bordeaux-institutional"
                          >
                            <Download className="h-3.5 w-3.5" strokeWidth={1.6} />
                            <span>PDF ({docLocale})</span>
                          </a>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>
    </AdminShell>
  );
}
