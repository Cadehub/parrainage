'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowLeft,
  Clock,
  ExternalLink,
  MessageCircle,
  Phone,
  ShieldAlert,
  Users,
} from 'lucide-react';
import type { PublicParrainProfile } from '@/types/database';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { OfficialLogos } from '@/components/brand/OfficialLogos';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { formatParrainIdentifier } from '@/lib/normalization';
import { buildWhatsAppUrl } from '@/lib/utils';

export function ParrainProfileView({ token }: { token: string }) {
  const { dict, locale } = useLanguage();
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<PublicParrainProfile | null>(null);
  const [errorKind, setErrorKind] = useState<'invalid' | 'error' | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setErrorKind(null);
      try {
        const res = await fetch(
          `/api/public/profile?token=${encodeURIComponent(token)}&role=PARRAIN`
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
        setProfile(data.profile as PublicParrainProfile);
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

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
        <Skeleton className="h-6 w-32" />
        <Skeleton className="mt-6 h-48 w-full" />
        <Skeleton className="mt-6 h-60 w-full" />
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
              href="/recherche/parrain"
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

  const parrainIdentity = formatParrainIdentifier(
    { full_name: profile.full_name, phone: profile.phone },
    profile.phone,
    locale
  );

  const hasAcademicMeta = Boolean(
    profile.filiere || profile.niveau || profile.langue || profile.formation
  );

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 sm:py-14">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Link
          href="/recherche/parrain"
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
        {/* Parrain Summary Card — NO attestation download button per spec */}
        <section className="rounded-panel border border-bordeaux-primary/20 bg-white p-4 shadow-subtle sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Badge variant="bordeaux">
              <Users className="h-3.5 w-3.5" strokeWidth={1.6} />
              <span>{dict.profile.parrainBadge}</span>
            </Badge>
            <div className="inline-flex items-center gap-2 rounded-control bg-bordeaux-tint px-3 py-1.5 text-xs font-medium text-bordeaux-primary">
              <span>{dict.profile.filleulsCountLabel} :</span>
              <span className="font-mono text-sm font-semibold tabular-nums">
                {profile.filleuls_count}
              </span>
            </div>
          </div>

          <h1 className="signature-rule mt-4 font-serif text-2xl font-medium text-ink sm:text-4xl">
            {parrainIdentity.displayTitle}
          </h1>

          {hasAcademicMeta && (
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
              {profile.langue && (
                <div>
                  <dt className="text-xs text-ink-secondary">{dict.profile.langue}</dt>
                  <dd className="mt-1 text-sm font-medium text-ink">
                    {profile.langue === 'EN' ? dict.common.langEn : dict.common.langFr}
                  </dd>
                </div>
              )}
              {profile.formation && (
                <div>
                  <dt className="text-xs text-ink-secondary">{dict.profile.formation}</dt>
                  <dd className="mt-1 text-sm font-medium text-ink">{profile.formation}</dd>
                </div>
              )}
            </dl>
          )}
        </section>

        {/* Filleuls List */}
        <section>
          <h2 className="font-serif text-2xl font-medium text-ink">
            {dict.profile.filleulsListTitle}
          </h2>

          {profile.filleuls.length === 0 ? (
            <div className="mt-4 rounded-panel border border-gold/40 bg-gold-soft/45 p-6">
              <div className="flex items-start gap-3">
                <Clock className="mt-0.5 h-5 w-5 shrink-0 text-gold-dark" strokeWidth={1.6} />
                <div>
                  <h3 className="font-serif text-lg font-medium text-ink">
                    {profile.publication_pending
                      ? locale === 'EN'
                        ? 'Assignments pending final validation'
                        : 'Attributions en attente de validation finale'
                      : dict.profile.parrainNoFilleulsTitle}
                  </h3>
                  <p className="mt-1 text-sm leading-relaxed text-ink-secondary">
                    {profile.publication_pending
                      ? locale === 'EN'
                        ? 'Official mentorship assignments are hidden on the public site until the administration validates the end of the campaign.'
                        : 'Aucune attribution n’est affichée sur le site public pour le moment, jusqu’à la validation de fin de campagne par l’administration.'
                      : dict.profile.parrainNoFilleulsDesc}
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {profile.filleuls.map((f, index) => (
                <motion.article
                  key={`${f.full_name ?? 'filleul'}-${index}`}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.35, delay: index * 0.05 }}
                  className="rounded-card border border-surface-border bg-white p-5 shadow-subtle"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-serif text-lg font-medium text-bordeaux-primary">
                      {f.full_name ?? f.phone ?? `${dict.common.roleFilleul} #${index + 1}`}
                    </h3>
                    {f.langue && <Badge variant="neutral">{f.langue}</Badge>}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2 text-xs text-ink-secondary">
                    {f.filiere && <Badge variant="bordeaux">{f.filiere}</Badge>}
                    {f.niveau && <Badge variant="neutral">{f.niveau}</Badge>}
                    {f.formation && <Badge variant="neutral">{f.formation}</Badge>}
                    {f.salle && <Badge variant="neutral">{dict.profile.salle} {f.salle}</Badge>}
                  </div>
                  {f.phone && (
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-surface-border pt-3">
                      <p className="inline-flex items-center gap-1.5 font-mono text-sm tabular-nums text-ink">
                        <Phone className="h-3.5 w-3.5 text-bordeaux-primary" strokeWidth={1.6} />
                        <span>{f.phone}</span>
                      </p>
                      {(() => {
                        const waMessage =
                          locale === 'EN'
                            ? `Hello ${f.full_name ?? ''}, I am ${parrainIdentity.displayTitle}, your mentor from the Computer Engineering Department (Club GI - IUT Douala). Feel free to reach out!`
                            : `Bonjour ${f.full_name ?? ''}, je suis ${parrainIdentity.displayTitle}, votre parrain du Département Génie Informatique (Club GI - IUT de Douala). N'hésite pas à me contacter !`;
                        const waUrl = buildWhatsAppUrl(f.phone, waMessage);
                        if (!waUrl) return null;
                        return (
                          <a
                            href={waUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-control bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-emerald-700"
                          >
                            <MessageCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
                            <span>WhatsApp</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        );
                      })()}
                    </div>
                  )}
                </motion.article>
              ))}
            </div>
          )}
        </section>
      </motion.div>
    </div>
  );
}
