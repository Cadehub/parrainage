import { NextRequest, NextResponse } from 'next/server';
import type { PlatformSettings } from '@/types/database';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { getPlatformSettings } from '@/lib/settings';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { platformSettingsUpdateSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireAdmin('VIEWER');
    const settings = await getPlatformSettings();
    return NextResponse.json({ settings });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const admin = await requireAdmin('ADMIN');
    const body = await request.json();
    const parsed = platformSettingsUpdateSchema.parse(body);

    const supabase = createServiceSupabaseClient();
    const previous = await getPlatformSettings();

    const updatePayload = {
      ...parsed,
      contact_email: parsed.contact_email || null,
      contact_phone: parsed.contact_phone || null,
      contact_location: parsed.contact_location || null,
      intro_text_fr: parsed.intro_text_fr || null,
      intro_text_en: parsed.intro_text_en || null,
      updated_by: admin.id,
    };

    const { data, error } = await supabase
      .from('platform_settings')
      .upsert({ id: 1, ...updatePayload })
      .select('*')
      .single<PlatformSettings>();

    if (error) {
      throw new AppError('Impossible d’enregistrer les paramètres.', 500, 'DB_ERROR');
    }

    await supabase.from('audit_logs').insert({
      admin_id: admin.id,
      action: 'SETTINGS_UPDATED',
      entity_type: 'platform_settings',
      previous_values: previous as unknown as Record<string, unknown>,
      new_values: updatePayload,
    });

    return NextResponse.json({ settings: data });
  } catch (error) {
    return handleApiError(error);
  }
}
