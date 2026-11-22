import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MockRuntimeAdapter,
  type AgentRuntimeAdapter,
  type SessionStartParams,
} from '@aristotle/agent-runtime';
import { buildApiServer } from '../src/app.js';
import { writeMinimalTwoPagePdf } from './pdf-fixture.js';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) {
    await fn();
  }
});

function createCapturingRuntime(inner: MockRuntimeAdapter): {
  adapter: AgentRuntimeAdapter;
  capturedStarts: SessionStartParams[];
} {
  const capturedStarts: SessionStartParams[] = [];
  const adapter: AgentRuntimeAdapter = {
    checkAuth: () => inner.checkAuth(),
    startSession: (params) => {
      capturedStarts.push(params);
      return inner.startSession(params);
    },
    resumeSession: (params) => inner.resumeSession(params),
    sendTurn: (handle, text, attachments, onEvent) =>
      inner.sendTurn(handle, text, attachments, onEvent),
    cancelTurn: (handle) => inner.cancelTurn(handle),
    endSession: (handle) => inner.endSession(handle),
  };
  return { adapter, capturedStarts };
}

async function createConceptFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-concepts-'));
  const mock = new MockRuntimeAdapter({ scriptedReplies: ['Great intuition!'] });
  const { adapter, capturedStarts } = createCapturingRuntime(mock);
  const app = await buildApiServer({
    dataRoot: dir,
    runtimeAdapter: adapter,
    bindHost: '127.0.0.1',
    port: 0,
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
    },
  });
  const course = c1Res.json();

  const c2Res = await app.inject({
    method: 'POST',
    url: '/api/v1/courses',
    payload: {
      quartileId: quartile.id,
      code: '2IL50',
      name: 'Data Structures',
      ects: 5,
      archetype: 'Hybrid',
    },
  });
  const otherCourse = c2Res.json();

  const l1Res = await app.inject({
    method: 'POST',
    url: `/api/v1/courses/${course.id}/lectures`,
    payload: { weekNumber: 1, title: 'Lecture 1: Propositional Logic' },
  });
  const lecture1 = l1Res.json();

  const l2Res = await app.inject({
    method: 'POST',
    url: `/api/v1/courses/${course.id}/lectures`,
    payload: { weekNumber: 2, title: 'Lecture 2: Natural Deduction' },
  });
  const lecture2 = l2Res.json();

  const otherLectureRes = await app.inject({
    method: 'POST',
    url: `/api/v1/courses/${otherCourse.id}/lectures`,
    payload: { weekNumber: 1, title: 'Heaps & Priority Queues' },
  });
  const otherLecture = otherLectureRes.json();

  // Upload a minimal PDF slide deck to course
  const pdfPath = path.join(dir, 'week1-slides.pdf');
  writeMinimalTwoPagePdf(pdfPath, ['Propositional Logic', 'Natural Deduction']);
  const pdfBuf = fs.readFileSync(pdfPath);
  const boundary = '----AristotleTestBoundary';
  const multipartPayload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="kind"\r\n\r\nSlides\r\n` +
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="file"; filename="week1-slides.pdf"\r\n` +
        `Content-Type: application/pdf\r\n\r\n`
    ),
    pdfBuf,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);

  const uploadRes = await app.inject({
    method: 'POST',
    url: `/api/v1/courses/${course.id}/assets`,
    headers: {
      'content-type': `multipart/form-data; boundary=${boundary}`,
    },
    payload: multipartPayload,
  });
  const uploadedAsset = uploadRes.json().assets[0];

  return {
    app,
    course,
    otherCourse,
    lecture1,
    lecture2,
    otherLecture,
    uploadedAsset,
    capturedStarts,
  };
}

describe('Concepts & Concept Edges API (Task 3.1)', () => {
  it('supports concept CRUD, prerequisite edges, cycle detection (409), and hydrated concept detail', async () => {
    const { app, course, lecture1, lecture2, uploadedAsset } = await createConceptFixture();

    // Create root concept A
    const createA = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/concepts`,
      payload: {
        lectureId: lecture1.id,
        title: 'Truth Tables',
        summary: 'Evaluating propositional formulas exhaustively',
        sourceAssetId: uploadedAsset.id,
        sourcePageStart: 1,
        sourcePageEnd: 2,
        examYieldWeight: 1.8,
        sortOrder: 0,
      },
    });
    expect(createA.statusCode).toBe(201);
    const conceptA = createA.json();
    expect(conceptA.masteryState).toBe('Untouched');
    expect(conceptA.sourceAssetId).toBe(uploadedAsset.id);
    expect(conceptA.sourcePageStart).toBe(1);
    expect(conceptA.sourcePageEnd).toBe(2);

    // Create concept B with prerequisite A inline
    const createB = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/concepts`,
      payload: {
        lectureId: lecture2.id,
        title: 'Implication Introduction',
        summary: 'Discharging assumptions in natural deduction',
        prerequisiteIds: [conceptA.id],
      },
    });
    expect(createB.statusCode).toBe(201);
    const conceptB = createB.json();

    // Create concept C independently and link B -> C via concept-edges endpoint
    const createC = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/concepts`,
      payload: {
        lectureId: lecture2.id,
        title: 'Proof by Contradiction',
        summary: 'Deriving falsum to conclude negation',
      },
    });
    expect(createC.statusCode).toBe(201);
    const conceptC = createC.json();

    const addEdgeBC = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/concept-edges`,
      payload: { prerequisiteId: conceptB.id, dependentId: conceptC.id },
    });
    expect(addEdgeBC.statusCode).toBe(201);
    expect(addEdgeBC.json()).toMatchObject({
      courseId: course.id,
      prerequisiteId: conceptB.id,
      dependentId: conceptC.id,
    });

    // Attempting C -> A must fail with 409 ERR_CONCEPT_CYCLE
    const cycleRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/concept-edges`,
      payload: { prerequisiteId: conceptC.id, dependentId: conceptA.id },
    });
    expect(cycleRes.statusCode).toBe(409);
    expect(cycleRes.json().error).toBe('ERR_CONCEPT_CYCLE');

    // Attempting self-loop A -> A must also fail with 409 ERR_CONCEPT_CYCLE
    const selfLoopRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/concept-edges`,
      payload: { prerequisiteId: conceptA.id, dependentId: conceptA.id },
    });
    expect(selfLoopRes.statusCode).toBe(409);
    expect(selfLoopRes.json().error).toBe('ERR_CONCEPT_CYCLE');

    // GET graph returns all 3 nodes and 2 edges
    const graphRes = await app.inject({
      method: 'GET',
      url: `/api/v1/courses/${course.id}/concepts`,
    });
    expect(graphRes.statusCode).toBe(200);
    expect(graphRes.json().nodes).toHaveLength(3);
    expect(graphRes.json().edges).toHaveLength(2);

    // Update concept B via PATCH /api/v1/concepts/:id and via PATCH /api/v1/courses/:courseId/concepts
    const patchDirect = await app.inject({
      method: 'PATCH',
      url: `/api/v1/concepts/${conceptB.id}`,
      payload: { summary: 'Updated deduction rule summary', examYieldWeight: 2.0 },
    });
    expect(patchDirect.statusCode).toBe(200);
    expect(patchDirect.json().summary).toBe('Updated deduction rule summary');
    expect(patchDirect.json().examYieldWeight).toBe(2.0);

    const patchCourseScoped = await app.inject({
      method: 'PATCH',
      url: `/api/v1/courses/${course.id}/concepts`,
      payload: { conceptId: conceptB.id, title: 'Implication Intro (→I)' },
    });
    expect(patchCourseScoped.statusCode).toBe(200);
    expect(patchCourseScoped.json().title).toBe('Implication Intro (→I)');

    // Record a verified mastery check and log an Aha! entry on concept B
    const sessRes = await app.inject({
      method: 'POST',
      url: '/api/v1/sessions',
      payload: { courseId: course.id, mode: 'LectureLearning' },
    });
    const session = sessRes.json();

    const checkRes = app.aristotleStore.concepts.recordMasteryCheck({
      conceptId: conceptB.id,
      sessionId: session.id,
      method: 'TeachBack',
      outcome: 'Pass',
      requestedState: 'Solid',
      evidenceNote: 'Student explained box discharge cleanly.',
    });
    expect(checkRes.ok).toBe(true);

    app.aristotleStore.concepts.logAhaMoment({
      courseId: course.id,
      conceptId: conceptB.id,
      sessionId: session.id,
      studentInsight: 'Assuming P opens a temporary sandbox whose scope closes on →I.',
      triggerAnalogy: 'Local variable scope block in programming',
    });

    // Hydrated GET /api/v1/concepts/:id returns concept, lecture, sourceAsset, masteryChecks, ahaEntries, prerequisites, dependents
    const detailB = await app.inject({
      method: 'GET',
      url: `/api/v1/concepts/${conceptB.id}`,
    });
    expect(detailB.statusCode).toBe(200);
    const detailBody = detailB.json();
    expect(detailBody.concept.id).toBe(conceptB.id);
    expect(detailBody.concept.masteryState).toBe('Solid');
    expect(detailBody.lecture.id).toBe(lecture2.id);
    expect(detailBody.sourceAsset).toBeNull();
    expect(detailBody.masteryChecks).toHaveLength(1);
    expect(detailBody.masteryChecks[0].method).toBe('TeachBack');
    expect(detailBody.ahaEntries).toHaveLength(1);
    expect(detailBody.ahaEntries[0].triggerAnalogy).toContain('Local variable scope');
    expect(detailBody.prerequisites.map((p: { id: string }) => p.id)).toEqual([conceptA.id]);
    expect(detailBody.dependents.map((d: { id: string }) => d.id)).toEqual([conceptC.id]);

    // Check sourceAsset hydration on concept A
    const detailA = await app.inject({
      method: 'GET',
      url: `/api/v1/concepts/${conceptA.id}`,
    });
    expect(detailA.statusCode).toBe(200);
    expect(detailA.json().sourceAsset.id).toBe(uploadedAsset.id);

    // Delete edge B -> C via query params
    const delEdge = await app.inject({
      method: 'DELETE',
      url: `/api/v1/courses/${course.id}/concept-edges?prerequisiteId=${conceptB.id}&dependentId=${conceptC.id}`,
    });
    expect(delEdge.statusCode).toBe(200);
    expect(delEdge.json()).toEqual({ deleted: true });

    // Deleting non-existent edge returns 404
    const delEdgeAgain = await app.inject({
      method: 'DELETE',
      url: `/api/v1/courses/${course.id}/concept-edges`,
      payload: { prerequisiteId: conceptB.id, dependentId: conceptC.id },
    });
    expect(delEdgeAgain.statusCode).toBe(404);

    // Delete concept C
    const delC = await app.inject({
      method: 'DELETE',
      url: `/api/v1/concepts/${conceptC.id}`,
    });
    expect(delC.statusCode).toBe(200);
    expect(delC.json()).toEqual({ deleted: true });

    const missingC = await app.inject({
      method: 'GET',
      url: `/api/v1/concepts/${conceptC.id}`,
    });
    expect(missingC.statusCode).toBe(404);
  });

  it('enforces Hard Invariant #3 by rejecting manual masteryState mutation on POST and PATCH endpoints', async () => {
    const { app, course, lecture1, otherLecture } = await createConceptFixture();

    // Attempt POST /api/v1/courses/:courseId/concepts with masteryState / mastery_state
    const badCreate1 = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/concepts`,
      payload: { lectureId: lecture1.id, title: 'Forged Mastery', masteryState: 'Solid' },
    });
    expect(badCreate1.statusCode).toBe(400);
    expect(badCreate1.json().error).toBe('ERR_MASTERY_REQUIRES_CHECK');

    const badCreate2 = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/concepts`,
      payload: { lectureId: lecture1.id, title: 'Forged Mastery 2', mastery_state: 'ExamReady' },
    });
    expect(badCreate2.statusCode).toBe(400);
    expect(badCreate2.json().error).toBe('ERR_MASTERY_REQUIRES_CHECK');

    const createRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/concepts`,
      payload: { lectureId: lecture1.id, title: 'Equivalence Laws' },
    });
    const concept = createRes.json();

    // Attempt PATCH /api/v1/concepts/:id with masteryState
    const badPatch1 = await app.inject({
      method: 'PATCH',
      url: `/api/v1/concepts/${concept.id}`,
      payload: { masteryState: 'Solid' },
    });
    expect(badPatch1.statusCode).toBe(400);
    expect(badPatch1.json().error).toBe('ERR_MASTERY_REQUIRES_CHECK');

    // Attempt PATCH /api/v1/courses/:courseId/concepts with mastery_state
    const badPatch2 = await app.inject({
      method: 'PATCH',
      url: `/api/v1/courses/${course.id}/concepts`,
      payload: { conceptId: concept.id, mastery_state: 'ExamReady' },
    });
    expect(badPatch2.statusCode).toBe(400);
    expect(badPatch2.json().error).toBe('ERR_MASTERY_REQUIRES_CHECK');

    // Reject cross-course lectureId on create
    const crossLectureRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/concepts`,
      payload: { lectureId: otherLecture.id, title: 'Sneaky Cross-Course Concept' },
    });
    expect(crossLectureRes.statusCode).toBe(403);
    expect(crossLectureRes.json().error).toBe('ERR_CROSS_COURSE_DENIED');

    // Confirm masteryState is still Untouched
    const checkConcept = app.aristotleStore.concepts.getConcept(concept.id);
    expect(checkConcept?.masteryState).toBe('Untouched');
  });

  it('rejects inverted slide page ranges on partial PATCH and direct repo create/update with 400 ERR_INVALID_PAGE_RANGE', async () => {
    const { app, course, lecture1 } = await createConceptFixture();

    // Direct repo createConcept with inverted page range throws ERR_INVALID_PAGE_RANGE
    expect(() =>
      app.aristotleStore.concepts.createConcept({
        courseId: course.id,
        lectureId: lecture1.id,
        title: 'Bad Create Range',
        sourcePageStart: 12,
        sourcePageEnd: 8,
      })
    ).toThrow(/ERR_INVALID_PAGE_RANGE/);

    // Create a valid concept with pages 10..15
    const createRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/concepts`,
      payload: {
        lectureId: lecture1.id,
        title: 'Semantic Equivalence',
        sourcePageStart: 10,
        sourcePageEnd: 15,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const concept = createRes.json();

    // Partial PATCH setting only sourcePageEnd < existing sourcePageStart (10) -> 400 ERR_INVALID_PAGE_RANGE
    const badEndPatch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/concepts/${concept.id}`,
      payload: { sourcePageEnd: 5 },
    });
    expect(badEndPatch.statusCode).toBe(400);
    expect(badEndPatch.json().error).toBe('ERR_INVALID_PAGE_RANGE');

    // Partial course-scoped PATCH setting only sourcePageStart > existing sourcePageEnd (15) -> 400 ERR_INVALID_PAGE_RANGE
    const badStartPatch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/courses/${course.id}/concepts`,
      payload: { conceptId: concept.id, sourcePageStart: 20 },
    });
    expect(badStartPatch.statusCode).toBe(400);
    expect(badStartPatch.json().error).toBe('ERR_INVALID_PAGE_RANGE');

    // Persisted range remains intact (10..15)
    const afterInvalid = app.aristotleStore.concepts.getConcept(concept.id);
    expect(afterInvalid?.sourcePageStart).toBe(10);
    expect(afterInvalid?.sourcePageEnd).toBe(15);

    // Valid partial update succeeds (10..18)
    const validPartial = await app.inject({
      method: 'PATCH',
      url: `/api/v1/concepts/${concept.id}`,
      payload: { sourcePageEnd: 18 },
    });
    expect(validPartial.statusCode).toBe(200);
    expect(validPartial.json().sourcePageStart).toBe(10);
    expect(validPartial.json().sourcePageEnd).toBe(18);

    // Clearing sourcePageEnd to null while keeping sourcePageStart is allowed
    const clearEnd = await app.inject({
      method: 'PATCH',
      url: `/api/v1/concepts/${concept.id}`,
      payload: { sourcePageEnd: null },
    });
    expect(clearEnd.statusCode).toBe(200);
    expect(clearEnd.json().sourcePageStart).toBe(10);
    expect(clearEnd.json().sourcePageEnd).toBeNull();
  });

  it('honors targetConceptIds and activePageNumber when starting a Skill Tree study session and builds matching dossier', async () => {
    const { app, course, otherCourse, lecture1, lecture2, uploadedAsset, capturedStarts } =
      await createConceptFixture();

    const cPrereq = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/courses/${course.id}/concepts`,
        payload: { lectureId: lecture1.id, title: 'Boolean Connectives' },
      })
    ).json();

    const cTarget = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/courses/${course.id}/concepts`,
        payload: {
          lectureId: lecture2.id,
          title: 'Predicate Quantifiers',
          sourceAssetId: uploadedAsset.id,
          sourcePageStart: 2,
          sourcePageEnd: 2,
          prerequisiteIds: [cPrereq.id],
        },
      })
    ).json();

    const cSibling = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/courses/${course.id}/concepts`,
        payload: { lectureId: lecture2.id, title: 'Free vs Bound Variables' },
      })
    ).json();

    const cOtherCourse = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/courses/${otherCourse.id}/concepts`,
        payload: { title: 'Red-Black Trees' },
      })
    ).json();

    // Reject cross-course targetConceptIds cleanly
    const crossRes = await app.inject({
      method: 'POST',
      url: '/api/v1/sessions',
      payload: {
        courseId: course.id,
        mode: 'LectureLearning',
        targetConceptIds: [cOtherCourse.id],
      },
    });
    expect(crossRes.statusCode).toBe(403);
    expect(crossRes.json().error).toBe('ERR_CROSS_COURSE_DENIED');

    // Start focused study session for cTarget at page 2
    const startRes = await app.inject({
      method: 'POST',
      url: '/api/v1/sessions',
      payload: {
        courseId: course.id,
        mode: 'LectureLearning',
        linkedLectureIds: [lecture2.id],
        targetConceptIds: [cTarget.id],
        activeAssetId: uploadedAsset.id,
        activePageNumber: 2,
      },
    });
    expect(startRes.statusCode).toBe(201);
    const session = startRes.json();
    expect(session.activeAssetId).toBe(uploadedAsset.id);
    expect(session.activePageNumber).toBe(2);
    // Agenda puts cTarget first, followed by sibling lecture concept deduplicated
    expect(session.agenda.map((a: { conceptId: string }) => a.conceptId)).toEqual([
      cTarget.id,
      cSibling.id,
    ]);

    // Captured dossier prioritizes cTarget and computes cPrereq in prerequisiteSnapshots
    const lastStart = capturedStarts[capturedStarts.length - 1];
    expect(lastStart).toBeDefined();
    expect(lastStart.dossier.targetConcepts[0]?.id).toBe(cTarget.id);
    expect(lastStart.dossier.prerequisiteSnapshots.map((p) => p.id)).toContain(cPrereq.id);

    // Handoff Part 2 preserves targetConceptIds agenda order and activePageNumber
    const handoffRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${session.id}/handoff-part2`,
    });
    expect(handoffRes.statusCode).toBe(201);
    const part2 = handoffRes.json();
    expect(part2.parentSessionId).toBe(session.id);
    expect(part2.activeAssetId).toBe(uploadedAsset.id);
    expect(part2.activePageNumber).toBe(2);
    expect(part2.agenda.map((a: { conceptId: string }) => a.conceptId)).toEqual([
      cTarget.id,
      cSibling.id,
    ]);
  });

  it('enriches concept graph, concept detail, and dashboard dueRecalls with continuous FSRS retrievability via ?nowIso', async () => {
    const { app, course, lecture1 } = await createConceptFixture();

    const cHigh = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/courses/${course.id}/concepts`,
        payload: {
          lectureId: lecture1.id,
          title: 'Natural Deduction Proofs',
          examYieldWeight: 2.5,
        },
      })
    ).json();

    const cLow = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/courses/${course.id}/concepts`,
        payload: {
          lectureId: lecture1.id,
          title: 'Propositional Variables',
          examYieldWeight: 1.0,
        },
      })
    ).json();

    const sessRes = await app.inject({
      method: 'POST',
      url: '/api/v1/sessions',
      payload: { courseId: course.id, mode: 'LectureLearning' },
    });
    const session = sessRes.json();

    const t0 = '2026-11-09T10:00:00.000Z';
    const t12h = '2026-11-09T22:00:00.000Z';
    const t10d = '2026-11-19T10:00:00.000Z';

    const checkHigh = app.aristotleStore.concepts.recordMasteryCheck({
      conceptId: cHigh.id,
      sessionId: session.id,
      method: 'TeachBack',
      outcome: 'Pass',
      requestedState: 'Solid',
      evidenceNote:
        'Student derived implication elimination and negation introduction without hints.',
      nowIso: t0,
    });
    expect(checkHigh.ok).toBe(true);

    const checkLow = app.aristotleStore.concepts.recordMasteryCheck({
      conceptId: cLow.id,
      sessionId: session.id,
      method: 'TeachBack',
      outcome: 'Pass',
      requestedState: 'Solid',
      evidenceNote: 'Student evaluated compound propositional formulas across all assignments.',
      nowIso: '2026-11-16T10:00:00.000Z',
    });
    expect(checkLow.ok).toBe(true);

    const detailT0 = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/concepts/${cHigh.id}?nowIso=${encodeURIComponent(t0)}`,
      })
    ).json();
    expect(detailT0.concept.retrievability).toBeCloseTo(1, 4);
    expect(detailT0.concept.fsrsStabilityDays).toBeGreaterThan(2);
    expect(detailT0.concept.fsrsDifficulty).toBeGreaterThanOrEqual(1);
    expect(detailT0.concept.needsRefresh).toBe(false);

    const detailT12h = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/concepts/${cHigh.id}?nowIso=${encodeURIComponent(t12h)}`,
      })
    ).json();
    expect(detailT12h.concept.retrievability).toBeLessThan(1);
    expect(detailT12h.concept.retrievability).toBeGreaterThan(0.95);
    expect(detailT12h.concept.needsRefresh).toBe(false);

    const graphT10d = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/courses/${course.id}/concepts?nowIso=${encodeURIComponent(t10d)}`,
      })
    ).json();
    const highNode = graphT10d.nodes.find((n: { id: string }) => n.id === cHigh.id);
    expect(highNode.retrievability).toBeLessThan(0.9);
    expect(highNode.fsrsStabilityDays).toBeGreaterThan(2);
    expect(highNode.needsRefresh).toBe(true);

    const todayRes = await app.inject({
      method: 'GET',
      url: `/api/v1/dashboard/today?nowIso=${encodeURIComponent(t10d)}`,
    });
    expect(todayRes.statusCode).toBe(200);
    const dueRecalls = todayRes.json().dueRecalls;
    expect(dueRecalls.map((r: { conceptId: string }) => r.conceptId)).toEqual([cHigh.id, cLow.id]);
    expect(dueRecalls[0].needsRefresh).toBe(true);
    expect(dueRecalls[0].retrievability).toBeLessThan(dueRecalls[1].retrievability);
    expect(dueRecalls[0].stabilityDays).toBeGreaterThan(0);
  });
});
