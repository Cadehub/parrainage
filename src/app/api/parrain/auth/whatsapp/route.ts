import { NextRequest, NextResponse } from 'next/server';
import { logWhatsappActivity } from '@/lib/gowa';
import { PARRAIN_SESSION_COOKIE, signParrainSession } from '@/lib/parrain-auth';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { hashWhatsappToken } from '@/lib/whatsapp-auth';
import type { FiliereFamily } from '@/types/database';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin).replace(/\/+$/, '');
  const rawToken = request.nextUrl.searchParams.get('token')?.trim();

  if (!rawToken || rawToken.length < 32) {
    return NextResponse.redirect(`${appUrl}/choisir?wa_error=invalid`);
  }

  const supabase = createServiceSupabaseClient();
  const tokenHash = hashWhatsappToken(rawToken);

  // Consommation atomique en base (usage unique + contrôle d'expiration)
  const { data: consumed, error } = await supabase.rpc('consume_whatsapp_access_token', {
    p_token_hash: tokenHash,
  });

  const row = Array.isArray(consumed) ? consumed[0] : consumed;
  if (error || !row?.eligible_parrain_id) {
    await logWhatsappActivity({
      actorType: 'PARRAIN',
      action: 'WHATSAPP_TOKEN_REJECTED',
      result: 'DENIED',
      errorReason: 'Jeton invalide, expiré ou déjà consommé',
    });
    return NextResponse.redirect(`${appUrl}/choisir?wa_error=expired`);
  }

  const [{ data: eligible }, { data: access }, { data: camp }] = await Promise.all([
    supabase
      .from('eligible_parrains')
      .select('id, campaign_id, participant_id, family, status, access_code_version')
      .eq('id', row.eligible_parrain_id)
      .maybeSingle(),
    supabase
      .from('sponsor_whatsapp_access')
      .select('authorized, suspended_at')
      .eq('eligible_parrain_id', row.eligible_parrain_id)
      .maybeSingle(),
    supabase
      .from('selection_campaigns')
      .select('form_token, form_link_active')
      .eq('id', row.campaign_id)
      .maybeSingle(),
  ]);

  if (
    !eligible ||
    eligible.status !== 'ACTIVE' ||
    (access && (!access.authorized || access.suspended_at))
  ) {
    await logWhatsappActivity({
      actorType: 'PARRAIN',
      action: 'WHATSAPP_TOKEN_SUSPENDED',
      targetType: 'eligible_parrain',
      targetId: row.eligible_parrain_id,
      result: 'DENIED',
      errorReason: 'Accès parrain suspendu ou retiré',
    });
    return NextResponse.redirect(`${appUrl}/choisir?wa_error=suspended`);
  }

  const sessionToken = signParrainSession({
    eid: eligible.id,
    cid: eligible.campaign_id,
    pid: eligible.participant_id,
    fam: eligible.family as FiliereFamily,
    ver: eligible.access_code_version ?? 1,
  });

  await supabase
    .from('eligible_parrains')
    .update({ last_login_at: new Date().toISOString() })
    .eq('id', eligible.id);

  await logWhatsappActivity({
    actorType: 'PARRAIN',
    actorId: eligible.participant_id,
    action: 'WHATSAPP_TOKEN_CONSUMED',
    targetType: 'eligible_parrain',
    targetId: eligible.id,
    result: 'SUCCESS',
  });

  const targetUrl =
    camp?.form_link_active && camp?.form_token
      ? `${appUrl}/choisir?lien=${encodeURIComponent(camp.form_token)}`
      : `${appUrl}/choisir`;

  const response = NextResponse.redirect(targetUrl);
  response.cookies.set(PARRAIN_SESSION_COOKIE, sessionToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 4,
  });
  return response;
}
