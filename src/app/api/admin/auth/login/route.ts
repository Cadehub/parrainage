import { NextRequest, NextResponse } from 'next/server';
import type { AdminProfile } from '@/types/database';
import { AppError, handleApiError } from '@/lib/errors';
import { checkRateLimit, getClientIpFromHeaders, RATE_LIMITS } from '@/lib/rate-limit';
import { isSupabaseServiceConfigured } from '@/lib/supabase/config';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { adminLoginSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const ip = getClientIpFromHeaders(request.headers);
    const rate = checkRateLimit(`admin_login:${ip}`, RATE_LIMITS.ADMIN_LOGIN);
    if (!rate.allowed) {
      throw new AppError(
        `Trop de tentatives de connexion. Réessayez dans ${rate.retryAfterSeconds} secondes.`,
        429,
        'RATE_LIMITED'
      );
    }

    if (!isSupabaseServiceConfigured()) {
      throw new AppError(
        'Supabase n’est pas configuré dans .env.local.',
        503,
        'SUPABASE_NOT_CONFIGURED'
      );
    }

    const body = await request.json();
    const { email, password } = adminLoginSchema.parse(body);

    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.toLowerCase(),
      password,
    });

    if (error || !data.user) {
      throw new AppError('Identifiants invalides.', 401, 'INVALID_CREDENTIALS');
    }

    // Vérifie que l'utilisateur connecté possède bien un profil administrateur actif
    const serviceClient = createServiceSupabaseClient();
    const { data: adminProfile } = await serviceClient
      .from('admin_profiles')
      .select('*')
      .eq('user_id', data.user.id)
      .eq('is_active', true)
      .maybeSingle<AdminProfile>();

    if (!adminProfile) {
      await supabase.auth.signOut();
      throw new AppError(
        'Ce compte ne dispose pas des droits administrateur actifs.',
        403,
        'NOT_AN_ADMIN'
      );
    }

    await serviceClient.from('audit_logs').insert({
      admin_id: adminProfile.id,
      action: 'ADMIN_LOGIN',
      entity_type: 'admin_profile',
      entity_id: adminProfile.id,
      metadata: { ip },
    });

    return NextResponse.json({
      admin: {
        id: adminProfile.id,
        full_name: adminProfile.full_name,
        email: adminProfile.email,
        role: adminProfile.role,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
