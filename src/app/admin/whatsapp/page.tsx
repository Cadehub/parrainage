'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertOctagon,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  FileText,
  History,
  MessageCircle,
  Pause,
  Play,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Users,
  Wifi,
  XCircle,
} from 'lucide-react';
import { AdminShell } from '@/components/admin/AdminShell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { DEFAULT_GENERAL_ANNOUNCEMENT_TEMPLATES } from '@/lib/whatsapp-templates';

type TabKey = 'campaigns' | 'diagnostic' | 'parrains' | 'templates' | 'consents' | 'logs';

interface DashboardData {
  parrains_eligible: number;
  parrains_authorized: number;
  parrains_valid_phone: number;
  filleuls_with_contact: number;
  consents_verified: number;
  campaigns_draft: number;
  campaigns_scheduled: number;
  campaigns_running: number;
  messages_submitted: number;
  messages_delivered: number;
  messages_read: number;
  messages_failed: number;
  messages_unknown: number;
}

interface WhatsappCampaignItem {
  id: string;
  selection_campaign_id: string;
  name: string;
  status: 'DRAFT' | 'SCHEDULED' | 'RUNNING' | 'PAUSED' | 'COMPLETED' | 'CANCELLED';
  include_filleuls: boolean;
  include_parrains: boolean;
  scheduled_at_utc: string | null;
  pause_reason: string | null;
  queue_stats: {
    total: number;
    pending: number;
    processing: number;
    submitted: number;
    delivered: number;
    read: number;
    failed: number;
    unknown: number;
    cancelled: number;
  };
}

function formatDouala(iso: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('fr-FR', {
    timeZone: 'Africa/Douala',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function AdminWhatsappPage() {
  const [tab, setTab] = useState<TabKey>('campaigns');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Campagnes & dashboard
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [campaigns, setCampaigns] = useState<WhatsappCampaignItem[]>([]);
  const [selectionCampaigns, setSelectionCampaigns] = useState<
    Array<{ id: string; name: string; status: string; academic_year: string | null }>
  >([]);
  const [activityLogs, setActivityLogs] = useState<Array<Record<string, unknown>>>([]);

  // Formulaire de programmation
  const [campaignMode, setCampaignMode] = useState<'GENERAL_ANNOUNCEMENT' | 'OFFICIAL_RESULTS'>(
    'GENERAL_ANNOUNCEMENT'
  );
  const [selCampId, setSelCampId] = useState('');
  const [campName, setCampName] = useState('Annonce générale Bot Officiel Club GI (FR / EN)');
  const [dateDouala, setDateDouala] = useState(() => {
    const d = new Date(Date.now() + 3600_000);
    return d.toISOString().slice(0, 10);
  });
  const [timeDouala, setTimeDouala] = useState(() => {
    const d = new Date(Date.now() + 3600_000);
    return d.toISOString().slice(11, 16);
  });
  const [includeFilleuls, setIncludeFilleuls] = useState(true);
  const [includeParrains, setIncludeParrains] = useState(true);
  const [customFrBody, setCustomFrBody] = useState<string>(
    DEFAULT_GENERAL_ANNOUNCEMENT_TEMPLATES.FR.body
  );
  const [customEnBody, setCustomEnBody] = useState<string>(
    DEFAULT_GENERAL_ANNOUNCEMENT_TEMPLATES.EN.body
  );
  const [customFrBtnWhy, setCustomFrBtnWhy] = useState<string>(
    DEFAULT_GENERAL_ANNOUNCEMENT_TEMPLATES.FR.buttonWhy
  );
  const [customEnBtnWhy, setCustomEnBtnWhy] = useState<string>(
    DEFAULT_GENERAL_ANNOUNCEMENT_TEMPLATES.EN.buttonWhy
  );
  const [customFrBtnHow, setCustomFrBtnHow] = useState<string>(
    DEFAULT_GENERAL_ANNOUNCEMENT_TEMPLATES.FR.buttonHow
  );
  const [customEnBtnHow, setCustomEnBtnHow] = useState<string>(
    DEFAULT_GENERAL_ANNOUNCEMENT_TEMPLATES.EN.buttonHow
  );
  const [readiness, setReadiness] = useState<{
    ready: boolean;
    anomalies: string[];
    stats: {
      filleulsEligible: number;
      filleulsExcluded: number;
      parrainsEligible: number;
      parrainsExcluded: number;
      totalUniquePhones?: number;
      frCount?: number;
      enCount?: number;
      revokedExcluded?: number;
    };
  } | null>(null);

  // Diagnostic GOWA & reconnexion
  const [diagSettings, setDiagSettings] = useState<Record<string, unknown> | null>(null);
  const [envStatus, setEnvStatus] = useState<Record<string, unknown> | null>(null);
  const [testPhone, setTestPhone] = useState('');
  const [sendIntervalMs, setSendIntervalMs] = useState('60000');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [pairPhone, setPairPhone] = useState('');
  const [pairCode, setPairCode] = useState<string | null>(null);

  // Parrains
  const [parrainRows, setParrainRows] = useState<Array<Record<string, unknown>>>([]);
  const [parrainStats, setParrainStats] = useState<Record<string, number> | null>(null);
  const [parrainFilter, setParrainFilter] = useState<'ALL' | 'NEEDS_REVIEW' | 'VALID' | 'SUSPENDED'>('ALL');

  // Modèles
  const [templates, setTemplates] = useState<
    Array<{
      template_key: string;
      name: string;
      body_template: string;
      button_label: string | null;
      footer_text: string | null;
    }>
  >([]);
  const [supportedVars, setSupportedVars] = useState<string[]>([]);

  // Consentements
  const [consentSummary, setConsentSummary] = useState<Record<string, number> | null>(null);
  const [consentItems, setConsentItems] = useState<Array<Record<string, unknown>>>([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [campRes, diagRes, parRes, tmplRes, consRes] = await Promise.all([
        fetch('/api/admin/whatsapp/campaigns', { cache: 'no-store' }),
        fetch('/api/admin/whatsapp/diagnostic', { cache: 'no-store' }),
        fetch('/api/admin/whatsapp/parrains', { cache: 'no-store' }),
        fetch('/api/admin/whatsapp/templates', { cache: 'no-store' }),
        fetch('/api/admin/whatsapp/consents', { cache: 'no-store' }),
      ]);

      if (campRes.ok) {
        const j = await campRes.json();
        setDashboard(j.dashboard ?? null);
        setCampaigns(j.campaigns ?? []);
        setSelectionCampaigns(j.selection_campaigns ?? []);
        setActivityLogs(j.activity_logs ?? []);
        if (!selCampId && j.selection_campaigns?.length) {
          const fin = j.selection_campaigns.find((c: { status: string }) => c.status === 'FINALIZED');
          setSelCampId((fin ?? j.selection_campaigns[0]).id);
        }
      }
      if (diagRes.ok) {
        const j = await diagRes.json();
        setDiagSettings(j.settings ?? null);
        setEnvStatus(j.env_status ?? null);
        if (j.settings?.test_phone_e164) setTestPhone(String(j.settings.test_phone_e164));
        if (j.settings?.send_interval_ms) setSendIntervalMs(String(j.settings.send_interval_ms));
      }
      if (parRes.ok) {
        const j = await parRes.json();
        setParrainRows(j.items ?? []);
        setParrainStats(j.stats ?? null);
      }
      if (tmplRes.ok) {
        const j = await tmplRes.json();
        setTemplates(j.templates ?? []);
        setSupportedVars(j.supported_variables ?? []);
      }
      if (consRes.ok) {
        const j = await consRes.json();
        setConsentSummary(j.summary ?? null);
        setConsentItems(j.items ?? []);
      }
    } catch {
      toast.error('Impossible de charger les données WhatsApp.');
    } finally {
      setLoading(false);
    }
  }, [selCampId]);

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filteredParrains = useMemo(() => {
    return parrainRows.filter((r) => {
      if (parrainFilter === 'NEEDS_REVIEW') return Boolean(r.needs_review);
      if (parrainFilter === 'VALID') return r.phone_status === 'VALID' && r.authorized;
      if (parrainFilter === 'SUSPENDED') return !r.authorized || Boolean(r.suspended_at);
      return true;
    });
  }, [parrainRows, parrainFilter]);

  async function postJson(url: string, payload: unknown, successMsg?: string) {
    setBusy(true);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Opération refusée.');
        return null;
      }
      if (successMsg) toast.success(successMsg);
      await loadAll();
      return json;
    } catch {
      toast.error('Erreur réseau.');
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckReadiness() {
    if (!selCampId) return;
    const res = await postJson('/api/admin/whatsapp/campaigns', {
      action: 'check_readiness',
      selection_campaign_id: selCampId,
      include_filleuls: includeFilleuls,
      include_parrains: includeParrains,
      campaign_mode: campaignMode,
    });
    if (res?.readiness) setReadiness(res.readiness);
  }

  function setImmediateDoualaTime() {
    const d = new Date(Date.now() + 3600_000);
    setDateDouala(d.toISOString().slice(0, 10));
    setTimeDouala(d.toISOString().slice(11, 16));
  }

  async function handleScheduleCampaign(e: React.FormEvent) {
    e.preventDefault();
    if (!selCampId) return;
    const res = await postJson(
      '/api/admin/whatsapp/campaigns',
      {
        action: 'schedule',
        campaign_mode: campaignMode,
        selection_campaign_id: selCampId,
        name: campName,
        include_filleuls: includeFilleuls,
        include_parrains: includeParrains,
        date_douala: dateDouala,
        time_douala: timeDouala,
        send_interval_ms: Math.min(Math.max(Number(sendIntervalMs) || 60000, 30000), 60000),
        ...(campaignMode === 'GENERAL_ANNOUNCEMENT'
          ? {
              custom_fr_body: customFrBody,
              custom_en_body: customEnBody,
              custom_fr_button_why: customFrBtnWhy,
              custom_en_button_why: customEnBtnWhy,
              custom_fr_button_how: customFrBtnHow,
              custom_en_button_how: customEnBtnHow,
            }
          : {}),
      },
      campaignMode === 'GENERAL_ANNOUNCEMENT'
        ? 'Annonce générale bilingue (FR/EN) programmée (mode texte sécurisé avec réponses 1 / 2).'
        : 'Campagne WhatsApp officielle programmée avec instantané des destinataires.'
    );
    if (res?.result) setReadiness(null);
  }

  const hasActiveRun = campaigns.some((c) => c.status === 'RUNNING' || c.status === 'SCHEDULED');

  return (
    <AdminShell>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="signature-rule font-serif text-2xl font-medium text-ink sm:text-3xl">
            Campagnes WhatsApp (GOWA)
          </h1>
          <p className="mt-2 text-xs text-ink-secondary sm:text-sm">
            Connecteur WhatsApp natif, accès sécurisé des parrains par lien et envois officiels programmables (Africa/Douala).
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {hasActiveRun && (
            <Button
              variant="danger"
              size="sm"
              disabled={busy}
              onClick={() =>
                postJson(
                  '/api/admin/whatsapp/campaigns',
                  { action: 'emergency_stop' },
                  'ARRÊT D’URGENCE activé : toutes les campagnes actives sont en pause.'
                )
              }
            >
              <AlertOctagon className="h-4 w-4" />
              <span>Arrêt d’urgence</span>
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={loadAll} disabled={loading || busy}>
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Actualiser</span>
          </Button>
        </div>
      </div>

      {/* Onglets */}
      <div className="mt-6 flex gap-2 overflow-x-auto border-b border-surface-border pb-3 md:flex-wrap">
        {(
          [
            { id: 'campaigns', label: 'Campagnes & Suivi', icon: Calendar },
            { id: 'diagnostic', label: 'Diagnostic GOWA', icon: Wifi },
            { id: 'parrains', label: `Parrains (${parrainStats?.total ?? 0})`, icon: Users },
            { id: 'templates', label: 'Modèles de messages', icon: FileText },
            { id: 'consents', label: 'Consentements & STOP', icon: ShieldCheck },
            { id: 'logs', label: 'Journal WhatsApp', icon: History },
          ] as Array<{ id: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }>
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-control px-3.5 py-2 text-xs font-medium transition-colors sm:text-sm ${
                tab === t.id
                  ? 'bg-bordeaux-primary text-white'
                  : 'bg-white text-ink-secondary hover:bg-surface-secondary hover:text-bordeaux-primary'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="mt-6 space-y-4">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : (
        <div className="mt-6 space-y-6">
          {/* ==================== ONGLET 1 : CAMPAGNES ==================== */}
          {tab === 'campaigns' && (
            <>
              {diagSettings && diagSettings.device_status !== 'connected' && (
                <Card className="border-red-300 bg-red-50/70">
                  <CardContent className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-start gap-2.5 text-xs text-[#991B1B]">
                      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                      <div>
                        <p className="font-semibold">
                          Bot WhatsApp déconnecté ({String(diagSettings.device_status)})
                        </p>
                        <p className="mt-0.5">
                          {String(
                            diagSettings.last_error ??
                              'L’appareil WhatsApp doit être reconnecté pour reprendre les envois et réponses automatiques.'
                          )}
                        </p>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      onClick={() => setTab('diagnostic')}
                      className="shrink-0"
                    >
                      <QrCode className="h-3.5 w-3.5" />
                      <span>Reconnecter (QR / Code)</span>
                    </Button>
                  </CardContent>
                </Card>
              )}

              {dashboard && (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  {[
                    { label: 'Parrains autorisés', val: dashboard.parrains_authorized },
                    { label: 'Parrains n° valide', val: dashboard.parrains_valid_phone },
                    { label: 'Filleuls contactables', val: dashboard.filleuls_with_contact },
                    { label: 'Consentements vérifiés', val: dashboard.consents_verified },
                    { label: 'Soumis à GOWA', val: dashboard.messages_submitted },
                    { label: 'Délivrés / Lus', val: `${dashboard.messages_delivered} / ${dashboard.messages_read}` },
                  ].map((k) => (
                    <div
                      key={k.label}
                      className="rounded-card border border-surface-border bg-white p-3.5 shadow-subtle"
                    >
                      <p className="text-[11px] text-ink-secondary">{k.label}</p>
                      <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-ink">
                        {k.val}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {/* Programmateur */}
              <Card>
                <CardHeader className="space-y-3">
                  <div>
                    <h2 className="font-serif text-xl font-medium text-ink">
                      Programmer un envoi WhatsApp
                    </h2>
                    <p className="mt-1 text-xs text-ink-secondary">
                      Fuseau horaire affiché : <strong>Africa/Douala (UTC+1)</strong>. Stockage interne en UTC. Envoi progressif sécurisé via la file d’attente GOWA.
                    </p>
                  </div>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCampaignMode('GENERAL_ANNOUNCEMENT');
                        setCampName('Annonce générale Bot Officiel Club GI (FR / EN)');
                        setReadiness(null);
                      }}
                      className={`flex items-start gap-2.5 rounded-card border p-3 text-left transition-colors ${
                        campaignMode === 'GENERAL_ANNOUNCEMENT'
                          ? 'border-bordeaux-primary bg-bordeaux-tint'
                          : 'border-surface-border bg-white hover:bg-surface-subtle'
                      }`}
                    >
                      <MessageCircle className="mt-0.5 h-4 w-4 shrink-0 text-bordeaux-primary" />
                      <div>
                        <p className="text-xs font-semibold text-ink">
                          Annonce générale bilingue (FR / EN)
                        </p>
                        <p className="mt-0.5 text-[11px] text-ink-secondary">
                          Prévient tous les contacts que ce bot publiera les attributions, sans aucun lien au départ, avec choix interactifs (réponse 1 ou 2).
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCampaignMode('OFFICIAL_RESULTS');
                        setCampName('Notifications Officielles Parrainage');
                        setReadiness(null);
                      }}
                      className={`flex items-start gap-2.5 rounded-card border p-3 text-left transition-colors ${
                        campaignMode === 'OFFICIAL_RESULTS'
                          ? 'border-bordeaux-primary bg-bordeaux-tint'
                          : 'border-surface-border bg-white hover:bg-surface-subtle'
                      }`}
                    >
                      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-bordeaux-primary" />
                      <div>
                        <p className="text-xs font-semibold text-ink">
                          Publication officielle des attributions
                        </p>
                        <p className="mt-0.5 text-[11px] text-ink-secondary">
                          Envoie les parrains, filleuls et liens PDF d’attestation (uniquement après finalisation de la campagne).
                        </p>
                      </div>
                    </button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <form onSubmit={handleScheduleCampaign} className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-ink-secondary">
                          Campagne de parrainage source
                        </label>
                        <Select value={selCampId} onChange={(e) => setSelCampId(e.target.value)}>
                          {selectionCampaigns.map((sc) => (
                            <option key={sc.id} value={sc.id}>
                              {sc.name} ({sc.status})
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-ink-secondary">
                          Nom de la campagne WhatsApp
                        </label>
                        <Input
                          value={campName}
                          onChange={(e) => setCampName(e.target.value)}
                          required
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-ink-secondary">
                          Date (Africa/Douala)
                        </label>
                        <Input
                          type="date"
                          value={dateDouala}
                          onChange={(e) => setDateDouala(e.target.value)}
                          required
                        />
                      </div>
                      <div>
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <label className="block text-xs font-medium text-ink-secondary">
                            Heure (Africa/Douala)
                          </label>
                          <button
                            type="button"
                            onClick={setImmediateDoualaTime}
                            className="text-[11px] font-medium text-bordeaux-primary hover:underline"
                          >
                            Maintenant
                          </button>
                        </div>
                        <Input
                          type="time"
                          value={timeDouala}
                          onChange={(e) => setTimeDouala(e.target.value)}
                          required
                        />
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-ink-secondary">
                          Cadence anti-spam WhatsApp
                        </label>
                        <Select
                          value={sendIntervalMs}
                          onChange={(e) => setSendIntervalMs(e.target.value)}
                        >
                          <option value="60000">Très prudent : 1 msg / 60–85s (max 30/h) • Recommandé</option>
                          <option value="45000">Modéré : 1 msg / 45–65s (max 30/h)</option>
                          <option value="30000">Standard : 1 msg / 30–48s (max 30/h)</option>
                        </Select>
                      </div>
                      <div className="flex items-end text-[11px] text-ink-secondary sm:col-span-3">
                        <p>
                          Protection anti-déconnexion active : envoi standard WhatsApp Web (sans nœuds interactifs risqués), délai aléatoire et plafond strict de 30 contacts/heure.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-ink">
                      <label className="inline-flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={includeFilleuls}
                          onChange={(e) => setIncludeFilleuls(e.target.checked)}
                          className="h-4 w-4 accent-bordeaux-primary"
                        />
                        <span>
                          {campaignMode === 'GENERAL_ANNOUNCEMENT'
                            ? 'Inclure tous les filleuls'
                            : 'Inclure les filleuls (avec bouton attestation)'}
                        </span>
                      </label>
                      <label className="inline-flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={includeParrains}
                          onChange={(e) => setIncludeParrains(e.target.checked)}
                          className="h-4 w-4 accent-bordeaux-primary"
                        />
                        <span>
                          {campaignMode === 'GENERAL_ANNOUNCEMENT'
                            ? 'Inclure tous les parrains / marraines'
                            : 'Inclure les parrains / marraines (message groupé)'}
                        </span>
                      </label>
                    </div>

                    {campaignMode === 'GENERAL_ANNOUNCEMENT' && (
                      <div className="space-y-4 rounded-card border border-surface-border bg-surface-subtle p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-xs font-semibold text-ink">
                              Messages bilingues automatiques (FR / EN) & menu interactif sécurisé (1 / 2)
                            </p>
                            <p className="text-[11px] text-ink-secondary">
                              Variable disponible : <span className="font-mono">{'{{nom_participant}}'}</span>. Aucun lien n’est envoyé. Répondre <strong>1</strong> ou <strong>2</strong> déclenche automatiquement l’explication dans la langue de l’étudiant (mode compatible WhatsApp Web anti-déconnexion).
                            </p>
                          </div>
                          {testPhone && (
                            <div className="flex flex-wrap gap-2">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={busy}
                                onClick={() =>
                                  postJson(
                                    '/api/admin/whatsapp/diagnostic',
                                    {
                                      action: 'test_general_announcement',
                                      phone: testPhone,
                                      language: 'FR',
                                      custom_body: customFrBody,
                                      custom_button_why: customFrBtnWhy,
                                      custom_button_how: customFrBtnHow,
                                    },
                                    'Aperçu FR (mode sécurisé) envoyé au numéro test.'
                                  )
                                }
                              >
                                <Send className="h-3.5 w-3.5" />
                                <span>Tester FR</span>
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={busy}
                                onClick={() =>
                                  postJson(
                                    '/api/admin/whatsapp/diagnostic',
                                    {
                                      action: 'test_general_announcement',
                                      phone: testPhone,
                                      language: 'EN',
                                      custom_body: customEnBody,
                                      custom_button_why: customEnBtnWhy,
                                      custom_button_how: customEnBtnHow,
                                    },
                                    'Aperçu EN (mode sécurisé) envoyé au numéro test.'
                                  )
                                }
                              >
                                <Send className="h-3.5 w-3.5" />
                                <span>Tester EN</span>
                              </Button>
                            </div>
                          )}
                        </div>

                        <div className="grid gap-4 lg:grid-cols-2">
                          <div className="space-y-2 rounded-control border border-surface-border bg-white p-3">
                            <p className="text-xs font-semibold text-bordeaux-primary">
                              Version Française (contacts FR)
                            </p>
                            <Textarea
                              rows={6}
                              value={customFrBody}
                              onChange={(e) => setCustomFrBody(e.target.value)}
                              className="text-xs"
                            />
                            <div className="grid gap-2 sm:grid-cols-2">
                              <Input
                                value={customFrBtnWhy}
                                maxLength={25}
                                onChange={(e) => setCustomFrBtnWhy(e.target.value)}
                                placeholder="Bouton 1 (ex: À quoi sert un parrain ?)"
                                className="text-xs"
                              />
                              <Input
                                value={customFrBtnHow}
                                maxLength={25}
                                onChange={(e) => setCustomFrBtnHow(e.target.value)}
                                placeholder="Bouton 2 (ex: Comment ça marche ?)"
                                className="text-xs"
                              />
                            </div>
                          </div>

                          <div className="space-y-2 rounded-control border border-surface-border bg-white p-3">
                            <p className="text-xs font-semibold text-bordeaux-primary">
                              English Version (contacts EN)
                            </p>
                            <Textarea
                              rows={6}
                              value={customEnBody}
                              onChange={(e) => setCustomEnBody(e.target.value)}
                              className="text-xs"
                            />
                            <div className="grid gap-2 sm:grid-cols-2">
                              <Input
                                value={customEnBtnWhy}
                                maxLength={25}
                                onChange={(e) => setCustomEnBtnWhy(e.target.value)}
                                placeholder="Button 1 (e.g., What is a mentor for?)"
                                className="text-xs"
                              />
                              <Input
                                value={customEnBtnHow}
                                maxLength={25}
                                onChange={(e) => setCustomEnBtnHow(e.target.value)}
                                placeholder="Button 2 (e.g., How does it work?)"
                                className="text-xs"
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    {readiness && (
                      <div
                        className={`rounded-card border p-3.5 text-xs ${
                          readiness.ready
                            ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
                            : 'border-red-200 bg-red-50/70 text-[#991B1B]'
                        }`}
                      >
                        <p className="font-semibold">
                          Aperçu : {readiness.stats.filleulsEligible} filleul(s) éligible(s) ({readiness.stats.filleulsExcluded} exclu(s)) • {readiness.stats.parrainsEligible} parrain(s) éligible(s) ({readiness.stats.parrainsExcluded} exclu(s))
                          {typeof readiness.stats.totalUniquePhones === 'number' &&
                            ` • ${readiness.stats.totalUniquePhones} numéro(s) unique(s) (${readiness.stats.frCount ?? 0} FR / ${readiness.stats.enCount ?? 0} EN)`}
                        </p>
                        {readiness.anomalies.length > 0 && (
                          <ul className="mt-1.5 list-disc space-y-0.5 pl-4">
                            {readiness.anomalies.map((a, idx) => (
                              <li key={idx}>{a}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}

                    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleCheckReadiness}
                        disabled={busy || !selCampId}
                        className="w-full sm:w-auto"
                      >
                        <ShieldCheck className="h-4 w-4" />
                        <span>Vérifier l’éligibilité</span>
                      </Button>
                      <Button type="submit" disabled={busy || !selCampId} className="w-full sm:w-auto">
                        <Calendar className="h-4 w-4" />
                        <span>
                          {campaignMode === 'GENERAL_ANNOUNCEMENT'
                            ? 'Programmer l’annonce générale'
                            : 'Programmer la campagne'}
                        </span>
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>

              {/* Liste des campagnes */}
              <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-2">
                  <h2 className="font-serif text-lg font-medium text-ink">
                    Campagnes programmées et historique ({campaigns.length})
                  </h2>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={async () => {
                      const res = await postJson('/api/admin/whatsapp/campaigns', {
                        action: 'run_worker_step',
                      });
                      const st = res?.result?.status;
                      if (st === 'cooldown_wait') {
                        toast.info(
                          `Pause anti-spam : prochain envoi autorisé dans ${res.result.wait_seconds}s.`
                        );
                      } else if (st === 'hourly_rate_guard') {
                        toast.info('Plafond horaire anti-spam atteint (30 msg/h), reprise auto bientôt.');
                      } else if (st === 'paused_gowa_disconnected') {
                        toast.error('Bot WhatsApp déconnecté : reconnectez-le via QR Code.');
                      } else if (res?.result) {
                        toast.success(`Cycle exécuté (${res.result.processed ?? 0} envoyé(s)).`);
                      }
                    }}
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>Envoyer 1 message maintenant</span>
                  </Button>
                </CardHeader>
                <CardContent className="space-y-3">
                  {campaigns.length === 0 ? (
                    <p className="py-6 text-center text-sm text-ink-secondary">
                      Aucune campagne WhatsApp créée pour le moment.
                    </p>
                  ) : (
                    campaigns.map((c) => {
                      const qs = c.queue_stats;
                      const sentCount = qs.submitted + qs.delivered + qs.read;
                      return (
                        <div
                          key={c.id}
                          className="space-y-3 rounded-card border border-surface-border p-4"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-medium text-ink">{c.name}</p>
                              <p className="text-xs text-ink-secondary">
                                Prévue (Douala) : {formatDouala(c.scheduled_at_utc)} •{' '}
                                <strong>
                                  {sentCount} / {qs.total}
                                </strong>{' '}
                                messages envoyés
                              </p>
                              {c.pause_reason && (
                                <p className="mt-1 text-xs text-amber-800">{c.pause_reason}</p>
                              )}
                            </div>
                            <Badge
                              variant={
                                c.status === 'COMPLETED'
                                  ? 'success'
                                  : c.status === 'RUNNING'
                                  ? 'bordeaux'
                                  : c.status === 'PAUSED'
                                  ? 'warning'
                                  : 'neutral'
                              }
                            >
                              {c.status}
                            </Badge>
                          </div>

                          <div className="flex flex-wrap gap-2 text-[11px] text-ink-secondary">
                            <span>En attente : {qs.pending}</span>
                            <span>• Soumis : {qs.submitted}</span>
                            <span>• Délivrés : {qs.delivered}</span>
                            <span>• Lus : {qs.read}</span>
                            <span>• Échecs : {qs.failed}</span>
                            <span>• Incertains : {qs.unknown}</span>
                          </div>

                          <div className="flex flex-wrap gap-2">
                            {(c.status === 'RUNNING' || c.status === 'SCHEDULED') && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={busy}
                                onClick={() =>
                                  postJson(
                                    '/api/admin/whatsapp/campaigns',
                                    { action: 'pause', campaign_id: c.id },
                                    'Campagne mise en pause.'
                                  )
                                }
                              >
                                <Pause className="h-3.5 w-3.5" />
                                <span>Pause</span>
                              </Button>
                            )}
                            {c.status === 'PAUSED' && (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={busy}
                                onClick={() =>
                                  postJson(
                                    '/api/admin/whatsapp/campaigns',
                                    { action: 'resume', campaign_id: c.id },
                                    'Campagne reprise.'
                                  )
                                }
                              >
                                <Play className="h-3.5 w-3.5" />
                                <span>Reprendre</span>
                              </Button>
                            )}
                            {['DRAFT', 'SCHEDULED', 'PAUSED'].includes(c.status) && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-[#991B1B]"
                                disabled={busy}
                                onClick={() =>
                                  postJson(
                                    '/api/admin/whatsapp/campaigns',
                                    { action: 'cancel', campaign_id: c.id },
                                    'Campagne annulée.'
                                  )
                                }
                              >
                                <XCircle className="h-3.5 w-3.5" />
                                <span>Annuler</span>
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </CardContent>
              </Card>
            </>
          )}

          {/* ==================== ONGLET 2 : DIAGNOSTIC GOWA ==================== */}
          {tab === 'diagnostic' && (
            <div className="grid gap-6 lg:grid-cols-2">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-2">
                  <div>
                    <h2 className="font-serif text-lg font-medium text-ink">
                      État du serveur GOWA
                    </h2>
                    <p className="text-xs text-ink-secondary">
                      Configuration serveur sécurisée (aucun secret exposé côté client).
                    </p>
                  </div>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      postJson(
                        '/api/admin/whatsapp/diagnostic',
                        { action: 'check' },
                        'Diagnostic GOWA mis à jour.'
                      )
                    }
                  >
                    <Wifi className="h-3.5 w-3.5" />
                    <span>Tester la connexion</span>
                  </Button>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-control bg-surface-subtle p-3">
                      <span className="text-ink-secondary">Serveur configuré</span>
                      <p className="mt-1 font-semibold text-ink">
                        {envStatus?.configured ? 'Oui (GOWA_BASE_URL)' : 'Non configuré'}
                      </p>
                    </div>
                    <div className="rounded-control bg-surface-subtle p-3">
                      <span className="text-ink-secondary">Statut device</span>
                      <p className="mt-1 font-semibold text-ink">
                        {String(diagSettings?.device_status ?? 'unknown')}
                      </p>
                    </div>
                    <div className="rounded-control bg-surface-subtle p-3">
                      <span className="text-ink-secondary">Version détectée</span>
                      <p className="mt-1 font-mono text-ink">
                        {String(diagSettings?.gowa_version ?? '—')}
                      </p>
                    </div>
                    <div className="rounded-control bg-surface-subtle p-3">
                      <span className="text-ink-secondary">Numéro connecté</span>
                      <p className="mt-1 font-mono text-ink">
                        {String(diagSettings?.connected_phone ?? envStatus?.bot_number ?? '—')}
                      </p>
                    </div>
                    <div className="rounded-control bg-surface-subtle p-3">
                      <span className="text-ink-secondary">Dernière vérification</span>
                      <p className="mt-1 text-ink">
                        {formatDouala((diagSettings?.last_checked_at as string | null) ?? null)}
                      </p>
                    </div>
                    <div className="rounded-control bg-surface-subtle p-3">
                      <span className="text-ink-secondary">Dernier webhook reçu</span>
                      <p className="mt-1 text-ink">
                        {formatDouala((diagSettings?.last_webhook_at as string | null) ?? null)}
                      </p>
                    </div>
                  </div>
                  {Boolean(diagSettings?.last_error) && (
                    <div className="rounded-control border border-red-200 bg-red-50 p-3 text-[#991B1B]">
                      Dernière erreur : {String(diagSettings?.last_error)}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <h2 className="font-serif text-lg font-medium text-ink">
                    Envoi test administrateur
                  </h2>
                  <p className="text-xs text-ink-secondary">
                    Les messages tests ne sont envoyés qu’au numéro de test configuré ci-dessous.
                  </p>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-ink-secondary">
                        Numéro de test administrateur (E.164)
                      </label>
                      <Input
                        value={testPhone}
                        onChange={(e) => setTestPhone(e.target.value)}
                        placeholder="Numéro au format international"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-ink-secondary">
                        Délai minimal entre envois (anti-spam)
                      </label>
                      <Select
                        value={sendIntervalMs}
                        onChange={(e) => setSendIntervalMs(e.target.value)}
                      >
                        <option value="60000">60 000 ms (60–85s aléatoire • Recommandé)</option>
                        <option value="45000">45 000 ms (45–65s aléatoire)</option>
                        <option value="30000">30 000 ms (30–48s aléatoire)</option>
                      </Select>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        postJson(
                          '/api/admin/whatsapp/diagnostic',
                          {
                            action: 'save_settings',
                            test_phone: testPhone || null,
                            send_interval_ms: Math.min(Math.max(Number(sendIntervalMs) || 60000, 30000), 60000),
                          },
                          'Paramètres de test enregistrés.'
                        )
                      }
                    >
                      Enregistrer
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy || !testPhone}
                      onClick={() =>
                        postJson(
                          '/api/admin/whatsapp/diagnostic',
                          { action: 'test_text', phone: testPhone },
                          'Message texte test envoyé.'
                        )
                      }
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>Envoyer un message test</span>
                    </Button>
                    <Button
                      size="sm"
                      disabled={busy || !testPhone}
                      onClick={() =>
                        postJson(
                          '/api/admin/whatsapp/diagnostic',
                          { action: 'test_interactive', phone: testPhone },
                          'Message interactif test envoyé.'
                        )
                      }
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Tester aperçu lien (sécurisé)</span>
                    </Button>
                  </div>
                </CardContent>
              </Card>

              <Card className="lg:col-span-2">
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="font-serif text-lg font-medium text-ink">
                        Reconnexion de l’appareil WhatsApp (QR Code ou Code de jumelage)
                      </h2>
                      <p className="text-xs text-ink-secondary">
                        Si WhatsApp déconnecte le bot (ex. : restriction temporaire ou déconnexion distante 401), générez un QR code ou un code à 8 caractères pour relier le téléphone, puis cliquez sur « Reprendre » sur votre campagne en pause.
                      </p>
                    </div>
                    <Badge
                      variant={diagSettings?.device_status === 'connected' ? 'success' : 'danger'}
                    >
                      {String(diagSettings?.device_status ?? 'unknown')}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="grid gap-6 md:grid-cols-2">
                  <div className="space-y-3 rounded-card border border-surface-border bg-surface-subtle p-4">
                    <p className="text-xs font-semibold text-ink">Méthode 1 : Scanner le QR Code</p>
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={async () => {
                        setPairCode(null);
                        const res = await postJson('/api/admin/whatsapp/diagnostic', {
                          action: 'qr_login',
                        });
                        if (res?.qr_data_url) setQrDataUrl(String(res.qr_data_url));
                      }}
                    >
                      <QrCode className="h-4 w-4" />
                      <span>Générer un QR Code</span>
                    </Button>
                    {qrDataUrl && (
                      <div className="space-y-2 pt-2">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={qrDataUrl}
                          alt="QR Code WhatsApp GOWA"
                          className="h-56 w-56 rounded-card border border-surface-border bg-white p-2"
                        />
                        <p className="text-[11px] text-ink-secondary">
                          Sur votre téléphone : WhatsApp → Appareils connectés → Connecter un appareil → Scannez ce QR code, puis cliquez sur « Tester la connexion ».
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="space-y-3 rounded-card border border-surface-border bg-surface-subtle p-4">
                    <p className="text-xs font-semibold text-ink">
                      Méthode 2 : Code de jumelage (sans caméra)
                    </p>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Input
                        value={pairPhone}
                        onChange={(e) => setPairPhone(e.target.value)}
                        placeholder={String(envStatus?.bot_number ?? '+237692265718')}
                        className="text-xs"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy || (!pairPhone && !envStatus?.bot_number)}
                        onClick={async () => {
                          setQrDataUrl(null);
                          const target = pairPhone.trim() || String(envStatus?.bot_number ?? '');
                          const res = await postJson('/api/admin/whatsapp/diagnostic', {
                            action: 'pair_code',
                            phone: target,
                          });
                          if (res?.pair_code) setPairCode(String(res.pair_code));
                        }}
                      >
                        Obtenir le code
                      </Button>
                    </div>
                    {pairCode && (
                      <div className="rounded-control border border-emerald-300 bg-white p-3">
                        <p className="text-[11px] text-ink-secondary">
                          Saisissez ce code dans WhatsApp → Appareils connectés → Lier avec le numéro de téléphone :
                        </p>
                        <p className="mt-1 font-mono text-2xl font-bold tracking-widest text-bordeaux-primary">
                          {pairCode}
                        </p>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          {/* ==================== ONGLET 3 : PARRAINS & E.164 ==================== */}
          {tab === 'parrains' && (
            <Card>
              <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="font-serif text-lg font-medium text-ink">
                    Autorisation globale et vérification E.164 des parrains
                  </h2>
                  <p className="text-xs text-ink-secondary">
                    {parrainStats
                      ? `${parrainStats.authorized} autorisé(s) • ${parrainStats.valid_phone} n° valide(s) • ${parrainStats.needs_review} vérification nécessaire`
                      : ''}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Select
                    value={parrainFilter}
                    onChange={(e) => setParrainFilter(e.target.value as typeof parrainFilter)}
                    className="h-9 w-full text-xs sm:w-48"
                  >
                    <option value="ALL">Tous les parrains</option>
                    <option value="NEEDS_REVIEW">Vérification nécessaire</option>
                    <option value="VALID">Valides & autorisés</option>
                    <option value="SUSPENDED">Suspendus</option>
                  </Select>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      postJson(
                        '/api/admin/whatsapp/parrains',
                        { action: 'authorize_all' },
                        'Tous les parrains officiels ont été synchronisés et autorisés.'
                      )
                    }
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Autoriser tous les parrains</span>
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {filteredParrains.slice(0, 100).map((r) => {
                  const p = r.participant as { full_name?: string | null; filiere?: string | null } | null;
                  const eid = String(r.eligible_parrain_id);
                  return (
                    <div
                      key={String(r.id)}
                      className="flex flex-col justify-between gap-2 rounded-control border border-surface-border p-3 text-xs sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-ink">{p?.full_name ?? 'Sans nom'}</p>
                        <p className="font-mono text-ink-secondary">
                          {String(r.phone_e164 ?? 'Aucun numéro')} • {p?.filiere ?? '—'}
                        </p>
                        {Boolean(r.review_note) && (
                          <p className="mt-0.5 text-amber-800">{String(r.review_note)}</p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={r.needs_review ? 'warning' : 'success'}>
                          {r.needs_review ? 'Vérification nécessaire' : String(r.phone_status)}
                        </Badge>
                        {r.authorized ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() =>
                              postJson('/api/admin/whatsapp/parrains', {
                                action: 'suspend',
                                eligible_parrain_id: eid,
                              })
                            }
                          >
                            Suspendre
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() =>
                              postJson('/api/admin/whatsapp/parrains', {
                                action: 'reactivate',
                                eligible_parrain_id: eid,
                              })
                            }
                          >
                            Réactiver
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          )}

          {/* ==================== ONGLET 4 : MODÈLES ==================== */}
          {tab === 'templates' && (
            <div className="space-y-4">
              <Card>
                <CardContent className="py-4 text-xs text-ink-secondary">
                  Variables disponibles :{' '}
                  <span className="font-mono text-ink">{supportedVars.join(' • ')}</span>
                </CardContent>
              </Card>
              {templates.map((t) => (
                <Card key={t.template_key}>
                  <CardHeader>
                    <h3 className="font-serif text-lg font-medium text-ink">{t.name}</h3>
                    <p className="font-mono text-xs text-ink-secondary">{t.template_key}</p>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <Textarea
                      rows={6}
                      value={t.body_template}
                      onChange={(e) =>
                        setTemplates((prev) =>
                          prev.map((x) =>
                            x.template_key === t.template_key
                              ? { ...x, body_template: e.target.value }
                              : x
                          )
                        )
                      }
                    />
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Input
                        value={t.button_label ?? ''}
                        onChange={(e) =>
                          setTemplates((prev) =>
                            prev.map((x) =>
                              x.template_key === t.template_key
                                ? { ...x, button_label: e.target.value }
                                : x
                            )
                          )
                        }
                        placeholder="Libellé du bouton natif"
                      />
                      <Input
                        value={t.footer_text ?? ''}
                        onChange={(e) =>
                          setTemplates((prev) =>
                            prev.map((x) =>
                              x.template_key === t.template_key
                                ? { ...x, footer_text: e.target.value }
                                : x
                            )
                          )
                        }
                        placeholder="Pied de message"
                      />
                    </div>
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const res = await fetch('/api/admin/whatsapp/templates', {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(t),
                          });
                          if (!res.ok) throw new Error();
                          toast.success('Modèle enregistré.');
                        } catch {
                          toast.error('Impossible d’enregistrer le modèle.');
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      Enregistrer le modèle
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          {/* ==================== ONGLET 5 : CONSENTEMENTS ==================== */}
          {tab === 'consents' && (
            <Card>
              <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="font-serif text-lg font-medium text-ink">
                    Consentements et désinscriptions (STOP / ARRET)
                  </h2>
                  {consentSummary && (
                    <p className="text-xs text-ink-secondary">
                      Accordés : {consentSummary.granted} • Désinscrits : {consentSummary.revoked} • Manquants : {consentSummary.missing} • Non vérifiés : {consentSummary.unverified}
                    </p>
                  )}
                </div>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    postJson(
                      '/api/admin/whatsapp/consents',
                      { action: 'sync' },
                      'Consentements synchronisés avec les listes officielles.'
                    )
                  }
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Synchroniser depuis les listes officielles</span>
                </Button>
              </CardHeader>
              <CardContent className="space-y-2">
                {consentItems.slice(0, 80).map((c) => {
                  const p = c.participant as { full_name?: string | null; role?: string } | null;
                  return (
                    <div
                      key={String(c.id)}
                      className="flex flex-col justify-between gap-2 rounded-control border border-surface-border p-3 text-xs sm:flex-row sm:items-center"
                    >
                      <div>
                        <p className="font-medium text-ink">
                          {p?.full_name ?? 'Sans nom'} ({p?.role ?? '—'})
                        </p>
                        <p className="font-mono text-ink-secondary">
                          {String(c.phone_e164 ?? 'Aucun numéro')} • {String(c.consent_source)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge
                          variant={
                            c.status === 'GRANTED'
                              ? 'success'
                              : c.status === 'REVOKED'
                              ? 'danger'
                              : 'warning'
                          }
                        >
                          {String(c.status)}
                        </Badge>
                        {c.status !== 'REVOKED' ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() =>
                              postJson('/api/admin/whatsapp/consents', {
                                action: 'revoke',
                                participant_id: String(c.participant_id),
                              })
                            }
                          >
                            Révoquer
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() =>
                              postJson('/api/admin/whatsapp/consents', {
                                action: 'grant',
                                participant_id: String(c.participant_id),
                              })
                            }
                          >
                            Réactiver
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          )}

          {/* ==================== ONGLET 6 : JOURNAL ==================== */}
          {tab === 'logs' && (
            <Card>
              <CardHeader>
                <h2 className="font-serif text-lg font-medium text-ink">
                  Journal des activités WhatsApp
                </h2>
              </CardHeader>
              <CardContent className="space-y-2">
                {activityLogs.length === 0 ? (
                  <p className="py-6 text-center text-sm text-ink-secondary">
                    Aucun événement enregistré pour le moment.
                  </p>
                ) : (
                  activityLogs.map((log) => (
                    <div
                      key={String(log.id)}
                      className="flex flex-col justify-between gap-1 rounded-control border border-surface-border px-3 py-2.5 text-xs sm:flex-row sm:items-center"
                    >
                      <div>
                        <span className="font-semibold text-bordeaux-primary">
                          {String(log.action)}
                        </span>{' '}
                        <span className="text-ink-secondary">
                          ({String(log.actor_type)})
                        </span>
                        {Boolean(log.error_reason) && (
                          <p className="text-[#991B1B]">{String(log.error_reason)}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant={log.result === 'SUCCESS' ? 'success' : 'warning'}>
                          {String(log.result)}
                        </Badge>
                        <span className="font-mono text-ink-secondary">
                          {formatDouala(String(log.created_at))}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </AdminShell>
  );
}
