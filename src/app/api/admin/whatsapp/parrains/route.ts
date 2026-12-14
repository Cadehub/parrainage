import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { logWhatsappActivity } from '@/lib/gowa';
import { authorizeAllOfficialParrains } from '@/lib/whatsapp-parrains';
import { createServiceSupabaseClient, fetchAllRows } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

const actionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('authorize_all'),
    campaign_id: z.string().uuid().optional(),
  }),
  z.object({
    action: z.literal('suspend'),
    eligible_parrain_id: z.string().uuid(),
    reason: z.string().trim().max(300).optional(),
  }),
  z.object({
    action: z.literal('reactivate'),
    eligible_parrain_id: z.string().uuid(),
  }),
  z.object({
    action: z.literal('mark_verified'),
    eligible_parrain_id: z.string().uuid(),
  }),
]);

export async function GET(request: NextRequest) {
  try {
    await requireAdmin('VIEWER');
    const supabase = createServiceSupabaseClient();
    let campaignId = request.nextUrl.searchParams.get('campaign_id');

    if (!campaignId) {
      const { data: camp } = await supabase
        .from('selection_campaigns')
        .select('id')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      campaignId = camp?.id ?? null;
    }

    if (!campaignId) {
      return NextResponse.json({ campaign_id: null, items: [], stats: null });
    }

    type SponsorAccessRow = {
      id: string;
      eligible_parrain_id: string;
      participant_id: string;
      phone_e164: string | null;
      phone_status: string;
      authorized: boolean;
      authorized_at: string | null;
      suspended_at: string | null;
      suspended_reason: string | null;
      needs_review: boolean;
      review_note: string | null;
      last_access_requested_at: string | null;
      access_request_count: number;
      participant: {
        full_name: string | null;
        filiere: string | null;
        niveau: string | null;
        phone: string | null;
        phone_raw: string | null;
      } | null;
    };
    const rows = await fetchAllRows<SponsorAccessRow>((from, to) =>
      supabase
        .from('sponsor_whatsapp_access')
        .select(
          'id, eligible_parrain_id, participant_id, phone_e164, phone_status, authorized, authorized_at, suspended_at, suspended_reason, needs_review, review_note, last_access_requested_at, access_request_count, participant:participants!sponsor_whatsapp_access_participant_id_fkey(full_name, filiere, niveau, phone, phone_raw)'
        )
        .eq('campaign_id', campaignId!)
        .order('updated_at', { ascending: false })
        .range(from, to)
        .returns<SponsorAccessRow[]>()
    );

    const stats = {
      total: rows.length,
      authorized: rows.filter((r) => r.authorized && !r.suspended_at).length,
      valid_phone: rows.filter((r) => r.phone_status === 'VALID').length,
      needs_review: rows.filter((r) => r.needs_review).length,
      suspended: rows.filter((r) => !r.authorized || Boolean(r.suspended_at)).length,
    };

    return NextResponse.json({ campaign_id: campaignId, items: rows, stats });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin('ADMIN');
    const body = await request.json();
    const parsed = actionSchema.parse(body);
    const supabase = createServiceSupabaseClient();

    if (parsed.action === 'authorize_all') {
      let campaignId = parsed.campaign_id;
      if (!campaignId) {
        const { data: camp } = await supabase
          .from('selection_campaigns')
          .select('id')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        campaignId = camp?.id;
      }
      if (!campaignId) {
        throw new AppError('Aucune campagne de sélection disponible.', 404, 'CAMPAIGN_NOT_FOUND');
      }
      const result = await authorizeAllOfficialParrains(campaignId, admin.id);
      return NextResponse.json({ result });
    }

    if (parsed.action === 'suspend') {
      const { error } = await supabase
        .from('sponsor_whatsapp_access')
        .update({
          authorized: false,
          suspended_at: new Date().toISOString(),
          suspended_reason: parsed.reason ?? 'Suspendu par l’administration',
          updated_at: new Date().toISOString(),
        })
        .eq('eligible_parrain_id', parsed.eligible_parrain_id);

      if (error) throw new AppError(error.message, 500, 'SUSPEND_FAILED');

      await logWhatsappActivity({
        actorType: 'ADMIN',
        actorId: admin.id,
        action: 'PARRAIN_WHATSAPP_SUSPENDED',
        targetType: 'eligible_parrain',
        targetId: parsed.eligible_parrain_id,
        metadata: { reason: parsed.reason ?? null },
      });
      return NextResponse.json({ ok: true });
    }

    if (parsed.action === 'reactivate') {
      const { error } = await supabase
        .from('sponsor_whatsapp_access')
        .update({
          authorized: true,
          suspended_at: null,
          suspended_reason: null,
          updated_at: new Date().toISOString(),
        })
        .eq('eligible_parrain_id', parsed.eligible_parrain_id);

      if (error) throw new AppError(error.message, 500, 'REACTIVATE_FAILED');

      await logWhatsappActivity({
        actorType: 'ADMIN',
        actorId: admin.id,
        action: 'PARRAIN_WHATSAPP_REACTIVATED',
        targetType: 'eligible_parrain',
        targetId: parsed.eligible_parrain_id,
      });
      return NextResponse.json({ ok: true });
    }

    if (parsed.action === 'mark_verified') {
      const { error } = await supabase
        .from('sponsor_whatsapp_access')
        .update({
          phone_status: 'VALID',
          needs_review: false,
          review_note: null,
          updated_at: new Date().toISOString(),
        })
        .eq('eligible_parrain_id', parsed.eligible_parrain_id);

      if (error) throw new AppError(error.message, 500, 'VERIFY_FAILED');

      await logWhatsappActivity({
        actorType: 'ADMIN',
        actorId: admin.id,
        action: 'PARRAIN_PHONE_VERIFIED',
        targetType: 'eligible_parrain',
        targetId: parsed.eligible_parrain_id,
      });
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
