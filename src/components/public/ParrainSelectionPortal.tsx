'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronRight,
  LogOut,
  Plus,
  Search,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import { getFiliereFamily } from '@/lib/campaign-rules';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';

interface CampaignInfo {
  id: string;
  name: string;
  academic_year: string | null;
  status: 'PREPARATION' | 'OPEN' | 'CLOSED' | 'RESOLUTION' | 'VALIDATION' | 'FINALIZED';
  max_filleuls_per_parrain: number | null;
}

interface ParrainCandidate {
  eligible_parrain_id: string;
  full_name: string;
  masked_phone: string;
  filiere: string;
  family: 'GI' | 'GRT';
  niveau: string;
  has_access_code: boolean;
}

interface FilleulItem {
  id: string;
  full_name: string;
  phone: string | null;
  filiere: string;
  niveau: string;
  formation: string | null;
  family: 'GI' | 'GRT';
  already_allocated?: boolean;
}

interface MeResponse {
  parrain: {
    eligible_parrain_id: string;
    participant_id: string;
    full_name: string;
    phone: string | null;
    filiere: string;
    family: 'GI' | 'GRT';
    niveau: string;
    can_complete: boolean;
  };
  campaign: CampaignInfo;
  can_edit: boolean;
  submission: { submitted_at: string; updated_at: string; submit_count: number } | null;
  preferences: Array<{
    id: string;
    filleul_id: string;
    rank: number;
    status: 'ACTIVE' | 'RETAINED' | 'NOT_RETAINED';
    filleul: {
      id: string;
      full_name: string | null;
      phone: string | null;
      phone_raw: string | null;
      filiere: string | null;
      niveau: string | null;
      formation: string | null;
    } | null;
  }>;
  allocations: Array<{
    id: string;
    filleul_id: string;
    source: string;
    filleul: {
      id: string;
      full_name: string | null;
      phone: string | null;
      phone_raw: string | null;
      filiere: string | null;
      niveau: string | null;
      formation: string | null;
    } | null;
  }>;
}

type Step = 'identify' | 'select' | 'confirm' | 'done';

export function ParrainSelectionPortal({ formToken = null }: { formToken?: string | null }) {
  const [step, setStep] = useState<Step>('identify');
  const [checkingSession, setCheckingSession] = useState(true);
  const [campaignStatus, setCampaignStatus] = useState<CampaignInfo | null>(null);
  const [invalidLink, setInvalidLink] = useState(false);

  // Étape 1 : recherche parrain (sans code ni bot)
  const [parrainQuery, setParrainQuery] = useState('');
  const [searchingParrain, setSearchingParrain] = useState(false);
  const [parrainResults, setParrainResults] = useState<ParrainCandidate[]>([]);
  const [selectedCandidate, setSelectedCandidate] = useState<ParrainCandidate | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  // Session parrain authentifié
  const [me, setMe] = useState<MeResponse | null>(null);
  const consultedLoggedRef = useRef<string | null>(null);
  const selectionStartedLoggedRef = useRef(false);

  const logActivity = useCallback(
    async (
      event_type: 'FORM_CONSULTED' | 'SELECTION_STARTED' | 'FILLEUL_SELECTED' | 'FILLEUL_REMOVED',
      filleul_id?: string,
      metadata?: Record<string, unknown>
    ) => {
      try {
        await fetch('/api/parrain/activity', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ event_type, filleul_id, metadata }),
        });
      } catch {
        // Silencieux : ne bloque jamais l'UX
      }
    },
    []
  );

  // Étape 2 : recherche & sélection des filleuls (toutes filières, sans plafond)
  const [filleulQuery, setFilleulQuery] = useState('');
  const [filleulFamilyFilter, setFilleulFamilyFilter] = useState<'ALL' | 'GI' | 'GRT'>('ALL');
  const [searchingFilleuls, setSearchingFilleuls] = useState(false);
  const [filleulResults, setFilleulResults] = useState<FilleulItem[]>([]);
  const [selectedFilleuls, setSelectedFilleuls] = useState<FilleulItem[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const loadAuthenticatedParrain = useCallback(async () => {
    try {
      const res = await fetch('/api/parrain/me', { cache: 'no-store' });
      if (!res.ok) {
        setMe(null);
        return false;
      }
      const data = (await res.json()) as MeResponse;
      setMe(data);
      setCampaignStatus(data.campaign);

      // Pré-remplir les sélections actives + retenues
      const initial: FilleulItem[] = data.preferences
        .filter((pr) => (pr.status === 'ACTIVE' || pr.status === 'RETAINED') && pr.filleul)
        .map((pr) => {
          const filiere = pr.filleul!.filiere ?? data.parrain.family;
          return {
            id: pr.filleul!.id,
            full_name: pr.filleul!.full_name ?? 'Sans nom',
            phone: pr.filleul!.phone ?? pr.filleul!.phone_raw ?? null,
            filiere,
            niveau: pr.filleul!.niveau ?? '1',
            formation: pr.filleul!.formation ?? null,
            family: getFiliereFamily(filiere) ?? data.parrain.family,
          };
        });
      setSelectedFilleuls(initial);
      setStep('select');
      if (consultedLoggedRef.current !== data.parrain.eligible_parrain_id) {
        consultedLoggedRef.current = data.parrain.eligible_parrain_id;
        void logActivity('FORM_CONSULTED');
      }
      return true;
    } catch {
      return false;
    }
  }, [logActivity]);

  const searchFilleuls = useCallback(async (q: string, silent = false) => {
    if (!silent) setSearchingFilleuls(true);
    try {
      const res = await fetch('/api/parrain/filleuls/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q }),
      });
      const json = await res.json();
      if (res.ok) {
        setFilleulResults(json.results ?? []);
        const unavailable = new Set<string>(json.unavailable_ids ?? []);
        if (unavailable.size > 0) {
          setSelectedFilleuls((prev) => {
            const removed = prev.filter((f) => unavailable.has(f.id));
            if (removed.length > 0) {
              toast.info(
                `${removed.map((r) => r.full_name).join(', ')} vient d'être réservé par un autre parrain.`
              );
              return prev.filter((f) => !unavailable.has(f.id));
            }
            return prev;
          });
        }
      } else if (!silent) {
        toast.error(json?.error?.message ?? 'Erreur lors de la recherche.');
      }
    } catch {
      if (!silent) toast.error('Erreur réseau.');
    } finally {
      if (!silent) setSearchingFilleuls(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const statusUrl = formToken
          ? `/api/parrain/campaign-status?lien=${encodeURIComponent(formToken)}`
          : '/api/parrain/campaign-status';
        const statusRes = await fetch(statusUrl, { cache: 'no-store' });
        if (statusRes.ok) {
          const statusJson = await statusRes.json();
          setCampaignStatus(statusJson.campaign ?? null);
          setInvalidLink(Boolean(statusJson.invalid_link));
        }
        const ok = await loadAuthenticatedParrain();
        if (ok) {
          await searchFilleuls('');
        }
      } finally {
        setCheckingSession(false);
      }
    })();
  }, [formToken, loadAuthenticatedParrain, searchFilleuls]);

  // Recherche dynamique des filleuls avec léger debounce
  useEffect(() => {
    if (!me) return;
    const timer = setTimeout(() => {
      searchFilleuls(filleulQuery);
    }, 220);
    return () => clearTimeout(timer);
  }, [filleulQuery, me, searchFilleuls]);

  // Synchronisation temps réel toutes les 5s pour retirer les filleuls réservés par d'autres parrains
  useEffect(() => {
    if (!me || step !== 'select' || !me.can_edit) return;
    const interval = setInterval(() => {
      void searchFilleuls(filleulQuery, true);
    }, 5000);
    return () => clearInterval(interval);
  }, [me, step, filleulQuery, searchFilleuls]);

  async function handleSearchParrain(e: React.FormEvent) {
    e.preventDefault();
    if (parrainQuery.trim().length < 2) {
      toast.error('Saisissez au moins 2 caractères.');
      return;
    }
    setSearchingParrain(true);
    setSelectedCandidate(null);
    try {
      const res = await fetch('/api/parrain/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: parrainQuery.trim(), form_token: formToken ?? '' }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Recherche impossible.');
        return;
      }
      setParrainResults(json.candidates ?? []);
      if ((json.candidates ?? []).length === 0) {
        toast.info('Aucun parrain autorisé trouvé pour cette recherche.');
      }
    } catch {
      toast.error('Erreur réseau.');
    } finally {
      setSearchingParrain(false);
    }
  }

  async function handleParrainLogin(e?: React.FormEvent, candidateOverride?: ParrainCandidate) {
    if (e) e.preventDefault();
    const target = candidateOverride ?? selectedCandidate;
    if (!target) return;
    setLoggingIn(true);
    try {
      const res = await fetch('/api/parrain/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eligible_parrain_id: target.eligible_parrain_id,
          form_token: formToken ?? undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Connexion impossible.');
        return;
      }
      await loadAuthenticatedParrain();
      await searchFilleuls('');
      toast.success(`Profil sélectionné : ${target.full_name}`);
    } catch {
      toast.error('Erreur réseau.');
    } finally {
      setLoggingIn(false);
    }
  }

  async function handleLogout() {
    await fetch('/api/parrain/auth/logout', { method: 'POST' });
    setMe(null);
    setSelectedFilleuls([]);
    setFilleulResults([]);
    setSelectedCandidate(null);
    setStep('identify');
  }

  const retainedIds = useMemo(() => {
    if (!me) return new Set<string>();
    return new Set(
      me.allocations
        .filter((a) => (a as { status?: string }).status === 'VALIDATED')
        .map((a) => a.filleul_id)
    );
  }, [me]);

  const notRetainedPrefs = useMemo(() => {
    if (!me) return [];
    return me.preferences.filter((pr) => pr.status === 'NOT_RETAINED' && pr.filleul);
  }, [me]);

  const selectedIds = useMemo(() => new Set(selectedFilleuls.map((f) => f.id)), [selectedFilleuls]);
  const visibleFilleuls = useMemo(
    () =>
      filleulFamilyFilter === 'ALL'
        ? filleulResults
        : filleulResults.filter((f) => f.family === filleulFamilyFilter),
    [filleulResults, filleulFamilyFilter]
  );

  function addFilleul(f: FilleulItem) {
    if (selectedIds.has(f.id)) return;
    if (!selectionStartedLoggedRef.current) {
      selectionStartedLoggedRef.current = true;
      void logActivity('SELECTION_STARTED');
    }
    void logActivity('FILLEUL_SELECTED', f.id, { filleul_name: f.full_name, draft: true });
    setSelectedFilleuls((prev) => [...prev, f]);
  }

  function removeFilleul(filleulId: string) {
    if (retainedIds.has(filleulId)) {
      toast.info('Ce filleul a déjà été validé et ne peut pas être retiré.');
      return;
    }
    void logActivity('FILLEUL_REMOVED', filleulId, { draft: true });
    setSelectedFilleuls((prev) => prev.filter((f) => f.id !== filleulId));
  }

  async function handleSubmitSelection() {
    if (selectedFilleuls.length < 1) {
      toast.error('Sélectionnez au moins un filleul.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/parrain/selection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filleul_ids: selectedFilleuls.map((f) => f.id),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Enregistrement impossible.');
        if (res.status === 409) {
          await searchFilleuls(filleulQuery, true);
          setStep('select');
        }
        return;
      }
      await loadAuthenticatedParrain();
      await searchFilleuls(filleulQuery, true);
      setStep('done');
      toast.success('Sélection enregistrée.');
    } catch {
      toast.error('Erreur réseau.');
    } finally {
      setSubmitting(false);
    }
  }

  if (checkingSession) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="mt-4 h-48 w-full" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-3.5 py-6 sm:px-6 sm:py-10 lg:px-8">
      {/* Indicateur d'état campagne */}
      {campaignStatus && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2.5 rounded-card border border-surface-border bg-bordeaux-tint px-3.5 py-2.5 sm:mb-6 sm:gap-3 sm:px-4 sm:py-3">
          <div className="flex items-center gap-2.5">
            <span className="h-2 w-2 rounded-full bg-bordeaux-primary" />
            <span className="text-sm font-medium text-ink">{campaignStatus.name}</span>
          </div>
          <Badge
            variant={
              campaignStatus.status === 'OPEN'
                ? 'success'
                : campaignStatus.status === 'FINALIZED'
                ? 'bordeaux'
                : 'gold'
            }
          >
            {campaignStatus.status === 'PREPARATION' && 'En préparation'}
            {campaignStatus.status === 'OPEN' && 'Campagne ouverte'}
            {campaignStatus.status === 'CLOSED' && 'Sélections clôturées'}
            {campaignStatus.status === 'RESOLUTION' && 'Résolution en cours'}
            {campaignStatus.status === 'VALIDATION' && 'Validation finale'}
            {campaignStatus.status === 'FINALIZED' && 'Attributions finalisées'}
          </Badge>
        </div>
      )}

      {/* ==================== ÉTAPE 1 : IDENTIFICATION ==================== */}
      {step === 'identify' && (
        <div className="space-y-8">
          <div className="max-w-2xl">
            <h1 className="signature-rule font-serif text-2xl font-medium text-ink sm:text-4xl">
              Choisissez vos filleuls
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-ink-secondary sm:mt-4 sm:text-base">
              Retrouvez votre profil et sélectionnez les étudiants que vous souhaitez accompagner en
              tant que parrain.
            </p>
          </div>

          {invalidLink && (
            <Card className="border-red-200 bg-red-50/60">
              <CardContent className="py-8 text-center text-sm text-[#991B1B]">
                Ce lien de formulaire est invalide ou a été désactivé par l’administration. Veuillez
                demander le nouveau lien au bureau du Club GI.
              </CardContent>
            </Card>
          )}

          {!invalidLink && !campaignStatus && (
            <Card>
              <CardContent className="py-10 text-center text-sm text-ink-secondary">
                Aucune campagne de sélection n’est actuellement active. Veuillez contacter le Club GI.
              </CardContent>
            </Card>
          )}

          {campaignStatus && campaignStatus.status === 'PREPARATION' && (
            <Card className="border-gold/40 bg-gold-soft/30">
              <CardContent className="flex items-start gap-3 py-5 text-sm text-ink">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-gold-dark" />
                <p>
                  La campagne est en cours de préparation par l’administration. Vous pourrez vous
                  identifier dès son ouverture officielle.
                </p>
              </CardContent>
            </Card>
          )}

          {campaignStatus && campaignStatus.status !== 'PREPARATION' && (
            <Card>
              <CardHeader>
                <h2 className="font-serif text-xl font-medium text-ink">
                  Étape 1 — Identification du parrain
                </h2>
                <p className="mt-1 text-sm text-ink-secondary">
                  Recherchez votre nom et prénom ou votre numéro de téléphone, puis sélectionnez
                  votre profil pour choisir vos filleuls.
                </p>
              </CardHeader>
              <CardContent className="space-y-6">
                <form onSubmit={handleSearchParrain} className="flex flex-col gap-3 sm:flex-row">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                    <Input
                      value={parrainQuery}
                      onChange={(e) => setParrainQuery(e.target.value)}
                      placeholder="Nom et prénom ou numéro de téléphone..."
                      className="pl-10"
                      aria-label="Rechercher votre profil parrain"
                    />
                  </div>
                  <Button type="submit" disabled={searchingParrain} className="w-full sm:w-auto">
                    Rechercher mon profil
                  </Button>
                </form>

                {parrainResults.length > 0 && (
                  <div className="space-y-2.5">
                    <p className="text-xs font-medium uppercase tracking-wider text-ink-secondary">
                      Profils correspondants ({parrainResults.length})
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {parrainResults.map((c) => {
                        const isSelected =
                          selectedCandidate?.eligible_parrain_id === c.eligible_parrain_id;
                        return (
                          <button
                            key={c.eligible_parrain_id}
                            type="button"
                            onClick={() => setSelectedCandidate(c)}
                            className={`flex flex-col items-start rounded-card border p-4 text-left transition-colors ${
                              isSelected
                                ? 'border-bordeaux-primary bg-bordeaux-tint ring-1 ring-bordeaux-primary'
                                : 'border-surface-border bg-white hover:border-bordeaux-primary/50'
                            }`}
                          >
                            <div className="flex w-full items-center justify-between gap-2">
                              <span className="font-medium text-ink">{c.full_name}</span>
                              <Badge variant="bordeaux">{c.family}</Badge>
                            </div>
                            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-secondary">
                              <span>Filière : {c.filiere}</span>
                              <span>Niveau : {c.niveau}</span>
                              {c.masked_phone && (
                                <span className="font-mono">{c.masked_phone}</span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {selectedCandidate && (
                  <form
                    onSubmit={(e) => handleParrainLogin(e)}
                    className="flex flex-col gap-3 rounded-card border border-bordeaux-primary/30 bg-bordeaux-tint/70 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:p-5"
                  >
                    <div className="min-w-0">
                      <p className="text-xs text-ink-secondary">Profil sélectionné</p>
                      <p className="truncate text-sm font-semibold text-bordeaux-primary">
                        {selectedCandidate.full_name} ({selectedCandidate.family})
                      </p>
                    </div>
                    <Button type="submit" disabled={loggingIn} className="w-full sm:w-auto">
                      <span>Continuer et choisir mes filleuls</span>
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </form>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* ==================== ÉTAPE 2 : SÉLECTION ==================== */}
      {step === 'select' && me && (
        <div className="space-y-6">
          {/* En-tête parrain + déconnexion */}
          <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-start sm:gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="bordeaux">Filière {me.parrain.family}</Badge>
                <span className="text-xs text-ink-secondary">
                  Connecté en tant que <strong>{me.parrain.full_name}</strong>
                </span>
              </div>
              <h1 className="signature-rule mt-2 font-serif text-xl font-medium text-ink sm:text-3xl">
                Sélectionnez les filleuls que vous souhaitez parrainer.
              </h1>
            </div>
            <Button variant="outline" size="sm" onClick={handleLogout} className="w-full shrink-0 sm:w-auto">
              <LogOut className="h-3.5 w-3.5" />
              <span>Changer de profil</span>
            </Button>
          </div>

          {/* Compteur dynamique toujours visible */}
          <div className="sticky top-[68px] z-30 flex flex-col gap-3 rounded-card border border-bordeaux-primary/25 bg-white/95 px-3.5 py-3 shadow-subtle backdrop-blur-sm sm:flex-row sm:items-center sm:justify-between sm:px-4">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-control bg-bordeaux-light text-bordeaux-primary">
                <Users className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink tabular-nums">
                  Filleuls sélectionnés : {selectedFilleuls.length}
                </p>
                <p className="text-xs text-ink-secondary">
                  Tous les filleuls disponibles (GI et GRT) peuvent être sélectionnés, sans limite.
                </p>
              </div>
            </div>

            {me.can_edit && (
              <Button
                onClick={() => setStep('confirm')}
                disabled={selectedFilleuls.length < 1}
                className="w-full sm:w-auto"
              >
                <span>Vérifier et soumettre</span>
                <ChevronRight className="h-4 w-4" />
              </Button>
            )}
          </div>

          {me.can_edit && me.submission && (
            <Card className="border-emerald-200 bg-emerald-50/50">
              <CardContent className="py-3 text-xs text-emerald-950 sm:text-sm">
                Vous avez déjà enregistré une sélection ({me.preferences.filter((p) => p.status !== 'NOT_RETAINED').length}{' '}
                filleul(s)). Vous pouvez ajouter ou retirer des filleuls et revalider à tout moment
                tant que la campagne est ouverte.
              </CardContent>
            </Card>
          )}

          {!me.can_edit && (
            <Card className="border-gold/45 bg-gold-soft/30">
              <CardContent className="py-4 text-sm text-ink">
                La modification des choix n’est plus ouverte pour cette campagne. Vous pouvez
                consulter ci-dessous votre sélection et vos attributions.
              </CardContent>
            </Card>
          )}

          {notRetainedPrefs.length > 0 && (
            <Card className="border-amber-300 bg-amber-50/70">
              <CardContent className="space-y-1.5 py-4 text-sm">
                <p className="font-medium text-amber-950">
                  Demandes non retenues suite à un conflit :
                </p>
                <ul className="list-disc pl-5 text-xs text-amber-900">
                  {notRetainedPrefs.map((pr) => (
                    <li key={pr.id}>
                      {pr.filleul?.full_name ?? 'Filleul'} ({pr.filleul?.filiere ?? me.parrain.family}) —{' '}
                      {me.can_edit
                        ? 'vous pouvez choisir un autre filleul pour compléter votre sélection.'
                        : 'attribué à un autre parrain.'}
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Colonne liste de recherche */}
            <div className="min-w-0 space-y-4 lg:col-span-7">
              <Card className="overflow-hidden">
                <CardHeader>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                    <Input
                      value={filleulQuery}
                      onChange={(e) => setFilleulQuery(e.target.value)}
                      placeholder="Rechercher un filleul par nom, prénom ou téléphone..."
                      className="pl-10"
                      aria-label="Rechercher un filleul"
                    />
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-ink-secondary">
                      {visibleFilleuls.length} filleul(s) disponible(s)
                    </p>
                    <div className="flex items-center gap-1.5">
                      {(['ALL', 'GI', 'GRT'] as const).map((famOpt) => (
                        <button
                          key={famOpt}
                          type="button"
                          onClick={() => setFilleulFamilyFilter(famOpt)}
                          className={`rounded-control px-2.5 py-1 text-xs font-medium transition-colors ${
                            filleulFamilyFilter === famOpt
                              ? 'bg-bordeaux-primary text-white'
                              : 'bg-surface-secondary text-ink-secondary hover:text-bordeaux-primary'
                          }`}
                        >
                          {famOpt === 'ALL' ? 'Toutes filières' : famOpt}
                        </button>
                      ))}
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  {searchingFilleuls && filleulResults.length === 0 ? (
                    <div className="space-y-2">
                      <Skeleton className="h-16 w-full" />
                      <Skeleton className="h-16 w-full" />
                    </div>
                  ) : visibleFilleuls.length === 0 ? (
                    <p className="py-8 text-center text-sm text-ink-secondary">
                      Aucun filleul disponible trouvé pour cette recherche.
                    </p>
                  ) : (
                    <div className="max-h-[60vh] space-y-2 overflow-y-auto lg:max-h-[540px] lg:pr-1">
                      {visibleFilleuls.map((f) => {
                        const isPicked = selectedIds.has(f.id);
                        const disabledAdd =
                          !me.can_edit || isPicked || Boolean(f.already_allocated && !isPicked);
                        return (
                          <div
                            key={f.id}
                            className={`flex min-w-0 flex-col justify-between gap-3 rounded-card border p-3.5 transition-colors sm:flex-row sm:items-center ${
                              isPicked
                                ? 'border-bordeaux-primary/40 bg-bordeaux-tint'
                                : 'border-surface-border bg-white'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <p className="break-words font-medium text-ink">{f.full_name}</p>
                              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-ink-secondary">
                                <Badge variant="neutral">{f.filiere}</Badge>
                                <span>Niveau {f.niveau}</span>
                                {f.phone && <span className="font-mono">{f.phone}</span>}
                                {f.formation && <span>{f.formation}</span>}
                              </div>
                              {f.already_allocated && !isPicked && (
                                <p className="mt-1 text-[11px] font-medium text-amber-800">
                                  Déjà attribué lors de la résolution
                                </p>
                              )}
                            </div>

                            {isPicked ? (
                              <Badge variant="bordeaux" className="self-start sm:self-center shrink-0">
                                <Check className="mr-1 h-3 w-3" />
                                Choisi
                              </Badge>
                            ) : (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={disabledAdd}
                                onClick={() => addFilleul(f)}
                                className="w-full shrink-0 sm:w-auto"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                <span>Ajouter</span>
                              </Button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Colonne ma sélection */}
            <div className="min-w-0 space-y-4 lg:col-span-5">
              <Card className="overflow-hidden">
                <CardHeader>
                  <h2 className="font-serif text-lg font-medium text-ink">
                    Ma sélection ({selectedFilleuls.length})
                  </h2>
                  <p className="text-xs text-ink-secondary">
                    Minimum 1 filleul requis (aucune limite maximale).
                  </p>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  {selectedFilleuls.length === 0 ? (
                    <p className="rounded-control border border-dashed border-surface-border py-8 text-center text-sm text-ink-secondary">
                      Aucun filleul sélectionné pour le moment.
                    </p>
                  ) : (
                    selectedFilleuls.map((f, idx) => {
                      const isRetained = retainedIds.has(f.id);
                      return (
                        <div
                          key={f.id}
                          className="flex items-center justify-between gap-2 rounded-control border border-surface-border bg-surface-subtle px-3 py-2.5"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-ink">
                              {idx + 1}. {f.full_name}
                            </p>
                            <p className="text-xs text-ink-secondary">
                              {f.filiere} • Niveau {f.niveau}
                              {f.phone ? ` • ${f.phone}` : ''}
                            </p>
                          </div>
                          {isRetained ? (
                            <Badge variant="success">Retenu</Badge>
                          ) : (
                            me.can_edit && (
                              <button
                                type="button"
                                onClick={() => removeFilleul(f.id)}
                                aria-label={`Retirer ${f.full_name}`}
                                className="rounded-control p-1.5 text-ink-secondary hover:bg-[#FEF2F2] hover:text-[#991B1B]"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )
                          )}
                        </div>
                      );
                    })
                  )}

                  {me.allocations.length > 0 && (
                    <div className="mt-4 border-t border-surface-border pt-4">
                      <p className="text-xs font-semibold uppercase tracking-wider text-bordeaux-primary">
                        Attributions validées ({me.allocations.length})
                      </p>
                      <ul className="mt-2 space-y-1.5 text-xs text-ink-secondary">
                        {me.allocations.map((a) => (
                          <li key={a.id} className="flex items-center gap-1.5">
                            <UserCheck className="h-3.5 w-3.5 text-bordeaux-primary" />
                            <span>
                              {a.filleul?.full_name ?? 'Filleul'} ({a.filleul?.filiere ?? me.parrain.family})
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      )}

      {/* ==================== ÉTAPE 3 : CONFIRMATION ==================== */}
      {step === 'confirm' && me && (
        <Card className="mx-auto max-w-2xl">
          <CardHeader>
            <h1 className="signature-rule font-serif text-2xl font-medium text-ink">
              Récapitulatif de votre sélection
            </h1>
            <p className="mt-2 text-sm text-ink-secondary">
              Vérifiez les informations ci-dessous avant d’enregistrer votre proposition.
            </p>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid gap-3 rounded-card border border-surface-border bg-surface-subtle p-4 sm:grid-cols-3">
              <div>
                <p className="text-xs text-ink-secondary">Identité du parrain</p>
                <p className="font-medium text-ink">{me.parrain.full_name}</p>
              </div>
              <div>
                <p className="text-xs text-ink-secondary">Filière</p>
                <p className="font-medium text-ink">
                  {me.parrain.filiere} ({me.parrain.family})
                </p>
              </div>
              <div>
                <p className="text-xs text-ink-secondary">Filleuls sélectionnés</p>
                <p className="font-mono font-semibold text-bordeaux-primary">
                  {selectedFilleuls.length}
                </p>
              </div>
            </div>

            <div>
              <p className="mb-2 text-sm font-medium text-ink">Liste des filleuls choisis</p>
              <div className="divide-y divide-surface-border rounded-card border border-surface-border">
                {selectedFilleuls.map((f, i) => (
                  <div
                    key={f.id}
                    className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <span className="font-medium text-ink">
                        {i + 1}. {f.full_name}
                      </span>
                      <span className="ml-2 text-xs text-ink-secondary">
                        {f.filiere} • Niveau {f.niveau}
                      </span>
                    </div>
                    {f.phone && <span className="font-mono text-xs text-ink-secondary">{f.phone}</span>}
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
              <Button variant="outline" onClick={() => setStep('select')} className="w-full sm:w-auto">
                Modifier ma sélection
              </Button>
              <Button onClick={handleSubmitSelection} disabled={submitting} className="w-full sm:w-auto">
                <CheckCircle2 className="h-4 w-4" />
                <span>Confirmer et enregistrer</span>
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ==================== CONFIRMATION FINALE ==================== */}
      {step === 'done' && me && (
        <Card className="mx-auto max-w-2xl border-emerald-200 bg-white">
          <CardContent className="space-y-6 py-10 text-center">
            <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <div className="space-y-2">
              <h1 className="font-serif text-2xl font-medium text-ink">Sélection enregistrée</h1>
              <p className="mx-auto max-w-lg text-sm leading-relaxed text-ink-secondary">
                Votre sélection a bien été enregistrée. Elle sera prise en compte lors de la
                validation finale des attributions.
              </p>
            </div>

            <div className="mx-auto max-w-md rounded-card border border-surface-border bg-surface-subtle p-4 text-left text-sm">
              <p className="font-medium text-ink">
                {me.parrain.full_name} ({me.parrain.family}) — {selectedFilleuls.length} filleul(s)
              </p>
              <ul className="mt-2 space-y-1 text-xs text-ink-secondary">
                {selectedFilleuls.map((f, idx) => (
                  <li key={f.id}>
                    {idx + 1}. {f.full_name} ({f.filiere})
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex flex-wrap justify-center gap-3">
              <Button variant="outline" onClick={() => setStep('select')}>
                Modifier ou consulter ma sélection
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
