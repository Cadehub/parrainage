'use client';

import { Globe } from 'lucide-react';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { cn } from '@/lib/utils';

export function LanguageSwitcher({ className }: { className?: string }) {
  const { locale, setLocale, dict } = useLanguage();

  return (
    <div
      className={cn(
        'inline-flex items-center rounded-control border border-surface-border bg-surface-subtle p-0.5',
        className
      )}
      role="group"
      aria-label={dict.common.languageSwitcherAria}
    >
      <span className="px-1.5 text-ink-muted" aria-hidden="true">
        <Globe className="h-3.5 w-3.5" strokeWidth={1.5} />
      </span>
      {(['FR', 'EN'] as const).map((lang) => (
        <button
          key={lang}
          type="button"
          onClick={() => setLocale(lang)}
          aria-pressed={locale === lang}
          className={cn(
            'rounded-[6px] px-2.5 py-1 text-xs font-medium transition-colors duration-150',
            locale === lang
              ? 'bg-bordeaux-primary text-white'
              : 'text-ink-secondary hover:text-bordeaux-primary'
          )}
        >
          {lang}
        </button>
      ))}
    </div>
  );
}
