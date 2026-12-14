import crypto from 'crypto';

/**
 * Génère le segment URL haché (HMAC-SHA256) pour l'accès administrateur.
 * Calculé uniquement côté serveur : jamais exposé dans le bundle client public.
 */
export function getAdminPortalHash(): string {
  const custom = process.env.ADMIN_PORTAL_HASH?.trim();
  if (custom && /^[a-zA-Z0-9_-]{8,64}$/.test(custom)) {
    return custom;
  }
  const secret =
    process.env.ATTESTATION_SIGNING_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    'iut-gi-parrainage-admin-portal';
  return crypto
    .createHmac('sha256', secret)
    .update('parrainage-iut-admin-connect-v1')
    .digest('hex')
    .slice(0, 24);
}
