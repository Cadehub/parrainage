'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  Award,
  BookOpen,
  Compass,
  FileCheck2,
  GraduationCap,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type { PlatformSettings, PublicStats } from '@/types/database';
import { OfficialLogos } from '@/components/brand/OfficialLogos';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useSettings } from '@/components/providers/SettingsProvider';

const EASE = [0.22, 1, 0.36, 1] as const;

export function HomeView({
  stats: _stats,
  settings: initialSettings,
}: {
  stats?: PublicStats;
  settings?: PlatformSettings;
}) {
  const { dict, locale } = useLanguage();
  const { settings: contextSettings } = useSettings();
  const settings = contextSettings ?? initialSettings;

  const subtitle =
    locale === 'EN'
      ? settings.intro_text_en || dict.home.heroSubtitle
      : settings.intro_text_fr || dict.home.heroSubtitle;

  return (
    <main id="main-content">
      {/* =====================================================================
          HERO SECTION — Immersive Institutional Editorial Split
      ====================================================================== */}
      <section className="relative overflow-hidden border-b border-surface-border bg-white">
        <div className="relative mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-16 lg:px-8 lg:py-20">
          <div className="max-w-3xl">
            {/* Headline + Subtitle + 2 Pathway Cards */}
            <motion.div
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, ease: EASE }}
            >
              <div className="inline-flex items-center gap-2.5 rounded-control border border-bordeaux-primary/15 bg-bordeaux-light/60 px-3 py-1.5 text-xs font-medium text-bordeaux-primary">
                <span className="h-1.5 w-1.5 rounded-full bg-gold-dark" aria-hidden="true" />
                <span>{dict.home.eyebrow}</span>
              </div>

              <h1 className="signature-rule mt-4 font-serif text-3xl font-medium tracking-tight text-ink sm:mt-5 sm:text-5xl lg:text-[3.4rem] lg:leading-[1.08]">
                {dict.home.heroTitle}
              </h1>

              <p className="mt-6 max-w-xl text-base leading-relaxed text-ink-secondary sm:text-lg">
                {subtitle}
              </p>

              {/* Two Main Pathway Cards */}
              <div className="mt-8 grid gap-4 sm:grid-cols-2">
                {/* CARTE 1 — JE SUIS FILLEUL */}
                <Link
                  href="/recherche/filleul"
                  className="group relative flex flex-col justify-between rounded-card border-2 border-bordeaux-primary bg-bordeaux-primary p-6 text-white shadow-elevated transition-[background-color,border-color,transform] duration-200 hover:bg-bordeaux-institutional focus-visible:outline-none"
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="inline-flex h-10 w-10 items-center justify-center rounded-control bg-white/12 text-gold">
                        <GraduationCap className="h-5 w-5" strokeWidth={1.6} />
                      </span>
                      <span className="font-mono text-xs text-white/70">01</span>
                    </div>
                    <h2 className="mt-5 font-serif text-xl font-medium text-white">
                      {dict.home.cardFilleulTitle}
                    </h2>
                    <p className="mt-1.5 text-sm leading-relaxed text-white/80">
                      {dict.home.cardFilleulDesc}
                    </p>
                  </div>
                  <div className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-gold">
                    <span>{dict.home.cardFilleulAction}</span>
                    <ArrowRight
                      className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1"
                      strokeWidth={1.75}
                    />
                  </div>
                </Link>

                {/* CARTE 2 — JE SUIS PARRAIN */}
                <Link
                  href="/recherche/parrain"
                  className="group relative flex flex-col justify-between rounded-card border border-bordeaux-primary/25 bg-white p-6 text-ink shadow-subtle transition-[background-color,border-color,transform] duration-200 hover:border-bordeaux-primary hover:bg-bordeaux-tint focus-visible:outline-none"
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="inline-flex h-10 w-10 items-center justify-center rounded-control bg-bordeaux-light text-bordeaux-primary">
                        <Users className="h-5 w-5" strokeWidth={1.6} />
                      </span>
                      <span className="font-mono text-xs text-ink-muted">02</span>
                    </div>
                    <h2 className="mt-5 font-serif text-xl font-medium text-ink">
                      {dict.home.cardParrainTitle}
                    </h2>
                    <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
                      {dict.home.cardParrainDesc}
                    </p>
                  </div>
                  <div className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-bordeaux-primary">
                    <span>{dict.home.cardParrainAction}</span>
                    <ArrowRight
                      className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1"
                      strokeWidth={1.75}
                    />
                  </div>
                </Link>
              </div>

              <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
                <Link
                  href="/attestation"
                  className="inline-flex items-center gap-2 font-medium text-bordeaux-primary transition-colors hover:text-bordeaux-institutional"
                >
                  <FileCheck2 className="h-4 w-4 text-gold-dark" strokeWidth={1.6} />
                  <span>{dict.home.quickAttestationLink}</span>
                </Link>
              </div>
            </motion.div>
          </div>
        </div>
      </section>

      {/* =====================================================================
          HOW IT WORKS — 3 Steps
      ====================================================================== */}
      <section className="border-b border-surface-border bg-surface-secondary/55 py-16 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.3 }}
            transition={{ duration: 0.45, ease: EASE }}
            className="max-w-2xl"
          >
            <h2 className="signature-rule font-serif text-3xl font-medium text-ink sm:text-4xl">
              {dict.home.howItWorksTitle}
            </h2>
            <p className="mt-4 text-base leading-relaxed text-ink-secondary">
              {dict.home.howItWorksSubtitle}
            </p>
          </motion.div>

          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {[
              {
                num: dict.home.step1Num,
                title: dict.home.step1Title,
                desc: dict.home.step1Desc,
              },
              {
                num: dict.home.step2Num,
                title: dict.home.step2Title,
                desc: dict.home.step2Desc,
              },
              {
                num: dict.home.step3Num,
                title: dict.home.step3Title,
                desc: dict.home.step3Desc,
              },
            ].map((step, idx) => (
              <motion.div
                key={step.num}
                initial={{ opacity: 0, y: 14 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.25 }}
                transition={{ duration: 0.45, delay: idx * 0.08, ease: EASE }}
                className="rounded-card border border-surface-border bg-white p-6 shadow-subtle"
              >
                <span className="font-mono text-sm font-medium text-gold-dark">{step.num}</span>
                <h3 className="mt-3 font-serif text-xl font-medium text-ink">{step.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-ink-secondary">{step.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* =====================================================================
          MENTORSHIP PRINCIPLE — Asymmetric Editorial Layout
      ====================================================================== */}
      <section className="border-b border-surface-border bg-white py-16 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="grid gap-10 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <h2 className="signature-rule font-serif text-3xl font-medium text-ink sm:text-4xl">
                {dict.home.principleTitle}
              </h2>
              <p className="mt-5 text-base leading-relaxed text-ink-secondary">
                {dict.home.principleSubtitle}
              </p>
            </div>

            <div className="grid gap-5 lg:col-span-7">
              {[
                {
                  icon: Compass,
                  title: dict.home.pillar1Title,
                  desc: dict.home.pillar1Desc,
                },
                {
                  icon: BookOpen,
                  title: dict.home.pillar2Title,
                  desc: dict.home.pillar2Desc,
                },
                {
                  icon: Award,
                  title: dict.home.pillar3Title,
                  desc: dict.home.pillar3Desc,
                },
              ].map((pillar) => {
                const Icon = pillar.icon;
                return (
                  <div
                    key={pillar.title}
                    className="flex items-start gap-4 rounded-card border border-surface-border bg-surface-subtle p-5"
                  >
                    <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-bordeaux-light text-bordeaux-primary">
                      <Icon className="h-5 w-5" strokeWidth={1.6} />
                    </span>
                    <div>
                      <h3 className="font-serif text-lg font-medium text-ink">{pillar.title}</h3>
                      <p className="mt-1 text-sm leading-relaxed text-ink-secondary">
                        {pillar.desc}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* =====================================================================
          INSTITUTIONAL SECTION WITH OFFICIAL LOGOS
      ====================================================================== */}
      <section className="bg-white py-16 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="grid items-center gap-8 rounded-panel border border-surface-border bg-surface-subtle p-8 sm:p-10 lg:grid-cols-12">
            <div className="flex justify-center lg:col-span-4">
              <OfficialLogos size="lg" surface="framed" />
            </div>
            <div className="lg:col-span-8">
              <p className="font-mono text-xs font-medium text-gold-dark">
                {locale === 'EN' ? settings.institution_header_en : settings.institution_header_fr}
              </p>
              <h2 className="mt-2 font-serif text-2xl font-medium text-ink sm:text-3xl">
                {dict.home.institutionalTitle}
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-ink-secondary sm:text-base">
                {dict.home.institutionalDesc}
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <Link
                  href="/recherche"
                  className="inline-flex items-center gap-2 rounded-control bg-bordeaux-primary px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-bordeaux-institutional"
                >
                  <span>{dict.nav.search}</span>
                  <ArrowRight className="h-4 w-4" strokeWidth={1.6} />
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
