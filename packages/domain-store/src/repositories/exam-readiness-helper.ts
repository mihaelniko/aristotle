import {
  computeExamReadiness,
  type ExamReadinessBreakdown,
} from '../calculators/readiness.js';
import type { AristotleDb } from '../db.js';
import { nowIso } from '../ids.js';
import { mapConceptRow, type ConceptNode, type ConceptRow } from './concept-repo.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ExamReadinessTarget {
  id: string;
  courseId: string;
  examAt: string;
  passThreshold: number | null;
}

export interface ExamReadinessForExamResult {
  coveredConcepts: ConceptNode[];
  daysRemaining: number;
  coldRecallPassRatePct: number | null;
  readiness: ExamReadinessBreakdown;
}

/**
 * Resolves the authoritative set of concepts covered by an exam:
 * union of direct `exam_concepts` and `exam_lectures`-linked concepts (deduplicated by id),
 * falling back to all `concept_nodes` in `courseId` only when that union is empty.
 */
export function resolveExamCoveredConcepts(
  db: AristotleDb,
  examId: string,
  courseId: string
): ConceptNode[] {
  const directRows = db.raw
    .prepare(
      `SELECT cn.* FROM concept_nodes cn
       INNER JOIN exam_concepts ec ON ec.concept_id = cn.id
       WHERE ec.exam_id = ?
       ORDER BY cn.exam_yield_weight DESC, cn.sort_order ASC, cn.created_at ASC`
    )
    .all(examId) as unknown as ConceptRow[];

  const lectureRows = db.raw
    .prepare(
      `SELECT cn.* FROM concept_nodes cn
       INNER JOIN exam_lectures el ON el.lecture_id = cn.lecture_id
       WHERE el.exam_id = ?
       ORDER BY cn.exam_yield_weight DESC, cn.sort_order ASC, cn.created_at ASC`
    )
    .all(examId) as unknown as ConceptRow[];

  const byId = new Map<string, ConceptNode>();
  for (const row of directRows) {
    if (!byId.has(row.id)) {
      byId.set(row.id, mapConceptRow(row));
    }
  }
  for (const row of lectureRows) {
    if (!byId.has(row.id)) {
      byId.set(row.id, mapConceptRow(row));
    }
  }

  if (byId.size > 0) {
    return Array.from(byId.values());
  }

  const courseRows = db.raw
    .prepare(
      `SELECT * FROM concept_nodes
       WHERE course_id = ?
       ORDER BY sort_order ASC, created_at ASC`
    )
    .all(courseId) as unknown as ConceptRow[];

  return courseRows.map(mapConceptRow);
}

/**
 * Single authoritative exam readiness computation shared by Dashboard Today Queue,
 * Analytics Overview, Exam Hub summaries, Exam Blueprint detail, and GET /exams/:id/readiness.
 */
export function computeExamReadinessForExam(
  db: AristotleDb,
  exam: ExamReadinessTarget,
  nowIsoStr = nowIso()
): ExamReadinessForExamResult {
  const parsedNowMs = Date.parse(nowIsoStr);
  const nowMs = Number.isNaN(parsedNowMs) ? Date.now() : parsedNowMs;
  const effectiveNowIso = Number.isNaN(parsedNowMs)
    ? nowIso()
    : new Date(parsedNowMs).toISOString();

  const examMs = Date.parse(exam.examAt);
  const daysRemaining = Number.isNaN(examMs)
    ? 0
    : Math.max(0, Math.ceil((examMs - nowMs) / DAY_MS));

  const coveredConcepts = resolveExamCoveredConcepts(db, exam.id, exam.courseId);

  let coldRecallPassRatePct: number | null = null;
  if (coveredConcepts.length > 0) {
    const placeholders = coveredConcepts.map(() => '?').join(', ');
    const recallRows = db.raw
      .prepare(
        `SELECT outcome FROM mastery_check_events
         WHERE method = 'ColdRecall' AND concept_id IN (${placeholders})`
      )
      .all(...coveredConcepts.map((c) => c.id)) as unknown as Array<{
      outcome: 'Pass' | 'Partial' | 'Fail';
    }>;

    if (recallRows.length > 0) {
      let weightedPasses = 0;
      for (const row of recallRows) {
        if (row.outcome === 'Pass') weightedPasses += 1;
        else if (row.outcome === 'Partial') weightedPasses += 0.5;
      }
      coldRecallPassRatePct = Math.round((weightedPasses / recallRows.length) * 10000) / 100;
    }
  }

  const attemptRows = db.raw
    .prepare(
      `SELECT score_obtained, score_max FROM exam_attempts
       WHERE exam_id = ?
         AND status = 'Graded'
         AND score_obtained IS NOT NULL
         AND score_max IS NOT NULL
         AND score_max > 0`
    )
    .all(exam.id) as unknown as Array<{
    score_obtained: number;
    score_max: number;
  }>;

  const readiness = computeExamReadiness({
    concepts: coveredConcepts.map((c) => ({
      id: c.id,
      title: c.title,
      masteryState: c.masteryState,
      examYieldWeight: c.examYieldWeight,
      nextReviewAt: c.nextReviewAt,
    })),
    practiceAttempts: attemptRows.map((a) => ({
      scoreObtained: a.score_obtained,
      scoreMax: a.score_max,
    })),
    coldRecallPassRatePct,
    daysRemaining,
    passThreshold: exam.passThreshold,
    nowIso: effectiveNowIso,
  });

  return {
    coveredConcepts,
    daysRemaining,
    coldRecallPassRatePct,
    readiness,
  };
}
