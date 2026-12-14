'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import type {
  CampaignFamilyOverview,
  CampaignOverview,
  CampaignStatus,
  CampaignValidationReport,
  FiliereFamily,
  SelectionCampaign,
} from '@/types/database';
import type { FamilyDistributionProposal } from '@/lib/campaign-rules';
import { AdminShell } from '@/components/admin/AdminShell';
import { CampaignActivityPanel } from '@/components/admin/CampaignActivityPanel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { Skeleton } from '@/components/ui/skeleton';

interface EligibleParrainRow {
  id: string;
  participant_id: string;
  family: FiliereFamily;
  full_name: string;
  phone: string | null;
  filiere: string | null;
  niveau: string | null;
  has_access_code: boolean;
  access_code_version: number;
  access_code_generated_at: string | null;
  submitted: boolean;
  submitted_at: string | null;
  allocations_count: number;
  allocated_filleuls: Array<{
    filleul_id: string;
    full_name: string;
    filiere: string | null;
    phone: string | null;
    source: string;
  }>;
  preferences: Array<{
    filleul_id: string;
    full_name: string;
    filiere: string | null;
    status: string;
    rank: number;
  }>;
}

interface AvailableParrain {
  id: string;
  full_name: string | null;
  phone: string | null;
  phone_raw: string | null;
  filiere: string | null;
  niveau: string | null;
  family: FiliereFamily | null;
}

interface UnallocatedFilleul {
  id: string;
  full_name: string | null;
  phone: string | null;
  phone_raw: string | null;
  filiere: string | null;
  niveau: string | null;
  family: FiliereFamily | null;
}

interface CampaignFilleulRow {
  id: string;
  full_name: string | null;
  phone: string | null;
  filiere: string | null;
  niveau: string | null;
  family: FiliereFamily | null;
  allocation_status: 'Disponible' | 'Réservé' | 'Validé';
  parrain_name: string | null;
}

interface ConflictItem {
  filleul_id: string;
  full_name: string;
  phone: string | null;
  filiere: string | null;
  niveau: string | null;
  family: FiliereFamily | null;
  requesters: Array<{
    eligible_parrain_id: string;
    full_name: string;
    phone: string | null;
    filiere: string | null;
    rank: number;
    current_allocations: number;
    requested_at: string;
  }>;
}

interface CampaignDashboardData {
  campaign: SelectionCampaign | null;
  overview: CampaignOverview | null;
  validation_report: CampaignValidationReport | null;
  eligible_parrains: EligibleParrainRow[];
  available_parrains: AvailableParrain[];
  unallocated_filleuls: UnallocatedFilleul[];
  all_filleuls?: CampaignFilleulRow[];
  participants_summary?: { parrains_count: number; filleuls_count: number };
}

type TabKey = 'overview' | 'tracking' | 'activity' | 'parrains' | 'filleuls' | 'conflicts' | 'distribution';

const STATUS_LABELS: Record<CampaignStatus, string> = {
  PREPARATION: '1. Préparation',
  OPEN: '2. Ouverte',
  CLOSED: '3. Clôturée',
  RESOLUTION: '4. Résolution',
  VALIDATION: '5. Validation finale',
  FINALIZED: '6. Finalisée',
};

export default function AdminCampaignPage() {
  const [tab, setTab] = useState<TabKey>('overview');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [data, setData] = useState<CampaignDashboardData | null>(null);
  const [conflicts, setConflicts] = useState<ConflictItem[]>([]);

  // Création de campagne
  const [newCampaignName, setNewCampaignName] = useState('Campagne de réattribution 2026');
  const [newCampaignYear, setNewCampaignYear] = useState('2026');
  const [customLinkSlug, setCustomLinkSlug] = useState('');

  // Filtres parrains
  const [parrainSearch, setParrainSearch] = useState('');
  const [familyFilter, setFamilyFilter] = useState<'ALL' | 'GI' | 'GRT'>('ALL');

  // Modales / ajouts
  const [showAddParrainModal, setShowAddParrainModal] = useState(false);
  const [availableSearch, setAvailableSearch] = useState('');
  const [selectedAvailableFamily, setSelectedAvailableFamily] = useState<Record<string, FiliereFamily>>({});
  const [manualName, setManualName] = useState('');
  const [manualPhone, setManualPhone] = useState('');
  const [manualFamily, setManualFamily] = useState<FiliereFamily>('GI');

  // Codes d'accès générés (affichés une seule fois)
  const [generatedCodes, setGeneratedCodes] = useState<
    Array<{ full_name: string | null; phone: string | null; family: string; access_code: string }>
  >([]);

  // Allocation manuelle
  const [allocModalParrain, setAllocModalParrain] = useState<EligibleParrainRow | null>(null);
  const [allocFilleulId, setAllocFilleulId] = useState('');

  // Modification nom / filière / numéro (parrain ou filleul)
  const [editTarget, setEditTarget] = useState<{
    participant_id: string;
    label: string;
  } | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editFiliere, setEditFiliere] = useState('GI2');

  // Filleuls tab + création manuelle de filleul
  const [filleulSearch, setFilleulSearch] = useState('');
  const [filleulFamilyFilter, setFilleulFamilyFilter] = useState<'ALL' | 'GI' | 'GRT'>('ALL');
  const [showAddFilleulModal, setShowAddFilleulModal] = useState(false);
  const [newFilleulName, setNewFilleulName] = useState('');
  const [newFilleulPhone, setNewFilleulPhone] = useState('');
  const [newFilleulFiliere, setNewFilleulFiliere] = useState('GI1');

  // Aperçu répartition automatique
  const [distProposal, setDistProposal] = useState<{
    GI: FamilyDistributionProposal;
    GRT: FamilyDistributionProposal;
  } | null>(null);
  const [editedTargets, setEditedTargets] = useState<Record<string, string>>({});

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [campRes, confRes] = await Promise.all([
        fetch('/api/admin/campaign', { cache: 'no-store' }),
        fetch('/api/admin/campaign/conflicts', { cache: 'no-store' }),
      ]);
      if (campRes.ok) {
        const json = (await campRes.json()) as CampaignDashboardData;
        setData(json);
      } else {
        const err = await campRes.json().catch(() => null);
        toast.error(err?.error?.message ?? 'Impossible de charger la campagne.');
      }
      if (confRes.ok) {
        const cJson = await confRes.json();
        setConflicts(cJson.conflicts ?? []);
      }
    } catch {
      toast.error('Erreur réseau.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function handleCreateCampaign(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/admin/campaign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newCampaignName.trim(), academic_year: newCampaignYear.trim() }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Création impossible.');
        return;
      }
      toast.success('Campagne créée en phase Préparation.');
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleFormLink(action: 'generate' | 'disable') {
    if (!data?.campaign) return;
    setBusy(true);
    try {
      const res = await fetch('/api/admin/campaign/form-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaign_id: data.campaign.id,
          action,
          custom_slug: action === 'generate' ? customLinkSlug.trim() || undefined : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Action impossible.');
        return;
      }
      setCustomLinkSlug('');
      toast.success(
        action === 'disable' ? 'Lien désactivé.' : 'Lien dynamique du formulaire créé.'
      );
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleTransition(to: 'OPEN' | 'CLOSED' | 'RESOLUTION' | 'VALIDATION') {
    if (!data?.campaign) return;
    setBusy(true);
    try {
      const res = await fetch('/api/admin/campaign/transition', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ campaign_id: data.campaign.id, to }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Transition refusée.');
        return;
      }
      const autoPlaced = json.result?.auto_distributed?.placed_total;
      if (to === 'CLOSED' && typeof autoPlaced === 'number') {
        toast.success(
          `Session clôturée : ${autoPlaced} réattribution(s) automatique(s) effectuée(s).`
        );
      } else {
        toast.success(`Statut mis à jour : ${STATUS_LABELS[to]}`);
      }
      setDistProposal(null);
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleAddAvailableParrain(p: AvailableParrain) {
    if (!data?.campaign) return;
    const fam = p.family ?? selectedAvailableFamily[p.id];
    if (!fam) {
      toast.error('Veuillez choisir la famille GI ou GRT pour ce parrain.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/admin/campaign/parrains', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaign_id: data.campaign.id,
          action: 'add',
          participant_id: p.id,
          family: fam,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Ajout impossible.');
        return;
      }
      toast.success(`${p.full_name ?? 'Parrain'} ajouté à la campagne.`);
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateManualParrain(e: React.FormEvent) {
    e.preventDefault();
    if (!data?.campaign) return;
    setBusy(true);
    try {
      const res = await fetch('/api/admin/campaign/parrains', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaign_id: data.campaign.id,
          action: 'create_and_add',
          full_name: manualName.trim(),
          phone: manualPhone.trim() || null,
          family: manualFamily,
          filiere: `${manualFamily}2`,
          niveau: '2',
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Création impossible.');
        return;
      }
      toast.success('Parrain créé et ajouté à la campagne.');
      setManualName('');
      setManualPhone('');
      setShowAddParrainModal(false);
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleAuthorizeAllParrains() {
    if (!data?.campaign) return;
    setBusy(true);
    try {
      const res = await fetch('/api/admin/campaign/parrains', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaign_id: data.campaign.id,
          action: 'authorize_all',
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Autorisation impossible.');
        return;
      }
      toast.success(`${json.result?.authorized ?? 0} parrain(s) autorisé(s).`);
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveParrain(eligibleId: string) {
    if (!data?.campaign) return;
    setBusy(true);
    try {
      const res = await fetch('/api/admin/campaign/parrains', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaign_id: data.campaign.id,
          action: 'remove',
          eligible_parrain_id: eligibleId,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Retrait impossible.');
        return;
      }
      toast.success('Parrain retiré de la campagne.');
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleAccessCode(
    action: 'generate' | 'revoke' | 'generate_missing',
    parrain?: EligibleParrainRow
  ) {
    if (!data?.campaign) return;
    setBusy(true);
    try {
      const res = await fetch('/api/admin/campaign/access-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaign_id: data.campaign.id,
          action,
          eligible_parrain_id: parrain?.id,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Opération impossible.');
        return;
      }
      if (action === 'revoke') {
        toast.success('Code d’accès révoqué.');
      } else if (action === 'generate' && json.access_code) {
        setGeneratedCodes([
          {
            full_name: parrain?.full_name ?? null,
            phone: parrain?.phone ?? null,
            family: parrain?.family ?? '',
            access_code: json.access_code,
          },
        ]);
        toast.success('Code d’accès généré.');
      } else if (action === 'generate_missing') {
        setGeneratedCodes(json.generated ?? []);
        toast.success(`${json.count ?? 0} code(s) généré(s).`);
      }
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleResolveConflict(filleulId: string, winnerEligibleId: string) {
    if (!data?.campaign) return;
    setBusy(true);
    try {
      const res = await fetch('/api/admin/campaign/conflicts/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaign_id: data.campaign.id,
          filleul_id: filleulId,
          winner_eligible_parrain_id: winnerEligibleId,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Résolution impossible.');
        return;
      }
      toast.success('Conflit résolu.');
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveParticipantEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/participants/${editTarget.participant_id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: editFullName.trim(),
          phone: editPhone.trim() || null,
          filiere: editFiliere,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Modification impossible.');
        return;
      }
      toast.success('Informations mises à jour.');
      setEditTarget(null);
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateFilleul(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const niveau = newFilleulFiliere.endsWith('2') ? '2' : '1';
      const res = await fetch('/api/admin/participants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: newFilleulName.trim(),
          phone: newFilleulPhone.trim() || null,
          role: 'FILLEUL',
          filiere: newFilleulFiliere,
          niveau,
          langue: 'FR',
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Création impossible.');
        return;
      }
      toast.success('Filleul ajouté.');
      setNewFilleulName('');
      setNewFilleulPhone('');
      setShowAddFilleulModal(false);
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleManualAllocate(filleulId: string, eligibleId: string | null) {
    if (!data?.campaign) return;
    setBusy(true);
    try {
      const res = await fetch('/api/admin/campaign/allocate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaign_id: data.campaign.id,
          filleul_id: filleulId,
          eligible_parrain_id: eligibleId,
          reason: eligibleId ? 'Attribution manuelle administrateur' : 'Retrait manuel administrateur',
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Modification impossible.');
        return;
      }
      toast.success(eligibleId ? 'Filleul attribué.' : 'Attribution retirée.');
      setAllocFilleulId('');
      setAllocModalParrain(null);
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleProposeDistribution() {
    if (!data?.campaign) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/campaign/distribute?campaign_id=${data.campaign.id}`, {
        cache: 'no-store',
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Calcul impossible.');
        return;
      }
      setDistProposal({ GI: json.GI, GRT: json.GRT });
      const initialEdits: Record<string, string> = {};
      for (const item of [...json.GI.items, ...json.GRT.items]) {
        initialEdits[item.filleulId] = item.eligibleParrainId;
      }
      setEditedTargets(initialEdits);
      toast.success('Aperçu de répartition généré (GI et GRT séparés).');
    } finally {
      setBusy(false);
    }
  }

  async function handleApplyDistribution() {
    if (!data?.campaign || !distProposal) return;
    const allProposed = [...distProposal.GI.items, ...distProposal.GRT.items];
    if (allProposed.length === 0) {
      toast.info('Aucun filleul restant à répartir.');
      return;
    }

    const items = allProposed.map((item) => {
      const target = editedTargets[item.filleulId] ?? item.eligibleParrainId;
      return {
        filleul_id: item.filleulId,
        eligible_parrain_id: target,
        edited: target !== item.eligibleParrainId,
      };
    });

    const proposalSummary = {
      GI: {
        constraintsSatisfied: distProposal.GI.constraintsSatisfied,
        warnings: distProposal.GI.warnings,
        itemsCount: distProposal.GI.items.length,
        parrainsUnderFiveCount: distProposal.GI.parrainsUnderFive.length,
      },
      GRT: {
        constraintsSatisfied: distProposal.GRT.constraintsSatisfied,
        warnings: distProposal.GRT.warnings,
        itemsCount: distProposal.GRT.items.length,
        parrainsUnderFiveCount: distProposal.GRT.parrainsUnderFive.length,
      },
    };

    setBusy(true);
    try {
      const res = await fetch('/api/admin/campaign/distribute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaign_id: data.campaign.id,
          items,
          proposal_snapshot: proposalSummary,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Application impossible.');
        return;
      }
      toast.success(`${json.result?.applied ?? items.length} attribution(s) appliquée(s).`);
      setDistProposal(null);
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleFinalizeCampaign() {
    if (!data?.campaign) return;
    setBusy(true);
    try {
      const res = await fetch('/api/admin/campaign/finalize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ campaign_id: data.campaign.id }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Validation finale bloquée.');
        return;
      }
      toast.success(
        `Campagne validée et publiée ! ${json.result?.assignments_created ?? 0} attribution(s) visible(s) sur le site public.`
      );
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  function downloadGeneratedCodesCsv() {
    if (generatedCodes.length === 0) return;
    const header = 'Nom complet;Téléphone;Filière;Code accès personnel\n';
    const rows = generatedCodes
      .map(
        (c) =>
          `"${(c.full_name ?? '').replace(/"/g, '""')}";"${c.phone ?? ''}";"${c.family}";"${c.access_code}"`
      )
      .join('\n');
    const blob = new Blob([`\uFEFF${header}${rows}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'codes-acces-parrains.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  const filteredParrains = useMemo(() => {
    const list = data?.eligible_parrains ?? [];
    const q = parrainSearch.trim().toLowerCase();
    return list.filter((p) => {
      if (familyFilter !== 'ALL' && p.family !== familyFilter) return false;
      if (!q) return true;
      return (
        p.full_name.toLowerCase().includes(q) ||
        (p.phone ?? '').toLowerCase().includes(q) ||
        (p.filiere ?? '').toLowerCase().includes(q)
      );
    });
  }, [data?.eligible_parrains, parrainSearch, familyFilter]);

  const filteredFilleuls = useMemo(() => {
    const list = data?.all_filleuls ?? [];
    const q = filleulSearch.trim().toLowerCase();
    return list
      .filter((f) => {
        if (filleulFamilyFilter !== 'ALL' && f.family !== filleulFamilyFilter) return false;
        if (!q) return true;
        return (
          (f.full_name ?? '').toLowerCase().includes(q) ||
          (f.phone ?? '').toLowerCase().includes(q) ||
          (f.filiere ?? '').toLowerCase().includes(q)
        );
      })
      .slice(0, 120);
  }, [data?.all_filleuls, filleulSearch, filleulFamilyFilter]);

  const filteredAvailable = useMemo(() => {
    const list = data?.available_parrains ?? [];
    const q = availableSearch.trim().toLowerCase();
    return list
      .filter((p) => {
        if (!q) return true;
        return (
          (p.full_name ?? '').toLowerCase().includes(q) ||
          (p.phone ?? p.phone_raw ?? '').toLowerCase().includes(q)
        );
      })
      .slice(0, 40);
  }, [data?.available_parrains, availableSearch]);

  const campaign = data?.campaign ?? null;
  const overview = data?.overview ?? null;
  const validationReport = data?.validation_report ?? null;

  return (
    <AdminShell>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="signature-rule font-serif text-3xl font-medium text-ink">
            Campagne de choix des filleuls
          </h1>
          <p className="mt-3 text-sm text-ink-secondary">
            Supervision des sélections par les parrains, résolution des conflits, répartition
            équilibrée GI / GRT et validation finale transactionnelle.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={loadAll} disabled={loading || busy}>
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Actualiser</span>
        </Button>
      </div>

      {loading && !data ? (
        <div className="mt-8 space-y-4">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : !campaign || campaign.status === 'FINALIZED' ? (
        <div className="mt-8 space-y-6">
          {campaign?.status === 'FINALIZED' && (
            <Card className="border-emerald-200 bg-emerald-50/50">
              <CardContent className="flex flex-col gap-4 py-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                  <CheckCircle2 className="h-6 w-6 shrink-0 text-emerald-700" />
                  <div>
                    <p className="font-medium text-ink">
                      Campagne « {campaign.name} » finalisée et publiée
                    </p>
                    <p className="text-xs text-ink-secondary">
                      Toutes les attributions sont désormais visibles sur le site public. Vous pouvez
                      rouvrir cette même campagne à tout moment : les attributions faites via le
                      formulaire resteront intactes.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="success">FINALISÉE</Badge>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleTransition('OPEN')}
                    disabled={busy}
                  >
                    Réouvrir cette campagne
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <h2 className="font-serif text-xl font-medium text-ink">
                Démarrer une nouvelle campagne de sélection
              </h2>
              <p className="text-sm text-ink-secondary">
                {data?.participants_summary
                  ? `${data.participants_summary.parrains_count} parrains et ${data.participants_summary.filleuls_count} filleuls sont actuellement en base.`
                  : 'Créez la campagne pour sélectionner les parrains autorisés et générer leurs codes d’accès.'}
              </p>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCreateCampaign} className="grid gap-4 sm:grid-cols-3">
                <Input
                  value={newCampaignName}
                  onChange={(e) => setNewCampaignName(e.target.value)}
                  placeholder="Nom de la campagne"
                  required
                />
                <Input
                  value={newCampaignYear}
                  onChange={(e) => setNewCampaignYear(e.target.value)}
                  placeholder="Année académique"
                />
                <Button type="submit" disabled={busy}>
                  <Plus className="h-4 w-4" />
                  <span>Créer la campagne</span>
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      ) : (
        <div className="mt-6 space-y-6">
          {/* Barre de workflow */}
          <Card className="border-bordeaux-primary/20 bg-bordeaux-tint/40">
            <CardContent className="flex flex-wrap items-center justify-between gap-4 py-4">
              <div>
                <div className="flex items-center gap-2.5">
                  <span className="font-serif text-lg font-medium text-ink">{campaign.name}</span>
                  <Badge variant="bordeaux">{STATUS_LABELS[campaign.status]}</Badge>
                </div>
                <p className="mt-1 text-xs text-ink-secondary">
                  Sélections libres (toutes filières, sans plafond) • À la validation finale :
                  complète d’abord chaque parrain à 5 filleuls min., puis distribue le reste +1 par
                  parrain dans sa filière • Site public masqué jusqu’à la validation finale.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {campaign.status === 'PREPARATION' && (
                  <Button onClick={() => handleTransition('OPEN')} disabled={busy}>
                    Ouvrir la campagne
                  </Button>
                )}
                {campaign.status === 'OPEN' && (
                  <>
                    <Button variant="outline" onClick={() => handleTransition('CLOSED')} disabled={busy}>
                      Clôturer les sélections
                    </Button>
                    <Button
                      onClick={handleFinalizeCampaign}
                      disabled={busy || !validationReport?.ready}
                    >
                      Valider la fin de campagne
                    </Button>
                  </>
                )}
                {campaign.status === 'CLOSED' && (
                  <>
                    <Button variant="outline" onClick={() => handleTransition('OPEN')} disabled={busy}>
                      Réouvrir
                    </Button>
                    <Button variant="outline" onClick={() => handleTransition('RESOLUTION')} disabled={busy}>
                      Passer en Résolution
                    </Button>
                    <Button
                      onClick={handleFinalizeCampaign}
                      disabled={busy || !validationReport?.ready}
                    >
                      Valider la fin de campagne
                    </Button>
                  </>
                )}
                {campaign.status === 'RESOLUTION' && (
                  <>
                    <Button variant="outline" onClick={() => handleTransition('OPEN')} disabled={busy}>
                      Réouvrir
                    </Button>
                    <Button variant="outline" onClick={() => handleTransition('VALIDATION')} disabled={busy}>
                      Passer en Validation finale
                    </Button>
                    <Button
                      onClick={handleFinalizeCampaign}
                      disabled={busy || !validationReport?.ready}
                    >
                      Valider la fin de campagne
                    </Button>
                  </>
                )}
                {campaign.status === 'VALIDATION' && (
                  <>
                    <Button variant="outline" onClick={() => handleTransition('OPEN')} disabled={busy}>
                      Réouvrir
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => handleTransition('RESOLUTION')}
                      disabled={busy}
                    >
                      Retour en Résolution
                    </Button>
                    <Button
                      onClick={handleFinalizeCampaign}
                      disabled={busy || !validationReport?.ready}
                    >
                      Valider la fin de campagne
                    </Button>
                  </>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Lien dynamique du formulaire parrain */}
          <Card>
            <CardContent className="flex flex-col gap-4 py-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Link2 className="h-4 w-4 shrink-0 text-bordeaux-primary" />
                  <span className="text-sm font-semibold text-ink">
                    Lien dynamique du formulaire de sélection
                  </span>
                  {campaign.form_token && campaign.form_link_active !== false ? (
                    <Badge variant="success">Actif</Badge>
                  ) : (
                    <Badge variant="warning">Non généré / désactivé</Badge>
                  )}
                </div>
                <p className="break-all font-mono text-xs text-ink-secondary">
                  {campaign.form_token && campaign.form_link_active !== false
                    ? `${typeof window !== 'undefined' ? window.location.origin : ''}/choisir?lien=${campaign.form_token}`
                    : `${typeof window !== 'undefined' ? window.location.origin : ''}/choisir`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={customLinkSlug}
                  onChange={(e) => setCustomLinkSlug(e.target.value)}
                  placeholder="Alias optionnel (ex: gi-grt-2026)"
                  className="h-9 w-full text-xs sm:w-52"
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleFormLink('generate')}
                  disabled={busy}
                >
                  <Link2 className="h-3.5 w-3.5" />
                  <span>{campaign.form_token ? 'Régénérer le lien' : 'Créer le lien'}</span>
                </Button>
                {campaign.form_token && campaign.form_link_active !== false && (
                  <>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        const url = `${window.location.origin}/choisir?lien=${campaign.form_token}`;
                        navigator.clipboard?.writeText(url);
                        toast.success('Lien du formulaire copié.');
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copier</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleFormLink('disable')}
                      disabled={busy}
                    >
                      Désactiver
                    </Button>
                  </>
                )}
                <a
                  href={
                    campaign.form_token && campaign.form_link_active !== false
                      ? `/choisir?lien=${encodeURIComponent(campaign.form_token)}`
                      : '/choisir'
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-9 items-center gap-1.5 rounded-control bg-bordeaux-primary px-3 text-xs font-medium text-white hover:bg-bordeaux-institutional"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Ouvrir le formulaire</span>
                </a>
              </div>
            </CardContent>
          </Card>

          {/* Onglets */}
          <div className="flex gap-2 overflow-x-auto border-b border-surface-border pb-3 md:flex-wrap">
            {(
              [
                { id: 'overview', label: 'Vue générale (GI / GRT)' },
                { id: 'tracking', label: 'Suivi des parrains' },
                { id: 'activity', label: 'Journal des activités' },
                {
                  id: 'parrains',
                  label: `Parrains autorisés (${data?.eligible_parrains.length ?? 0})`,
                },
                {
                  id: 'filleuls',
                  label: `Filleuls (${data?.all_filleuls?.length ?? 0})`,
                },
                { id: 'conflicts', label: `Conflits de sélection (${conflicts.length})` },
                { id: 'distribution', label: 'Répartition & Validation finale' },
              ] as Array<{ id: TabKey; label: string }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`shrink-0 whitespace-nowrap rounded-control px-3.5 py-2 text-xs font-medium transition-colors sm:px-4 sm:text-sm ${
                  tab === t.id
                    ? 'bg-bordeaux-primary text-white'
                    : 'bg-white text-ink-secondary hover:bg-surface-secondary hover:text-bordeaux-primary'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Bannière des codes générés */}
          {generatedCodes.length > 0 && (
            <Card className="border-gold/60 bg-gold-soft/40">
              <CardHeader className="flex flex-row items-center justify-between gap-4">
                <div>
                  <h3 className="font-serif text-lg font-medium text-ink">
                    Codes d’accès générés ({generatedCodes.length})
                  </h3>
                  <p className="text-xs text-ink-secondary">
                    Notez ou exportez ces codes maintenant : ils ne sont jamais stockés en clair et ne
                    pourront plus être affichés après fermeture.
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={downloadGeneratedCodesCsv}>
                    <Download className="h-3.5 w-3.5" />
                    <span>Exporter CSV</span>
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setGeneratedCodes([])}>
                    Fermer
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="max-h-60 overflow-y-auto">
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {generatedCodes.map((gc, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between rounded-control border border-surface-border bg-white px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{gc.full_name ?? 'Parrain'}</p>
                        <p className="text-ink-secondary">{gc.family}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(gc.access_code);
                          toast.success('Code copié.');
                        }}
                        className="inline-flex items-center gap-1 rounded bg-bordeaux-light px-2 py-1 font-mono font-semibold text-bordeaux-primary"
                      >
                        <span>{gc.access_code}</span>
                        <Copy className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* ==================== ONGLET 1 : VUE GÉNÉRALE ==================== */}
          {tab === 'overview' && overview && (
            <div className="grid gap-6 lg:grid-cols-2">
              {(['GI', 'GRT'] as const).map((fam) => (
                <FamilyOverviewCard key={fam} family={fam} stats={overview[fam]} />
              ))}
            </div>
          )}

          {/* ==================== ONGLET SUIVI DES PARRAINS ==================== */}
          {tab === 'tracking' && (
            <CampaignActivityPanel
              campaignId={campaign.id}
              mode="tracking"
              onReleaseReservation={(filleulId) => handleManualAllocate(filleulId, null)}
            />
          )}

          {/* ==================== ONGLET JOURNAL DES ACTIVITÉS ==================== */}
          {tab === 'activity' && (
            <CampaignActivityPanel
              campaignId={campaign.id}
              mode="activity"
              onReleaseReservation={(filleulId) => handleManualAllocate(filleulId, null)}
            />
          )}

          {/* ==================== ONGLET 2 : PARRAINS ==================== */}
          {tab === 'parrains' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-1 flex-wrap items-center gap-3">
                  <div className="relative min-w-[240px] flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                    <Input
                      value={parrainSearch}
                      onChange={(e) => setParrainSearch(e.target.value)}
                      placeholder="Rechercher un parrain par nom ou numéro..."
                      className="pl-10"
                    />
                  </div>
                  <Select
                    value={familyFilter}
                    onChange={(e) => setFamilyFilter(e.target.value as 'ALL' | 'GI' | 'GRT')}
                    className="w-36"
                  >
                    <option value="ALL">GI + GRT</option>
                    <option value="GI">GI uniquement</option>
                    <option value="GRT">GRT uniquement</option>
                  </Select>
                </div>

                <div className="flex flex-wrap gap-2">
                  {(data?.available_parrains.length ?? 0) > 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleAuthorizeAllParrains}
                      disabled={busy}
                    >
                      <Users className="h-3.5 w-3.5" />
                      <span>Autoriser tous ({data?.available_parrains.length})</span>
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleAccessCode('generate_missing')}
                    disabled={busy}
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    <span>Générer codes manquants</span>
                  </Button>
                  <Button size="sm" onClick={() => setShowAddParrainModal(true)}>
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>Ajouter un parrain</span>
                  </Button>
                </div>
              </div>

              <Card>
                {/* Mobile Cards : Parrains */}
                <div className="divide-y divide-surface-border md:hidden">
                  {filteredParrains.map((p) => (
                    <div key={p.id} className="space-y-3 p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium text-ink">{p.full_name}</p>
                          <p className="font-mono text-xs text-ink-secondary">
                            {p.phone ?? 'Sans numéro'}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <Badge variant="bordeaux">{p.family}</Badge>
                          <Badge
                            variant={p.allocations_count === 0 ? 'danger' : 'bordeaux'}
                          >
                            {p.allocations_count} filleul(s)
                          </Badge>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {p.has_access_code ? (
                          <Badge variant="success">Code actif (v{p.access_code_version})</Badge>
                        ) : (
                          <Badge variant="warning">Aucun code</Badge>
                        )}
                        {p.submitted ? (
                          <Badge variant="neutral">Soumis ({p.preferences.length})</Badge>
                        ) : (
                          <span className="text-ink-muted">Pas encore participé</span>
                        )}
                      </div>

                      {p.allocated_filleuls.length > 0 && (
                        <ul className="space-y-1 rounded-control bg-surface-subtle p-2.5 text-xs text-ink-secondary">
                          {p.allocated_filleuls.map((af) => (
                            <li key={af.filleul_id} className="flex items-center justify-between gap-2">
                              <span className="truncate">• {af.full_name}</span>
                              {(campaign.status === 'RESOLUTION' ||
                                campaign.status === 'VALIDATION') && (
                                <button
                                  type="button"
                                  onClick={() => handleManualAllocate(af.filleul_id, null)}
                                  className="shrink-0 text-[#991B1B] hover:underline"
                                >
                                  Retirer
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}

                      <div className="flex flex-wrap gap-1.5 pt-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setEditTarget({
                              participant_id: p.participant_id,
                              label: p.full_name,
                            });
                            setEditFullName(p.full_name);
                            setEditPhone(p.phone ?? '');
                            setEditFiliere(p.filiere ?? `${p.family}2`);
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          <span>Modifier</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleAccessCode('generate', p)}
                          disabled={busy}
                        >
                          <KeyRound className="h-3 w-3" />
                          <span>{p.has_access_code ? 'Réinitialiser' : 'Générer'}</span>
                        </Button>
                        {p.has_access_code && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleAccessCode('revoke', p)}
                            disabled={busy}
                          >
                            Révoquer
                          </Button>
                        )}
                        {(campaign.status === 'OPEN' ||
                          campaign.status === 'CLOSED' ||
                          campaign.status === 'RESOLUTION' ||
                          campaign.status === 'VALIDATION') && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setAllocModalParrain(p);
                              setAllocFilleulId('');
                            }}
                          >
                            <Plus className="h-3 w-3" />
                            <span>Attribuer</span>
                          </Button>
                        )}
                        {p.allocations_count === 0 && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleRemoveParrain(p.id)}
                            disabled={busy}
                            title="Retirer de la campagne"
                          >
                            <Trash2 className="h-3.5 w-3.5 text-[#991B1B]" />
                          </Button>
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
                        <th className="px-4 py-3 font-medium">Code d’accès</th>
                        <th className="px-4 py-3 font-medium">Sélections</th>
                        <th className="px-4 py-3 font-medium">Attribués</th>
                        <th className="px-4 py-3 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-surface-border">
                      {filteredParrains.map((p) => (
                        <tr key={p.id} className="align-top hover:bg-surface-subtle/60">
                          <td className="px-4 py-3">
                            <p className="font-medium text-ink">{p.full_name}</p>
                            <p className="font-mono text-xs text-ink-secondary">
                              {p.phone ?? 'Sans numéro'}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            <Badge variant="bordeaux">{p.family}</Badge>
                            <span className="ml-1.5 text-xs text-ink-secondary">{p.filiere}</span>
                          </td>
                          <td className="px-4 py-3">
                            {p.has_access_code ? (
                              <Badge variant="success">Actif (v{p.access_code_version})</Badge>
                            ) : (
                              <Badge variant="warning">Aucun code</Badge>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            {p.submitted ? (
                              <div className="space-y-1">
                                <Badge variant="neutral">
                                  Soumis ({p.preferences.length})
                                </Badge>
                                <ul className="space-y-0.5 text-ink-secondary">
                                  {p.preferences.map((pr) => (
                                    <li key={pr.filleul_id}>
                                      • {pr.full_name}{' '}
                                      {pr.status === 'RETAINED' && (
                                        <span className="text-emerald-700">(Retenu)</span>
                                      )}
                                      {pr.status === 'NOT_RETAINED' && (
                                        <span className="text-amber-700">(Non retenu)</span>
                                      )}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            ) : (
                              <span className="text-ink-muted">Pas encore participé</span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <Badge
                              variant={p.allocations_count === 0 ? 'danger' : 'bordeaux'}
                            >
                              {p.allocations_count} filleul(s)
                            </Badge>
                            {p.allocated_filleuls.length > 0 && (
                              <ul className="mt-1 space-y-0.5 text-xs text-ink-secondary">
                                {p.allocated_filleuls.map((af) => (
                                  <li key={af.filleul_id} className="flex items-center gap-1">
                                    <span>• {af.full_name}</span>
                                    {(campaign.status === 'RESOLUTION' ||
                                      campaign.status === 'VALIDATION') && (
                                      <button
                                        type="button"
                                        onClick={() => handleManualAllocate(af.filleul_id, null)}
                                        className="text-[#991B1B] hover:underline"
                                        title="Retirer cette attribution"
                                      >
                                        (retirer)
                                      </button>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="flex flex-wrap justify-end gap-1.5">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  setEditTarget({
                                    participant_id: p.participant_id,
                                    label: p.full_name,
                                  });
                                  setEditFullName(p.full_name);
                                  setEditPhone(p.phone ?? '');
                                  setEditFiliere(p.filiere ?? `${p.family}2`);
                                }}
                                title="Modifier nom / filière / numéro"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleAccessCode('generate', p)}
                                disabled={busy}
                              >
                                <KeyRound className="h-3 w-3" />
                                <span>{p.has_access_code ? 'Réinitialiser' : 'Générer'}</span>
                              </Button>
                              {p.has_access_code && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => handleAccessCode('revoke', p)}
                                  disabled={busy}
                                >
                                  Révoquer
                                </Button>
                              )}
                              {(campaign.status === 'OPEN' ||
                                campaign.status === 'CLOSED' ||
                                campaign.status === 'RESOLUTION' ||
                                campaign.status === 'VALIDATION') && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => {
                                    setAllocModalParrain(p);
                                    setAllocFilleulId('');
                                  }}
                                >
                                  <Plus className="h-3 w-3" />
                                  <span>Attribuer</span>
                                </Button>
                              )}
                              {p.allocations_count === 0 && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => handleRemoveParrain(p.id)}
                                  disabled={busy}
                                  title="Retirer de la campagne"
                                >
                                  <Trash2 className="h-3.5 w-3.5 text-[#991B1B]" />
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
          )}

          {/* ==================== ONGLET FILLEULS ==================== */}
          {tab === 'filleuls' && (
            <div className="space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
                  <div className="relative w-full sm:min-w-[240px] sm:flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                    <Input
                      value={filleulSearch}
                      onChange={(e) => setFilleulSearch(e.target.value)}
                      placeholder="Rechercher un filleul par nom ou numéro..."
                      className="pl-10"
                    />
                  </div>
                  <Select
                    value={filleulFamilyFilter}
                    onChange={(e) => setFilleulFamilyFilter(e.target.value as 'ALL' | 'GI' | 'GRT')}
                    className="w-full sm:w-36"
                  >
                    <option value="ALL">GI + GRT</option>
                    <option value="GI">GI uniquement</option>
                    <option value="GRT">GRT uniquement</option>
                  </Select>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => setShowAddFilleulModal(true)} className="w-full sm:w-auto">
                    <Plus className="h-3.5 w-3.5" />
                    <span>Ajouter un filleul</span>
                  </Button>
                </div>
              </div>

              <Card>
                {/* Mobile Cards : Filleuls */}
                <div className="divide-y divide-surface-border md:hidden">
                  {filteredFilleuls.map((f) => (
                    <div key={f.id} className="flex items-center justify-between gap-3 p-4">
                      <div className="min-w-0 space-y-1">
                        <p className="truncate font-medium text-ink">{f.full_name ?? 'Sans nom'}</p>
                        <p className="font-mono text-xs text-ink-secondary">
                          {f.phone ?? 'Sans numéro'}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <Badge variant="bordeaux">{f.family ?? '—'}</Badge>
                          <span className="text-ink-secondary">{f.filiere}</span>
                          <Badge
                            variant={
                              f.allocation_status === 'Validé'
                                ? 'success'
                                : f.allocation_status === 'Réservé'
                                ? 'gold'
                                : 'neutral'
                            }
                          >
                            {f.allocation_status}
                          </Badge>
                        </div>
                        {f.parrain_name && (
                          <p className="text-xs text-ink-secondary">Parrain : {f.parrain_name}</p>
                        )}
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="shrink-0"
                        onClick={() => {
                          setEditTarget({
                            participant_id: f.id,
                            label: f.full_name ?? 'Filleul',
                          });
                          setEditFullName(f.full_name ?? '');
                          setEditPhone(f.phone ?? '');
                          setEditFiliere(f.filiere ?? 'GI1');
                        }}
                        title="Modifier nom / filière / numéro"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-surface-border bg-surface-subtle text-xs text-ink-secondary">
                      <tr>
                        <th className="px-4 py-3 font-medium">Filleul</th>
                        <th className="px-4 py-3 font-medium">Téléphone</th>
                        <th className="px-4 py-3 font-medium">Filière</th>
                        <th className="px-4 py-3 font-medium">Disponibilité</th>
                        <th className="px-4 py-3 font-medium text-right">Modifier</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-surface-border">
                      {filteredFilleuls.map((f) => (
                        <tr key={f.id} className="hover:bg-surface-subtle/60">
                          <td className="px-4 py-2.5 font-medium text-ink">
                            {f.full_name ?? 'Sans nom'}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-xs text-ink-secondary">
                            {f.phone ?? 'Sans numéro'}
                          </td>
                          <td className="px-4 py-2.5">
                            <Badge variant="bordeaux">{f.family ?? '—'}</Badge>
                            <span className="ml-1.5 text-xs text-ink-secondary">{f.filiere}</span>
                          </td>
                          <td className="px-4 py-2.5 text-xs">
                            <Badge
                              variant={
                                f.allocation_status === 'Validé'
                                  ? 'success'
                                  : f.allocation_status === 'Réservé'
                                  ? 'gold'
                                  : 'neutral'
                              }
                            >
                              {f.allocation_status}
                            </Badge>
                            {f.parrain_name && (
                              <span className="ml-2 text-ink-secondary">({f.parrain_name})</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setEditTarget({
                                  participant_id: f.id,
                                  label: f.full_name ?? 'Filleul',
                                });
                                setEditFullName(f.full_name ?? '');
                                setEditPhone(f.phone ?? '');
                                setEditFiliere(f.filiere ?? 'GI1');
                              }}
                              title="Modifier nom / filière / numéro"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
          )}

          {/* ==================== ONGLET 3 : CONFLITS ==================== */}
          {tab === 'conflicts' && (
            <div className="space-y-4">
              {campaign.status !== 'RESOLUTION' && (
                <Card className="border-gold/40 bg-gold-soft/30">
                  <CardContent className="py-4 text-sm text-ink">
                    La résolution des conflits s’effectue en phase <strong>4. Résolution</strong>.
                    Aucun conflit n’est résolu silencieusement.
                  </CardContent>
                </Card>
              )}

              {conflicts.length === 0 ? (
                <Card>
                  <CardContent className="py-12 text-center text-sm text-ink-secondary">
                    Aucun conflit de sélection en attente.
                  </CardContent>
                </Card>
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {conflicts.map((c) => (
                    <Card key={c.filleul_id}>
                      <CardHeader>
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h3 className="font-serif text-lg font-medium text-ink">
                              {c.full_name}
                            </h3>
                            <p className="text-xs text-ink-secondary">
                              {c.filiere} • Niveau {c.niveau}
                              {c.phone ? ` • ${c.phone}` : ''}
                            </p>
                          </div>
                          <Badge variant="warning">{c.requesters.length} demandes</Badge>
                        </div>
                      </CardHeader>
                      <CardContent className="space-y-2.5">
                        {c.requesters.map((req) => (
                          <div
                            key={req.eligible_parrain_id}
                            className="flex items-center justify-between gap-3 rounded-control border border-surface-border bg-surface-subtle px-3 py-2.5"
                          >
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium text-ink">
                                {req.full_name}
                              </p>
                              <p className="text-xs text-ink-secondary">
                                {req.filiere} • Actuellement {req.current_allocations} filleul(s)
                              </p>
                            </div>
                            <Button
                              size="sm"
                              disabled={busy || campaign.status !== 'RESOLUTION'}
                              onClick={() =>
                                handleResolveConflict(c.filleul_id, req.eligible_parrain_id)
                              }
                            >
                              Attribuer
                            </Button>
                          </div>
                        ))}
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ==================== ONGLET 4 : RÉPARTITION & VALIDATION ==================== */}
          {tab === 'distribution' && (
            <div className="space-y-6">
              {/* Rapport de validation obligatoire */}
              {validationReport && (
                <Card
                  className={
                    validationReport.ready
                      ? 'border-emerald-300 bg-emerald-50/40'
                      : 'border-red-200 bg-red-50/40'
                  }
                >
                  <CardHeader>
                    <div className="flex items-center gap-2.5">
                      {validationReport.ready ? (
                        <CheckCircle2 className="h-5 w-5 text-emerald-700" />
                      ) : (
                        <ShieldAlert className="h-5 w-5 text-[#991B1B]" />
                      )}
                      <h2 className="font-serif text-lg font-medium text-ink">
                        Contrôle des règles obligatoires
                      </h2>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {validationReport.ready ? (
                      <p className="text-sm text-emerald-900">
                        Campagne prête pour validation finale. À la validation, chaque parrain sans
                        sélection recevra aléatoirement des filleuls de sa propre filière, et toutes
                        les attributions deviendront visibles sur le site public.
                      </p>
                    ) : (
                      <ul className="list-disc space-y-1 pl-5 text-sm text-[#991B1B]">
                        {validationReport.errors.map((err, i) => (
                          <li key={i}>{err}</li>
                        ))}
                      </ul>
                    )}
                  </CardContent>
                </Card>
              )}

              {/* Bouton algorithme de répartition */}
              <Card>
                <CardHeader className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="font-serif text-xl font-medium text-ink">
                      Répartition aléatoire des filleuls restants
                    </h2>
                    <p className="mt-1 text-sm text-ink-secondary">
                      Complète d’abord chaque parrain à 5 filleuls minimum dans sa filière (même
                      ceux ayant choisi moins de 5 sur le formulaire), puis ajoute +1 filleul par
                      parrain jusqu’à épuisement (exécuté automatiquement à la validation finale).
                    </p>
                  </div>
                  <Button onClick={handleProposeDistribution} disabled={busy}>
                    <Sparkles className="h-4 w-4" />
                    <span>Proposer la répartition des filleuls restants</span>
                  </Button>
                </CardHeader>

                {distProposal && (
                  <CardContent className="space-y-6">
                    {(['GI', 'GRT'] as const).map((fam) => {
                      const prop = distProposal[fam];
                      const familyParrains = (data?.eligible_parrains ?? []).filter(
                        (p) => p.family === fam
                      );
                      return (
                        <div
                          key={fam}
                          className="space-y-4 rounded-card border border-surface-border p-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="font-serif text-lg font-medium text-ink">
                              Famille {fam} — {prop.items.length} attribution(s) proposée(s)
                            </h3>
                            <Badge variant={prop.constraintsSatisfied ? 'success' : 'danger'}>
                              {prop.constraintsSatisfied
                                ? 'Contraintes satisfaites'
                                : 'Contraintes non satisfaites'}
                            </Badge>
                          </div>

                          {prop.warnings.length > 0 && (
                            <div className="rounded-control border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                              {prop.warnings.map((w, idx) => (
                                <p key={idx}>• {w}</p>
                              ))}
                            </div>
                          )}

                          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                            <div className="rounded-control border border-surface-border bg-surface-subtle px-3 py-2">
                              <p className="text-[11px] text-ink-secondary">Filleuls à placer</p>
                              <p className="font-mono text-base font-semibold text-ink">
                                {prop.items.length}
                              </p>
                            </div>
                            <div className="rounded-control border border-surface-border bg-surface-subtle px-3 py-2">
                              <p className="text-[11px] text-ink-secondary">Restent à 0 filleul</p>
                              <p className="font-mono text-base font-semibold text-ink">
                                {prop.parrainsStillZero.length}
                              </p>
                            </div>
                            <div className="rounded-control border border-surface-border bg-surface-subtle px-3 py-2">
                              <p className="text-[11px] text-ink-secondary">Reste sous 5 filleuls</p>
                              <p className="font-mono text-base font-semibold text-ink">
                                {prop.parrainsUnderFive.length}
                              </p>
                            </div>
                          </div>

                          {prop.items.length > 0 && (
                            <>
                              <div className="space-y-2.5 md:hidden">
                                {prop.items.map((item) => (
                                  <div
                                    key={item.filleulId}
                                    className="space-y-2 rounded-control border border-surface-border bg-surface-subtle p-3 text-xs"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-medium text-ink">
                                        {item.filleulName ?? 'Sans nom'}
                                      </span>
                                      <span className="shrink-0 text-ink-secondary">
                                        {item.filleulFiliere} • N{item.filleulNiveau}
                                      </span>
                                    </div>
                                    <Select
                                      value={
                                        editedTargets[item.filleulId] ?? item.eligibleParrainId
                                      }
                                      onChange={(e) =>
                                        setEditedTargets((prev) => ({
                                          ...prev,
                                          [item.filleulId]: e.target.value,
                                        }))
                                      }
                                      className="h-9 text-xs"
                                    >
                                      {familyParrains.map((fp) => (
                                        <option key={fp.id} value={fp.id}>
                                          {fp.full_name} (actuel : {fp.allocations_count})
                                        </option>
                                      ))}
                                    </Select>
                                  </div>
                                ))}
                              </div>
                              <div className="hidden overflow-x-auto md:block">
                                <table className="w-full text-left text-xs">
                                <thead className="border-b border-surface-border bg-surface-subtle text-ink-secondary">
                                  <tr>
                                    <th className="px-3 py-2">Filleul restant</th>
                                    <th className="px-3 py-2">Filière</th>
                                    <th className="px-3 py-2">Parrain proposé (modifiable)</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-surface-border">
                                  {prop.items.map((item) => (
                                    <tr key={item.filleulId}>
                                      <td className="px-3 py-2 font-medium text-ink">
                                        {item.filleulName ?? 'Sans nom'}
                                      </td>
                                      <td className="px-3 py-2 text-ink-secondary">
                                        {item.filleulFiliere} • N{item.filleulNiveau}
                                      </td>
                                      <td className="px-3 py-2">
                                        <Select
                                          value={
                                            editedTargets[item.filleulId] ?? item.eligibleParrainId
                                          }
                                          onChange={(e) =>
                                            setEditedTargets((prev) => ({
                                              ...prev,
                                              [item.filleulId]: e.target.value,
                                            }))
                                          }
                                          className="h-8 text-xs"
                                        >
                                          {familyParrains.map((fp) => (
                                            <option key={fp.id} value={fp.id}>
                                              {fp.full_name} (actuel : {fp.allocations_count})
                                            </option>
                                          ))}
                                        </Select>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                            </>
                          )}
                        </div>
                      );
                    })}

                    {(distProposal.GI.items.length > 0 || distProposal.GRT.items.length > 0) && (
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-xs text-ink-secondary">
                          {campaign.status === 'OPEN'
                            ? 'L’application réserve les filleuls restants dans le respect des choix du formulaire déjà soumis (les filleuls déjà réservés ne seront plus sélectionnables dans /choisir).'
                            : 'Confirmez pour enregistrer ces propositions avant la validation finale.'}
                        </p>
                        <Button
                          onClick={handleApplyDistribution}
                          disabled={
                            busy ||
                            !['OPEN', 'CLOSED', 'RESOLUTION', 'VALIDATION'].includes(campaign.status)
                          }
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          <span>Appliquer la répartition</span>
                        </Button>
                      </div>
                    )}
                  </CardContent>
                )}
              </Card>
            </div>
          )}
        </div>
      )}

      {/* Modale : Ajouter un parrain autorisé */}
      <Modal
        open={showAddParrainModal}
        onClose={() => setShowAddParrainModal(false)}
        title="Ajouter un parrain à la campagne"
      >
        <div className="space-y-6">
          <form onSubmit={handleCreateManualParrain} className="space-y-3 rounded-card border border-surface-border bg-surface-subtle p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-bordeaux-primary">
              Créer un parrain manquant dans les CSV
            </p>
            <div className="grid gap-2.5 sm:grid-cols-3">
              <Input
                value={manualName}
                onChange={(e) => setManualName(e.target.value)}
                placeholder="Nom complet *"
                required
              />
              <Input
                value={manualPhone}
                onChange={(e) => setManualPhone(e.target.value)}
                placeholder="Téléphone"
              />
              <Select
                value={manualFamily}
                onChange={(e) => setManualFamily(e.target.value as FiliereFamily)}
              >
                <option value="GI">Famille GI</option>
                <option value="GRT">Famille GRT</option>
              </Select>
            </div>
            <Button type="submit" size="sm" disabled={busy}>
              Créer et autoriser
            </Button>
          </form>

          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
              Ou sélectionner dans la base ({data?.available_parrains.length ?? 0} disponibles)
            </p>
            <Input
              value={availableSearch}
              onChange={(e) => setAvailableSearch(e.target.value)}
              placeholder="Rechercher par nom ou téléphone..."
            />
            <div className="max-h-64 space-y-2 overflow-y-auto">
              {filteredAvailable.map((ap) => (
                <div
                  key={ap.id}
                  className="flex flex-col gap-2 rounded-control border border-surface-border px-3 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-ink">{ap.full_name ?? 'Sans nom'}</p>
                    <p className="text-ink-secondary">
                      {ap.filiere ?? 'Filière absente'} • {ap.phone ?? ap.phone_raw ?? 'Sans tél'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {!ap.family && (
                      <Select
                        value={selectedAvailableFamily[ap.id] ?? ''}
                        onChange={(e) =>
                          setSelectedAvailableFamily((prev) => ({
                            ...prev,
                            [ap.id]: e.target.value as FiliereFamily,
                          }))
                        }
                        className="h-8 flex-1 text-xs sm:w-24 sm:flex-none"
                      >
                        <option value="">Filière…</option>
                        <option value="GI">GI</option>
                        <option value="GRT">GRT</option>
                      </Select>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleAddAvailableParrain(ap)}
                      disabled={busy}
                      className="shrink-0"
                    >
                      Autoriser
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </Modal>

      {/* Modale : Modifier nom / filière / numéro (parrain ou filleul) */}
      <Modal
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title={`Modifier : ${editTarget?.label ?? ''}`}
      >
        {editTarget && (
          <form onSubmit={handleSaveParticipantEdit} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-ink-secondary">
                Nom complet
              </label>
              <Input
                value={editFullName}
                onChange={(e) => setEditFullName(e.target.value)}
                required
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-ink-secondary">
                  Numéro de téléphone
                </label>
                <Input
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  placeholder="+237 6XX XX XX XX"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-ink-secondary">
                  Filière
                </label>
                <Select
                  value={editFiliere}
                  onChange={(e) => setEditFiliere(e.target.value)}
                >
                  <option value="GI1">GI1 (Famille GI)</option>
                  <option value="GI2">GI2 (Famille GI)</option>
                  <option value="GRT1">GRT1 (Famille GRT)</option>
                  <option value="GRT2">GRT2 (Famille GRT)</option>
                </Select>
              </div>
            </div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={() => setEditTarget(null)} className="w-full sm:w-auto">
                Annuler
              </Button>
              <Button type="submit" disabled={busy} className="w-full sm:w-auto">
                Enregistrer
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modale : Ajouter un filleul */}
      <Modal
        open={showAddFilleulModal}
        onClose={() => setShowAddFilleulModal(false)}
        title="Ajouter un filleul"
      >
        <form onSubmit={handleCreateFilleul} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-ink-secondary">
              Nom complet *
            </label>
            <Input
              value={newFilleulName}
              onChange={(e) => setNewFilleulName(e.target.value)}
              placeholder="Nom et prénom"
              required
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-ink-secondary">
                Numéro de téléphone
              </label>
              <Input
                value={newFilleulPhone}
                onChange={(e) => setNewFilleulPhone(e.target.value)}
                placeholder="+237 6XX XX XX XX"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-ink-secondary">
                Filière
              </label>
              <Select
                value={newFilleulFiliere}
                onChange={(e) => setNewFilleulFiliere(e.target.value)}
              >
                <option value="GI1">GI1 (Famille GI)</option>
                <option value="GI2">GI2 (Famille GI)</option>
                <option value="GRT1">GRT1 (Famille GRT)</option>
                <option value="GRT2">GRT2 (Famille GRT)</option>
              </Select>
            </div>
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={() => setShowAddFilleulModal(false)} className="w-full sm:w-auto">
              Annuler
            </Button>
            <Button type="submit" disabled={busy} className="w-full sm:w-auto">
              Ajouter le filleul
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modale : Attribuer un filleul manuellement */}
      <Modal
        open={Boolean(allocModalParrain)}
        onClose={() => setAllocModalParrain(null)}
        title={`Attribuer un filleul à ${allocModalParrain?.full_name ?? ''}`}
      >
        {allocModalParrain && (
          <div className="space-y-4">
            <p className="text-xs text-ink-secondary">
              Tous les filleuls disponibles (GI et GRT) sont proposés pour attribution manuelle.
            </p>
            <Select
              value={allocFilleulId}
              onChange={(e) => setAllocFilleulId(e.target.value)}
            >
              <option value="">Choisir un filleul disponible…</option>
              {(data?.unallocated_filleuls ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.full_name ?? 'Sans nom'} ({f.filiere ?? f.family ?? '—'} •{' '}
                  {f.phone ?? f.phone_raw ?? 'Sans tél'})
                </option>
              ))}
            </Select>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="outline" onClick={() => setAllocModalParrain(null)} className="w-full sm:w-auto">
                Annuler
              </Button>
              <Button
                disabled={!allocFilleulId || busy}
                onClick={() => handleManualAllocate(allocFilleulId, allocModalParrain.id)}
                className="w-full sm:w-auto"
              >
                Attribuer ce filleul
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </AdminShell>
  );
}

function FamilyOverviewCard({
  family,
  stats,
}: {
  family: FiliereFamily;
  stats: CampaignFamilyOverview;
}) {
  const rows = [
    { label: 'Parrains autorisés (P)', value: stats.parrains_total },
    { label: 'Filleuls totaux (F)', value: stats.filleuls_total },
    { label: 'Parrains ayant soumis', value: stats.parrains_submitted },
    { label: 'Parrains n’ayant pas participé', value: stats.parrains_not_participated },
    { label: 'Filleuls sélectionnés', value: stats.filleuls_selected },
    { label: 'Filleuls sans attribution', value: stats.filleuls_unallocated },
    { label: 'Parrains à 5+ filleuls', value: stats.parrains_full },
    { label: 'Parrains sans filleul (0)', value: stats.parrains_zero },
    { label: 'Attributions à valider', value: stats.allocations_to_validate },
  ];

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <Users className="h-5 w-5 text-bordeaux-primary" />
          <h2 className="font-serif text-xl font-medium text-ink">Filière {family}</h2>
        </div>
        <Badge variant={stats.feasible ? 'success' : 'danger'}>
          {stats.feasible ? 'Filière prête (sans plafond)' : 'Aucun parrain autorisé'}
        </Badge>
      </CardHeader>
      <CardContent className="space-y-4">
        {!stats.feasible && (
          <div className="flex items-start gap-2 rounded-control border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              Contrainte mathématique non respectée : P={stats.parrains_total}, F={stats.filleuls_total}.
              Il faut au moins {stats.min_parrains_needed} parrain(s) et au plus {stats.filleuls_total}{' '}
              parrain(s).
            </p>
          </div>
        )}
        {(stats.deficit_for_5 ?? 0) > 0 && (
          <div className="flex items-start gap-2 rounded-control border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <p>
              Note mathématique {family} : pour donner 5 filleuls à chacun des {stats.parrains_total}{' '}
              parrains, il faudrait {stats.parrains_total * 5} filleuls, mais seulement{' '}
              {stats.effective_filleuls ?? stats.filleuls_total} filleuls sont disponibles (manque{' '}
              {stats.deficit_for_5}). Lors de la répartition, l’algorithme garantit le maximum possible à
              tous (4 ou 5 par parrain, aucun à 0–3).
            </p>
          </div>
        )}
        <div className="grid grid-cols-2 gap-2.5">
          {rows.map((r) => (
            <div
              key={r.label}
              className="rounded-control border border-surface-border bg-surface-subtle px-3 py-2"
            >
              <p className="text-[11px] text-ink-secondary">{r.label}</p>
              <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-ink">
                {r.value}
              </p>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
