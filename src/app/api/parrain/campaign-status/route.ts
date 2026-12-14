import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/errors';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { isSupabaseServiceConfigured } from '@/lib/supabase/config';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    if (!isSupabaseServiceConfigured()) {
      return NextResponse.json({ configured: false, campaign: null });
    }

    const lien = request.nextUrl.searchParams.get('lien')?.trim() || null;
    const supabase = createServiceSupabaseClient();

    const botDigits = process.env.WHATSAPP_BOT_NUMBER?.trim().replace(/\D/g, '') || null;

    if (lien) {
      const { data: campaign, error } = await supabase
        .from('selection_campaigns')
        .select(
          'id, name, academic_year, status, max_filleuls_per_parrain, form_link_active, opened_at, closed_at, finalized_at'
        )
        .eq('form_token', lien)
        .maybeSingle();

      if (error) throw error;
      if (!campaign || !campaign.form_link_active) {
        return NextResponse.json({
          configured: true,
          campaign: null,
          invalid_link: true,
          whatsapp_bot_number: botDigits,
        });
      }
      return NextResponse.json({
        configured: true,
        campaign,
        invalid_link: false,
        whatsapp_bot_number: botDigits,
      });
    }

    const { data: campaign, error } = await supabase
      .from('selection_campaigns')
      .select('id, name, academic_year, status, max_filleuls_per_parrain, opened_at, closed_at, finalized_at')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw error;

    return NextResponse.json({
      configured: true,
      campaign: campaign ?? null,
      invalid_link: false,
      whatsapp_bot_number: botDigits,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
