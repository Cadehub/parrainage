import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { handleApiError } from '@/lib/errors';
import { createServiceSupabaseClient, fetchAllRows } from '@/lib/supabase/admin';
import { syncWhatsappConsentsFromOfficialData } from '@/lib/whatsapp-campaigns';

export const dynamic = 'force-dynamic';

const postSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('sync') }),
  z.object({
    action: z.literal('revoke'),
    participant_id: z.string().uuid(),
    reason: z.string().trim().max(250).optional(),
  }),
  z.object({
    action: z.literal('grant'),
    participant_id: z.string().uuid(),
    source: z.string().trim().min(2).max(120).optional(),
  }),
]);

export async function GET() {
  try {
    await requireAdmin('VIEWER');
    const supabase = createServiceSupabaseClient();
    type ConsentRow = {
      id: string;
      participant_id: string;
      phone_e164: string | null;
      status: string;
      consent_source: string;
      consented_at: string | null;
      revoked_at: string | null;
      revocation_reason: string | null;
      participant: {
        full_name: string | null;
        role: string;
        filiere: string | null;
      } | null;
    };
    const rows = await fetchAllRows<ConsentRow>((from, to) =>
      supabase
        .from('whatsapp_consents')
        .select(
          'id, participant_id, phone_e164, status, consent_source, consented_at, revoked_at, revocation_reason, participant:participants!whatsapp_consents_participant_id_fkey(full_name, role, filiere)'
        )
        .order('updated_at', { ascending: false })
        .range(from, to)
        .returns<ConsentRow[]>()
    );

    const summary = {
      total: rows.length,
      granted: rows.filter((r) => r.status === 'GRANTED').length,
      revoked: rows.filter((r) => r.status === 'REVOKED').length,
      missing: rows.filter((r) => r.status === 'MISSING').length,
      unverified: rows.filter((r) => r.status === 'UNVERIFIED').length,
    };

    return NextResponse.json({ summary, items: rows });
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

    if (parsed.action === 'sync') {
      const result = await syncWhatsappConsentsFromOfficialData(admin.id);
      return NextResponse.json({ result });
    }

    const nowIso = new Date().toISOString();
    if (parsed.action === 'revoke') {
      await supabase
        .from('whatsapp_consents')
        .update({
          status: 'REVOKED',
          revoked_at: nowIso,
          revocation_reason: parsed.reason ?? 'Révocation administrative',
          updated_at: nowIso,
        })
        .eq('participant_id', parsed.participant_id);
      return NextResponse.json({ ok: true });
    }

    if (parsed.action === 'grant') {
      await supabase
        .from('whatsapp_consents')
        .update({
          status: 'GRANTED',
          consent_source: parsed.source ?? 'ADMIN_VERIFIED',
          consented_at: nowIso,
          revoked_at: null,
          revocation_reason: null,
          updated_at: nowIso,
        })
        .eq('participant_id', parsed.participant_id);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
