import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createDomainStore,
  generateExamCheatSheet,
  type ArchiveSearchHit,
  type DomainStore,
  type GeneratedExamCheatSheet,
} from '../src/index.js';

const tmpDirs: string[] = [];
const openStores: DomainStore[] = [];

afterEach(() => {
  for (const store of openStores.splice(0)) {
    store.close();
  }
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function createTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-t43-store-'));
  tmpDirs.push(dir);
  const store = createDomainStore(path.join(dir, 'aristotle.sqlite'), dir);
  openStores.push(store);
  return { dir, store };
}

describe('Pre-Exam Cheat-Sheet Exporter (Task 4.3)', () => {
  it('generates deterministic printable Markdown with YAML frontmatter, verified FSRS concepts, slide citations, Aha! intuitions, post-mortem warnings, and calm focus checks', () => {
    const { dir, store } = createTempStore();

    const year = store.academic.createAcademicYear('2026-2027');
    const q2 = store.academic.createQuartile({
      academicYearId: year.id,
      number: 2,
      startDate: '2026-11-09',
      endDate: '2027-01-24',
      examStartDate: '2027-01-11',
      examEndDate: '2027-01-24',
      status: 'Active',
    });

    const course = store.academic.createCourse({
      quartileId: q2.id,
      code: '2IT60',
      name: 'Logic and Set Theory',
      ects: 5,
      archetype: 'MathTheory',
      targetGrade: 8.0,
    });

    const otherCourse = store.academic.createCourse({
      quartileId: q2.id,
      code: '2IL50',
      name: 'Data Structures',
      ects: 5,
      archetype: 'Hybrid',
    });

    const lec1 = store.academic.createLecture({
      courseId: course.id,
      weekNumber: 1,
      title: 'Propositional Logic',
      status: 'Studied',
    });
    const lec2 = store.academic.createLecture({
      courseId: course.id,
      weekNumber: 2,
      title: 'Induction Proofs',
      status: 'Studied',
    });
    const lecOutOfScope = store.academic.createLecture({
      courseId: course.id,
      weekNumber: 6,
      title: 'Graph Isomorphism',
      status: 'Planned',
    });

    const slidesAsset = store.academic.createMaterialAsset({
      courseId: course.id,
      lectureId: lec2.id,
      kind: 'Slides',
      originalFilename: '2IT60-week2-slides.pdf',
      vaultRelPath: 'vault/2026-2027/Q2/2IT60/2IT60-week2-slides.pdf',
      mimeType: 'application/pdf',
      byteSize: 4096,
      pageCount: 12,
      sha256: 'sha-week2-slides',
      textIndexStatus: 'Indexed',
    });

    const [cExamReady, cSolid, cShaky, cUntouched] = store.concepts.upsertLectureConcepts(lec2.id, [
      {
        title: 'Natural Deduction',
        summary: 'Introduction and elimination proof rules for propositional connectives.',
        sourceAssetId: slidesAsset.id,
        sourcePageStart: 1,
        sourcePageEnd: 3,
        examYieldWeight: 2.4,
      },
      {
        title: 'Strong Induction',
        summary: 'Assume P(j) holds for all j <= k to prove P(k+1).',
        sourceAssetId: slidesAsset.id,
        sourcePageStart: 4,
        sourcePageEnd: 4,
        examYieldWeight: 1.8,
      },
      {
        title: 'Structural Induction',
        summary: 'Inductive proofs over recursive AST and syntax tree definitions.',
        sourceAssetId: slidesAsset.id,
        sourcePageStart: 5,
        sourcePageEnd: 8,
        examYieldWeight: 2.2,
      },
      {
        title: 'Well-Founded Orders',
        summary: 'No infinite strictly descending chains exist.',
        examYieldWeight: 1.5,
      },
    ]);

    const [cOutOfScope] = store.concepts.upsertLectureConcepts(lecOutOfScope.id, [
      {
        title: 'Graph Automorphisms',
        summary: 'Structure-preserving bijections on graphs.',
      },
    ]);

    const session = store.sessions.createSession({
      courseId: course.id,
      mode: 'LectureLearning',
      linkedLectureIds: [lec1.id, lec2.id],
    });

    // Promote Natural Deduction: Solid on Day 0 -> ExamReady on Day 4 (>= 48h cold recall)
    const solidNd = store.concepts.recordMasteryCheck({
      conceptId: cExamReady.id,
      sessionId: session.id,
      method: 'TeachBack',
      outcome: 'Pass',
      requestedState: 'Solid',
      evidenceNote: 'Derived implication intro/elim rules cleanly with concrete subproof box.',
      nowIso: '2026-11-10T10:00:00.000Z',
    });
    expect(solidNd.ok).toBe(true);

    const readyNd = store.concepts.recordMasteryCheck({
      conceptId: cExamReady.id,
      sessionId: session.id,
      method: 'ColdRecall',
      outcome: 'Pass',
      requestedState: 'ExamReady',
      evidenceNote: 'Reconstructed complete natural deduction proof cold after 96 hours.',
      nowIso: '2026-11-14T10:00:00.000Z',
    });
    expect(readyNd.ok).toBe(true);

    // Promote Strong Induction -> Solid
    const solidSi = store.concepts.recordMasteryCheck({
      conceptId: cSolid.id,
      sessionId: session.id,
      method: 'MiniTwist',
      outcome: 'Pass',
      requestedState: 'Solid',
      evidenceNote: 'Proved coin-change threshold using strong induction with 3 base cases.',
      nowIso: '2026-11-12T11:00:00.000Z',
    });
    expect(solidSi.ok).toBe(true);

    // Aha! entries: 1 linked to covered concept, 1 course-level, 1 out-of-scope concept
    store.concepts.logAhaMoment({
      courseId: course.id,
      conceptId: cExamReady.id,
      sessionId: session.id,
      studentInsight: 'Assumption boxes act like local variable scopes that must be closed on discharge.',
      triggerAnalogy: 'Lexical block scope in C/Java functions',
    });
    store.concepts.logAhaMoment({
      courseId: course.id,
      conceptId: null,
      sessionId: session.id,
      studentInsight: 'Always check whether the base case matches the smallest domain element (0 vs 1).',
      triggerAnalogy: 'Zero-indexed array bounds check',
    });
    store.concepts.logAhaMoment({
      courseId: course.id,
      conceptId: cOutOfScope.id,
      sessionId: session.id,
      studentInsight: 'Out-of-scope week 6 graph insight should not clutter midterm sheet.',
      triggerAnalogy: 'Symmetry group of a polygon',
    });

    // Exam covering Lectures 1 & 2 only
    const exam = store.academic.createExam({
      courseId: course.id,
      kind: 'Midterm',
      title: 'Midterm Exam 1',
      examAt: '2026-11-26T13:30:00.000Z',
      durationMinutes: 90,
      allowedAids: 'ClosedBook',
      formatTags: ['FormalProof', 'ShortConceptual'],
      passThreshold: 5.0,
    });
    store.academic.linkExamLectures(exam.id, [lec1.id, lec2.id], true);

    // Graded attempt with Error Post-Mortem tags (ConceptGap on cShaky + ProofNotationGap)
    const attempt = store.exams.startExamAttempt(exam.id, {
      provenance: 'Synthetic',
      mode: 'CoachedWalkthrough',
      durationLimitSec: 5400,
    });
    store.exams.recordExamPostmortem(attempt.id, {
      scoreObtained: 68,
      scoreMax: 100,
      gradedItems: [
        {
          questionRef: 'Q2a',
          pointsAwarded: 12,
          pointsPossible: 25,
          feedbackMd: 'Missing base case for empty leaf.',
        },
      ],
      errorTags: [
        {
          questionRef: 'Q2a',
          conceptId: cShaky.id,
          rootCause: 'ConceptGap',
          note: 'Skipped empty-tree base case in structural induction.',
        },
        {
          questionRef: 'Q3b',
          rootCause: 'ProofNotationGap',
          note: 'Forgot to quantify fresh variable before universal introduction.',
        },
      ],
    });

    // Additional blind spots in learner_profile: 1 course-matching, 1 general, 1 unrelated course
    store.queue.appendLearnerObservation(
      'BlindSpot',
      'Double-check implication direction (necessary vs sufficient)',
      'Logic',
      course.code
    );
    store.queue.appendLearnerObservation(
      'BlindSpot',
      'Allocate last 10 minutes to sanity-check boundary cases',
      'ExamStrategy'
    );
    store.queue.appendLearnerObservation(
      'BlindSpot',
      'Forgets null-pointer check in red-black rotation',
      'Trees',
      otherCourse.code
    );

    const fixedNow = '2026-11-20T12:00:00.000Z';
    const sheet: GeneratedExamCheatSheet = store.cheatsheets.generateExamCheatSheet(exam.id, {
      nowIso: fixedNow,
    });

    expect(sheet.examId).toBe(exam.id);
    expect(sheet.filename).toBe('2IT60-Midterm-Exam-1-cheatsheet.md');
    expect(sheet.relativePath).toBe('exports/cheatsheets/2IT60-Midterm-Exam-1-cheatsheet.md');
    expect(sheet.filePath).toBe(
      path.join(dir, 'exports', 'cheatsheets', '2IT60-Midterm-Exam-1-cheatsheet.md')
    );
    expect(sheet.generatedAt).toBe(fixedNow);
    expect(fs.existsSync(sheet.filePath)).toBe(true);
    expect(fs.readFileSync(sheet.filePath, 'utf8')).toBe(sheet.markdown);

    // Atomic write must leave zero temporary files behind
    const filesInDir = fs.readdirSync(path.join(dir, 'exports', 'cheatsheets'));
    expect(filesInDir).toEqual(['2IT60-Midterm-Exam-1-cheatsheet.md']);

    // Verify stats
    expect(sheet.stats).toEqual({
      coveredConceptCount: 4,
      solidConceptCount: 1,
      examReadyConceptCount: 1,
      focusCheckCount: 2,
      ahaCount: 2,
      postMortemWarningCount: 4, // 2 errorTags + 2 non-duplicate relevant blindSpots
      slideCitationCount: 3, // cExamReady, cSolid, cShaky each have grounded slide citations
    });

    // Verify YAML frontmatter
    expect(sheet.markdown).toContain('type: exam_cheatsheet');
    expect(sheet.markdown).toContain(`exam_id: "${exam.id}"`);
    expect(sheet.markdown).toContain('course_code: "2IT60"');
    expect(sheet.markdown).toContain('exam_title: "Midterm Exam 1"');
    expect(sheet.markdown).toContain('exam_at: "2026-11-26T13:30:00.000Z"');
    expect(sheet.markdown).toContain(`generated_at: "${fixedNow}"`);
    expect(sheet.markdown).toContain('allowed_aids: "ClosedBook"');
    expect(sheet.markdown).toContain('solid_concept_count: 1');
    expect(sheet.markdown).toContain('exam_ready_concept_count: 1');
    expect(sheet.markdown).toContain('aha_count: 2');
    expect(sheet.markdown).toContain('postmortem_warning_count: 4');

    // Verify Exam Overview metadata
    expect(sheet.markdown).toContain('Logic and Set Theory');
    expect(sheet.markdown).toContain('2026-2027');
    expect(sheet.markdown).toContain('90 min');
    expect(sheet.markdown).toContain('ClosedBook');
    expect(sheet.markdown).toContain('5.0');

    // Verify Verified Concepts with slide citations & FSRS stability/retention
    expect(sheet.markdown).toContain('Natural Deduction');
    expect(sheet.markdown).toContain('ExamReady');
    expect(sheet.markdown).toContain('[2IT60-week2-slides.pdf, p.1–3]');
    expect(sheet.markdown).toContain('Strong Induction');
    expect(sheet.markdown).toContain('Solid');
    expect(sheet.markdown).toContain('[2IT60-week2-slides.pdf, p.4]');
    expect(sheet.markdown).toMatch(/Stability\s+\d+(\.\d+)?d/i);
    expect(sheet.markdown).toMatch(/Retention\s+\d+%/i);

    // Verify Aha! section includes covered + course-level, excludes out-of-scope concept
    expect(sheet.markdown).toContain('Lexical block scope in C/Java functions');
    expect(sheet.markdown).toContain('Zero-indexed array bounds check');
    expect(sheet.markdown).not.toContain('Symmetry group of a polygon');

    // Verify Error Post-Mortem Warnings + relevant blind spots (deduplicated & scoped)
    expect(sheet.markdown).toContain('Skipped empty-tree base case in structural induction.');
    expect(sheet.markdown).toContain('Forgot to quantify fresh variable before universal introduction.');
    expect(sheet.markdown).toContain('Double-check implication direction (necessary vs sufficient)');
    expect(sheet.markdown).toContain('Allocate last 10 minutes to sanity-check boundary cases');
    expect(sheet.markdown).not.toContain('Forgets null-pointer check in red-black rotation');
    // Post-mortem error tag must not be printed twice via learner_profile blindSpots copy
    const occurrences = sheet.markdown.split('Skipped empty-tree base case in structural induction.').length - 1;
    expect(occurrences).toBe(1);

    // Verify Calm Last-Minute Focus Checks contains Shaky & Untouched concepts
    expect(sheet.markdown).toContain('Last-Minute Focus Checks');
    expect(sheet.markdown).toContain('Structural Induction');
    expect(sheet.markdown).toContain('[2IT60-week2-slides.pdf, p.5–8]');
    expect(sheet.markdown).toContain('Well-Founded Orders');

    // Verify deterministic output via direct exported helper too
    const repeated = generateExamCheatSheet(store.db, dir, exam.id, { nowIso: fixedNow });
    expect(repeated.markdown).toBe(sheet.markdown);
    expect(repeated.stats).toEqual(sheet.stats);
  });

  it('sanitizes path traversal characters in course codes and exam titles and throws ERR_EXAM_NOT_FOUND for unknown exams', () => {
    const { dir, store } = createTempStore();

    const year = store.academic.createAcademicYear('2026-2027');
    const q1 = store.academic.createQuartile({
      academicYearId: year.id,
      number: 1,
      startDate: '2026-09-01',
      endDate: '2026-11-06',
      examStartDate: '2026-10-26',
      examEndDate: '2026-11-06',
      status: 'Active',
    });
    const course = store.academic.createCourse({
      quartileId: q1.id,
      code: '../2IT/60..',
      name: 'Path Safety Course',
      archetype: 'MathTheory',
    });
    const exam = store.academic.createExam({
      courseId: course.id,
      kind: 'Final',
      title: '../../etc/passwd :: Final Exam & Proofs!',
      examAt: '2026-10-28T09:00:00.000Z',
    });

    const result = store.cheatsheets.generateExamCheatSheet(exam.id, {
      nowIso: '2026-10-20T09:00:00.000Z',
    });
    const cheatsheetsRoot = path.resolve(dir, 'exports', 'cheatsheets');
    expect(path.resolve(result.filePath).startsWith(`${cheatsheetsRoot}${path.sep}`)).toBe(true);
    expect(result.filename).not.toContain('..');
    expect(result.filename).not.toContain('/');
    expect(result.filename).not.toContain('\\');
    expect(fs.existsSync(result.filePath)).toBe(true);

    expect(() => store.cheatsheets.generateExamCheatSheet('nonexistent-exam-id')).toThrowError(
      expect.objectContaining({ code: 'ERR_EXAM_NOT_FOUND' })
    );
  });

  it('disambiguates colliding cheat-sheet filenames across exams, respects empty scoped lectures without leaking out-of-scope content, and suppresses out-of-scope post-mortem blind-spot echoes', () => {
    const { dir, store } = createTempStore();

    const y2025 = store.academic.createAcademicYear('2025-2026');
    const y2026 = store.academic.createAcademicYear('2026-2027');
    const qOld = store.academic.createQuartile({
      academicYearId: y2025.id,
      number: 2,
      startDate: '2025-11-10',
      endDate: '2026-01-25',
      examStartDate: '2026-01-12',
      examEndDate: '2026-01-25',
      status: 'Archived',
    });
    const qNew = store.academic.createQuartile({
      academicYearId: y2026.id,
      number: 2,
      startDate: '2026-11-09',
      endDate: '2027-01-24',
      examStartDate: '2027-01-11',
      examEndDate: '2027-01-24',
      status: 'Active',
    });

    const courseOld = store.academic.createCourse({
      quartileId: qOld.id,
      code: '2IT60',
      name: 'Logic and Set Theory (Retake Year 1)',
      archetype: 'MathTheory',
    });
    const courseNew = store.academic.createCourse({
      quartileId: qNew.id,
      code: '2IT60',
      name: 'Logic and Set Theory',
      archetype: 'MathTheory',
    });

    const lecEmpty = store.academic.createLecture({
      courseId: courseNew.id,
      weekNumber: 1,
      title: 'Week 1 Empty Scope',
      status: 'Planned',
    });
    const lecOther = store.academic.createLecture({
      courseId: courseNew.id,
      weekNumber: 6,
      title: 'Week 6 Out Of Scope',
      status: 'Studied',
    });
    const [outConcept] = store.concepts.upsertLectureConcepts(lecOther.id, [
      { title: 'Week 6 Graph Colorings', summary: 'Should never appear on Week 1 scoped exam.' },
    ]);
    const sess = store.sessions.createSession({
      courseId: courseNew.id,
      mode: 'LectureLearning',
      linkedLectureIds: [lecOther.id],
    });
    store.concepts.logAhaMoment({
      courseId: courseNew.id,
      conceptId: outConcept.id,
      sessionId: sess.id,
      studentInsight: 'Week 6 chromatic polynomial intuition must stay excluded from Week 1 exam.',
      triggerAnalogy: 'Coloring map regions',
    });
    store.concepts.logAhaMoment({
      courseId: courseNew.id,
      conceptId: null,
      sessionId: sess.id,
      studentInsight: 'Course-wide clarity check.',
      triggerAnalogy: 'Unit tests before shipping',
    });

    // Colliding exam titles across years
    const examOld = store.academic.createExam({
      courseId: courseOld.id,
      kind: 'Final',
      title: 'Final Exam',
      examAt: '2026-01-20T09:00:00.000Z',
    });
    const examNew = store.academic.createExam({
      courseId: courseNew.id,
      kind: 'Final',
      title: 'Final Exam',
      examAt: '2027-01-20T09:00:00.000Z',
    });

    // Separate exam in courseNew whose post-mortem touches outConcept (mirrors into learner_profile)
    const examWeek6 = store.academic.createExam({
      courseId: courseNew.id,
      kind: 'Quiz',
      title: 'Week 6 Quiz',
      examAt: '2027-01-05T09:00:00.000Z',
    });
    const w6Attempt = store.exams.startExamAttempt(examWeek6.id, {
      provenance: 'Synthetic',
      mode: 'CoachedWalkthrough',
    });
    store.exams.recordExamPostmortem(w6Attempt.id, {
      scoreObtained: 50,
      scoreMax: 100,
      gradedItems: [
        { questionRef: 'Q9', pointsAwarded: 5, pointsPossible: 10, feedbackMd: 'Chromatic slip' },
      ],
      errorTags: [
        {
          questionRef: 'Q9',
          conceptId: outConcept.id,
          rootCause: 'ConceptGap',
          note: 'Out-of-scope Week 6 chromatic mistake must not echo into Week 1 midterm.',
        },
      ],
    });

    // Scope examNew strictly to lecEmpty (0 concepts)
    store.academic.linkExamLectures(examNew.id, [lecEmpty.id], true);

    const sheetOld = store.cheatsheets.generateExamCheatSheet(examOld.id, {
      nowIso: '2026-01-15T10:00:00.000Z',
    });
    const sheetNew = store.cheatsheets.generateExamCheatSheet(examNew.id, {
      nowIso: '2027-01-15T10:00:00.000Z',
    });

    // Collision disambiguation: distinct files, both preserved on disk
    expect(sheetOld.filename).not.toBe(sheetNew.filename);
    expect(fs.existsSync(sheetOld.filePath)).toBe(true);
    expect(fs.existsSync(sheetNew.filePath)).toBe(true);
    expect(fs.readFileSync(sheetOld.filePath, 'utf8')).toContain(`exam_id: "${examOld.id}"`);
    expect(fs.readFileSync(sheetNew.filePath, 'utf8')).toContain(`exam_id: "${examNew.id}"`);

    // Explicit empty scope: must NOT leak Week 6 concepts, Week 6 Aha!, or Week 6 postmortem echo
    expect(sheetNew.stats.coveredConceptCount).toBe(0);
    expect(sheetNew.markdown).not.toContain('Week 6 Graph Colorings');
    expect(sheetNew.markdown).not.toContain('Week 6 chromatic polynomial intuition');
    expect(sheetNew.markdown).not.toContain('Out-of-scope Week 6 chromatic mistake');
    // Course-level Aha! (concept_id IS NULL) still included
    expect(sheetNew.markdown).toContain('Course-wide clarity check.');

    // Unscoped exam (no exam_lectures, no exam_concepts) still falls back to all course concepts
    const unscopedExam = store.academic.createExam({
      courseId: courseNew.id,
      kind: 'Resit',
      title: 'Full Course Resit',
      examAt: '2027-02-15T09:00:00.000Z',
    });
    const unscopedSheet = store.cheatsheets.generateExamCheatSheet(unscopedExam.id, {
      nowIso: '2027-02-10T10:00:00.000Z',
    });
    expect(unscopedSheet.stats.coveredConceptCount).toBe(1);
    expect(unscopedSheet.markdown).toContain('Week 6 Graph Colorings');
    expect(path.resolve(unscopedSheet.filePath).startsWith(path.resolve(dir, 'exports', 'cheatsheets'))).toBe(true);
  });
});

describe('Multi-Quartile Archiving & Cross-Quartile Read-Only Search (Task 4.3)', () => {
  it('archives a quartile atomically with its courses while preserving all study history, summarizes Q1-Q4, and performs read-only escaped cross-quartile search', () => {
    const { store } = createTempStore();

    const y2025 = store.academic.createAcademicYear('2025-2026');
    const y2026 = store.academic.createAcademicYear('2026-2027');

    const q4Prev = store.academic.createQuartile({
      academicYearId: y2025.id,
      number: 4,
      startDate: '2026-04-20',
      endDate: '2026-07-03',
      examStartDate: '2026-06-22',
      examEndDate: '2026-07-03',
      status: 'Active',
    });
    const q1 = store.academic.createQuartile({
      academicYearId: y2026.id,
      number: 1,
      startDate: '2026-09-01',
      endDate: '2026-11-06',
      examStartDate: '2026-10-26',
      examEndDate: '2026-11-06',
      status: 'Active',
    });
    const q2 = store.academic.createQuartile({
      academicYearId: y2026.id,
      number: 2,
      startDate: '2026-11-09',
      endDate: '2027-01-24',
      examStartDate: '2027-01-11',
      examEndDate: '2027-01-24',
      status: 'Active',
    });

    // Q4 (2025-2026) course
    const cPrev = store.academic.createCourse({
      quartileId: q4Prev.id,
      code: '2WBB0',
      name: 'Calculus Variant B',
      ects: 5,
      archetype: 'MathTheory',
    });

    // Q1 (2026-2027) course with rich history including SQL LIKE wildcard characters
    const cQ1 = store.academic.createCourse({
      quartileId: q1.id,
      code: '2IP90',
      name: 'Programming',
      ects: 5,
      archetype: 'ProgrammingSystems',
    });
    const lecQ1 = store.academic.createLecture({
      courseId: cQ1.id,
      weekNumber: 3,
      title: 'Loop Invariants & 100% Coverage',
      status: 'Studied',
      notes: 'Remember alpha_beta termination measure.',
    });
    const assetQ1 = store.academic.createMaterialAsset({
      courseId: cQ1.id,
      lectureId: lecQ1.id,
      kind: 'Slides',
      originalFilename: '2IP90-invariants-deck.pdf',
      vaultRelPath: 'vault/2026-2027/Q1/2IP90/2IP90-invariants-deck.pdf',
      mimeType: 'application/pdf',
      byteSize: 2048,
      pageCount: 20,
      sha256: 'sha-q1-inv',
      textIndexStatus: 'Indexed',
    });
    const [conQ1] = store.concepts.upsertLectureConcepts(lecQ1.id, [
      {
        title: 'Loop Invariant Maintenance',
        summary: 'Initialization, maintenance, and termination guarantee 100% correctness.',
        sourceAssetId: assetQ1.id,
        sourcePageStart: 7,
        sourcePageEnd: 11,
      },
    ]);
    const sessQ1 = store.sessions.createSession({
      courseId: cQ1.id,
      mode: 'LectureLearning',
      linkedLectureIds: [lecQ1.id],
    });
    store.concepts.recordMasteryCheck({
      conceptId: conQ1.id,
      sessionId: sessQ1.id,
      method: 'TeachBack',
      outcome: 'Pass',
      requestedState: 'Solid',
      evidenceNote: 'Derived binary search invariant cleanly with concrete 4-element array.',
      nowIso: '2026-09-20T10:00:00.000Z',
    });
    store.concepts.logAhaMoment({
      courseId: cQ1.id,
      conceptId: conQ1.id,
      sessionId: sessQ1.id,
      studentInsight: 'An invariant is a safety contract preserved across every loop iteration.',
      triggerAnalogy: 'Keeping a balance scale level after every move',
    });
    store.sessions.updateSession(sessQ1.id, {
      status: 'Completed',
      activeFocusSec: 2700,
      summaryMd: 'Mastered loop invariants and alpha_beta tracing.',
    });
    store.sessions.addManualTimeLog({
      courseId: cQ1.id,
      sessionId: sessQ1.id,
      activityType: 'Lecture',
      startedAt: '2026-09-20T09:15:00.000Z',
      endedAt: '2026-09-20T10:00:00.000Z',
      activeSec: 2700,
      note: 'Q1 study block',
    });
    const examQ1 = store.academic.createExam({
      courseId: cQ1.id,
      kind: 'Final',
      title: '2IP90 Final Exam',
      examAt: '2026-11-02T09:00:00.000Z',
    });

    // Q2 (2026-2027) active course
    const cQ2 = store.academic.createCourse({
      quartileId: q2.id,
      code: '2IT60',
      name: 'Logic and Set Theory',
      ects: 5,
      archetype: 'MathTheory',
    });
    const lecQ2 = store.academic.createLecture({
      courseId: cQ2.id,
      weekNumber: 2,
      title: 'Inductive Invariants',
      status: 'Attended',
    });
    const [conQ2] = store.concepts.upsertLectureConcepts(lecQ2.id, [
      {
        title: 'Structural Invariant Proof',
        summary: 'Regular plain text without percentage or underscore symbols.',
      },
    ]);

    // Archive Q4 (prev year) and Q1 (current year)
    const archivedPrev = store.academic.archiveQuartile(q4Prev.id);
    const archivedQ1 = store.academic.archiveQuartile(q1.id);
    expect(archivedPrev?.status).toBe('Archived');
    expect(archivedQ1?.status).toBe('Archived');

    // Courses in archived quartiles must have archived = true, while active Q2 remains false
    expect(store.academic.getCourse(cPrev.id)?.archived).toBe(true);
    expect(store.academic.getCourse(cQ1.id)?.archived).toBe(true);
    expect(store.academic.getCourse(cQ2.id)?.archived).toBe(false);

    // Active-only queries exclude archived courses/exams cleanly
    expect(store.academic.listCourses({ includeArchived: false }).map((c) => c.id)).toEqual([cQ2.id]);
    expect(store.exams.listAllExamsWithSummary()).toHaveLength(0);

    // All Q1 study history must remain 100% intact
    expect(store.academic.getLecture(lecQ1.id)).not.toBeNull();
    expect(store.concepts.getConcept(conQ1.id)?.masteryState).toBe('Solid');
    expect(store.concepts.listAhaEntries(cQ1.id)).toHaveLength(1);
    expect(store.academic.getExam(examQ1.id)).not.toBeNull();
    expect(store.sessions.getSession(sessQ1.id)).not.toBeNull();

    // 1. Multi-quartile summaries
    const summaries = store.archive.listQuartileSummaries();
    expect(summaries).toHaveLength(3);
    // Ordered deterministically: 2026-2027 Q1, Q2 then 2025-2026 Q4
    expect(summaries.map((s) => `${s.academicYearLabel}-Q${s.number}`)).toEqual([
      '2026-2027-Q1',
      '2026-2027-Q2',
      '2025-2026-Q4',
    ]);

    const q1Summary = summaries[0]!;
    expect(q1Summary).toMatchObject({
      quartileId: q1.id,
      academicYearId: y2026.id,
      academicYearLabel: '2026-2027',
      number: 1,
      status: 'Archived',
      courseCount: 1,
      conceptCount: 1,
      verifiedConceptCount: 1,
      ahaCount: 1,
      examCount: 1,
      sessionCount: 1,
      totalActiveMinutes: 45,
    });
    expect(q1Summary.courses).toEqual([
      {
        id: cQ1.id,
        code: '2IP90',
        name: 'Programming',
        ects: 5,
        archived: true,
        conceptCount: 1,
        verifiedConceptCount: 1,
      },
    ]);

    // 2. Cross-quartile search across Q1 & Q2
    const invariantHits = store.archive.searchArchive({ query: 'invariant' });
    expect(invariantHits.totalCount).toBeGreaterThanOrEqual(5);
    const hitTypes = new Set(invariantHits.hits.map((h: ArchiveSearchHit) => h.type));
    expect(hitTypes.has('lecture')).toBe(true);
    expect(hitTypes.has('concept')).toBe(true);
    expect(hitTypes.has('aha')).toBe(true);
    expect(hitTypes.has('session')).toBe(true);

    // Slide asset filename search matches concept and carries slide metadata
    const slideSearch = store.archive.searchArchive({
      query: '2IP90-invariants-deck.pdf',
      types: ['concept'],
    });
    expect(slideSearch.hits).toHaveLength(1);
    expect(slideSearch.hits[0]).toMatchObject({
      type: 'concept',
      id: conQ1.id,
      quartileNumber: 1,
      academicYearLabel: '2026-2027',
      quartileStatus: 'Archived',
      courseCode: '2IP90',
      archived: true,
    });
    expect(slideSearch.hits[0]?.meta).toMatchObject({
      sourceFilename: '2IP90-invariants-deck.pdf',
      sourcePageStart: 7,
      sourcePageEnd: 11,
    });

    // archivedOnly excludes active Q2 hits
    const archivedOnlyHits = store.archive.searchArchive({
      query: 'invariant',
      archivedOnly: true,
    });
    expect(archivedOnlyHits.hits.length).toBeGreaterThan(0);
    expect(archivedOnlyHits.hits.every((h) => h.archived || h.quartileStatus === 'Archived')).toBe(
      true
    );
    expect(archivedOnlyHits.hits.some((h) => h.id === conQ2.id)).toBe(false);

    // Filter by quartileId + types + limit
    const q1ExamHits = store.archive.searchArchive({
      quartileId: q1.id,
      types: ['exam'],
      limit: 5,
    });
    expect(q1ExamHits.hits).toHaveLength(1);
    expect(q1ExamHits.hits[0]?.id).toBe(examQ1.id);

    // SQL LIKE wildcard escaping: '%' and '_' must match literally, NOT as wildcards
    const pctHits = store.archive.searchArchive({ query: '100%' });
    expect(pctHits.hits.length).toBeGreaterThanOrEqual(2); // lecture + concept in Q1
    expect(pctHits.hits.some((h) => h.courseId === cQ2.id)).toBe(false);

    const underscoreHits = store.archive.searchArchive({ query: 'alpha_beta' });
    expect(underscoreHits.hits.length).toBeGreaterThanOrEqual(2); // lecture notes + session summary
    expect(underscoreHits.hits.some((h) => h.courseId === cQ2.id)).toBe(false);

    // Strictly read-only: timestamps on archived quartile/course/concept must not change
    const beforeUpdatedAt = {
      q: store.academic.getQuartile(q1.id)!.updatedAt,
      c: store.academic.getCourse(cQ1.id)!.updatedAt,
      con: store.concepts.getConcept(conQ1.id)!.updatedAt,
    };
    store.archive.listQuartileSummaries();
    store.archive.searchArchive({ query: 'invariant', archivedOnly: true });
    expect(store.academic.getQuartile(q1.id)!.updatedAt).toBe(beforeUpdatedAt.q);
    expect(store.academic.getCourse(cQ1.id)!.updatedAt).toBe(beforeUpdatedAt.c);
    expect(store.concepts.getConcept(conQ1.id)!.updatedAt).toBe(beforeUpdatedAt.con);

    // Oversized multi-token queries (e.g. >1000 words) & non-finite limit must NOT crash SQLite
    const longQuery = Array.from({ length: 1200 }, (_, i) => `word${i}`).join(' ');
    const safeLong = store.archive.searchArchive({ query: longQuery, limit: Number.NaN });
    expect(safeLong.hits).toEqual([]);
    expect(safeLong.totalCount).toBe(0);

    // updateQuartile status transitions MUST sync courses.archived atomically in both directions
    const reactivated = store.academic.updateQuartile(q1.id, { status: 'Active' });
    expect(reactivated?.status).toBe('Active');
    expect(store.academic.getCourse(cQ1.id)?.archived).toBe(false);
    expect(
      store.academic.listCourses({ includeArchived: false }).some((c) => c.id === cQ1.id)
    ).toBe(true);

    const rearchivedViaUpdate = store.academic.updateQuartile(q1.id, { status: 'Archived' });
    expect(rearchivedViaUpdate?.status).toBe('Archived');
    expect(store.academic.getCourse(cQ1.id)?.archived).toBe(true);
    expect(
      store.academic.listCourses({ includeArchived: false }).some((c) => c.id === cQ1.id)
    ).toBe(false);
  });
});
