import { describe, expect, it } from 'vitest';
import {
  checkFamilyFeasibility,
  getFiliereFamily,
  isSameFamily,
  proposeFamilyDistribution,
} from '@/lib/campaign-rules';
import {
  generatePersonalAccessCode,
  hashAccessCode,
  signParrainSession,
  verifyAccessCodeHash,
  verifyParrainSessionToken,
} from '@/lib/parrain-auth';
import { parrainSelectionSchema } from '@/lib/validation';

describe('Classification des filières (GI vs GRT)', () => {
  it('classe GI1/GI2 en GI et GRT1/GRT2 en GRT sans mélange', () => {
    expect(getFiliereFamily('GI1')).toBe('GI');
    expect(getFiliereFamily('GI2')).toBe('GI');
    expect(getFiliereFamily('GRT1')).toBe('GRT');
    expect(getFiliereFamily('GRT2')).toBe('GRT');
    expect(getFiliereFamily('')).toBeNull();
    expect(getFiliereFamily(null)).toBeNull();

    // Test 1 : parrain GI ne peut pas choisir un filleul GRT
    expect(isSameFamily('GI', 'GRT1')).toBe(false);
    expect(isSameFamily('GI', 'GRT2')).toBe(false);
    expect(isSameFamily('GI', 'GI1')).toBe(true);
    expect(isSameFamily('GI', 'GI2')).toBe(true);

    // Test 2 : parrain GRT ne peut pas choisir un filleul GI
    expect(isSameFamily('GRT', 'GI1')).toBe(false);
    expect(isSameFamily('GRT', 'GI2')).toBe(false);
    expect(isSameFamily('GRT', 'GRT1')).toBe(true);
    expect(isSameFamily('GRT', 'GRT2')).toBe(true);
  });
});

describe('Validation de la sélection parrain (min 1, sans plafond)', () => {
  const ids = [
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    '33333333-3333-4333-8333-333333333333',
    '44444444-4444-4444-8444-444444444444',
    '55555555-5555-4555-8555-555555555555',
    '66666666-6666-4666-8666-666666666666',
  ];

  it('refuse 0 filleul et accepte plus de 5 filleuls sans plafond', () => {
    expect(parrainSelectionSchema.safeParse({ filleul_ids: [] }).success).toBe(false);
    expect(parrainSelectionSchema.safeParse({ filleul_ids: ids.slice(0, 5) }).success).toBe(true);
    expect(parrainSelectionSchema.safeParse({ filleul_ids: [...ids, ...ids] }).success).toBe(true);
  });
});

describe('Codes personnels & sessions parrains (Tests 5)', () => {
  it('génère, hache (scrypt) et vérifie les codes sans stocker en clair', () => {
    const code = generatePersonalAccessCode();
    expect(code).toMatch(/^[2-9A-Z]{4}-[2-9A-Z]{4}$/);

    const hash = hashAccessCode(code);
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(hash).not.toContain(code);

    expect(verifyAccessCodeHash(code, hash)).toBe(true);
    expect(verifyAccessCodeHash(code.replace('-', ' ').toLowerCase(), hash)).toBe(true);
    expect(verifyAccessCodeHash('WRONG-CODE', hash)).toBe(false);
  });

  it('signe et vérifie les jetons de session et rejette toute altération', () => {
    const token = signParrainSession({
      eid: 'e1',
      cid: 'c1',
      pid: 'p1',
      fam: 'GI',
      ver: 1,
    });
    const decoded = verifyParrainSessionToken(token);
    expect(decoded?.eid).toBe('e1');
    expect(decoded?.fam).toBe('GI');

    const tampered = `${token.slice(0, -2)}xx`;
    expect(verifyParrainSessionToken(tampered)).toBeNull();
  });
});

describe('Contrôle mathématique P <= F <= 5*P (Test 11)', () => {
  it('bloque et explique lorsque F < P ou F > 5*P', () => {
    const tooFewFilleuls = checkFamilyFeasibility('GI', 10, 8, 5);
    expect(tooFewFilleuls.feasible).toBe(false);
    expect(tooFewFilleuls.reason).toContain('P ≤ F');

    const tooManyFilleuls = checkFamilyFeasibility('GRT', 10, 55, 5);
    expect(tooManyFilleuls.feasible).toBe(false);
    expect(tooManyFilleuls.minParrainsNeeded).toBe(11);
    expect(tooManyFilleuls.reason).toContain('F ≤ 5×P');

    const ok = checkFamilyFeasibility('GI', 137, 659, 5);
    expect(ok.feasible).toBe(true);
    expect(ok.reason).toBeNull();
  });
});

describe('Algorithme de répartition des filleuls restants (Tests 7, 8, 9, 10)', () => {
  it('priorise les parrains à 0 filleul, équilibre <= 5 et ne mélange jamais GI/GRT', () => {
    const parrains = [
      {
        eligibleParrainId: 'p-zero',
        participantId: 'part-1',
        fullName: 'Parrain Zero',
        phone: null,
        filiere: 'GI2',
        family: 'GI' as const,
        currentCount: 0,
      },
      {
        eligibleParrainId: 'p-three',
        participantId: 'part-2',
        fullName: 'Parrain Trois',
        phone: null,
        filiere: 'GI2',
        family: 'GI' as const,
        currentCount: 3,
      },
      {
        eligibleParrainId: 'p-grt',
        participantId: 'part-3',
        fullName: 'Parrain GRT',
        phone: null,
        filiere: 'GRT2',
        family: 'GRT' as const,
        currentCount: 0,
      },
    ];

    const unallocatedFilleuls = [
      { filleulId: 'f1', fullName: 'F1', phone: null, filiere: 'GI1', niveau: '1', family: 'GI' as const },
      { filleulId: 'f2', fullName: 'F2', phone: null, filiere: 'GI1', niveau: '1', family: 'GI' as const },
      { filleulId: 'f3', fullName: 'F3', phone: null, filiere: 'GI2', niveau: '2', family: 'GI' as const },
      { filleulId: 'f-grt', fullName: 'FGRT', phone: null, filiere: 'GRT1', niveau: '1', family: 'GRT' as const },
    ];

    const gi = proposeFamilyDistribution({
      family: 'GI',
      parrains,
      unallocatedFilleuls,
      totalFilleulsInFamily: 6,
      maxPerParrain: 5,
    });

    // f-grt ne doit jamais être attribué à un parrain GI (Test 10)
    expect(gi.items.map((i) => i.filleulId)).not.toContain('f-grt');
    expect(gi.items).toHaveLength(3);

    // p-zero doit recevoir en priorité, puis équilibrage (Test 8)
    const zeroCount = gi.items.filter((i) => i.eligibleParrainId === 'p-zero').length;
    const threeCount = gi.items.filter((i) => i.eligibleParrainId === 'p-three').length;
    expect(zeroCount).toBe(3); // 0 -> 1 (phase 1), puis 1->2, 2->3 (phase 2) avant p-three (3)
    expect(threeCount).toBe(0);
    expect(gi.parrainsStillZero).toHaveLength(0);
    expect(gi.constraintsSatisfied).toBe(true);

    // Test 9 : plafond de 5 respecté même avec excédent
    const overflow = proposeFamilyDistribution({
      family: 'GI',
      parrains: [
        {
          eligibleParrainId: 'p-four',
          participantId: 'part-4',
          fullName: 'Parrain Quatre',
          phone: null,
          filiere: 'GI2',
          family: 'GI',
          currentCount: 4,
        },
      ],
      unallocatedFilleuls: [
        { filleulId: 'fa', fullName: 'FA', phone: null, filiere: 'GI1', niveau: '1', family: 'GI' },
        { filleulId: 'fb', fullName: 'FB', phone: null, filiere: 'GI1', niveau: '1', family: 'GI' },
      ],
      totalFilleulsInFamily: 6,
      maxPerParrain: 5,
    });

    expect(overflow.items).toHaveLength(1);
    expect(overflow.unassignedRemaining).toHaveLength(1);
    expect(overflow.constraintsSatisfied).toBe(false);

    // Mode sans plafond : complète d'abord tous les parrains à 5 min (y compris ceux ayant choisi < 5), puis +1 équilibré
    const unlimitedDist = proposeFamilyDistribution({
      family: 'GI',
      parrains: [
        {
          eligibleParrainId: 'p-chose',
          participantId: 'part-10',
          fullName: 'Parrain Formulaire',
          phone: null,
          filiere: 'GI2',
          family: 'GI',
          currentCount: 2,
        },
        {
          eligibleParrainId: 'p-none',
          participantId: 'part-11',
          fullName: 'Parrain Sans Choix',
          phone: null,
          filiere: 'GI2',
          family: 'GI',
          currentCount: 0,
        },
      ],
      unallocatedFilleuls: Array.from({ length: 10 }, (_, idx) => ({
        filleulId: `fx-${idx}`,
        fullName: `FX ${idx}`,
        phone: null,
        filiere: 'GI1',
        niveau: '1',
        family: 'GI' as const,
      })),
      totalFilleulsInFamily: 12,
      maxPerParrain: null,
    });

    const choseAdded = unlimitedDist.items.filter((i) => i.eligibleParrainId === 'p-chose').length;
    const noneAdded = unlimitedDist.items.filter((i) => i.eligibleParrainId === 'p-none').length;
    // 2 + 4 = 6 pour p-chose et 0 + 6 = 6 pour p-none (tous atteignent 5 d'abord, puis +1 chacun = 6)
    expect(choseAdded).toBe(4);
    expect(noneAdded).toBe(6);
    expect(unlimitedDist.items).toHaveLength(10);
    expect(unlimitedDist.unassignedRemaining).toHaveLength(0);
    expect(unlimitedDist.parrainsUnderFive).toHaveLength(0);
    expect(unlimitedDist.constraintsSatisfied).toBe(true);

    // Cas mathématique F < 5*P : tous obtiennent au moins floor(F/P)=4, aucun à 0-3, avec alerte explicite
    const deficitDist = proposeFamilyDistribution({
      family: 'GI',
      parrains: [
        { eligibleParrainId: 'g1', participantId: 'pg1', fullName: 'G1', phone: null, filiere: 'GI2', family: 'GI', currentCount: 2 },
        { eligibleParrainId: 'g2', participantId: 'pg2', fullName: 'G2', phone: null, filiere: 'GI2', family: 'GI', currentCount: 0 },
        { eligibleParrainId: 'g3', participantId: 'pg3', fullName: 'G3', phone: null, filiere: 'GI2', family: 'GI', currentCount: 0 },
      ],
      unallocatedFilleuls: Array.from({ length: 11 }, (_, idx) => ({
        filleulId: `df-${idx}`,
        fullName: `DF ${idx}`,
        phone: null,
        filiere: 'GI1',
        niveau: '1',
        family: 'GI' as const,
      })),
      totalFilleulsInFamily: 13,
      maxPerParrain: null,
    });
    // 13 filleuls / 3 parrains => 5, 4, 4 (1 seul sous 5, minimum garanti = 4)
    expect(deficitDist.items).toHaveLength(11);
    expect(deficitDist.parrainsStillZero).toHaveLength(0);
    expect(deficitDist.parrainsUnderFive.length).toBeGreaterThanOrEqual(1);
    expect(deficitDist.warnings.some((w) => w.includes('manque 2'))).toBe(true);
    expect(deficitDist.constraintsSatisfied).toBe(true);
  });
});
