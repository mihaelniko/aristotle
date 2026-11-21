import type { TriageTier } from '@aristotle/shared';

export interface CatchUpItemRankInput {
  id: string;
  triageTier: TriageTier;
  estMinutes: number;
  examLinked: boolean;
  createdAt: string;
  prerequisiteCount?: number;
  examYieldWeight?: number;
}

const TRIAGE_TIER_RANK: Record<TriageTier, number> = {
  Critical: 0,
  Important: 1,
  Skippable: 2,
};

export function rankCatchUpItems<
  T extends CatchUpItemRankInput = CatchUpItemRankInput,
>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const tierDiff =
      TRIAGE_TIER_RANK[a.triageTier] - TRIAGE_TIER_RANK[b.triageTier];
    if (tierDiff !== 0) {
      return tierDiff;
    }

    if (a.examLinked !== b.examLinked) {
      return a.examLinked ? -1 : 1;
    }

    const prereqDiff =
      (b.prerequisiteCount ?? 0) - (a.prerequisiteCount ?? 0);
    if (prereqDiff !== 0) {
      return prereqDiff;
    }

    const yieldDiff = (b.examYieldWeight ?? 0) - (a.examYieldWeight ?? 0);
    if (yieldDiff !== 0) {
      return yieldDiff;
    }

    const aTime = Date.parse(a.createdAt);
    const bTime = Date.parse(b.createdAt);
    if (!Number.isNaN(aTime) && !Number.isNaN(bTime) && aTime !== bTime) {
      return aTime - bTime;
    }
    const createdCmp = a.createdAt.localeCompare(b.createdAt);
    if (createdCmp !== 0) {
      return createdCmp;
    }

    const estDiff = a.estMinutes - b.estMinutes;
    if (estDiff !== 0) {
      return estDiff;
    }

    return a.id.localeCompare(b.id);
  });
}
