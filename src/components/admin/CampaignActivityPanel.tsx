'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  Activity,
  Clock,
  Download,
  Eye,
  History,
  RefreshCw,
  Search,
  Unlock,
  Users,
} from 'lucide-react';
import type { FiliereFamily } from '@/types/database';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { Skeleton } from '@/components/ui/skeleton';

interface FamilyActivityKpis {
  parrains_total: number;
  parrains_consulted: number;
  parrains_not_consulted: number;
  parrains_confirmed: number;
  parrains_started_not_confirmed: number;
  filleuls_available: number;
  filleuls_reserved: number;
  filleuls_validated: number;
  reservations_released: number;
}

interface TrackingRow {
  eligible_parrain_id: string;
  full_name: string;
  phone: string | null;
  family: FiliereFamily;
  filiere: string;
  consulted: boolean;
  consult_count: number;
  first_consulted_at: string | null;
  last_consulted_at: string | null;
  has_selection: boolean;
  submitted_at: string | null;
  confirmed_at: string | null;
  submit_count: number;
  reserved_count: number;
  validated_count: number;
  status: string;
  reserved_filleuls: Array<{
    filleul_id: string;
    full_name: string;
    filiere: string | null;
    status: string;
  }>;
}

interface ActivityLogRow {
  id: string;
  eligible_parrain_id: string | null;
  parrain_name: string | null;
  filleul_id: string | null;
  filleul_name: string | null;
  admin_name: string | null;
  family: FiliereFamily | null;
  event_type: string;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

const EVENT_LABELS: Record<string, string> = {
  FORM_CONSULTED: 'Consultation du formulaire',
  SELECTION_STARTED: 'Début de sélection',
  FILLEUL_SELECTED: 'Sélection du filleul',
  FILLEUL_REMOVED: 'Retrait du filleul',
  SELECTION_CONFIRMED: 'Confirmation de la sélection',
  SELECTION_MODIFIED: 'Modification de la sélection',
  RESERVATION_RELEASED_BY_ADMIN: 'Réservation libérée par l’administration',
  ALLOCATION_VALIDATED: 'Attribution validée',
  AUTO_DISTRIBUTED: 'Réattribution automatique',
  ADMIN_ALLOCATED: 'Attribution manuelle par l’administration',
};

function formatTime(iso: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number | null>>) {
  const escape = (value: string | number | null) => {
    const text = value == null ? '' : String(value);
    return `"${text.replaceAll('"', '""')}"`;
  };
  const csv = [
    headers.map(escape).join(';'),
    ...rows.map((row) => row.map(escape).join(';')),
  ].join('\r\n');
  const blob = new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function CampaignActivityPanel({
  campaignId,
  mode,
  onReleaseReservation,
}: {
  campaignId: string;
  mode: 'tracking' | 'activity';
  onReleaseReservation?: (filleulId: string) => Promise<void>;
}) {
  const [loading, setLoading] = useState(true);
  const [kpis, setKpis] = useState<{ GI: FamilyActivityKpis; GRT: FamilyActivityKpis } | null>(null);
  const [tracking, setTracking] = useState<TrackingRow[]>([]);
  const [logs, setLogs] = useState<ActivityLogRow[]>([]);

  // Filtres Suivi des parrains
  const [famFilter, setFamFilter] = useState<'ALL' | 'GI' | 'GRT'>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [nameFilter, setNameFilter] = useState('');
  const [consultDateFilter, setConsultDateFilter] = useState('');
  const [confirmDateFilter, setConfirmDateFilter] = useState('');

  // Filtres Journal
  const [eventFilter, setEventFilter] = useState<string>('ALL');
  const [logSearch, setLogSearch] = useState('');

  // Modales historique individuel
  const [selectedParrain, setSelectedParrain] = useState<TrackingRow | null>(null);
  const [selectedFilleul, setSelectedFilleul] = useState<{ id: string; name: string } | null>(null);

  const loadActivity = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/campaign/activity?campaign_id=${campaignId}`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        toast.error('Impossible de charger le journal des activités.');
        return;
      }
      const json = await res.json();
      setKpis(json.kpis ?? null);
      setTracking(json.tracking ?? []);
      setLogs(json.logs ?? []);
    } catch {
      toast.error('Erreur réseau.');
    } finally {
      setLoading(false);
    }
  }, [campaignId]);

  useEffect(() => {
    void loadActivity();
  }, [loadActivity]);

  const filteredTracking = useMemo(() => {
    const q = nameFilter.trim().toLowerCase();
    return tracking.filter((row) => {
      if (famFilter !== 'ALL' && row.family !== famFilter) return false;
      if (statusFilter !== 'ALL' && row.status !== statusFilter) return false;
      if (q && !row.full_name.toLowerCase().includes(q) && !(row.phone ?? '').includes(q)) {
        return false;
      }
      if (consultDateFilter) {
        const d = row.last_consulted_at?.slice(0, 10) ?? '';
        if (d !== consultDateFilter) return false;
      }
      if (confirmDateFilter) {
        const d = row.confirmed_at?.slice(0, 10) ?? '';
        if (d !== confirmDateFilter) return false;
      }
      return true;
    });
  }, [tracking, famFilter, statusFilter, nameFilter, consultDateFilter, confirmDateFilter]);

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return logs.filter((l) => {
      if (famFilter !== 'ALL' && l.family !== famFilter) return false;
      if (eventFilter !== 'ALL' && l.event_type !== eventFilter) return false;
      if (
        q &&
        !(l.parrain_name ?? '').toLowerCase().includes(q) &&
        !(l.filleul_name ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [logs, famFilter, eventFilter, logSearch]);

  const parrainLogs = useMemo(() => {
    if (!selectedParrain) return [];
    return logs.filter((l) => l.eligible_parrain_id === selectedParrain.eligible_parrain_id);
  }, [logs, selectedParrain]);

  const filleulLogs = useMemo(() => {
    if (!selectedFilleul) return [];
    return logs.filter((l) => l.filleul_id === selectedFilleul.id);
  }, [logs, selectedFilleul]);

  function exportTrackingCsv() {
    downloadCsv(
      'suivi_parrains.csv',
      [
        'Parrain',
        'Telephone',
        'Filiere',
        'Statut',
        'Consultations',
        'Premiere consultation',
        'Derniere consultation',
        'Formulaire rempli',
        'Date remplissage',
        'Nombre de soumissions',
        'Filleuls reserves',
        'Filleuls valides',
      ],
      filteredTracking.map((row) => [
        row.full_name,
        row.phone,
        row.family,
        row.status,
        row.consult_count,
        row.first_consulted_at ? formatTime(row.first_consulted_at) : null,
        row.last_consulted_at ? formatTime(row.last_consulted_at) : null,
        row.has_selection ? 'Oui' : 'Non',
        row.submitted_at ? formatTime(row.submitted_at) : null,
        row.submit_count,
        row.reserved_count,
        row.validated_count,
      ])
    );
  }

  function exportActivityCsv() {
    downloadCsv(
      'journal_activites.csv',
      ['Date et heure', 'Filiere', 'Evenement', 'Parrain', 'Filleul', 'Administrateur', 'Details'],
      filteredLogs.map((log) => [
        formatTime(log.created_at),
        log.family,
        EVENT_LABELS[log.event_type] ?? log.event_type,
        log.parrain_name,
        log.filleul_name,
        log.admin_name,
        log.metadata ? JSON.stringify(log.metadata) : null,
      ])
    );
  }

  if (loading && !kpis) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Tableau de bord des activités (GI et GRT séparés) */}
      {kpis && (
        <div className="grid gap-6 lg:grid-cols-2">
          {(['GI', 'GRT'] as const).map((fam) => {
            const k = kpis[fam];
            const items = [
              { label: 'Parrains autorisés', value: k.parrains_total },
              { label: 'Ont consulté le formulaire', value: k.parrains_consulted },
              { label: 'N’ont pas encore consulté', value: k.parrains_not_consulted },
              { label: 'Sélection confirmée', value: k.parrains_confirmed },
              { label: 'Commencée sans terminer', value: k.parrains_started_not_confirmed },
              { label: 'Filleuls disponibles', value: k.filleuls_available },
              { label: 'Filleuls réservés', value: k.filleuls_reserved },
              { label: 'Attributions validées', value: k.filleuls_validated },
              { label: 'Réservations libérées', value: k.reservations_released },
            ];
            return (
              <Card key={fam}>
                <CardHeader className="flex flex-row items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Activity className="h-4 w-4 text-bordeaux-primary" />
                    <h3 className="font-serif text-lg font-medium text-ink">
                      Activités — Filière {fam}
                    </h3>
                  </div>
                  <Button variant="ghost" size="sm" onClick={loadActivity} disabled={loading}>
                    <RefreshCw className="h-3.5 w-3.5" />
                  </Button>
                </CardHeader>
                <CardContent className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {items.map((it) => (
                    <div
                      key={it.label}
                      className="rounded-control border border-surface-border bg-surface-subtle px-2.5 py-2"
                    >
                      <p className="text-[11px] leading-tight text-ink-secondary">{it.label}</p>
                      <p className="mt-1 font-mono text-base font-semibold tabular-nums text-ink">
                        {it.value}
                      </p>
                    </div>
                  ))}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* ==================== SUIVI DES PARRAINS ==================== */}
      {mode === 'tracking' && (
        <Card>
          <CardHeader className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Users className="h-5 w-5 text-bordeaux-primary" />
                <h2 className="font-serif text-xl font-medium text-ink">Suivi des parrains</h2>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-ink-secondary">
                  {filteredTracking.length} parrain(s) affiché(s)
                </span>
                <Button size="sm" variant="outline" onClick={exportTrackingCsv}>
                  <Download className="h-3.5 w-3.5" />
                  <span>Exporter</span>
                </Button>
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
                <Input
                  value={nameFilter}
                  onChange={(e) => setNameFilter(e.target.value)}
                  placeholder="Nom du parrain..."
                  className="h-9 pl-9 text-xs"
                />
              </div>
              <Select
                value={famFilter}
                onChange={(e) => setFamFilter(e.target.value as 'ALL' | 'GI' | 'GRT')}
                className="h-9 text-xs"
              >
                <option value="ALL">Toutes filières (GI + GRT)</option>
                <option value="GI">GI uniquement</option>
                <option value="GRT">GRT uniquement</option>
              </Select>
              <Select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="h-9 text-xs"
              >
                <option value="ALL">Tous statuts</option>
                <option value="Non consulté">Non consulté</option>
                <option value="Formulaire consulté">Formulaire consulté</option>
                <option value="Sélection en cours">Sélection en cours</option>
                <option value="Sélection confirmée">Sélection confirmée</option>
                <option value="Sélection modifiée">Sélection modifiée</option>
                <option value="En attente de validation administrative">
                  En attente de validation
                </option>
                <option value="Attribution finalisée">Attribution finalisée</option>
              </Select>
              <Input
                type="date"
                value={consultDateFilter}
                onChange={(e) => setConsultDateFilter(e.target.value)}
                title="Filtrer par date de consultation"
                className="h-9 text-xs"
              />
              <Input
                type="date"
                value={confirmDateFilter}
                onChange={(e) => setConfirmDateFilter(e.target.value)}
                title="Filtrer par date de confirmation"
                className="h-9 text-xs"
              />
            </div>
          </CardHeader>

          <div className="divide-y divide-surface-border md:hidden">
            {filteredTracking.map((row) => (
              <div
                key={row.eligible_parrain_id}
                onClick={() => setSelectedParrain(row)}
                className="cursor-pointer space-y-2.5 p-4 transition-colors hover:bg-bordeaux-tint/40"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-ink">{row.full_name}</p>
                    <p className="font-mono text-xs text-ink-secondary">
                      {row.phone ?? 'Sans numéro'}
                    </p>
                  </div>
                  <Badge variant="bordeaux" className="shrink-0">
                    {row.family}
                  </Badge>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge
                    variant={
                      row.status === 'Attribution finalisée' ||
                      row.status === 'Sélection confirmée' ||
                      row.status === 'Sélection modifiée'
                        ? 'success'
                        : row.status === 'Non consulté'
                        ? 'neutral'
                        : 'gold'
                    }
                  >
                    {row.status}
                  </Badge>
                  <span className="font-mono font-semibold tabular-nums text-ink">
                    {row.reserved_count} / 5 réservé(s)
                  </span>
                  {row.consulted && (
                    <span className="text-ink-secondary">• Consulté ({row.consult_count}x)</span>
                  )}
                  {row.has_selection && (
                    <span className="text-ink-secondary">
                      • Rempli : {formatTime(row.submitted_at ?? row.confirmed_at)}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-surface-border bg-surface-subtle text-xs text-ink-secondary">
                <tr>
                  <th className="px-4 py-3 font-medium">Parrain</th>
                  <th className="px-4 py-3 font-medium">Filière</th>
                  <th className="px-4 py-3 font-medium">Consultation</th>
                  <th className="px-4 py-3 font-medium">Formulaire rempli</th>
                  <th className="px-4 py-3 font-medium">Filleuls réservés</th>
                  <th className="px-4 py-3 font-medium">Statut</th>
                  <th className="px-4 py-3 font-medium text-right">Historique</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-border">
                {filteredTracking.map((row) => (
                  <tr
                    key={row.eligible_parrain_id}
                    onClick={() => setSelectedParrain(row)}
                    className="cursor-pointer hover:bg-bordeaux-tint/40"
                  >
                    <td className="px-4 py-3">
                      <p className="font-medium text-ink">{row.full_name}</p>
                      <p className="font-mono text-xs text-ink-secondary">
                        {row.phone ?? 'Sans numéro'}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant="bordeaux">{row.family}</Badge>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {row.consulted ? (
                        <div>
                          <Badge variant="success">Oui ({row.consult_count}x)</Badge>
                          <p className="mt-0.5 text-[11px] text-ink-secondary">
                            {formatTime(row.last_consulted_at)}
                          </p>
                        </div>
                      ) : (
                        <span className="text-ink-muted">Non</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {row.has_selection ? (
                        <div>
                          <Badge variant="bordeaux">
                            Oui{row.submit_count > 1 ? ` (${row.submit_count} soumissions)` : ''}
                          </Badge>
                          <p className="mt-0.5 text-[11px] text-ink-secondary">
                            Rempli : {formatTime(row.submitted_at)}
                          </p>
                          {row.confirmed_at !== row.submitted_at && (
                            <p className="mt-0.5 text-[11px] text-ink-secondary">
                              Modifié : {formatTime(row.confirmed_at)}
                            </p>
                          )}
                        </div>
                      ) : (
                        <span className="text-ink-muted">Non</span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs font-semibold tabular-nums">
                      {row.reserved_count} / 5
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        variant={
                          row.status === 'Attribution finalisée' ||
                          row.status === 'Sélection confirmée' ||
                          row.status === 'Sélection modifiée'
                            ? 'success'
                            : row.status === 'Non consulté'
                            ? 'neutral'
                            : 'gold'
                        }
                      >
                        {row.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button size="sm" variant="ghost">
                        <Eye className="h-3.5 w-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* ==================== JOURNAL DES ACTIVITÉS ==================== */}
      {mode === 'activity' && (
        <Card>
          <CardHeader className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <History className="h-5 w-5 text-bordeaux-primary" />
                <h2 className="font-serif text-xl font-medium text-ink">
                  Journal des activités de la réattribution
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-ink-secondary">
                  {filteredLogs.length} événement(s) persistés en base
                </span>
                <Button size="sm" variant="outline" onClick={exportActivityCsv}>
                  <Download className="h-3.5 w-3.5" />
                  <span>Exporter</span>
                </Button>
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
                <Input
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Rechercher parrain ou filleul..."
                  className="h-9 pl-9 text-xs"
                />
              </div>
              <Select
                value={famFilter}
                onChange={(e) => setFamFilter(e.target.value as 'ALL' | 'GI' | 'GRT')}
                className="h-9 text-xs"
              >
                <option value="ALL">GI + GRT</option>
                <option value="GI">GI uniquement</option>
                <option value="GRT">GRT uniquement</option>
              </Select>
              <Select
                value={eventFilter}
                onChange={(e) => setEventFilter(e.target.value)}
                className="h-9 text-xs"
              >
                <option value="ALL">Tous les événements</option>
                {Object.entries(EVENT_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </Select>
            </div>
          </CardHeader>

          <CardContent className="divide-y divide-surface-border">
            {filteredLogs.length === 0 ? (
              <p className="py-10 text-center text-sm text-ink-secondary">
                Aucune activité enregistrée pour ces filtres.
              </p>
            ) : (
              filteredLogs.map((l) => (
                <div key={l.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-ink-secondary">
                        <Clock className="mr-1 inline h-3 w-3" />
                        {formatTime(l.created_at)}
                      </span>
                      {l.family && <Badge variant="bordeaux">{l.family}</Badge>}
                      <Badge variant="neutral">{EVENT_LABELS[l.event_type] ?? l.event_type}</Badge>
                    </div>
                    <p className="text-sm text-ink">
                      {l.parrain_name && <strong>{l.parrain_name}</strong>}
                      {l.filleul_name && (
                        <>
                          {' — Filleul : '}
                          <button
                            type="button"
                            onClick={() =>
                              l.filleul_id &&
                              setSelectedFilleul({ id: l.filleul_id, name: l.filleul_name! })
                            }
                            className="font-medium text-bordeaux-primary underline-offset-2 hover:underline"
                          >
                            {l.filleul_name}
                          </button>
                        </>
                      )}
                      {l.admin_name && (
                        <span className="text-xs text-ink-secondary"> (par {l.admin_name})</span>
                      )}
                    </p>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {/* Modale : Historique individuel d'un parrain */}
      <Modal
        open={Boolean(selectedParrain)}
        onClose={() => setSelectedParrain(null)}
        title={`Parrain : ${selectedParrain?.full_name ?? ''}`}
      >
        {selectedParrain && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 rounded-card border border-surface-border bg-surface-subtle p-3 text-xs">
              <div>
                <p className="text-ink-secondary">Filière</p>
                <p className="font-medium text-ink">{selectedParrain.filiere}</p>
              </div>
              <div>
                <p className="text-ink-secondary">Réservations actives</p>
                <p className="font-mono font-semibold text-bordeaux-primary">
                  {selectedParrain.reserved_count} / 5
                </p>
              </div>
              <div>
                <p className="text-ink-secondary">1re consultation</p>
                <p className="font-mono text-ink">{formatTime(selectedParrain.first_consulted_at)}</p>
              </div>
              <div>
                <p className="text-ink-secondary">Dernière consultation</p>
                <p className="font-mono text-ink">{formatTime(selectedParrain.last_consulted_at)}</p>
              </div>
              <div>
                <p className="text-ink-secondary">Formulaire rempli</p>
                <p className="font-mono text-ink">
                  {selectedParrain.has_selection
                    ? formatTime(selectedParrain.submitted_at)
                    : 'Pas encore'}
                </p>
              </div>
              <div>
                <p className="text-ink-secondary">Nombre de soumissions</p>
                <p className="font-mono font-semibold text-ink">{selectedParrain.submit_count}</p>
              </div>
            </div>

            {selectedParrain.reserved_filleuls.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                  Filleuls actuellement réservés / validés
                </p>
                {selectedParrain.reserved_filleuls.map((rf) => (
                  <div
                    key={rf.filleul_id}
                    className="flex items-center justify-between gap-2 rounded-control border border-surface-border px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-medium text-ink">{rf.full_name}</span>
                      <span className="ml-2 text-ink-secondary">({rf.filiere})</span>
                      <Badge
                        variant={rf.status === 'VALIDATED' ? 'success' : 'gold'}
                        className="ml-2"
                      >
                        {rf.status === 'VALIDATED' ? 'Attribution validée' : 'Réservé'}
                      </Badge>
                    </div>
                    {onReleaseReservation && rf.status === 'RESERVED' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await onReleaseReservation(rf.filleul_id);
                          setSelectedParrain(null);
                          await loadActivity();
                        }}
                      >
                        <Unlock className="h-3 w-3" />
                        <span>Libérer</span>
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                Historique chronologique (du plus récent au plus ancien)
              </p>
              <div className="max-h-64 divide-y divide-surface-border overflow-y-auto rounded-card border border-surface-border">
                {parrainLogs.length === 0 ? (
                  <p className="p-4 text-center text-xs text-ink-secondary">
                    Aucun événement enregistré pour ce parrain.
                  </p>
                ) : (
                  parrainLogs.map((ev) => (
                    <div key={ev.id} className="px-3 py-2 text-xs">
                      <span className="font-mono text-ink-secondary">{formatTime(ev.created_at)}</span>
                      {' — '}
                      <span className="font-medium text-ink">
                        {EVENT_LABELS[ev.event_type] ?? ev.event_type}
                      </span>
                      {ev.filleul_name && (
                        <span className="text-bordeaux-primary"> ({ev.filleul_name})</span>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Modale : Historique individuel d'un filleul */}
      <Modal
        open={Boolean(selectedFilleul)}
        onClose={() => setSelectedFilleul(null)}
        title={`Filleul : ${selectedFilleul?.name ?? ''}`}
      >
        <div className="max-h-80 divide-y divide-surface-border overflow-y-auto rounded-card border border-surface-border">
          {filleulLogs.length === 0 ? (
            <p className="p-4 text-center text-xs text-ink-secondary">
              Aucun événement pour ce filleul.
            </p>
          ) : (
            filleulLogs.map((ev) => (
              <div key={ev.id} className="px-3 py-2.5 text-xs">
                <span className="font-mono text-ink-secondary">{formatTime(ev.created_at)}</span>
                {' — '}
                <span className="font-medium text-ink">
                  {EVENT_LABELS[ev.event_type] ?? ev.event_type}
                </span>
                {ev.parrain_name && (
                  <span className="text-bordeaux-primary"> — Parrain : {ev.parrain_name}</span>
                )}
              </div>
            ))
          )}
        </div>
      </Modal>
    </div>
  );
}
