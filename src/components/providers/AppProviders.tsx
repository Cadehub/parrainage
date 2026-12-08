'use client';

import React from 'react';
import { MotionConfig } from 'framer-motion';
import type { Locale } from '@/i18n';
import type { PlatformSettings } from '@/types/database';
import { LanguageProvider } from '@/components/providers/LanguageProvider';
import { SettingsProvider } from '@/components/providers/SettingsProvider';

export function AppProviders({
  initialLocale,
  initialSettings,
  children,
}: {
  initialLocale: Locale;
  initialSettings?: PlatformSettings;
  children: React.ReactNode;
}) {
  return (
    <MotionConfig reducedMotion="user">
      <SettingsProvider initialSettings={initialSettings}>
        <LanguageProvider initialLocale={initialLocale}>{children}</LanguageProvider>
      </SettingsProvider>
    </MotionConfig>
  );
}
