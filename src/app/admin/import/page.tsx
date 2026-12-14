'use client';

import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
} from 'lucide-react';
import type { ImportJob, ImportRowIssue, ParticipantRole } from '@/types/database';
import { AdminShell } from '@/components/admin/AdminShell';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Modal } from '@/components/ui/modal';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { formatDateTime } from '@/lib/utils';

type MappingState = Record<string, string>;

interface ValidationResponse {
  fileName: string;
  encoding: string;
  delimiter: string;
  totalRows: number;
  summary: {
    valid: number;
    skipped: number;
    rejected: number;
    duplicatePhonesInFile: number;
    existingInDb: number;
  };
  issues: ImportRowIssue[];
  previewRows: Array<{
    rowNumber: number;
    status: 'valid' | 'duplicate_db' | 'error';
    data: {
      full_name?: string;
      phone?: string;
      role?: string;
      filiere?: string;
      niveau?: string;
      parrain_ref?: string | null;
    };
    errors: string[];
  }>;
}

export default function AdminImportPage() {
  const { dict, locale, t } = useLanguage();
  const [file, setFile] = useState<File | null>(null);
  const [delimiter, setDelimiter] = useState<string>('auto');
  const [headers, setHeaders] = useState<string[]>([]);
  const [encoding, setEncoding] = useState<string>('');
  const [totalRows, setTotalRows] = useState<number>(0);
  const [mapping, setMapping] = useState<MappingState>({});
  const [defaultRole, setDefaultRole] = useState<'' | ParticipantRole>('');
  const [updateExisting, setUpdateExisting] = useState(false);
  const [overwriteAssignments, setOverwriteAssignments] = useState(false);

  const [inspecting, setInspecting] = useState(false);
  const [validating, setValidating] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [confirmCommitOpen, setConfirmCommitOpen] = useState(false);
  const [validation, setValidation] = useState<ValidationResponse | null>(null);
  const [commitSummary, setCommitSummary] = useState<{
    totalRows: number;
    importedRows: number;
    skippedRows: number;
    rejectedRows: number;
    assignmentsCreated: number;
  } | null>(null);
  const [jobs, setJobs] = useState<ImportJob[]>([]);

  const mappableFields = [
    { key: 'full_name', label: dict.admin.colFullName, required: true },
    { key: 'phone', label: dict.admin.colPhone, required: true },
    { key: 'filiere', label: dict.admin.colFiliere, required: true },
    { key: 'niveau', label: dict.admin.colNiveau, required: true },
    { key: 'role', label: dict.admin.importFieldRole, required: false },
    { key: 'langue', label: dict.admin.importFieldLangue, required: false },
    { key: 'sexe', label: dict.admin.importFieldSexe, required: false },
    { key: 'formation', label: dict.admin.importFieldFormation, required: false },
    { key: 'salle', label: dict.admin.colSalle, required: false },
    { key: 'external_ref', label: dict.admin.importFieldExternalRef, required: false },
    { key: 'parrain_ref', label: dict.admin.importFieldParrainRef, required: false },
  ] as const;

  async function loadJobs() {
    try {
      const res = await fetch('/api/admin/import/jobs');
      if (res.ok) {
        const data = await res.json();
        setJobs((data.jobs ?? []) as ImportJob[]);
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    loadJobs();
  }, []);

  async function inspectCsvFile(selected: File, nextDelimiter: string) {
    setInspecting(true);
    try {
      const fd = new FormData();
      fd.append('file', selected);
      fd.append('inspectOnly', 'true');
      if (nextDelimiter !== 'auto') fd.append('delimiter', nextDelimiter);

      const res = await fetch('/api/admin/import/validate', { method: 'POST', body: fd });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error?.message ?? dict.search.networkErrorDesc);
        return;
      }

      setHeaders(json?.headers ?? []);
      setEncoding(json?.encoding ?? '');
      setTotalRows(json?.totalRows ?? 0);
      if (nextDelimiter === 'auto' && json?.delimiter) setDelimiter(json.delimiter);

      const suggested: MappingState = {};
      for (const [k, v] of Object.entries(json?.suggestedMapping ?? {})) {
        if (typeof v === 'string') suggested[k] = v;
      }
      setMapping(suggested);
    } catch {
      toast.error(dict.search.networkErrorDesc);
    } finally {
      setInspecting(false);
    }
  }

  async function handleFileSelect(selected: File | null) {
    setFile(selected);
    setValidation(null);
    setCommitSummary(null);
    setHeaders([]);
    if (!selected) return;
    await inspectCsvFile(selected, delimiter);
  }

  async function handleDelimiterChange(nextDelimiter: string) {
    setDelimiter(nextDelimiter);
    setValidation(null);
    setCommitSummary(null);
    if (file) {
      await inspectCsvFile(file, nextDelimiter);
    }
  }

  async function runDryValidation() {
    if (!file) return;
    setValidating(true);
    setCommitSummary(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('mapping', JSON.stringify(mapping));
      if (delimiter !== 'auto') fd.append('delimiter', delimiter);
      if (defaultRole) fd.append('defaultRole', defaultRole);
      fd.append('updateExisting', String(updateExisting));

      const res = await fetch('/api/admin/import/validate', { method: 'POST', body: fd });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error?.message ?? dict.admin.importValidateError);
        return;
      }
      setValidation(json as ValidationResponse);
    } catch {
      toast.error(dict.search.networkErrorDesc);
    } finally {
      setValidating(false);
    }
  }

  async function commitImport() {
    if (!file || !validation) return;
    setCommitting(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('mapping', JSON.stringify(mapping));
      if (delimiter !== 'auto') fd.append('delimiter', delimiter);
      if (defaultRole) fd.append('defaultRole', defaultRole);
      fd.append('updateExisting', String(updateExisting));
      fd.append('overwriteAssignments', String(overwriteAssignments));

      const res = await fetch('/api/admin/import/commit', { method: 'POST', body: fd });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error?.message ?? dict.admin.importCommitError);
        return;
      }
      setCommitSummary(json?.summary ?? null);
      setConfirmCommitOpen(false);
      toast.success(dict.admin.importSuccessToast);
      loadJobs();
    } catch {
      toast.error(dict.search.networkErrorDesc);
    } finally {
      setCommitting(false);
    }
  }

  const canCommit =
    Boolean(validation) &&
    ((validation?.summary.valid ?? 0) > 0 ||
      ((validation?.summary.skipped ?? 0) > 0 && Boolean(mapping.parrain_ref)));

  return (
    <AdminShell>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="signature-rule font-serif text-3xl font-medium text-ink">
            {dict.admin.importTitle}
          </h1>
          <p className="mt-3 text-sm text-ink-secondary">{dict.admin.importSubtitle}</p>
        </div>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a
          href="/api/admin/export/csv"
          download
          className="inline-flex h-10 items-center gap-2 rounded-control border border-surface-border bg-white px-4 text-xs font-medium text-ink hover:bg-surface-secondary"
        >
          <Download className="h-3.5 w-3.5" strokeWidth={1.6} />
          <span>{dict.common.exportCsv}</span>
        </a>
      </div>

      {/* Step 1: Select File */}
      <section className="mt-8 rounded-panel border border-surface-border bg-white p-6 shadow-subtle">
        <h2 className="font-serif text-lg font-medium text-bordeaux-primary">
          {dict.admin.importStep1}
        </h2>
        <div className="mt-4 grid gap-4 md:grid-cols-12">
          <label className="flex cursor-pointer flex-col items-center justify-center rounded-card border-2 border-dashed border-surface-border bg-surface-subtle p-6 text-center transition-colors hover:border-bordeaux-primary/50 md:col-span-9">
            <Upload className="h-6 w-6 text-bordeaux-primary" strokeWidth={1.6} />
            <span className="mt-2 text-sm font-medium text-ink">
              {file ? file.name : dict.admin.importDropzone}
            </span>
            {headers.length > 0 && (
              <span className="mt-1 font-mono text-xs text-ink-secondary">
                {t(dict.admin.importMetaLine, { rows: totalRows, encoding, delimiter })}
              </span>
            )}
            <input
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={(e) => handleFileSelect(e.target.files?.[0] ?? null)}
            />
          </label>

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-ink">
              {dict.admin.importDelimiterLabel}
            </label>
            <Select
              value={delimiter}
              onChange={(e) => handleDelimiterChange(e.target.value)}
              className="mt-1.5"
            >
              <option value="auto">{dict.admin.importDelimiterAuto}</option>
              <option value=";">{dict.admin.importDelimiterSemicolon}</option>
              <option value=",">{dict.admin.importDelimiterComma}</option>
              <option value={'\t'}>{dict.admin.importDelimiterTab}</option>
            </Select>
            {inspecting && (
              <p className="mt-2 text-xs text-ink-secondary">{dict.common.loading}</p>
            )}
          </div>
        </div>
      </section>

      {/* Step 2: Flexible Column Mapping */}
      {headers.length > 0 && (
        <section className="mt-6 rounded-panel border border-surface-border bg-white p-6 shadow-subtle">
          <h2 className="font-serif text-lg font-medium text-bordeaux-primary">
            {dict.admin.importStep2}
          </h2>
          <p className="mt-1 text-xs text-ink-secondary">{dict.admin.importDryRunNotice}</p>

          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {mappableFields.map((field) => (
              <div key={field.key}>
                <label className="block text-xs font-medium text-ink">
                  {field.label}{' '}
                  {field.required ? (
                    <span className="text-bordeaux-institutional">*</span>
                  ) : (
                    <span className="text-ink-muted">({dict.common.optional})</span>
                  )}
                </label>
                <Select
                  value={mapping[field.key] ?? ''}
                  onChange={(e) =>
                    setMapping((prev) => ({ ...prev, [field.key]: e.target.value }))
                  }
                  className="mt-1 h-10"
                >
                  <option value="">{dict.admin.importUnmappedOption}</option>
                  {headers.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </Select>
              </div>
            ))}
          </div>

          <div className="mt-6 grid gap-4 border-t border-surface-border pt-5 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-ink">
                {dict.admin.importDefaultRole}
              </label>
              <Select
                value={defaultRole}
                onChange={(e) => setDefaultRole(e.target.value as '' | ParticipantRole)}
                className="mt-1 h-10"
              >
                <option value="">{dict.admin.importDefaultRoleNone}</option>
                <option value="FILLEUL">{dict.common.roleFilleul}</option>
                <option value="PARRAIN">{dict.common.roleParrain}</option>
              </Select>
            </div>
            <div className="space-y-2.5 pt-2 text-xs text-ink-secondary">
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={updateExisting}
                  onChange={(e) => setUpdateExisting(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-bordeaux-primary"
                />
                <span>{dict.admin.importUpdateExisting}</span>
              </label>
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={overwriteAssignments}
                  onChange={(e) => setOverwriteAssignments(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-bordeaux-primary"
                />
                <span>{dict.admin.importOverwriteAssignments}</span>
              </label>
            </div>
          </div>

          <div className="mt-6">
            <Button onClick={runDryValidation} disabled={validating}>
              <FileSpreadsheet className="h-4 w-4" strokeWidth={1.6} />
              <span>{validating ? dict.common.loading : dict.admin.importValidateBtn}</span>
            </Button>
          </div>
        </section>
      )}

      {/* Step 3: Dry-run Validation & Preview */}
      {validation && (
        <section className="mt-6 space-y-5 rounded-panel border border-surface-border bg-white p-6 shadow-subtle">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="font-serif text-lg font-medium text-bordeaux-primary">
              {dict.admin.importStep3}
            </h2>
            <Button
              onClick={() => setConfirmCommitOpen(true)}
              disabled={committing || !canCommit}
            >
              <CheckCircle2 className="h-4 w-4" strokeWidth={1.6} />
              <span>{committing ? dict.common.saving : dict.admin.importCommitBtn}</span>
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-control border border-surface-border bg-surface-subtle p-3.5">
              <p className="text-xs text-ink-secondary">{dict.admin.importTotalRows}</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink">
                {validation.totalRows}
              </p>
            </div>
            <div className="rounded-control border border-[#A7F3D0] bg-[#ECFDF5] p-3.5">
              <p className="text-xs text-[#065F46]">{dict.admin.importReadyRows}</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#065F46]">
                {validation.summary.valid}
              </p>
            </div>
            <div className="rounded-control border border-[#FDE68A] bg-[#FFFBEB] p-3.5">
              <p className="text-xs text-[#92400E]">{dict.admin.importSkippedRows}</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#92400E]">
                {validation.summary.skipped}
              </p>
            </div>
            <div className="rounded-control border border-[#FECACA] bg-[#FEF2F2] p-3.5">
              <p className="text-xs text-[#991B1B]">{dict.admin.importRejectedRows}</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#991B1B]">
                {validation.summary.rejected}
              </p>
            </div>
          </div>

          {validation.issues.length > 0 && (
            <div className="rounded-card border border-[#FDE68A] bg-[#FFFBEB] p-4">
              <h3 className="flex items-center gap-2 text-xs font-medium text-[#92400E]">
                <AlertTriangle className="h-4 w-4" strokeWidth={1.6} />
                <span>{t(dict.admin.importIssuesTitle, { count: validation.issues.length })}</span>
              </h3>
              <ul className="mt-2.5 max-h-44 space-y-1.5 overflow-y-auto text-xs text-ink">
                {validation.issues.slice(0, 40).map((issue, idx) => (
                  <li key={idx}>
                    <span className="font-mono font-medium">
                      {dict.admin.importRowLabel} {issue.rowNumber}
                    </span>{' '}
                    — {issue.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Preview table */}
          <div className="overflow-x-auto rounded-control border border-surface-border">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-surface-border bg-surface-subtle text-ink-secondary">
                <tr>
                  <th className="px-3 py-2.5">{dict.admin.importRowLabel}</th>
                  <th className="px-3 py-2.5">{dict.common.status}</th>
                  <th className="px-3 py-2.5">{dict.admin.colFullName}</th>
                  <th className="px-3 py-2.5">{dict.admin.colPhone}</th>
                  <th className="px-3 py-2.5">{dict.admin.colRole}</th>
                  <th className="px-3 py-2.5">{dict.admin.colFiliereNiveau}</th>
                  <th className="px-3 py-2.5">{dict.admin.importDetailLabel}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-border">
                {validation.previewRows.slice(0, 30).map((r) => (
                  <tr key={r.rowNumber}>
                    <td className="px-3 py-2 font-mono">{r.rowNumber}</td>
                    <td className="px-3 py-2">
                      <Badge
                        variant={
                          r.status === 'valid'
                            ? 'success'
                            : r.status === 'duplicate_db'
                              ? 'warning'
                              : 'danger'
                        }
                      >
                        {r.status === 'valid'
                          ? dict.admin.importStatusValid
                          : r.status === 'duplicate_db'
                            ? dict.admin.importStatusDuplicateDb
                            : dict.admin.importStatusError}
                      </Badge>
                    </td>
                    <td className="px-3 py-2 font-medium text-ink">{r.data.full_name || '—'}</td>
                    <td className="px-3 py-2 font-mono">{r.data.phone || '—'}</td>
                    <td className="px-3 py-2">
                      {r.data.role === 'PARRAIN'
                        ? dict.common.roleParrain
                        : r.data.role === 'FILLEUL'
                          ? dict.common.roleFilleul
                          : r.data.role || '—'}
                    </td>
                    <td className="px-3 py-2">
                      {r.data.filiere || '—'} / {r.data.niveau || '—'}
                    </td>
                    <td className="px-3 py-2 text-[#991B1B]">{r.errors.join(' ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Step 4: Final Commit Summary */}
      {commitSummary && (
        <section className="mt-6 rounded-panel border border-[#A7F3D0] bg-[#ECFDF5] p-6">
          <h2 className="font-serif text-lg font-medium text-[#065F46]">
            {dict.admin.importStep4}
          </h2>
          <p className="mt-2 text-sm text-[#065F46]">
            {t(dict.admin.importSummaryLine, {
              imported: commitSummary.importedRows,
              skipped: commitSummary.skippedRows,
              rejected: commitSummary.rejectedRows,
              assignments: commitSummary.assignmentsCreated,
            })}
          </p>
        </section>
      )}

      {/* Import History */}
      <section className="mt-8 rounded-panel border border-surface-border bg-white shadow-subtle">
        <div className="border-b border-surface-border px-6 py-4">
          <h2 className="font-serif text-lg font-medium text-ink">
            {dict.admin.importHistoryTitle}
          </h2>
        </div>
        {jobs.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-ink-secondary">
            {dict.admin.importHistoryEmpty}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-surface-border bg-surface-subtle text-ink-secondary">
                <tr>
                  <th className="px-5 py-3">{dict.admin.colDate}</th>
                  <th className="px-5 py-3">{dict.admin.importFileLabel}</th>
                  <th className="px-5 py-3">{dict.common.status}</th>
                  <th className="px-5 py-3">{dict.admin.importImportedTotalLabel}</th>
                  <th className="px-5 py-3">{dict.admin.importRejectedRows}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-border">
                {jobs.map((job) => (
                  <tr key={job.id}>
                    <td className="px-5 py-3 font-mono text-ink-secondary">
                      {formatDateTime(job.created_at, locale)}
                    </td>
                    <td className="px-5 py-3 font-medium text-ink">{job.file_name}</td>
                    <td className="px-5 py-3">
                      <Badge
                        variant={
                          job.status === 'COMPLETED'
                            ? 'success'
                            : job.status === 'FAILED'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {job.status === 'COMPLETED'
                          ? dict.admin.importJobStatusCompleted
                          : job.status === 'PARTIAL'
                            ? dict.admin.importJobStatusPartial
                            : job.status === 'FAILED'
                              ? dict.admin.importJobStatusFailed
                              : job.status}
                      </Badge>
                    </td>
                    <td className="px-5 py-3 font-mono tabular-nums">
                      {job.imported_rows} / {job.total_rows}
                    </td>
                    <td className="px-5 py-3 font-mono tabular-nums">{job.rejected_rows}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Explicit Confirmation Modal Before Writing to DB */}
      <Modal
        open={confirmCommitOpen}
        onClose={() => setConfirmCommitOpen(false)}
        title={dict.admin.importConfirmModalTitle}
        description={
          validation
            ? t(dict.admin.importConfirmModalDesc, {
                valid: validation.summary.valid,
                skipped: validation.summary.skipped,
                rejected: validation.summary.rejected,
              })
            : undefined
        }
      >
        <div className="flex justify-end gap-2.5">
          <Button variant="outline" onClick={() => setConfirmCommitOpen(false)}>
            {dict.common.cancel}
          </Button>
          <Button disabled={committing} onClick={commitImport}>
            {committing ? dict.common.saving : dict.common.confirm}
          </Button>
        </div>
      </Modal>
    </AdminShell>
  );
}
