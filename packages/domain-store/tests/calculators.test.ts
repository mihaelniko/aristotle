import { describe, expect, it } from 'vitest';
import {
  validateMasteryTransition,
  evaluateTueGrading,
  computeExamReadiness,
  advanceStreakLedger,
  computeActiveFocusIncrement,
  rankCatchUpItems,
} from '../src/calculators/index.js';

describe('deterministic calculators', () => {
  describe('mastery calculator (validateMasteryTransition)', () => {
    it('rejects Solid without Pass outcome or meaningful evidence', () => {
      const res = validateMasteryTransition({
        previousState: 'Exposed',
        requestedState: 'Solid',
        method: 'TeachBack',
        outcome: 'Partial',
        evidenceNote: 'Student said yeah I get it',
        firstSolidAt: null,
        nowIso: '2026-11-21T10:00:00Z',
      });
      expect(res.ok).toBe(false);
    });

    it('rejects Solid when outcome is Pass but evidenceNote is self-report-only or < 20 chars', () => {
      const shortNote = validateMasteryTransition({
        previousState: 'Exposed',
        requestedState: 'Solid',
        method: 'TeachBack',
        outcome: 'Pass',
        evidenceNote: 'Too short note',
        firstSolidAt: null,
        nowIso: '2026-11-21T10:00:00Z',
      });
      expect(shortNote.ok).toBe(false);

      const selfReportPhrases = [
        'Student said yeah I get it and wanted to continue',
        'Makes sense to me, let us move on now please',
        'Student says understood, got it, move on to next slide',
      ];
      for (const note of selfReportPhrases) {
        const selfReport = validateMasteryTransition({
          previousState: 'Shaky',
          requestedState: 'Solid',
          method: 'TeachBack',
          outcome: 'Pass',
          evidenceNote: note,
          firstSolidAt: null,
          nowIso: '2026-11-21T10:00:00Z',
        });
        expect(selfReport.ok).toBe(false);
      }
    });

    it('approves first Solid with concrete evidence and sets +2d interval and setFirstSolidAt=true', () => {
      const res = validateMasteryTransition({
        previousState: 'Shaky',
        requestedState: 'Solid',
        method: 'MiniTwist',
        outcome: 'Pass',
        evidenceNote: 'Derived truth table for negated implication and identified false row.',
        firstSolidAt: null,
        nowIso: '2026-11-21T10:00:00.000Z',
      });
      expect(res).toEqual({
        ok: true,
        nextReviewAt: '2026-11-23T10:00:00.000Z',
        reviewIntervalDays: 2,
        setFirstSolidAt: true,
      });
    });

    it('advances spaced review intervals 2 -> 5 -> 12 -> 30 on subsequent ColdRecall passes and +1d on Exposed/Shaky', () => {
      const step5 = validateMasteryTransition({
        previousState: 'Solid',
        requestedState: 'Solid',
        method: 'ColdRecall',
        outcome: 'Pass',
        evidenceNote: 'Recalled De Morgan quantifier negation rules accurately from blank page.',
        firstSolidAt: '2026-11-19T10:00:00.000Z',
        nowIso: '2026-11-21T10:00:00.000Z',
        currentReviewIntervalDays: 2,
      });
      expect(step5.ok && step5.reviewIntervalDays).toBe(5);
      expect(step5.ok && step5.setFirstSolidAt).toBe(false);

      const step12 = validateMasteryTransition({
        previousState: 'Solid',
        requestedState: 'Solid',
        method: 'ColdRecall',
        outcome: 'Pass',
        evidenceNote: 'Proved bijective mapping construction without referencing notes.',
        firstSolidAt: '2026-11-14T10:00:00.000Z',
        nowIso: '2026-11-21T10:00:00.000Z',
        currentReviewIntervalDays: 5,
      });
      expect(step12.ok && step12.reviewIntervalDays).toBe(12);

      const step30 = validateMasteryTransition({
        previousState: 'Solid',
        requestedState: 'Solid',
        method: 'ColdRecall',
        outcome: 'Pass',
        evidenceNote: 'Completed structural induction proof on binary trees cleanly.',
        firstSolidAt: '2026-11-01T10:00:00.000Z',
        nowIso: '2026-11-21T10:00:00.000Z',
        currentReviewIntervalDays: 12,
      });
      expect(step30.ok && step30.reviewIntervalDays).toBe(30);

      const shaky = validateMasteryTransition({
        previousState: 'Solid',
        requestedState: 'Shaky',
        method: 'ColdRecall',
        outcome: 'Fail',
        evidenceNote: 'Forgot base case requirement during cold recall check.',
        firstSolidAt: '2026-11-15T10:00:00.000Z',
        nowIso: '2026-11-21T10:00:00.000Z',
        currentReviewIntervalDays: 5,
      });
      expect(shaky).toEqual({
        ok: true,
        nextReviewAt: '2026-11-22T10:00:00.000Z',
        reviewIntervalDays: 1,
        setFirstSolidAt: false,
      });
    });

    it('rejects same-day ExamReady via ColdRecall (< 48h) but allows ExamQuestion Pass and >= 48h ColdRecall Pass', () => {
      const tooSoon = validateMasteryTransition({
        previousState: 'Solid',
        requestedState: 'ExamReady',
        method: 'ColdRecall',
        outcome: 'Pass',
        evidenceNote: 'Explained contrapositive cleanly without slides.',
        firstSolidAt: '2026-11-20T12:00:00Z',
        nowIso: '2026-11-21T10:00:00Z',
      });
      expect(tooSoon.ok).toBe(false);

      const justUnder48h = validateMasteryTransition({
        previousState: 'Solid',
        requestedState: 'ExamReady',
        method: 'ColdRecall',
        outcome: 'Pass',
        evidenceNote: 'Explained contrapositive cleanly without slides.',
        firstSolidAt: '2026-11-19T10:00:01Z',
        nowIso: '2026-11-21T10:00:00Z',
      });
      expect(justUnder48h.ok).toBe(false);

      const exact48h = validateMasteryTransition({
        previousState: 'Solid',
        requestedState: 'ExamReady',
        method: 'ColdRecall',
        outcome: 'Pass',
        evidenceNote: 'Explained contrapositive cleanly without slides.',
        firstSolidAt: '2026-11-19T10:00:00Z',
        nowIso: '2026-11-21T10:00:00Z',
        currentReviewIntervalDays: 5,
      });
      expect(exact48h.ok).toBe(true);
      if (exact48h.ok) {
        expect(exact48h.reviewIntervalDays).toBeGreaterThanOrEqual(12);
        expect(exact48h.setFirstSolidAt).toBe(false);
      }

      const examProof = validateMasteryTransition({
        previousState: 'Solid',
        requestedState: 'ExamReady',
        method: 'ExamQuestion',
        outcome: 'Pass',
        evidenceNote: 'Solved 2025 Q2 Question 3 unassisted in timed mode.',
        firstSolidAt: '2026-11-21T09:00:00Z',
        nowIso: '2026-11-21T10:00:00Z',
      });
      expect(examProof.ok).toBe(true);

      const examReadyBadEvidence = validateMasteryTransition({
        previousState: 'Solid',
        requestedState: 'ExamReady',
        method: 'ExamQuestion',
        outcome: 'Pass',
        evidenceNote: 'Yeah I get it now',
        firstSolidAt: '2026-11-18T09:00:00Z',
        nowIso: '2026-11-21T10:00:00Z',
      });
      expect(examReadyBadEvidence.ok).toBe(false);
    });
  });

  describe('TU/e grading calculator (evaluateTueGrading)', () => {
    it('computes TU/e weighted grade with drop-lowest-k and hard exam floor warning', () => {
      const res = evaluateTueGrading(
        {
          components: [
            { id: 'hw', name: 'Weekly Quizzes', category: 'WeeklyQuiz', weightPct: 30, dropLowestK: 2 },
            { id: 'final', name: 'Final Exam', category: 'FinalExam', weightPct: 70, dropLowestK: 0 },
          ],
          passThresholds: [
            { scope: 'component', componentId: 'final', minGrade: 5.0 },
            { scope: 'overall', minGrade: 5.5 },
          ],
        },
        [
          { componentId: 'hw', scores: [2.0, 3.0, 8.0, 9.0, 8.5, 9.5] }, // drops 2.0 & 3.0 -> avg 8.75
          { componentId: 'final', scores: [4.5] },
        ],
        { verifiedExamMasteryPct: 42 }
      );
      expect(res.componentAverages.hw).toBeCloseTo(8.75, 2);
      expect(res.componentAverages.final).toBeCloseTo(4.5, 2);
      expect(res.overallWeightedGrade).toBeCloseTo(5.775, 2);
      expect(res.passed).toBe(false);
      expect(res.violatedFloors[0]).toContain('Final Exam');
      expect(res.passRiskWarning).toBeTruthy();
    });

    it('handles empty scores and scores.length <= dropLowestK without NaN or division by zero', () => {
      const res = evaluateTueGrading(
        {
          components: [
            { id: 'hw', name: 'Homework', category: 'Homework', weightPct: 40, dropLowestK: 2 },
            { id: 'final', name: 'Final Exam', category: 'FinalExam', weightPct: 60, dropLowestK: 0 },
          ],
          passThresholds: [
            { scope: 'component', componentId: 'final', minGrade: 5.0 },
            { scope: 'overall', minGrade: 5.5 },
          ],
        },
        [{ componentId: 'hw', scores: [8.0] }], // length 1 <= dropLowestK 2 -> keeps 8.0; final has 0 scores -> 0
        { verifiedExamMasteryPct: 50 }
      );
      expect(Number.isNaN(res.overallWeightedGrade)).toBe(false);
      expect(res.componentAverages.hw).toBeCloseTo(8.0, 2);
      expect(res.componentAverages.final).toBe(0);
      expect(res.passed).toBe(false);
    });

    it('flags passRiskWarning when homework average is high (>= 7.0) but verifiedExamMasteryPct < 60 on an exam-floor course', () => {
      const res = evaluateTueGrading(
        {
          components: [
            { id: 'hw', name: 'Homework', category: 'Homework', weightPct: 30, dropLowestK: 0 },
            { id: 'final', name: 'Final Exam', category: 'FinalExam', weightPct: 70, dropLowestK: 0 },
          ],
          passThresholds: [
            { scope: 'component', componentId: 'final', minGrade: 5.0 },
            { scope: 'overall', minGrade: 5.5 },
          ],
        },
        [
          { componentId: 'hw', scores: [8.5, 9.0] },
          { componentId: 'final', scores: [6.0] },
        ],
        { verifiedExamMasteryPct: 45 }
      );
      expect(res.passed).toBe(true);
      expect(res.violatedFloors).toHaveLength(0);
      expect(res.passRiskWarning).toBeTruthy();
    });
  });

  describe('exam readiness calculator (computeExamReadiness)', () => {
    it('computes weighted mastery with overdue decay, practice accuracy, risk level, and hours to 85%', () => {
      const res = computeExamReadiness({
        nowIso: '2026-11-21T10:00:00Z',
        daysRemaining: 5,
        passThreshold: 5.0,
        concepts: [
          {
            id: 'c1',
            title: 'Propositional Logic',
            masteryState: 'ExamReady',
            examYieldWeight: 1.0,
            nextReviewAt: '2026-11-28T10:00:00Z',
          },
          {
            id: 'c2',
            title: 'Predicate Logic',
            masteryState: 'Solid',
            examYieldWeight: 2.0,
            nextReviewAt: '2026-11-20T10:00:00Z', // overdue -> 0.85 * 0.85 decay
          },
          {
            id: 'c3',
            title: 'Structural Induction',
            masteryState: 'Shaky',
            examYieldWeight: 3.0,
            nextReviewAt: '2026-11-25T10:00:00Z',
          },
          {
            id: 'c4',
            title: 'Relation Closures',
            masteryState: 'Untouched',
            examYieldWeight: 2.0,
            nextReviewAt: null,
          },
        ],
        practiceAttempts: [
          { scoreObtained: 55, scoreMax: 100 },
          { scoreObtained: 65, scoreMax: 100 },
        ],
      });

      expect(res.weightedMasteryPct).toBeGreaterThan(35);
      expect(res.weightedMasteryPct).toBeLessThan(60);
      expect(res.practiceAccuracyPct).toBeCloseTo(60, 1);
      expect(res.overallReadinessPct).toBeGreaterThan(40);
      expect(res.overallReadinessPct).toBeLessThan(65);
      expect(res.weakConceptCount).toBe(2);
      expect(res.estimatedHoursTo85).toBeGreaterThan(0);
      expect(['Medium', 'High']).toContain(res.passRiskLevel);
      expect(res.passRiskReason.length).toBeGreaterThan(10);
      expect(res.summaryText).toContain('% Ready');
    });

    it('returns null practiceAccuracyPct and 0 estimatedHoursTo85 when all concepts are ExamReady and no practice attempts exist', () => {
      const res = computeExamReadiness({
        nowIso: '2026-11-21T10:00:00Z',
        daysRemaining: 14,
        passThreshold: 5.0,
        concepts: [
          {
            id: 'c1',
            title: 'Truth Tables',
            masteryState: 'ExamReady',
            examYieldWeight: 2.0,
            nextReviewAt: '2026-12-01T10:00:00Z',
          },
          {
            id: 'c2',
            title: 'Natural Deduction',
            masteryState: 'ExamReady',
            examYieldWeight: 2.0,
            nextReviewAt: '2026-12-01T10:00:00Z',
          },
        ],
      });

      expect(res.practiceAccuracyPct).toBeNull();
      expect(res.weightedMasteryPct).toBe(100);
      expect(res.overallReadinessPct).toBe(100);
      expect(res.weakConceptCount).toBe(0);
      expect(res.estimatedHoursTo85).toBe(0);
      expect(res.passRiskLevel).toBe('Low');
    });
  });

  describe('streak ledger calculator (advanceStreakLedger)', () => {
    it('auto-consumes freeze token on missed day and caps freeze balance at 2', () => {
      const afterMiss = advanceStreakLedger(
        {
          dayDate: '2026-11-20',
          activeStudySec: 1800,
          winSessionCompleted: false,
          dailyGoalMet: true,
          freezeTokenUsed: false,
          freezeTokensBalance: 1,
          streakCount: 6,
          xpEarned: 40,
        },
        { dayDate: '2026-11-21', activeStudySec: 0, winSessionCompleted: false, dailyGoalMin: 15 }
      );
      expect(afterMiss.freezeTokenUsed).toBe(true);
      expect(afterMiss.freezeTokensBalance).toBe(0);
      expect(afterMiss.streakCount).toBe(6);
    });

    it('earns +1 freeze token every 5th streak day, caps balance strictly at 2, and resets streak when missed with 0 tokens', () => {
      // Day 4 -> Day 5 earns +1 token (1 -> 2)
      const day5 = advanceStreakLedger(
        {
          dayDate: '2026-11-20',
          activeStudySec: 900,
          winSessionCompleted: false,
          dailyGoalMet: true,
          freezeTokenUsed: false,
          freezeTokensBalance: 1,
          streakCount: 4,
          xpEarned: 20,
        },
        { dayDate: '2026-11-21', activeStudySec: 900, winSessionCompleted: false, dailyGoalMin: 15 }
      );
      expect(day5.streakCount).toBe(5);
      expect(day5.freezeTokensBalance).toBe(2);

      // Day 9 -> Day 10 with balance already 2 remains capped at 2 (via winSessionCompleted)
      const day10 = advanceStreakLedger(
        {
          dayDate: '2026-11-25',
          activeStudySec: 300,
          winSessionCompleted: true,
          dailyGoalMet: true,
          freezeTokenUsed: false,
          freezeTokensBalance: 2,
          streakCount: 9,
          xpEarned: 30,
        },
        { dayDate: '2026-11-26', activeStudySec: 120, winSessionCompleted: true, dailyGoalMin: 15 }
      );
      expect(day10.streakCount).toBe(10);
      expect(day10.freezeTokensBalance).toBe(2);

      // Missed day with 0 freeze tokens resets streakCount to 0
      const broken = advanceStreakLedger(
        {
          dayDate: '2026-11-26',
          activeStudySec: 900,
          winSessionCompleted: false,
          dailyGoalMet: true,
          freezeTokenUsed: false,
          freezeTokensBalance: 0,
          streakCount: 3,
          xpEarned: 20,
        },
        { dayDate: '2026-11-27', activeStudySec: 200, winSessionCompleted: false, dailyGoalMin: 15 }
      );
      expect(broken.dailyGoalMet).toBe(false);
      expect(broken.freezeTokenUsed).toBe(false);
      expect(broken.streakCount).toBe(0);
    });

    it('handles multi-day calendar gaps by consuming available freeze tokens or breaking streak cleanly', () => {
      // 1 intermediate missed day (Nov 20 -> Nov 22) with 1 freeze token bridges gap, then Nov 22 meets goal -> streak 5 -> 6
      const bridged = advanceStreakLedger(
        {
          dayDate: '2026-11-20',
          activeStudySec: 900,
          winSessionCompleted: false,
          dailyGoalMet: true,
          freezeTokenUsed: false,
          freezeTokensBalance: 1,
          streakCount: 5,
          xpEarned: 20,
        },
        { dayDate: '2026-11-22', activeStudySec: 900, winSessionCompleted: false, dailyGoalMin: 15 }
      );
      expect(bridged.streakCount).toBe(6);
      expect(bridged.freezeTokensBalance).toBe(0);

      // 3 intermediate missed days (Nov 20 -> Nov 24) with only 1 freeze token resets streak, then Nov 24 meets goal -> streak 1
      const unbridged = advanceStreakLedger(
        {
          dayDate: '2026-11-20',
          activeStudySec: 900,
          winSessionCompleted: false,
          dailyGoalMet: true,
          freezeTokenUsed: false,
          freezeTokensBalance: 1,
          streakCount: 5,
          xpEarned: 20,
        },
        { dayDate: '2026-11-24', activeStudySec: 900, winSessionCompleted: false, dailyGoalMin: 15 }
      );
      expect(unbridged.streakCount).toBe(1);
      expect(unbridged.freezeTokensBalance).toBe(0);
    });
  });

  describe('idle-aware focus timer calculator (computeActiveFocusIncrement)', () => {
    it('subtracts idle gaps exceeding idleTimeoutSec and handles exact boundary and pause states', () => {
      const t0 = 1_700_000_000_000;
      const active = computeActiveFocusIncrement(t0, t0 + 15_000, 300, false);
      expect(active).toEqual({ deltaSec: 15, autoPaused: false });

      const exactBoundary = computeActiveFocusIncrement(t0, t0 + 300_000, 300, false);
      expect(exactBoundary).toEqual({ deltaSec: 300, autoPaused: false });

      const idle = computeActiveFocusIncrement(t0, t0 + 360_000, 300, false);
      expect(idle).toEqual({ deltaSec: 0, autoPaused: true });

      const paused = computeActiveFocusIncrement(t0, t0 + 15_000, 300, true);
      expect(paused).toEqual({ deltaSec: 0, autoPaused: false });

      const nonPositive = computeActiveFocusIncrement(t0, t0 - 1_000, 300, false);
      expect(nonPositive).toEqual({ deltaSec: 0, autoPaused: false });

      // Non-finite timestamps or timeout must safely return 0 delta without NaN
      expect(computeActiveFocusIncrement(Number.NaN, t0, 300, false)).toEqual({
        deltaSec: 0,
        autoPaused: false,
      });
      expect(computeActiveFocusIncrement(t0, Number.NaN, 300, false)).toEqual({
        deltaSec: 0,
        autoPaused: false,
      });
      expect(computeActiveFocusIncrement(t0, Number.POSITIVE_INFINITY, 300, false)).toEqual({
        deltaSec: 0,
        autoPaused: false,
      });
      expect(computeActiveFocusIncrement(t0, t0 + 15_000, Number.NaN, false)).toEqual({
        deltaSec: 0,
        autoPaused: false,
      });
    });
  });

  describe('catch-up triage ranking calculator (rankCatchUpItems)', () => {
    it('ranks Critical catch-up items ahead of Important and Skippable without mutating input', () => {
      const input = [
        { id: 'a', triageTier: 'Skippable' as const, estMinutes: 10, examLinked: false, createdAt: '2026-11-19T00:00:00Z' },
        { id: 'b', triageTier: 'Critical' as const, estMinutes: 25, examLinked: true, createdAt: '2026-11-20T00:00:00Z' },
        { id: 'c', triageTier: 'Critical' as const, estMinutes: 15, examLinked: true, createdAt: '2026-11-20T00:00:00Z' },
        { id: 'd', triageTier: 'Important' as const, estMinutes: 20, examLinked: false, createdAt: '2026-11-18T00:00:00Z' },
        { id: 'e', triageTier: 'Important' as const, estMinutes: 20, examLinked: true, createdAt: '2026-11-19T00:00:00Z' },
      ];
      const copy = [...input];
      const ranked = rankCatchUpItems(input);
      expect(input).toEqual(copy);
      expect(ranked.map((item) => item.id)).toEqual(['c', 'b', 'e', 'd', 'a']);
    });
  });
});
