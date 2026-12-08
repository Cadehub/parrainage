import { beforeEach, describe, expect, it, vi } from 'vitest';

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

import { GET as adminDashboardGet } from '@/app/api/admin/dashboard/route';

interface MockDbState {
  parrains: Array<{ id: string }>;
  filleuls: Array<{ id: string }>;
  assignments: Array<{ id: string; filleul_id: string; parrain_id: string }>;
  auditLogs: Array<Record<string, unknown>>;
  failOn?: 'PARRAIN' | 'FILLEUL' | 'ACTIVE_ASSIGNMENTS' | 'AUDIT_LOGS';
}

function makeMockSupabase(state: MockDbState) {
  return {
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
        limit() {
          if (table === 'audit_logs') {
            if (state.failOn === 'AUDIT_LOGS') {
              return Promise.resolve({ data: null, error: { message: 'audit_logs failed' } });
            }
            return Promise.resolve({ data: state.auditLogs, error: null });
          }
          return Promise.resolve({ data: [], error: null });
        },
        range(from: number, to: number) {
          if (table === 'participants' && roleFilter === 'PARRAIN') {
            if (state.failOn === 'PARRAIN') {
              return Promise.resolve({ data: null, error: { message: 'parrains query failed' } });
            }
            return Promise.resolve({ data: state.parrains.slice(from, to + 1), error: null });
          }
          if (table === 'participants' && roleFilter === 'FILLEUL') {
            if (state.failOn === 'FILLEUL') {
              return Promise.resolve({ data: null, error: { message: 'filleuls query failed' } });
            }
            return Promise.resolve({ data: state.filleuls.slice(from, to + 1), error: null });
          }
          if (table === 'assignments') {
            if (state.failOn === 'ACTIVE_ASSIGNMENTS') {
              return Promise.resolve({
                data: null,
                error: { message: 'assignments query failed' },
              });
            }
            return Promise.resolve({ data: state.assignments.slice(from, to + 1), error: null });
          }
          return Promise.resolve({ data: [], error: null });
        },
      };
      return builder;
    },
  };
}

describe('Route /api/admin/dashboard (Pagination > 1 000 & Erreurs SQL explicites)', () => {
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

  it('calcule exactement les KPIs au-delà de 1 000 lignes sans troncature', async () => {
    const parrains = Array.from({ length: 1250 }, (_, i) => ({ id: `p-${i}` }));
    const filleuls = Array.from({ length: 1500 }, (_, i) => ({ id: `f-${i}` }));
    const assignments = Array.from({ length: 1100 }, (_, i) => ({
      id: `a-${i}`,
      filleul_id: `f-${i}`,
      parrain_id: `p-${i}`,
    }));

    createServiceSupabaseClientMock.mockReturnValue(
      makeMockSupabase({ parrains, filleuls, assignments, auditLogs: [] })
    );

    const res = await adminDashboardGet();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.kpis).toEqual({
      totalParrains: 1250,
      totalFilleuls: 1500,
      totalAssignments: 1100,
      unassignedFilleuls: 400,
      unassignedParrains: 150,
    });
  });

  it.each(['PARRAIN', 'FILLEUL', 'ACTIVE_ASSIGNMENTS', 'AUDIT_LOGS'] as const)(
    'renvoie HTTP 500 DB_ERROR en cas d’échec SQL sur %s (ne renvoie jamais des zéros silencieux)',
    async (failOn) => {
      createServiceSupabaseClientMock.mockReturnValue(
        makeMockSupabase({
          parrains: [],
          filleuls: [],
          assignments: [],
          auditLogs: [],
          failOn,
        })
      );

      const res = await adminDashboardGet();
      expect(res.status).toBe(500);
      const json = await res.json();
      expect(json.error?.code).toBe('DB_ERROR');
    }
  );
});
