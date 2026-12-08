import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { Participant } from '@/types/database';

const { requireAdminMock, createServiceSupabaseClientMock } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  createServiceSupabaseClientMock: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({
  requireAdmin: requireAdminMock,
}));

vi.mock('@/lib/supabase/admin', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/supabase/admin')>();
  return {
    ...actual,
    createServiceSupabaseClient: createServiceSupabaseClientMock,
  };
});

import { GET as adminAssignmentsGet } from '@/app/api/admin/assignments/route';
import { GET as adminExportCsvGet } from '@/app/api/admin/export/csv/route';

function makeParticipant(id: string, role: 'PARRAIN' | 'FILLEUL', idx: number): Participant {
  const num = String(690000000 + idx).padStart(9, '0');
  return {
    id,
    external_ref: `REF-${id}`,
    full_name: `${role === 'PARRAIN' ? 'Parrain' : 'Filleul'} ${idx}`,
    normalized_name: `${role === 'PARRAIN' ? 'parrain' : 'filleul'} ${idx}`,
    phone: `+237 ${num}`,
    normalized_phone: `+237${num}`,
    role,
    filiere: 'GL',
    niveau: role === 'PARRAIN' ? 'Niveau 2' : 'Niveau 1',
    langue: 'FR',
    sexe: 'M',
    formation: 'FI1',
    salle: null,
    notes: null,
    created_at: new Date(0).toISOString(),
    updated_at: new Date(0).toISOString(),
  };
}

describe('Pagination > 1 000 lignes sur /api/admin/assignments et /api/admin/export/csv', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireAdminMock.mockResolvedValue({
      id: 'admin-1',
      role: 'SUPER_ADMIN',
      full_name: 'Admin Test',
      email: 'admin@iut.cm',
      is_active: true,
    });
  });

  it('charge > 1 000 attributions et participants sur /api/admin/assignments sans troncature', async () => {
    const parrains = Array.from({ length: 1050 }, (_, i) =>
      makeParticipant(`p-${i}`, 'PARRAIN', i)
    );
    const filleuls = Array.from({ length: 1200 }, (_, i) =>
      makeParticipant(`f-${i}`, 'FILLEUL', i + 5000)
    );
    const activeAssignments = Array.from({ length: 1020 }, (_, i) => ({
      id: `a-${i}`,
      filleul_id: filleuls[i]!.id,
      parrain_id: parrains[i]!.id,
      status: 'ACTIVE',
      assigned_at: new Date(0).toISOString(),
      updated_at: new Date(0).toISOString(),
      filleul: filleuls[i]!,
      parrain: parrains[i]!,
    }));

    createServiceSupabaseClientMock.mockReturnValue({
      from(table: string) {
        let roleFilter: string | null = null;
        const builder = {
          select() {
            return builder;
          },
          eq(col: string, val: string) {
            if (col === 'role') roleFilter = val;
            return builder;
          },
          order() {
            return builder;
          },
          range(from: number, to: number) {
            if (table === 'assignments') {
              return Promise.resolve({
                data: activeAssignments.slice(from, to + 1),
                error: null,
              });
            }
            if (table === 'participants' && roleFilter === 'PARRAIN') {
              return Promise.resolve({ data: parrains.slice(from, to + 1), error: null });
            }
            if (table === 'participants' && roleFilter === 'FILLEUL') {
              return Promise.resolve({ data: filleuls.slice(from, to + 1), error: null });
            }
            return Promise.resolve({ data: [], error: null });
          },
        };
        return builder;
      },
    });

    const req = new NextRequest('http://localhost:3000/api/admin/assignments');
    const res = await adminAssignmentsGet(req);
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.totals).toEqual({
      active: 1020,
      unassignedFilleuls: 180,
      parrains: 1050,
    });
    expect(json.activeAssignments).toHaveLength(1020);
    expect(json.unassignedFilleuls).toHaveLength(180);
    expect(json.allParrains).toHaveLength(1050);
  });

  it('exporte > 1 000 participants et rattache leurs parrains dans /api/admin/export/csv', async () => {
    const parrains = Array.from({ length: 600 }, (_, i) =>
      makeParticipant(`p-${i}`, 'PARRAIN', i)
    );
    const filleuls = Array.from({ length: 650 }, (_, i) =>
      makeParticipant(`f-${i}`, 'FILLEUL', i + 2000)
    );
    const allParticipants = [...parrains, ...filleuls]; // 1 250 lignes (> 1 000)
    const activeAssignments = Array.from({ length: 600 }, (_, i) => ({
      filleul_id: filleuls[i]!.id,
      parrain: { full_name: parrains[i]!.full_name, phone: parrains[i]!.phone },
    }));

    createServiceSupabaseClientMock.mockReturnValue({
      from(table: string) {
        const builder = {
          select() {
            return builder;
          },
          eq() {
            return builder;
          },
          order() {
            return builder;
          },
          insert() {
            return Promise.resolve({ data: null, error: null });
          },
          range(from: number, to: number) {
            if (table === 'participants') {
              return Promise.resolve({ data: allParticipants.slice(from, to + 1), error: null });
            }
            if (table === 'assignments') {
              return Promise.resolve({
                data: activeAssignments.slice(from, to + 1),
                error: null,
              });
            }
            return Promise.resolve({ data: [], error: null });
          },
        };
        return builder;
      },
    });

    const res = await adminExportCsvGet();
    expect(res.status).toBe(200);
    const csvText = await res.text();
    const lines = csvText.trim().split(/\r?\n/);
    // 1 ligne d'en-tête + 1 250 lignes de participants
    expect(lines).toHaveLength(1251);
    expect(csvText).toContain('REF-f-599;FILLEUL;Filleul 2599;');
    expect(csvText).toContain(';Parrain 599;+237 690000599');
    expect(csvText).toContain('REF-f-649;FILLEUL;Filleul 2649;');
  });
});
