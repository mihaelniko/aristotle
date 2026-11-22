import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEmptyCard, Rating, State, type Card } from 'ts-fsrs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  computeConceptRetrievability,
  deserializeFsrsCard,
  FSRS_MAX_INTERVAL_DAYS,
  FSRS_REFRESH_THRESHOLD,
  FSRS_REQUEST_RETENTION,
  mapMasteryCheckToFsrsRating,
  prioritizeDueColdRecalls,
  scheduleConceptFsrsReview,
  serializeFsrsCard,
} from '../src/calculators/fsrs-scheduler.js';
import { createDomainStore } from '../src/index.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function addHours(baseIso: string, hours: number): string {
  return new Date(Date.parse(baseIso) + hours * HOUR_MS).toISOString();
}

function addDays(baseIso: string, days: number): string {
  return new Date(Date.parse(baseIso) + days * DAY_MS).toISOString();
}

const tmpDirs: string[] = [];
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function createTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-fsrs-'));
  tmpDirs.push(dir);
  const store = createDomainStore(path.join(dir, 'aristotle.sqlite'), dir);
  return { dir, store };
}

describe('FSRS v6 spaced-repetition scheduler (Task 4.2)', () => {
  describe('mapMasteryCheckToFsrsRating', () => {
    it('maps mastery check outcomes, methods, and target states deterministically', () => {
      expect(FSRS_REQUEST_RETENTION).toBe(0.9);
      expect(FSRS_MAX_INTERVAL_DAYS).toBe(120);
      expect(FSRS_REFRESH_THRESHOLD).toBe(0.9);

      // Fail always maps to Again
      expect(
        mapMasteryCheckToFsrsRating({
          method: 'ColdRecall',
          outcome: 'Fail',
          requestedState: 'Shaky',
        })
      ).toBe(Rating.Again);
      expect(
        mapMasteryCheckToFsrsRating({
          method: 'ExamQuestion',
          outcome: 'Fail',
          requestedState: 'Shaky',
        })
      ).toBe(Rating.Again);

      // Partial always maps to Hard
      expect(
        mapMasteryCheckToFsrsRating({
          method: 'MiniTwist',
          outcome: 'Partial',
          requestedState: 'Exposed',
        })
      ).toBe(Rating.Hard);
      expect(
        mapMasteryCheckToFsrsRating({
          method: 'ExamQuestion',
          outcome: 'Partial',
          requestedState: 'Shaky',
        })
      ).toBe(Rating.Hard);

      // Pass maps to Good for standard checks targeting Solid
      expect(
        mapMasteryCheckToFsrsRating({
          method: 'TeachBack',
          outcome: 'Pass',
          requestedState: 'Solid',
        })
      ).toBe(Rating.Good);
      expect(
        mapMasteryCheckToFsrsRating({
          method: 'ColdRecall',
          outcome: 'Pass',
          requestedState: 'Solid',
        })
      ).toBe(Rating.Good);
      expect(
        mapMasteryCheckToFsrsRating({
          method: 'SpotFlaw',
          outcome: 'Pass',
          requestedState: 'Solid',
        })
      ).toBe(Rating.Good);

      // Pass with ExamQuestion or ExamReady maps to Easy
      expect(
        mapMasteryCheckToFsrsRating({
          method: 'ExamQuestion',
          outcome: 'Pass',
          requestedState: 'Solid',
        })
      ).toBe(Rating.Easy);
      expect(
        mapMasteryCheckToFsrsRating({
          method: 'ColdRecall',
          outcome: 'Pass',
          requestedState: 'ExamReady',
        })
      ).toBe(Rating.Easy);
      expect(
        mapMasteryCheckToFsrsRating({
          method: 'ExamQuestion',
          outcome: 'Pass',
          requestedState: 'ExamReady',
        })
      ).toBe(Rating.Easy);
    });
  });

  describe('serializeFsrsCard & deserializeFsrsCard', () => {
    it('round-trips valid FSRS cards cleanly with Date reconstruction', () => {
      const due = new Date('2026-11-15T10:00:00.000Z');
      const lastReview = new Date('2026-11-10T10:00:00.000Z');
      const card: Card = {
        due,
        stability: 5.4321,
        difficulty: 4.8765,
        scheduled_days: 5,
        learning_steps: 0,
        reps: 3,
        lapses: 1,
        state: State.Review,
        last_review: lastReview,
      };

      const raw = serializeFsrsCard(card);
      const parsed = deserializeFsrsCard(raw);

      expect(parsed).not.toBeNull();
      expect(parsed?.due).toBeInstanceOf(Date);
      expect(parsed?.due.toISOString()).toBe(due.toISOString());
      expect(parsed?.last_review).toBeInstanceOf(Date);
      expect(parsed?.last_review?.toISOString()).toBe(lastReview.toISOString());
      expect(parsed?.stability).toBeCloseTo(5.4321, 4);
      expect(parsed?.difficulty).toBeCloseTo(4.8765, 4);
      expect(parsed?.scheduled_days).toBe(5);
      expect(parsed?.reps).toBe(3);
      expect(parsed?.lapses).toBe(1);
      expect(parsed?.state).toBe(State.Review);

      const empty = createEmptyCard(new Date('2026-11-09T09:00:00.000Z'));
      const parsedEmpty = deserializeFsrsCard(serializeFsrsCard(empty));
      expect(parsedEmpty).not.toBeNull();
      expect(parsedEmpty?.state).toBe(State.New);
      expect(parsedEmpty?.last_review).toBeUndefined();
    });

    it('returns null safely on null, empty, malformed JSON, NaN, or invalid fields', () => {
      const invalidPayloads: Array<string | null | undefined> = [
        null,
        undefined,
        '',
        '   ',
        '{broken json',
        '[]',
        '42',
        '"string"',
        '{}',
        JSON.stringify({ due: 'not-a-date', stability: 2, difficulty: 5, scheduled_days: 2, reps: 1, lapses: 0, state: 2 }),
        JSON.stringify({ due: '2026-11-15T10:00:00Z', last_review: 'bad-date', stability: 2, difficulty: 5, scheduled_days: 2, reps: 1, lapses: 0, state: 2 }),
        JSON.stringify({ due: '2026-11-15T10:00:00Z', stability: -1, difficulty: 5, scheduled_days: 2, reps: 1, lapses: 0, state: 2 }),
        JSON.stringify({ due: '2026-11-15T10:00:00Z', stability: 2, difficulty: 15, scheduled_days: 2, reps: 1, lapses: 0, state: 2 }),
        JSON.stringify({ due: '2026-11-15T10:00:00Z', stability: 'NaN', difficulty: 5, scheduled_days: 2, reps: 1, lapses: 0, state: 2 }),
        JSON.stringify({ due: '2026-11-15T10:00:00Z', stability: 2, difficulty: 5, scheduled_days: 2, reps: -1, lapses: 0, state: 2 }),
        JSON.stringify({ due: '2026-11-15T10:00:00Z', stability: 2, difficulty: 5, scheduled_days: 2, reps: 1, lapses: 0, state: 99 }),
      ];

      for (const payload of invalidPayloads) {
        expect(deserializeFsrsCard(payload)).toBeNull();
      }
    });
  });

  describe('continuous retrievability decay & legacy fallback', () => {
    it('does not schedule Untouched concepts and reports null retrievability / zero urgency', () => {
      const scheduled = scheduleConceptFsrsReview({
        existingFsrsStateJson: null,
        method: 'TeachBack',
        outcome: 'Fail',
        requestedState: 'Untouched',
        nowIso: '2026-11-09T10:00:00.000Z',
      });
      expect(scheduled.fsrsStateJson).toBeNull();
      expect(scheduled.nextReviewAt).toBeNull();
      expect(scheduled.reviewIntervalDays).toBe(0);
      expect(scheduled.rating).toBeNull();

      const ret = computeConceptRetrievability(
        {
          masteryState: 'Untouched',
          fsrsStateJson: null,
          lastVerifiedAt: null,
          nextReviewAt: null,
          reviewIntervalDays: 0,
        },
        '2026-11-20T10:00:00.000Z'
      );
      expect(ret).toEqual({
        retrievability: null,
        stabilityDays: null,
        difficulty: null,
        reps: 0,
        lapses: 0,
        isDue: false,
        needsRefresh: false,
        decayUrgency: 0,
      });
    });

    it('computes smooth strictly decreasing continuous retrievability across fractional hours and days', () => {
      const t0 = '2026-11-09T10:00:00.000Z';
      const first = scheduleConceptFsrsReview({
        existingFsrsStateJson: null,
        method: 'TeachBack',
        outcome: 'Pass',
        requestedState: 'Solid',
        nowIso: t0,
      });
      expect(first.fsrsStateJson).not.toBeNull();
      expect(first.reviewIntervalDays).toBe(2);
      expect(first.stabilityDays).toBeGreaterThan(2);

      const concept = {
        masteryState: 'Solid' as const,
        fsrsStateJson: first.fsrsStateJson,
        lastVerifiedAt: t0,
        nextReviewAt: first.nextReviewAt,
        reviewIntervalDays: first.reviewIntervalDays,
      };

      const offsetsHours = [0, 12, 24, 72, 14 * 24, 45 * 24];
      const samples = offsetsHours.map((h) =>
        computeConceptRetrievability(concept, addHours(t0, h))
      );

      expect(samples[0].retrievability).toBeCloseTo(1, 5);
      expect(samples[0].needsRefresh).toBe(false);
      expect(samples[0].decayUrgency).toBeCloseTo(0, 5);

      for (let i = 1; i < samples.length; i++) {
        const prev = samples[i - 1];
        const curr = samples[i];
        expect(curr.retrievability).not.toBeNull();
        expect(prev.retrievability).not.toBeNull();
        expect(curr.retrievability!).toBeLessThan(prev.retrievability!);
        expect(curr.retrievability!).toBeGreaterThan(0);
        expect(curr.decayUrgency).toBeGreaterThan(prev.decayUrgency);
        expect(curr.decayUrgency).toBeLessThanOrEqual(1);
      }

      expect(samples[1].needsRefresh).toBe(false);
      expect(samples[2].needsRefresh).toBe(false);

      expect(samples[3].retrievability!).toBeLessThan(0.9);
      expect(samples[3].needsRefresh).toBe(true);
      expect(samples[4].needsRefresh).toBe(true);
      expect(samples[5].needsRefresh).toBe(true);
    });

    it('gracefully computes continuous decay and upgrades legacy Phase 1 concepts without fsrsStateJson', () => {
      const verifiedAt = '2026-11-10T10:00:00.000Z';
      const legacyConcept = {
        masteryState: 'Solid' as const,
        fsrsStateJson: null,
        lastVerifiedAt: verifiedAt,
        nextReviewAt: addDays(verifiedAt, 10),
        reviewIntervalDays: 5,
      };

      const at12h = computeConceptRetrievability(legacyConcept, addHours(verifiedAt, 12));
      const at2d = computeConceptRetrievability(legacyConcept, addDays(verifiedAt, 2));
      const at6d = computeConceptRetrievability(legacyConcept, addDays(verifiedAt, 6));

      expect(at12h.retrievability!).toBeLessThan(1);
      expect(at12h.retrievability!).toBeGreaterThan(0.95);
      expect(at12h.needsRefresh).toBe(false);
      expect(at2d.retrievability!).toBeLessThan(at12h.retrievability!);
      expect(at6d.retrievability!).toBeLessThan(0.9);
      expect(at6d.needsRefresh).toBe(true);

      const upgraded = scheduleConceptFsrsReview({
        existingFsrsStateJson: null,
        method: 'ColdRecall',
        outcome: 'Pass',
        requestedState: 'Solid',
        nowIso: addDays(verifiedAt, 6),
        lastVerifiedAt: verifiedAt,
        currentReviewIntervalDays: 5,
      });
      expect(upgraded.fsrsStateJson).not.toBeNull();
      expect(deserializeFsrsCard(upgraded.fsrsStateJson)).not.toBeNull();
      expect(upgraded.reviewIntervalDays).toBeGreaterThan(5);
      expect(upgraded.reps).toBeGreaterThanOrEqual(2);
    });

    it('prioritizes due cold recalls deterministically by FSRS decay urgency * examYieldWeight without mutating input', () => {
      const now = '2026-12-01T12:00:00.000Z';
      const items = [
        {
          id: 'fresh-low',
          title: 'Truth Tables',
          masteryState: 'Solid' as const,
          lastVerifiedAt: addDays(now, -2),
          nextReviewAt: addHours(now, -2),
          reviewIntervalDays: 2,
          examYieldWeight: 1.0,
        },
        {
          id: 'decayed-high',
          title: 'Structural Induction',
          masteryState: 'Solid' as const,
          lastVerifiedAt: addDays(now, -20),
          nextReviewAt: addDays(now, -18),
          reviewIntervalDays: 2,
          examYieldWeight: 2.5,
        },
        {
          id: 'decayed-med',
          title: 'Predicate Logic',
          masteryState: 'Solid' as const,
          lastVerifiedAt: addDays(now, -14),
          nextReviewAt: addDays(now, -12),
          reviewIntervalDays: 2,
          examYieldWeight: 1.5,
        },
      ];
      const snapshot = items.map((i) => i.id);

      const prioritized = prioritizeDueColdRecalls(items, now);
      expect(items.map((i) => i.id)).toEqual(snapshot);
      expect(prioritized.map((i) => i.id)).toEqual([
        'decayed-high',
        'decayed-med',
        'fresh-low',
      ]);
    });
  });

  describe('8-week TU/e quartile end-to-end simulation (Days 0 -> 56)', () => {
    it('enforces mastery gates, grows FSRS intervals monotonically across Weeks 1-8, handles mid-quartile lapse & recovery, and prioritizes Today Queue recalls', () => {
      const { store } = createTempStore();
      const DAY_0 = '2026-11-09T10:00:00.000Z';

      const year = store.academic.createAcademicYear('2026-2027');
      const quartile = store.academic.createQuartile({
        academicYearId: year.id,
        number: 2,
        startDate: '2026-11-09',
        endDate: '2027-01-24',
        examStartDate: '2027-01-11',
        examEndDate: '2027-01-24',
        status: 'Active',
      });
      const course = store.academic.createCourse({
        quartileId: quartile.id,
        code: '2IT60',
        name: 'Logic and Set Theory',
        ects: 5,
        archetype: 'MathTheory',
      });
      const lecture1 = store.academic.createLecture({
        courseId: course.id,
        weekNumber: 1,
        title: 'Week 1: Foundations & Induction',
      });
      const session = store.sessions.createSession({
        courseId: course.id,
        mode: 'LectureLearning',
        linkedLectureIds: [lecture1.id],
      });

      const [cCore, cLapse, cHighYieldDecayed, cMidDecayed, cFreshDue] =
        store.concepts.upsertLectureConcepts(lecture1.id, [
          { title: 'Structural Induction', summary: 'Base case + inductive step', examYieldWeight: 2.0 },
          { title: 'Quantifier Negation', summary: 'De Morgan for forall/exists', examYieldWeight: 1.8 },
          { title: 'Equivalence Relations', summary: 'Reflexive, symmetric, transitive', examYieldWeight: 2.5 },
          { title: 'Set Comprehensions', summary: 'Russell paradox avoidance', examYieldWeight: 1.0 },
          { title: 'Truth Tables', summary: 'Boolean connective semantics', examYieldWeight: 1.0 },
        ]);

      const exposedRes = store.concepts.recordMasteryCheck({
        conceptId: cCore.id,
        sessionId: session.id,
        method: 'MiniTwist',
        outcome: 'Partial',
        requestedState: 'Exposed',
        evidenceNote: 'Student identified base case but needed prompt for inductive hypothesis.',
        nowIso: DAY_0,
      });
      expect(exposedRes.ok).toBe(true);
      if (!exposedRes.ok) throw new Error('expected ok');
      expect(exposedRes.concept.masteryState).toBe('Exposed');
      expect(exposedRes.concept.fsrsStateJson).not.toBeNull();
      const exposedCard = deserializeFsrsCard(exposedRes.concept.fsrsStateJson)!;
      expect(exposedCard).not.toBeNull();
      expect(exposedCard.reps).toBe(1);
      expect(exposedCard.lapses).toBe(0);

      const selfReportRejected = store.concepts.recordMasteryCheck({
        conceptId: cCore.id,
        sessionId: session.id,
        method: 'TeachBack',
        outcome: 'Pass',
        requestedState: 'Solid',
        evidenceNote: 'Student said yeah I get it, makes sense, move on',
        nowIso: addDays(DAY_0, 1),
      });
      expect(selfReportRejected.ok).toBe(false);
      if (!selfReportRejected.ok) {
        expect(selfReportRejected.code).toBe('ERR_SELF_REPORT_ONLY');
      }

      const shortNoteRejected = store.concepts.recordMasteryCheck({
        conceptId: cCore.id,
        sessionId: session.id,
        method: 'TeachBack',
        outcome: 'Pass',
        requestedState: 'Solid',
        evidenceNote: 'Too short',
        nowIso: addDays(DAY_0, 1),
      });
      expect(shortNoteRejected.ok).toBe(false);
      if (!shortNoteRejected.ok) {
        expect(shortNoteRejected.code).toBe('ERR_INSUFFICIENT_EVIDENCE');
      }

      const untouchedAfterRejects = store.concepts.getConcept(cCore.id)!;
      expect(untouchedAfterRejects.masteryState).toBe('Exposed');
      expect(untouchedAfterRejects.fsrsStateJson).toBe(exposedRes.concept.fsrsStateJson);
      expect(untouchedAfterRejects.nextReviewAt).toBe(exposedRes.concept.nextReviewAt);

      const solidRes = store.concepts.recordMasteryCheck({
        conceptId: cCore.id,
        sessionId: session.id,
        method: 'TeachBack',
        outcome: 'Pass',
        requestedState: 'Solid',
        evidenceNote:
          'Student derived the base case and structural induction step on binary trees independently.',
        nowIso: addDays(DAY_0, 1),
      });
      expect(solidRes.ok).toBe(true);
      if (!solidRes.ok) throw new Error('expected ok');
      expect(solidRes.concept.masteryState).toBe('Solid');
      expect(solidRes.concept.firstSolidAt).toBe(addDays(DAY_0, 1));
      const solidCard = deserializeFsrsCard(solidRes.concept.fsrsStateJson)!;
      expect(solidCard.stability).toBeGreaterThan(exposedCard.stability);
      expect(solidRes.concept.reviewIntervalDays).toBeGreaterThan(
        exposedRes.concept.reviewIntervalDays
      );

      const prematureExamReady = store.concepts.recordMasteryCheck({
        conceptId: cCore.id,
        sessionId: session.id,
        method: 'ColdRecall',
        outcome: 'Pass',
        requestedState: 'ExamReady',
        evidenceNote:
          'Student reconstructed the structural induction proof cleanly from memory after 24h.',
        nowIso: addDays(DAY_0, 2),
      });
      expect(prematureExamReady.ok).toBe(false);
      if (!prematureExamReady.ok) {
        expect(prematureExamReady.code).toBe('ERR_EXAM_READY_GATE');
      }
      expect(store.concepts.getConcept(cCore.id)!.fsrsStateJson).toBe(
        solidRes.concept.fsrsStateJson
      );

      const week1ExamReady = store.concepts.recordMasteryCheck({
        conceptId: cCore.id,
        sessionId: session.id,
        method: 'ColdRecall',
        outcome: 'Pass',
        requestedState: 'ExamReady',
        evidenceNote:
          'Student proved tree height inequality via structural induction completely cold after 72h.',
        nowIso: addDays(DAY_0, 4),
      });
      expect(week1ExamReady.ok).toBe(true);
      if (!week1ExamReady.ok) throw new Error('expected ok');
      expect(week1ExamReady.concept.masteryState).toBe('ExamReady');
      const cardW1 = deserializeFsrsCard(week1ExamReady.concept.fsrsStateJson)!;
      expect(cardW1.stability).toBeGreaterThan(solidCard.stability);
      expect(week1ExamReady.concept.reviewIntervalDays).toBeGreaterThan(
        solidRes.concept.reviewIntervalDays
      );

      const week4Recall = store.concepts.recordMasteryCheck({
        conceptId: cCore.id,
        sessionId: session.id,
        method: 'ColdRecall',
        outcome: 'Pass',
        requestedState: 'ExamReady',
        evidenceNote:
          'Student solved a novel structural induction proof on AST depth without consulting notes.',
        nowIso: addDays(DAY_0, 24),
      });
      expect(week4Recall.ok).toBe(true);
      if (!week4Recall.ok) throw new Error('expected ok');
      const cardW4 = deserializeFsrsCard(week4Recall.concept.fsrsStateJson)!;
      expect(cardW4.stability).toBeGreaterThan(cardW1.stability);
      expect(week4Recall.concept.reviewIntervalDays).toBeGreaterThan(
        week1ExamReady.concept.reviewIntervalDays
      );

      const week8Recall = store.concepts.recordMasteryCheck({
        conceptId: cCore.id,
        sessionId: session.id,
        method: 'ColdRecall',
        outcome: 'Pass',
        requestedState: 'ExamReady',
        evidenceNote:
          'Student aced an exam-week cold recall induction proof under closed-book conditions.',
        nowIso: addDays(DAY_0, 56),
      });
      expect(week8Recall.ok).toBe(true);
      if (!week8Recall.ok) throw new Error('expected ok');
      const cardW8 = deserializeFsrsCard(week8Recall.concept.fsrsStateJson)!;
      expect(cardW8.stability).toBeGreaterThan(cardW4.stability);
      expect(week8Recall.concept.reviewIntervalDays).toBeGreaterThanOrEqual(
        week4Recall.concept.reviewIntervalDays
      );
      expect(week8Recall.concept.reviewIntervalDays).toBeLessThanOrEqual(FSRS_MAX_INTERVAL_DAYS);

      const lapseDay0 = store.concepts.recordMasteryCheck({
        conceptId: cLapse.id,
        sessionId: session.id,
        method: 'TeachBack',
        outcome: 'Pass',
        requestedState: 'Solid',
        evidenceNote:
          'Student correctly negated nested universal and existential quantifiers with concrete domain.',
        nowIso: DAY_0,
      });
      expect(lapseDay0.ok).toBe(true);

      const lapseDay3 = store.concepts.recordMasteryCheck({
        conceptId: cLapse.id,
        sessionId: session.id,
        method: 'ColdRecall',
        outcome: 'Pass',
        requestedState: 'Solid',
        evidenceNote:
          'Student recalled quantifier negation equivalences accurately from blank paper.',
        nowIso: addDays(DAY_0, 3),
      });
      expect(lapseDay3.ok).toBe(true);

      const lapseDay16 = store.concepts.recordMasteryCheck({
        conceptId: cLapse.id,
        sessionId: session.id,
        method: 'ColdRecall',
        outcome: 'Pass',
        requestedState: 'Solid',
        evidenceNote:
          'Student proved prenex negation step cleanly during Week 3 review.',
        nowIso: addDays(DAY_0, 16),
      });
      expect(lapseDay16.ok).toBe(true);
      if (!lapseDay16.ok) throw new Error('expected ok');
      const beforeLapseCard = deserializeFsrsCard(lapseDay16.concept.fsrsStateJson)!;
      expect(beforeLapseCard.lapses).toBe(0);

      const lapseFail = store.concepts.recordMasteryCheck({
        conceptId: cLapse.id,
        sessionId: session.id,
        method: 'ColdRecall',
        outcome: 'Fail',
        requestedState: 'Shaky',
        evidenceNote:
          'Student flipped implication negation inside existential quantifier during cold recall.',
        nowIso: addDays(DAY_0, 28),
      });
      expect(lapseFail.ok).toBe(true);
      if (!lapseFail.ok) throw new Error('expected ok');
      expect(lapseFail.concept.masteryState).toBe('Shaky');
      const afterLapseCard = deserializeFsrsCard(lapseFail.concept.fsrsStateJson)!;
      expect(afterLapseCard.lapses).toBe(beforeLapseCard.lapses + 1);
      expect(afterLapseCard.difficulty).toBeGreaterThan(beforeLapseCard.difficulty);
      expect(afterLapseCard.stability).toBeLessThan(beforeLapseCard.stability);
      expect(lapseFail.concept.reviewIntervalDays).toBeLessThan(
        lapseDay16.concept.reviewIntervalDays
      );

      const lapseRecovered = store.concepts.recordMasteryCheck({
        conceptId: cLapse.id,
        sessionId: session.id,
        method: 'TeachBack',
        outcome: 'Pass',
        requestedState: 'Solid',
        evidenceNote:
          'Student repaired quantifier negation rule and verified counterexample on finite domain.',
        nowIso: addDays(DAY_0, 32),
      });
      expect(lapseRecovered.ok).toBe(true);
      if (!lapseRecovered.ok) throw new Error('expected ok');
      expect(lapseRecovered.concept.masteryState).toBe('Solid');
      const recoveredCard = deserializeFsrsCard(lapseRecovered.concept.fsrsStateJson)!;
      expect(recoveredCard.lapses).toBe(1);
      expect(recoveredCard.stability).toBeGreaterThan(afterLapseCard.stability);
      expect(lapseRecovered.concept.reviewIntervalDays).toBeGreaterThan(
        lapseFail.concept.reviewIntervalDays
      );

      const r1 = store.concepts.recordMasteryCheck({
        conceptId: cHighYieldDecayed.id,
        sessionId: session.id,
        method: 'TeachBack',
        outcome: 'Pass',
        requestedState: 'Solid',
        evidenceNote:
          'Student verified reflexivity, symmetry, and transitivity for congruence mod n.',
        nowIso: DAY_0,
      });
      const r2 = store.concepts.recordMasteryCheck({
        conceptId: cMidDecayed.id,
        sessionId: session.id,
        method: 'TeachBack',
        outcome: 'Pass',
        requestedState: 'Solid',
        evidenceNote:
          'Student wrote bounded set comprehensions cleanly and explained domain restriction.',
        nowIso: addDays(DAY_0, 14),
      });
      const r3 = store.concepts.recordMasteryCheck({
        conceptId: cFreshDue.id,
        sessionId: session.id,
        method: 'TeachBack',
        outcome: 'Pass',
        requestedState: 'Solid',
        evidenceNote:
          'Student constructed truth tables for implication and biconditional without errors.',
        nowIso: addDays(DAY_0, 32),
      });
      expect(r1.ok && r2.ok && r3.ok).toBe(true);

      const day34Iso = addDays(DAY_0, 34);
      const todayQueue = store.queue.buildTodayQueue(day34Iso);
      expect(todayQueue.dueRecalls.map((d) => d.conceptId)).toEqual([
        cHighYieldDecayed.id,
        cMidDecayed.id,
        cFreshDue.id,
      ]);

      const [firstDue, secondDue, thirdDue] = todayQueue.dueRecalls;
      expect(firstDue.needsRefresh).toBe(true);
      expect(firstDue.stabilityDays).toBeGreaterThan(0);
      expect(firstDue.retrievability).not.toBeNull();
      expect(secondDue.retrievability).not.toBeNull();
      expect(thirdDue.retrievability).not.toBeNull();
      expect(firstDue.retrievability!).toBeLessThan(secondDue.retrievability!);
      expect(secondDue.retrievability!).toBeLessThan(thirdDue.retrievability!);

      const courseDue = store.concepts.listDueColdRecalls(course.id, day34Iso);
      expect(courseDue.map((c) => c.id)).toEqual([
        cHighYieldDecayed.id,
        cMidDecayed.id,
        cFreshDue.id,
      ]);

      store.close();
    });

    it('handles same-session Fail -> Solid, same-day Exposed -> Solid, and same-day Solid -> ExamReady without freezing stability', () => {
      const { store } = createTempStore();
      const year = store.academic.createAcademicYear('2026-2027');
      const quartile = store.academic.createQuartile({
        academicYearId: year.id,
        number: 2,
        startDate: '2026-10-01',
        endDate: '2026-12-15',
        examStartDate: '2026-12-01',
        examEndDate: '2026-12-15',
        status: 'Active',
      });
      const course = store.academic.createCourse({
        quartileId: quartile.id,
        code: '2IT60',
        name: 'Logic and Set Theory',
        ects: 5,
        archetype: 'MathTheory',
      });
      const lecture1 = store.academic.createLecture({
        courseId: course.id,
        weekNumber: 1,
        title: 'Week 1: Foundations',
      });
      const session = store.sessions.createSession({
        courseId: course.id,
        mode: 'LectureLearning',
        linkedLectureIds: [lecture1.id],
      });

      const [cScaffold, cExposedSameDay, cExamSameDay] = store.concepts.upsertLectureConcepts(
        lecture1.id,
        [
          { title: 'Inductive Step Scaffolding', summary: 'Base + step' },
          { title: 'Relation Closure', summary: 'Transitive closure' },
          { title: 'Bijection Proofs', summary: 'Injective + surjective' },
        ]
      );

      // 1. Same-session Fail -> Shaky -> re-scaffold -> Pass -> Solid (+20m)
      const failRes = store.concepts.recordMasteryCheck({
        conceptId: cScaffold.id,
        sessionId: session.id,
        method: 'TeachBack',
        outcome: 'Fail',
        requestedState: 'Shaky',
        evidenceNote: 'Student skipped the base case and assumed the full inductive claim.',
        nowIso: '2026-10-01T09:00:00.000Z',
      });
      expect(failRes.ok).toBe(true);

      const solidAfterFail = store.concepts.recordMasteryCheck({
        conceptId: cScaffold.id,
        sessionId: session.id,
        method: 'TeachBack',
        outcome: 'Pass',
        requestedState: 'Solid',
        evidenceNote:
          'Student rebuilt both the base case and inductive hypothesis step from scratch without hints.',
        nowIso: '2026-10-01T09:20:00.000Z',
      });
      expect(solidAfterFail.ok).toBe(true);
      if (!solidAfterFail.ok) throw new Error('expected ok');
      const scaffoldCard = deserializeFsrsCard(solidAfterFail.concept.fsrsStateJson)!;
      expect(scaffoldCard.stability).toBeGreaterThanOrEqual(2);
      expect(solidAfterFail.concept.reviewIntervalDays).toBeGreaterThanOrEqual(2);
      const sixHoursLater = computeConceptRetrievability(
        solidAfterFail.concept,
        '2026-10-01T15:20:00.000Z'
      );
      expect(sixHoursLater.needsRefresh).toBe(false);
      expect(sixHoursLater.retrievability).toBeGreaterThan(0.95);

      // 2. Same-day Exposed (Partial) -> Solid (Pass, +20m)
      const partialRes = store.concepts.recordMasteryCheck({
        conceptId: cExposedSameDay.id,
        sessionId: session.id,
        method: 'MiniTwist',
        outcome: 'Partial',
        requestedState: 'Exposed',
        evidenceNote: 'Student defined transitive closure but missed reflexive edge case.',
        nowIso: '2026-10-01T10:00:00.000Z',
      });
      expect(partialRes.ok).toBe(true);
      if (!partialRes.ok) throw new Error('expected ok');
      const partialCard = deserializeFsrsCard(partialRes.concept.fsrsStateJson)!;

      const solidSameDay = store.concepts.recordMasteryCheck({
        conceptId: cExposedSameDay.id,
        sessionId: session.id,
        method: 'TeachBack',
        outcome: 'Pass',
        requestedState: 'Solid',
        evidenceNote:
          'Student corrected the reflexive closure edge case and proved idempotence cleanly.',
        nowIso: '2026-10-01T10:20:00.000Z',
      });
      expect(solidSameDay.ok).toBe(true);
      if (!solidSameDay.ok) throw new Error('expected ok');
      const solidSameDayCard = deserializeFsrsCard(solidSameDay.concept.fsrsStateJson)!;
      expect(solidSameDayCard.stability).toBeGreaterThan(partialCard.stability);
      expect(solidSameDay.concept.reviewIntervalDays).toBeGreaterThan(
        partialRes.concept.reviewIntervalDays
      );

      // 3. Same-day Solid -> ExamReady via ExamQuestion (+2h)
      const firstSolid = store.concepts.recordMasteryCheck({
        conceptId: cExamSameDay.id,
        sessionId: session.id,
        method: 'TeachBack',
        outcome: 'Pass',
        requestedState: 'Solid',
        evidenceNote: 'Student proved injectivity and surjectivity for f(x) = 2x + 1 on reals.',
        nowIso: '2026-10-01T11:00:00.000Z',
      });
      expect(firstSolid.ok).toBe(true);
      if (!firstSolid.ok) throw new Error('expected ok');
      const firstSolidCard = deserializeFsrsCard(firstSolid.concept.fsrsStateJson)!;

      const sameDayExamReady = store.concepts.recordMasteryCheck({
        conceptId: cExamSameDay.id,
        sessionId: session.id,
        method: 'ExamQuestion',
        outcome: 'Pass',
        requestedState: 'ExamReady',
        evidenceNote:
          'Student solved a full TU/e past exam bijection construction unassisted under timed conditions.',
        nowIso: '2026-10-01T13:00:00.000Z',
      });
      expect(sameDayExamReady.ok).toBe(true);
      if (!sameDayExamReady.ok) throw new Error('expected ok');
      const examReadyCard = deserializeFsrsCard(sameDayExamReady.concept.fsrsStateJson)!;
      expect(examReadyCard.stability).toBeGreaterThan(firstSolidCard.stability);
      expect(sameDayExamReady.concept.reviewIntervalDays).toBeGreaterThan(
        firstSolid.concept.reviewIntervalDays
      );

      store.close();
    });

    it('rejects out-of-bounds FSRS-6 memory states in deserializeFsrsCard, handles clock skew, and never flags Untouched concepts as needing refresh', () => {
      const DAY_0 = '2026-11-09T10:00:00.000Z';
      const invalidPayloads = [
        JSON.stringify({
          due: DAY_0,
          stability: 0,
          difficulty: 5,
          scheduled_days: 1,
          reps: 1,
          lapses: 0,
          state: 2,
          last_review: DAY_0,
        }),
        JSON.stringify({
          due: DAY_0,
          stability: 2,
          difficulty: 0.5,
          scheduled_days: 2,
          reps: 1,
          lapses: 0,
          state: 2,
          last_review: DAY_0,
        }),
        JSON.stringify({
          due: DAY_0,
          stability: 0.0001,
          difficulty: 5,
          scheduled_days: 1,
          reps: 1,
          lapses: 0,
          state: 2,
          last_review: DAY_0,
        }),
        JSON.stringify({
          due: DAY_0,
          stability: 2,
          difficulty: 5,
          scheduled_days: 0,
          reps: 0,
          lapses: 0,
          state: 0,
        }),
      ];

      for (const payload of invalidPayloads) {
        expect(deserializeFsrsCard(payload)).toBeNull();
        // Must recover cleanly instead of throwing FSRSValidationError
        const recovered = scheduleConceptFsrsReview({
          existingFsrsStateJson: payload,
          method: 'TeachBack',
          outcome: 'Pass',
          requestedState: 'Solid',
          nowIso: addDays(DAY_0, 1),
          firstSolidAt: null,
        });
        expect(recovered.stabilityDays).toBeGreaterThan(1);
        expect(recovered.fsrsStateJson).not.toBeNull();
      }

      // Clock skew: nowIso earlier than last_review must not crash or yield NaN / R > 1
      const valid = scheduleConceptFsrsReview({
        existingFsrsStateJson: null,
        method: 'TeachBack',
        outcome: 'Pass',
        requestedState: 'Solid',
        nowIso: addDays(DAY_0, 5),
        firstSolidAt: null,
      });
      const skewTelemetry = computeConceptRetrievability(
        {
          masteryState: 'Solid',
          fsrsStateJson: valid.fsrsStateJson,
          nextReviewAt: valid.nextReviewAt,
          reviewIntervalDays: valid.reviewIntervalDays,
        },
        addDays(DAY_0, 3)
      );
      expect(skewTelemetry.retrievability).toBe(1);
      expect(skewTelemetry.needsRefresh).toBe(false);

      const skewReview = scheduleConceptFsrsReview({
        existingFsrsStateJson: valid.fsrsStateJson,
        method: 'ColdRecall',
        outcome: 'Pass',
        requestedState: 'Solid',
        nowIso: addDays(DAY_0, 4),
        firstSolidAt: addDays(DAY_0, 5),
      });
      expect(Number.isFinite(skewReview.stabilityDays)).toBe(true);
      expect(skewReview.stabilityDays).toBeGreaterThan(0);

      // Untouched concept with stale nextReviewAt / fsrsStateJson must never flag needsRefresh
      const untouchedStale = computeConceptRetrievability(
        {
          masteryState: 'Untouched',
          fsrsStateJson: valid.fsrsStateJson,
          nextReviewAt: DAY_0,
          reviewIntervalDays: 2,
        },
        addDays(DAY_0, 20)
      );
      expect(untouchedStale.needsRefresh).toBe(false);
      expect(untouchedStale.isDue).toBe(false);
      expect(untouchedStale.retrievability).toBeNull();

      // NaN examYieldWeight or NaN retrievability must not destabilize prioritizeDueColdRecalls
      const sortedSafe = prioritizeDueColdRecalls(
        [
          {
            id: 'a',
            title: 'Alpha',
            masteryState: 'Solid',
            retrievability: Number.NaN,
            examYieldWeight: Number.NaN,
            nextReviewAt: DAY_0,
          },
          {
            id: 'b',
            title: 'Beta',
            masteryState: 'Solid',
            retrievability: 0.4,
            examYieldWeight: 2.0,
            nextReviewAt: DAY_0,
          },
        ],
        addDays(DAY_0, 5)
      );
      expect(sortedSafe[0].id).toBe('b');
    });
  });
});
