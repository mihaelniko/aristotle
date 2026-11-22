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

async function createTask43ApiFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-t43-api-'));
  const app = await buildApiServer({
    dataRoot: dir,
    runtimeAdapter: new MockRuntimeAdapter(),
    bindHost: '127.0.0.1',
    port: 0,
  });

  cleanups.push(async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // Create Q1 and Q2 in 2026-2027
  const q1 = (
    await app.inject({
      method: 'POST',
      url: '/api/v1/quartiles',
      payload: {
        academicYearLabel: '2026-2027',
        number: 1,
        startDate: '2026-09-01',
        endDate: '2026-11-06',
        examStartDate: '2026-10-26',
        examEndDate: '2026-11-06',
        status: 'Active',
      },
    })
  ).json();

  const q2 = (
    await app.inject({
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
    })
  ).json();

  // Q1 Course: 2IP90 Programming
  const courseQ1 = (
    await app.inject({
      method: 'POST',
      url: '/api/v1/courses',
      payload: {
        quartileId: q1.id,
        code: '2IP90',
        name: 'Programming',
        ects: 5,
        archetype: 'ProgrammingSystems',
      },
    })
  ).json();

  const lecQ1 = (
    await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${courseQ1.id}/lectures`,
      payload: {
        weekNumber: 2,
        title: 'Recursion & 100% Base Cases',
        status: 'Studied',
        notes: 'Check stack_frame unwinding order.',
      },
    })
  ).json();

  const slidesQ1 = app.aristotleStore.academic.createMaterialAsset({
    courseId: courseQ1.id,
    lectureId: lecQ1.id,
    kind: 'Slides',
    originalFilename: '2IP90-recursion.pdf',
    vaultRelPath: 'vault/2026-2027/Q1/2IP90/2IP90-recursion.pdf',
    mimeType: 'application/pdf',
    byteSize: 2048,
    pageCount: 15,
    sha256: 'sha-2ip90-rec',
    textIndexStatus: 'Indexed',
  });

  const [conQ1] = app.aristotleStore.concepts.upsertLectureConcepts(lecQ1.id, [
    {
      title: 'Recursive Call Stack',
      summary: 'Each call pushes a stack_frame until 100% of base cases terminate.',
      sourceAssetId: slidesQ1.id,
      sourcePageStart: 3,
      sourcePageEnd: 6,
      examYieldWeight: 2.0,
    },
  ]);

  const sessQ1 = app.aristotleStore.sessions.createSession({
    courseId: courseQ1.id,
    mode: 'LectureLearning',
    linkedLectureIds: [lecQ1.id],
  });
  app.aristotleStore.concepts.recordMasteryCheck({
    conceptId: conQ1.id,
    sessionId: sessQ1.id,
    method: 'TeachBack',
    outcome: 'Pass',
    requestedState: 'Solid',
    evidenceNote: 'Traced factorial call stack across 4 activation records cleanly.',
    nowIso: '2026-09-18T10:00:00.000Z',
  });
  app.aristotleStore.concepts.logAhaMoment({
    courseId: courseQ1.id,
    conceptId: conQ1.id,
    sessionId: sessQ1.id,
    studentInsight: 'Recursion delegates a strictly smaller subproblem and trusts the return value.',
    triggerAnalogy: 'Passing a smaller tray down a lunch counter queue',
  });
  app.aristotleStore.sessions.updateSession(sessQ1.id, {
    status: 'Completed',
    activeFocusSec: 1800,
    summaryMd: 'Finished call stack traces for recursion.',
  });
  app.aristotleStore.sessions.addManualTimeLog({
    courseId: courseQ1.id,
    sessionId: sessQ1.id,
    activityType: 'Lecture',
    startedAt: '2026-09-18T09:30:00.000Z',
    endedAt: '2026-09-18T10:00:00.000Z',
    activeSec: 1800,
    note: 'Q1 recursion session',
  });

  const examQ1 = (
    await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${courseQ1.id}/exams`,
      payload: {
        kind: 'Final',
        title: '2IP90 Final',
        examAt: '2026-11-02T09:00:00.000Z',
        durationMinutes: 180,
        allowedAids: 'ClosedBook',
      },
    })
  ).json();

  // Q2 Course: 2IT60 Logic and Set Theory
  const courseQ2 = (
    await app.inject({
      method: 'POST',
      url: '/api/v1/courses',
      payload: {
        quartileId: q2.id,
        code: '2IT60',
        name: 'Logic and Set Theory',
        ects: 5,
        archetype: 'MathTheory',
      },
    })
  ).json();

  const lecQ2 = (
    await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${courseQ2.id}/lectures`,
      payload: {
        weekNumber: 2,
        title: 'Natural Deduction & Induction',
        status: 'Studied',
      },
    })
  ).json();

  const slidesQ2 = app.aristotleStore.academic.createMaterialAsset({
    courseId: courseQ2.id,
    lectureId: lecQ2.id,
    kind: 'Slides',
    originalFilename: '2IT60-deduction.pdf',
    vaultRelPath: 'vault/2026-2027/Q2/2IT60/2IT60-deduction.pdf',
    mimeType: 'application/pdf',
    byteSize: 2048,
    pageCount: 10,
    sha256: 'sha-2it60-ded',
    textIndexStatus: 'Indexed',
  });

  const [conSolid, conShaky] = app.aristotleStore.concepts.upsertLectureConcepts(lecQ2.id, [
    {
      title: 'Implication Elimination',
      summary: 'From P and P -> Q derive Q cleanly.',
      sourceAssetId: slidesQ2.id,
      sourcePageStart: 2,
      sourcePageEnd: 4,
      examYieldWeight: 2.0,
    },
    {
      title: 'Structural Induction',
      summary: 'Prove base leaves and constructor step for syntax trees.',
      sourceAssetId: slidesQ2.id,
      sourcePageStart: 6,
      sourcePageEnd: 8,
      examYieldWeight: 2.5,
    },
  ]);

  const sessQ2 = app.aristotleStore.sessions.createSession({
    courseId: courseQ2.id,
    mode: 'LectureLearning',
    linkedLectureIds: [lecQ2.id],
  });
  app.aristotleStore.concepts.recordMasteryCheck({
    conceptId: conSolid.id,
    sessionId: sessQ2.id,
    method: 'TeachBack',
    outcome: 'Pass',
    requestedState: 'Solid',
    evidenceNote: 'Derived modus ponens proof step cleanly from concrete example.',
    nowIso: '2026-11-15T10:00:00.000Z',
  });
  app.aristotleStore.concepts.logAhaMoment({
    courseId: courseQ2.id,
    conceptId: conSolid.id,
    sessionId: sessQ2.id,
    studentInsight: 'Implication elimination is just function application on proof terms.',
    triggerAnalogy: 'Calling a typed function f: P -> Q with an argument of type P',
  });

  const examQ2 = (
    await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${courseQ2.id}/exams`,
      payload: {
        kind: 'Midterm',
        title: 'Logic Midterm',
        examAt: '2026-11-26T13:30:00.000Z',
        durationMinutes: 90,
        allowedAids: 'ClosedBook',
        passThreshold: 5.0,
        lectureIds: [lecQ2.id],
      },
    })
  ).json();

  const attempt = app.aristotleStore.exams.startExamAttempt(examQ2.id, {
    provenance: 'Synthetic',
    mode: 'CoachedWalkthrough',
    durationLimitSec: 5400,
  });
  app.aristotleStore.exams.recordExamPostmortem(attempt.id, {
    scoreObtained: 62,
    scoreMax: 100,
    gradedItems: [
      {
        questionRef: 'Q2',
        pointsAwarded: 10,
        pointsPossible: 30,
        feedbackMd: 'Missing leaf base case.',
      },
    ],
    errorTags: [
      {
        questionRef: 'Q2',
        conceptId: conShaky.id,
        rootCause: 'ConceptGap',
        note: 'Missed atomic leaf base case in structural induction.',
      },
    ],
  });

  return {
    dir,
    app,
    q1,
    q2,
    courseQ1,
    courseQ2,
    conQ1,
    conSolid,
    conShaky,
    examQ1,
    examQ2,
    sessQ1,
  };
}

describe('Pre-Exam Cheat Sheet & Multi-Quartile Archive REST API (Task 4.3)', () => {
  it('POST /api/v1/exams/:id/cheatsheet writes printable Markdown atomically and returns 404 for unknown exams', async () => {
    const { app, examQ2 } = await createTask43ApiFixture();

    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/exams/${examQ2.id}/cheatsheet`,
      payload: { nowIso: '2026-11-20T12:00:00.000Z' },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.examId).toBe(examQ2.id);
    expect(body.filename).toBe('2IT60-Logic-Midterm-cheatsheet.md');
    expect(body.relativePath).toBe('exports/cheatsheets/2IT60-Logic-Midterm-cheatsheet.md');
    expect(fs.existsSync(body.filePath)).toBe(true);
    expect(fs.readFileSync(body.filePath, 'utf8')).toBe(body.markdown);
    expect(body.stats).toMatchObject({
      coveredConceptCount: 2,
      solidConceptCount: 1,
      examReadyConceptCount: 0,
      focusCheckCount: 1,
      ahaCount: 1,
      postMortemWarningCount: 1,
      slideCitationCount: 2,
    });
    expect(body.markdown).toContain('type: exam_cheatsheet');
    expect(body.markdown).toContain('Implication Elimination');
    expect(body.markdown).toContain('[2IT60-deduction.pdf, p.2–4]');
    expect(body.markdown).toContain('Calling a typed function f: P -> Q with an argument of type P');
    expect(body.markdown).toContain('Missed atomic leaf base case in structural induction.');
    expect(body.markdown).toContain('Last-Minute Focus Checks');
    expect(body.markdown).toContain('Structural Induction');

    const missingRes = await app.inject({
      method: 'POST',
      url: '/api/v1/exams/unknown-exam-id/cheatsheet',
      payload: {},
    });
    expect(missingRes.statusCode).toBe(404);
    expect(missingRes.json().error).toBe('ERR_EXAM_NOT_FOUND');

    // Empty body works and invalid nowIso returns 400 ERR_VALIDATION
    const emptyBodyRes = await app.inject({
      method: 'POST',
      url: `/api/v1/exams/${examQ2.id}/cheatsheet`,
    });
    expect(emptyBodyRes.statusCode).toBe(200);

    const badIsoRes = await app.inject({
      method: 'POST',
      url: `/api/v1/exams/${examQ2.id}/cheatsheet`,
      payload: { nowIso: 'not-a-valid-date-timestamp' },
    });
    expect(badIsoRes.statusCode).toBe(400);
    expect(badIsoRes.json().error).toBe('ERR_VALIDATION');
  });

  it('POST /api/v1/quartiles/:id/archive archives quartile + courses while preserving history, and exposes GET /api/v1/archive/quartiles & /search', async () => {
    const { app, q1, q2, courseQ1, courseQ2, conQ1, examQ1, sessQ1 } =
      await createTask43ApiFixture();

    // Archive Q1 via existing route
    const archiveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/quartiles/${q1.id}/archive`,
    });
    expect(archiveRes.statusCode).toBe(200);
    expect(archiveRes.json().status).toBe('Archived');

    // Default active courses & exams exclude archived Q1; includeArchived=true includes Q1 with archived=true
    const activeCourses = (await app.inject({ method: 'GET', url: '/api/v1/courses' })).json();
    expect(activeCourses.map((c: { id: string }) => c.id)).toEqual([courseQ2.id]);

    const allCourses = (
      await app.inject({ method: 'GET', url: '/api/v1/courses?includeArchived=true' })
    ).json();
    const archivedCourse = allCourses.find((c: { id: string }) => c.id === courseQ1.id);
    expect(archivedCourse?.archived).toBe(true);

    // Study history in Q1 remains intact
    expect(app.aristotleStore.concepts.getConcept(conQ1.id)?.masteryState).toBe('Solid');
    expect(app.aristotleStore.academic.getExam(examQ1.id)).not.toBeNull();
    expect(app.aristotleStore.sessions.getSession(sessQ1.id)).not.toBeNull();

    // Unknown quartile archive returns 404
    const badArchive = await app.inject({
      method: 'POST',
      url: '/api/v1/quartiles/missing-quartile/archive',
    });
    expect(badArchive.statusCode).toBe(404);
    expect(badArchive.json().error).toBe('ERR_QUARTILE_NOT_FOUND');

    // GET /api/v1/archive/quartiles
    const quartilesRes = await app.inject({
      method: 'GET',
      url: '/api/v1/archive/quartiles',
    });
    expect(quartilesRes.statusCode).toBe(200);
    const { quartiles } = quartilesRes.json();
    expect(quartiles).toHaveLength(2);
    expect(quartiles[0]).toMatchObject({
      quartileId: q1.id,
      academicYearLabel: '2026-2027',
      number: 1,
      status: 'Archived',
      courseCount: 1,
      conceptCount: 1,
      verifiedConceptCount: 1,
      ahaCount: 1,
      examCount: 1,
      sessionCount: 1,
      totalActiveMinutes: 30,
    });
    expect(quartiles[1]).toMatchObject({
      quartileId: q2.id,
      number: 2,
      status: 'Active',
    });

    // GET /api/v1/archive/search across quartiles + type filters + archivedOnly
    const crossSearch = await app.inject({
      method: 'GET',
      url: '/api/v1/archive/search?q=Recursion&archivedOnly=true',
    });
    expect(crossSearch.statusCode).toBe(200);
    const crossBody = crossSearch.json();
    expect(crossBody.totalCount).toBeGreaterThanOrEqual(2);
    expect(
      crossBody.hits.every(
        (h: { quartileStatus: string; archived: boolean }) =>
          h.quartileStatus === 'Archived' || h.archived
      )
    ).toBe(true);

    // Filter by comma-separated types=concept,aha
    const typedSearch = await app.inject({
      method: 'GET',
      url: `/api/v1/archive/search?quartileId=${q1.id}&types=concept,aha`,
    });
    expect(typedSearch.statusCode).toBe(200);
    const typedHits = typedSearch.json().hits;
    expect(typedHits).toHaveLength(2);
    expect(new Set(typedHits.map((h: { type: string }) => h.type))).toEqual(
      new Set(['concept', 'aha'])
    );

    // Escaped SQL LIKE wildcard search: '100%' and 'stack_frame' only match Q1, never Q2
    const pctRes = await app.inject({
      method: 'GET',
      url: '/api/v1/archive/search?q=100%25',
    });
    expect(pctRes.statusCode).toBe(200);
    expect(pctRes.json().hits.length).toBeGreaterThanOrEqual(2);
    expect(
      pctRes.json().hits.every((h: { courseId: string }) => h.courseId === courseQ1.id)
    ).toBe(true);

    const underRes = await app.inject({
      method: 'GET',
      url: '/api/v1/archive/search?q=stack_frame',
    });
    expect(underRes.statusCode).toBe(200);
    expect(underRes.json().hits.length).toBeGreaterThanOrEqual(2);
    expect(
      underRes.json().hits.every((h: { courseId: string }) => h.courseId === courseQ1.id)
    ).toBe(true);

    // Invalid types value rejected with 400 ERR_VALIDATION
    const invalidTypesRes = await app.inject({
      method: 'GET',
      url: '/api/v1/archive/search?types=invalid_kind',
    });
    expect(invalidTypesRes.statusCode).toBe(400);
    expect(invalidTypesRes.json().error).toBe('ERR_VALIDATION');

    // Empty q falls back to query param
    const fallbackQueryRes = await app.inject({
      method: 'GET',
      url: '/api/v1/archive/search?q=&query=Recursion',
    });
    expect(fallbackQueryRes.statusCode).toBe(200);
    expect(fallbackQueryRes.json().totalCount).toBeGreaterThanOrEqual(2);

    // Oversized q (>500 chars) and invalid limits rejected with 400 ERR_VALIDATION
    const oversizedQ = 'a'.repeat(501);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/v1/archive/search?q=${oversizedQ}`,
        })
      ).statusCode
    ).toBe(400);
    for (const badLimit of ['0', '201', 'abc']) {
      expect(
        (
          await app.inject({
            method: 'GET',
            url: `/api/v1/archive/search?limit=${badLimit}`,
          })
        ).statusCode
      ).toBe(400);
    }

    // PATCH /api/v1/quartiles/:id Archived -> Active and Active -> Archived syncs courses.archived
    const reactivateRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/quartiles/${q1.id}`,
      payload: { status: 'Active' },
    });
    expect(reactivateRes.statusCode).toBe(200);
    const activeAfterReactivate = (
      await app.inject({ method: 'GET', url: '/api/v1/courses' })
    ).json();
    expect(activeAfterReactivate.map((c: { id: string }) => c.id)).toContain(courseQ1.id);

    const archiveViaPatchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/quartiles/${q1.id}`,
      payload: { status: 'Archived' },
    });
    expect(archiveViaPatchRes.statusCode).toBe(200);
    const activeAfterPatchArchive = (
      await app.inject({ method: 'GET', url: '/api/v1/courses' })
    ).json();
    expect(activeAfterPatchArchive.map((c: { id: string }) => c.id)).toEqual([courseQ2.id]);
  });
});
