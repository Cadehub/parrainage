'use client';

import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ArrowRight } from 'lucide-react';
import type { AssignmentHistoryEntry, AuditLog } from '@/types/database';
import { AdminShell } from '@/components/admin/AdminShell';
import { Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { formatParrainIdentifier } from '@/lib/normalization';
import { cn, formatDateTime } from '@/lib/utils';

export default function AdminHistoryPage() {
  const { dict, locale, t } = useLanguage();
  const [tab, setTab] = useState<'assignments' | 'audit'>('assignments');

  // Structured assignment history state
  const [assignHistory, setAssignHistory] = useState<AssignmentHistoryEntry[]>([]);
  const [assignPage, setAssignPage] = useState(1);
  const [assignTotalPages, setAssignTotalPages] = useState(1);
  const [loadingAssign, setLoadingAssign] = useState(true);

  // Full audit log state
  const [items, setItems] = useState<AuditLog[]>([]);
  const [entityType, setEntityType] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loadingAudit, setLoadingAudit] = useState(true);

  useEffect(() => {
    if (tab !== 'assignments') return;
    let active = true;
    async function loadAssignHistory() {
      setLoadingAssign(true);
      try {
        const params = new URLSearchParams({ page: String(assignPage), pageSize: '25' });
        const res = await fetch(`/api/admin/assignment-history?${params.toString()}`);
        const json = await res.json().catch(() => null);
        if (!active) return;
        if (!res.ok) {
          toast.error(json?.error?.message ?? dict.admin.loadError);
          return;
        }
        setAssignHistory((json?.items ?? []) as AssignmentHistoryEntry[]);
        setAssignTotalPages(json?.totalPages ?? 1);
      } catch {
        if (active) toast.error(dict.search.networkErrorDesc);
      } finally {
        if (active) setLoadingAssign(false);
      }
    }
    loadAssignHistory();
    return () => {
      active = false;
    };
  }, [tab, assignPage, dict.admin.loadError, dict.search.networkErrorDesc]);

  useEffect(() => {
    if (tab !== 'audit') return;
    let active = true;
    async function loadAudit() {
      setLoadingAudit(true);
      try {
        const params = new URLSearchParams({ page: String(page), pageSize: '25' });
        if (entityType) params.set('entityType', entityType);
        const res = await fetch(`/api/admin/audit-logs?${params.toString()}`);
        const json = await res.json().catch(() => null);
        if (!active) return;
        if (!res.ok) {
          toast.error(json?.error?.message ?? dict.admin.loadError);
          return;
        }
        setItems((json?.items ?? []) as AuditLog[]);
        setTotalPages(json?.totalPages ?? 1);
      } catch {
        if (active) toast.error(dict.search.networkErrorDesc);
      } finally {
        if (active) setLoadingAudit(false);
      }
    }
    loadAudit();
    return () => {
      active = false;
    };
  }, [tab, entityType, page, dict.admin.loadError, dict.search.networkErrorDesc]);

  const entityLabels: Record<string, string> = {
    participant: dict.admin.historyEntityParticipants,
    assignment: dict.admin.historyEntityAssignments,
    import_job: dict.admin.historyEntityImports,
    platform_settings: dict.admin.historyEntitySettings,
    admin_profile: dict.admin.historyEntityAuth,
  };

  return (
    <AdminShell>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="signature-rule font-serif text-3xl font-medium text-ink">
            {dict.admin.historyTitle}
          </h1>
          <p className="mt-3 text-sm text-ink-secondary">{dict.admin.historySubtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-control bg-surface-secondary p-1" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'assignments'}
              onClick={() => setTab('assignments')}
              className={cn(
                'rounded-[6px] px-3.5 py-2 text-xs font-medium transition-colors',
                tab === 'assignments'
                  ? 'bg-bordeaux-primary text-white'
                  : 'text-ink-secondary hover:text-bordeaux-primary'
              )}
            >
              {dict.admin.historyTabAssignments}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'audit'}
              onClick={() => setTab('audit')}
              className={cn(
                'rounded-[6px] px-3.5 py-2 text-xs font-medium transition-colors',
                tab === 'audit'
                  ? 'bg-bordeaux-primary text-white'
                  : 'text-ink-secondary hover:text-bordeaux-primary'
              )}
            >
              {dict.admin.historyTabAudit}
            </button>
          </div>

          {tab === 'audit' && (
            <Select
              value={entityType}
              onChange={(e) => {
                setEntityType(e.target.value);
                setPage(1);
              }}
              aria-label={dict.admin.colEntity}
              className="h-10 w-52"
            >
              <option value="">{dict.admin.historyAllEntities}</option>
              <option value="participant">{dict.admin.historyEntityParticipants}</option>
              <option value="assignment">{dict.admin.historyEntityAssignments}</option>
              <option value="import_job">{dict.admin.historyEntityImports}</option>
              <option value="platform_settings">{dict.admin.historyEntitySettings}</option>
              <option value="admin_profile">{dict.admin.historyEntityAuth}</option>
            </Select>
          )}
        </div>
      </div>

      {tab === 'assignments' ? (
        <div className="mt-6 overflow-hidden rounded-panel border border-surface-border bg-white shadow-subtle">
          {loadingAssign ? (
            <div className="space-y-3 p-6">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : assignHistory.length === 0 ? (
            <p className="px-6 py-12 text-center text-sm text-ink-secondary">
              {dict.admin.historyEmpty}
            </p>
          ) : (
            <div className="divide-y divide-surface-border">
              {assignHistory.map((entry) => {
                const hasPrev = Boolean(
                  entry.previous_parrain_id || entry.previous_parrain_name || entry.previous_parrain_phone
                );
                const hasNew = Boolean(
                  entry.new_parrain_id || entry.new_parrain_name || entry.new_parrain_phone
                );
                const prevDisplay = hasPrev
                  ? formatParrainIdentifier(
                      { full_name: entry.previous_parrain_name, phone: entry.previous_parrain_phone },
                      entry.previous_parrain_phone,
                      locale
                    ).displayTitle
                  : dict.common.none;
                const newDisplay = hasNew
                  ? formatParrainIdentifier(
                      { full_name: entry.new_parrain_name, phone: entry.new_parrain_phone },
                      entry.new_parrain_phone,
                      locale
                    ).displayTitle
                  : dict.common.none;

                return (
                  <div key={entry.id} className="p-5 hover:bg-surface-subtle/50">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="bordeaux">{entry.action}</Badge>
                        <span className="text-sm font-medium text-ink">
                          {entry.filleul?.full_name ?? entry.filleul?.phone ?? entry.filleul_id}
                        </span>
                        {entry.filleul?.filiere && (
                          <Badge variant="neutral">{entry.filleul.filiere}</Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-3 text-xs text-ink-secondary">
                        <span>{entry.admin?.full_name ?? dict.admin.systemActor}</span>
                        <span className="font-mono tabular-nums">
                          {formatDateTime(entry.changed_at, locale)}
                        </span>
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-3 rounded-control bg-surface-subtle p-3 text-xs">
                      <div>
                        <span className="text-ink-secondary">{dict.admin.historyOldParrainLabel} : </span>
                        <span className="font-medium text-ink">{prevDisplay}</span>
                      </div>
                      <ArrowRight className="h-3.5 w-3.5 text-bordeaux-primary" />
                      <div>
                        <span className="text-ink-secondary">{dict.admin.historyNewParrainLabel} : </span>
                        <span className="font-medium text-bordeaux-primary">{newDisplay}</span>
                      </div>
                    </div>

                    {entry.reason && (
                      <p className="mt-2.5 text-xs text-ink-secondary">
                        <span className="font-medium text-ink">{dict.admin.historyReasonLabel} :</span>{' '}
                        {entry.reason}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex items-center justify-between border-t border-surface-border px-5 py-3.5 text-xs text-ink-secondary">
            <span className="font-mono tabular-nums">
              {t(dict.common.pageOf, { page: assignPage, total: assignTotalPages })}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={assignPage <= 1}
                onClick={() => setAssignPage((p) => Math.max(1, p - 1))}
              >
                {dict.common.previous}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={assignPage >= assignTotalPages}
                onClick={() => setAssignPage((p) => Math.min(assignTotalPages, p + 1))}
              >
                {dict.common.next}
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-6 overflow-hidden rounded-panel border border-surface-border bg-white shadow-subtle">
          {loadingAudit ? (
            <div className="space-y-3 p-6">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : items.length === 0 ? (
            <p className="px-6 py-12 text-center text-sm text-ink-secondary">
              {dict.admin.historyEmpty}
            </p>
          ) : (
            <div className="divide-y divide-surface-border">
              {items.map((log) => {
                const reasonMeta =
                  log.metadata && typeof log.metadata.reason === 'string'
                    ? log.metadata.reason
                    : null;
                return (
                  <div key={log.id} className="p-5 hover:bg-surface-subtle/50">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="bordeaux">{log.action}</Badge>
                        <Badge variant="neutral">
                          {entityLabels[log.entity_type] ?? log.entity_type}
                        </Badge>
                        <span className="text-xs font-medium text-ink">
                          {log.admin?.full_name ?? dict.admin.systemActor}
                        </span>
                      </div>
                      <span className="font-mono text-xs tabular-nums text-ink-secondary">
                        {formatDateTime(log.created_at, locale)}
                      </span>
                    </div>
                    {reasonMeta && (
                      <p className="mt-2 text-xs text-ink-secondary">
                        <span className="font-medium text-ink">{dict.admin.historyReasonLabel} :</span>{' '}
                        {reasonMeta}
                      </p>
                    )}
                    {(log.previous_values || log.new_values) && (
                      <div className="mt-3 grid gap-3 text-xs md:grid-cols-2">
                        {log.previous_values && (
                          <div className="rounded-control bg-surface-subtle p-3">
                            <p className="font-medium text-ink-secondary">{dict.admin.historyBefore}</p>
                            <pre className="mt-1 overflow-x-auto font-mono text-[11px] text-ink">
                              {JSON.stringify(log.previous_values, null, 2)}
                            </pre>
                          </div>
                        )}
                        {log.new_values && (
                          <div className="rounded-control bg-bordeaux-tint p-3">
                            <p className="font-medium text-bordeaux-primary">{dict.admin.historyAfter}</p>
                            <pre className="mt-1 overflow-x-auto font-mono text-[11px] text-ink">
                              {JSON.stringify(log.new_values, null, 2)}
                            </pre>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex items-center justify-between border-t border-surface-border px-5 py-3.5 text-xs text-ink-secondary">
            <span className="font-mono tabular-nums">
              {t(dict.common.pageOf, { page, total: totalPages })}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                {dict.common.previous}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                {dict.common.next}
              </Button>
            </div>
          </div>
        </div>
      )}
    </AdminShell>
  );
}
