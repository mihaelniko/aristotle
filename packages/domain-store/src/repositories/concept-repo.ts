import type {
  MasteryCheckMethod,
  MasteryCheckOutcome,
  MasteryState,
} from '@aristotle/shared';
import { validateMasteryTransition } from '../calculators/mastery.js';
import {
  computeConceptRetrievability,
  prioritizeDueColdRecalls,
  scheduleConceptFsrsReview,
} from '../calculators/fsrs-scheduler.js';
import type { AristotleDb } from '../db.js';
import { newId, nowIso } from '../ids.js';

export interface ConceptNode {
  id: string;
  courseId: string;
  lectureId: string | null;
  title: string;
  summary: string;
  sourceAssetId: string | null;
  sourcePageStart: number | null;
  sourcePageEnd: number | null;
  masteryState: MasteryState;
  firstSolidAt: string | null;
  lastVerifiedAt: string | null;
  nextReviewAt: string | null;
  reviewIntervalDays: number;
  fsrsStateJson: string | null;
  examYieldWeight: number;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface ConceptRow {
  id: string;
  course_id: string;
  lecture_id: string | null;
  title: string;
  summary: string;
  source_asset_id: string | null;
  source_page_start: number | null;
  source_page_end: number | null;
  mastery_state: MasteryState;
  first_solid_at: string | null;
  last_verified_at: string | null;
  next_review_at: string | null;
  review_interval_days: number;
  fsrs_state_json: string | null;
  exam_yield_weight: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export function mapConceptRow(row: ConceptRow): ConceptNode {
  return {
    id: row.id,
    courseId: row.course_id,
    lectureId: row.lecture_id,
    title: row.title,
    summary: row.summary,
    sourceAssetId: row.source_asset_id,
    sourcePageStart: row.source_page_start,
    sourcePageEnd: row.source_page_end,
    masteryState: row.mastery_state,
    firstSolidAt: row.first_solid_at,
    lastVerifiedAt: row.last_verified_at,
    nextReviewAt: row.next_review_at,
    reviewIntervalDays: row.review_interval_days,
    fsrsStateJson: row.fsrs_state_json,
    examYieldWeight: row.exam_yield_weight,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface ConceptEdge {
  courseId: string;
  prerequisiteId: string;
  dependentId: string;
  createdAt: string;
}

interface ConceptEdgeRow {
  course_id: string;
  prerequisite_id: string;
  dependent_id: string;
  created_at: string;
}

export interface ConceptGraph {
  nodes: ConceptNode[];
  edges: ConceptEdge[];
}

export interface UpsertConceptInput {
  id?: string;
  title: string;
  summary?: string;
  sourceAssetId?: string | null;
  sourcePageStart?: number | null;
  sourcePageEnd?: number | null;
  examYieldWeight?: number;
  sortOrder?: number;
  prerequisiteIds?: string[];
}

export interface CreateConceptInput {
  courseId: string;
  lectureId?: string | null;
  title: string;
  summary?: string;
  sourceAssetId?: string | null;
  sourcePageStart?: number | null;
  sourcePageEnd?: number | null;
  examYieldWeight?: number;
  sortOrder?: number;
  prerequisiteIds?: string[];
}

export interface UpdateConceptPatch {
  lectureId?: string | null;
  title?: string;
  summary?: string;
  sourceAssetId?: string | null;
  sourcePageStart?: number | null;
  sourcePageEnd?: number | null;
  examYieldWeight?: number;
  sortOrder?: number;
}

export interface MasteryCheckEvent {
  id: string;
  conceptId: string;
  sessionId: string;
  method: MasteryCheckMethod;
  outcome: MasteryCheckOutcome;
  previousState: MasteryState;
  newState: MasteryState;
  evidenceNote: string;
  createdAt: string;
}

interface MasteryCheckEventRow {
  id: string;
  concept_id: string;
  session_id: string;
  method: MasteryCheckMethod;
  outcome: MasteryCheckOutcome;
  previous_state: MasteryState;
  new_state: MasteryState;
  evidence_note: string;
  created_at: string;
}

export interface RecordMasteryCheckInput {
  conceptId: string;
  sessionId: string;
  method: MasteryCheckMethod;
  outcome: MasteryCheckOutcome;
  requestedState: MasteryState;
  evidenceNote: string;
  nowIso?: string;
}

export type RecordMasteryCheckResult =
  | {
      ok: true;
      concept: ConceptNode;
      event: MasteryCheckEvent;
      xpAwarded: number;
    }
  | {
      ok: false;
      code: string;
      reason: string;
    };

export interface AhaEntry {
  id: string;
  courseId: string;
  conceptId: string | null;
  sessionId: string | null;
  studentInsight: string;
  triggerAnalogy: string;
  markdownExportRef: string | null;
  createdAt: string;
  updatedAt: string;
}

interface AhaEntryRow {
  id: string;
  course_id: string;
  concept_id: string | null;
  session_id: string | null;
  student_insight: string;
  trigger_analogy: string;
  markdown_export_ref: string | null;
  created_at: string;
  updated_at: string;
}

export interface LogAhaMomentInput {
  courseId: string;
  conceptId?: string | null;
  sessionId?: string | null;
  studentInsight: string;
  triggerAnalogy: string;
}

export interface UpdateAhaEntryPatch {
  conceptId?: string | null;
  studentInsight?: string;
  triggerAnalogy?: string;
}

export interface SearchAhaEntriesFilters {
  courseId?: string;
  conceptId?: string;
  query?: string;
}

export interface EnrichedAhaEntry extends AhaEntry {
  courseCode: string;
  courseName: string;
  conceptTitle: string | null;
}

interface EnrichedAhaEntryRow extends AhaEntryRow {
  course_code: string;
  course_name: string;
  concept_title: string | null;
}

class ConceptError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = 'ConceptError';
    this.code = code;
  }
}

function mapEdgeRow(row: ConceptEdgeRow): ConceptEdge {
  return {
    courseId: row.course_id,
    prerequisiteId: row.prerequisite_id,
    dependentId: row.dependent_id,
    createdAt: row.created_at,
  };
}

function mapMasteryEventRow(row: MasteryCheckEventRow): MasteryCheckEvent {
  return {
    id: row.id,
    conceptId: row.concept_id,
    sessionId: row.session_id,
    method: row.method,
    outcome: row.outcome,
    previousState: row.previous_state,
    newState: row.new_state,
    evidenceNote: row.evidence_note,
    createdAt: row.created_at,
  };
}

function mapAhaRow(row: AhaEntryRow): AhaEntry {
  return {
    id: row.id,
    courseId: row.course_id,
    conceptId: row.concept_id,
    sessionId: row.session_id,
    studentInsight: row.student_insight,
    triggerAnalogy: row.trigger_analogy,
    markdownExportRef: row.markdown_export_ref,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapEnrichedAhaRow(row: EnrichedAhaEntryRow): EnrichedAhaEntry {
  return {
    ...mapAhaRow(row),
    courseCode: row.course_code,
    courseName: row.course_name,
    conceptTitle: row.concept_title,
  };
}

function escapeSqlLike(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&');
}

const XP_REWARDS = {
  MasterySolid: 25,
  MasteryExamReady: 50,
  AhaEntry: 15,
} as const;

export interface ConceptRepo {
  createConcept(input: CreateConceptInput): ConceptNode;
  updateConcept(id: string, patch: UpdateConceptPatch): ConceptNode | null;
  deleteConcept(id: string): boolean;
  upsertLectureConcepts(lectureId: string, concepts: UpsertConceptInput[]): ConceptNode[];
  upsertCourseConcepts(
    courseId: string,
    lectureId: string | null,
    concepts: UpsertConceptInput[]
  ): ConceptNode[];
  addConceptEdge(courseId: string, prerequisiteId: string, dependentId: string): ConceptEdge;
  removeConceptEdge(courseId: string, prerequisiteId: string, dependentId: string): boolean;
  getConcept(id: string): ConceptNode | null;
  getConceptGraph(courseId: string): ConceptGraph;
  listDueColdRecalls(courseId: string, nowIsoStr: string): ConceptNode[];
  recordMasteryCheck(input: RecordMasteryCheckInput): RecordMasteryCheckResult;
  listMasteryCheckEvents(conceptId: string): MasteryCheckEvent[];
  logAhaMoment(input: LogAhaMomentInput): AhaEntry;
  getAhaEntry(id: string): AhaEntry | null;
  updateAhaEntry(id: string, patch: UpdateAhaEntryPatch): AhaEntry | null;
  deleteAhaEntry(id: string): boolean;
  listAhaEntries(courseId?: string): AhaEntry[];
  listAhaEntriesByConcept(conceptId: string): AhaEntry[];
  searchAhaEntries(filters?: SearchAhaEntriesFilters): EnrichedAhaEntry[];
}

export function createConceptRepo(db: AristotleDb): ConceptRepo {
  function assertLectureInCourse(lectureId: string, courseId: string): void {
    const row = db.raw
      .prepare('SELECT id, course_id FROM lectures WHERE id = ?')
      .get(lectureId) as unknown as { id: string; course_id: string } | undefined;
    if (!row) {
      throw new ConceptError('ERR_LECTURE_NOT_FOUND', `Lecture ${lectureId} not found.`);
    }
    if (row.course_id !== courseId) {
      throw new ConceptError(
        'ERR_CROSS_COURSE_DENIED',
        `Lecture ${lectureId} does not belong to course ${courseId}.`
      );
    }
  }

  function assertAssetInCourse(assetId: string, courseId: string): void {
    const row = db.raw
      .prepare('SELECT id, course_id FROM material_assets WHERE id = ?')
      .get(assetId) as unknown as { id: string; course_id: string } | undefined;
    if (!row) {
      throw new ConceptError('ERR_ASSET_NOT_FOUND', `Material asset ${assetId} not found.`);
    }
    if (row.course_id !== courseId) {
      throw new ConceptError(
        'ERR_CROSS_COURSE_DENIED',
        `Material asset ${assetId} does not belong to course ${courseId}.`
      );
    }
  }

  function assertValidPageRange(
    sourcePageStart: number | null | undefined,
    sourcePageEnd: number | null | undefined
  ): void {
    if (
      sourcePageStart != null &&
      sourcePageEnd != null &&
      sourcePageEnd < sourcePageStart
    ) {
      throw new ConceptError(
        'ERR_INVALID_PAGE_RANGE',
        `sourcePageEnd (${sourcePageEnd}) must be greater than or equal to sourcePageStart (${sourcePageStart}).`
      );
    }
  }

  function createConcept(input: CreateConceptInput): ConceptNode {
    return db.withTransaction(() => {
      const courseRow = db.raw
        .prepare('SELECT id FROM courses WHERE id = ?')
        .get(input.courseId) as unknown as { id: string } | undefined;
      if (!courseRow) {
        throw new ConceptError('ERR_COURSE_NOT_FOUND', `Course ${input.courseId} not found.`);
      }

      if (input.lectureId) {
        assertLectureInCourse(input.lectureId, input.courseId);
      }
      if (input.sourceAssetId) {
        assertAssetInCourse(input.sourceAssetId, input.courseId);
      }
      assertValidPageRange(input.sourcePageStart ?? null, input.sourcePageEnd ?? null);

      const id = newId();
      const now = nowIso();
      db.raw
        .prepare(
          `INSERT INTO concept_nodes (
            id, course_id, lecture_id, title, summary,
            source_asset_id, source_page_start, source_page_end,
            mastery_state, exam_yield_weight, sort_order, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Untouched', ?, ?, ?, ?)`
        )
        .run(
          id,
          input.courseId,
          input.lectureId ?? null,
          input.title.trim(),
          input.summary ?? '',
          input.sourceAssetId ?? null,
          input.sourcePageStart ?? null,
          input.sourcePageEnd ?? null,
          input.examYieldWeight ?? 1.0,
          input.sortOrder ?? 0,
          now,
          now
        );

      if (input.prerequisiteIds && input.prerequisiteIds.length > 0) {
        for (const prereqId of input.prerequisiteIds) {
          addConceptEdge(input.courseId, prereqId, id);
        }
      }

      return getConcept(id)!;
    });
  }

  function updateConcept(id: string, patch: UpdateConceptPatch): ConceptNode | null {
    return db.withTransaction(() => {
      const existing = getConcept(id);
      if (!existing) {
        return null;
      }

      if (patch.lectureId !== undefined && patch.lectureId !== null) {
        assertLectureInCourse(patch.lectureId, existing.courseId);
      }
      if (patch.sourceAssetId !== undefined && patch.sourceAssetId !== null) {
        assertAssetInCourse(patch.sourceAssetId, existing.courseId);
      }

      const nextLectureId =
        patch.lectureId !== undefined ? patch.lectureId : existing.lectureId;
      const nextTitle =
        patch.title !== undefined ? patch.title.trim() : existing.title;
      const nextSummary =
        patch.summary !== undefined ? patch.summary : existing.summary;
      const nextSourceAssetId =
        patch.sourceAssetId !== undefined ? patch.sourceAssetId : existing.sourceAssetId;
      const nextSourcePageStart =
        patch.sourcePageStart !== undefined ? patch.sourcePageStart : existing.sourcePageStart;
      const nextSourcePageEnd =
        patch.sourcePageEnd !== undefined ? patch.sourcePageEnd : existing.sourcePageEnd;
      assertValidPageRange(nextSourcePageStart, nextSourcePageEnd);
      const nextExamYieldWeight =
        patch.examYieldWeight !== undefined ? patch.examYieldWeight : existing.examYieldWeight;
      const nextSortOrder =
        patch.sortOrder !== undefined ? patch.sortOrder : existing.sortOrder;

      // Hard Invariant #3: never mutate mastery_state, first_solid_at, last_verified_at, or next_review_at here.
      db.raw
        .prepare(
          `UPDATE concept_nodes SET
            lecture_id = ?,
            title = ?,
            summary = ?,
            source_asset_id = ?,
            source_page_start = ?,
            source_page_end = ?,
            exam_yield_weight = ?,
            sort_order = ?,
            updated_at = ?
          WHERE id = ?`
        )
        .run(
          nextLectureId,
          nextTitle,
          nextSummary,
          nextSourceAssetId,
          nextSourcePageStart,
          nextSourcePageEnd,
          nextExamYieldWeight,
          nextSortOrder,
          nowIso(),
          id
        );

      return getConcept(id)!;
    });
  }

  function deleteConcept(id: string): boolean {
    const res = db.raw.prepare('DELETE FROM concept_nodes WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  function getConcept(id: string): ConceptNode | null {
    const row = db.raw
      .prepare('SELECT * FROM concept_nodes WHERE id = ?')
      .get(id) as unknown as ConceptRow | undefined;
    return row ? mapConceptRow(row) : null;
  }

  function hasPath(courseId: string, fromId: string, targetId: string): boolean {
    const edgeRows = db.raw
      .prepare('SELECT prerequisite_id, dependent_id FROM concept_edges WHERE course_id = ?')
      .all(courseId) as unknown as Array<{ prerequisite_id: string; dependent_id: string }>;

    const adjacency = new Map<string, string[]>();
    for (const edge of edgeRows) {
      const list = adjacency.get(edge.prerequisite_id);
      if (list) {
        list.push(edge.dependent_id);
      } else {
        adjacency.set(edge.prerequisite_id, [edge.dependent_id]);
      }
    }

    const visited = new Set<string>();
    const queue: string[] = [fromId];
    visited.add(fromId);

    while (queue.length > 0) {
      const current = queue.shift()!;
      const neighbors = adjacency.get(current) ?? [];
      for (const next of neighbors) {
        if (next === targetId) {
          return true;
        }
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    return false;
  }

  function addConceptEdge(
    courseId: string,
    prerequisiteId: string,
    dependentId: string
  ): ConceptEdge {
    if (prerequisiteId === dependentId) {
      throw new ConceptError(
        'ERR_CONCEPT_CYCLE',
        `Self-loop edge on concept ${prerequisiteId} is not allowed.`
      );
    }

    return db.withTransaction(() => {
      const prereq = getConcept(prerequisiteId);
      const dependent = getConcept(dependentId);

      if (!prereq || prereq.courseId !== courseId) {
        throw new ConceptError(
          'ERR_CONCEPT_NOT_FOUND',
          `Prerequisite concept ${prerequisiteId} does not belong to course ${courseId}.`
        );
      }
      if (!dependent || dependent.courseId !== courseId) {
        throw new ConceptError(
          'ERR_CONCEPT_NOT_FOUND',
          `Dependent concept ${dependentId} does not belong to course ${courseId}.`
        );
      }

      const existing = db.raw
        .prepare(
          'SELECT * FROM concept_edges WHERE prerequisite_id = ? AND dependent_id = ?'
        )
        .get(prerequisiteId, dependentId) as unknown as ConceptEdgeRow | undefined;
      if (existing) {
        return mapEdgeRow(existing);
      }

      // Adding prerequisiteId -> dependentId introduces a cycle iff dependentId can already reach prerequisiteId
      if (hasPath(courseId, dependentId, prerequisiteId)) {
        throw new ConceptError(
          'ERR_CONCEPT_CYCLE',
          `Adding edge ${prerequisiteId} -> ${dependentId} would introduce a cycle in course ${courseId}.`
        );
      }

      const createdAt = nowIso();
      db.raw
        .prepare(
          `INSERT INTO concept_edges (course_id, prerequisite_id, dependent_id, created_at)
           VALUES (?, ?, ?, ?)`
        )
        .run(courseId, prerequisiteId, dependentId, createdAt);

      return {
        courseId,
        prerequisiteId,
        dependentId,
        createdAt,
      };
    });
  }

  function removeConceptEdge(
    courseId: string,
    prerequisiteId: string,
    dependentId: string
  ): boolean {
    const res = db.raw
      .prepare(
        'DELETE FROM concept_edges WHERE course_id = ? AND prerequisite_id = ? AND dependent_id = ?'
      )
      .run(courseId, prerequisiteId, dependentId);
    return Number(res.changes) > 0;
  }

  function upsertCourseConcepts(
    courseId: string,
    lectureId: string | null,
    concepts: UpsertConceptInput[]
  ): ConceptNode[] {
    return db.withTransaction(() => {
      const courseRow = db.raw
        .prepare('SELECT id FROM courses WHERE id = ?')
        .get(courseId) as unknown as { id: string } | undefined;
      if (!courseRow) {
        throw new ConceptError('ERR_COURSE_NOT_FOUND', `Course ${courseId} not found.`);
      }

      if (lectureId !== null) {
        assertLectureInCourse(lectureId, courseId);
      }

      const now = nowIso();
      const resultIds: string[] = [];
      const pendingEdges: Array<{ prereqId: string; dependentId: string }> = [];

      const findByLectureTitleStmt = db.raw.prepare(
        'SELECT id FROM concept_nodes WHERE lecture_id = ? AND LOWER(title) = LOWER(?)'
      );
      const findUnlinkedByCourseTitleStmt = db.raw.prepare(
        'SELECT id FROM concept_nodes WHERE course_id = ? AND lecture_id IS NULL AND LOWER(title) = LOWER(?)'
      );
      const findByCourseTitleStmt = db.raw.prepare(
        'SELECT id FROM concept_nodes WHERE course_id = ? AND LOWER(title) = LOWER(?)'
      );
      const updateStmt = db.raw.prepare(
        `UPDATE concept_nodes SET
          lecture_id = COALESCE(?, lecture_id), title = ?,
          summary = COALESCE(?, summary),
          source_asset_id = COALESCE(?, source_asset_id),
          source_page_start = COALESCE(?, source_page_start),
          source_page_end = COALESCE(?, source_page_end),
          exam_yield_weight = COALESCE(?, exam_yield_weight),
          sort_order = ?, updated_at = ?
        WHERE id = ?`
      );
      const insertStmt = db.raw.prepare(
        `INSERT INTO concept_nodes (
          id, course_id, lecture_id, title, summary,
          source_asset_id, source_page_start, source_page_end,
          exam_yield_weight, sort_order, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (let idx = 0; idx < concepts.length; idx++) {
        const item = concepts[idx];
        const trimmedTitle = item.title.trim();
        const sortOrder = item.sortOrder ?? idx;
        let resolvedId: string | null = null;

        if (item.sourceAssetId) {
          assertAssetInCourse(item.sourceAssetId, courseId);
        }

        if (item.id) {
          const existing = getConcept(item.id);
          if (existing && existing.courseId === courseId) {
            resolvedId = existing.id;
          }
        } else if (lectureId !== null) {
          const byLectureTitle = findByLectureTitleStmt.get(lectureId, trimmedTitle) as
            | { id: string }
            | undefined;
          if (byLectureTitle) {
            resolvedId = byLectureTitle.id;
          } else {
            const byUnlinkedTitle = findUnlinkedByCourseTitleStmt.get(courseId, trimmedTitle) as
              | { id: string }
              | undefined;
            if (byUnlinkedTitle) {
              resolvedId = byUnlinkedTitle.id;
            }
          }
        } else {
          const byCourseTitle = findByCourseTitleStmt.get(courseId, trimmedTitle) as
            | { id: string }
            | undefined;
          if (byCourseTitle) {
            resolvedId = byCourseTitle.id;
          }
        }

        if (resolvedId) {
          const existing = getConcept(resolvedId);
          assertValidPageRange(
            item.sourcePageStart ?? existing?.sourcePageStart ?? null,
            item.sourcePageEnd ?? existing?.sourcePageEnd ?? null
          );
          updateStmt.run(
            lectureId,
            trimmedTitle,
            item.summary ?? null,
            item.sourceAssetId ?? null,
            item.sourcePageStart ?? null,
            item.sourcePageEnd ?? null,
            item.examYieldWeight ?? null,
            sortOrder,
            now,
            resolvedId
          );
        } else {
          assertValidPageRange(item.sourcePageStart ?? null, item.sourcePageEnd ?? null);
          resolvedId = item.id ?? newId();
          insertStmt.run(
            resolvedId,
            courseId,
            lectureId,
            trimmedTitle,
            item.summary ?? '',
            item.sourceAssetId ?? null,
            item.sourcePageStart ?? null,
            item.sourcePageEnd ?? null,
            item.examYieldWeight ?? 1.0,
            sortOrder,
            now,
            now
          );
        }

        resultIds.push(resolvedId);

        if (item.prerequisiteIds && item.prerequisiteIds.length > 0) {
          for (const prereqId of item.prerequisiteIds) {
            pendingEdges.push({ prereqId, dependentId: resolvedId });
          }
        }
      }

      for (const edge of pendingEdges) {
        addConceptEdge(courseId, edge.prereqId, edge.dependentId);
      }

      return resultIds.map((id) => getConcept(id)!);
    });
  }

  function upsertLectureConcepts(
    lectureId: string,
    concepts: UpsertConceptInput[]
  ): ConceptNode[] {
    const lectureRow = db.raw
      .prepare('SELECT id, course_id FROM lectures WHERE id = ?')
      .get(lectureId) as unknown as { id: string; course_id: string } | undefined;

    if (!lectureRow) {
      throw new ConceptError('ERR_LECTURE_NOT_FOUND', `Lecture ${lectureId} not found.`);
    }

    return upsertCourseConcepts(lectureRow.course_id, lectureId, concepts);
  }

  function getConceptGraph(courseId: string): ConceptGraph {
    const nodeRows = db.raw
      .prepare('SELECT * FROM concept_nodes WHERE course_id = ? ORDER BY sort_order ASC, created_at ASC')
      .all(courseId) as unknown as ConceptRow[];
    const edgeRows = db.raw
      .prepare('SELECT * FROM concept_edges WHERE course_id = ? ORDER BY created_at ASC')
      .all(courseId) as unknown as ConceptEdgeRow[];
    return {
      nodes: nodeRows.map(mapConceptRow),
      edges: edgeRows.map(mapEdgeRow),
    };
  }

  function listDueColdRecalls(courseId: string, nowIsoStr: string): ConceptNode[] {
    const rows = db.raw
      .prepare(
        `SELECT * FROM concept_nodes
         WHERE course_id = ?
           AND (
             next_review_at IS NOT NULL
             OR fsrs_state_json IS NOT NULL
             OR (mastery_state IN ('Solid', 'ExamReady') AND last_verified_at IS NOT NULL AND review_interval_days > 0)
           )`
      )
      .all(courseId) as unknown as ConceptRow[];

    const dueNodes = rows
      .map(mapConceptRow)
      .filter((node) => computeConceptRetrievability(node, nowIsoStr).needsRefresh);

    return prioritizeDueColdRecalls(dueNodes, nowIsoStr);
  }

  function recordMasteryCheck(input: RecordMasteryCheckInput): RecordMasteryCheckResult {
    const checkTime = input.nowIso ?? nowIso();

    return db.withTransaction(() => {
      const concept = getConcept(input.conceptId);
      if (!concept) {
        return {
          ok: false,
          code: 'ERR_CONCEPT_NOT_FOUND',
          reason: `Concept ${input.conceptId} not found.`,
        };
      }

      // Hard Invariant: always enforce Phase 1-3 mastery verification gates before scheduling FSRS
      const transition = validateMasteryTransition({
        previousState: concept.masteryState,
        requestedState: input.requestedState,
        method: input.method,
        outcome: input.outcome,
        evidenceNote: input.evidenceNote,
        firstSolidAt: concept.firstSolidAt,
        nowIso: checkTime,
        currentReviewIntervalDays: concept.reviewIntervalDays,
      });

      if (!transition.ok) {
        return {
          ok: false,
          code: transition.code,
          reason: transition.reason,
        };
      }

      const fsrsSchedule = scheduleConceptFsrsReview({
        existingFsrsStateJson: concept.fsrsStateJson,
        method: input.method,
        outcome: input.outcome,
        requestedState: input.requestedState,
        nowIso: checkTime,
        lastVerifiedAt: concept.lastVerifiedAt,
        currentReviewIntervalDays: concept.reviewIntervalDays,
        firstSolidAt: concept.firstSolidAt,
      });

      const nextFirstSolidAt = transition.setFirstSolidAt ? checkTime : concept.firstSolidAt;

      db.raw
        .prepare(
          `UPDATE concept_nodes SET
            mastery_state = ?,
            first_solid_at = ?,
            last_verified_at = ?,
            next_review_at = ?,
            review_interval_days = ?,
            fsrs_state_json = ?,
            updated_at = ?
          WHERE id = ?`
        )
        .run(
          input.requestedState,
          nextFirstSolidAt,
          checkTime,
          fsrsSchedule.nextReviewAt,
          fsrsSchedule.reviewIntervalDays,
          fsrsSchedule.fsrsStateJson,
          checkTime,
          concept.id
        );

      const eventId = newId();
      db.raw
        .prepare(
          `INSERT INTO mastery_check_events (
            id, concept_id, session_id, method, outcome,
            previous_state, new_state, evidence_note, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          eventId,
          concept.id,
          input.sessionId,
          input.method,
          input.outcome,
          concept.masteryState,
          input.requestedState,
          input.evidenceNote.trim(),
          checkTime
        );

      let xpAwarded = 0;
      if (input.outcome === 'Pass' && input.requestedState === 'Solid') {
        const xpRes = db.raw
          .prepare(
            `INSERT OR IGNORE INTO gamification_events (id, kind, ref_id, xp_delta, created_at)
             VALUES (?, 'MasterySolid', ?, ?, ?)`
          )
          .run(newId(), concept.id, XP_REWARDS.MasterySolid, checkTime);
        if (Number(xpRes.changes) > 0) {
          xpAwarded += XP_REWARDS.MasterySolid;
        }
      } else if (input.outcome === 'Pass' && input.requestedState === 'ExamReady') {
        const xpRes = db.raw
          .prepare(
            `INSERT OR IGNORE INTO gamification_events (id, kind, ref_id, xp_delta, created_at)
             VALUES (?, 'MasteryExamReady', ?, ?, ?)`
          )
          .run(newId(), concept.id, XP_REWARDS.MasteryExamReady, checkTime);
        if (Number(xpRes.changes) > 0) {
          xpAwarded += XP_REWARDS.MasteryExamReady;
        }
      }

      const eventRow = db.raw
        .prepare('SELECT * FROM mastery_check_events WHERE id = ?')
        .get(eventId) as unknown as MasteryCheckEventRow;

      return {
        ok: true,
        concept: getConcept(concept.id)!,
        event: mapMasteryEventRow(eventRow),
        xpAwarded,
      };
    });
  }

  function listMasteryCheckEvents(conceptId: string): MasteryCheckEvent[] {
    const rows = db.raw
      .prepare('SELECT * FROM mastery_check_events WHERE concept_id = ? ORDER BY created_at DESC')
      .all(conceptId) as unknown as MasteryCheckEventRow[];
    return rows.map(mapMasteryEventRow);
  }

  function assertCourseExists(courseId: string): void {
    const row = db.raw
      .prepare('SELECT id FROM courses WHERE id = ?')
      .get(courseId) as unknown as { id: string } | undefined;
    if (!row) {
      throw new ConceptError('ERR_COURSE_NOT_FOUND', `Course ${courseId} not found.`);
    }
  }

  function assertConceptInCourse(conceptId: string, courseId: string): void {
    const row = db.raw
      .prepare('SELECT id, course_id FROM concept_nodes WHERE id = ?')
      .get(conceptId) as unknown as { id: string; course_id: string } | undefined;
    if (!row) {
      throw new ConceptError('ERR_CONCEPT_NOT_FOUND', `Concept ${conceptId} not found.`);
    }
    if (row.course_id !== courseId) {
      throw new ConceptError(
        'ERR_CROSS_COURSE_DENIED',
        `Concept ${conceptId} does not belong to course ${courseId}.`
      );
    }
  }

  function assertSessionInCourse(sessionId: string, courseId: string): void {
    const row = db.raw
      .prepare('SELECT id, course_id FROM study_sessions WHERE id = ?')
      .get(sessionId) as unknown as { id: string; course_id: string } | undefined;
    if (!row) {
      throw new ConceptError('ERR_SESSION_NOT_FOUND', `Study session ${sessionId} not found.`);
    }
    if (row.course_id !== courseId) {
      throw new ConceptError(
        'ERR_CROSS_COURSE_DENIED',
        `Study session ${sessionId} does not belong to course ${courseId}.`
      );
    }
  }

  function logAhaMoment(input: LogAhaMomentInput): AhaEntry {
    return db.withTransaction(() => {
      assertCourseExists(input.courseId);
      if (input.conceptId) {
        assertConceptInCourse(input.conceptId, input.courseId);
      }
      if (input.sessionId) {
        assertSessionInCourse(input.sessionId, input.courseId);
      }

      const id = newId();
      const now = nowIso();
      db.raw
        .prepare(
          `INSERT INTO aha_entries (
            id, course_id, concept_id, session_id,
            student_insight, trigger_analogy, markdown_export_ref,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`
        )
        .run(
          id,
          input.courseId,
          input.conceptId ?? null,
          input.sessionId ?? null,
          input.studentInsight.trim(),
          input.triggerAnalogy.trim(),
          now,
          now
        );

      const xpRefId = input.conceptId ?? id;
      db.raw
        .prepare(
          `INSERT OR IGNORE INTO gamification_events (id, kind, ref_id, xp_delta, created_at)
           VALUES (?, 'AhaEntry', ?, ?, ?)`
        )
        .run(newId(), xpRefId, XP_REWARDS.AhaEntry, now);

      const row = db.raw
        .prepare('SELECT * FROM aha_entries WHERE id = ?')
        .get(id) as unknown as AhaEntryRow;
      return mapAhaRow(row);
    });
  }

  function getAhaEntry(id: string): AhaEntry | null {
    const row = db.raw
      .prepare('SELECT * FROM aha_entries WHERE id = ?')
      .get(id) as unknown as AhaEntryRow | undefined;
    return row ? mapAhaRow(row) : null;
  }

  function updateAhaEntry(id: string, patch: UpdateAhaEntryPatch): AhaEntry | null {
    return db.withTransaction(() => {
      const existing = getAhaEntry(id);
      if (!existing) {
        return null;
      }

      if (patch.conceptId !== undefined && patch.conceptId !== null) {
        assertConceptInCourse(patch.conceptId, existing.courseId);
      }

      const nextConceptId =
        patch.conceptId !== undefined ? patch.conceptId : existing.conceptId;
      const nextInsight =
        patch.studentInsight !== undefined
          ? patch.studentInsight.trim()
          : existing.studentInsight;
      const nextAnalogy =
        patch.triggerAnalogy !== undefined
          ? patch.triggerAnalogy.trim()
          : existing.triggerAnalogy;

      db.raw
        .prepare(
          `UPDATE aha_entries SET
            concept_id = ?,
            student_insight = ?,
            trigger_analogy = ?,
            updated_at = ?
          WHERE id = ?`
        )
        .run(nextConceptId, nextInsight, nextAnalogy, nowIso(), id);

      return getAhaEntry(id)!;
    });
  }

  function deleteAhaEntry(id: string): boolean {
    const res = db.raw.prepare('DELETE FROM aha_entries WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  function listAhaEntries(courseId?: string): AhaEntry[] {
    const rows = (
      courseId
        ? db.raw
            .prepare('SELECT * FROM aha_entries WHERE course_id = ? ORDER BY created_at ASC, id ASC')
            .all(courseId)
        : db.raw.prepare('SELECT * FROM aha_entries ORDER BY created_at ASC, id ASC').all()
    ) as unknown as AhaEntryRow[];
    return rows.map(mapAhaRow);
  }

  function listAhaEntriesByConcept(conceptId: string): AhaEntry[] {
    const rows = db.raw
      .prepare('SELECT * FROM aha_entries WHERE concept_id = ? ORDER BY created_at DESC, id DESC')
      .all(conceptId) as unknown as AhaEntryRow[];
    return rows.map(mapAhaRow);
  }

  function searchAhaEntries(filters?: SearchAhaEntriesFilters): EnrichedAhaEntry[] {
    const conditions: string[] = [];
    const params: string[] = [];

    if (filters?.courseId) {
      conditions.push('a.course_id = ?');
      params.push(filters.courseId);
    }
    if (filters?.conceptId) {
      conditions.push('a.concept_id = ?');
      params.push(filters.conceptId);
    }

    const trimmedQuery = filters?.query?.trim() ?? '';
    if (trimmedQuery.length > 0) {
      const tokens = trimmedQuery.split(/\s+/).filter(Boolean);
      for (const token of tokens) {
        const pattern = `%${escapeSqlLike(token.toLowerCase())}%`;
        conditions.push(
          `(LOWER(a.student_insight) LIKE ? ESCAPE '\\' OR LOWER(a.trigger_analogy) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(cn.title, '')) LIKE ? ESCAPE '\\' OR LOWER(c.code) LIKE ? ESCAPE '\\' OR LOWER(c.name) LIKE ? ESCAPE '\\')`
        );
        params.push(pattern, pattern, pattern, pattern, pattern);
      }
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db.raw
      .prepare(
        `SELECT a.*, c.code AS course_code, c.name AS course_name, cn.title AS concept_title
         FROM aha_entries a
         INNER JOIN courses c ON c.id = a.course_id
         LEFT JOIN concept_nodes cn ON cn.id = a.concept_id
         ${whereClause}
         ORDER BY a.created_at DESC, a.id DESC`
      )
      .all(...params) as unknown as EnrichedAhaEntryRow[];

    return rows.map(mapEnrichedAhaRow);
  }

  return {
    createConcept,
    updateConcept,
    deleteConcept,
    upsertLectureConcepts,
    upsertCourseConcepts,
    addConceptEdge,
    removeConceptEdge,
    getConcept,
    getConceptGraph,
    listDueColdRecalls,
    recordMasteryCheck,
    listMasteryCheckEvents,
    logAhaMoment,
    getAhaEntry,
    updateAhaEntry,
    deleteAhaEntry,
    listAhaEntries,
    listAhaEntriesByConcept,
    searchAhaEntries,
  };
}
