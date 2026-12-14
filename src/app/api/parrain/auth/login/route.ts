import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AppError, handleApiError } from '@/lib/errors';
import {
  PARRAIN_SESSION_COOKIE,
  signParrainSession,
} from '@/lib/parrain-auth';
import { checkRateLimit, getClientIpFromHeaders, RATE_LIMITS } from '@/lib/rate-limit';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import type { FiliereFamily } from '@/types/database';

export const dynamic = 'force-dynamic';

const directParrainSelectSchema = z.object({
  eligible_parrain_id: z.string().uuid(),
  form_token: z.string().trim().max(120).optional(),
});

export async function POST(request: NextRequest) {
  try {
    const ip = getClientIpFromHeaders(request.headers);
    const rate = checkRateLimit(`parrain-login:${ip}`, RATE_LIMITS.PARRAIN_LOGIN);
    if (!rate.allowed) {
      return NextResponse.json(
        {
          error: {
            code: 'RATE_LIMITED',
            message: `Trop de tentatives. Réessayez dans ${rate.retryAfterSeconds}s.`,
          },
        },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } }
      );
    }

    const body = await request.json();
    const { eligible_parrain_id, form_token } = directParrainSelectSchema.parse(body);

    const supabase = createServiceSupabaseClient();
    const { data: eligible, error } = await supabase
      .from('eligible_parrains')
      .select('id, campaign_id, participant_id, family, status, access_code_version')
      .eq('id', eligible_parrain_id)
      .maybeSingle();

    if (error || !eligible || eligible.status !== 'ACTIVE') {
      throw new AppError('Profil parrain introuvable ou non autorisé.', 401, 'INVALID_CREDENTIALS');
    }

    const { data: campaign } = await supabase
      .from('selection_campaigns')
      .select('id, status, form_token, form_link_active')
      .eq('id', eligible.campaign_id)
      .maybeSingle();

    if (!campaign || campaign.status === 'FINALIZED') {
      throw new AppError('Cette campagne est clôturée.', 403, 'CAMPAIGN_CLOSED');
    }

    if (form_token && (!campaign.form_link_active || campaign.form_token !== form_token)) {
      throw new AppError('Lien de formulaire invalide ou désactivé.', 403, 'INVALID_FORM_LINK');
    }

    await supabase
      .from('eligible_parrains')
      .update({ last_login_at: new Date().toISOString() })
      .eq('id', eligible.id);

    const sessionToken = signParrainSession({
      eid: eligible.id,
      cid: eligible.campaign_id,
      pid: eligible.participant_id,
      fam: eligible.family as FiliereFamily,
      ver: eligible.access_code_version ?? 1,
    });

    const response = NextResponse.json({ authenticated: true });
    response.cookies.set(PARRAIN_SESSION_COOKIE, sessionToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 4,
    });
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
