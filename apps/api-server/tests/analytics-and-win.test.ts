import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MockRuntimeAdapter } from '@aristotle/agent-runtime';
import { buildApiServer } from '../src/app.js';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) {
    await fn();
  }
});

async function createAnalyticsFixture(options?: { enableTestHooks?: boolean }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-analytics-win-'));
  const app = await buildApiServer({
    dataRoot: dir,
    runtimeAdapter: new MockRuntimeAdapter({ scriptedReplies: ['Let us take one calm step!'] }),
    bindHost: '127.0.0.1',
    port: 0,
    enableTestHooks: options?.enableTestHooks ?? true,
  });
  await app.listen({ host: '127.0.0.1', port: 0 });

  cleanups.push(async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const qRes = await app.inject({
    method: 'POST',
    url: '/api/v1/quartiles',
    payload: {
      academicYearLabel: '2026-2027',
      number: 2,
      startDate: '2026-11-09',
      endDate: '2027-01-24',
      examStartDate: '2027-01-11',
      examEndDate: '2027-01-24',
      status: 'Active',
    },
  });
  const quartile = qRes.json();

  const c1Res = await app.inject({
    method: 'POST',
    url: '/api/v1/courses',
    payload: {
      quartileId: quartile.id,
      code: '2IT60',
      name: 'Logic and Set Theory',
      ects: 5,
      archetype: 'MathTheory',
      gradingRules: {
        components: [
          { id: 'hw', name: 'Weekly Homework', category: 'Homework', weightPct: 30, dropLowestK: 0 },
          { id: 'final', name: 'Final Exam', category: 'FinalExam', weightPct: 70, dropLowestK: 0 },
        ],
        passThresholds: [
          { scope: 'component', componentId: 'final', minGrade: 5.0 },
          { scope: 'overall', minGrade: 5.5 },
        ],
      },
    },
  });
  const course1 = c1Res.json();

  const concept1 = (
    await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course1.id}/concepts`,
      payload: {
        title: 'Structural Induction',
        summary: 'Induction over recursive definitions',
        examYieldWeight: 2.0,
      },
    })
  ).json();

  const concept2 = (
    await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course1.id}/concepts`,
      payload: {
        title: 'Predicate Logic Quantifiers',
        summary: 'Prenex normal form and quantifier negation',
        examYieldWeight: 1.5,
      },
    })
  ).json();

  return { dir, app, quartile, course1, concept1, concept2 };
}

describe('Analytics Overview, Streaks with Grace/Freeze, Calm Triage & 15-Min Win (Task 3.3)', () => {
  it('starts LowEnergyWin sessions directly in CoreWork and applies learnerProfile.idleTimeoutSec', async () => {
    const { app, course1, concept1 } = await createAnalyticsFixture();

    const patchProfile = await app.inject({
      method: 'PATCH',
      url: '/api/v1/learner-profile',
      payload: {
        idleTimeoutSec: 420,
        pacingProfile: { comfortableSessionMinutes: 60 },
      },
    });
    expect(patchProfile.statusCode).toBe(200);
    expect(patchProfile.json().idleTimeoutSec).toBe(420);
    expect(patchProfile.json().pacingProfile.comfortableSessionMinutes).toBe(60);

    const lowWinRes = await app.inject({
      method: 'POST',
      url: '/api/v1/sessions',
      payload: {
        courseId: course1.id,
        mode: 'LowEnergyWin',
        targetConceptIds: [concept1.id],
      },
    });
    expect(lowWinRes.statusCode).toBe(201);
    const lowWin = lowWinRes.json();
    expect(lowWin.mode).toBe('LowEnergyWin');
    expect(lowWin.stage).toBe('CoreWork');
    expect(lowWin.energyLevel).toBe('Low');
    expect(lowWin.targetDurationMin).toBe(15);
    expect(lowWin.idleTimeoutSec).toBe(420);

    const normalRes = await app.inject({
      method: 'POST',
      url: '/api/v1/sessions',
      payload: {
        courseId: course1.id,
        mode: 'LectureLearning',
      },
    });
    expect(normalRes.statusCode).toBe(201);
    const normal = normalRes.json();
    expect(normal.stage).toBe('Setup');
    expect(normal.targetDurationMin).toBe(60);
    expect(normal.idleTimeoutSec).toBe(420);
  });

  it('returns transparent exam readiness, TU/e pass-floor alert, and zero-guilt initial state on fresh DB', async () => {
    const { app, course1, concept1, concept2 } = await createAnalyticsFixture();
    const now = '2026-11-21T10:00:00.000Z';

    const examRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course1.id}/exams`,
      payload: {
        kind: 'Final',
        title: '2IT60 Final Exam',
        examAt: '2026-11-26T09:00:00.000Z',
        durationMinutes: 180,
        allowedAids: 'ClosedBook',
        passThreshold: 5.0,
        rampUpLeadDays: 14,
        conceptIds: [concept1.id, concept2.id],
      },
    });
    expect(examRes.statusCode).toBe(201);
    const exam = examRes.json();

    // Seed a ColdRecall mastery check event on concept1 (Fail -> Shaky) and a graded attempt
    const session = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/sessions',
        payload: { courseId: course1.id, mode: 'ExamPrepCoached', linkedExamId: exam.id },
      })
    ).json();

    app.aristotleStore.concepts.recordMasteryCheck({
      conceptId: concept1.id,
      sessionId: session.id,
      method: 'ColdRecall',
      outcome: 'Fail',
      requestedState: 'Shaky',
      evidenceNote: 'Missed induction hypothesis step.',
    });

    const attempt = app.aristotleStore.exams.startExamAttempt(exam.id, {
      provenance: 'PastExam',
      mode: 'TimedSimulation',
    });
    app.aristotleStore.exams.submitExamAttempt(attempt.id, { timeSpentSec: 1200 });
    app.aristotleStore.exams.recordExamPostmortem(attempt.id, {
      scoreObtained: 4,
      scoreMax: 10,
      gradedItems: [
        { questionRef: 'Q1', pointsAwarded: 4, pointsPossible: 10, feedbackMd: 'Incomplete proof' },
      ],
      errorTags: [],
    });

    const overviewRes = await app.inject({
      method: 'GET',
      url: `/api/v1/analytics/overview?nowIso=${encodeURIComponent(now)}`,
    });
    expect(overviewRes.statusCode).toBe(200);
    const overview = overviewRes.json();

    expect(overview.dayDate).toBe('2026-11-21');
    expect(overview.streak.inactiveDays).toBe(0);
    expect(overview.triage.shouldOfferTriage).toBe(false);
    expect(overview.examReadiness).toHaveLength(1);

    const card = overview.examReadiness[0];
    expect(card.examId).toBe(exam.id);
    expect(card.courseCode).toBe('2IT60');
    expect(card.daysRemaining).toBe(5);
    expect(card.readiness.practiceAccuracyPct).toBeCloseTo(28, 1); // 40% * 0.7 + 0% * 0.3
    expect(card.readiness.passRiskLevel).toBe('High');
    expect(card.weakConcepts.length).toBeGreaterThanOrEqual(2);
    expect(card.passFloorAlert.hasRisk).toBe(true);
    expect(card.passFloorAlert.warning).toBeTruthy();

    expect(overview.quartileForecast.totalCourses).toBe(1);
    expect(overview.quartileForecast.totalConcepts).toBe(2);
    expect(overview.quartileForecast.highRiskExamCount).toBe(1);
    expect(overview.recommendedWinTarget).toMatchObject({
      courseId: course1.id,
      courseCode: '2IT60',
    });
  });

  it('triggers calm Catch-Up Triage when >= 3 open catch-up items accumulate', async () => {
    const { app, course1 } = await createAnalyticsFixture();
    const now = '2026-11-21T10:00:00.000Z';

    const items = [
      { kind: 'MissedLecture', triageTier: 'Critical', estMinutes: 25, description: 'Missed Lecture 3 on Quantifiers' },
      { kind: 'DeferredAssignment', triageTier: 'Important', estMinutes: 20, description: 'Problem Set 2 Q4' },
      { kind: 'UnfinishedSlides', triageTier: 'Skippable', estMinutes: 15, description: 'Optional appendix proofs' },
    ];
    for (const item of items) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/catchup',
        payload: { courseId: course1.id, ...item },
      });
      expect(res.statusCode).toBe(201);
    }

    const overviewRes = await app.inject({
      method: 'GET',
      url: `/api/v1/analytics/overview?nowIso=${encodeURIComponent(now)}`,
    });
    expect(overviewRes.statusCode).toBe(200);
    const overview = overviewRes.json();

    expect(overview.triage.openCount).toBe(3);
    expect(overview.triage.shouldOfferTriage).toBe(true);
    expect(overview.triage.totalEstMinutes).toBe(60);
    expect(overview.triage.reason).toBeTruthy();
    expect(overview.triage.byTier.Critical).toHaveLength(1);
    expect(overview.triage.byTier.Important).toHaveLength(1);
    expect(overview.triage.byTier.Skippable).toHaveLength(1);
    expect(overview.triage.byTier.Critical[0].courseCode).toBe('2IT60');
  });

  it('supports test-only seed-absence hook, detects >= 3 inactive days, and respects freeze shield', async () => {
    const { app } = await createAnalyticsFixture({ enableTestHooks: true });
    const now = '2026-11-21T10:00:00.000Z';

    // 2 days ago (1 missed day) with 1 freeze token -> streak protected, no triage
    const seedTwo = await app.inject({
      method: 'POST',
      url: '/api/v1/__test/streak/seed-absence',
      payload: {
        daysAgo: 2,
        priorStreakCount: 5,
        priorFreezeTokens: 1,
        nowIso: now,
      },
    });
    expect(seedTwo.statusCode).toBe(200);

    const afterTwo = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/analytics/overview?nowIso=${encodeURIComponent(now)}`,
      })
    ).json();
    expect(afterTwo.streak.inactiveDays).toBe(2);
    expect(afterTwo.streak.streakCount).toBe(5);
    expect(afterTwo.streak.freezeTokensBalance).toBe(0);
    expect(afterTwo.streak.freezeTokenUsed).toBe(true);
    expect(afterTwo.triage.shouldOfferTriage).toBe(false);

    // 4 days ago (3 missed days) with 1 freeze token -> triggers calm triage
    const seedFour = await app.inject({
      method: 'POST',
      url: '/api/v1/__test/streak/seed-absence',
      payload: {
        daysAgo: 4,
        priorStreakCount: 5,
        priorFreezeTokens: 1,
        nowIso: now,
      },
    });
    expect(seedFour.statusCode).toBe(200);

    const afterFour = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/analytics/overview?nowIso=${encodeURIComponent(now)}`,
      })
    ).json();
    expect(afterFour.streak.inactiveDays).toBe(4);
    expect(afterFour.streak.lastActiveDayDate).toBe('2026-11-17');
    expect(afterFour.triage.shouldOfferTriage).toBe(true);
    expect(afterFour.triage.inactiveDays).toBe(4);
    expect(afterFour.triage.reason).toMatch(/4 days/i);
    expect(afterFour.streak.recentDays).toHaveLength(1);
  });

  it('does not expose __test/streak/seed-absence when enableTestHooks is false', async () => {
    const { app } = await createAnalyticsFixture({ enableTestHooks: false });
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/__test/streak/seed-absence',
      payload: { daysAgo: 4 },
    });
    expect(res.statusCode).toBe(404);
  });

  it('does not emit false pass-floor alerts on a passing recorded Midterm with an ungraded upcoming Final Exam, while still alerting on genuine floor or readiness risks', async () => {
    const { app, quartile } = await createAnalyticsFixture();
    const now = '2026-11-21T10:00:00.000Z';

    const course = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/courses',
        payload: {
          quartileId: quartile.id,
          code: '2WBB0',
          name: 'Calculus Variant 2',
          ects: 5,
          archetype: 'MathTheory',
          gradingRules: {
            components: [
              { id: 'midterm', name: 'Midterm Exam', category: 'Midterm', weightPct: 30, dropLowestK: 0 },
              { id: 'final', name: 'Final Exam', category: 'FinalExam', weightPct: 70, dropLowestK: 0 },
            ],
            passThresholds: [
              { scope: 'component', componentId: 'midterm', minGrade: 5.0 },
              { scope: 'component', componentId: 'final', minGrade: 5.0 },
              { scope: 'overall', minGrade: 5.5 },
            ],
          },
        },
      })
    ).json();

    const calcConcept1 = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/courses/${course.id}/concepts`,
        payload: {
          title: 'Integration by Parts',
          summary: 'Product rule inversion for definite integrals',
          examYieldWeight: 2.0,
        },
      })
    ).json();

    const calcConcept2 = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/courses/${course.id}/concepts`,
        payload: {
          title: 'Taylor Polynomials',
          summary: 'Lagrange remainder estimation around expansion point',
          examYieldWeight: 1.5,
        },
      })
    ).json();

    // Promote both concepts to Solid/ExamReady (>= 85% readiness)
    const session = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/sessions',
        payload: { courseId: course.id, mode: 'ExamPrepCoached' },
      })
    ).json();

    for (const c of [calcConcept1, calcConcept2]) {
      app.aristotleStore.concepts.recordMasteryCheck({
        conceptId: c.id,
        sessionId: session.id,
        method: 'ExamQuestion',
        outcome: 'Pass',
        requestedState: 'ExamReady',
        evidenceNote: 'Solved unseen exam proof completely without hints.',
        nowIso: now,
      });
    }

    // Completed Midterm with passing recorded grade 8.0
    const midterm = app.aristotleStore.academic.createExam({
      courseId: course.id,
      kind: 'Midterm',
      title: '2WBB0 Midterm',
      examAt: '2026-11-10T09:00:00.000Z',
      durationMinutes: 90,
      allowedAids: 'ClosedBook',
      passThreshold: 5.0,
      status: 'Completed',
      recordedGrade: 8.0,
    });

    // Upcoming Final Exam (ungraded) with min 5.0 floor and linked strong concepts
    const finalRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/exams`,
      payload: {
        kind: 'Final',
        title: '2WBB0 Final Exam',
        examAt: '2026-12-01T09:00:00.000Z',
        durationMinutes: 180,
        allowedAids: 'ClosedBook',
        passThreshold: 5.0,
        rampUpLeadDays: 14,
        conceptIds: [calcConcept1.id, calcConcept2.id],
      },
    });
    expect(finalRes.statusCode).toBe(201);
    const finalExam = finalRes.json();

    // 1) Passing Midterm (8.0) + ungraded Final + >= 85% readiness => NO false pass-floor alert
    const cleanOverview = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/analytics/overview?nowIso=${encodeURIComponent(now)}`,
      })
    ).json();

    const cleanCard = cleanOverview.examReadiness.find(
      (item: { examId: string }) => item.examId === finalExam.id
    );
    expect(cleanCard).toBeDefined();
    expect(cleanCard.readiness.overallReadinessPct).toBeGreaterThanOrEqual(85);
    expect(cleanCard.readiness.passRiskLevel).toBe('Low');
    expect(cleanCard.passFloorAlert).toEqual({
      hasRisk: false,
      violatedFloors: [],
      warning: null,
    });
    expect(cleanOverview.quartileForecast.highRiskExamCount).toBe(0);

    // 2) Recorded Midterm genuinely violates its 5.0 floor (4.0) => alerts ONLY on Midterm, NOT ungraded Final (0.00) or Overall
    app.aristotleStore.academic.updateExam(midterm.id, { recordedGrade: 4.0 });

    const failedMidtermOverview = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/analytics/overview?nowIso=${encodeURIComponent(now)}`,
      })
    ).json();

    const failedMidtermCard = failedMidtermOverview.examReadiness.find(
      (item: { examId: string }) => item.examId === finalExam.id
    );
    expect(failedMidtermCard.passFloorAlert.hasRisk).toBe(true);
    expect(failedMidtermCard.passFloorAlert.violatedFloors).toEqual([
      'Midterm Exam (4.00 < min 5.0)',
    ]);
    expect(failedMidtermCard.passFloorAlert.warning).toContain('Midterm Exam (4.00 < min 5.0)');
    expect(failedMidtermCard.passFloorAlert.warning).not.toContain('0.00');
    expect(failedMidtermCard.passFloorAlert.warning).not.toContain('Overall Grade');
    expect(failedMidtermOverview.quartileForecast.highRiskExamCount).toBe(1);

    // 3) Passing Midterm (8.0) + weak exam mastery relative to Final Exam floor => readiness alert WITHOUT 0.00 unrecorded warning
    app.aristotleStore.academic.updateExam(midterm.id, { recordedGrade: 8.0 });
    for (const c of [calcConcept1, calcConcept2]) {
      app.aristotleStore.concepts.recordMasteryCheck({
        conceptId: c.id,
        sessionId: session.id,
        method: 'ColdRecall',
        outcome: 'Fail',
        requestedState: 'Shaky',
        evidenceNote: 'Forgot key formula conditions during cold recall.',
        nowIso: now,
      });
    }

    const weakMasteryOverview = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/analytics/overview?nowIso=${encodeURIComponent(now)}`,
      })
    ).json();

    const weakMasteryCard = weakMasteryOverview.examReadiness.find(
      (item: { examId: string }) => item.examId === finalExam.id
    );
    expect(weakMasteryCard.readiness.passRiskLevel).toBe('High');
    expect(weakMasteryCard.passFloorAlert.hasRisk).toBe(true);
    expect(weakMasteryCard.passFloorAlert.violatedFloors).toEqual([
      '2WBB0 Final Exam (min 5.0 pass floor)',
    ]);
    expect(weakMasteryCard.passFloorAlert.warning).toContain('2WBB0 Final Exam requires >= 5.0');
    expect(weakMasteryCard.passFloorAlert.warning).not.toContain('0.00');
    expect(weakMasteryCard.passFloorAlert.warning).not.toContain('Overall Grade');
    expect(weakMasteryOverview.quartileForecast.highRiskExamCount).toBe(1);
  });

  it('unions exam_concepts and exam_lectures coverage and returns identical overallReadinessPct across all 4 endpoints when ColdRecall checks exist', async () => {
    const { app, course1 } = await createAnalyticsFixture();
    const now = '2026-11-21T10:00:00.000Z';

    const lec1 = app.aristotleStore.academic.createLecture({
      courseId: course1.id,
      weekNumber: 1,
      title: 'Lecture 1: Propositional Logic',
    });
    const lec2 = app.aristotleStore.academic.createLecture({
      courseId: course1.id,
      weekNumber: 2,
      title: 'Lecture 2: Natural Deduction',
    });

    const [lec1ConceptA, lec1ConceptB] = app.aristotleStore.concepts.upsertLectureConcepts(
      lec1.id,
      [
        { title: 'Truth Valuations', summary: 'Boolean tables', examYieldWeight: 1.5 },
        { title: 'Conjunctive Normal Form', summary: 'CNF transformation', examYieldWeight: 1.0 },
      ]
    );
    const [lec2MappedConcept] = app.aristotleStore.concepts.upsertLectureConcepts(lec2.id, [
      { title: 'Implication Discharge', summary: 'Natural deduction ->I', examYieldWeight: 2.0 },
    ]);

    // Exam linked to BOTH lec1 (2 concepts) AND 1 explicitly mapped concept from lec2 -> union of 3 concepts
    const examRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course1.id}/exams`,
      payload: {
        kind: 'Midterm',
        title: 'Union Scope Midterm',
        examAt: '2026-11-26T09:00:00.000Z',
        durationMinutes: 90,
        allowedAids: 'ClosedBook',
        passThreshold: 5.5,
        rampUpLeadDays: 14,
        lectureIds: [lec1.id],
        conceptIds: [lec2MappedConcept.id],
      },
    });
    expect(examRes.statusCode).toBe(201);
    const exam = examRes.json();

    const session = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/sessions',
        payload: { courseId: course1.id, mode: 'ExamPrepCoached', linkedExamId: exam.id },
      })
    ).json();

    // Record ColdRecall checks on lecture-derived and directly-mapped concepts
    app.aristotleStore.concepts.recordMasteryCheck({
      conceptId: lec1ConceptA.id,
      sessionId: session.id,
      method: 'ColdRecall',
      outcome: 'Pass',
      requestedState: 'Solid',
      evidenceNote: 'Derived full truth table equivalences from memory cleanly.',
      nowIso: now,
    });
    app.aristotleStore.concepts.recordMasteryCheck({
      conceptId: lec2MappedConcept.id,
      sessionId: session.id,
      method: 'ColdRecall',
      outcome: 'Fail',
      requestedState: 'Shaky',
      evidenceNote: 'Forgot to close nested assumption box during cold recall.',
      nowIso: now,
    });
    expect(lec1ConceptB.id).toBeTruthy();

    // Record a graded exam attempt so both attempt average and ColdRecall pass rate blend
    const attempt = app.aristotleStore.exams.startExamAttempt(exam.id, {
      provenance: 'PastExam',
      mode: 'TimedSimulation',
    });
    app.aristotleStore.exams.submitExamAttempt(attempt.id, { timeSpentSec: 900 });
    app.aristotleStore.exams.recordExamPostmortem(attempt.id, {
      scoreObtained: 7,
      scoreMax: 10,
      gradedItems: [{ questionRef: 'Q1', pointsAwarded: 7, pointsPossible: 10, feedbackMd: 'Good' }],
      errorTags: [],
    });

    const [todayRes, overviewRes, readinessRes, examsRes, blueprintRes] = await Promise.all([
      app.inject({ method: 'GET', url: `/api/v1/dashboard/today?nowIso=${encodeURIComponent(now)}` }),
      app.inject({ method: 'GET', url: `/api/v1/analytics/overview?nowIso=${encodeURIComponent(now)}` }),
      app.inject({ method: 'GET', url: `/api/v1/exams/${exam.id}/readiness?nowIso=${encodeURIComponent(now)}` }),
      app.inject({ method: 'GET', url: `/api/v1/exams?nowIso=${encodeURIComponent(now)}` }),
      app.inject({ method: 'GET', url: `/api/v1/exams/${exam.id}/blueprint?nowIso=${encodeURIComponent(now)}` }),
    ]);

    expect(todayRes.statusCode).toBe(200);
    expect(overviewRes.statusCode).toBe(200);
    expect(readinessRes.statusCode).toBe(200);
    expect(examsRes.statusCode).toBe(200);
    expect(blueprintRes.statusCode).toBe(200);

    const todayBlock = todayRes.json().examPrepBlocks.find((b: { examId: string }) => b.examId === exam.id);
    const overviewCard = overviewRes.json().examReadiness.find((b: { examId: string }) => b.examId === exam.id);
    const readinessBody = readinessRes.json();
    const examSummary = examsRes.json().find((e: { id: string }) => e.id === exam.id);
    const blueprint = blueprintRes.json();

    // Union scope: 2 concepts from lec1 + 1 concept from exam_concepts = 3 concepts
    expect(overviewCard.conceptCount).toBe(3);
    expect(readinessBody.conceptCount).toBe(3);
    expect(blueprint.coveredConcepts).toHaveLength(3);

    // Exact same readiness % and practiceAccuracyPct (incorporating ColdRecall!) across ALL endpoints
    const expectedOverall = overviewCard.readiness.overallReadinessPct;
    const expectedPractice = overviewCard.readiness.practiceAccuracyPct;
    expect(expectedPractice).toBeCloseTo(64, 1); // 70% * 0.7 + 50% * 0.3 = 64%
    expect(todayBlock.readiness.overallReadinessPct).toBe(expectedOverall);
    expect(todayBlock.readiness.practiceAccuracyPct).toBe(expectedPractice);
    expect(readinessBody.overallReadinessPct).toBe(expectedOverall);
    expect(readinessBody.practiceAccuracyPct).toBe(expectedPractice);
    expect(examSummary.readiness.overallReadinessPct).toBe(expectedOverall);
    expect(examSummary.readiness.practiceAccuracyPct).toBe(expectedPractice);
    expect(blueprint.readiness.overallReadinessPct).toBe(expectedOverall);
    expect(blueprint.readiness.practiceAccuracyPct).toBe(expectedPractice);
  });

  it('excludes archived course catch-up items from ranked triage and never nulls out recommendedWinTarget', async () => {
    const { app, quartile, course1 } = await createAnalyticsFixture();
    const now = '2026-11-21T10:00:00.000Z';

    const archivedCourse = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/courses',
        payload: {
          quartileId: quartile.id,
          code: '2OLD0',
          name: 'Archived Legacy Course',
          ects: 5,
          archetype: 'Hybrid',
          archived: true,
        },
      })
    ).json();

    // Add a Critical catch-up item on the archived course
    const cuRes = await app.inject({
      method: 'POST',
      url: '/api/v1/catchup',
      payload: {
        courseId: archivedCourse.id,
        kind: 'MissedLecture',
        triageTier: 'Critical',
        estMinutes: 30,
        description: 'Old archived course critical item',
      },
    });
    expect(cuRes.statusCode).toBe(201);

    const overview = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/analytics/overview?nowIso=${encodeURIComponent(now)}`,
      })
    ).json();

    expect(overview.triage.openCount).toBe(0);
    expect(overview.triage.items).toHaveLength(0);
    expect(overview.triage.byTier.Critical).toHaveLength(0);
    expect(overview.recommendedWinTarget).toMatchObject({
      courseId: course1.id,
      courseCode: '2IT60',
    });

    const today = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/dashboard/today?nowIso=${encodeURIComponent(now)}`,
      })
    ).json();
    expect(today.topCatchUpItem).toBeNull();
  });

  it('rejects invalid nowIso timestamps with 400 across analytics, gamification, and notifications routes', async () => {
    const { app } = await createAnalyticsFixture();

    const badOverview = await app.inject({
      method: 'GET',
      url: '/api/v1/analytics/overview?nowIso=not-a-valid-date',
    });
    expect(badOverview.statusCode).toBe(400);

    const badGamif = await app.inject({
      method: 'GET',
      url: '/api/v1/gamification?nowIso=2026-99-99T99:99:99Z',
    });
    expect(badGamif.statusCode).toBe(400);

    const badSnooze = await app.inject({
      method: 'POST',
      url: '/api/v1/notifications/snooze',
      payload: { minutes: 60, nowIso: 'invalid-timestamp-value' },
    });
    expect(badSnooze.statusCode).toBe(400);

    const badRunCheck = await app.inject({
      method: 'POST',
      url: '/api/v1/notifications/run-check',
      payload: { nowIso: 'invalid-timestamp-value' },
    });
    expect(badRunCheck.statusCode).toBe(400);
  });
});
