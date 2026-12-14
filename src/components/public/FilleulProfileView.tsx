'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import {
  AlertCircle,
  ArrowLeft,
  Clock,
  Download,
  ExternalLink,
  GraduationCap,
  MessageCircle,
  Phone,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import type { PublicFilleulProfile } from '@/types/database';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { OfficialLogos } from '@/components/brand/OfficialLogos';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { formatParrainIdentifier } from '@/lib/normalization';
import { buildWhatsAppUrl, formatDate } from '@/lib/utils';

export function FilleulProfileView({ token }: { token: string }) {
  const { dict, locale } = useLanguage();
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<PublicFilleulProfile | null>(null);
  const [errorKind, setErrorKind] = useState<'invalid' | 'error' | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setErrorKind(null);
      try {
        const res = await fetch(
          `/api/public/profile?token=${encodeURIComponent(token)}&role=FILLEUL`
        );
        if (!active) return;
        if (res.status === 403 || res.status === 404) {
          setErrorKind('invalid');
          setLoading(false);
          return;
        }
        if (!res.ok) {
          setErrorKind('error');
          setLoading(false);
          return;
        }
        const data = await res.json();
        setProfile(data.profile as PublicFilleulProfile);
      } catch {
        if (active) setErrorKind('error');
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [token]);

  async function handleDownloadAttestation() {
    setDownloading(true);
    try {
      const res = await fetch('/api/public/attestation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          locale,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => null);
        toast.error(err?.error?.message ?? dict.profile.attestationError);
        return;
      }

      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') ?? '';
      const match = disposition.match(/filename="([^"]+)"/);
      const fileName = match?.[1] ?? 'Attestation_Parrainage.pdf';

      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);

      toast.success(dict.profile.attestationSuccess);
    } catch {
      toast.error(dict.profile.attestationError);
    } finally {
      setDownloading(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
        <Skeleton className="h-6 w-32" />
        <Skeleton className="mt-6 h-52 w-full" />
        <Skeleton className="mt-6 h-52 w-full" />
      </div>
    );
  }

  if (errorKind || !profile) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
        <div className="rounded-panel border border-surface-border bg-white p-8 text-center shadow-subtle">
          <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-full bg-bordeaux-light text-bordeaux-primary">
            {errorKind === 'invalid' ? (
              <ShieldAlert className="h-6 w-6" strokeWidth={1.6} />
            ) : (
              <AlertCircle className="h-6 w-6" strokeWidth={1.6} />
            )}
          </div>
          <h1 className="mt-4 font-serif text-2xl font-medium text-ink">
            {dict.profile.invalidTokenTitle}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
            {dict.profile.invalidTokenDesc}
          </p>
          <div className="mt-6">
            <Link
              href="/recherche/filleul"
              className="inline-flex items-center gap-2 rounded-control bg-bordeaux-primary px-5 py-2.5 text-sm font-medium text-white hover:bg-bordeaux-institutional"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={1.6} />
              <span>{dict.profile.backToSearch}</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const parrainTitle =
    profile.parrain?.sexe === 'F'
      ? dict.profile.assignedMarraine
      : dict.profile.assignedParrain;

  const parrainIdentity = profile.parrain
    ? formatParrainIdentifier(profile.parrain, profile.parrain.phone_raw, locale)
    : null;

  const hasFilleulDetails = Boolean(
    profile.filiere || profile.niveau || profile.formation || profile.salle
  );

  const hasParrainExtraDetails = Boolean(
    profile.parrain &&
      (profile.parrain.filiere ||
        profile.parrain.niveau ||
        (parrainIdentity?.hasName && parrainIdentity.contactPhone))
  );

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 sm:py-14">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Link
          href="/recherche/filleul"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-secondary hover:text-bordeaux-primary"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.6} />
          <span>{dict.profile.backToSearch}</span>
        </Link>
        <OfficialLogos size="sm" />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        className="mt-8 space-y-6"
      >
        {/* Filleul Card */}
        <section className="rounded-panel border border-surface-border bg-white p-4 shadow-subtle sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Badge variant="bordeaux">
              <GraduationCap className="h-3.5 w-3.5" strokeWidth={1.6} />
              <span>{dict.profile.filleulBadge}</span>
            </Badge>
            {profile.langue && (
              <Badge variant="neutral">
                {profile.langue === 'EN' ? dict.common.langEn : dict.common.langFr}
              </Badge>
            )}
          </div>

          {profile.full_name && (
            <h1 className="signature-rule mt-4 font-serif text-2xl font-medium text-ink sm:text-4xl">
              {profile.full_name}
            </h1>
          )}

          {hasFilleulDetails && (
            <dl className="mt-6 grid grid-cols-2 gap-4 border-t border-surface-border pt-5 sm:grid-cols-4">
              {profile.filiere && (
                <div>
                  <dt className="text-xs text-ink-secondary">{dict.profile.filiere}</dt>
                  <dd className="mt-1 text-sm font-medium text-ink">{profile.filiere}</dd>
                </div>
              )}
              {profile.niveau && (
                <div>
                  <dt className="text-xs text-ink-secondary">{dict.profile.niveau}</dt>
                  <dd className="mt-1 text-sm font-medium text-ink">{profile.niveau}</dd>
                </div>
              )}
              {profile.formation && (
                <div>
                  <dt className="text-xs text-ink-secondary">{dict.profile.formation}</dt>
                  <dd className="mt-1 text-sm font-medium text-ink">{profile.formation}</dd>
                </div>
              )}
              {profile.salle && (
                <div>
                  <dt className="text-xs text-ink-secondary">{dict.profile.salle}</dt>
                  <dd className="mt-1 text-sm font-medium text-ink">{profile.salle}</dd>
                </div>
              )}
            </dl>
          )}
        </section>

        {/* Graphical Mentorship Link Representation */}
        <div className="flex flex-col items-center justify-center py-1" aria-hidden="true">
          <div className="h-6 w-px bg-bordeaux-primary/30" />
          <div className="flex items-center gap-2 rounded-full border border-gold/50 bg-bordeaux-tint px-4 py-1.5 text-xs font-medium text-bordeaux-primary">
            <span className="h-2 w-2 rounded-full bg-bordeaux-institutional" />
            <span>{dict.profile.linkVisualLabel}</span>
            <span className="h-2 w-2 rounded-full bg-gold-dark" />
          </div>
          <div className="h-6 w-px bg-gold/60" />
        </div>

        {/* Parrain Attribution Card OR Empty Pending State */}
        {profile.has_assignment && profile.parrain && parrainIdentity ? (
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
            className="relative overflow-hidden rounded-panel border-2 border-bordeaux-primary bg-bordeaux-tint p-6 shadow-elevated sm:p-8"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-2 rounded-[12px] border border-gold/45"
            />
            <div className="relative z-10">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Badge variant="gold">
                  <UserCheck className="h-3.5 w-3.5" strokeWidth={1.6} />
                  <span>{parrainTitle}</span>
                </Badge>
                {profile.assigned_at && (
                  <span className="text-xs text-ink-secondary">
                    {dict.profile.assignedOn} {formatDate(profile.assigned_at, locale)}
                  </span>
                )}
              </div>

              {/* Cas 1 : nom du parrain • Cas 2 : "Parrain : 699123456" */}
              <h2 className="mt-4 font-serif text-3xl font-medium text-bordeaux-institutional">
                {parrainIdentity.displayTitle}
              </h2>

              {hasParrainExtraDetails && (
                <dl className="mt-5 grid gap-4 border-t border-bordeaux-primary/15 pt-5 sm:grid-cols-3">
                  {profile.parrain.filiere && (
                    <div>
                      <dt className="text-xs text-ink-secondary">{dict.profile.filiere}</dt>
                      <dd className="mt-1 text-sm font-medium text-ink">
                        {profile.parrain.filiere}
                        {profile.parrain.formation ? ` (${profile.parrain.formation})` : ''}
                      </dd>
                    </div>
                  )}
                  {profile.parrain.niveau && (
                    <div>
                      <dt className="text-xs text-ink-secondary">{dict.profile.niveau}</dt>
                      <dd className="mt-1 text-sm font-medium text-ink">{profile.parrain.niveau}</dd>
                    </div>
                  )}
                  {parrainIdentity.hasName && parrainIdentity.contactPhone && (
                    <div>
                      <dt className="text-xs text-ink-secondary">{dict.profile.whatsapp}</dt>
                      <dd className="mt-1 inline-flex items-center gap-1.5 font-mono text-sm font-medium tabular-nums text-bordeaux-primary">
                        <Phone className="h-3.5 w-3.5" strokeWidth={1.6} />
                        <span>{parrainIdentity.contactPhone}</span>
                      </dd>
                    </div>
                  )}
                </dl>
              )}

              {/* Attestation Download & WhatsApp Contact Buttons */}
              <div className="mt-7 flex flex-wrap items-center gap-3 border-t border-bordeaux-primary/15 pt-6">
                <Button
                  type="button"
                  size="lg"
                  onClick={handleDownloadAttestation}
                  disabled={downloading}
                  className="w-full sm:w-auto"
                >
                  <Download className="h-4 w-4" strokeWidth={1.75} />
                  <span>
                    {downloading
                      ? dict.profile.downloadingAttestation
                      : dict.profile.downloadAttestation}
                  </span>
                </Button>

                {(() => {
                  const rawPhone = parrainIdentity.contactPhone ?? profile.parrain.phone;
                  const waMessage =
                    locale === 'EN'
                      ? `Hello ${parrainIdentity.displayTitle}, I am ${profile.full_name ?? 'your mentee'}, your mentee from the Computer Engineering Department (Club GI - IUT Douala). Glad to connect with you!`
                      : `Bonjour ${parrainIdentity.displayTitle}, je suis ${profile.full_name ?? 'votre filleul(e)'}, votre filleul(e) du Département Génie Informatique (Club GI - IUT de Douala). Ravi(e) de faire votre connaissance !`;
                  const waUrl = buildWhatsAppUrl(rawPhone, waMessage);
                  if (!waUrl) return null;
                  return (
                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-control bg-emerald-600 px-5 text-sm font-medium text-white shadow-subtle transition-colors hover:bg-emerald-700 sm:w-auto"
                    >
                      <MessageCircle className="h-4 w-4" strokeWidth={1.75} />
                      <span>
                        {locale === 'EN'
                          ? 'Contact my mentor on WhatsApp'
                          : 'Contacter mon parrain sur WhatsApp'}
                      </span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  );
                })()}
              </div>
            </div>
          </motion.section>
        ) : (
          <section className="rounded-panel border border-gold/40 bg-gold-soft/45 p-6 sm:p-8">
            <div className="flex items-start gap-4">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-white text-gold-dark shadow-subtle">
                <Clock className="h-5 w-5" strokeWidth={1.6} />
              </span>
              <div>
                <h2 className="font-serif text-xl font-medium text-ink">
                  {profile.publication_pending
                    ? locale === 'EN'
                      ? 'Assignments pending final validation'
                      : 'Attributions en cours de validation'
                    : dict.profile.noAssignmentTitle}
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
                  {profile.publication_pending
                    ? locale === 'EN'
                      ? 'Official mentorship assignments are currently hidden until final campaign validation by the administration.'
                      : 'Aucune attribution n’est encore affichée sur le site public tant que l’administration n’a pas validé la fin de campagne.'
                    : dict.profile.noAssignmentDesc}
                </p>
              </div>
            </div>
          </section>
        )}
      </motion.div>
    </div>
  );
}
