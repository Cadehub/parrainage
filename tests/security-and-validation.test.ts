import fs from 'fs';
import path from 'path';
import { describe, expect, it, beforeEach } from 'vitest';
import { createAccessToken, verifyAccessToken } from '@/lib/tokens';
import { checkRateLimit, resetRateLimitsForTest } from '@/lib/rate-limit';
import { hasMinimumAdminRole } from '@/lib/auth';
import { safeDecodeURIComponent, sanitizeAdminRedirect } from '@/lib/utils';
import {
  bulkAssignSchema,
  participantCreateSchema,
  participantUpdateSchema,
  reassignSchema,
  safeLogoPathSchema,
} from '@/lib/validation';

describe('Sécurité des jetons signés & anti-énumération', () => {
  it('signe et vérifie un jeton FILLEUL valide', () => {
    const token = createAccessToken({
      pid: '11111111-1111-4111-8111-111111111111',
      role: 'FILLEUL',
      verifiedByPhone: true,
    });
    const decoded = verifyAccessToken(token, 'FILLEUL');
    expect(decoded).not.toBeNull();
    expect(decoded?.pid).toBe('11111111-1111-4111-8111-111111111111');
    expect(decoded?.role).toBe('FILLEUL');
  });

  it('empêche un jeton PARRAIN d être utilisé sur une route FILLEUL / attestation', () => {
    const parrainToken = createAccessToken({
      pid: '22222222-2222-4222-8222-222222222222',
      role: 'PARRAIN',
    });
    expect(verifyAccessToken(parrainToken, 'FILLEUL')).toBeNull();
    expect(verifyAccessToken(parrainToken, 'PARRAIN')).not.toBeNull();
  });

  it('rejette les jetons falsifiés, bruts (UUID direct) ou expirés', () => {
    const token = createAccessToken(
      { pid: '11111111-1111-4111-8111-111111111111', role: 'FILLEUL' },
      60
    );
    const tampered = `${token.slice(0, -4)}AAAA`;
    expect(verifyAccessToken(tampered, 'FILLEUL')).toBeNull();
    expect(verifyAccessToken('11111111-1111-4111-8111-111111111111', 'FILLEUL')).toBeNull();

    const expired = createAccessToken(
      { pid: '11111111-1111-4111-8111-111111111111', role: 'FILLEUL' },
      -10
    );
    expect(verifyAccessToken(expired, 'FILLEUL')).toBeNull();
  });
});

describe('Rate limiting public & login admin', () => {
  beforeEach(() => {
    resetRateLimitsForTest();
  });

  it('bloque les requêtes au-delà du seuil et débloque après la fenêtre', () => {
    const cfg = { limit: 3, windowMs: 10_000 };
    const t0 = 1_000_000;
    expect(checkRateLimit('ip:1', cfg, t0).allowed).toBe(true);
    expect(checkRateLimit('ip:1', cfg, t0 + 100).allowed).toBe(true);
    expect(checkRateLimit('ip:1', cfg, t0 + 200).allowed).toBe(true);

    const blocked = checkRateLimit('ip:1', cfg, t0 + 300);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    // Après expiration de la fenêtre
    expect(checkRateLimit('ip:1', cfg, t0 + 11_000).allowed).toBe(true);
  });
});

describe('Permissions administrateur & validation des contraintes', () => {
  it('respecte la hiérarchie des rôles administratifs', () => {
    expect(hasMinimumAdminRole('SUPER_ADMIN', 'ADMIN')).toBe(true);
    expect(hasMinimumAdminRole('ADMIN', 'EDITOR')).toBe(true);
    expect(hasMinimumAdminRole('EDITOR', 'ADMIN')).toBe(false);
    expect(hasMinimumAdminRole('VIEWER', 'EDITOR')).toBe(false);
  });

  it('valide la création et la modification d un participant', () => {
    const ok = participantCreateSchema.safeParse({
      full_name: 'Test Technique Filleul',
      phone: '690 11 22 33',
      role: 'FILLEUL',
      filiere: 'GL',
      niveau: 'Niveau 1',
      langue: 'FR',
    });
    expect(ok.success).toBe(true);

    const badPhone = participantUpdateSchema.safeParse({ phone: 'abc' });
    expect(badPhone.success).toBe(false);

    const emptyUpdate = participantUpdateSchema.safeParse({});
    expect(emptyUpdate.success).toBe(false);
  });

  it('interdit l auto-attribution et autorise l attribution multiple vers un même parrain', () => {
    const id1 = '11111111-1111-4111-8111-111111111111';
    const id2 = '22222222-2222-4222-8222-222222222222';
    const id3 = '33333333-3333-4333-8333-333333333333';

    expect(reassignSchema.safeParse({ filleul_id: id1, parrain_id: id1 }).success).toBe(false);
    expect(reassignSchema.safeParse({ filleul_id: id1, parrain_id: id2 }).success).toBe(true);

    // Attribution multiple (id1 & id2 -> parrain id3)
    expect(
      bulkAssignSchema.safeParse({
        filleul_ids: [id1, id2],
        parrain_id: id3,
        overwrite_existing: false,
      }).success
    ).toBe(true);

    // Interdit si le parrain figure dans la sélection des filleuls
    expect(
      bulkAssignSchema.safeParse({
        filleul_ids: [id1, id3],
        parrain_id: id3,
      }).success
    ).toBe(false);
  });

  it('prévient les redirections ouvertes, encodages URL cassés et chemins de logo non sûrs', () => {
    expect(sanitizeAdminRedirect('/admin/participants')).toBe('/admin/participants');
    expect(sanitizeAdminRedirect('https://evil.example/phish')).toBe('/admin/dashboard');
    expect(sanitizeAdminRedirect('//evil.example')).toBe('/admin/dashboard');
    expect(sanitizeAdminRedirect('/recherche')).toBe('/admin/dashboard');
    expect(safeDecodeURIComponent('%E0%A4%A')).toBe('%E0%A4%A');

    expect(safeLogoPathSchema.safeParse('/images/logo_iut.png').success).toBe(true);
    expect(safeLogoPathSchema.safeParse('/images/../../.env').success).toBe(false);
    expect(safeLogoPathSchema.safeParse('javascript:alert(1)').success).toBe(false);
  });

  it('verrouille les RPC SECURITY DEFINER et évite toute récursion RLS dans 002_rls_and_rpcs.sql', () => {
    const sql = fs.readFileSync(
      path.join(process.cwd(), 'supabase', 'migrations', '002_rls_and_rpcs.sql'),
      'utf8'
    );
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.is_super_admin()');
    expect(sql).toContain(
      'REVOKE ALL ON FUNCTION public.admin_reassign_filleul(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;'
    );
    expect(sql).toContain(
      'REVOKE ALL ON FUNCTION public.admin_revoke_assignment(UUID, UUID) FROM PUBLIC, anon, authenticated;'
    );
    expect(sql).toContain(
      'REVOKE ALL ON FUNCTION public.admin_bulk_assign_filleuls(UUID[], UUID, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;'
    );
    // Aucune politique admin_profiles ne doit faire de SELECT direct récursif sur public.admin_profiles
    expect(sql).not.toMatch(/CREATE POLICY admin_profiles_[\s\S]*?FROM public\.admin_profiles/i);
  });
});
