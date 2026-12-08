'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import {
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
  langue: 'FR' as ParticipantLangue,
  sexe: '' as '' | ParticipantSexe,
  formation: '',
  salle: '',
  external_ref: '',
};

export default function AdminParticipantsPage() {
  const { dict, t } = useLanguage();
  const [data, setData] = useState<ParticipantsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [filiere, setFiliere] = useState('');
  const [niveau, setNiveau] = useState('');
  const [langue, setLangue] = useState('');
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
  }, [page, sortBy, sortOrder, search, role, filiere, niveau, langue, dict.admin.loadError, dict.search.networkErrorDesc]);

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
          ...form,
          sexe: form.sexe || null,
          formation: form.formation || null,
          salle: form.salle || null,
          external_ref: form.external_ref || null,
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
          <a
            href="/api/admin/export/csv"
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
      <div className="mt-6 grid gap-3 rounded-card border border-surface-border bg-white p-4 shadow-subtle sm:grid-cols-2 lg:grid-cols-6">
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
          {(data?.facets.filieres ?? []).map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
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

      {/* Table */}
      <div className="mt-6 overflow-hidden rounded-panel border border-surface-border bg-white shadow-subtle">
        <div className="overflow-x-auto">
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
                data.items.map((p) => (
                  <tr key={p.id} className="hover:bg-surface-subtle/60">
                    <td className="px-5 py-3.5 font-medium text-ink">{p.full_name}</td>
                    <td className="whitespace-nowrap px-5 py-3.5 font-mono text-xs tabular-nums text-ink-secondary">
                      {p.phone}
                    </td>
                    <td className="px-5 py-3.5">
                      <Badge variant={p.role === 'PARRAIN' ? 'gold' : 'bordeaux'}>
                        {p.role === 'PARRAIN' ? dict.common.roleParrain : dict.common.roleFilleul}
                      </Badge>
                    </td>
                    <td className="px-5 py-3.5 text-ink-secondary">{p.filiere}</td>
                    <td className="px-5 py-3.5 text-ink-secondary">{p.niveau}</td>
                    <td className="px-5 py-3.5">
                      <Badge variant="neutral">{p.langue}</Badge>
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
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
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
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-ink">{dict.admin.colFullName} *</label>
              <Input
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                required
                className="mt-1"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink">{dict.admin.colPhone} *</label>
              <Input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="+237 6XX XX XX XX"
                required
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
              <label className="block text-xs font-medium text-ink">{dict.admin.colFiliere} *</label>
              <Input
                value={form.filiere}
                onChange={(e) => setForm({ ...form, filiere: e.target.value })}
                placeholder="GL, ASR, GRT, DS, IA..."
                required
                className="mt-1"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink">{dict.admin.colNiveau} *</label>
              <Input
                value={form.niveau}
                onChange={(e) => setForm({ ...form, niveau: e.target.value })}
                placeholder={dict.admin.niveauPlaceholder}
                required
                className="mt-1"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink">{dict.admin.colLangue} *</label>
              <Select
                value={form.langue}
                onChange={(e) => setForm({ ...form, langue: e.target.value as ParticipantLangue })}
                className="mt-1"
              >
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
                placeholder="FI1, FI2, FA..."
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
            <Button type="submit" disabled={saving}>
              {saving ? dict.common.saving : dict.common.save}
            </Button>
          </div>
        </form>
      </Modal>
    </AdminShell>
  );
}
