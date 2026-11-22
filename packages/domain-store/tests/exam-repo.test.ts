import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDomainStore, deserializeFsrsCard, type DomainStore } from '../src/index.js';

const tempDirs: string[] = [];

function createTempStore(): { dir: string; store: DomainStore } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-exam-repo-'));
  tempDirs.push(dir);
  const store = createDomainStore(path.join(dir, 'aristotle.sqlite'), dir);
  return { dir, store };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function seedCourseFixture(store: DomainStore) {
  const year = store.academic.getOrCreateAcademicYear('2026-2027');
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
    targetGrade: 7.5,
  });
  const lecture1 = store.academic.createLecture({
    courseId: course.id,
    weekNumber: 1,
    title: 'Propositional Logic & Truth Tables',
    scheduledAt: '2026-11-21T09:00:00.000Z',
    status: 'Studied',
  });
  const lecture2 = store.academic.createLecture({
    courseId: course.id,
    weekNumber: 2,
    title: 'Structural Induction & Proofs',
    scheduledAt: '2026-11-23T09:00:00.000Z',
    status: 'Attended',
  });
  return { year, quartile, course, lecture1, lecture2 };
}

describe('ExamRepo & Ramp-Up Track', () => {
  it('applies smart default rampUpLeadDays per exam kind and filters Today Queue examPrepBlocks accordingly', () => {
    const { store } = createTempStore();
    const { course, lecture1, lecture2 } = seedCourseFixture(store);

    const [cWeak] = store.concepts.upsertLectureConcepts(lecture2.id, [
      { title: 'Strong Induction', summary: 'Base case and strong IH', examYieldWeight: 2.5 },
    ]);
    const [cSolid] = store.concepts.upsertLectureConcepts(lecture1.id, [
      { title: 'Truth Tables', summary: 'Boolean valuations', examYieldWeight: 1.5 },
    ]);

    const prepSession = store.sessions.createSession({
      courseId: course.id,
      mode: 'LectureLearning',
      linkedLectureIds: [lecture1.id],
    });
    store.concepts.recordMasteryCheck({
      conceptId: cSolid.id,
      sessionId: prepSession.id,
      method: 'TeachBack',
      outcome: 'Pass',
      requestedState: 'Solid',
      evidenceNote: 'Explained truth tables accurately and constructed valuation examples cleanly.',
      nowIso: '2026-11-20T10:00:00.000Z',
    });

    const midtermInWindow = store.academic.createExam({
      courseId: course.id,
      kind: 'Midterm',
      title: 'Midterm Logic',
      examAt: '2026-11-26T13:30:00.000Z', // 5 days from 2026-11-21 -> inside default 7d
    });
    const midtermOutsideWindow = store.academic.createExam({
      courseId: course.id,
      kind: 'Midterm',
      title: 'Late Midterm',
      examAt: '2026-12-02T13:30:00.000Z', // 11 days away -> outside default 7d
    });
    const finalInWindow = store.academic.createExam({
      courseId: course.id,
      kind: 'Final',
      title: 'Final Exam',
      examAt: '2026-12-03T09:00:00.000Z', // 12 days away -> inside default 14d
    });
    const resitExam = store.academic.createExam({
      courseId: course.id,
      kind: 'Resit',
      title: 'Resit Exam',
      examAt: '2027-02-01T09:00:00.000Z',
    });
    const quizExam = store.academic.createExam({
      courseId: course.id,
      kind: 'Quiz',
      title: 'Week 2 Quiz',
      examAt: '2026-12-10T09:00:00.000Z',
    });
    const explicitOverrideExam = store.academic.createExam({
      courseId: course.id,
      kind: 'Midterm',
      title: 'Custom Lead Midterm',
      examAt: '2026-12-10T09:00:00.000Z',
      rampUpLeadDays: 21,
    });

    expect(midtermInWindow.rampUpLeadDays).toBe(7);
    expect(midtermOutsideWindow.rampUpLeadDays).toBe(7);
    expect(finalInWindow.rampUpLeadDays).toBe(14);
    expect(resitExam.rampUpLeadDays).toBe(10);
    expect(quizExam.rampUpLeadDays).toBe(3);
    expect(explicitOverrideExam.rampUpLeadDays).toBe(21);

    store.academic.linkExamConcepts(midtermInWindow.id, [cWeak.id, cSolid.id]);
    store.academic.linkExamConcepts(finalInWindow.id, [cWeak.id, cSolid.id]);

    const today = store.queue.buildTodayQueue('2026-11-21T12:00:00.000Z');
    const queuedExamIds = today.examPrepBlocks.map((b) => b.examId);
    expect(queuedExamIds).toContain(midtermInWindow.id);
    expect(queuedExamIds).toContain(finalInWindow.id);
    expect(queuedExamIds).toContain(explicitOverrideExam.id);
    expect(queuedExamIds).not.toContain(midtermOutsideWindow.id);
    expect(queuedExamIds).not.toContain(resitExam.id);
    expect(queuedExamIds).not.toContain(quizExam.id);

    const midtermBlock = today.examPrepBlocks.find((b) => b.examId === midtermInWindow.id)!;
    expect(midtermBlock.rampUpLeadDays).toBe(7);
    expect(['ExamPrepCoached', 'ExamPrepTimedSimulation']).toContain(midtermBlock.recommendedMode);
    expect(midtermBlock.priorityDrillConcepts.length).toBeGreaterThan(0);
    expect(midtermBlock.priorityDrillConcepts[0].conceptId).toBe(cWeak.id);

    const summaries = store.exams.listAllExamsWithSummary(course.id, '2026-11-21T12:00:00.000Z');
    const midtermSummary = summaries.find((s) => s.id === midtermInWindow.id)!;
    const lateSummary = summaries.find((s) => s.id === midtermOutsideWindow.id)!;
    expect(midtermSummary.courseCode).toBe('2IT60');
    expect(midtermSummary.rampUpActive).toBe(true);
    expect(lateSummary.rampUpActive).toBe(false);

    store.close();
  });

  it('maps past-exam questions, recomputes yield weights, computes Topic Frequency, and ranks Priority Drill Queue with High Yield + Low Mastery first', () => {
    const { store } = createTempStore();
    const { course, lecture1, lecture2 } = seedCourseFixture(store);

    const otherCourse = store.academic.createCourse({
      quartileId: course.quartileId,
      code: '2IL50',
      name: 'Data Structures',
      archetype: 'ProgrammingSystems',
    });
    const otherLecture = store.academic.createLecture({
      courseId: otherCourse.id,
      weekNumber: 1,
      title: 'Heaps',
    });
    const [otherConcept] = store.concepts.upsertLectureConcepts(otherLecture.id, [
      { title: 'Binary Heap', summary: 'Heap invariant' },
    ]);

    const [cSolidHighYield, cUntouchedLowYield, cShakyHighYield, cExposedMedYield] =
      store.concepts.upsertLectureConcepts(lecture2.id, [
        { title: 'Natural Deduction', summary: 'Proof rules' },
        { title: 'Set Comprehensions', summary: 'Builder notation' },
        { title: 'Structural Induction', summary: 'Inductive proofs on trees' },
        { title: 'Equivalence Relations', summary: 'Reflexive, symmetric, transitive' },
      ]);

    const session = store.sessions.createSession({
      courseId: course.id,
      mode: 'LectureLearning',
      linkedLectureIds: [lecture2.id],
    });

    // Make cSolidHighYield Solid (fresh), cShakyHighYield Shaky, cExposedMedYield Exposed, cUntouchedLowYield Untouched
    store.concepts.recordMasteryCheck({
      conceptId: cSolidHighYield.id,
      sessionId: session.id,
      method: 'TeachBack',
      outcome: 'Pass',
      requestedState: 'Solid',
      evidenceNote: 'Derived full natural deduction proofs without assistance or hesitation.',
      nowIso: '2026-11-21T10:00:00.000Z',
    });
    store.concepts.recordMasteryCheck({
      conceptId: cShakyHighYield.id,
      sessionId: session.id,
      method: 'MiniTwist',
      outcome: 'Fail',
      requestedState: 'Shaky',
      evidenceNote: 'Missed the inductive hypothesis step on recursive binary tree leaves.',
      nowIso: '2026-11-21T10:05:00.000Z',
    });
    store.concepts.recordMasteryCheck({
      conceptId: cExposedMedYield.id,
      sessionId: session.id,
      method: 'TeachBack',
      outcome: 'Partial',
      requestedState: 'Exposed',
      evidenceNote: 'Recalled reflexivity and symmetry but struggled with transitivity proof.',
      nowIso: '2026-11-21T10:10:00.000Z',
    });

    const pastExamAsset = store.academic.createMaterialAsset({
      courseId: course.id,
      kind: 'PastExam',
      originalFilename: '2IT60-Midterm-2025.pdf',
      vaultRelPath: 'vault/2026-2027/Q2/2IT60/2IT60-Midterm-2025.pdf',
      mimeType: 'application/pdf',
      byteSize: 2048,
      pageCount: 6,
      sha256: 'past-exam-sha',
    });

    const exam = store.academic.createExam({
      courseId: course.id,
      kind: 'Midterm',
      title: '2IT60 Midterm',
      examAt: '2026-11-27T13:30:00.000Z',
      allowedAids: 'ClosedBook',
      formatTags: ['FormalProof', 'ShortConceptual'],
    });
    store.academic.linkExamLectures(exam.id, [lecture1.id, lecture2.id]);
    store.academic.linkExamConcepts(exam.id, [
      cSolidHighYield.id,
      cUntouchedLowYield.id,
      cShakyHighYield.id,
      cExposedMedYield.id,
    ]);

    // Cross-course concept must be rejected
    expect(() =>
      store.exams.mapQuestionsAndRecomputeYield(exam.id, {
        sourceAssetId: pastExamAsset.id,
        mappings: [
          {
            questionRef: '2025 Q9',
            conceptId: otherConcept.id,
            points: 10,
            questionFormat: 'FormalProof',
          },
        ],
      })
    ).toThrow(/ERR_CROSS_COURSE_DENIED/);

    const mapped = store.exams.mapQuestionsAndRecomputeYield(exam.id, {
      sourceAssetId: pastExamAsset.id,
      mappings: [
        {
          questionRef: '2025 Q1',
          conceptId: cSolidHighYield.id,
          points: 30,
          questionFormat: 'FormalProof',
        },
        {
          questionRef: '2025 Q2a',
          conceptId: cShakyHighYield.id,
          points: 20,
          questionFormat: 'FormalProof',
        },
        {
          questionRef: '2025 Q2b',
          conceptId: cShakyHighYield.id,
          points: 15,
          questionFormat: 'ShortConceptual',
        },
        {
          questionRef: '2025 Q3',
          conceptId: cExposedMedYield.id,
          points: 20,
          questionFormat: 'ShortConceptual',
        },
        {
          questionRef: '2025 Q4',
          conceptId: cUntouchedLowYield.id,
          points: 15,
          questionFormat: 'ShortConceptual',
        },
      ],
    });

    expect(mapped.mappings).toHaveLength(5);

    // Yield formula: min(5, max(1, round2(1 + totalPoints / 20)))
    const shakyNode = store.concepts.getConcept(cShakyHighYield.id)!;
    expect(shakyNode.examYieldWeight).toBe(2.75); // 1 + 35/20
    const solidNode = store.concepts.getConcept(cSolidHighYield.id)!;
    expect(solidNode.examYieldWeight).toBe(2.5); // 1 + 30/20

    // Topic frequency ordered by totalPoints DESC
    expect(mapped.topicFrequency[0].conceptId).toBe(cShakyHighYield.id);
    expect(mapped.topicFrequency[0].totalPoints).toBe(35);
    expect(mapped.topicFrequency[0].questionCount).toBe(2);
    expect(mapped.topicFrequency[0].sharePct).toBe(35);
    expect(mapped.topicFrequency[0].formats.sort()).toEqual(['FormalProof', 'ShortConceptual']);

    // Priority Drill Queue: High-yield Shaky first, then Untouched, then Exposed, then Solid
    const drillOrder = mapped.priorityDrillQueue.map((item) => item.conceptId);
    expect(drillOrder[0]).toBe(cShakyHighYield.id);
    expect(drillOrder[1]).toBe(cUntouchedLowYield.id);
    expect(drillOrder[2]).toBe(cExposedMedYield.id);
    expect(drillOrder[3]).toBe(cSolidHighYield.id);

    // Full blueprint detail
    const blueprint = store.exams.getExamBlueprintDetail(exam.id)!;
    expect(blueprint.exam.id).toBe(exam.id);
    expect(blueprint.course.code).toBe('2IT60');
    expect(blueprint.coveredLectures).toHaveLength(2);
    expect(blueprint.pastExamAssets.some((a) => a.id === pastExamAsset.id)).toBe(true);
    expect(blueprint.questionMappings[0].sourceFilename).toBe('2IT60-Midterm-2025.pdf');
    expect(blueprint.priorityDrillQueue[0].conceptId).toBe(cShakyHighYield.id);

    store.close();
  });

  it('generates strictly Synthetic papers with grounded source citations and rejects un-cited custom papers', () => {
    const { store } = createTempStore();
    const { course, lecture1, lecture2 } = seedCourseFixture(store);

    const slidesAsset = store.academic.createMaterialAsset({
      courseId: course.id,
      lectureId: lecture2.id,
      kind: 'Slides',
      originalFilename: 'week2-induction.pdf',
      vaultRelPath: 'vault/2026-2027/Q2/2IT60/week2-induction.pdf',
      mimeType: 'application/pdf',
      byteSize: 4096,
      pageCount: 2,
      sha256: 'slides-sha',
      textIndexStatus: 'Indexed',
    });
    store.academic.saveMaterialPages(slidesAsset.id, [
      {
        pageNumber: 1,
        heading: 'Structural Induction Basics',
        extractedText: 'Define inductive sets and prove base + step cases.',
      },
      {
        pageNumber: 2,
        heading: 'Strong Induction Examples',
        extractedText: 'Apply strong induction to tree height inequalities.',
      },
    ]);

    const [c1, c2] = store.concepts.upsertLectureConcepts(lecture2.id, [
      {
        title: 'Structural Induction',
        summary: 'Prove properties over recursively defined structures',
        sourceAssetId: slidesAsset.id,
        sourcePageStart: 1,
        sourcePageEnd: 1,
        examYieldWeight: 2.8,
      },
      {
        title: 'Strong Induction',
        summary: 'Assume P(k) for all k < n to prove P(n)',
        sourceAssetId: slidesAsset.id,
        sourcePageStart: 2,
        sourcePageEnd: 2,
        examYieldWeight: 2.2,
      },
    ]);

    const exam = store.academic.createExam({
      courseId: course.id,
      kind: 'Midterm',
      title: 'Midterm 1',
      examAt: '2026-11-28T09:00:00.000Z',
      durationMinutes: 90,
      formatTags: ['FormalProof', 'ShortConceptual'],
    });
    store.academic.linkExamLectures(exam.id, [lecture1.id, lecture2.id]);
    store.academic.linkExamConcepts(exam.id, [c1.id, c2.id]);

    // Caller spoofing provenance: 'PastExam' must still produce provenance === 'Synthetic'
    const generated = store.exams.generateSyntheticExamPaper(exam.id, {
      scope: 'WeakSpotMiniMock',
      difficulty: 'Hard',
      ...({ provenance: 'PastExam' } as Record<string, unknown>),
    });

    expect(generated.provenance).toBe('Synthetic');
    expect(generated.provenanceLabel).toContain('Synthetic Practice');
    expect(generated.sourceLectureIds).toEqual([lecture1.id, lecture2.id]);
    const questions = generated.paper.questions as Array<{
      ref: string;
      prompt_md: string;
      points: number;
      concept_ids: string[];
      source_citations: string[];
      rubric_md: string;
    }>;
    expect(questions.length).toBeGreaterThanOrEqual(2);
    for (const q of questions) {
      expect(q.source_citations.length).toBeGreaterThanOrEqual(1);
      expect(q.prompt_md.length).toBeGreaterThan(10);
      expect(q.rubric_md.length).toBeGreaterThan(10);
      expect(q.points).toBeGreaterThan(0);
    }

    // Reject explicit custom questions with empty source_citations
    expect(() =>
      store.exams.generateSyntheticExamPaper(exam.id, {
        title: 'Uncited Mock',
        questions: [
          {
            ref: 'Q1',
            prompt_md: 'Prove something ungrounded.',
            points: 10,
            concept_ids: [c1.id],
            source_citations: [],
            rubric_md: '10 pts',
          },
        ],
      })
    ).toThrow(/ERR_MISSING_SOURCE_CITATIONS/);

    store.close();
  });

  it('atomically submits attempts, locks pre-submit timed postmortem, and applies ConceptGap postmortem side effects', () => {
    const { store } = createTempStore();
    const { course, lecture2 } = seedCourseFixture(store);

    const [cInduction] = store.concepts.upsertLectureConcepts(lecture2.id, [
      { title: 'Structural Induction', summary: 'Base case + inductive step' },
    ]);

    // First verify concept as Solid so we can observe Solid -> Shaky downgrade
    const learnSession = store.sessions.createSession({
      courseId: course.id,
      mode: 'LectureLearning',
      linkedLectureIds: [lecture2.id],
    });
    store.concepts.recordMasteryCheck({
      conceptId: cInduction.id,
      sessionId: learnSession.id,
      method: 'TeachBack',
      outcome: 'Pass',
      requestedState: 'Solid',
      evidenceNote: 'Demonstrated structural induction proof on binary trees cleanly.',
      nowIso: '2026-11-20T12:00:00.000Z',
    });
    const solidBeforeExam = store.concepts.getConcept(cInduction.id)!;
    expect(solidBeforeExam.masteryState).toBe('Solid');
    const preExamCard = deserializeFsrsCard(solidBeforeExam.fsrsStateJson)!;
    expect(preExamCard).not.toBeNull();
    expect(preExamCard.lapses).toBe(0);

    const exam = store.academic.createExam({
      courseId: course.id,
      kind: 'Midterm',
      title: 'Midterm Logic',
      examAt: '2026-11-26T09:00:00.000Z',
      durationMinutes: 90,
      allowedAids: 'ClosedBook',
    });

    const paper = store.exams.generateSyntheticExamPaper(exam.id, {
      scope: 'WeakSpotMiniMock',
      difficulty: 'Standard',
    });

    const attempt = store.exams.startExamAttempt(exam.id, {
      provenance: 'Synthetic',
      mode: 'TimedSimulation',
      syntheticPaperId: paper.id,
    });
    expect(attempt.status).toBe('InProgress');
    expect(store.academic.getExam(exam.id)?.status).toBe('InRampUp');

    // Pre-submit postmortem on TimedSimulation MUST fail with ERR_EXAM_NOT_SUBMITTED
    expect(() =>
      store.exams.recordExamPostmortem(attempt.id, {
        scoreObtained: 15,
        scoreMax: 40,
        gradedItems: [
          {
            questionRef: 'Q1',
            pointsAwarded: 15,
            pointsPossible: 40,
            feedbackMd: 'Missing inductive step case',
          },
        ],
        errorTags: [
          {
            questionRef: 'Q1',
            conceptId: cInduction.id,
            rootCause: 'ConceptGap',
            note: 'Confused weak and strong induction hypothesis.',
          },
        ],
      })
    ).toThrow(/ERR_EXAM_NOT_SUBMITTED/);

    // Checkpoint answers while InProgress
    const checkpointed = store.exams.checkpointExamAttemptAnswers(attempt.id, {
      answers: { Q1: 'Base case n=0 holds.' },
      timeSpentSec: 600,
    });
    expect(checkpointed.answers).toEqual({ Q1: 'Base case n=0 holds.' });
    expect(checkpointed.timeSpentSec).toBe(600);

    // Submit atomically
    const submitted = store.exams.submitExamAttempt(attempt.id, {
      answers: { Q1: 'Base case n=0 holds. Step: ...' },
      timeSpentSec: 1200,
    });
    expect(submitted.alreadySubmitted).toBe(false);
    expect(submitted.attempt.status).toBe('Submitted');
    expect(submitted.attempt.submittedAt).toBeTruthy();
    expect(submitted.attempt.timeSpentSec).toBe(1200);

    // Idempotent second submit
    const submittedAgain = store.exams.submitExamAttempt(attempt.id);
    expect(submittedAgain.alreadySubmitted).toBe(true);
    expect(submittedAgain.attempt.status).toBe('Submitted');

    // Post-submit postmortem now succeeds
    const postmortem = store.exams.recordExamPostmortem(attempt.id, {
      scoreObtained: 18,
      scoreMax: 40,
      gradedItems: [
        {
          questionRef: 'Q1',
          pointsAwarded: 18,
          pointsPossible: 40,
          feedbackMd: 'Base case right, IH step incomplete.',
        },
      ],
      errorTags: [
        {
          questionRef: 'Q1',
          conceptId: cInduction.id,
          rootCause: 'ConceptGap',
          note: 'Assumed P(k+1) instead of P(k) in the inductive step.',
        },
        {
          questionRef: 'Q2',
          rootCause: 'TimePressure',
          note: 'Ran out of time before checking boundary cases.',
        },
      ],
    });

    expect(postmortem.attempt.status).toBe('Graded');
    expect(postmortem.attempt.scoreObtained).toBe(18);
    expect(postmortem.downgradedConcepts).toHaveLength(1);
    expect(postmortem.downgradedConcepts[0].id).toBe(cInduction.id);
    expect(postmortem.downgradedConcepts[0].masteryState).toBe('Shaky');
    expect(postmortem.downgradedConcepts[0].reviewIntervalDays).toBe(1);
    const postExamCard = deserializeFsrsCard(postmortem.downgradedConcepts[0].fsrsStateJson)!;
    expect(postExamCard).not.toBeNull();
    expect(postExamCard.lapses).toBeGreaterThanOrEqual(1);
    expect(postExamCard.stability).toBeLessThan(preExamCard.stability);
    expect(postmortem.catchUpItems).toHaveLength(2);
    expect(postmortem.catchUpItems[0].triageTier).toBe('Critical');
    expect(postmortem.catchUpItems[1].triageTier).toBe('Important');

    // Learner profile blindSpots updated
    const profile = store.queue.getLearnerProfile();
    expect(
      profile.blindSpots.some(
        (b) => b.domain === 'ConceptGap' && b.description.includes('Assumed P(k+1)')
      )
    ).toBe(true);

    // Submitting again after Graded MUST NOT revert Graded -> Submitted
    const afterGradedSubmit = store.exams.submitExamAttempt(attempt.id);
    expect(afterGradedSubmit.alreadySubmitted).toBe(true);
    expect(afterGradedSubmit.attempt.status).toBe('Graded');

    store.close();
  });
});
