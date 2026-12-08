import type { PlatformSettings } from '@/types/database';
import {
  DEFAULT_LOGO_GI_URL,
  DEFAULT_LOGO_IUT_URL,
  DEFAULT_PLATFORM_SETTINGS,
  isSafeLogoUrl,
  resolveSafeLogoUrl,
} from '@/lib/platform-defaults';
import { isSupabaseServiceConfigured } from '@/lib/supabase/config';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';

export {
  DEFAULT_LOGO_GI_URL,
  DEFAULT_LOGO_IUT_URL,
  DEFAULT_PLATFORM_SETTINGS,
  isSafeLogoUrl,
  resolveSafeLogoUrl,
};

export async function getPlatformSettings(): Promise<PlatformSettings> {
  if (!isSupabaseServiceConfigured()) {
    return DEFAULT_PLATFORM_SETTINGS;
  }

  try {
    const supabase = createServiceSupabaseClient();
    const { data, error } = await supabase
      .from('platform_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle<PlatformSettings>();

    if (error || !data) {
      return DEFAULT_PLATFORM_SETTINGS;
    }
    return data;
  } catch {
    return DEFAULT_PLATFORM_SETTINGS;
  }
}
