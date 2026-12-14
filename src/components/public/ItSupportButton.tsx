'use client';

import React, { useState } from 'react';
import { ExternalLink, Headphones, MessageCircle, X } from 'lucide-react';
import { useLanguage } from '@/components/providers/LanguageProvider';

function formatCameroonDisplay(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('237')) {
    return `+237 ${digits[3]} ${digits.slice(4, 6)} ${digits.slice(6, 8)} ${digits.slice(8, 10)} ${digits.slice(10, 12)}`;
  }
  return raw.trim();
}

const RAW_CONTACTS: string[] = [
  process.env.NEXT_PUBLIC_IT_SUPPORT_PHONE_1 || '+237 6 54 01 60 97',
  process.env.NEXT_PUBLIC_IT_SUPPORT_PHONE_2 || '+237 6 74 13 74 91',
];

const IT_CONTACTS = RAW_CONTACTS.map((raw) => raw.trim())
  .filter((raw) => Boolean(raw))
  .map((raw, idx) => {
    const digits = raw.replace(/\D/g, '');
    return {
      label: `Unité Informatique — Contact ${idx + 1}`,
      display: formatCameroonDisplay(raw),
      phone: digits,
    };
  })
  .filter((c) => Boolean(c.phone));

export function ItSupportButton({
  variant = 'floating',
}: {
  variant?: 'floating' | 'footer';
}) {
  const { locale } = useLanguage();
  const [open, setOpen] = useState(false);

  const label =
    locale === 'EN' ? 'IT Unit Support' : "Assistance — Unité Informatique";

  const prefilled =
    locale === 'EN'
      ? 'Hello IT Unit (Club GI - IUT Douala), I need assistance regarding the mentorship platform.'
      : "Bonjour l'Unité Informatique (Club GI - IUT de Douala), j'ai besoin d'assistance concernant la plateforme de parrainage.";

  const dialogCard = open && (
    <div
      role="dialog"
      aria-label={label}
      className="w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-panel border border-surface-border bg-white shadow-elevated"
    >
      <div className="flex items-center justify-between bg-bordeaux-primary px-4 py-3 text-white">
        <div className="flex items-center gap-2">
          <Headphones className="h-4 w-4 text-gold" strokeWidth={1.75} />
          <span className="text-sm font-semibold">{label}</span>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Fermer"
          className="rounded-control p-1 text-white/80 hover:bg-white/15 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="space-y-2.5 p-4">
        <p className="text-xs leading-relaxed text-ink-secondary">
          {locale === 'EN'
            ? 'Need help? Message our IT Unit directly on WhatsApp:'
            : "Besoin d'aide ? Écrivez directement à l'Unité Informatique sur WhatsApp :"}
        </p>

        {IT_CONTACTS.map((c) => (
          <a
            key={c.phone}
            href={`https://wa.me/${c.phone}?text=${encodeURIComponent(prefilled)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-between gap-2 rounded-card border border-surface-border bg-surface-subtle px-3 py-2.5 transition-colors hover:border-bordeaux-primary hover:bg-bordeaux-tint"
          >
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                <MessageCircle className="h-4 w-4" strokeWidth={1.75} />
              </span>
              <div>
                <p className="text-[11px] text-ink-secondary">{c.label}</p>
                <p className="font-mono text-xs font-semibold text-ink">{c.display}</p>
              </div>
            </div>
            <ExternalLink className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
          </a>
        ))}
      </div>
    </div>
  );

  return (
    <>
      {variant === 'footer' && (
        <>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 text-sm text-white/85 transition-colors hover:text-white"
          >
            <Headphones className="h-3.5 w-3.5 text-gold" strokeWidth={1.6} />
            <span>{locale === 'EN' ? 'Contact IT Unit' : "Contacter l'Unité Informatique"}</span>
          </button>
          {open && (
            <div className="fixed bottom-20 right-4 z-50 sm:right-5">
              {dialogCard}
            </div>
          )}
        </>
      )}

      {variant === 'floating' && (
        <div className="fixed bottom-4 right-4 z-50 flex flex-col items-end gap-2.5 sm:bottom-5 sm:right-5 sm:gap-3">
          {dialogCard}

          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-label={label}
            title={label}
            className="relative inline-flex h-14 w-14 items-center justify-center rounded-full border-2 border-gold bg-bordeaux-primary text-white shadow-elevated transition-transform duration-150 hover:scale-105 hover:bg-bordeaux-institutional"
          >
            {open ? (
              <X className="h-6 w-6" strokeWidth={1.75} />
            ) : (
              <MessageCircle className="h-6 w-6" strokeWidth={1.75} />
            )}
            <span
              aria-hidden="true"
              className="absolute right-0.5 top-0.5 h-3.5 w-3.5 rounded-full border-2 border-white bg-emerald-500"
            />
          </button>
        </div>
      )}
    </>
  );
}
