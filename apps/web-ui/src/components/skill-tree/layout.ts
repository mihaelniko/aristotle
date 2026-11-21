import dagre from '@dagrejs/dagre';
import type { ConceptEdgeDto, ConceptNodeDto } from '@aristotle/shared';

export const CONCEPT_NODE_WIDTH = 236;
export const CONCEPT_NODE_HEIGHT = 112;

export interface LayoutPosition {
  x: number;
  y: number;
}

export interface SkillTreeLayoutResult {
  positions: Record<string, LayoutPosition>;
  width: number;
  height: number;
}

/**
 * Returns true iff a concept has a scheduled review timestamp that is due now or overdue.
 */
export function isConceptDueForRefresh(
  concept: Pick<ConceptNodeDto, 'nextReviewAt'>,
  nowMs: number = Date.now()
): boolean {
  if (!concept.nextReviewAt) {
    return false;
  }
  const parsed = Date.parse(concept.nextReviewAt);
  if (Number.isNaN(parsed)) {
    return false;
  }
  return parsed <= nowMs;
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
