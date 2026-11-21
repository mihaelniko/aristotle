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
      payload: { idleTimeoutSec: 420 },
    });
    expect(patchProfile.statusCode).toBe(200);
    expect(patchProfile.json().idleTimeoutSec).toBe(420);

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
});
