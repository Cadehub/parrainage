import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { generatePersonalAccessCode, hashAccessCode } from '@/lib/parrain-auth';
import { createServiceSupabaseClient, fetchAllRows } from '@/lib/supabase/admin';
import { adminAccessCodeSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin('ADMIN');
    const body = await request.json();
    const parsed = adminAccessCodeSchema.parse(body);
    const supabase = createServiceSupabaseClient();

    if (parsed.action === 'revoke') {
      if (!parsed.eligible_parrain_id) {
        throw new AppError('eligible_parrain_id requis.', 400, 'BAD_REQUEST');
      }
      const { error } = await supabase.rpc('admin_set_access_code', {
        p_eligible: parsed.eligible_parrain_id,
        p_hash: null,
        p_admin: admin.id,
      });
      if (error) throw new AppError(error.message, 400, 'REVOKE_CODE_FAILED');
      return NextResponse.json({ revoked: true });
    }

    if (parsed.action === 'generate') {
      if (!parsed.eligible_parrain_id) {
        throw new AppError('eligible_parrain_id requis.', 400, 'BAD_REQUEST');
      }
      const plainCode = generatePersonalAccessCode();
      const hash = hashAccessCode(plainCode);
      const { data, error } = await supabase.rpc('admin_set_access_code', {
        p_eligible: parsed.eligible_parrain_id,
        p_hash: hash,
        p_admin: admin.id,
      });
      if (error) throw new AppError(error.message, 400, 'GEN_CODE_FAILED');

      // Le code en clair est retourné UNE SEULE FOIS à l'administrateur pour distribution
      return NextResponse.json({
        eligible_parrain_id: parsed.eligible_parrain_id,
        access_code: plainCode,
        version: (data as { version?: number } | null)?.version ?? 1,
      });
    }

    // generate_missing : génère un code pour tous les parrains actifs sans code
    const missing = await fetchAllRows<{
      id: string;
      family: string;
      participant: { full_name: string | null; phone: string | null; phone_raw: string | null } | null;
    }>((from, to) =>
      supabase
        .from('eligible_parrains')
        .select(
          'id, family, participant:participants!eligible_parrains_participant_id_fkey(full_name, phone, phone_raw)'
        )
        .eq('campaign_id', parsed.campaign_id)
        .eq('status', 'ACTIVE')
        .is('access_code_hash', null)
        .range(from, to)
        .returns<
          Array<{
            id: string;
            family: string;
            participant: { full_name: string | null; phone: string | null; phone_raw: string | null } | null;
          }>
        >()
    );

    const generated: Array<{
      eligible_parrain_id: string;
      full_name: string | null;
      phone: string | null;
      family: string;
      access_code: string;
    }> = [];

    for (const row of missing) {
      const plainCode = generatePersonalAccessCode();
      const hash = hashAccessCode(plainCode);
      const { error } = await supabase.rpc('admin_set_access_code', {
        p_eligible: row.id,
        p_hash: hash,
        p_admin: admin.id,
      });
      if (error) throw new AppError(error.message, 400, 'GEN_CODE_FAILED');
      generated.push({
        eligible_parrain_id: row.id,
        full_name: row.participant?.full_name ?? null,
        phone: row.participant?.phone ?? row.participant?.phone_raw ?? null,
        family: row.family,
        access_code: plainCode,
      });
    }

    return NextResponse.json({
      count: generated.length,
      generated,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
