import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDomainStore, type DomainStore } from '@aristotle/domain-store';
import type { AllowedAids, ExamAttemptStatus, SessionMode } from '@aristotle/shared';

export interface SeededStoreOptions {
  slideOutlinePages?: number;
  mode?: SessionMode;
  allowedAids?: AllowedAids;
  attemptStatus?: ExamAttemptStatus;
  extremeBloat?: boolean;
}

export interface SeededTestStore {
  store: DomainStore;
  courseId: string;
  sessionId: string;
  lectureId: string;
  slidesAssetId: string;
  formulaSheetAssetId: string;
  examId?: string;
  attemptId?: string;
  cleanup: () => void;
}

export function createSeededTestStore(opts: SeededStoreOptions = {}): SeededTestStore {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-agent-runtime-test-'));
  const dbPath = path.join(tmpDir, 'aristotle.db');
  const store = createDomainStore(dbPath, tmpDir);

  const year = store.academic.createAcademicYear('2026-2027');
  const quartile = store.academic.createQuartile({
    academicYearId: year.id,
    number: 1,
    startDate: '2026-09-01',
    endDate: '2026-10-25',
    examStartDate: '2026-10-26',
    examEndDate: '2026-11-06',
    status: 'Active',
  });

  const course = store.academic.createCourse({
    quartileId: quartile.id,
    code: '2IL50',
    name: opts.extremeBloat
      ? `Data Structures & Algorithms ${'Extended Syllabus '.repeat(120)}`
      : 'Data Structures & Algorithms',
    archetype: 'Hybrid',
    gradingRules: {
      components: [
        { id: 'exam', name: 'Final Exam', category: 'FinalExam', weightPct: 70, dropLowestK: 0 },
        { id: 'hw', name: 'Assignments', category: 'Homework', weightPct: 30, dropLowestK: 1 },
      ],
      passThresholds: [
        { scope: 'component', componentId: 'exam', minGrade: 5.0 },
        { scope: 'overall', minGrade: 5.5 },
      ],
    },
  });

  const lecture = store.academic.createLecture({
    courseId: course.id,
    weekNumber: 3,
    title: 'Breadth-First Search & Shortest Paths',
    status: 'Attended',
  });

  const slidePages = opts.slideOutlinePages ?? 12;
  const outline = Array.from({ length: slidePages }, (_, i) => ({
    pageNumber: i + 1,
    title: opts.extremeBloat
      ? `Slide ${i + 1}: ${'Very Long Detailed Graph Traversal Topic Description '.repeat(8)}`
      : `Slide ${i + 1}: Graph Traversal & Queue Invariant Step ${i + 1}`,
  }));

  const slidesAsset = store.academic.createMaterialAsset({
    courseId: course.id,
    lectureId: lecture.id,
    kind: 'Slides',
    originalFilename: 'lecture-03-bfs.pdf',
    vaultRelPath: 'vault/2IL50/lecture-03-bfs.pdf',
    mimeType: 'application/pdf',
    byteSize: 204800,
    pageCount: slidePages,
    sha256: 'a'.repeat(64),
    outline,
    textIndexStatus: 'Indexed',
  });

  const formulaSheetAsset = store.academic.createMaterialAsset({
    courseId: course.id,
    kind: 'FormulaSheet',
    originalFilename: '2IL50-formula-sheet.pdf',
    vaultRelPath: 'vault/2IL50/2IL50-formula-sheet.pdf',
    mimeType: 'application/pdf',
    byteSize: 40960,
    pageCount: 2,
    sha256: 'b'.repeat(64),
    outline: [
      { pageNumber: 1, title: 'Asymptotic Bounds & Master Theorem' },
      { pageNumber: 2, title: 'Graph Traversal Complexities' },
    ],
    textIndexStatus: 'Indexed',
  });

  // Concepts: 1 prerequisite (from another lecture) + target concepts on this lecture
  const prereqLecture = store.academic.createLecture({
    courseId: course.id,
    weekNumber: 1,
    title: 'Queues & Graph Representations',
    status: 'Studied',
  });

  const [prereqConcept] = store.concepts.upsertLectureConcepts(prereqLecture.id, [
    {
      title: 'Adjacency Lists',
      summary: 'Graph representation using per-vertex neighbor lists.',
      sourceAssetId: slidesAsset.id,
      sourcePageStart: 1,
      sourcePageEnd: 3,
    },
  ]);

  const targetConceptCount = opts.extremeBloat ? 40 : 2;
  const targetConceptInputs = Array.from({ length: targetConceptCount }, (_, idx) => ({
    title: opts.extremeBloat
      ? `Target Concept ${idx + 1}: ${'Detailed Concept Definition '.repeat(6)}`
      : idx === 0
        ? 'BFS Shortest Path Invariant'
        : 'BFS Queue Discovery Order',
    summary: 'Core BFS property.',
    sourceAssetId: slidesAsset.id,
    sourcePageStart: idx + 1,
    sourcePageEnd: idx + 2,
    prerequisiteIds: idx === 0 ? [prereqConcept.id] : undefined,
  }));
  store.concepts.upsertLectureConcepts(lecture.id, targetConceptInputs);

  // Make prereqConcept due for cold recall (past next_review_at)
  const pastIso = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();
  store.db.raw
    .prepare(
      `UPDATE concept_nodes
       SET mastery_state = 'Solid',
           first_solid_at = ?,
           last_verified_at = ?,
           next_review_at = ?
       WHERE id = ?`
    )
    .run(pastIso, pastIso, pastIso, prereqConcept.id);

  // Learner profile with course-specific and unrelated blind spots
  store.queue.updateLearnerProfile({
    effectivePatterns: opts.extremeBloat
      ? Array.from({ length: 25 }, (_, i) => `Effective pattern ${i}: ${'concrete visual walkthrough '.repeat(10)}`)
      : ['Concrete 3-node graph trace before proofs'],
    avoidPatterns: opts.extremeBloat
      ? Array.from({ length: 25 }, (_, i) => `Avoid pattern ${i}: ${'long dense wall of symbols '.repeat(10)}`)
      : ['Jumping straight to formal induction without example'],
    blindSpots: [
      {
        courseCode: '2IL50',
        domain: 'Graphs',
        description: 'Forgetting to mark vertices visited on enqueue rather than dequeue',
        observedAt: pastIso,
      },
      {
        courseCode: '2IPC0',
        domain: 'Pointers',
        description: 'Unrelated course blind spot that should be filtered out',
        observedAt: pastIso,
      },
      {
        domain: 'General',
        description: 'Skipping base case check in proofs',
        observedAt: pastIso,
      },
    ],
    pacingProfile: { preferredStepMinutes: 7 },
  });

  // Deadlines: one within 14d, one far away (> 14d), one submitted (excluded)
  const in5Days = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
  const in30Days = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  store.academic.createAssignment({
    courseId: course.id,
    title: 'HW3 Graph Traversal',
    dueAt: in5Days,
    status: 'InProgress',
  });
  store.academic.createAssignment({
    courseId: course.id,
    title: 'HW9 Far Future',
    dueAt: in30Days,
    status: 'NotStarted',
  });
  store.academic.createAssignment({
    courseId: course.id,
    title: 'HW1 Already Submitted',
    dueAt: in5Days,
    status: 'Submitted',
  });

  // Open catch-up items
  const catchUpCount = opts.extremeBloat ? 15 : 2;
  for (let i = 0; i < catchUpCount; i++) {
    store.queue.addCatchUpItem({
      courseId: course.id,
      kind: 'UnfinishedSlides',
      description: opts.extremeBloat
        ? `Catch-up item ${i + 1}: ${'Finish reviewing tricky slide proofs '.repeat(12)}`
        : `Review BFS complexity proof slide ${i + 10}`,
      triageTier: i === 0 ? 'Critical' : 'Important',
      estMinutes: 15,
    });
  }

  let examId: string | undefined;
  let attemptId: string | undefined;
  const mode: SessionMode = opts.mode ?? 'LectureLearning';

  if (mode === 'ExamPrepTimedSimulation' || mode === 'ExamPrepCoached') {
    const exam = store.academic.createExam({
      courseId: course.id,
      kind: 'Midterm',
      title: '2IL50 Midterm Exam',
      examAt: in5Days,
      durationMinutes: 90,
      allowedAids: opts.allowedAids ?? 'ClosedBook',
      formulaSheetAssetId: formulaSheetAsset.id,
      status: 'InRampUp',
    });
    examId = exam.id;

    if (mode === 'ExamPrepTimedSimulation') {
      const attempt = store.academic.createExamAttempt({
        examId: exam.id,
        provenance: 'PastExam',
        mode: 'TimedSimulation',
        status: opts.attemptStatus ?? 'InProgress',
        durationLimitSec: 5400,
      });
      attemptId = attempt.id;
    }
  }

  const session = store.sessions.createSession({
    courseId: course.id,
    mode,
    stage: 'CoreWork',
    energyLevel: 'Normal',
    targetDurationMin: 45,
    linkedLectureIds: [lecture.id],
    linkedExamId: examId ?? null,
    linkedAttemptId: attemptId ?? null,
  });

  const origClose = store.close.bind(store);
  const cleanup = () => {
    try {
      origClose();
    } catch {
      // already closed
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };
  store.close = cleanup;

  return {
    store,
    courseId: course.id,
    sessionId: session.id,
    lectureId: lecture.id,
    slidesAssetId: slidesAsset.id,
    formulaSheetAssetId: formulaSheetAsset.id,
    examId,
    attemptId,
    cleanup,
  };
}
