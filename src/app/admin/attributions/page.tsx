'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  ArrowLeftRight,
  Check,
  Search,
  Unlink,
  UserPlus,
  Users,
} from 'lucide-react';
import type { Participant } from '@/types/database';
import { AdminShell } from '@/components/admin/AdminShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Modal } from '@/components/ui/modal';
import { Skeleton } from '@/components/ui/skeleton';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { normalizeName } from '@/lib/normalization';
import { cn, formatDateTime } from '@/lib/utils';

interface ActiveAssignmentRow {
  id: string;
  filleul_id: string;
  parrain_id: string;
  status: string;
  assigned_at: string;
  filleul: Participant;
  parrain: Participant;
}

interface ParrainSummary {
  parrain: Participant;
  filleuls_count: number;
  filleuls: Participant[];
}

interface AssignmentsResponse {
  activeAssignments: ActiveAssignmentRow[];
  unassignedFilleuls: Participant[];
  parrainsSummary: ParrainSummary[];
  allParrains?: Participant[];
  totals: { active: number; unassignedFilleuls: number; parrains: number };
}

export default function AdminAttributionsPage() {
  const { dict, locale, t } = useLanguage();
  const [tab, setTab] = useState<'active' | 'unassigned' | 'parrains'>('active');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<AssignmentsResponse | null>(null);
  const [loading, setLoading] = useState(true);

  // Selection for bulk assignment
  const [selectedFilleulIds, setSelectedFilleulIds] = useState<string[]>([]);

  // Reassignment modal state (10-step flow)
  const [reassignTarget, setReassignTarget] = useState<{
    filleul: Participant;
    currentParrain: Participant | null;
  } | null>(null);
  const [parrainQuery, setParrainQuery] = useState('');
  const [chosenParrain, setChosenParrain] = useState<Participant | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Revoke confirmation modal
  const [revokeTarget, setRevokeTarget] = useState<ActiveAssignmentRow | null>(null);

  // Bulk assign modal
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkOverwrite, setBulkOverwrite] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
      const res = await fetch(`/api/admin/assignments${qs}`);
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? dict.admin.loadError);
      } else {
        setData(json as AssignmentsResponse);
      }
    } catch {
      toast.error(dict.search.networkErrorDesc);
    } finally {
      setLoading(false);
    }
  }, [search, dict.admin.loadError, dict.search.networkErrorDesc]);

  useEffect(() => {
    const timer = setTimeout(() => {
      load();
    }, 200);
    return () => clearTimeout(timer);
  }, [load]);

  const allParrains = useMemo(
    () => data?.allParrains ?? (data?.parrainsSummary ?? []).map((item) => item.parrain),
    [data]
  );

  const filteredParrainsForModal = useMemo(() => {
    const raw = parrainQuery.trim();
    if (!raw) return allParrains.slice(0, 12);
    const normalizedQuery = normalizeName(raw);
    const digitsQuery = raw.replace(/\D/g, '');
    return allParrains
      .filter((p) => {
        const nameMatches =
          (normalizedQuery && p.normalized_name.includes(normalizedQuery)) ||
          p.full_name.toLowerCase().includes(raw.toLowerCase());
        const phoneMatches =
          p.phone.includes(raw) ||
          (digitsQuery.length > 0 && p.normalized_phone.includes(digitsQuery));
        return nameMatches || phoneMatches;
      })
      .slice(0, 12);
  }, [allParrains, parrainQuery]);

  function toggleFilleulSelection(id: string) {
    setSelectedFilleulIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  async function confirmReassign() {
    if (!reassignTarget || !chosenParrain) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/assignments/reassign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filleul_id: reassignTarget.filleul.id,
          parrain_id: chosenParrain.id,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error?.message ?? dict.admin.reassignError);
        return;
      }
      toast.success(dict.admin.reassignSuccess);
      setReassignTarget(null);
      setChosenParrain(null);
      setParrainQuery('');
      load();
    } catch {
      toast.error(dict.search.networkErrorDesc);
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmRevoke() {
    if (!revokeTarget) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/assignments/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignment_id: revokeTarget.id }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error?.message ?? dict.admin.revokeError);
        return;
      }
      toast.success(dict.admin.revokeSuccess);
      setRevokeTarget(null);
      load();
    } catch {
      toast.error(dict.search.networkErrorDesc);
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmBulkAssign() {
    if (!chosenParrain || selectedFilleulIds.length === 0) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/assignments/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filleul_ids: selectedFilleulIds,
          parrain_id: chosenParrain.id,
          overwrite_existing: bulkOverwrite,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error?.message ?? dict.admin.bulkAssignError);
        return;
      }
      toast.success(
        t(dict.admin.bulkSuccess, {
          assigned: json?.result?.assigned ?? 0,
          skipped: json?.result?.skipped ?? 0,
        })
      );
      setBulkOpen(false);
      setSelectedFilleulIds([]);
      setChosenParrain(null);
      setParrainQuery('');
      load();
    } catch {
      toast.error(dict.search.networkErrorDesc);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AdminShell>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="signature-rule font-serif text-3xl font-medium text-ink">
            {dict.admin.attributionsTitle}
          </h1>
          <p className="mt-3 text-sm text-ink-secondary">{dict.admin.attributionsSubtitle}</p>
        </div>

        {selectedFilleulIds.length > 0 && (
          <Button
            onClick={() => {
              setChosenParrain(null);
              setParrainQuery('');
              setBulkOpen(true);
            }}
          >
            <UserPlus className="h-4 w-4" strokeWidth={1.6} />
            <span>{t(dict.admin.bulkAssignButton, { count: selectedFilleulIds.length })}</span>
          </Button>
        )}
      </div>

      {/* Tabs + Search */}
      <div className="mt-6 flex flex-col justify-between gap-4 rounded-card border border-surface-border bg-white p-4 shadow-subtle md:flex-row md:items-center">
        <div className="flex flex-wrap gap-1.5" role="tablist">
          {(
            [
              ['active', dict.admin.tabActiveAssignments, data?.totals.active ?? 0],
              ['unassigned', dict.admin.tabUnassignedFilleuls, data?.totals.unassignedFilleuls ?? 0],
              ['parrains', dict.admin.tabByParrain, data?.totals.parrains ?? 0],
            ] as const
          ).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={cn(
                'inline-flex items-center gap-2 rounded-control px-3.5 py-2 text-xs font-medium transition-colors',
                tab === key
                  ? 'bg-bordeaux-primary text-white'
                  : 'bg-surface-secondary text-ink-secondary hover:text-bordeaux-primary'
              )}
            >
              <span>{label}</span>
              <span className="font-mono tabular-nums opacity-85">({count})</span>
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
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
      </div>

      {/* Content */}
      <div className="mt-6">
        {loading ? (
          <div className="space-y-3 rounded-panel border border-surface-border bg-white p-6">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : tab === 'active' ? (
          <div className="overflow-hidden rounded-panel border border-surface-border bg-white shadow-subtle">
            {!data?.activeAssignments.length ? (
              <div className="px-6 py-14 text-center">
                <ArrowLeftRight className="mx-auto h-8 w-8 text-ink-muted" strokeWidth={1.5} />
                <p className="mt-3 text-sm font-medium text-ink">{dict.admin.attributionsEmpty}</p>
                <p className="mt-1 text-xs text-ink-secondary">
                  {dict.admin.emptyDataNoticeDesc}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-surface-border bg-surface-subtle text-xs text-ink-secondary">
                    <tr>
                      <th className="w-10 px-4 py-3.5" aria-label={dict.admin.colSelection} />
                      <th className="px-4 py-3.5 font-medium">{dict.common.roleFilleul}</th>
                      <th className="px-4 py-3.5 font-medium">{dict.admin.colAssignedParrain}</th>
                      <th className="px-4 py-3.5 font-medium">{dict.admin.colDate}</th>
                      <th className="px-4 py-3.5 text-right font-medium">{dict.common.actions}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-border">
                    {data.activeAssignments.map((row) => (
                      <tr key={row.id} className="hover:bg-surface-subtle/60">
                        <td className="px-4 py-3.5">
                          <input
                            type="checkbox"
                            checked={selectedFilleulIds.includes(row.filleul_id)}
                            onChange={() => toggleFilleulSelection(row.filleul_id)}
                            aria-label={t(dict.admin.selectFilleulAria, {
                              name: row.filleul?.full_name ?? '',
                            })}
                            className="h-4 w-4 accent-bordeaux-primary"
                          />
                        </td>
                        <td className="px-4 py-3.5">
                          <p className="font-medium text-ink">{row.filleul?.full_name}</p>
                          <p className="text-xs text-ink-secondary">
                            {row.filleul?.filiere} • {row.filleul?.niveau} • {row.filleul?.phone}
                          </p>
                        </td>
                        <td className="px-4 py-3.5">
                          <p className="font-medium text-bordeaux-primary">
                            {row.parrain?.full_name}
                          </p>
                          <p className="text-xs text-ink-secondary">
                            {row.parrain?.filiere} • {row.parrain?.phone}
                          </p>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 font-mono text-xs text-ink-secondary">
                          {formatDateTime(row.assigned_at, locale)}
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          <div className="inline-flex items-center gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setReassignTarget({
                                  filleul: row.filleul,
                                  currentParrain: row.parrain,
                                });
                                setChosenParrain(null);
                                setParrainQuery('');
                              }}
                            >
                              <ArrowLeftRight className="h-3.5 w-3.5" strokeWidth={1.6} />
                              <span>{dict.admin.modifyAssignment}</span>
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-[#991B1B] hover:bg-[#FEF2F2] hover:text-[#991B1B]"
                              onClick={() => setRevokeTarget(row)}
                            >
                              <Unlink className="h-3.5 w-3.5" strokeWidth={1.6} />
                              <span>{dict.admin.revokeAssignment}</span>
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : tab === 'unassigned' ? (
          <div className="overflow-hidden rounded-panel border border-surface-border bg-white shadow-subtle">
            {!data?.unassignedFilleuls.length ? (
              <p className="px-6 py-12 text-center text-sm text-ink-secondary">
                {dict.admin.noUnassignedFilleuls}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-surface-border bg-surface-subtle text-xs text-ink-secondary">
                    <tr>
                      <th className="w-10 px-4 py-3.5" aria-label={dict.admin.colSelection} />
                      <th className="px-4 py-3.5 font-medium">{dict.common.roleFilleul}</th>
                      <th className="px-4 py-3.5 font-medium">{dict.admin.colFiliereNiveau}</th>
                      <th className="px-4 py-3.5 font-medium">{dict.admin.colPhone}</th>
                      <th className="px-4 py-3.5 text-right font-medium">{dict.common.actions}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-border">
                    {data.unassignedFilleuls.map((f) => (
                      <tr key={f.id} className="hover:bg-surface-subtle/60">
                        <td className="px-4 py-3.5">
                          <input
                            type="checkbox"
                            checked={selectedFilleulIds.includes(f.id)}
                            onChange={() => toggleFilleulSelection(f.id)}
                            aria-label={t(dict.admin.selectFilleulAria, { name: f.full_name })}
                            className="h-4 w-4 accent-bordeaux-primary"
                          />
                        </td>
                        <td className="px-4 py-3.5 font-medium text-ink">{f.full_name}</td>
                        <td className="px-4 py-3.5 text-ink-secondary">
                          {f.filiere} • {f.niveau} ({f.langue})
                        </td>
                        <td className="px-4 py-3.5 font-mono text-xs text-ink-secondary">
                          {f.phone}
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          <Button
                            size="sm"
                            onClick={() => {
                              setReassignTarget({ filleul: f, currentParrain: null });
                              setChosenParrain(null);
                              setParrainQuery('');
                            }}
                          >
                            <UserPlus className="h-3.5 w-3.5" strokeWidth={1.6} />
                            <span>{dict.admin.assignParrainAction}</span>
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {!data?.parrainsSummary.length ? (
              <div className="col-span-2 rounded-panel border border-surface-border bg-white p-12 text-center text-sm text-ink-secondary">
                {dict.admin.noParrainsYet}
              </div>
            ) : (
              data.parrainsSummary.map(({ parrain, filleuls_count, filleuls }) => (
                <div
                  key={parrain.id}
                  className="rounded-card border border-surface-border bg-white p-5 shadow-subtle"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-serif text-lg font-medium text-bordeaux-primary">
                        {parrain.full_name}
                      </h3>
                      <p className="text-xs text-ink-secondary">
                        {parrain.filiere} • {parrain.niveau} • {parrain.phone}
                      </p>
                    </div>
                    <Badge variant={filleuls_count > 0 ? 'gold' : 'neutral'}>
                      <Users className="h-3 w-3" />
                      <span className="font-mono tabular-nums">{filleuls_count}</span>
                    </Badge>
                  </div>
                  {filleuls.length > 0 && (
                    <ul className="mt-4 space-y-1.5 border-t border-surface-border pt-3 text-xs">
                      {filleuls.map((f) => (
                        <li key={f.id} className="flex items-center justify-between text-ink-secondary">
                          <span className="font-medium text-ink">{f.full_name}</span>
                          <span>
                            {f.filiere} • {f.niveau}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Reassignment Modal (Exact 10-step process) */}
      <Modal
        open={Boolean(reassignTarget)}
        onClose={() => setReassignTarget(null)}
        title={dict.admin.reassignModalTitle}
        description={
          reassignTarget
            ? t(dict.admin.filleulTargetLabel, {
                name: reassignTarget.filleul.full_name,
                filiere: reassignTarget.filleul.filiere,
              })
            : undefined
        }
        maxWidthClass="max-w-xl"
      >
        {reassignTarget && (
          <div className="space-y-5">
            <div>
              <label className="block text-xs font-medium text-ink">
                {dict.admin.selectParrainPrompt}
              </label>
              <Input
                value={parrainQuery}
                onChange={(e) => setParrainQuery(e.target.value)}
                placeholder={dict.admin.parrainModalPlaceholder}
                className="mt-1.5"
              />

              <ul className="mt-3 max-h-48 divide-y divide-surface-border overflow-y-auto rounded-control border border-surface-border">
                {filteredParrainsForModal.length === 0 ? (
                  <li className="px-4 py-5 text-center text-xs text-ink-secondary">
                    {dict.admin.noParrainFound}
                  </li>
                ) : (
                  filteredParrainsForModal.map((p) => {
                    const selected = chosenParrain?.id === p.id;
                    return (
                      <li key={p.id}>
                        <button
                          type="button"
                          onClick={() => setChosenParrain(p)}
                          className={cn(
                            'flex w-full items-center justify-between px-4 py-2.5 text-left text-xs transition-colors',
                            selected ? 'bg-bordeaux-light text-bordeaux-primary' : 'hover:bg-surface-subtle'
                          )}
                        >
                          <div>
                            <p className="font-medium text-ink">{p.full_name}</p>
                            <p className="text-ink-secondary">
                              {p.filiere} • {p.niveau} • {p.phone}
                            </p>
                          </div>
                          {selected && <Check className="h-4 w-4 text-bordeaux-primary" />}
                        </button>
                      </li>
                    );
                  })
                )}
              </ul>
            </div>

            {/* Recap before confirmation */}
            {chosenParrain && (
              <div className="rounded-card border border-bordeaux-primary/20 bg-bordeaux-tint p-4 text-xs">
                <p className="font-medium text-bordeaux-primary">
                  {dict.admin.reassignRecapTitle}
                </p>
                <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                  <div>
                    <span className="text-ink-secondary">{dict.admin.reassignOldParrain} :</span>
                    <p className="font-medium text-ink">
                      {reassignTarget.currentParrain?.full_name ?? dict.common.none}
                    </p>
                  </div>
                  <div>
                    <span className="text-ink-secondary">{dict.admin.reassignNewParrain} :</span>
                    <p className="font-medium text-bordeaux-primary">{chosenParrain.full_name}</p>
                  </div>
                </div>
                <p className="mt-2.5 text-ink-secondary">{dict.admin.reassignConfirmNote}</p>
              </div>
            )}

            <div className="flex justify-end gap-2.5 border-t border-surface-border pt-4">
              <Button variant="outline" onClick={() => setReassignTarget(null)}>
                {dict.common.cancel}
              </Button>
              <Button
                disabled={!chosenParrain || submitting}
                onClick={confirmReassign}
              >
                {submitting ? dict.common.saving : dict.common.confirm}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Bulk Assign Modal */}
      <Modal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        title={dict.admin.bulkModalTitle}
        description={t(dict.admin.selectedFilleulsCount, { count: selectedFilleulIds.length })}
        maxWidthClass="max-w-xl"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-ink">
              {dict.admin.selectParrainPrompt}
            </label>
            <Input
              value={parrainQuery}
              onChange={(e) => setParrainQuery(e.target.value)}
              placeholder={dict.admin.parrainModalPlaceholder}
              className="mt-1.5"
            />
            <ul className="mt-3 max-h-48 divide-y divide-surface-border overflow-y-auto rounded-control border border-surface-border">
              {filteredParrainsForModal.length === 0 ? (
                <li className="px-4 py-5 text-center text-xs text-ink-secondary">
                  {dict.admin.noParrainFound}
                </li>
              ) : (
                filteredParrainsForModal.map((p) => {
                  const selected = chosenParrain?.id === p.id;
                  return (
                    <li key={p.id}>
                      <button
                        type="button"
                        onClick={() => setChosenParrain(p)}
                        className={cn(
                          'flex w-full items-center justify-between px-4 py-2.5 text-left text-xs',
                          selected ? 'bg-bordeaux-light' : 'hover:bg-surface-subtle'
                        )}
                      >
                        <div>
                          <p className="font-medium text-ink">{p.full_name}</p>
                          <p className="text-ink-secondary">
                            {p.filiere} • {p.phone}
                          </p>
                        </div>
                        {selected && <Check className="h-4 w-4 text-bordeaux-primary" />}
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          </div>

          <label className="flex items-start gap-2.5 text-xs text-ink-secondary">
            <input
              type="checkbox"
              checked={bulkOverwrite}
              onChange={(e) => setBulkOverwrite(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-bordeaux-primary"
            />
            <span>{dict.admin.bulkOverwriteLabel}</span>
          </label>

          <div className="flex justify-end gap-2.5 border-t border-surface-border pt-4">
            <Button variant="outline" onClick={() => setBulkOpen(false)}>
              {dict.common.cancel}
            </Button>
            <Button disabled={!chosenParrain || submitting} onClick={confirmBulkAssign}>
              {submitting ? dict.common.saving : dict.common.confirm}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Revoke Confirmation Modal */}
      <Modal
        open={Boolean(revokeTarget)}
        onClose={() => setRevokeTarget(null)}
        title={dict.admin.revokeConfirmTitle}
        description={dict.admin.revokeConfirmDesc}
      >
        <div className="flex justify-end gap-2.5">
          <Button variant="outline" onClick={() => setRevokeTarget(null)}>
            {dict.common.cancel}
          </Button>
          <Button variant="danger" disabled={submitting} onClick={confirmRevoke}>
            {submitting ? dict.common.saving : dict.common.confirm}
          </Button>
        </div>
      </Modal>
    </AdminShell>
  );
}
