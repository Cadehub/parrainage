import { describe, expect, it, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as searchPost } from '@/app/api/public/search/route';
import { GET as profileGet } from '@/app/api/public/profile/route';
import { POST as attestationPost } from '@/app/api/public/attestation/route';
import { GET as adminDashboardGet } from '@/app/api/admin/dashboard/route';
import { GET as adminAttestationPreviewGet } from '@/app/api/admin/attestation/preview/route';
import { POST as adminParticipantsPost } from '@/app/api/admin/participants/route';
import { POST as adminReassignPost } from '@/app/api/admin/assignments/reassign/route';
import { resetRateLimitsForTest } from '@/lib/rate-limit';
import { createAccessToken } from '@/lib/tokens';

describe('Intégration des routes API (Sécurité, Permissions & Validation)', () => {
  beforeEach(() => {
    resetRateLimitsForTest();
  });

  it('refuse l accès non authentifié aux endpoints administrateur (401)', async () => {
    const dashRes = await adminDashboardGet();
    expect(dashRes.status).toBe(401);

    const previewRes = await adminAttestationPreviewGet(
      new NextRequest('http://localhost:3000/api/admin/attestation/preview')
    );
    expect(previewRes.status).toBe(401);

    const createReq = new NextRequest('http://localhost:3000/api/admin/participants', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: 'Tentative Publique',
        phone: '690000000',
        role: 'FILLEUL',
        filiere: 'GL',
        niveau: 'Niv 1',
      }),
    });
    const createRes = await adminParticipantsPost(createReq);
    expect(createRes.status).toBe(401);

    const reassignReq = new NextRequest('http://localhost:3000/api/admin/assignments/reassign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filleul_id: '11111111-1111-4111-8111-111111111111',
        parrain_id: '22222222-2222-4222-8222-222222222222',
      }),
    });
    const reassignRes = await adminReassignPost(reassignReq);
    expect(reassignRes.status).toBe(401);
  });

  it('bloque l accès profil avec un identifiant brut ou falsifié (403)', async () => {
    const req = new NextRequest(
      'http://localhost:3000/api/public/profile?token=11111111-1111-4111-8111-111111111111&role=FILLEUL'
    );
    const res = await profileGet(req);
    expect(res.status).toBe(403);
  });

  it('interdit strictement à un jeton PARRAIN de télécharger une attestation (403)', async () => {
    const parrainToken = createAccessToken({
      pid: '22222222-2222-4222-8222-222222222222',
      role: 'PARRAIN',
      verifiedByPhone: true,
    });
    const req = new NextRequest('http://localhost:3000/api/public/attestation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: parrainToken, locale: 'FR' }),
    });
    const res = await attestationPost(req);
    expect(res.status).toBe(403);
  });

  it('autorise un jeton FILLEUL issu d une recherche par nom à accéder directement à la génération PDF (sans ressaisie)', async () => {
    const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    try {
      const nameOnlyToken = createAccessToken({
        pid: '11111111-1111-4111-8111-111111111111',
        role: 'FILLEUL',
        verifiedByPhone: false,
      });
      const req = new NextRequest('http://localhost:3000/api/public/attestation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: nameOnlyToken, locale: 'FR' }),
      });
      const res = await attestationPost(req);
      // Le jeton passe le contrôle d'accès sans demander de ressaisie téléphone et atteint le client DB (503 en test isolé sans DB)
      expect(res.status).toBe(503);
      const json = await res.json();
      expect(json.error?.code).toBe('SUPABASE_NOT_CONFIGURED');
    } finally {
      if (prevUrl !== undefined) process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
      if (prevService !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
    }
  });

  it('renvoie 400 (et non 500) pour un corps JSON malformé', async () => {
    const req = new NextRequest('http://localhost:3000/api/public/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    const res = await searchPost(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error?.code).toBe('INVALID_JSON');
  });

  it('renvoie un état honnête not_configured sur /api/public/search sans inventer de données', async () => {
    const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    try {
      const req = new NextRequest('http://localhost:3000/api/public/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'FILLEUL', mode: 'name', query: 'Kamga' }),
      });
      const res = await searchPost(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.status).toBe('not_configured');
      expect(json.candidates).toEqual([]);
    } finally {
      if (prevUrl !== undefined) process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
      if (prevService !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
    }
  });

  it('rejette les requêtes de recherche trop courtes avec 400', async () => {
    const req = new NextRequest('http://localhost:3000/api/public/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'FILLEUL', mode: 'name', query: 'a' }),
    });
    const res = await searchPost(req);
    expect(res.status).toBe(400);
  });
});
