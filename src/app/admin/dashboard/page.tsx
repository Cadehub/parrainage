'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Database, RefreshCw, Upload } from 'lucide-react';
import type { AuditLog } from '@/types/database';
import { AdminShell } from '@/components/admin/AdminShell';
import {
  AttestationPreviewPanel,
  type PreviewFilleulOption,
} from '@/components/admin/AttestationPreviewPanel';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { formatDateTime } from '@/lib/utils';

interface DashboardData {
  kpis: {
    totalParrains: number;
    totalFilleuls: number;
    totalAssignments: number;
    unassignedFilleuls: number;
    unassignedParrains: number;
  };
  recentLogs: AuditLog[];
}

export default function AdminDashboardPage() {
  const { dict, locale } = useLanguage();
  const [data, setData] = useState<DashboardData | null>(null);
  const [assignedOptions, setAssignedOptions] = useState<PreviewFilleulOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function loadDashboard() {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [res, assignRes] = await Promise.all([
        fetch('/api/admin/dashboard'),
        fetch('/api/admin/assignments'),
      ]);
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json?.error?.message ?? dict.admin.loadError);
      } else {
        setData(json as DashboardData);
      }
      if (assignRes.ok) {
        const assignJson = await assignRes.json().catch(() => null);
        const rows = (assignJson?.activeAssignments ?? []) as Array<{
          filleul_id: string;
          parrain_phone_raw?: string | null;
          filleul?: { full_name?: string | null };
          parrain?: { full_name?: string | null; phone?: string | null; phone_raw?: string | null } | null;
        }>;
        setAssignedOptions(
          rows
            .filter((r) => Boolean(r.filleul?.full_name))
            .slice(0, 50)
            .map((r) => {
              const pName = r.parrain?.full_name?.trim();
              const pPhone = r.parrain_phone_raw || r.parrain?.phone_raw || r.parrain?.phone || '';
              return {
                filleulId: r.filleul_id,
                filleulName: r.filleul!.full_name!,
                parrainName: pName || (pPhone ? `Parrain : ${pPhone}` : 'Parrain'),
              };
            })
        );
      }
    } catch {
      setErrorMsg(dict.search.networkErrorDesc);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDashboard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const kpis = data?.kpis ?? {
    totalParrains: 0,
    totalFilleuls: 0,
    totalAssignments: 0,
    unassignedFilleuls: 0,
    unassignedParrains: 0,
  };

  const isEmpty = kpis.totalParrains === 0 && kpis.totalFilleuls === 0;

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
            {dict.admin.dashboardTitle}
          </h1>
          <p className="mt-3 text-sm text-ink-secondary">{dict.admin.dashboardSubtitle}</p>
        </div>
        <Button variant="outline" size="sm" onClick={loadDashboard} disabled={loading}>
          <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.6} />
          <span>{dict.common.refresh}</span>
        </Button>
      </div>

      {errorMsg && (
        <div className="mt-6 rounded-card border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#991B1B]">
          {errorMsg}
        </div>
      )}

      {/* KPIs Grid — 100% live from PostgreSQL */}
      <div className="mt-6 grid grid-cols-2 gap-3 sm:mt-8 sm:gap-4 lg:grid-cols-5">
        {loading
          ? Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="rounded-card border border-surface-border bg-white p-5">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="mt-3 h-8 w-16" />
              </div>
            ))
          : [
              { label: dict.admin.kpiParrains, value: kpis.totalParrains, accent: 'text-bordeaux-primary' },
              { label: dict.admin.kpiFilleuls, value: kpis.totalFilleuls, accent: 'text-bordeaux-primary' },
              { label: dict.admin.kpiAssignments, value: kpis.totalAssignments, accent: 'text-gold-dark' },
              { label: dict.admin.kpiUnassignedFilleuls, value: kpis.unassignedFilleuls, accent: 'text-ink' },
              { label: dict.admin.kpiUnassignedParrains, value: kpis.unassignedParrains, accent: 'text-ink' },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-card border border-surface-border bg-white p-5 shadow-subtle"
              >
                <p className="text-xs font-medium text-ink-secondary">{item.label}</p>
                <p className={`mt-2 font-mono text-3xl font-semibold tabular-nums ${item.accent}`}>
                  {item.value}
                </p>
              </div>
            ))}
      </div>

      {/* Explicit Empty Official Data Notice */}
      {!loading && isEmpty && (
        <div className="mt-6 flex flex-col items-start justify-between gap-4 rounded-card border border-gold/45 bg-white p-6 shadow-subtle sm:flex-row sm:items-center">
          <div className="flex items-start gap-3.5">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-bordeaux-light text-bordeaux-primary">
              <Database className="h-5 w-5" strokeWidth={1.6} />
            </span>
            <div>
              <h2 className="font-serif text-lg font-medium text-ink">
                {dict.admin.emptyDataNoticeTitle}
              </h2>
              <p className="mt-1 max-w-2xl text-sm text-ink-secondary">
                {dict.admin.emptyDataNoticeDesc}
              </p>
            </div>
          </div>
          <Link
            href="/admin/import"
            className="inline-flex shrink-0 items-center gap-2 rounded-control bg-bordeaux-primary px-4 py-2.5 text-sm font-medium text-white hover:bg-bordeaux-institutional"
          >
            <Upload className="h-4 w-4" strokeWidth={1.6} />
            <span>{dict.admin.goToImport}</span>
          </Link>
        </div>
      )}

      {/* Official Attestation Live PDF Preview */}
      <div className="mt-8">
        <AttestationPreviewPanel
          assignedOptions={assignedOptions}
          docLocale={locale}
          showManageLink
        />
      </div>

      {/* Recent Operations */}
      <section className="mt-8 rounded-panel border border-surface-border bg-white shadow-subtle">
        <div className="flex items-center justify-between border-b border-surface-border px-6 py-4">
          <h2 className="font-serif text-lg font-medium text-ink">
            {dict.admin.recentOpsTitle}
          </h2>
          <Link
            href="/admin/historique"
            className="inline-flex items-center gap-1 text-xs font-medium text-bordeaux-primary hover:text-bordeaux-institutional"
          >
            <span>{dict.admin.navHistory}</span>
            <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.6} />
          </Link>
        </div>

        {loading ? (
          <div className="space-y-3 p-6">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : !data?.recentLogs?.length ? (
          <p className="px-6 py-10 text-center text-sm text-ink-secondary">
            {dict.admin.recentOpsEmpty}
          </p>
        ) : (
          <>
            <div className="divide-y divide-surface-border md:hidden">
              {data.recentLogs.map((log) => (
                <div key={log.id} className="space-y-1.5 px-4 py-3.5 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="bordeaux">{log.action}</Badge>
                    <span className="font-mono text-[11px] tabular-nums text-ink-secondary">
                      {formatDateTime(log.created_at, locale)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-ink-secondary">
                    <span>{entityLabels[log.entity_type] ?? log.entity_type}</span>
                    <span className="font-medium text-ink">
                      {log.admin?.full_name ?? dict.admin.systemActor}
                    </span>
                  </div>
                </div>
              ))}
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-surface-border bg-surface-subtle text-xs text-ink-secondary">
                  <tr>
                    <th className="px-6 py-3 font-medium">{dict.admin.colDate}</th>
                    <th className="px-6 py-3 font-medium">{dict.admin.colAction}</th>
                    <th className="px-6 py-3 font-medium">{dict.admin.colEntity}</th>
                    <th className="px-6 py-3 font-medium">{dict.admin.colAdmin}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-border">
                  {data.recentLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-surface-subtle/60">
                      <td className="whitespace-nowrap px-6 py-3.5 font-mono text-xs tabular-nums text-ink-secondary">
                        {formatDateTime(log.created_at, locale)}
                      </td>
                      <td className="px-6 py-3.5">
                        <Badge variant="bordeaux">{log.action}</Badge>
                      </td>
                      <td className="px-6 py-3.5 text-ink-secondary">
                        {entityLabels[log.entity_type] ?? log.entity_type}
                      </td>
                      <td className="px-6 py-3.5 text-ink">
                        {log.admin?.full_name ?? dict.admin.systemActor}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </AdminShell>
  );
}
