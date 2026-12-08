import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppError } from '@/lib/errors';
import { isSupabaseServiceConfigured } from '@/lib/supabase/config';

export const SUPABASE_PAGE_SIZE = 1000;

export interface PaginatedQueryResult<T> {
  data: T[] | null;
  error: { message: string; code?: string } | null;
}

/**
 * Client Supabase utilisant la clé service_role.
 * STRICTEMENT réservé aux routes API et services serveur.
 * Ne JAMAIS importer dans un composant 'use client'.
 */
export function createServiceSupabaseClient(): SupabaseClient {
  if (typeof window !== 'undefined') {
    throw new Error('Interdiction absolue d’utiliser le client service_role côté navigateur.');
  }

  if (!isSupabaseServiceConfigured()) {
    throw new AppError(
      'Base de données Supabase non configurée. Veuillez renseigner les variables d’environnement.',
      503,
      'SUPABASE_NOT_CONFIGURED'
    );
  }

  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    }
  );
}

/**
 * Lit l'intégralité des résultats d'une requête PostgREST par tranches de 1 000 lignes
 * via `.range(from, to)` pour ne jamais subir silencieusement la troncature par défaut
 * de PostgREST (1 000 lignes). Lève une `AppError` dès la moindre erreur SQL.
 */
export async function fetchAllRows<T>(
  fetchPage: (from: number, to: number) => PromiseLike<PaginatedQueryResult<T>>,
  options?: {
    pageSize?: number;
    errorMessage?: string;
    maxPages?: number;
  }
): Promise<T[]> {
  const pageSize = Math.max(1, options?.pageSize ?? SUPABASE_PAGE_SIZE);
  const maxPages = Math.max(1, options?.maxPages ?? 200);
  const errorMessage = options?.errorMessage ?? 'Erreur lors de la lecture en base de données.';

  const rows: T[] = [];
  let page = 0;

  while (page < maxPages) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const { data, error } = await fetchPage(from, to);

    if (error) {
      throw new AppError(errorMessage, 500, 'DB_ERROR');
    }

    const batch = data ?? [];
    rows.push(...batch);

    if (batch.length < pageSize) {
      return rows;
    }

    page++;
  }

  throw new AppError(
    `${errorMessage} (limite de pagination atteinte : plus de ${maxPages * pageSize} lignes).`,
    500,
    'DB_PAGINATION_LIMIT'
  );
}
