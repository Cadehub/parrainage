/**
 * Procédure sécurisée de création du premier administrateur (SUPER_ADMIN).
 * Usage :
 *   1. Configurez NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 *      INITIAL_ADMIN_EMAIL, INITIAL_ADMIN_PASSWORD, INITIAL_ADMIN_FULL_NAME
 *   2. Exécutez : npm run admin:seed
 *   3. Supprimez les variables INITIAL_ADMIN_* de votre environnement.
 */
import { createClient } from '@supabase/supabase-js';

async function main() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const email = process.env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.INITIAL_ADMIN_PASSWORD;
  const fullName = process.env.INITIAL_ADMIN_FULL_NAME?.trim();

  if (!supabaseUrl || !serviceKey) {
    console.error('Erreur : NEXT_PUBLIC_SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont requis.');
    process.exit(1);
  }

  if (!email || !password || !fullName) {
    console.error(
      'Erreur : INITIAL_ADMIN_EMAIL, INITIAL_ADMIN_PASSWORD et INITIAL_ADMIN_FULL_NAME sont requis.'
    );
    process.exit(1);
  }

  if (password.length < 8) {
    console.error('Erreur : le mot de passe administrateur doit contenir au moins 8 caractères.');
    process.exit(1);
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Vérifie s'il existe déjà un admin avec cet email
  const { data: existingProfile } = await supabase
    .from('admin_profiles')
    .select('id, email, role')
    .eq('email', email)
    .maybeSingle();

  if (existingProfile) {
    console.log(`Un profil administrateur existe déjà pour ${email} (rôle: ${existingProfile.role}).`);
    process.exit(0);
  }

  const { data: authData, error: authError } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });

  if (authError || !authData.user) {
    console.error('Erreur création utilisateur Auth :', authError?.message ?? 'Inconnue');
    process.exit(1);
  }

  const { data: profile, error: profileError } = await supabase
    .from('admin_profiles')
    .insert({
      user_id: authData.user.id,
      full_name: fullName,
      email,
      role: 'SUPER_ADMIN',
      is_active: true,
    })
    .select()
    .single();

  if (profileError) {
    // Rollback auth user on failure
    await supabase.auth.admin.deleteUser(authData.user.id);
    console.error('Erreur création admin_profiles :', profileError.message);
    process.exit(1);
  }

  await supabase.from('audit_logs').insert({
    admin_id: profile.id,
    action: 'INITIAL_SUPER_ADMIN_CREATED',
    entity_type: 'admin_profile',
    entity_id: profile.id,
    new_values: { email, full_name: fullName, role: 'SUPER_ADMIN' },
  });

  console.log(`Administrateur SUPER_ADMIN créé avec succès : ${email} (id: ${profile.id})`);
  console.log('Pensez à retirer INITIAL_ADMIN_* de votre fichier .env.local.');
}

main().catch((err) => {
  console.error('Erreur inattendue :', err);
  process.exit(1);
});
