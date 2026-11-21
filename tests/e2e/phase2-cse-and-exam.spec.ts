import { expect, test } from '@playwright/test';

test('Phase 2 E2E: Whiteboard snapshot, Bubblewrap Code sandbox, Synthetic Mock provenance, ClosedBook Timed Simulation & Post-Mortem ConceptGap downgrade', async ({
  page,
  request,
}) => {
  // 1. Seed quartile (Q3 so it never collides with Phase 1's Q2), course (2IT60), lecture, and upload sample PDF slides
  const qRes = await request.post('/api/v1/quartiles', {
    data: {
      academicYearLabel: '2026-2027',
      number: 3,
      startDate: '2027-02-01',
      endDate: '2027-04-18',
      examStartDate: '2027-04-05',
      examEndDate: '2027-04-18',
      status: 'Active',
    },
  });
  expect(qRes.ok()).toBe(true);
  const quartile = (await qRes.json()) as { id: string };

  const cRes = await request.post('/api/v1/courses', {
    data: {
      quartileId: quartile.id,
      code: '2IT60',
      name: 'Logic & Set Theory',
      ects: 5,
      archetype: 'MathTheory',
      defaultCodeLanguage: 'python',
    },
  });
  expect(cRes.ok()).toBe(true);
  const course = (await cRes.json()) as { id: string; code: string };

  const lRes = await request.post(`/api/v1/courses/${course.id}/lectures`, {
    data: {
      weekNumber: 2,
      title: 'Structural Induction',
      status: 'Attended',
    },
  });
  expect(lRes.ok()).toBe(true);
  const lecture = (await lRes.json()) as { id: string };

  // Upload real PDF slides via UI on CourseDetailPage
  await page.goto(`/courses/${course.id}`);
  await page.setInputFiles('input[type="file"]', 'tests/e2e/fixtures/sample-lecture.pdf');
  await expect(page.getByText('sample-lecture.pdf')).toBeVisible();

  // Launch LectureLearning Study Desk session
  await page.getByRole('button', { name: /Start Lecture Session/i }).click();
  await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]+/);
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  const lectureSessionId = page.url().split('/').pop()!;

  // Seed a verified Solid concept ("Structural Induction") in SQLite linked to this lecture & session
  const conceptRes = await request.post(
    `/api/v1/__test/lectures/${lecture.id}/seed-concept`,
    {
      data: {
        title: 'Structural Induction',
        summary: 'Proving properties on binary trees via base case and inductive step.',
        sessionId: lectureSessionId,
        promoteToSolid: true,
      },
    }
  );
  expect(conceptRes.ok()).toBe(true);
  const seededConcept = (await conceptRes.json()) as {
    id: string;
    title: string;
    masteryState: string;
  };
  expect(seededConcept.masteryState).toBe('Solid');

  // Create a ClosedBook Midterm Exam inside its ramp-up window (4 days from now, 7d lead)
  const examDateIso = new Date(Date.now() + 4 * 24 * 60 * 60 * 1000).toISOString();
  const examRes = await request.post(`/api/v1/courses/${course.id}/exams`, {
    data: {
      kind: 'Midterm',
      title: '2IT60 ClosedBook Midterm',
      examAt: examDateIso,
      durationMinutes: 60,
      allowedAids: 'ClosedBook',
      passThreshold: 5.0,
      rampUpLeadDays: 7,
      lectureIds: [lecture.id],
      conceptIds: [seededConcept.id],
    },
  });
  expect(examRes.ok()).toBe(true);
  const exam = (await examRes.json()) as { id: string; title: string };

  // 2. Whiteboard tab: set title, save & attach sketch -> send turn -> verify SQLite + PNG persistence
  await page.getByRole('tab', { name: 'Whiteboard' }).click();
  const titleInput = page.getByLabel('Sketch title');
  await expect(titleInput).toBeVisible();
  await titleInput.fill('Induction Tree Sketch');

  await page.getByRole('button', { name: /Show Aristotle My Sketch/i }).click();
  await expect(page.getByText(/Whiteboard: Induction Tree Sketch/i)).toBeVisible();

  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(
    page.getByText('Please critique my attached whiteboard sketch.', { exact: true })
  ).toBeVisible();

  // Verify whiteboard snapshot persisted both scene JSON and real PNG bytes
  const wbListRes = await request.get(`/api/v1/sessions/${lectureSessionId}/whiteboard/snapshots`);
  expect(wbListRes.ok()).toBe(true);
  const wbList = (await wbListRes.json()) as {
    snapshots: Array<{ id: string; title: string; pngUrl: string }>;
    latest: { id: string; scene: { elements: unknown[] } } | null;
  };
  expect(wbList.snapshots.length).toBeGreaterThanOrEqual(1);
  expect(wbList.snapshots[0]?.title).toBe('Induction Tree Sketch');
  expect(wbList.latest?.scene).toBeTruthy();

  const wbPngRes = await request.get(wbList.snapshots[0]!.pngUrl);
  expect(wbPngRes.ok()).toBe(true);
  const pngBytes = await wbPngRes.body();
  // PNG magic header: 0x89 0x50 0x4E 0x47
  expect(pngBytes[0]).toBe(0x89);
  expect(pngBytes[1]).toBe(0x50);
  expect(pngBytes[2]).toBe(0x4e);
  expect(pngBytes[3]).toBe(0x47);

  // 3. Code tab: run Python in real Bubblewrap sandbox + verify stdout, then run error + Ask Aristotle About Error
  await page.getByRole('tab', { name: 'Code' }).click();
  await expect(page.getByTestId('codemirror-editor-host')).toBeVisible();
  await expect(page.getByText('Sandbox Ready')).toBeVisible();

  // Replace CodeMirror contents cleanly via select-all + type
  const cmContent = page.locator('[data-testid="codemirror-editor-host"] .cm-content');
  await cmContent.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('print("ARISTOTLE_SANDBOX_OK")');

  await page.getByRole('button', { name: /Run Code/i }).click();
  await expect(page.getByText('Exit 0')).toBeVisible();
  await expect(page.locator('pre', { hasText: 'ARISTOTLE_SANDBOX_OK' })).toBeVisible();

  // Now run intentional Python error and attach to Aristotle
  await cmContent.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('raise ValueError("ARISTOTLE_SANDBOX_ERR")');

  await page.getByRole('button', { name: /Run Code/i }).click();
  await expect(page.getByText('Exit 1')).toBeVisible();
  await expect(page.locator('pre', { hasText: /ValueError: ARISTOTLE_SANDBOX_ERR/ })).toBeVisible();

  const askErrorBtn = page.getByRole('button', { name: /Ask Aristotle About Error/i });
  await expect(askErrorBtn).toBeVisible();
  await askErrorBtn.click();
  await expect(page.getByText(/Code: main\.py \(exit 1\)/i)).toBeVisible();

  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText(/I ran `main\.py` and got this error/i).first()).toBeVisible();

  // 4. Navigate to Exams Hub (/exams) -> open ClosedBook Midterm -> Generate Synthetic Mock -> Start Timed Simulation
  await page.getByRole('link', { name: 'Exams', exact: true }).click();
  await expect(page).toHaveURL(/\/exams$/);
  const midtermCard = page.locator('article', { hasText: '2IT60 ClosedBook Midterm' });
  await expect(midtermCard).toBeVisible();
  await expect(midtermCard.getByText(/Ramp-Up Track Active/i)).toBeVisible();

  await midtermCard.getByRole('link', { name: /Open Exam Hub/i }).click();
  await expect(page).toHaveURL(new RegExp(`/exams/${exam.id}$`));

  await page.getByRole('button', { name: /Generate Synthetic Mock/i }).click();
  const syntheticBadge = page.locator('[data-provenance="Synthetic"]').first();
  await expect(syntheticBadge).toBeVisible();
  await expect(syntheticBadge).toContainText(/Synthetic Practice/i);

  await page.getByRole('button', { name: /Start Timed Simulation/i }).click();
  await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]+/);
  const timedSessionId = page.url().split('/').pop()!;

  // 5. Verify TimedExamBanner + Exam Paper default tab + ClosedBook slide lock + pre-submit post-mortem lock (HTTP 409 ERR_EXAM_NOT_SUBMITTED)
  await expect(page.getByTestId('timed-exam-banner')).toBeVisible();
  await expect(page.getByTestId('timed-exam-countdown')).toBeVisible();
  await expect(
    page.getByText(/Closed Book — Slides & hints locked until submission/i)
  ).toBeVisible();
  await expect(page.getByTestId('exam-paper-panel')).toBeVisible();
  await page.getByRole('tab', { name: 'PDF Slides' }).click();
  await expect(page.getByTestId('proctor-slides-locked')).toBeVisible();
  await expect(page.getByText('sample-lecture.pdf')).toHaveCount(0);

  // Confirm backend rejects post-mortem before submission
  const timedSessionRes = await request.get(`/api/v1/sessions/${timedSessionId}`);
  expect(timedSessionRes.ok()).toBe(true);
  const timedSession = (await timedSessionRes.json()) as { linkedAttemptId: string };
  expect(timedSession.linkedAttemptId).toBeTruthy();

  const lockedPmRes = await request.post(
    `/api/v1/exam-attempts/${timedSession.linkedAttemptId}/postmortem`,
    {
      data: {
        scoreObtained: 50,
        scoreMax: 100,
        gradedItems: [
          { questionRef: 'Q1', pointsAwarded: 50, pointsPossible: 100, feedbackMd: 'Early' },
        ],
        errorTags: [],
      },
    }
  );
  expect(lockedPmRes.status()).toBe(409);
  const lockedPmBody = (await lockedPmRes.json()) as { error: string };
  expect(lockedPmBody.error).toBe('ERR_EXAM_NOT_SUBMITTED');

  // 6. Submit Exam -> verify banner unlocks, slides unlock, and PostMortemPanel appears
  await page.getByRole('button', { name: /Submit Exam & Unlock Grading/i }).click();
  await expect(
    page.getByText(/Exam Submitted — Grading & Error Post-Mortem Unlocked/i)
  ).toBeVisible();
  await expect(page.getByTestId('proctor-slides-locked')).toHaveCount(0);
  await expect(page.getByTestId('postmortem-panel')).toBeVisible();

  // 7. Record Error Post-Mortem tagging "Structural Induction" with ConceptGap -> verify downgrade Solid -> Shaky in SQLite
  await page.getByLabel(/Root cause 1/i).selectOption('ConceptGap');
  await page.getByLabel(/Linked concept 1/i).selectOption(seededConcept.id);
  await page
    .getByLabel(/What happened 1/i)
    .fill('Forgot the empty-tree base case in structural induction proof');

  await page.getByRole('button', { name: /Save Error Post-Mortem/i }).click();
  await expect(
    page.getByText(/Concepts downgraded to Shaky for targeted review/i)
  ).toBeVisible();

  // Verify directly in SQLite via REST API that the previously Solid concept is now Shaky
  const conceptsAfterRes = await request.get(`/api/v1/courses/${course.id}/concepts`);
  expect(conceptsAfterRes.ok()).toBe(true);
  const conceptsAfter = (await conceptsAfterRes.json()) as {
    nodes: Array<{ id: string; title: string; masteryState: string }>;
  };
  const updatedConcept = conceptsAfter.nodes.find((c) => c.id === seededConcept.id);
  expect(updatedConcept).toBeDefined();
  expect(updatedConcept?.masteryState).toBe('Shaky');
});
