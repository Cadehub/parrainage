import type { FiliereFamily } from '@/types/database';

export const MAX_FILLEULS_PER_PARRAIN = 5;

/**
 * Détermine la famille de filière (GI ou GRT) à partir d'un libellé de filière.
 * GI1, GI2, GI -> 'GI'
 * GRT1, GRT2, GRT -> 'GRT'
 */
export function getFiliereFamily(filiere: string | null | undefined): FiliereFamily | null {
  if (!filiere || typeof filiere !== 'string') return null;
  const clean = filiere.trim().toUpperCase();
  if (clean.startsWith('GRT') || clean.startsWith('RT')) return 'GRT';
  if (
    clean.startsWith('GI') ||
    clean.startsWith('GL') ||
    clean.startsWith('ASR') ||
    clean.startsWith('IA') ||
    clean.startsWith('DS')
  ) {
    return 'GI';
  }
  return null;
}

/**
 * Normalise un libellé de filière afin que la colonne générée PostgreSQL `participants.family`
 * (qui teste `LIKE 'GI%'` ou `LIKE 'GRT%'`) produise toujours 'GI' ou 'GRT'.
 */
export function canonicalizeFiliereForDb(filiere: string | null | undefined): string {
  const fam = getFiliereFamily(filiere);
  if (!filiere || !filiere.trim()) return 'GI';
  const clean = filiere.trim().toUpperCase();
  if (clean.startsWith('GI') || clean.startsWith('GRT')) return clean;
  if (fam === 'GRT') return 'GRT';
  return 'GI';
}

export function isSameFamily(
  parrainFamily: FiliereFamily | null | undefined,
  filleulFiliere: string | null | undefined
): boolean {
  if (!parrainFamily) return false;
  const filleulFamily = getFiliereFamily(filleulFiliere);
  return filleulFamily !== null && filleulFamily === parrainFamily;
}

export interface FeasibilityResult {
  family: FiliereFamily;
  parrainsCount: number;
  filleulsCount: number;
  maxPerParrain: number;
  minParrainsNeeded: number;
  feasible: boolean;
  reason: string | null;
}

/**
 * Contrôle mathématique obligatoire : P <= F <= 5 * P
 * Garantit qu'il est mathématiquement possible d'attribuer au moins 1 filleul
 * et au maximum 5 filleuls à chaque parrain autorisé.
 */
export function checkFamilyFeasibility(
  family: FiliereFamily,
  parrainsCount: number,
  filleulsCount: number,
  maxPerParrain: number = MAX_FILLEULS_PER_PARRAIN
): FeasibilityResult {
  const minParrainsNeeded = filleulsCount === 0 ? 0 : Math.ceil(filleulsCount / maxPerParrain);

  if (parrainsCount === 0 && filleulsCount === 0) {
    return {
      family,
      parrainsCount,
      filleulsCount,
      maxPerParrain,
      minParrainsNeeded,
      feasible: true,
      reason: null,
    };
  }

  if (parrainsCount === 0) {
    return {
      family,
      parrainsCount,
      filleulsCount,
      maxPerParrain,
      minParrainsNeeded,
      feasible: false,
      reason: `${family} : aucun parrain autorisé alors que ${filleulsCount} filleul(s) sont disponibles (il faut au moins ${minParrainsNeeded} parrain(s)).`,
    };
  }

  if (filleulsCount < parrainsCount) {
    const deficit = parrainsCount - filleulsCount;
    return {
      family,
      parrainsCount,
      filleulsCount,
      maxPerParrain,
      minParrainsNeeded,
      feasible: false,
      reason: `${family} : impossible de garantir au moins 1 filleul par parrain — ${parrainsCount} parrains autorisés pour seulement ${filleulsCount} filleuls (P ≤ F non respecté, il manque ${deficit} filleul(s)).`,
    };
  }

  if (filleulsCount > maxPerParrain * parrainsCount) {
    const missingParrains = minParrainsNeeded - parrainsCount;
    return {
      family,
      parrainsCount,
      filleulsCount,
      maxPerParrain,
      minParrainsNeeded,
      feasible: false,
      reason: `${family} : impossible de placer tous les filleuls sans dépasser ${maxPerParrain} par parrain — ${filleulsCount} filleuls pour ${parrainsCount} parrains (F ≤ ${maxPerParrain}×P non respecté). Il faut au moins ${minParrainsNeeded} parrains : ajoutez-en ${missingParrains}.`,
    };
  }

  return {
    family,
    parrainsCount,
    filleulsCount,
    maxPerParrain,
    minParrainsNeeded,
    feasible: true,
    reason: null,
  };
}

export interface DistParrainInput {
  eligibleParrainId: string;
  participantId: string;
  fullName: string | null;
  phone: string | null;
  filiere: string | null;
  family: FiliereFamily;
  currentCount: number;
}

export interface DistFilleulInput {
  filleulId: string;
  fullName: string | null;
  phone: string | null;
  filiere: string | null;
  niveau: string | null;
  family: FiliereFamily | null;
}

export interface ProposedItem {
  filleulId: string;
  filleulName: string | null;
  filleulFiliere: string | null;
  filleulNiveau: string | null;
  filleulPhone: string | null;
  eligibleParrainId: string;
  parrainName: string | null;
  parrainFamily: FiliereFamily;
}

export interface ParrainDistributionSummary {
  eligibleParrainId: string;
  parrainName: string | null;
  parrainPhone: string | null;
  family: FiliereFamily;
  currentCount: number;
  proposedFilleuls: Array<{
    filleulId: string;
    fullName: string | null;
    filiere: string | null;
    niveau: string | null;
    phone: string | null;
  }>;
  finalCount: number;
}

export interface FamilyDistributionProposal {
  family: FiliereFamily;
  feasibility: FeasibilityResult;
  items: ProposedItem[];
  parrainSummaries: ParrainDistributionSummary[];
  unassignedRemaining: DistFilleulInput[];
  parrainsStillZero: string[];
  parrainsUnderFive: string[];
  constraintsSatisfied: boolean;
  warnings: string[];
}

/**
 * Algorithme de répartition automatique des filleuls restants pour UNE famille de filière :
 * 1. Identifie les parrains ayant 0 filleul et leur attribue en priorité 1 filleul disponible.
 * 2. Distribue ensuite les autres filleuls disponibles aux parrains ayant < maxPerParrain,
 *    en privilégiant toujours les parrains ayant le moins de filleuls (répartition équilibrée).
 * 3. Ne dépasse jamais maxPerParrain (5).
 * 4. Ne mélange jamais GI et GRT.
 */
export function proposeFamilyDistribution(params: {
  family: FiliereFamily;
  parrains: DistParrainInput[];
  unallocatedFilleuls: DistFilleulInput[];
  totalFilleulsInFamily: number;
  maxPerParrain?: number | null;
}): FamilyDistributionProposal {
  const unlimited = params.maxPerParrain === null || params.maxPerParrain === undefined;
  const maxCap = unlimited ? Number.MAX_SAFE_INTEGER : (params.maxPerParrain as number);
  const familyParrains = params.parrains
    .filter((p) => p.family === params.family)
    .map((p) => ({
      ...p,
      proposed: [] as DistFilleulInput[],
      count: p.currentCount,
    }));

  const familyFilleuls = params.unallocatedFilleuls.filter(
    (f) => (f.family ?? getFiliereFamily(f.filiere)) === params.family
  );

  const feasibility = unlimited
    ? {
        family: params.family,
        parrainsCount: familyParrains.length,
        filleulsCount: params.totalFilleulsInFamily,
        maxPerParrain: 0,
        minParrainsNeeded: params.totalFilleulsInFamily > 0 ? 1 : 0,
        feasible: familyParrains.length > 0 || params.totalFilleulsInFamily === 0,
        reason:
          params.totalFilleulsInFamily > 0 && familyParrains.length === 0
            ? `${params.family} : aucun parrain autorisé alors que ${params.totalFilleulsInFamily} filleul(s) sont disponibles.`
            : null,
      }
    : checkFamilyFeasibility(
        params.family,
        familyParrains.length,
        params.totalFilleulsInFamily,
        maxCap
      );

  const warnings: string[] = [];
  if (!feasibility.feasible && feasibility.reason) {
    warnings.push(feasibility.reason);
  }

  const items: ProposedItem[] = [];
  const queue = [...familyFilleuls];

  // Phase 1 : Priorité absolue aux parrains ayant 0 filleul
  for (const parrain of familyParrains) {
    if (parrain.count === 0 && queue.length > 0 && parrain.count < maxCap) {
      const filleul = queue.shift()!;
      parrain.proposed.push(filleul);
      parrain.count += 1;
      items.push({
        filleulId: filleul.filleulId,
        filleulName: filleul.fullName,
        filleulFiliere: filleul.filiere,
        filleulNiveau: filleul.niveau,
        filleulPhone: filleul.phone,
        eligibleParrainId: parrain.eligibleParrainId,
        parrainName: parrain.fullName,
        parrainFamily: params.family,
      });
    }
  }

  const minTarget = 5;

  // Phase 2 : Compléter en priorité TOUS les parrains ayant < 5 filleuls (y compris < 5 du formulaire)
  while (queue.length > 0) {
    const underFive = familyParrains
      .filter((p) => p.count < minTarget && p.count < maxCap)
      .sort((a, b) => a.count - b.count || (a.fullName ?? '').localeCompare(b.fullName ?? ''));

    const target = underFive[0];
    if (!target) {
      break;
    }

    const filleul = queue.shift()!;
    target.proposed.push(filleul);
    target.count += 1;
    items.push({
      filleulId: filleul.filleulId,
      filleulName: filleul.fullName,
      filleulFiliere: filleul.filiere,
      filleulNiveau: filleul.niveau,
      filleulPhone: filleul.phone,
      eligibleParrainId: target.eligibleParrainId,
      parrainName: target.fullName,
      parrainFamily: params.family,
    });
  }

  // Phase 3 : Distribuer le reste +1 au fur et à mesure à chaque parrain de la filière jusqu'à épuisement
  while (queue.length > 0) {
    const eligible = familyParrains
      .filter((p) => p.count < maxCap)
      .sort((a, b) => a.count - b.count || (a.fullName ?? '').localeCompare(b.fullName ?? ''));

    const target = eligible[0];
    if (!target) {
      break;
    }

    const filleul = queue.shift()!;
    target.proposed.push(filleul);
    target.count += 1;
    items.push({
      filleulId: filleul.filleulId,
      filleulName: filleul.fullName,
      filleulFiliere: filleul.filiere,
      filleulNiveau: filleul.niveau,
      filleulPhone: filleul.phone,
      eligibleParrainId: target.eligibleParrainId,
      parrainName: target.fullName,
      parrainFamily: params.family,
    });
  }

  const parrainsStillZero = familyParrains
    .filter((p) => p.count === 0)
    .map((p) => p.eligibleParrainId);

  const parrainsUnderFive = familyParrains
    .filter((p) => p.count < minTarget)
    .map((p) => p.eligibleParrainId);

  const effectiveTotalFilleuls = familyParrains.reduce((sum, p) => sum + p.count, 0);
  const minRequiredForFive = familyParrains.length * minTarget;

  if (parrainsStillZero.length > 0) {
    warnings.push(
      `${params.family} : ${parrainsStillZero.length} parrain(s) restent à 0 filleul faute de filleuls disponibles.`
    );
  }
  if (parrainsUnderFive.length > 0 && familyParrains.length > 0) {
    const minCount = Math.min(...familyParrains.map((p) => p.count));
    const maxCount = Math.max(...familyParrains.map((p) => p.count));
    const deficit = Math.max(minRequiredForFive - effectiveTotalFilleuls, 0);
    warnings.push(
      `${params.family} : ${parrainsUnderFive.length} parrain(s) restent à moins de ${minTarget} filleuls (répartition obtenue : min ${minCount}, max ${maxCount}) car ${effectiveTotalFilleuls} filleul(s) au total ne suffisent pas pour ${familyParrains.length} parrains × ${minTarget} (${minRequiredForFive} requis, manque ${deficit}).`
    );
  }
  if (queue.length > 0) {
    warnings.push(
      `${params.family} : ${queue.length} filleul(s) n'ont pas pu être placés car tous les parrains ont atteint le plafond de ${maxCap}.`
    );
  }

  const parrainSummaries: ParrainDistributionSummary[] = familyParrains
    .filter((p) => p.proposed.length > 0 || p.currentCount === 0 || p.count < minTarget)
    .sort((a, b) => a.currentCount - b.currentCount || (a.fullName ?? '').localeCompare(b.fullName ?? ''))
    .map((p) => ({
      eligibleParrainId: p.eligibleParrainId,
      parrainName: p.fullName,
      parrainPhone: p.phone,
      family: params.family,
      currentCount: p.currentCount,
      proposedFilleuls: p.proposed.map((f) => ({
        filleulId: f.filleulId,
        fullName: f.fullName,
        filiere: f.filiere,
        niveau: f.niveau,
        phone: f.phone,
      })),
      finalCount: p.count,
    }));

  return {
    family: params.family,
    feasibility,
    items,
    parrainSummaries,
    unassignedRemaining: queue,
    parrainsStillZero,
    parrainsUnderFive,
    constraintsSatisfied:
      feasibility.feasible && parrainsStillZero.length === 0 && queue.length === 0,
    warnings,
  };
}
