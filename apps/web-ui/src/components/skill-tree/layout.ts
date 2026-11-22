import dagre from '@dagrejs/dagre';
import type { ConceptEdgeDto, ConceptNodeDto } from '@aristotle/shared';

export const CONCEPT_NODE_WIDTH = 236;
export const CONCEPT_NODE_HEIGHT = 112;
export const FSRS_CLIENT_REFRESH_THRESHOLD = 0.9;

const DAY_MS = 24 * 60 * 60 * 1000;
const FSRS6_DECAY = -0.1542;
const FSRS6_FACTOR = Math.exp(Math.log(0.9) / FSRS6_DECAY) - 1;

export interface LayoutPosition {
  x: number;
  y: number;
}

export interface SkillTreeLayoutResult {
  positions: Record<string, LayoutPosition>;
  width: number;
  height: number;
}

export type ConceptRefreshCheckInput = Pick<ConceptNodeDto, 'nextReviewAt'> &
  Partial<
    Pick<
      ConceptNodeDto,
      | 'masteryState'
      | 'fsrsStateJson'
      | 'lastVerifiedAt'
      | 'reviewIntervalDays'
      | 'retrievability'
      | 'fsrsStabilityDays'
      | 'needsRefresh'
    >
  >;

export interface ConceptFsrsDisplayMetrics {
  retrievability: number | null;
  stabilityDays: number | null;
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function fsrs6ForgettingCurve(elapsedDays: number, stabilityDays: number): number {
  if (!Number.isFinite(stabilityDays) || stabilityDays <= 0) {
    return 0;
  }
  const safeElapsed = Math.max(0, elapsedDays);
  return clampUnit(Math.pow(1 + (FSRS6_FACTOR * safeElapsed) / stabilityDays, FSRS6_DECAY));
}

interface ParsedClientFsrsMeta {
  stability: number;
  lastReviewMs: number | null;
  dueMs: number | null;
}

function parseClientFsrsMeta(fsrsStateJson?: string | null): ParsedClientFsrsMeta | null {
  if (typeof fsrsStateJson !== 'string' || fsrsStateJson.trim().length === 0) {
    return null;
  }
  try {
    const parsed = JSON.parse(fsrsStateJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    const stability = parsed.stability;
    if (typeof stability !== 'number' || !Number.isFinite(stability) || stability <= 0) {
      return null;
    }
    const lastReviewMs =
      typeof parsed.last_review === 'string' && !Number.isNaN(Date.parse(parsed.last_review))
        ? Date.parse(parsed.last_review)
        : null;
    const dueMs =
      typeof parsed.due === 'string' && !Number.isNaN(Date.parse(parsed.due))
        ? Date.parse(parsed.due)
        : null;
    return { stability, lastReviewMs, dueMs };
  } catch {
    return null;
  }
}

/**
 * Extracts FSRS display telemetry (continuous retrievability & stability in days) from either
 * server-enriched DTO fields or a client-side FSRS-6 power-law fallback over `fsrsStateJson`.
 */
export function getConceptFsrsDisplayMetrics(
  concept: ConceptRefreshCheckInput,
  nowMs: number = Date.now()
): ConceptFsrsDisplayMetrics {
  const fsrsMeta = parseClientFsrsMeta(concept.fsrsStateJson);

  let retrievability: number | null = null;
  if (typeof concept.retrievability === 'number' && Number.isFinite(concept.retrievability)) {
    retrievability = clampUnit(concept.retrievability);
  } else if (fsrsMeta && fsrsMeta.lastReviewMs !== null) {
    const elapsedDays = Math.max(0, (nowMs - fsrsMeta.lastReviewMs) / DAY_MS);
    retrievability = fsrs6ForgettingCurve(elapsedDays, fsrsMeta.stability);
  }

  let stabilityDays: number | null = null;
  if (
    typeof concept.fsrsStabilityDays === 'number' &&
    Number.isFinite(concept.fsrsStabilityDays) &&
    concept.fsrsStabilityDays > 0
  ) {
    stabilityDays = concept.fsrsStabilityDays;
  } else if (fsrsMeta && fsrsMeta.stability > 0) {
    stabilityDays = fsrsMeta.stability;
  }

  return { retrievability, stabilityDays };
}

/**
 * Returns true iff a concept requires a cold-recall refresh:
 * - server-computed `needsRefresh === true`, OR
 * - `nextReviewAt <= nowMs`, OR
 * - `masteryState` is `Solid` or `ExamReady` and FSRS retrievability < 0.90
 *   (using pre-populated `retrievability`, client-side `fsrsStateJson`, or legacy interval decay).
 */
export function isConceptDueForRefresh(
  concept: ConceptRefreshCheckInput,
  nowMs: number = Date.now()
): boolean {
  if (concept.needsRefresh === true) {
    return true;
  }

  const parsedNextReview = concept.nextReviewAt ? Date.parse(concept.nextReviewAt) : Number.NaN;
  const fsrsMeta = Number.isNaN(parsedNextReview)
    ? parseClientFsrsMeta(concept.fsrsStateJson)
    : null;
  const effectiveDueMs = !Number.isNaN(parsedNextReview)
    ? parsedNextReview
    : (fsrsMeta?.dueMs ?? Number.NaN);
  if (!Number.isNaN(effectiveDueMs) && effectiveDueMs <= nowMs) {
    return true;
  }

  const isVerifiedState =
    concept.masteryState === 'Solid' || concept.masteryState === 'ExamReady';
  if (isVerifiedState) {
    const metrics = getConceptFsrsDisplayMetrics(concept, nowMs);
    if (metrics.retrievability !== null && metrics.retrievability < FSRS_CLIENT_REFRESH_THRESHOLD) {
      return true;
    }

    if (
      metrics.retrievability === null &&
      concept.lastVerifiedAt &&
      typeof concept.reviewIntervalDays === 'number' &&
      Number.isFinite(concept.reviewIntervalDays) &&
      concept.reviewIntervalDays > 0
    ) {
      const lastVerifiedMs = Date.parse(concept.lastVerifiedAt);
      if (!Number.isNaN(lastVerifiedMs)) {
        const elapsedDays = Math.max(0, (nowMs - lastVerifiedMs) / DAY_MS);
        const legacyR = fsrs6ForgettingCurve(elapsedDays, concept.reviewIntervalDays);
        if (legacyR < FSRS_CLIENT_REFRESH_THRESHOLD) {
          return true;
        }
      }
    }
  }

  return false;
}

/**
 * Pure deterministic left-to-right Dagre layout layered by lecture weekNumber and prerequisite edges.
 * Earlier-week concepts appear further left, and dependent concepts always appear to the right
 * of their prerequisites.
 */
export function computeSkillTreeLayout(
  nodes: ConceptNodeDto[],
  edges: ConceptEdgeDto[],
  lectureWeekById: Record<string, number> = {}
): SkillTreeLayoutResult {
  if (nodes.length === 0) {
    return { positions: {}, width: 0, height: 0 };
  }

  const getWeek = (node: ConceptNodeDto): number | null => {
    if (!node.lectureId) return null;
    const week = lectureWeekById[node.lectureId];
    return typeof week === 'number' && Number.isFinite(week) ? week : null;
  };

  // Deterministic ordering before feeding into Dagre
  const sortedNodes = [...nodes].sort((a, b) => {
    const wa = getWeek(a) ?? Number.MAX_SAFE_INTEGER;
    const wb = getWeek(b) ?? Number.MAX_SAFE_INTEGER;
    if (wa !== wb) return wa - wb;
    const sa = a.sortOrder ?? 0;
    const sb = b.sortOrder ?? 0;
    if (sa !== sb) return sa - sb;
    const titleCmp = a.title.localeCompare(b.title);
    return titleCmp !== 0 ? titleCmp : a.id.localeCompare(b.id);
  });

  const nodeIds = new Set(sortedNodes.map((n) => n.id));
  const g = new dagre.graphlib.Graph();
  g.setGraph({
    rankdir: 'LR',
    nodesep: 48,
    ranksep: 90,
    marginx: 24,
    marginy: 24,
  });
  g.setDefaultEdgeLabel(() => ({}));

  // Create virtual week spine anchors so concepts in later weeks rank further right
  // even when no explicit prerequisite edge connects them. Because anchors only emit
  // outgoing edges to concept nodes, they can never introduce a cycle.
  const distinctWeeks = Array.from(
    new Set(
      sortedNodes
        .map((n) => getWeek(n))
        .filter((w): w is number => w !== null)
    )
  ).sort((a, b) => a - b);

  for (const week of distinctWeeks) {
    g.setNode(`__week_anchor_${week}`, { width: 1, height: 1 });
  }
  for (let i = 1; i < distinctWeeks.length; i++) {
    g.setEdge(`__week_anchor_${distinctWeeks[i - 1]}`, `__week_anchor_${distinctWeeks[i]}`, {
      minlen: 1,
      weight: 2,
    });
  }

  for (const node of sortedNodes) {
    g.setNode(node.id, {
      width: CONCEPT_NODE_WIDTH,
      height: CONCEPT_NODE_HEIGHT,
    });
    const week = getWeek(node);
    if (week !== null) {
      g.setEdge(`__week_anchor_${week}`, node.id, { minlen: 1, weight: 1 });
    }
  }

  // Deterministic edge ordering
  const sortedEdges = [...edges]
    .filter(
      (e) =>
        e.prerequisiteId !== e.dependentId &&
        nodeIds.has(e.prerequisiteId) &&
        nodeIds.has(e.dependentId)
    )
    .sort((a, b) => {
      const pCmp = a.prerequisiteId.localeCompare(b.prerequisiteId);
      return pCmp !== 0 ? pCmp : a.dependentId.localeCompare(b.dependentId);
    });

  for (const edge of sortedEdges) {
    g.setEdge(edge.prerequisiteId, edge.dependentId, { minlen: 1, weight: 3 });
  }

  dagre.layout(g);

  // Extract top-left coordinates for React Flow and normalize origin to (24, 24)
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  const rawPositions: Record<string, LayoutPosition> = {};

  for (const node of sortedNodes) {
    const pos = g.node(node.id);
    const x = Math.round((pos?.x ?? 0) - CONCEPT_NODE_WIDTH / 2);
    const y = Math.round((pos?.y ?? 0) - CONCEPT_NODE_HEIGHT / 2);
    rawPositions[node.id] = { x, y };
    if (x < minX) minX = x;
    if (y < minY) minY = y;
  }

  const offsetX = Number.isFinite(minX) ? 24 - minX : 0;
  const offsetY = Number.isFinite(minY) ? 24 - minY : 0;

  const positions: Record<string, LayoutPosition> = {};
  let maxX = 0;
  let maxY = 0;

  for (const node of sortedNodes) {
    const x = rawPositions[node.id].x + offsetX;
    const y = rawPositions[node.id].y + offsetY;
    positions[node.id] = { x, y };
    if (x + CONCEPT_NODE_WIDTH > maxX) maxX = x + CONCEPT_NODE_WIDTH;
    if (y + CONCEPT_NODE_HEIGHT > maxY) maxY = y + CONCEPT_NODE_HEIGHT;
  }

  return {
    positions,
    width: maxX + 24,
    height: maxY + 24,
  };
}
