import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MockRuntimeAdapter,
  type AgentRuntimeAdapter,
  type TurnAttachment,
} from '@aristotle/agent-runtime';
import { createAristotleMcpServer, createInternalApiClient } from '@aristotle/aristotle-mcp';
import { buildApiServer } from '../src/app.js';
import { writeMinimalTwoPagePdf } from './pdf-fixture.js';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) {
    await fn();
  }
});

async function createExamEngineFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-exam-engine-'));
  const mock = new MockRuntimeAdapter({
    scriptedReplies: ['Proctor standing by.', 'Post-mortem grading complete.'],
  });
  const app = await buildApiServer({
    dataRoot: dir,
    runtimeAdapter: mock,
    bindHost: '127.0.0.1',
    port: 0,
  });
  const addr = await app.listen({ host: '127.0.0.1', port: 0 });

  cleanups.push(async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // 1. Create Quartile + Course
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
  expect(qRes.statusCode).toBe(201);
  const quartile = qRes.json();

  const cRes = await app.inject({
    method: 'POST',
    url: '/api/v1/courses',
    payload: {
      quartileId: quartile.id,
      code: '2IT60',
      name: 'Logic and Set Theory',
      ects: 5,
      archetype: 'MathTheory',
      targetGrade: 7.5,
    },
  });
  expect(cRes.statusCode).toBe(201);
  const course = cRes.json();

  // 2. Create Lectures
  const l1Res = await app.inject({
    method: 'POST',
    url: `/api/v1/courses/${course.id}/lectures`,
    payload: {
      weekNumber: 1,
      title: 'Propositional Logic',
      scheduledAt: '2026-11-21T09:00:00.000Z',
      status: 'Studied',
    },
  });
  const lecture1 = l1Res.json();

  const l2Res = await app.inject({
    method: 'POST',
    url: `/api/v1/courses/${course.id}/lectures`,
    payload: {
      weekNumber: 2,
      title: 'Induction & Recursive Proofs',
      scheduledAt: '2026-11-22T09:00:00.000Z',
      status: 'Attended',
    },
  });
  const lecture2 = l2Res.json();

  // 3. Create slide asset + pages and past-exam asset in store
  const slidesAsset = app.aristotleStore.academic.createMaterialAsset({
    courseId: course.id,
    lectureId: lecture2.id,
    kind: 'Slides',
    originalFilename: '2IT60-week2-slides.pdf',
    vaultRelPath: 'vault/2026-2027/Q2/2IT60/2IT60-week2-slides.pdf',
    mimeType: 'application/pdf',
    byteSize: 2048,
    pageCount: 2,
    sha256: 'slides-sha-2026',
    textIndexStatus: 'Indexed',
  });
  app.aristotleStore.academic.saveMaterialPages(slidesAsset.id, [
    {
      pageNumber: 1,
      heading: 'Mathematical Induction',
      extractedText: 'Base case P(0) and inductive step P(k) -> P(k+1).',
    },
    {
      pageNumber: 2,
      heading: 'Strong Induction',
      extractedText: 'Assume P(j) for all j <= k to prove P(k+1).',
    },
  ]);

  const pastExamAsset = app.aristotleStore.academic.createMaterialAsset({
    courseId: course.id,
    kind: 'PastExam',
    originalFilename: '2IT60-Midterm-2025.pdf',
    vaultRelPath: 'vault/2026-2027/Q2/2IT60/2IT60-Midterm-2025.pdf',
    mimeType: 'application/pdf',
    byteSize: 4096,
    pageCount: 4,
    sha256: 'past-exam-sha-2025',
    textIndexStatus: 'Indexed',
  });

  const formulaSheetAsset = app.aristotleStore.academic.createMaterialAsset({
    courseId: course.id,
    kind: 'FormulaSheet',
    originalFilename: '2IT60-FormulaSheet.pdf',
    vaultRelPath: 'vault/2026-2027/Q2/2IT60/2IT60-FormulaSheet.pdf',
    mimeType: 'application/pdf',
    byteSize: 1024,
    pageCount: 1,
    sha256: 'formula-sheet-sha',
    textIndexStatus: 'Indexed',
  });

  // 4. Seed concepts (1 Solid, 1 Untouched, 1 Shaky)
  const [cSolid, cUntouched, cShaky] = app.aristotleStore.concepts.upsertLectureConcepts(
    lecture2.id,
    [
      {
        title: 'Natural Deduction',
        summary: 'Introduction and elimination proof rules',
        sourceAssetId: slidesAsset.id,
        sourcePageStart: 1,
        sourcePageEnd: 1,
      },
      {
        title: 'Strong Induction',
        summary: 'Complete induction over natural numbers',
        sourceAssetId: slidesAsset.id,
        sourcePageStart: 2,
        sourcePageEnd: 2,
      },
      {
        title: 'Structural Induction',
        summary: 'Inductive proofs over syntax trees',
        sourceAssetId: slidesAsset.id,
        sourcePageStart: 1,
        sourcePageEnd: 2,
      },
    ]
  );

  const prepSession = app.aristotleStore.sessions.createSession({
    courseId: course.id,
    mode: 'LectureLearning',
    linkedLectureIds: [lecture2.id],
  });
  app.aristotleStore.concepts.recordMasteryCheck({
    conceptId: cSolid.id,
    sessionId: prepSession.id,
    method: 'TeachBack',
    outcome: 'Pass',
    requestedState: 'Solid',
    evidenceNote: 'Derived natural deduction implication elimination cleanly from memory.',
    nowIso: '2026-11-20T10:00:00.000Z',
  });
  app.aristotleStore.concepts.recordMasteryCheck({
    conceptId: cShaky.id,
    sessionId: prepSession.id,
    method: 'MiniTwist',
    outcome: 'Fail',
    requestedState: 'Shaky',
    evidenceNote: 'Omitted base case for empty tree leaves during structural induction.',
    nowIso: '2026-11-20T11:00:00.000Z',
  });

  return {
    dir,
    app,
    addr,
    quartile,
    course,
    lecture1,
    lecture2,
    slidesAsset,
    pastExamAsset,
    formulaSheetAsset,
    cSolid,
    cUntouched,
    cShaky,
  };
}

describe('Exam Prep Engine API + WebSocket + live aristotle-mcp lock integration', () => {
  it('runs the full exam prep lifecycle: ramp-up queue, blueprint yield mapping, synthetic mock, ClosedBook TimedSimulation lock, WS exam.submitted unlock, and MCP post-mortem', async () => {
    const {
      dir,
      app,
      addr,
      course,
      lecture1,
      lecture2,
      slidesAsset,
      pastExamAsset,
      cSolid,
      cUntouched,
      cShaky,
    } = await createExamEngineFixture();

    // Create a ClosedBook Midterm inside its 7-day ramp-up window relative to 2026-11-21
    const examRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/exams`,
      payload: {
        kind: 'Midterm',
        title: '2IT60 Midterm Exam',
        examAt: '2026-11-26T13:30:00.000Z',
        durationMinutes: 90,
        allowedAids: 'ClosedBook',
        formatTags: ['FormalProof', 'ShortConceptual'],
        passThreshold: 5.0,
        lectureIds: [lecture1.id, lecture2.id],
        conceptIds: [cSolid.id, cUntouched.id, cShaky.id],
      },
    });
    expect(examRes.statusCode).toBe(201);
    const exam = examRes.json();
    expect(exam.rampUpLeadDays).toBe(7);

    // 1. Verify GET /api/v1/dashboard/today includes the exam in examPrepBlocks
    const todayRes = await app.inject({
      method: 'GET',
      url: '/api/v1/dashboard/today?nowIso=2026-11-21T12:00:00.000Z',
    });
    expect(todayRes.statusCode).toBe(200);
    const today = todayRes.json();
    expect(today.examPrepBlocks).toHaveLength(1);
    expect(today.examPrepBlocks[0].examId).toBe(exam.id);
    expect(today.examPrepBlocks[0].rampUpLeadDays).toBe(7);
    expect(today.examPrepBlocks[0].priorityDrillConcepts.length).toBeGreaterThan(0);

    // Also verify GET /api/v1/exams returns Exam Hub summary
    const listExamsRes = await app.inject({
      method: 'GET',
      url: `/api/v1/exams?courseId=${course.id}&nowIso=2026-11-21T12:00:00.000Z`,
    });
    expect(listExamsRes.statusCode).toBe(200);
    const examSummaries = listExamsRes.json();
    expect(examSummaries).toHaveLength(1);
    expect(examSummaries[0].courseCode).toBe('2IT60');
    expect(examSummaries[0].rampUpActive).toBe(true);

    // 2. Map past-exam questions via POST /api/v1/exams/:id/question-mappings
    const mapRes = await app.inject({
      method: 'POST',
      url: `/api/v1/exams/${exam.id}/question-mappings`,
      payload: {
        sourceAssetId: pastExamAsset.id,
        mappings: [
          {
            questionRef: '2025 Q1',
            conceptId: cSolid.id,
            points: 35,
            questionFormat: 'FormalProof',
          },
          {
            questionRef: '2025 Q2',
            conceptId: cShaky.id,
            points: 40,
            questionFormat: 'FormalProof',
          },
          {
            questionRef: '2025 Q3',
            conceptId: cUntouched.id,
            points: 25,
            questionFormat: 'ShortConceptual',
          },
        ],
      },
    });
    expect(mapRes.statusCode).toBe(200);

    // Verify GET /api/v1/exams/:id/blueprint returns Topic Frequency & Priority Drill Queue
    const bpRes = await app.inject({
      method: 'GET',
      url: `/api/v1/exams/${exam.id}/blueprint`,
    });
    expect(bpRes.statusCode).toBe(200);
    const blueprint = bpRes.json();
    expect(blueprint.topicFrequency[0].conceptId).toBe(cShaky.id);
    expect(blueprint.topicFrequency[0].totalPoints).toBe(40);
    expect(blueprint.priorityDrillQueue[0].conceptId).toBe(cShaky.id);
    expect(blueprint.priorityDrillQueue[1].conceptId).toBe(cUntouched.id);
    expect(blueprint.priorityDrillQueue[2].conceptId).toBe(cSolid.id);
    expect(blueprint.pastExamAssets.some((a: { id: string }) => a.id === pastExamAsset.id)).toBe(
      true
    );

    // 3. Generate synthetic mock via POST /api/v1/exams/:id/synthetic
    const synthRes = await app.inject({
      method: 'POST',
      url: `/api/v1/exams/${exam.id}/synthetic`,
      payload: {
        scope: 'WeakSpotMiniMock',
        difficulty: 'Standard',
      },
    });
    expect(synthRes.statusCode).toBe(201);
    const synthPaper = synthRes.json();
    expect(synthPaper.provenance).toBe('Synthetic');
    expect(synthPaper.sourceLectureIds).toEqual([lecture1.id, lecture2.id]);
    expect(synthPaper.paper.questions.length).toBeGreaterThanOrEqual(2);
    for (const q of synthPaper.paper.questions) {
      expect(q.source_citations.length).toBeGreaterThanOrEqual(1);
    }

    // 4. Start TimedSimulation attempt via POST /api/v1/exams/:id/attempts
    const startRes = await app.inject({
      method: 'POST',
      url: `/api/v1/exams/${exam.id}/attempts`,
      payload: {
        provenance: 'Synthetic',
        mode: 'TimedSimulation',
        syntheticPaperId: synthPaper.id,
        // Even if caller passes sourceAssetId under ClosedBook, activeAssetId MUST stay null!
        sourceAssetId: slidesAsset.id,
      },
    });
    expect(startRes.statusCode).toBe(201);
    const { attempt, session } = startRes.json();
    expect(attempt.status).toBe('InProgress');
    expect(attempt.mode).toBe('TimedSimulation');
    expect(attempt.sessionId).toBe(session.id);
    expect(session.mode).toBe('ExamPrepTimedSimulation');
    expect(session.linkedExamId).toBe(exam.id);
    expect(session.linkedAttemptId).toBe(attempt.id);
    expect(session.activeAssetId).toBeNull();

    // Checkpoint in-progress answers via PATCH /api/v1/exam-attempts/:attemptId/answers
    const patchAnsRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/exam-attempts/${attempt.id}/answers`,
      payload: {
        answers: { Q1: 'Draft induction proof...' },
        timeSpentSec: 420,
      },
    });
    expect(patchAnsRes.statusCode).toBe(200);
    expect(patchAnsRes.json().attempt.answers).toEqual({ Q1: 'Draft induction proof...' });

    // GET /api/v1/exam-attempts/:attemptId returns full attempt + exam + syntheticPaper
    const getAttemptRes = await app.inject({
      method: 'GET',
      url: `/api/v1/exam-attempts/${attempt.id}`,
    });
    expect(getAttemptRes.statusCode).toBe(200);
    expect(getAttemptRes.json().syntheticPaper.id).toBe(synthPaper.id);

    // 5. Connect WebSocket to /ws/sessions/:sessionId
    const wsFrames: Array<Record<string, unknown>> = [];
    const ws = new WebSocket(`${addr.replace('http', 'ws')}/ws/sessions/${session.id}`);
    await new Promise<void>((resolve, reject) => {
      ws.on('error', reject);
      ws.on('message', (raw) => {
        const frame = JSON.parse(raw.toString()) as Record<string, unknown>;
        wsFrames.push(frame);
        if (frame.type === 'session.snapshot') {
          resolve();
        }
      });
    });

    // 6. Verify aristotle-mcp invokeToolForTest DENIES read_slide_page and record_exam_postmortem BEFORE submit
    const mcp = createAristotleMcpServer({
      sessionId: session.id,
      store: app.aristotleStore,
      dataRoot: dir,
      internalClient: createInternalApiClient(),
    });

    const preSlideRes = await mcp.invokeToolForTest('read_slide_page', {
      asset_id: slidesAsset.id,
      page_number: 1,
      include_image: false,
    });
    expect(preSlideRes.isError).toBe(true);
    expect(preSlideRes.errorCode).toBe('ERR_ALLOWED_AIDS_DENIED');

    const prePostmortemRes = await mcp.invokeToolForTest('record_exam_postmortem', {
      attempt_id: attempt.id,
      score_obtained: 20,
      score_max: 40,
      graded_items: [
        {
          question_ref: 'Q1',
          points_awarded: 20,
          points_possible: 40,
          feedback_md: 'Needs better proof structure.',
        },
      ],
      error_tags: [
        {
          question_ref: 'Q1',
          concept_id: cSolid.id,
          root_cause: 'ConceptGap',
          note: 'Missed implication elimination condition.',
        },
      ],
    });
    expect(prePostmortemRes.isError).toBe(true);
    expect(prePostmortemRes.errorCode).toBe('ERR_EXAM_NOT_SUBMITTED');

    // 7. Submit via POST /api/v1/exam-attempts/:attemptId/submit -> verify WS receives exam.submitted
    const wsSubmittedPromise = new Promise<Record<string, unknown>>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Timed out waiting for exam.submitted WS frame')), 3000);
      ws.on('message', (raw) => {
        const frame = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (frame.type === 'exam.submitted') {
          clearTimeout(timeout);
          resolve(frame);
        }
      });
    });

    const submitRes = await app.inject({
      method: 'POST',
      url: `/api/v1/exam-attempts/${attempt.id}/submit`,
      payload: {
        answers: { Q1: 'Final induction proof submission.' },
        timeSpentSec: 900,
      },
    });
    expect(submitRes.statusCode).toBe(200);
    const submitBody = submitRes.json();
    expect(submitBody.attempt.status).toBe('Submitted');
    expect(submitBody.unlockedGrading).toBe(true);
    expect(submitBody.alreadySubmitted).toBe(false);

    const submittedWsFrame = await wsSubmittedPromise;
    expect(submittedWsFrame).toEqual({
      type: 'exam.submitted',
      attemptId: attempt.id,
      unlockedGrading: true,
    });
    ws.close();

    // 8. Verify aristotle-mcp record_exam_postmortem is NOW ALLOWED and downgrades Solid -> Shaky
    const postPostmortemRes = await mcp.invokeToolForTest('record_exam_postmortem', {
      attempt_id: attempt.id,
      score_obtained: 22,
      score_max: 40,
      graded_items: [
        {
          question_ref: 'Q1',
          points_awarded: 22,
          points_possible: 40,
          feedback_md: 'Implication rule applied incorrectly in subproof.',
        },
      ],
      error_tags: [
        {
          question_ref: 'Q1',
          concept_id: cSolid.id,
          root_cause: 'ConceptGap',
          note: 'Confused implication introduction discharge scope.',
        },
      ],
    });
    expect(postPostmortemRes.isError).toBe(false);

    // Concept downgraded Solid -> Shaky & LearnerProfile.blindSpots updated
    const downgraded = app.aristotleStore.concepts.getConcept(cSolid.id)!;
    expect(downgraded.masteryState).toBe('Shaky');

    const profile = app.aristotleStore.queue.getLearnerProfile();
    expect(
      profile.blindSpots.some(
        (b) =>
          b.domain === 'ConceptGap' &&
          b.description.includes('Confused implication introduction discharge scope.')
      )
    ).toBe(true);
  });

  it('supports FormulaSheet activeAssetId, launchSession=false, and REST postmortem with concept.updated WS broadcast', async () => {
    const { app, addr, course, formulaSheetAsset, pastExamAsset, cSolid } =
      await createExamEngineFixture();

    const examRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/exams`,
      payload: {
        kind: 'Final',
        title: '2IT60 Final Exam',
        examAt: '2026-12-01T09:00:00.000Z',
        allowedAids: 'FormulaSheet',
        formulaSheetAssetId: formulaSheetAsset.id,
      },
    });
    expect(examRes.statusCode).toBe(201);
    const exam = examRes.json();

    // FormulaSheet TimedSimulation attaches formulaSheetAssetId (NOT past exam/slides)
    const startFsRes = await app.inject({
      method: 'POST',
      url: `/api/v1/exams/${exam.id}/attempts`,
      payload: {
        provenance: 'PastExam',
        mode: 'TimedSimulation',
        sourceAssetId: pastExamAsset.id,
      },
    });
    expect(startFsRes.statusCode).toBe(201);
    const { attempt: fsAttempt, session: fsSession } = startFsRes.json();
    expect(fsSession.activeAssetId).toBe(formulaSheetAsset.id);

    // Connect WS to capture concept.updated broadcast on REST postmortem
    const ws = new WebSocket(`${addr.replace('http', 'ws')}/ws/sessions/${fsSession.id}`);
    await new Promise<void>((resolve, reject) => {
      ws.on('error', reject);
      ws.on('message', (raw) => {
        const frame = JSON.parse(raw.toString()) as { type: string };
        if (frame.type === 'session.snapshot') resolve();
      });
    });

    // REST postmortem rejected while InProgress
    const lockedRes = await app.inject({
      method: 'POST',
      url: `/api/v1/exam-attempts/${fsAttempt.id}/postmortem`,
      payload: {
        scoreObtained: 50,
        scoreMax: 100,
        gradedItems: [],
        errorTags: [],
      },
    });
    expect(lockedRes.statusCode).toBe(409);
    expect(lockedRes.json().error).toBe('ERR_EXAM_NOT_SUBMITTED');

    // Submit then REST postmortem
    await app.inject({
      method: 'POST',
      url: `/api/v1/exam-attempts/${fsAttempt.id}/submit`,
      payload: { timeSpentSec: 1800 },
    });

    const conceptUpdatedPromise = new Promise<Record<string, unknown>>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Timed out waiting for concept.updated')), 3000);
      ws.on('message', (raw) => {
        const frame = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (frame.type === 'concept.updated') {
          clearTimeout(timeout);
          resolve(frame);
        }
      });
    });

    const pmRes = await app.inject({
      method: 'POST',
      url: `/api/v1/exam-attempts/${fsAttempt.id}/postmortem`,
      payload: {
        scoreObtained: 55,
        scoreMax: 100,
        gradedItems: [
          {
            questionRef: 'Q1',
            pointsAwarded: 10,
            pointsPossible: 30,
            feedbackMd: 'Proof incomplete.',
          },
        ],
        errorTags: [
          {
            questionRef: 'Q1',
            conceptId: cSolid.id,
            rootCause: 'ConceptGap',
            note: 'Forgot base case in REST postmortem.',
          },
        ],
      },
    });
    expect(pmRes.statusCode).toBe(200);
    expect(pmRes.json().attempt.status).toBe('Graded');
    expect(pmRes.json().downgradedConcepts[0].masteryState).toBe('Shaky');

    const conceptFrame = await conceptUpdatedPromise;
    expect((conceptFrame.concept as { id: string }).id).toBe(cSolid.id);
    ws.close();

    // Pure attempt API with launchSession: false
    const pureRes = await app.inject({
      method: 'POST',
      url: `/api/v1/exams/${exam.id}/attempts`,
      payload: {
        provenance: 'PastExam',
        mode: 'CoachedWalkthrough',
        sourceAssetId: pastExamAsset.id,
        launchSession: false,
      },
    });
    expect(pureRes.statusCode).toBe(201);
    expect(pureRes.json().session).toBeNull();
    expect(pureRes.json().attempt.sessionId).toBeNull();

    // GET /api/v1/exams/:id/attempts lists both attempts
    const listAttemptsRes = await app.inject({
      method: 'GET',
      url: `/api/v1/exams/${exam.id}/attempts`,
    });
    expect(listAttemptsRes.statusCode).toBe(200);
    expect(listAttemptsRes.json()).toHaveLength(2);
  });

  it('blocks WS slide_page/slide_crop attachments (refId + inline base64), slide.focus, and startSession activeAssetId during pre-submit ClosedBook & FormulaSheet TimedSimulation', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-exam-proctor-'));
    const capturedAttachments: TurnAttachment[][] = [];
    const innerMock = new MockRuntimeAdapter({
      scriptedReplies: ['Proctor reply 1.', 'Proctor reply 2.', 'Proctor reply 3.'],
    });
    const capturingAdapter: AgentRuntimeAdapter = {
      checkAuth: () => innerMock.checkAuth(),
      startSession: (p) => innerMock.startSession(p),
      resumeSession: (p) => innerMock.resumeSession(p),
      sendTurn: (h, text, attachments, onEvent) => {
        capturedAttachments.push([...attachments]);
        return innerMock.sendTurn(h, text, attachments, onEvent);
      },
      cancelTurn: (h) => innerMock.cancelTurn(h),
      endSession: (h) => innerMock.endSession(h),
    };
    const app = await buildApiServer({
      dataRoot: dir,
      runtimeAdapter: capturingAdapter,
      bindHost: '127.0.0.1',
      port: 0,
    });
    const addr = await app.listen({ host: '127.0.0.1', port: 0 });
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

    const cRes = await app.inject({
      method: 'POST',
      url: '/api/v1/courses',
      payload: {
        quartileId: quartile.id,
        code: '2IT60',
        name: 'Logic',
        ects: 5,
        archetype: 'MathTheory',
      },
    });
    const course = cRes.json();

    // Real PDFs in vault so rendering would succeed if not blocked
    const slidesPdfPath = path.join(dir, 'vault', 'slides.pdf');
    writeMinimalTwoPagePdf(slidesPdfPath, ['Secret Lecture Notes p1', 'Secret Lecture Notes p2']);
    const slidesAsset = app.aristotleStore.academic.createMaterialAsset({
      courseId: course.id,
      kind: 'Slides',
      originalFilename: 'slides.pdf',
      vaultRelPath: 'vault/slides.pdf',
      mimeType: 'application/pdf',
      byteSize: fs.statSync(slidesPdfPath).size,
      pageCount: 2,
      sha256: 'slides-real-sha',
      textIndexStatus: 'Indexed',
    });

    const sheetPdfPath = path.join(dir, 'vault', 'formula.pdf');
    writeMinimalTwoPagePdf(sheetPdfPath, ['Formula Sheet p1']);
    const formulaAsset = app.aristotleStore.academic.createMaterialAsset({
      courseId: course.id,
      kind: 'FormulaSheet',
      originalFilename: 'formula.pdf',
      vaultRelPath: 'vault/formula.pdf',
      mimeType: 'application/pdf',
      byteSize: fs.statSync(sheetPdfPath).size,
      pageCount: 1,
      sha256: 'formula-real-sha',
      textIndexStatus: 'Indexed',
    });

    const closedExamRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/exams`,
      payload: {
        kind: 'Midterm',
        title: 'ClosedBook Midterm',
        examAt: '2026-12-01T09:00:00.000Z',
        allowedAids: 'ClosedBook',
      },
    });
    const closedExam = closedExamRes.json();

    // Direct POST /api/v1/sessions with ClosedBook ExamPrepTimedSimulation must sanitize activeAssetId -> null
    const directClosedSessRes = await app.inject({
      method: 'POST',
      url: '/api/v1/sessions',
      payload: {
        courseId: course.id,
        mode: 'ExamPrepTimedSimulation',
        linkedExamId: closedExam.id,
        activeAssetId: slidesAsset.id,
      },
    });
    expect(directClosedSessRes.statusCode).toBe(201);
    const closedSession = directClosedSessRes.json();
    expect(closedSession.activeAssetId).toBeNull();

    // WS slide.focus and turn.send with refId + inline base64Data slide_page must be rejected/dropped
    const wsClosed = new WebSocket(`${addr.replace('http', 'ws')}/ws/sessions/${closedSession.id}`);
    const closedErrors: Array<Record<string, unknown>> = [];
    await new Promise<void>((resolve, reject) => {
      wsClosed.on('error', reject);
      wsClosed.on('message', (raw) => {
        const frame = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (frame.type === 'session.snapshot') {
          wsClosed.send(
            JSON.stringify({
              type: 'slide.focus',
              assetId: slidesAsset.id,
              pageNumber: 1,
            })
          );
          wsClosed.send(
            JSON.stringify({
              type: 'turn.send',
              clientMessageId: 'cb-leak-attempt',
              text: 'Read these slides for me during closed book exam.',
              attachments: [
                {
                  kind: 'slide_page',
                  refId: `${slidesAsset.id}:1`,
                  mimeType: 'image/png',
                  caption: 'RefId slide leak',
                },
                {
                  kind: 'slide_crop',
                  mimeType: 'image/png',
                  base64Data: 'aW5saW5lLWxlYWs=',
                  caption: 'Inline base64 slide leak',
                },
              ],
            })
          );
        } else if (frame.type === 'turn.error') {
          closedErrors.push(frame);
        } else if (frame.type === 'turn.completed') {
          resolve();
        }
      });
    });
    wsClosed.close();

    expect(closedErrors.some((e) => String(e.message).includes('ClosedBook'))).toBe(true);
    expect(app.aristotleStore.sessions.getSession(closedSession.id)?.activeAssetId).toBeNull();
    expect(capturedAttachments).toHaveLength(1);
    expect(capturedAttachments[0]).toEqual([]);

    // Now test FormulaSheet TimedSimulation
    const fsExamRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/exams`,
      payload: {
        kind: 'Final',
        title: 'FormulaSheet Final',
        examAt: '2026-12-10T09:00:00.000Z',
        allowedAids: 'FormulaSheet',
        formulaSheetAssetId: formulaAsset.id,
      },
    });
    const fsExam = fsExamRes.json();

    const directFsSessRes = await app.inject({
      method: 'POST',
      url: '/api/v1/sessions',
      payload: {
        courseId: course.id,
        mode: 'ExamPrepTimedSimulation',
        linkedExamId: fsExam.id,
        activeAssetId: slidesAsset.id, // forbidden under FormulaSheet -> sanitized to null
      },
    });
    expect(directFsSessRes.statusCode).toBe(201);
    const fsSession = directFsSessRes.json();
    expect(fsSession.activeAssetId).toBeNull();

    const wsFs = new WebSocket(`${addr.replace('http', 'ws')}/ws/sessions/${fsSession.id}`);
    const fsErrors: Array<Record<string, unknown>> = [];
    await new Promise<void>((resolve, reject) => {
      wsFs.on('error', reject);
      wsFs.on('message', (raw) => {
        const frame = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (frame.type === 'session.snapshot') {
          // Forbidden slide focus -> rejected
          wsFs.send(JSON.stringify({ type: 'slide.focus', assetId: slidesAsset.id, pageNumber: 1 }));
          // Allowed formula sheet focus -> accepted
          wsFs.send(JSON.stringify({ type: 'slide.focus', assetId: formulaAsset.id, pageNumber: 1 }));
          // Turn with 3 attachments: forbidden slide refId, raw inline base64 without refId, and allowed formula sheet refId
          wsFs.send(
            JSON.stringify({
              type: 'turn.send',
              clientMessageId: 'fs-mixed-att',
              text: 'Check formula sheet only.',
              attachments: [
                {
                  kind: 'slide_page',
                  refId: `${slidesAsset.id}:1`,
                  mimeType: 'image/png',
                  caption: 'Forbidden slides',
                },
                {
                  kind: 'slide_crop',
                  mimeType: 'image/png',
                  base64Data: 'cmF3LWlubGluZQ==',
                  caption: 'Raw inline without formula refId',
                },
                {
                  kind: 'slide_page',
                  refId: `${formulaAsset.id}:1`,
                  mimeType: 'image/png',
                  caption: 'Allowed formula sheet',
                },
              ],
            })
          );
        } else if (frame.type === 'turn.error') {
          fsErrors.push(frame);
        } else if (frame.type === 'turn.completed') {
          resolve();
        }
      });
    });
    wsFs.close();

    expect(fsErrors.some((e) => String(e.message).includes('FormulaSheet'))).toBe(true);
    expect(app.aristotleStore.sessions.getSession(fsSession.id)?.activeAssetId).toBe(formulaAsset.id);
    expect(capturedAttachments).toHaveLength(2);
    expect(capturedAttachments[1]).toHaveLength(1);
    expect(capturedAttachments[1][0]?.caption).toBe('Allowed formula sheet');
    expect(capturedAttachments[1][0]?.base64Data).toBeTruthy();
  });

  it('auto-links uploaded FormulaSheet PDF to exams.formula_sheet_asset_id and unlocks FormulaSheet TimedSimulation access', async () => {
    const { dir, app, course, slidesAsset } = await createExamEngineFixture();

    const examRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/exams`,
      payload: {
        kind: 'Final',
        title: 'FormulaSheet Upload Exam',
        examAt: '2026-12-15T09:00:00.000Z',
        allowedAids: 'FormulaSheet',
      },
    });
    expect(examRes.statusCode).toBe(201);
    const exam = examRes.json();
    expect(exam.formulaSheetAssetId).toBeNull();

    // Upload a FormulaSheet PDF via multipart POST /api/v1/courses/:courseId/assets with examId
    const tmpPdf = path.join(dir, 'tmp-formula-sheet.pdf');
    writeMinimalTwoPagePdf(tmpPdf, ['Key Logic Equivalences']);
    const pdfBytes = fs.readFileSync(tmpPdf);

    const boundary = '----AristotleFormulaBoundary123';
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="kind"\r\n\r\nFormulaSheet\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="examId"\r\n\r\n${exam.id}\r\n`),
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="logic-formulas.pdf"\r\nContent-Type: application/pdf\r\n\r\n`
      ),
      pdfBytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);

    const uploadRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/assets`,
      headers: {
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: body,
    });
    expect(uploadRes.statusCode).toBe(201);
    const uploadedAsset = uploadRes.json();

    // Verify exams.formula_sheet_asset_id was automatically linked
    const updatedExam = app.aristotleStore.academic.getExam(exam.id)!;
    expect(updatedExam.formulaSheetAssetId).toBe(uploadedAsset.id);

    // Start FormulaSheet TimedSimulation -> activeAssetId is automatically the uploaded formula sheet
    const startRes = await app.inject({
      method: 'POST',
      url: `/api/v1/exams/${exam.id}/attempts`,
      payload: {
        provenance: 'Synthetic',
        mode: 'TimedSimulation',
      },
    });
    expect(startRes.statusCode).toBe(201);
    const { session } = startRes.json();
    expect(session.activeAssetId).toBe(uploadedAsset.id);

    // MCP read_slide_page allows the uploaded formula sheet and denies course slides
    const mcp = createAristotleMcpServer({
      sessionId: session.id,
      store: app.aristotleStore,
      dataRoot: dir,
      internalClient: createInternalApiClient(),
    });
    const allowedSheet = await mcp.invokeToolForTest('read_slide_page', {
      asset_id: uploadedAsset.id,
      page_number: 1,
      include_image: false,
    });
    expect(allowedSheet.isError).toBe(false);

    const deniedSlides = await mcp.invokeToolForTest('read_slide_page', {
      asset_id: slidesAsset.id,
      page_number: 1,
      include_image: false,
    });
    expect(deniedSlides.isError).toBe(true);
    expect(deniedSlides.errorCode).toBe('ERR_ALLOWED_AIDS_DENIED');
  });

  it('rejects non-PastExam assets in PastExam attempts (ERR_INVALID_ATTEMPT), cleans up orphaned attempts on startSession error, enriches sourceLectures, preserves multi-PDF Q1 mappings, and uses exam_lectures readiness fallback', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-exam-reg-'));
    let shouldFailStart = false;
    const innerMock = new MockRuntimeAdapter({ scriptedReplies: ['Ok'] });
    const flakyAdapter: AgentRuntimeAdapter = {
      checkAuth: () => innerMock.checkAuth(),
      startSession: async (p) => {
        if (shouldFailStart) {
          throw new Error('Simulated runtime boot failure');
        }
        return innerMock.startSession(p);
      },
      resumeSession: (p) => innerMock.resumeSession(p),
      sendTurn: (h, t, a, cb) => innerMock.sendTurn(h, t, a, cb),
      cancelTurn: (h) => innerMock.cancelTurn(h),
      endSession: (h) => innerMock.endSession(h),
    };
    const app = await buildApiServer({
      dataRoot: dir,
      runtimeAdapter: flakyAdapter,
      bindHost: '127.0.0.1',
      port: 0,
    });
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
    const cRes = await app.inject({
      method: 'POST',
      url: '/api/v1/courses',
      payload: {
        quartileId: quartile.id,
        code: '2IT60',
        name: 'Logic',
        ects: 5,
        archetype: 'MathTheory',
      },
    });
    const course = cRes.json();

    const l1 = app.aristotleStore.academic.createLecture({
      courseId: course.id,
      weekNumber: 1,
      title: 'Propositional Logic',
    });
    const l2 = app.aristotleStore.academic.createLecture({
      courseId: course.id,
      weekNumber: 2,
      title: 'Predicate Logic',
    });
    const [c1] = app.aristotleStore.concepts.upsertLectureConcepts(l1.id, [
      { title: 'Truth Tables', summary: 'Boolean valuations' },
    ]);
    app.aristotleStore.concepts.upsertLectureConcepts(l2.id, [
      { title: 'Quantifiers', summary: 'First-order quantifiers' },
    ]);

    const slidesAsset = app.aristotleStore.academic.createMaterialAsset({
      courseId: course.id,
      kind: 'Slides',
      originalFilename: 'lec1.pdf',
      vaultRelPath: 'vault/lec1.pdf',
      mimeType: 'application/pdf',
      byteSize: 100,
      pageCount: 2,
      sha256: 's1',
      textIndexStatus: 'Indexed',
    });
    const pastExam1 = app.aristotleStore.academic.createMaterialAsset({
      courseId: course.id,
      kind: 'PastExam',
      originalFilename: '2024-Midterm.pdf',
      vaultRelPath: 'vault/2024.pdf',
      mimeType: 'application/pdf',
      byteSize: 100,
      pageCount: 2,
      sha256: 'pe1',
      textIndexStatus: 'Indexed',
    });
    const pastExam2 = app.aristotleStore.academic.createMaterialAsset({
      courseId: course.id,
      kind: 'PastExam',
      originalFilename: '2025-Midterm.pdf',
      vaultRelPath: 'vault/2025.pdf',
      mimeType: 'application/pdf',
      byteSize: 100,
      pageCount: 2,
      sha256: 'pe2',
      textIndexStatus: 'Indexed',
    });

    // Create exam linked ONLY to lecture 1 (no direct exam_concepts) to verify readiness fallback
    const examRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/exams`,
      payload: {
        kind: 'Midterm',
        title: 'Lecture-Scoped Midterm',
        examAt: '2026-12-01T09:00:00.000Z',
        allowedAids: 'ClosedBook',
        lectureIds: [l1.id],
      },
    });
    const exam = examRes.json();

    // Readiness should scope to lecture 1's 1 concept (not all 2 course concepts)
    const readinessRes = await app.inject({
      method: 'GET',
      url: `/api/v1/exams/${exam.id}/readiness`,
    });
    expect(readinessRes.statusCode).toBe(200);
    expect(readinessRes.json().conceptCount).toBe(1);

    // 1. PastExam attempt with Slides asset must fail with 400 ERR_INVALID_ATTEMPT
    const badAssetAttemptRes = await app.inject({
      method: 'POST',
      url: `/api/v1/exams/${exam.id}/attempts`,
      payload: {
        provenance: 'PastExam',
        mode: 'TimedSimulation',
        sourceAssetId: slidesAsset.id,
      },
    });
    expect(badAssetAttemptRes.statusCode).toBe(400);
    expect(badAssetAttemptRes.json().error).toBe('ERR_INVALID_ATTEMPT');

    // 2. Orphaned attempt cleanup when orchestrator.startSession rejects
    shouldFailStart = true;
    const failedStartRes = await app.inject({
      method: 'POST',
      url: `/api/v1/exams/${exam.id}/attempts`,
      payload: {
        provenance: 'PastExam',
        mode: 'TimedSimulation',
        sourceAssetId: pastExam1.id,
      },
    });
    expect(failedStartRes.statusCode).toBe(500);
    expect(app.aristotleStore.academic.listExamAttempts(exam.id)).toHaveLength(0);
    shouldFailStart = false;

    // 3. Mapping Q1 on two different PastExam PDFs keeps both mappings distinct
    await app.inject({
      method: 'POST',
      url: `/api/v1/exams/${exam.id}/question-mappings`,
      payload: {
        sourceAssetId: pastExam1.id,
        mappings: [{ questionRef: 'Q1', conceptId: c1.id, points: 15, questionFormat: 'FormalProof' }],
      },
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/exams/${exam.id}/question-mappings`,
      payload: {
        sourceAssetId: pastExam2.id,
        mappings: [{ questionRef: 'Q1', conceptId: c1.id, points: 20, questionFormat: 'FormalProof' }],
      },
    });
    expect(app.aristotleStore.academic.listExamQuestionMappings(exam.id)).toHaveLength(2);

    // 4. GET /api/v1/exam-attempts/:attemptId enriches syntheticPaper with sourceLectures
    const synthRes = await app.inject({
      method: 'POST',
      url: `/api/v1/exams/${exam.id}/synthetic`,
      payload: { scope: 'FullExam', difficulty: 'Standard', sourceLectureIds: [l1.id] },
    });
    const synthPaper = synthRes.json();
    const attRes = await app.inject({
      method: 'POST',
      url: `/api/v1/exams/${exam.id}/attempts`,
      payload: {
        provenance: 'Synthetic',
        mode: 'TimedSimulation',
        syntheticPaperId: synthPaper.id,
        launchSession: false,
      },
    });
    const attemptId = attRes.json().attempt.id;
    const detailRes = await app.inject({
      method: 'GET',
      url: `/api/v1/exam-attempts/${attemptId}`,
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json().syntheticPaper.sourceLectures).toEqual([
      { id: l1.id, weekNumber: 1, title: 'Propositional Logic' },
    ]);
  });
});
