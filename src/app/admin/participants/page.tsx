'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import {
  AlertTriangle,
  ArrowUpDown,
  Download,
  Eye,
  Plus,
  Search,
} from 'lucide-react';
import type { Participant, ParticipantLangue, ParticipantRole, ParticipantSexe } from '@/types/database';
import { AdminShell } from '@/components/admin/AdminShell';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Modal } from '@/components/ui/modal';
import { Skeleton } from '@/components/ui/skeleton';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { formatParrainIdentifier } from '@/lib/normalization';
import { cn } from '@/lib/utils';

interface ParticipantsResponse {
  items: Participant[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  facets: { filieres: string[]; niveaux: string[] };
}

const EMPTY_FORM = {
  full_name: '',
  phone: '',
  role: 'FILLEUL' as ParticipantRole,
  filiere: '',
  niveau: '',
  langue: 'FR' as '' | ParticipantLangue,
  sexe: '' as '' | ParticipantSexe,
  formation: '',
  salle: '',
  external_ref: '',
};

export default function AdminParticipantsPage() {
  const { dict, locale, t } = useLanguage();
  const [data, setData] = useState<ParticipantsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [filiere, setFiliere] = useState('');
  const [niveau, setNiveau] = useState('');
  const [langue, setLangue] = useState('');
  const [missingFilter, setMissingFilter] = useState<
    '' | 'missing_name' | 'missing_phone' | 'missing_name_or_phone' | 'missing_any'
  >('');
  const [sortBy, setSortBy] = useState('created_at');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: '20',
        sortBy,
        sortOrder,
      });
      if (search.trim()) params.set('search', search.trim());
      if (role) params.set('role', role);
      if (filiere) params.set('filiere', filiere);
      if (niveau) params.set('niveau', niveau);
      if (langue) params.set('langue', langue);
      if (missingFilter === 'missing_any') params.set('missingInfo', '1');
      if (missingFilter === 'missing_name') params.set('missingName', '1');
      if (missingFilter === 'missing_phone') params.set('missingPhone', '1');
      if (missingFilter === 'missing_name_or_phone') params.set('missingNameOrPhone', '1');

      const res = await fetch(`/api/admin/participants?${params.toString()}`);
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error?.message ?? dict.admin.loadError);
      } else {
        setData(json as ParticipantsResponse);
      }
    } catch {
      toast.error(dict.search.networkErrorDesc);
    } finally {
      setLoading(false);
    }
  }, [
    page,
    sortBy,
    sortOrder,
    search,
    role,
    filiere,
    niveau,
    langue,
    missingFilter,
    dict.admin.loadError,
    dict.search.networkErrorDesc,
  ]);

  useEffect(() => {
    const timer = setTimeout(() => {
      load();
    }, 200);
    return () => clearTimeout(timer);
  }, [load]);

  function toggleSort(column: string) {
    if (sortBy === column) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(column);
      setSortOrder('asc');
    }
    setPage(1);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch('/api/admin/participants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: form.full_name.trim() || null,
          phone: form.phone.trim() || null,
          role: form.role,
          filiere: form.filiere.trim() || null,
          niveau: form.niveau.trim() || null,
          langue: form.langue || null,
          sexe: form.sexe || null,
          formation: form.formation.trim() || null,
          salle: form.salle.trim() || null,
          external_ref: form.external_ref.trim() || null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error?.message ?? dict.admin.participantCreateError);
        return;
      }
      toast.success(dict.admin.participantSaved);
      setCreateOpen(false);
      setForm(EMPTY_FORM);
      load();
    } catch {
      toast.error(dict.search.networkErrorDesc);
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminShell>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="signature-rule font-serif text-3xl font-medium text-ink">
            {dict.admin.participantsTitle}
          </h1>
          <p className="mt-3 text-sm text-ink-secondary">{dict.admin.participantsSubtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setMissingFilter((v) =>
                v === 'missing_name_or_phone' ? '' : 'missing_name_or_phone'
              );
              setPage(1);
            }}
            className={cn(
              'inline-flex h-10 items-center gap-1.5 rounded-control border px-3.5 text-xs font-medium transition-colors',
              missingFilter !== ''
                ? 'border-bordeaux-primary bg-bordeaux-primary text-white'
                : 'border-surface-border bg-white text-ink hover:bg-surface-secondary'
            )}
          >
            <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.6} />
            <span>Sans nom / numéro</span>
          </button>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a
            href="/api/admin/export/csv"
            download
            className="inline-flex h-10 items-center gap-2 rounded-control border border-surface-border bg-white px-4 text-xs font-medium text-ink hover:bg-surface-secondary"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.6} />
            <span>{dict.common.exportCsv}</span>
          </a>
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" strokeWidth={1.75} />
            <span>{dict.admin.addParticipant}</span>
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="mt-6 grid gap-3 rounded-card border border-surface-border bg-white p-4 shadow-subtle sm:grid-cols-2 lg:grid-cols-7">
        <div className="relative sm:col-span-2">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
            strokeWidth={1.6}
          />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={dict.admin.searchParticipantPlaceholder}
            aria-label={dict.admin.searchParticipantPlaceholder}
            className="h-10 pl-9"
          />
        </div>

        <Select
          value={role}
          onChange={(e) => {
            setRole(e.target.value);
            setPage(1);
          }}
          aria-label={dict.admin.colRole}
          className="h-10"
        >
          <option value="">{dict.admin.filterAllRoles}</option>
          <option value="FILLEUL">{dict.common.roleFilleul}</option>
          <option value="PARRAIN">{dict.common.roleParrain}</option>
        </Select>

        <Select
          value={filiere}
          onChange={(e) => {
            setFiliere(e.target.value);
            setPage(1);
          }}
          aria-label={dict.admin.colFiliere}
          className="h-10"
        >
          <option value="">{dict.admin.filterAllFilieres}</option>
          <option value="__MISSING__">{dict.admin.missingFiliereBadge}</option>
          {(data?.facets.filieres ?? []).map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </Select>

        <Select
          value={missingFilter}
          onChange={(e) => {
            setMissingFilter(
              e.target.value as
                | ''
                | 'missing_name'
                | 'missing_phone'
                | 'missing_name_or_phone'
                | 'missing_any'
            );
            setPage(1);
          }}
          aria-label="Filtrer par données manquantes"
          className="h-10"
        >
          <option value="">Données : Toutes</option>
          <option value="missing_name">Sans nom</option>
          <option value="missing_phone">Sans numéro de téléphone</option>
          <option value="missing_name_or_phone">Sans nom ou numéro</option>
          <option value="missing_any">Toute anomalie</option>
        </Select>

        <Select
          value={niveau}
          onChange={(e) => {
            setNiveau(e.target.value);
            setPage(1);
          }}
          aria-label={dict.admin.colNiveau}
          className="h-10"
        >
          <option value="">{dict.admin.filterAllNiveaux}</option>
          {(data?.facets.niveaux ?? []).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </Select>

        <Select
          value={langue}
          onChange={(e) => {
            setLangue(e.target.value);
            setPage(1);
          }}
          aria-label={dict.admin.colLangue}
          className="h-10"
        >
          <option value="">{dict.admin.filterAllLangues}</option>
          <option value="FR">{dict.common.langFr}</option>
          <option value="EN">{dict.common.langEn}</option>
        </Select>
      </div>

      {/* Table + Mobile Cards */}
      <div className="mt-6 overflow-hidden rounded-panel border border-surface-border bg-white shadow-subtle">
        {/* Mobile Cards */}
        <div className="divide-y divide-surface-border md:hidden">
          {loading ? (
            <div className="space-y-3 p-4">
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
          ) : !data?.items?.length ? (
            <p className="px-4 py-12 text-center text-sm text-ink-secondary">
              {dict.admin.participantsEmpty}
            </p>
          ) : (
            data.items.map((p) => {
              const displayName =
                p.role === 'PARRAIN' && !p.full_name
                  ? formatParrainIdentifier(p, p.phone_raw, locale).displayTitle
                  : p.full_name;
              return (
                <div key={p.id} className="space-y-2.5 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-ink">{displayName ?? '—'}</p>
                      <p className="mt-0.5 font-mono text-xs tabular-nums text-ink-secondary">
                        {p.phone ?? p.phone_raw ?? dict.admin.missingPhoneBadge}
                      </p>
                    </div>
                    <Badge variant={p.role === 'PARRAIN' ? 'gold' : 'bordeaux'} className="shrink-0">
                      {p.role === 'PARRAIN' ? dict.common.roleParrain : dict.common.roleFilleul}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-secondary">
                    {p.filiere && <Badge variant="neutral">{p.filiere}</Badge>}
                    {p.niveau && <Badge variant="neutral">Niv. {p.niveau}</Badge>}
                    {p.langue && <Badge variant="neutral">{p.langue}</Badge>}
                    {!p.full_name && <Badge variant="neutral">{dict.admin.missingNameBadge}</Badge>}
                    {p.is_ambiguous && <Badge variant="gold">{dict.admin.matchingAmbiguousBadge}</Badge>}
                  </div>
                  <div className="pt-1">
                    <Link
                      href={`/admin/participants/${p.id}`}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-control border border-surface-border px-3 py-2 text-xs font-medium text-bordeaux-primary hover:bg-bordeaux-light"
                    >
                      <Eye className="h-3.5 w-3.5" strokeWidth={1.6} />
                      <span>{dict.common.edit}</span>
                    </Link>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-surface-border bg-surface-subtle text-xs text-ink-secondary">
              <tr>
                <th className="px-5 py-3.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('full_name')}
                    className="inline-flex items-center gap-1 font-medium hover:text-bordeaux-primary"
                  >
                    <span>{dict.admin.colFullName}</span>
                    <ArrowUpDown className="h-3.5 w-3.5" />
                  </button>
                </th>
                <th className="px-5 py-3.5 font-medium">{dict.admin.colPhone}</th>
                <th className="px-5 py-3.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('role')}
                    className="inline-flex items-center gap-1 font-medium hover:text-bordeaux-primary"
                  >
                    <span>{dict.admin.colRole}</span>
                    <ArrowUpDown className="h-3.5 w-3.5" />
                  </button>
                </th>
                <th className="px-5 py-3.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('filiere')}
                    className="inline-flex items-center gap-1 font-medium hover:text-bordeaux-primary"
                  >
                    <span>{dict.admin.colFiliere}</span>
                    <ArrowUpDown className="h-3.5 w-3.5" />
                  </button>
                </th>
                <th className="px-5 py-3.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('niveau')}
                    className="inline-flex items-center gap-1 font-medium hover:text-bordeaux-primary"
                  >
                    <span>{dict.admin.colNiveau}</span>
                    <ArrowUpDown className="h-3.5 w-3.5" />
                  </button>
                </th>
                <th className="px-5 py-3.5 font-medium">{dict.admin.colLangue}</th>
                <th className="px-5 py-3.5 text-right font-medium">{dict.common.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-border">
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={7} className="px-5 py-3">
                      <Skeleton className="h-7 w-full" />
                    </td>
                  </tr>
                ))
              ) : !data?.items?.length ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-sm text-ink-secondary">
                    {dict.admin.participantsEmpty}
                  </td>
                </tr>
              ) : (
                data.items.map((p) => {
                  const displayName =
                    p.role === 'PARRAIN' && !p.full_name
                      ? formatParrainIdentifier(p, p.phone_raw, locale).displayTitle
                      : p.full_name;
                  return (
                    <tr key={p.id} className="hover:bg-surface-subtle/60">
                      <td className="px-5 py-3.5 font-medium text-ink">
                        <div className="flex flex-wrap items-center gap-2">
                          <span>{displayName ?? '—'}</span>
                          {!p.full_name && (
                            <Badge variant="neutral">{dict.admin.missingNameBadge}</Badge>
                          )}
                          {p.is_ambiguous && (
                            <Badge variant="gold">{dict.admin.matchingAmbiguousBadge}</Badge>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 font-mono text-xs tabular-nums text-ink-secondary">
                        {p.phone ?? p.phone_raw ?? (
                          <Badge variant="neutral">{dict.admin.missingPhoneBadge}</Badge>
                        )}
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge variant={p.role === 'PARRAIN' ? 'gold' : 'bordeaux'}>
                          {p.role === 'PARRAIN' ? dict.common.roleParrain : dict.common.roleFilleul}
                        </Badge>
                      </td>
                      <td className="px-5 py-3.5 text-ink-secondary">{p.filiere ?? '—'}</td>
                      <td className="px-5 py-3.5 text-ink-secondary">{p.niveau ?? '—'}</td>
                      <td className="px-5 py-3.5">
                        {p.langue ? <Badge variant="neutral">{p.langue}</Badge> : '—'}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <Link
                          href={`/admin/participants/${p.id}`}
                          className="inline-flex items-center gap-1.5 rounded-control border border-surface-border px-3 py-1.5 text-xs font-medium text-bordeaux-primary hover:bg-bordeaux-light"
                        >
                          <Eye className="h-3.5 w-3.5" strokeWidth={1.6} />
                          <span>{dict.common.edit}</span>
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {data && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-border px-5 py-3.5 text-xs text-ink-secondary">
            <span>{t(dict.common.totalCount, { count: data.total })}</span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                {dict.common.previous}
              </Button>
              <span className="font-mono tabular-nums">
                {t(dict.common.pageOf, { page: data.page, total: data.totalPages })}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= data.totalPages}
                onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
              >
                {dict.common.next}
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Create Participant Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={dict.admin.addParticipant}
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <p className="text-xs text-ink-secondary">{dict.admin.identityHintNote}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-ink">{dict.admin.colFullName}</label>
              <Input
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                className="mt-1"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink">{dict.admin.colPhone}</label>
              <Input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="+237 6XX XX XX XX"
                className="mt-1"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink">{dict.admin.colRole} *</label>
              <Select
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value as ParticipantRole })}
                className="mt-1"
              >
                <option value="FILLEUL">{dict.common.roleFilleul}</option>
                <option value="PARRAIN">{dict.common.roleParrain}</option>
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium text-ink">{dict.admin.colFiliere}</label>
              <Input
                value={form.filiere}
                onChange={(e) => setForm({ ...form, filiere: e.target.value })}
                placeholder="GI, GRT, GL, ASR..."
                className="mt-1"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink">{dict.admin.colNiveau}</label>
              <Input
                value={form.niveau}
                onChange={(e) => setForm({ ...form, niveau: e.target.value })}
                placeholder={dict.admin.niveauPlaceholder}
                className="mt-1"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink">{dict.admin.colLangue}</label>
              <Select
                value={form.langue}
                onChange={(e) => setForm({ ...form, langue: e.target.value as '' | ParticipantLangue })}
                className="mt-1"
              >
                <option value="">{dict.common.notProvided}</option>
                <option value="FR">{dict.common.langFr}</option>
                <option value="EN">{dict.common.langEn}</option>
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium text-ink">
                {dict.admin.colSexe} ({dict.common.optional})
              </label>
              <Select
                value={form.sexe}
                onChange={(e) => setForm({ ...form, sexe: e.target.value as '' | ParticipantSexe })}
                className="mt-1"
              >
                <option value="">{dict.common.notProvided}</option>
                <option value="M">{dict.common.sexeM}</option>
                <option value="F">{dict.common.sexeF}</option>
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium text-ink">
                {dict.admin.colFormation} ({dict.common.optional})
              </label>
              <Input
                value={form.formation}
                onChange={(e) => setForm({ ...form, formation: e.target.value })}
                placeholder="FI, FA..."
                className="mt-1"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink">
                {dict.admin.colSalle} ({dict.common.optional})
              </label>
              <Input
                value={form.salle}
                onChange={(e) => setForm({ ...form, salle: e.target.value })}
                className="mt-1"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-ink">
                {dict.admin.colExternalRef} ({dict.common.optional})
              </label>
              <Input
                value={form.external_ref}
                onChange={(e) => setForm({ ...form, external_ref: e.target.value })}
                className="mt-1"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2.5 border-t border-surface-border pt-4">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
              {dict.common.cancel}
            </Button>
            <Button
              type="submit"
              disabled={saving || (!form.full_name.trim() && !form.phone.trim())}
            >
              {saving ? dict.common.saving : dict.common.save}
            </Button>
          </div>
        </form>
      </Modal>
    </AdminShell>
  );
}
