'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ArrowLeft, Download, Save, Trash2 } from 'lucide-react';
import type { Participant, ParticipantLangue, ParticipantRole, ParticipantSexe } from '@/types/database';
import { AdminShell } from '@/components/admin/AdminShell';
import { Button } from '@/components/ui/button';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Modal } from '@/components/ui/modal';
import { Skeleton } from '@/components/ui/skeleton';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { formatParrainIdentifier } from '@/lib/normalization';
import { formatDateTime } from '@/lib/utils';

interface DetailPayload {
  participant: Participant;
  activeParrain: Participant | null;
  activeAssignmentMeta?: {
    id: string;
    parrain_phone_raw: string | null;
    matching_status: string;
    matching_notes: string | null;
  } | null;
  activeFilleuls: Participant[];
  assignmentHistory: Array<{
    id: string;
    status: string;
    assigned_at: string;
    ended_at?: string | null;
    parrain_phone_raw?: string | null;
    change_reason?: string | null;
    parrain?: {
      id: string;
      full_name: string | null;
      filiere: string | null;
      phone: string | null;
      phone_raw?: string | null;
    } | null;
  }>;
}

export default function AdminParticipantDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { dict, locale, t } = useLanguage();
  const [detail, setDetail] = useState<DetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [form, setForm] = useState({
    full_name: '',
    phone: '',
    role: 'FILLEUL' as ParticipantRole,
    filiere: '',
    niveau: '',
    langue: '' as '' | ParticipantLangue,
    sexe: '' as '' | ParticipantSexe,
    formation: '',
    salle: '',
    external_ref: '',
    notes: '',
    is_ambiguous: false,
    ambiguity_note: '',
  });

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const res = await fetch(`/api/admin/participants/${params.id}`);
        const json = await res.json().catch(() => null);
        if (!active) return;
        if (!res.ok) {
          toast.error(json?.error?.message ?? dict.admin.participantNotFound);
          router.push('/admin/participants');
          return;
        }
        const payload = json as DetailPayload;
        setDetail(payload);
        const p = payload.participant;
        setForm({
          full_name: p.full_name ?? '',
          phone: p.phone_raw ?? p.phone ?? '',
          role: p.role,
          filiere: p.filiere ?? '',
          niveau: p.niveau ?? '',
          langue: p.langue ?? '',
          sexe: p.sexe ?? '',
          formation: p.formation ?? '',
          salle: p.salle ?? '',
          external_ref: p.external_ref ?? '',
          notes: p.notes ?? '',
          is_ambiguous: Boolean(p.is_ambiguous),
          ambiguity_note: p.ambiguity_note ?? '',
        });
      } catch {
        if (active) {
          toast.error(dict.search.networkErrorDesc);
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [params.id, router, dict.admin.participantNotFound, dict.search.networkErrorDesc]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/participants/${params.id}`, {
        method: 'PATCH',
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
          notes: form.notes.trim() || null,
          is_ambiguous: form.is_ambiguous,
          ambiguity_note: form.ambiguity_note.trim() || null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error?.message ?? dict.admin.saveError);
        return;
      }
      toast.success(dict.admin.participantSaved);
      setDetail((prev) => (prev ? { ...prev, participant: json.participant } : prev));
    } catch {
      toast.error(dict.search.networkErrorDesc);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    try {
      const res = await fetch(`/api/admin/participants/${params.id}`, { method: 'DELETE' });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error?.message ?? dict.admin.participantDeleteError);
        setConfirmDelete(false);
        return;
      }
      toast.success(dict.admin.participantDeleted);
      router.push('/admin/participants');
    } catch {
      toast.error(dict.search.networkErrorDesc);
      setConfirmDelete(false);
    }
  }

  const hasActiveFilleulAssignment = Boolean(
    detail?.activeParrain || detail?.activeAssignmentMeta
  );
  const activeParrainIdent = detail
    ? formatParrainIdentifier(
        detail.activeParrain,
        detail.activeAssignmentMeta?.parrain_phone_raw,
        locale
      )
    : null;

  return (
    <AdminShell>
      <Link
        href="/admin/participants"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-secondary hover:text-bordeaux-primary"
      >
        <ArrowLeft className="h-4 w-4" strokeWidth={1.6} />
        <span>{dict.common.back}</span>
      </Link>

      {loading || !detail ? (
        <div className="mt-6 space-y-4">
          <Skeleton className="h-10 w-64" />
          <Skeleton className="h-80 w-full" />
        </div>
      ) : (
        <div className="mt-6 grid gap-6 lg:grid-cols-12">
          {/* Edit Form */}
          <form
            onSubmit={handleSave}
            className="min-w-0 space-y-5 rounded-panel border border-surface-border bg-white p-4 shadow-subtle sm:p-6 lg:col-span-8"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-surface-border pb-4">
              <div>
                <h1 className="font-serif text-2xl font-medium text-ink">
                  {detail.participant.full_name ??
                    formatParrainIdentifier(
                      detail.participant,
                      detail.participant.phone_raw,
                      locale
                    ).displayTitle}
                </h1>
                <p className="mt-1 font-mono text-xs text-ink-secondary">
                  ID : {detail.participant.id}
                </p>
              </div>
              <Badge variant={detail.participant.role === 'PARRAIN' ? 'gold' : 'bordeaux'}>
                {detail.participant.role === 'PARRAIN'
                  ? dict.common.roleParrain
                  : dict.common.roleFilleul}
              </Badge>
            </div>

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
                  className="mt-1"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-ink">{dict.admin.colRole}</label>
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
                  className="mt-1"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-ink">{dict.admin.colNiveau}</label>
                <Input
                  value={form.niveau}
                  onChange={(e) => setForm({ ...form, niveau: e.target.value })}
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

              <div className="sm:col-span-2 rounded-control border border-surface-border bg-surface-subtle p-3.5">
                <label className="flex items-center gap-2.5 text-xs font-medium text-ink">
                  <input
                    type="checkbox"
                    checked={form.is_ambiguous}
                    onChange={(e) => setForm({ ...form, is_ambiguous: e.target.checked })}
                    className="h-4 w-4 accent-bordeaux-primary"
                  />
                  <span>{dict.admin.ambiguousFlagLabel}</span>
                </label>
                {form.is_ambiguous && (
                  <div className="mt-3">
                    <label className="block text-xs text-ink-secondary">
                      {dict.admin.ambiguityNoteLabel}
                    </label>
                    <Input
                      value={form.ambiguity_note}
                      onChange={(e) => setForm({ ...form, ambiguity_note: e.target.value })}
                      className="mt-1"
                    />
                  </div>
                )}
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-ink">
                  {dict.admin.colNotes} ({dict.common.optional})
                </label>
                <Textarea
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  className="mt-1"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-border pt-4">
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span>{dict.common.delete}</span>
              </Button>
              <Button
                type="submit"
                disabled={saving || (!form.full_name.trim() && !form.phone.trim())}
              >
                <Save className="h-4 w-4" strokeWidth={1.6} />
                <span>{saving ? dict.common.saving : dict.common.save}</span>
              </Button>
            </div>
          </form>

          {/* Attribution Status Sidebar */}
          <div className="min-w-0 space-y-5 lg:col-span-4">
            <div className="rounded-panel border border-surface-border bg-white p-6 shadow-subtle">
              <h2 className="font-serif text-lg font-medium text-ink">
                {dict.admin.attributionStatusTitle}
              </h2>
              {detail.participant.role === 'FILLEUL' ? (
                hasActiveFilleulAssignment && activeParrainIdent ? (
                  <div className="mt-4 space-y-3">
                    <div className="rounded-control border border-bordeaux-primary/20 bg-bordeaux-tint p-4">
                      <p className="text-xs text-ink-secondary">{dict.admin.activeParrainLabel}</p>
                      <p className="mt-1 font-serif text-lg font-medium text-bordeaux-primary">
                        {activeParrainIdent.displayTitle}
                      </p>
                      {activeParrainIdent.hasName && (
                        <p className="mt-1 font-mono text-xs text-ink-secondary">
                          {[activeParrainIdent.contactPhone, detail.activeParrain?.filiere]
                            .filter(Boolean)
                            .join(' • ')}
                        </p>
                      )}
                      {detail.activeAssignmentMeta?.matching_notes && (
                        <p className="mt-1.5 text-[11px] text-gold-dark">
                          {detail.activeAssignmentMeta.matching_notes}
                        </p>
                      )}
                    </div>
                    <a
                      href={`/api/admin/attestation/${detail.participant.id}?locale=${locale}`}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-control bg-bordeaux-primary px-4 py-2.5 text-xs font-medium text-white hover:bg-bordeaux-institutional"
                    >
                      <Download className="h-3.5 w-3.5" strokeWidth={1.6} />
                      <span>{dict.admin.downloadPdfAdmin}</span>
                    </a>
                  </div>
                ) : (
                  <p className="mt-3 text-sm text-ink-secondary">
                    {dict.admin.noActiveAssignmentFilleul}
                  </p>
                )
              ) : (
                <div className="mt-4">
                  <p className="text-xs text-ink-secondary">
                    {t(dict.admin.activeFilleulsLabel, { count: detail.activeFilleuls.length })}
                  </p>
                  {detail.activeFilleuls.length === 0 ? (
                    <p className="mt-2 text-sm text-ink-secondary">
                      {dict.admin.noAssignedFilleulsParrain}
                    </p>
                  ) : (
                    <ul className="mt-3 space-y-2">
                      {detail.activeFilleuls.map((f) => (
                        <li
                          key={f.id}
                          className="rounded-control border border-surface-border bg-surface-subtle p-3 text-xs"
                        >
                          <Link
                            href={`/admin/participants/${f.id}`}
                            className="font-medium text-bordeaux-primary hover:underline"
                          >
                            {f.full_name ?? f.phone ?? '—'}
                          </Link>
                          <p className="mt-0.5 text-ink-secondary">
                            {[f.filiere, f.niveau, f.phone ?? f.phone_raw]
                              .filter(Boolean)
                              .join(' • ')}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <div className="mt-5 border-t border-surface-border pt-4">
                <Link
                  href="/admin/attributions"
                  className="text-xs font-medium text-bordeaux-primary hover:underline"
                >
                  {dict.admin.manageInAttributionsLink}
                </Link>
              </div>
            </div>

            {detail.assignmentHistory.length > 0 && (
              <div className="rounded-panel border border-surface-border bg-white p-6 shadow-subtle">
                <h3 className="font-serif text-base font-medium text-ink">
                  {dict.admin.assignmentHistoryTitle}
                </h3>
                <ul className="mt-3 space-y-2.5 text-xs">
                  {detail.assignmentHistory.map((h) => {
                    const hIdent = formatParrainIdentifier(
                      h.parrain,
                      h.parrain_phone_raw,
                      locale
                    );
                    return (
                      <li
                        key={h.id}
                        className="rounded-control border border-surface-border bg-surface-subtle p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-ink">{hIdent.displayTitle}</span>
                          <Badge variant={h.status === 'ACTIVE' ? 'success' : 'neutral'}>
                            {h.status === 'ACTIVE'
                              ? dict.admin.assignmentStatusActive
                              : h.status === 'REASSIGNED' || h.status === 'REPLACED'
                                ? dict.admin.assignmentStatusReplaced
                                : h.status === 'REVOKED'
                                  ? dict.admin.assignmentStatusRevoked
                                  : h.status}
                          </Badge>
                        </div>
                        <p className="mt-1 font-mono text-[11px] text-ink-secondary">
                          {formatDateTime(h.assigned_at, locale)}
                          {h.ended_at ? ` → ${formatDateTime(h.ended_at, locale)}` : ''}
                        </p>
                        {h.change_reason && (
                          <p className="mt-1 text-[11px] text-ink-secondary">
                            {dict.admin.historyReasonLabel} : {h.change_reason}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}

      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={dict.admin.deleteConfirmTitle}
        description={dict.admin.deleteConfirmDesc}
      >
        <div className="flex justify-end gap-2.5">
          <Button variant="outline" onClick={() => setConfirmDelete(false)}>
            {dict.common.cancel}
          </Button>
          <Button variant="danger" onClick={handleDelete}>
            {dict.common.confirm}
          </Button>
        </div>
      </Modal>
    </AdminShell>
  );
}
