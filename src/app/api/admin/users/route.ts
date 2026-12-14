import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

const createEditorSchema = z.object({
  full_name: z.string().trim().min(2, 'Nom complet requis (min 2 caractères).').max(120),
  email: z.string().trim().email('Adresse email invalide.').toLowerCase(),
  password: z
    .string()
    .min(8, 'Le mot de passe doit contenir au moins 8 caractères.')
    .max(128),
});

const toggleEditorSchema = z.object({
  admin_profile_id: z.string().uuid(),
  is_active: z.boolean(),
});

export async function GET() {
  try {
    await requireAdmin('ADMIN');
    const supabase = createServiceSupabaseClient();

    const { data, error } = await supabase
      .from('admin_profiles')
      .select('id, full_name, email, role, is_active, created_at')
      .order('created_at', { ascending: false });

    if (error) {
      throw new AppError('Impossible de charger les administrateurs.', 500, 'DB_ERROR');
    }

    return NextResponse.json({ users: data ?? [] });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin('ADMIN');
    const body = await request.json();
    const { full_name, email, password } = createEditorSchema.parse(body);

    const supabase = createServiceSupabaseClient();

    const { data: existing } = await supabase
      .from('admin_profiles')
      .select('id')
      .eq('email', email)
      .maybeSingle();

    if (existing) {
      throw new AppError('Un compte administrateur existe déjà avec cet email.', 409, 'EMAIL_EXISTS');
    }

    const { data: createdAuth, error: authErr } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name },
    });

    if (authErr || !createdAuth.user) {
      throw new AppError(
        authErr?.message || 'Impossible de créer le compte utilisateur.',
        400,
        'AUTH_CREATE_FAILED'
      );
    }

    const { data: profile, error: profErr } = await supabase
      .from('admin_profiles')
      .insert({
        user_id: createdAuth.user.id,
        full_name,
        email,
        role: 'EDITOR',
        is_active: true,
      })
      .select('id, full_name, email, role, is_active, created_at')
      .single();

    if (profErr || !profile) {
      await supabase.auth.admin.deleteUser(createdAuth.user.id).catch(() => {});
      throw new AppError(
        profErr?.message || 'Impossible d’enregistrer le profil administrateur.',
        500,
        'DB_ERROR'
      );
    }

    await supabase.from('audit_logs').insert({
      admin_id: admin.id,
      action: 'ADMIN_EDITOR_CREATED',
      entity_type: 'admin_profile',
      entity_id: profile.id,
      new_values: { full_name, email, role: 'EDITOR' },
    });

    return NextResponse.json({ user: profile }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const admin = await requireAdmin('ADMIN');
    const body = await request.json();
    const { admin_profile_id, is_active } = toggleEditorSchema.parse(body);

    if (admin_profile_id === admin.id) {
      throw new AppError('Vous ne pouvez pas désactiver votre propre compte.', 400, 'SELF_UPDATE');
    }

    const supabase = createServiceSupabaseClient();
    const { data: target } = await supabase
      .from('admin_profiles')
      .select('id, role, email')
      .eq('id', admin_profile_id)
      .maybeSingle();

    if (!target) {
      throw new AppError('Compte introuvable.', 404, 'NOT_FOUND');
    }
    if (target.role === 'SUPER_ADMIN') {
      throw new AppError('Impossible de modifier un Super Administrateur.', 403, 'FORBIDDEN');
    }

    const { data: updated, error } = await supabase
      .from('admin_profiles')
      .update({ is_active })
      .eq('id', admin_profile_id)
      .select('id, full_name, email, role, is_active, created_at')
      .single();

    if (error) {
      throw new AppError('Mise à jour impossible.', 500, 'DB_ERROR');
    }

    await supabase.from('audit_logs').insert({
      admin_id: admin.id,
      action: is_active ? 'ADMIN_USER_ENABLED' : 'ADMIN_USER_DISABLED',
      entity_type: 'admin_profile',
      entity_id: admin_profile_id,
      new_values: { email: target.email, is_active },
    });

    return NextResponse.json({ user: updated });
  } catch (error) {
    return handleApiError(error);
  }
}
