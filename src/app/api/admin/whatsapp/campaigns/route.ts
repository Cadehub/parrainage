import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { logWhatsappActivity } from '@/lib/gowa';
import { createServiceSupabaseClient, fetchAllRows } from '@/lib/supabase/admin';
import {
  createAndScheduleGeneralAnnouncementCampaign,
  createAndScheduleWhatsappCampaign,
  doualaLocalToUtcIso,
  processWhatsappQueueBatch,
  verifyCampaignReadinessForWhatsapp,
  verifyGeneralAnnouncementReadiness,
} from '@/lib/whatsapp-campaigns';

export const dynamic = 'force-dynamic';

const campaignModeSchema = z.enum(['OFFICIAL_RESULTS', 'GENERAL_ANNOUNCEMENT']).default('OFFICIAL_RESULTS');

const postSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('check_readiness'),
    selection_campaign_id: z.string().uuid(),
    include_filleuls: z.boolean().default(true),
    include_parrains: z.boolean().default(true),
    campaign_mode: campaignModeSchema,
  }),
  z.object({
    action: z.literal('schedule'),
    selection_campaign_id: z.string().uuid(),
    name: z.string().trim().min(3).max(150),
    include_filleuls: z.boolean().default(true),
    include_parrains: z.boolean().default(true),
    date_douala: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    time_douala: z.string().regex(/^\d{2}:\d{2}$/),
    send_interval_ms: z.number().int().min(15000).max(60000).optional(),
    error_threshold: z.number().int().min(1).max(100).optional(),
    campaign_mode: campaignModeSchema,
    custom_fr_body: z.string().trim().max(2500).nullable().optional(),
    custom_en_body: z.string().trim().max(2500).nullable().optional(),
    custom_fr_button_why: z.string().trim().max(25).nullable().optional(),
    custom_en_button_why: z.string().trim().max(25).nullable().optional(),
    custom_fr_button_how: z.string().trim().max(25).nullable().optional(),
    custom_en_button_how: z.string().trim().max(25).nullable().optional(),
  }),
  z.object({
    action: z.literal('pause'),
    campaign_id: z.string().uuid(),
    reason: z.string().trim().max(250).optional(),
  }),
  z.object({
    action: z.literal('resume'),
    campaign_id: z.string().uuid(),
  }),
  z.object({
    action: z.literal('cancel'),
    campaign_id: z.string().uuid(),
  }),
  z.object({
    action: z.literal('emergency_stop'),
    campaign_id: z.string().uuid().optional(),
  }),
  z.object({
    action: z.literal('run_worker_step'),
    campaign_id: z.string().uuid().optional(),
  }),
]);

export async function GET() {
  try {
    await requireAdmin('VIEWER');
    const supabase = createServiceSupabaseClient();

    const [
      { data: campaigns },
      { data: selectionCampaigns },
      queueRows,
      { data: activityLogs },
      { data: consents },
      parrainAccess,
      filleuls,
    ] = await Promise.all([
      supabase.from('whatsapp_campaigns').select('*').order('created_at', { ascending: false }),
      supabase
        .from('selection_campaigns')
        .select('id, name, status, academic_year')
        .order('created_at', { ascending: false }),
      fetchAllRows<{
        whatsapp_campaign_id: string;
        status: string;
      }>((from, to) =>
        supabase
          .from('whatsapp_message_queue')
          .select('whatsapp_campaign_id, status')
          .range(from, to)
      ),
      supabase
        .from('whatsapp_activity_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(80),
      supabase.from('whatsapp_consents').select('status'),
      fetchAllRows<{ authorized: boolean; phone_status: string }>((from, to) =>
        supabase
          .from('sponsor_whatsapp_access')
          .select('authorized, phone_status')
          .range(from, to)
      ),
      fetchAllRows<{ phone: string | null; phone_raw: string | null }>((from, to) =>
        supabase
          .from('participants')
          .select('phone, phone_raw')
          .eq('role', 'FILLEUL')
          .range(from, to)
      ),
    ]);

    const queueStatsByCampaign: Record<
      string,
      {
        total: number;
        pending: number;
        processing: number;
        submitted: number;
        delivered: number;
        read: number;
        failed: number;
        unknown: number;
        cancelled: number;
      }
    > = {};

    for (const q of queueRows) {
      if (!queueStatsByCampaign[q.whatsapp_campaign_id]) {
        queueStatsByCampaign[q.whatsapp_campaign_id] = {
          total: 0,
          pending: 0,
          processing: 0,
          submitted: 0,
          delivered: 0,
          read: 0,
          failed: 0,
          unknown: 0,
          cancelled: 0,
        };
      }
      const bucket = queueStatsByCampaign[q.whatsapp_campaign_id];
      if (bucket) {
        bucket.total += 1;
        const statusKey = q.status as keyof typeof bucket;
        if (statusKey in bucket) {
          bucket[statusKey] += 1;
        }
      }
    }

    const dashboard = {
      parrains_eligible: parrainAccess.length,
      parrains_authorized: parrainAccess.filter((p) => p.authorized).length,
      parrains_valid_phone: parrainAccess.filter((p) => p.phone_status === 'VALID').length,
      filleuls_with_contact: filleuls.filter((f) => Boolean(f.phone || f.phone_raw)).length,
      consents_verified: (consents ?? []).filter((c) => c.status === 'GRANTED').length,
      campaigns_draft: (campaigns ?? []).filter((c) => c.status === 'DRAFT').length,
      campaigns_scheduled: (campaigns ?? []).filter((c) => c.status === 'SCHEDULED').length,
      campaigns_running: (campaigns ?? []).filter((c) => c.status === 'RUNNING').length,
      messages_submitted: queueRows.filter((q) =>
        ['submitted', 'delivered', 'read'].includes(q.status)
      ).length,
      messages_delivered: queueRows.filter((q) => ['delivered', 'read'].includes(q.status)).length,
      messages_read: queueRows.filter((q) => q.status === 'read').length,
      messages_failed: queueRows.filter((q) => q.status === 'failed').length,
      messages_unknown: queueRows.filter((q) => q.status === 'unknown').length,
    };

    return NextResponse.json({
      dashboard,
      campaigns: (campaigns ?? []).map((c) => ({
        ...c,
        queue_stats: queueStatsByCampaign[c.id] ?? {
          total: 0,
          pending: 0,
          processing: 0,
          submitted: 0,
          delivered: 0,
          read: 0,
          failed: 0,
          unknown: 0,
          cancelled: 0,
        },
      })),
      selection_campaigns: selectionCampaigns ?? [],
      activity_logs: activityLogs ?? [],
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin('ADMIN');
    const body = await request.json();
    const parsed = postSchema.parse(body);
    const supabase = createServiceSupabaseClient();

    if (parsed.action === 'check_readiness') {
      const readiness =
        parsed.campaign_mode === 'GENERAL_ANNOUNCEMENT'
          ? await verifyGeneralAnnouncementReadiness(
              parsed.include_filleuls,
              parsed.include_parrains
            )
          : await verifyCampaignReadinessForWhatsapp(
              parsed.selection_campaign_id,
              parsed.include_filleuls,
              parsed.include_parrains
            );
      return NextResponse.json({ readiness });
    }

    if (parsed.action === 'schedule') {
      const scheduledAtUtc = doualaLocalToUtcIso(parsed.date_douala, parsed.time_douala);
      const result =
        parsed.campaign_mode === 'GENERAL_ANNOUNCEMENT'
          ? await createAndScheduleGeneralAnnouncementCampaign({
              adminId: admin.id,
              selectionCampaignId: parsed.selection_campaign_id,
              name: parsed.name,
              includeFilleuls: parsed.include_filleuls,
              includeParrains: parsed.include_parrains,
              scheduledAtUtc,
              sendIntervalMs: parsed.send_interval_ms,
              errorThreshold: parsed.error_threshold,
              customFrBody: parsed.custom_fr_body,
              customEnBody: parsed.custom_en_body,
              customFrButtonWhy: parsed.custom_fr_button_why,
              customEnButtonWhy: parsed.custom_en_button_why,
              customFrButtonHow: parsed.custom_fr_button_how,
              customEnButtonHow: parsed.custom_en_button_how,
            })
          : await createAndScheduleWhatsappCampaign({
              adminId: admin.id,
              selectionCampaignId: parsed.selection_campaign_id,
              name: parsed.name,
              includeFilleuls: parsed.include_filleuls,
              includeParrains: parsed.include_parrains,
              scheduledAtUtc,
              sendIntervalMs: parsed.send_interval_ms,
              errorThreshold: parsed.error_threshold,
            });
      return NextResponse.json({ result });
    }

    const nowIso = new Date().toISOString();

    if (parsed.action === 'pause') {
      await supabase
        .from('whatsapp_campaigns')
        .update({
          status: 'PAUSED',
          paused_at: nowIso,
          pause_reason: parsed.reason ?? 'Mise en pause manuelle par l’administrateur',
          updated_at: nowIso,
        })
        .eq('id', parsed.campaign_id);

      await logWhatsappActivity({
        actorType: 'ADMIN',
        actorId: admin.id,
        action: 'WHATSAPP_CAMPAIGN_PAUSED',
        targetType: 'whatsapp_campaign',
        targetId: parsed.campaign_id,
      });
      return NextResponse.json({ ok: true });
    }

    if (parsed.action === 'resume') {
      await supabase
        .from('whatsapp_campaigns')
        .update({
          status: 'RUNNING',
          consecutive_errors: 0,
          pause_reason: null,
          updated_at: nowIso,
        })
        .eq('id', parsed.campaign_id);

      await logWhatsappActivity({
        actorType: 'ADMIN',
        actorId: admin.id,
        action: 'WHATSAPP_CAMPAIGN_RESUMED',
        targetType: 'whatsapp_campaign',
        targetId: parsed.campaign_id,
      });
      return NextResponse.json({ ok: true });
    }

    if (parsed.action === 'cancel') {
      await supabase
        .from('whatsapp_campaigns')
        .update({ status: 'CANCELLED', cancelled_at: nowIso, updated_at: nowIso })
        .eq('id', parsed.campaign_id);

      // Annuler uniquement les tâches en attente (ne jamais modifier les messages déjà transmis)
      await supabase
        .from('whatsapp_message_queue')
        .update({ status: 'cancelled', error_message: 'Campagne annulée', updated_at: nowIso })
        .eq('whatsapp_campaign_id', parsed.campaign_id)
        .eq('status', 'pending');

      await logWhatsappActivity({
        actorType: 'ADMIN',
        actorId: admin.id,
        action: 'WHATSAPP_CAMPAIGN_CANCELLED',
        targetType: 'whatsapp_campaign',
        targetId: parsed.campaign_id,
      });
      return NextResponse.json({ ok: true });
    }

    if (parsed.action === 'emergency_stop') {
      let query = supabase
        .from('whatsapp_campaigns')
        .update({
          status: 'PAUSED',
          paused_at: nowIso,
          pause_reason: 'ARRÊT D’URGENCE déclenché par l’administrateur',
          updated_at: nowIso,
        })
        .in('status', ['SCHEDULED', 'RUNNING']);

      if (parsed.campaign_id) {
        query = query.eq('id', parsed.campaign_id);
      }
      await query;

      await logWhatsappActivity({
        actorType: 'ADMIN',
        actorId: admin.id,
        action: 'WHATSAPP_EMERGENCY_STOP',
        targetType: 'whatsapp_campaign',
        targetId: parsed.campaign_id ?? 'ALL',
      });
      return NextResponse.json({ ok: true });
    }

    if (parsed.action === 'run_worker_step') {
      const result = await processWhatsappQueueBatch({
        campaignId: parsed.campaign_id ?? null,
        maxItems: 1,
      });
      return NextResponse.json({ result });
    }

    throw new AppError('Action non reconnue.', 400, 'INVALID_ACTION');
  } catch (error) {
    return handleApiError(error);
  }
}
