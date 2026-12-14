import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Retourne true uniquement si la dernière campagne existe et est officiellement FINALISÉE.
 * Tant que la campagne n'est pas validée/finalisée par l'administration, aucune attribution
 * ne doit être affichée sur le site public.
 */
export async function isPublicAttributionPublished(supabase: SupabaseClient): Promise<boolean> {
  const { data, error } = await supabase
    .from('selection_campaigns')
    .select('id, status')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !data) return false;
  return data.status === 'FINALIZED';
}
