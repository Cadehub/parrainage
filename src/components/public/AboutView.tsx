'use client';

import { CheckCircle2, Mail, MapPin, Phone, ShieldCheck } from 'lucide-react';
import type { PlatformSettings } from '@/types/database';
import { OfficialLogos } from '@/components/brand/OfficialLogos';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useSettings } from '@/components/providers/SettingsProvider';

export function AboutView({ settings: initialSettings }: { settings?: PlatformSettings }) {
  const { dict, locale } = useLanguage();
  const { settings: contextSettings } = useSettings();
  const settings = contextSettings ?? initialSettings;

  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 sm:py-16">
      <div className="flex flex-wrap items-center justify-between gap-6">
        <div className="max-w-2xl">
          <h1 className="signature-rule font-serif text-3xl font-medium text-ink sm:text-4xl">
            {dict.about.title}
          </h1>
          <p className="mt-4 text-base leading-relaxed text-ink-secondary">
            {dict.about.subtitle}
          </p>
        </div>
        <OfficialLogos size="md" surface="framed" />
      </div>

      <div className="mt-10 space-y-8">
        <section className="rounded-panel border border-surface-border bg-white p-6 shadow-subtle sm:p-8">
          <p className="font-mono text-xs text-gold-dark">
            {locale === 'EN' ? settings.department_header_en : settings.department_header_fr}
          </p>
          <h2 className="mt-2 font-serif text-2xl font-medium text-ink">
            {dict.about.missionTitle}
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-ink-secondary sm:text-base">
            {dict.about.missionText}
          </p>
        </section>

        <section className="rounded-panel border border-surface-border bg-surface-subtle p-6 sm:p-8">
          <h2 className="font-serif text-2xl font-medium text-ink">
            {dict.about.rulesTitle}
          </h2>
          <ul className="mt-5 space-y-3 text-sm leading-relaxed text-ink-secondary">
            {[dict.about.rule1, dict.about.rule2, dict.about.rule3, dict.about.rule4].map(
              (rule, idx) => (
                <li key={idx} className="flex items-start gap-3">
                  <CheckCircle2
                    className="mt-0.5 h-4 w-4 shrink-0 text-bordeaux-primary"
                    strokeWidth={1.6}
                  />
                  <span>{rule}</span>
                </li>
              )
            )}
          </ul>
        </section>

        <section className="rounded-panel border border-bordeaux-primary/15 bg-bordeaux-tint p-6 sm:p-8">
          <h2 className="flex items-center gap-2 font-serif text-2xl font-medium text-bordeaux-primary">
            <ShieldCheck className="h-5 w-5" strokeWidth={1.6} />
            <span>{dict.about.privacyTitle}</span>
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-ink-secondary sm:text-base">
            {dict.about.privacyText}
          </p>
        </section>

        <section className="rounded-panel border border-surface-border bg-white p-6 shadow-subtle sm:p-8">
          <h2 className="font-serif text-2xl font-medium text-ink">
            {dict.about.contactTitle}
          </h2>
          {settings.contact_email || settings.contact_phone || settings.contact_location ? (
            <dl className="mt-4 grid gap-4 sm:grid-cols-3">
              {settings.contact_location && (
                <div className="flex items-start gap-2.5 text-sm text-ink-secondary">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-bordeaux-primary" strokeWidth={1.6} />
                  <span>{settings.contact_location}</span>
                </div>
              )}
              {settings.contact_email && (
                <div className="flex items-start gap-2.5 text-sm text-ink-secondary">
                  <Mail className="mt-0.5 h-4 w-4 shrink-0 text-bordeaux-primary" strokeWidth={1.6} />
                  <span>{settings.contact_email}</span>
                </div>
              )}
              {settings.contact_phone && (
                <div className="flex items-start gap-2.5 font-mono text-sm tabular-nums text-ink-secondary">
                  <Phone className="mt-0.5 h-4 w-4 shrink-0 text-bordeaux-primary" strokeWidth={1.6} />
                  <span>{settings.contact_phone}</span>
                </div>
              )}
            </dl>
          ) : (
            <p className="mt-2 text-sm text-ink-secondary">{dict.about.contactEmpty}</p>
          )}
        </section>
      </div>
    </div>
  );
}
