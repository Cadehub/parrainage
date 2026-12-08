'use client';

import React, { useEffect, useState } from 'react';
import Image from 'next/image';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useSettings } from '@/components/providers/SettingsProvider';
import {
  DEFAULT_LOGO_GI_URL,
  DEFAULT_LOGO_IUT_URL,
  resolveSafeLogoUrl,
} from '@/lib/platform-defaults';
import { cn } from '@/lib/utils';

interface OfficialLogosProps {
  size?: 'sm' | 'md' | 'lg';
  surface?: 'light' | 'framed';
  logoIutUrl?: string | null;
  logoGiUrl?: string | null;
  className?: string;
}

const SIZE_MAP = {
  sm: { box: 'h-9 w-9', px: 36, divider: 'h-5' },
  md: { box: 'h-12 w-12', px: 48, divider: 'h-7' },
  lg: { box: 'h-20 w-20', px: 80, divider: 'h-12' },
};

/**
 * Affiche les deux logos officiels (IUT de Douala + Département Génie Informatique)
 * depuis les paramètres dynamiques (avec repli sûr vers les assets officiels intégrés)
 * sans jamais altérer leurs couleurs ni leurs proportions (object-contain).
 */
export function OfficialLogos({
  size = 'md',
  surface = 'light',
  logoIutUrl,
  logoGiUrl,
  className,
}: OfficialLogosProps) {
  const { settings } = useSettings();
  const { dict } = useLanguage();
  const dims = SIZE_MAP[size];

  const resolvedIutSrc = resolveSafeLogoUrl(
    logoIutUrl ?? settings.logo_iut_url,
    DEFAULT_LOGO_IUT_URL
  );
  const resolvedGiSrc = resolveSafeLogoUrl(
    logoGiUrl ?? settings.logo_gi_url,
    DEFAULT_LOGO_GI_URL
  );

  const [iutFailed, setIutFailed] = useState(false);
  const [giFailed, setGiFailed] = useState(false);

  useEffect(() => {
    setIutFailed(false);
  }, [resolvedIutSrc]);

  useEffect(() => {
    setGiFailed(false);
  }, [resolvedGiSrc]);

  const effectiveIutSrc = iutFailed ? DEFAULT_LOGO_IUT_URL : resolvedIutSrc;
  const effectiveGiSrc = giFailed ? DEFAULT_LOGO_GI_URL : resolvedGiSrc;

  return (
    <div
      className={cn(
        'inline-flex items-center gap-3',
        surface === 'framed' &&
          'rounded-card border border-surface-border bg-white px-3.5 py-2 shadow-subtle',
        className
      )}
    >
      <div className={cn('relative shrink-0', dims.box)}>
        <Image
          src={effectiveIutSrc}
          alt={dict.common.logoIutAlt}
          width={dims.px}
          height={dims.px}
          unoptimized={effectiveIutSrc.startsWith('https://')}
          onError={() => {
            if (effectiveIutSrc !== DEFAULT_LOGO_IUT_URL) {
              setIutFailed(true);
            }
          }}
          className="h-full w-full object-contain"
          priority={size === 'sm'}
        />
      </div>
      <span
        aria-hidden="true"
        className={cn('w-px bg-gold/60', dims.divider)}
      />
      <div className={cn('relative shrink-0', dims.box)}>
        <Image
          src={effectiveGiSrc}
          alt={dict.common.logoGiAlt}
          width={dims.px}
          height={dims.px}
          unoptimized={effectiveGiSrc.startsWith('https://')}
          onError={() => {
            if (effectiveGiSrc !== DEFAULT_LOGO_GI_URL) {
              setGiFailed(true);
            }
          }}
          className="h-full w-full object-contain"
          priority={size === 'sm'}
        />
      </div>
    </div>
  );
}
