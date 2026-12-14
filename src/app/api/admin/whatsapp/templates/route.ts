import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { logWhatsappActivity } from '@/lib/gowa';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { SUPPORTED_TEMPLATE_VARIABLES } from '@/lib/whatsapp-templates';

export const dynamic = 'force-dynamic';

const updateSchema = z.object({
  template_key: z.enum(['FILLEUL_OFFICIAL', 'PARRAIN_OFFICIAL', 'PARRAIN_ACCESS']),
  body_template: z.string().trim().min(10).max(4000),
  button_label: z.string().trim().min(1).max(60).nullable().optional(),
  footer_text: z.string().trim().max(120).nullable().optional(),
});

export async function GET() {
  try {
    await requireAdmin('VIEWER');
    const supabase = createServiceSupabaseClient();
    const { data, error } = await supabase
      .from('whatsapp_message_templates')
      .select('*')
      .order('template_key', { ascending: true });
    if (error) throw error;
    return NextResponse.json({
      templates: data ?? [],
      supported_variables: SUPPORTED_TEMPLATE_VARIABLES,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const admin = await requireAdmin('ADMIN');
    const body = await request.json();
    const parsed = updateSchema.parse(body);
    const supabase = createServiceSupabaseClient();

    const { data, error } = await supabase
      .from('whatsapp_message_templates')
      .update({
        body_template: parsed.body_template,
        button_label: parsed.button_label ?? null,
        footer_text: parsed.footer_text ?? null,
        updated_by: admin.id,
        updated_at: new Date().toISOString(),
      })
      .eq('template_key', parsed.template_key)
      .select('*')
      .single();

    if (error) throw new AppError(error.message, 500, 'TEMPLATE_UPDATE_FAILED');

    await logWhatsappActivity({
      actorType: 'ADMIN',
      actorId: admin.id,
      action: 'WHATSAPP_TEMPLATE_UPDATED',
      targetType: 'whatsapp_message_templates',
      targetId: parsed.template_key,
    });

    return NextResponse.json({ template: data });
  } catch (error) {
    return handleApiError(error);
  }
}
