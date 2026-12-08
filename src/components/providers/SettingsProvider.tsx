'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { PlatformSettings } from '@/types/database';
import { DEFAULT_PLATFORM_SETTINGS } from '@/lib/platform-defaults';

interface SettingsContextValue {
  settings: PlatformSettings;
  setSettings: (next: PlatformSettings) => void;
}

const SettingsContext = createContext<SettingsContextValue>({
  settings: DEFAULT_PLATFORM_SETTINGS,
  setSettings: () => {},
});

export function SettingsProvider({
  initialSettings = DEFAULT_PLATFORM_SETTINGS,
  children,
}: {
  initialSettings?: PlatformSettings;
  children: React.ReactNode;
}) {
  const [settings, setSettingsState] = useState<PlatformSettings>(initialSettings);

  useEffect(() => {
    setSettingsState(initialSettings);
  }, [initialSettings]);

  const setSettings = useCallback((next: PlatformSettings) => {
    setSettingsState(next);
  }, []);

  const value = useMemo<SettingsContextValue>(
    () => ({ settings, setSettings }),
    [settings, setSettings]
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsContextValue {
  return useContext(SettingsContext);
}
