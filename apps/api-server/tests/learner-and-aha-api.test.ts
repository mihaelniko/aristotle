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

async function createLearnerAhaFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-learner-aha-'));
  const app = await buildApiServer({
    dataRoot: dir,
    runtimeAdapter: new MockRuntimeAdapter({ scriptedReplies: ['Great!'] }),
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
  const course1 = c1Res.json();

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
  const course2 = c2Res.json();

  const concept1Res = await app.inject({
    method: 'POST',
    url: `/api/v1/courses/${course1.id}/concepts`,
    payload: {
      title: 'Structural Induction',
      summary: 'Induction over recursively defined syntax trees',
    },
  });
  const concept1 = concept1Res.json();

  const concept1bRes = await app.inject({
    method: 'POST',
    url: `/api/v1/courses/${course1.id}/concepts`,
    payload: {
      title: 'Cantor Diagonalization',
      summary: 'Uncountability proof via diagonal construction',
    },
  });
  const concept1b = concept1bRes.json();

  const concept2Res = await app.inject({
    method: 'POST',
    url: `/api/v1/courses/${course2.id}/concepts`,
    payload: {
      title: 'Red-Black Tree Rotation',
      summary: 'Rebalancing binary search tree heights in O(1) rotations',
    },
  });
  const concept2 = concept2Res.json();

  return {
    dir,
    app,
    course1,
    course2,
    concept1,
    concept1b,
    concept2,
  };
}

describe('Learner Profile & Aha! Journal API (Task 3.2)', () => {
  it('reads and updates the singleton Learner Profile with case-insensitive deduplication and validation', async () => {
    const { app } = await createLearnerAhaFixture();

    const initialRes = await app.inject({
      method: 'GET',
      url: '/api/v1/learner-profile',
    });
    expect(initialRes.statusCode).toBe(200);
    const initial = initialRes.json();
    expect(initial.id).toBe(1);
    expect(initial.dailyGoalMin).toBe(15);
    expect(initial.idleTimeoutSec).toBe(300);

    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/learner-profile',
      payload: {
        effectivePatterns: [
          'Visual recursion trees before algebraic proofs',
          '  visual recursion trees before algebraic proofs  ',
          'Concrete counterexamples first',
        ],
        avoidPatterns: [
          'Long wall-of-text derivations',
          'LONG WALL-OF-TEXT DERIVATIONS',
        ],
        blindSpots: [
          {
            courseCode: '2IT60',
            domain: 'Induction',
            description: 'Forgets base case for empty string in structural induction',
          },
        ],
        pacingProfile: {
          preferredStepMinutes: 10,
          comfortableSessionMinutes: 50,
          warmupConcepts: 3,
        },
        dailyGoalMin: 25,
        idleTimeoutSec: 420,
        quietHours: {
          enabled: true,
          start: '23:00',
          end: '07:45',
        },
        notificationPrefs: {
          enabled: true,
          deadlineLeadHours: 36,
          inactivityDays: 2,
        },
      },
    });
    expect(patchRes.statusCode).toBe(200);
    const updated = patchRes.json();
    expect(updated.effectivePatterns).toEqual([
      'Visual recursion trees before algebraic proofs',
      'Concrete counterexamples first',
    ]);
    expect(updated.avoidPatterns).toEqual(['Long wall-of-text derivations']);
    expect(updated.blindSpots).toHaveLength(1);
    expect(updated.blindSpots[0]).toMatchObject({
      courseCode: '2IT60',
      domain: 'Induction',
      description: 'Forgets base case for empty string in structural induction',
    });
    expect(typeof updated.blindSpots[0].observedAt).toBe('string');
    expect(updated.pacingProfile).toEqual({
      preferredStepMinutes: 10,
      comfortableSessionMinutes: 50,
      warmupConcepts: 3,
    });
    expect(updated.dailyGoalMin).toBe(25);
    expect(updated.idleTimeoutSec).toBe(420);
    expect(updated.quietHours).toEqual({ enabled: true, start: '23:00', end: '07:45' });
    expect(updated.notificationPrefs).toEqual({
      enabled: true,
      deadlineLeadHours: 36,
      inactivityDays: 2,
    });

    // Rejects invalid bounds & malformed HH:MM
    const invalidGoalRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/learner-profile',
      payload: { dailyGoalMin: 3 },
    });
    expect(invalidGoalRes.statusCode).toBe(400);

    const invalidIdleRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/learner-profile',
      payload: { idleTimeoutSec: 30 },
    });
    expect(invalidIdleRes.statusCode).toBe(400);

    const invalidQuietRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/learner-profile',
      payload: { quietHours: { start: '25:99' } },
    });
    expect(invalidQuietRes.statusCode).toBe(400);
  });

  it('supports Aha! CRUD with immediate Markdown mirror sync on create, update, and delete', async () => {
    const { dir, app, course1, concept1, concept1b } = await createLearnerAhaFixture();

    // 1. Create Aha! entry -> writes Markdown mirror
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/aha',
      payload: {
        courseId: course1.id,
        conceptId: concept1.id,
        studentInsight: 'Base cases are the leaves of the syntax tree, not just n = 0.',
        triggerAnalogy: 'Evaluating an AST bottom-up from leaf literals',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json();
    expect(created.courseId).toBe(course1.id);
    expect(created.courseCode).toBe('2IT60');
    expect(created.courseName).toBe('Logic and Set Theory');
    expect(created.conceptId).toBe(concept1.id);
    expect(created.conceptTitle).toBe('Structural Induction');
    expect(created.exportPath).toBe(path.join(dir, 'exports', 'aha', '2IT60-aha-journal.md'));
    expect(created.markdownExportRef).toBe(created.exportPath);
    expect(fs.existsSync(created.exportPath)).toBe(true);

    const mdAfterCreate = fs.readFileSync(created.exportPath, 'utf8');
    expect(mdAfterCreate).toContain('Structural Induction');
    expect(mdAfterCreate).toContain('Base cases are the leaves of the syntax tree');
    expect(mdAfterCreate).toContain('Evaluating an AST bottom-up from leaf literals');

    // 2. Patch Aha! entry -> updates DB and Markdown mirror
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/aha/${created.id}`,
      payload: {
        conceptId: concept1b.id,
        studentInsight: 'Flipping the diagonal bit guarantees a row not in any enumeration.',
        triggerAnalogy: 'Constructing a rebel playlist differing from song k of list k',
      },
    });
    expect(patchRes.statusCode).toBe(200);
    const updated = patchRes.json();
    expect(updated.conceptId).toBe(concept1b.id);
    expect(updated.conceptTitle).toBe('Cantor Diagonalization');
    expect(updated.studentInsight).toContain('Flipping the diagonal bit');
    expect(updated.exportPath).toBe(created.exportPath);

    const mdAfterUpdate = fs.readFileSync(created.exportPath, 'utf8');
    expect(mdAfterUpdate).toContain('Cantor Diagonalization');
    expect(mdAfterUpdate).toContain('Flipping the diagonal bit');
    expect(mdAfterUpdate).not.toContain('Base cases are the leaves of the syntax tree');

    // Empty patch is rejected with 400
    const emptyPatchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/aha/${created.id}`,
      payload: {},
    });
    expect(emptyPatchRes.statusCode).toBe(400);

    // 3. Delete Aha! entry -> removes from DB and updates Markdown mirror
    const deleteRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/aha/${created.id}`,
    });
    expect(deleteRes.statusCode).toBe(200);
    const deleted = deleteRes.json();
    expect(deleted).toEqual({
      deleted: true,
      exportPath: created.exportPath,
    });

    const mdAfterDelete = fs.readFileSync(created.exportPath, 'utf8');
    expect(mdAfterDelete).not.toContain('Flipping the diagonal bit');
    expect(mdAfterDelete).toContain('_No Aha! moments recorded yet._');

    // Deleting missing entry returns 404 ERR_AHA_NOT_FOUND
    const missingDeleteRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/aha/${created.id}`,
    });
    expect(missingDeleteRes.statusCode).toBe(404);
    expect(missingDeleteRes.json().error).toBe('ERR_AHA_NOT_FOUND');

    // Patching missing entry returns 404 ERR_AHA_NOT_FOUND
    const missingPatchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/aha/${created.id}`,
      payload: { studentInsight: 'Updated insight text here' },
    });
    expect(missingPatchRes.statusCode).toBe(404);
    expect(missingPatchRes.json().error).toBe('ERR_AHA_NOT_FOUND');
  });

  it('rejects cross-course concept links (403) and missing course/concept references (404)', async () => {
    const { app, course1, concept1, concept2 } = await createLearnerAhaFixture();

    // Missing course
    const missingCourseRes = await app.inject({
      method: 'POST',
      url: '/api/v1/aha',
      payload: {
        courseId: 'non-existent-course',
        studentInsight: 'This course does not exist in SQLite.',
        triggerAnalogy: 'Missing course check',
      },
    });
    expect(missingCourseRes.statusCode).toBe(404);
    expect(missingCourseRes.json().error).toBe('ERR_COURSE_NOT_FOUND');

    // Cross-course concept on create
    const crossCreateRes = await app.inject({
      method: 'POST',
      url: '/api/v1/aha',
      payload: {
        courseId: course1.id,
        conceptId: concept2.id,
        studentInsight: 'Attempting to link a 2IL50 concept to a 2IT60 Aha entry.',
        triggerAnalogy: 'Cross-course isolation check',
      },
    });
    expect(crossCreateRes.statusCode).toBe(403);
    expect(crossCreateRes.json().error).toBe('ERR_CROSS_COURSE_DENIED');

    // Valid create, then cross-course concept on PATCH
    const validRes = await app.inject({
      method: 'POST',
      url: '/api/v1/aha',
      payload: {
        courseId: course1.id,
        conceptId: concept1.id,
        studentInsight: 'Valid insight linked to course 1 concept.',
        triggerAnalogy: 'Valid trigger analogy',
      },
    });
    expect(validRes.statusCode).toBe(201);
    const entry = validRes.json();

    const crossPatchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/aha/${entry.id}`,
      payload: { conceptId: concept2.id },
    });
    expect(crossPatchRes.statusCode).toBe(403);
    expect(crossPatchRes.json().error).toBe('ERR_CROSS_COURSE_DENIED');

    const missingConceptPatchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/aha/${entry.id}`,
      payload: { conceptId: 'missing-concept-id' },
    });
    expect(missingConceptPatchRes.statusCode).toBe(404);
    expect(missingConceptPatchRes.json().error).toBe('ERR_CONCEPT_NOT_FOUND');
  });

  it('supports full-text search across insight, analogy, concept title, and course code/name, plus wildcard escaping and export endpoint', async () => {
    const { dir, app, course1, course2, concept1, concept2 } = await createLearnerAhaFixture();

    await app.inject({
      method: 'POST',
      url: '/api/v1/aha',
      payload: {
        courseId: course1.id,
        conceptId: concept1.id,
        studentInsight: '100% of inductive steps preserve the invariant across subtrees.',
        triggerAnalogy: 'Dominoes branching on a tree',
      },
    });

    await app.inject({
      method: 'POST',
      url: '/api/v1/aha',
      payload: {
        courseId: course2.id,
        conceptId: concept2.id,
        studentInsight: 'Left rotation lifts the right child while keeping inorder traversal identical.',
        triggerAnalogy: 'Hinge swinging a mobile sculpture without reordering beads',
      },
    });

    // List all
    const allRes = await app.inject({ method: 'GET', url: '/api/v1/aha' });
    expect(allRes.statusCode).toBe(200);
    expect(allRes.json().totalCount).toBe(2);
    expect(allRes.json().entries).toHaveLength(2);

    // Search by analogy using `q`
    const analogyRes = await app.inject({
      method: 'GET',
      url: '/api/v1/aha?q=sculpture',
    });
    expect(analogyRes.statusCode).toBe(200);
    expect(analogyRes.json().entries).toHaveLength(1);
    expect(analogyRes.json().entries[0].courseCode).toBe('2IL50');

    // Search by concept title using `query` alias
    const conceptRes = await app.inject({
      method: 'GET',
      url: '/api/v1/aha?query=Structural',
    });
    expect(conceptRes.statusCode).toBe(200);
    expect(conceptRes.json().entries).toHaveLength(1);
    expect(conceptRes.json().entries[0].courseCode).toBe('2IT60');

    // Search by course code + course filter
    const codeRes = await app.inject({
      method: 'GET',
      url: `/api/v1/aha?q=2IL50&courseId=${course2.id}`,
    });
    expect(codeRes.statusCode).toBe(200);
    expect(codeRes.json().entries).toHaveLength(1);

    // Literal '%' wildcard must NOT match everything
    const pctRes = await app.inject({
      method: 'GET',
      url: `/api/v1/aha?q=${encodeURIComponent('100%')}`,
    });
    expect(pctRes.statusCode).toBe(200);
    expect(pctRes.json().entries).toHaveLength(1);
    expect(pctRes.json().entries[0].courseCode).toBe('2IT60');

    const unmatchedPctRes = await app.inject({
      method: 'GET',
      url: `/api/v1/aha?q=${encodeURIComponent('99%')}`,
    });
    expect(unmatchedPctRes.statusCode).toBe(200);
    expect(unmatchedPctRes.json().entries).toHaveLength(0);

    // POST /api/v1/aha/export for all courses with Aha! entries
    const exportAllRes = await app.inject({
      method: 'POST',
      url: '/api/v1/aha/export',
      payload: {},
    });
    expect(exportAllRes.statusCode).toBe(200);
    const exportedPaths: string[] = exportAllRes.json().exportedPaths;
    expect(exportedPaths).toHaveLength(2);
    expect(exportedPaths).toContain(path.join(dir, 'exports', 'aha', '2IT60-aha-journal.md'));
    expect(exportedPaths).toContain(path.join(dir, 'exports', 'aha', '2IL50-aha-journal.md'));

    // POST /api/v1/aha/export for single course
    const exportOneRes = await app.inject({
      method: 'POST',
      url: '/api/v1/aha/export',
      payload: { courseId: course1.id },
    });
    expect(exportOneRes.statusCode).toBe(200);
    expect(exportOneRes.json().exportedPaths).toEqual([
      path.join(dir, 'exports', 'aha', '2IT60-aha-journal.md'),
    ]);
  });
});
