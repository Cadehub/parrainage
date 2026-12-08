'use client';

import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { AuditLog } from '@/types/database';
import { AdminShell } from '@/components/admin/AdminShell';
import { Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { formatDateTime } from '@/lib/utils';

export default function AdminHistoryPage() {
  const { dict, locale, t } = useLanguage();
  const [items, setItems] = useState<AuditLog[]>([]);
  const [entityType, setEntityType] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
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
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [entityType, page, dict.admin.loadError, dict.search.networkErrorDesc]);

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
      </div>

      <div className="mt-6 overflow-hidden rounded-panel border border-surface-border bg-white shadow-subtle">
        {loading ? (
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
            {items.map((log) => (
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
            ))}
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
    </AdminShell>
  );
}
