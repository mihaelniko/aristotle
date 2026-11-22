import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  computeExamReadiness,
  evaluateTueGrading,
  nowIso,
  type Course,
  type DomainStore,
  type Exam,
  type ExamReadinessBreakdown,
  type RankedCatchUpItem,
  type RecordedGrade,
  type StreakRow,
  type StreakSummary,
} from '@aristotle/domain-store';
import type { AllowedAids, ExamKind, MasteryState } from '@aristotle/shared';
import { parseBody, parseQuery } from '../http-utils.js';
import { NotifierService } from '../services/notifier-service.js';

export interface AnalyticsRouteDeps {
  store: DomainStore;
  notifier?: NotifierService;
  enableTestHooks?: boolean;
}

const OverviewQuerySchema = z.object({
  nowIso: z.string().min(10).optional(),
});

const SnoozeBodySchema = z.object({
  minutes: z.number().int().min(5).max(1440),
  nowIso: z.string().min(10).optional(),
});

const RunCheckBodySchema = z.object({
  nowIso: z.string().min(10).optional(),
});

const SeedAbsenceBodySchema = z.object({
  daysAgo: z.number().int().min(1).max(30),
  priorStreakCount: z.number().int().min(0).default(5),
  priorFreezeTokens: z.number().int().min(0).max(2).default(1),
  nowIso: z.string().min(10).optional(),
});

const DAY_MS = 24 * 60 * 60 * 1000;

interface ExamConceptSnapshot {
  id: string;
  title: string;
  mastery_state: MasteryState;
  exam_yield_weight: number;
  next_review_at: string | null;
}

export interface AnalyticsOverviewExamItem {
  examId: string;
  courseId: string;
  courseCode: string;
  courseName: string;
  title: string;
  kind: ExamKind;
  examAt: string;
  daysRemaining: number;
  allowedAids: AllowedAids;
  passThreshold: number | null;
  conceptCount: number;
  readiness: ExamReadinessBreakdown;
  weakConcepts: Array<{
    id: string;
    title: string;
    masteryState: MasteryState;
    examYieldWeight: number;
  }>;
  passFloorAlert: {
    hasRisk: boolean;
    violatedFloors: string[];
    warning: string | null;
  };
}

export interface AnalyticsOverviewPayload {
  generatedAt: string;
  dayDate: string;
  streak: StreakSummary & {
    nextFreezeInDays: number;
    lastActiveDayDate: string | null;
    inactiveDays: number;
    recentDays: StreakRow[];
  };
  triage: {
    openCount: number;
    inactiveDays: number;
    shouldOfferTriage: boolean;
    reason: string | null;
    totalEstMinutes: number;
    items: Array<RankedCatchUpItem & { courseCode: string; courseName: string }>;
    byTier: {
      Critical: Array<RankedCatchUpItem & { courseCode: string; courseName: string }>;
      Important: Array<RankedCatchUpItem & { courseCode: string; courseName: string }>;
      Skippable: Array<RankedCatchUpItem & { courseCode: string; courseName: string }>;
    };
  };
  examReadiness: AnalyticsOverviewExamItem[];
  quartileForecast: {
    activeQuartileLabel: string | null;
    totalCourses: number;
    totalConcepts: number;
    solidOrExamReadyConcepts: number;
    overallMasteryPct: number;
    weeklyActiveMinutes: number;
    quartileActiveMinutes: number;
    highRiskExamCount: number;
  };
  recommendedWinTarget: {
    courseId: string;
    courseCode: string;
    conceptId?: string;
    title: string;
    reason: string;
  } | null;
}

function buildCalmTriageReason(
  openCount: number,
  inactiveDays: number,
  totalEstMinutes: number
): string | null {
  if (inactiveDays >= 3 && openCount >= 3) {
    return `${inactiveDays} days since your last session and ${openCount} open items (~${totalEstMinutes} min) waiting — let's sort what matters most calmly.`;
  }
  if (inactiveDays >= 3) {
    return `${inactiveDays} days since your last study session — let's ease back in with zero guilt and pick one clear step.`;
  }
  if (openCount >= 3) {
    return `${openCount} open catch-up items (~${totalEstMinutes} min) have gathered — keep what unlocks upcoming exams and let low-yield extras go.`;
  }
  return null;
}

function resolveExamPassFloorAlert(
  course: Course,
  courseExams: Exam[],
  exam: Exam,
  readiness: ExamReadinessBreakdown
): { hasRisk: boolean; violatedFloors: string[]; warning: string | null } {
  const recordedGrades: RecordedGrade[] = [];
  const recordedComponentIds = new Set<string>();

  for (const component of course.gradingRules.components) {
    const matchingExamScores: number[] = [];
    for (const candidate of courseExams) {
      if (candidate.recordedGrade === null) continue;
      if (
        (component.category === 'FinalExam' &&
          (candidate.kind === 'Final' || candidate.kind === 'Resit')) ||
        (component.category === 'Midterm' && candidate.kind === 'Midterm') ||
        (component.category === 'WeeklyQuiz' && candidate.kind === 'Quiz')
      ) {
        matchingExamScores.push(candidate.recordedGrade);
      }
    }
    if (matchingExamScores.length > 0) {
      recordedGrades.push({ componentId: component.id, scores: matchingExamScores });
      recordedComponentIds.add(component.id);
    }
  }

  const weightedComponents = course.gradingRules.components.filter((c) => c.weightPct > 0);
  const allWeightedComponentsRecorded =
    weightedComponents.length > 0 &&
    weightedComponents.every((c) => recordedComponentIds.has(c.id));

  const recordedPassThresholds = course.gradingRules.passThresholds.filter((threshold) => {
    if (threshold.scope === 'component' && threshold.componentId) {
      return recordedComponentIds.has(threshold.componentId);
    }
    if (threshold.scope === 'overall') {
      return allWeightedComponentsRecorded;
    }
    return false;
  });

  const filteredComponents = course.gradingRules.components.filter((c) =>
    recordedComponentIds.has(c.id)
  );
  const masteryCtx = {
    verifiedExamMasteryPct: Math.round(readiness.weightedMasteryPct),
  };

  const recordedEvaluation =
    recordedGrades.length > 0
      ? evaluateTueGrading(
          {
            components: filteredComponents,
            passThresholds: recordedPassThresholds,
          },
          recordedGrades,
          masteryCtx
        )
      : null;

  const violatedFloors = [...(recordedEvaluation?.violatedFloors ?? [])];

  // Check for high coursework/quiz vs low exam mastery illusion-of-competence risk
  // without synthesizing false 0.00 violations for unrecorded exam components.
  let illusionWarning =
    recordedEvaluation?.passRiskWarning?.includes('Illusion-of-competence')
      ? recordedEvaluation.passRiskWarning
      : null;

  if (
    !illusionWarning &&
    recordedGrades.length > 0 &&
    course.gradingRules.passThresholds.some(
      (t) => t.scope === 'component' && Boolean(t.componentId)
    )
  ) {
    const illusionCheck = evaluateTueGrading(
      {
        components: filteredComponents,
        passThresholds: [
          { scope: 'component', componentId: recordedGrades[0]!.componentId, minGrade: 0 },
        ],
      },
      recordedGrades,
      masteryCtx
    );
    if (illusionCheck.passRiskWarning?.includes('Illusion-of-competence')) {
      illusionWarning = illusionCheck.passRiskWarning;
    }
  }

  if (violatedFloors.length > 0) {
    return {
      hasRisk: true,
      violatedFloors,
      warning:
        recordedEvaluation?.passRiskWarning ??
        `Pass floor violated: ${violatedFloors.join('; ')}.`,
    };
  }

  const practiceBelowFloor =
    readiness.practiceAccuracyPct !== null &&
    exam.passThreshold !== null &&
    readiness.practiceAccuracyPct < exam.passThreshold * 10;

  if (readiness.passRiskLevel === 'High' || practiceBelowFloor) {
    const floorLabel =
      exam.passThreshold !== null
        ? `${exam.title} (min ${exam.passThreshold.toFixed(1)} pass floor)`
        : `${exam.title} (pass-rule risk)`;
    const warning =
      exam.passThreshold !== null
        ? `TU/e pass floor alert: ${exam.title} requires >= ${exam.passThreshold.toFixed(1)}, while current readiness is ${Math.round(readiness.overallReadinessPct)}% (${readiness.weakConceptCount} weak concept(s)).`
        : `TU/e pass-rule alert: ${readiness.passRiskReason}`;
    return {
      hasRisk: true,
      violatedFloors: [floorLabel],
      warning,
    };
  }

  if (illusionWarning) {
    return {
      hasRisk: true,
      violatedFloors: [],
      warning: illusionWarning,
    };
  }

  return {
    hasRisk: false,
    violatedFloors: [],
    warning: null,
  };
}

export async function registerAnalyticsRoutes(
  app: FastifyInstance,
  deps: AnalyticsRouteDeps
): Promise<void> {
  app.get('/api/v1/analytics/overview', async (request): Promise<AnalyticsOverviewPayload> => {
    const query = parseQuery(OverviewQuerySchema, request.query);
    const nowIsoStr = query.nowIso ?? nowIso();
    const dayDate = nowIsoStr.slice(0, 10);
    const parsedNowMs = Date.parse(nowIsoStr);
    const nowMs = Number.isNaN(parsedNowMs) ? Date.now() : parsedNowMs;

    const todayQueue = deps.store.queue.buildTodayQueue(nowIsoStr);
    const inactivity = deps.store.queue.getInactivitySummary(nowIsoStr);
    const recentDays = deps.store.queue.listRecentStreakDays(14);

    const nextFreezeInDays =
      todayQueue.streak.freezeTokensBalance >= 2
        ? 0
        : 5 - (todayQueue.streak.streakCount % 5);

    const courses = deps.store.academic.listCourses({ includeArchived: false });
    const courseById = new Map(courses.map((c) => [c.id, c]));

    // Ranked open catch-up items enriched with course metadata
    const rankedCatchUp = deps.store.queue.getRankedCatchUpItems();
    const enrichedTriageItems = rankedCatchUp.map((item) => {
      const course = courseById.get(item.courseId);
      return {
        ...item,
        courseCode: course?.code ?? '',
        courseName: course?.name ?? '',
      };
    });
    const totalEstMinutes = enrichedTriageItems.reduce((sum, item) => sum + item.estMinutes, 0);
    const triageReason = buildCalmTriageReason(
      inactivity.openCatchUpCount,
      inactivity.inactiveDays,
      totalEstMinutes
    );

    // Upcoming exams across non-archived courses
    const examConceptStmt = deps.store.db.raw.prepare(
      `SELECT cn.id, cn.title, cn.mastery_state, cn.exam_yield_weight, cn.next_review_at
       FROM concept_nodes cn
       INNER JOIN exam_concepts ec ON ec.concept_id = cn.id
       WHERE ec.exam_id = ?`
    );
    const examLectureConceptStmt = deps.store.db.raw.prepare(
      `SELECT cn.id, cn.title, cn.mastery_state, cn.exam_yield_weight, cn.next_review_at
       FROM concept_nodes cn
       INNER JOIN exam_lectures el ON el.lecture_id = cn.lecture_id
       WHERE el.exam_id = ?`
    );
    const courseConceptStmt = deps.store.db.raw.prepare(
      `SELECT id, title, mastery_state, exam_yield_weight, next_review_at
       FROM concept_nodes
       WHERE course_id = ?`
    );
    const attemptStmt = deps.store.db.raw.prepare(
      `SELECT score_obtained, score_max FROM exam_attempts
       WHERE exam_id = ? AND status = 'Graded' AND score_obtained IS NOT NULL AND score_max IS NOT NULL`
    );

    const examReadiness: AnalyticsOverviewExamItem[] = [];
    const examsByCourse = new Map<string, Exam[]>();
    const allUpcomingExams: Array<{ course: Course; exam: Exam }> = [];

    for (const course of courses) {
      const courseExams = deps.store.academic.listExams(course.id);
      examsByCourse.set(course.id, courseExams);
      for (const exam of courseExams) {
        if (exam.status === 'Upcoming' || exam.status === 'InRampUp') {
          allUpcomingExams.push({ course, exam });
        }
      }
    }

    allUpcomingExams.sort((a, b) => a.exam.examAt.localeCompare(b.exam.examAt));

    for (const { course, exam } of allUpcomingExams) {
      const examMs = Date.parse(exam.examAt);
      const daysRemaining = Number.isNaN(examMs)
        ? 0
        : Math.max(0, Math.ceil((examMs - nowMs) / DAY_MS));

      let conceptRows = examConceptStmt.all(exam.id) as unknown as ExamConceptSnapshot[];
      if (conceptRows.length === 0) {
        conceptRows = examLectureConceptStmt.all(exam.id) as unknown as ExamConceptSnapshot[];
      }
      if (conceptRows.length === 0) {
        conceptRows = courseConceptStmt.all(exam.courseId) as unknown as ExamConceptSnapshot[];
      }

      const attemptRows = attemptStmt.all(exam.id) as unknown as Array<{
        score_obtained: number;
        score_max: number;
      }>;

      let coldRecallPassRatePct: number | null = null;
      if (conceptRows.length > 0) {
        const placeholders = conceptRows.map(() => '?').join(', ');
        const recallRows = deps.store.db.raw
          .prepare(
            `SELECT outcome FROM mastery_check_events
             WHERE method = 'ColdRecall' AND concept_id IN (${placeholders})`
          )
          .all(...conceptRows.map((c) => c.id)) as unknown as Array<{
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

      const readiness = computeExamReadiness({
        concepts: conceptRows.map((c) => ({
          id: c.id,
          title: c.title,
          masteryState: c.mastery_state,
          examYieldWeight: c.exam_yield_weight,
          nextReviewAt: c.next_review_at,
        })),
        practiceAttempts: attemptRows.map((a) => ({
          scoreObtained: a.score_obtained,
          scoreMax: a.score_max,
        })),
        coldRecallPassRatePct,
        daysRemaining,
        passThreshold: exam.passThreshold,
        nowIso: nowIsoStr,
      });

      const weakConcepts = conceptRows
        .filter(
          (c) =>
            c.mastery_state === 'Untouched' ||
            c.mastery_state === 'Exposed' ||
            c.mastery_state === 'Shaky'
        )
        .sort((a, b) => {
          if (b.exam_yield_weight !== a.exam_yield_weight) {
            return b.exam_yield_weight - a.exam_yield_weight;
          }
          return a.title.localeCompare(b.title);
        })
        .map((c) => ({
          id: c.id,
          title: c.title,
          masteryState: c.mastery_state,
          examYieldWeight: c.exam_yield_weight,
        }));

      const passFloorAlert = resolveExamPassFloorAlert(
        course,
        examsByCourse.get(course.id) ?? [],
        exam,
        readiness
      );

      examReadiness.push({
        examId: exam.id,
        courseId: course.id,
        courseCode: course.code,
        courseName: course.name,
        title: exam.title,
        kind: exam.kind,
        examAt: exam.examAt,
        daysRemaining,
        allowedAids: exam.allowedAids,
        passThreshold: exam.passThreshold,
        conceptCount: conceptRows.length,
        readiness,
        weakConcepts,
        passFloorAlert,
      });
    }

    // Quartile Forecast
    const quartiles = deps.store.academic.listQuartiles();
    const activeQuartile = quartiles.find((q) => q.status === 'Active') ?? quartiles[0] ?? null;
    const activeQuartileLabel = activeQuartile
      ? `Q${activeQuartile.number} (${activeQuartile.startDate} – ${activeQuartile.endDate})`
      : null;

    let totalConcepts = 0;
    let solidOrExamReadyConcepts = 0;
    for (const course of courses) {
      const graph = deps.store.concepts.getConceptGraph(course.id);
      totalConcepts += graph.nodes.length;
      for (const node of graph.nodes) {
        if (node.masteryState === 'Solid' || node.masteryState === 'ExamReady') {
          solidOrExamReadyConcepts += 1;
        }
      }
    }
    const overallMasteryPct =
      totalConcepts > 0 ? Math.round((solidOrExamReadyConcepts / totalConcepts) * 100) : 0;
    const highRiskExamCount = examReadiness.filter(
      (item) => item.readiness.passRiskLevel === 'High' || item.passFloorAlert.hasRisk
    ).length;

    // Recommended 15-Min Minimum Viable Win target
    let recommendedWinTarget: AnalyticsOverviewPayload['recommendedWinTarget'] = null;
    if (todayQueue.dueRecalls.length > 0) {
      const due = todayQueue.dueRecalls[0]!;
      recommendedWinTarget = {
        courseId: due.courseId,
        courseCode: due.courseCode,
        conceptId: due.conceptId,
        title: due.title,
        reason: 'Due cold recall refresh',
      };
    } else {
      const topCritical = enrichedTriageItems.find((i) => i.triageTier === 'Critical');
      const priorityCourseId = topCritical?.courseId ?? examReadiness[0]?.courseId ?? courses[0]?.id;
      const priorityCourse = priorityCourseId ? courseById.get(priorityCourseId) : undefined;

      if (priorityCourse) {
        const graph = deps.store.concepts.getConceptGraph(priorityCourse.id);
        const shakyOrUntouched = graph.nodes
          .filter((n) => n.masteryState === 'Shaky' || n.masteryState === 'Untouched')
          .sort((a, b) => b.examYieldWeight - a.examYieldWeight || a.title.localeCompare(b.title))[0];

        if (shakyOrUntouched) {
          recommendedWinTarget = {
            courseId: priorityCourse.id,
            courseCode: priorityCourse.code,
            conceptId: shakyOrUntouched.id,
            title: shakyOrUntouched.title,
            reason: topCritical
              ? 'Calm step toward top catch-up course'
              : examReadiness[0]
                ? `High-yield weak concept for ${examReadiness[0].title}`
                : 'Quick 15-minute mastery step',
          };
        } else {
          recommendedWinTarget = {
            courseId: priorityCourse.id,
            courseCode: priorityCourse.code,
            title: priorityCourse.name,
            reason: 'Quick 15-minute focus win',
          };
        }
      }
    }

    return {
      generatedAt: nowIsoStr,
      dayDate,
      streak: {
        ...todayQueue.streak,
        nextFreezeInDays,
        lastActiveDayDate: inactivity.lastActiveDayDate,
        inactiveDays: inactivity.inactiveDays,
        recentDays,
      },
      triage: {
        openCount: inactivity.openCatchUpCount,
        inactiveDays: inactivity.inactiveDays,
        shouldOfferTriage: inactivity.shouldOfferTriage,
        reason: triageReason,
        totalEstMinutes,
        items: enrichedTriageItems,
        byTier: {
          Critical: enrichedTriageItems.filter((i) => i.triageTier === 'Critical'),
          Important: enrichedTriageItems.filter((i) => i.triageTier === 'Important'),
          Skippable: enrichedTriageItems.filter((i) => i.triageTier === 'Skippable'),
        },
      },
      examReadiness,
      quartileForecast: {
        activeQuartileLabel,
        totalCourses: courses.length,
        totalConcepts,
        solidOrExamReadyConcepts,
        overallMasteryPct,
        weeklyActiveMinutes: todayQueue.weeklyActiveMinutes,
        quartileActiveMinutes: todayQueue.quartileActiveMinutes,
        highRiskExamCount,
      },
      recommendedWinTarget,
    };
  });

  // ── Test-only Streak Absence Seed Hook ────────────────────────────────────
  if (deps.enableTestHooks) {
    app.post('/api/v1/__test/streak/seed-absence', async (request) => {
      const body = parseBody(SeedAbsenceBodySchema, request.body ?? {});
      const baseIso = body.nowIso ?? nowIso();
      const baseMs = Date.parse(baseIso);
      const effectiveBaseMs = Number.isNaN(baseMs) ? Date.now() : baseMs;
      const targetDayDate = new Date(effectiveBaseMs - body.daysAgo * DAY_MS)
        .toISOString()
        .slice(0, 10);

      const seededRow = deps.store.queue.seedStreakLedgerDay(
        {
          dayDate: targetDayDate,
          activeStudySec: 1200,
          winSessionCompleted: false,
          dailyGoalMet: true,
          freezeTokenUsed: false,
          freezeTokensBalance: body.priorFreezeTokens,
          streakCount: body.priorStreakCount,
          xpEarned: 25,
        },
        { clearAfterDayDate: true }
      );

      return { ok: true, seededRow };
    });
  }

  // ── Anti-Grind Gamification & Weekly Quests ───────────────────────────────
  app.get('/api/v1/gamification', async (request) => {
    const query = parseQuery(OverviewQuerySchema, request.query);
    return deps.store.gamification.getGamificationSummary(query.nowIso);
  });

  // ── Proactive Fedora Desktop Notifications ────────────────────────────────
  const activeNotifier =
    deps.notifier ??
    new NotifierService({
      store: deps.store,
      enabled: false,
    });

  const parseOptionalDate = (iso?: string): Date => {
    if (!iso) return new Date();
    const ms = Date.parse(iso);
    return Number.isNaN(ms) ? new Date() : new Date(ms);
  };

  app.get('/api/v1/notifications/status', async (request) => {
    const query = parseQuery(OverviewQuerySchema, request.query);
    return activeNotifier.getStatus(parseOptionalDate(query.nowIso));
  });

  app.post('/api/v1/notifications/snooze', async (request) => {
    const body = parseBody(SnoozeBodySchema, request.body ?? {});
    const nowDate = parseOptionalDate(body.nowIso);
    activeNotifier.snooze(body.minutes, nowDate);
    return activeNotifier.getStatus(nowDate);
  });

  app.post('/api/v1/notifications/run-check', async (request) => {
    const body = parseBody(RunCheckBodySchema, request.body ?? {});
    const nowDate = parseOptionalDate(body.nowIso);
    return activeNotifier.runCheck(nowDate);
  });
}
