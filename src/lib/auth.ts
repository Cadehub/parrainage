import type { AdminProfile, AdminRole } from '@/types/database';
import { AppError } from '@/lib/errors';
import { isSupabasePublicConfigured } from '@/lib/supabase/config';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';

const ROLE_WEIGHT: Record<AdminRole, number> = {
  VIEWER: 1,
  EDITOR: 2,
  ADMIN: 3,
  SUPER_ADMIN: 4,
};

export function hasMinimumAdminRole(role: AdminRole, minimum: AdminRole): boolean {
  return ROLE_WEIGHT[role] >= ROLE_WEIGHT[minimum];
}

/**
 * Vérifie côté serveur la session Supabase Auth ET l'existence d'un profil administrateur actif.
 * Ne s'appuie jamais sur une simple vérification côté client.
 */
export async function getCurrentAdmin(): Promise<AdminProfile | null> {
  if (!isSupabasePublicConfigured()) {
    return null;
  }

  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user) return null;

    const serviceClient = createServiceSupabaseClient();
    const { data: profile, error: profileError } = await serviceClient
      .from('admin_profiles')
      .select('*')
      .eq('user_id', user.id)
      .eq('is_active', true)
      .maybeSingle<AdminProfile>();

    if (profileError || !profile) return null;
    return profile;
  } catch {
    return null;
  }
}

export async function requireAdmin(minimumRole: AdminRole = 'VIEWER'): Promise<AdminProfile> {
  const admin = await getCurrentAdmin();
  if (!admin) {
    throw new AppError(
      'Authentification administrateur requise.',
      401,
      'UNAUTHORIZED'
    );
  }

  if (!hasMinimumAdminRole(admin.role, minimumRole)) {
    throw new AppError(
      'Permissions insuffisantes pour effectuer cette opération.',
      403,
      'FORBIDDEN'
    );
  }

  return admin;
}
