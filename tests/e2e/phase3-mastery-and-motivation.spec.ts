import fs from 'node:fs';
import { expect, test } from '@playwright/test';

test('Phase 3 E2E: Skill Tree Inspector + Study Launch, Learner Profile & Aha! Markdown Mirror, 4-Day Absence Calm Triage, Weekly Quests & 15-Min Win', async ({
  page,
  request,
}) => {
  // 1. Seed Q4 & course 2IL50 (Data Structures) so it never collides with Phase 1 (Q2) or Phase 2 (Q3)
  const qRes = await request.post('/api/v1/quartiles', {
    data: {
      academicYearLabel: '2026-2027',
      number: 4,
      startDate: '2027-04-19',
      endDate: '2027-07-04',
      examStartDate: '2027-06-21',
      examEndDate: '2027-07-04',
      status: 'Active',
    },
  });
  expect(qRes.ok()).toBe(true);
  const quartile = (await qRes.json()) as { id: string };

  const cRes = await request.post('/api/v1/courses', {
    data: {
      quartileId: quartile.id,
      code: '2IL50',
      name: 'Data Structures',
      ects: 5,
      archetype: 'Hybrid',
      defaultCodeLanguage: 'python',
    },
  });
  expect(cRes.ok()).toBe(true);
  const course = (await cRes.json()) as { id: string; code: string };

  // Seed 2 lectures (Week 1 & Week 2)
  const lec1Res = await request.post(`/api/v1/courses/${course.id}/lectures`, {
    data: { weekNumber: 1, title: 'Asymptotic Growth & Recurrences', status: 'Attended' },
  });
  expect(lec1Res.ok()).toBe(true);
  const lec1 = (await lec1Res.json()) as { id: string };

  const lec2Res = await request.post(`/api/v1/courses/${course.id}/lectures`, {
    data: { weekNumber: 2, title: 'Divide & Conquer with Master Theorem', status: 'Attended' },
  });
  expect(lec2Res.ok()).toBe(true);
  const lec2 = (await lec2Res.json()) as { id: string };

  // Create a helper study session so we can verify Asymptotic Notation to Solid
  const setupSessionRes = await request.post('/api/v1/sessions', {
    data: { courseId: course.id, mode: 'LectureLearning', linkedLectureIds: [lec1.id] },
  });
  expect(setupSessionRes.ok()).toBe(true);
  const setupSession = (await setupSessionRes.json()) as { id: string };

  // Seed Concept 1: Asymptotic Notation (Solid, past next_review_at for decay halo + slide citation p.2-4)
  const pastReviewIso = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
  const concept1Res = await request.post(`/api/v1/__test/lectures/${lec1.id}/seed-concept`, {
    data: {
      title: 'Asymptotic Notation',
      summary: 'Comparing Big-O, Omega, and Theta growth bounds rigorously.',
      sourcePageStart: 2,
      sourcePageEnd: 4,
      examYieldWeight: 1.8,
      sessionId: setupSession.id,
      promoteToSolid: true,
      nextReviewAt: pastReviewIso,
    },
  });
  expect(concept1Res.ok()).toBe(true);
  const concept1 = (await concept1Res.json()) as { id: string; masteryState: string };
  expect(concept1.masteryState).toBe('Solid');

  // Seed Concept 2: Master Theorem (Untouched) linked as dependent on Asymptotic Notation
  const concept2Res = await request.post(`/api/v1/courses/${course.id}/concepts`, {
    data: {
      lectureId: lec2.id,
      title: 'Master Theorem',
      summary: 'Solving T(n) = aT(n/b) + f(n) recurrences by comparing leaf vs root work.',
      sourcePageStart: 5,
      sourcePageEnd: 8,
      examYieldWeight: 2.0,
      prerequisiteIds: [concept1.id],
    },
  });
  expect(concept2Res.ok()).toBe(true);
  const concept2 = (await concept2Res.json()) as { id: string };

  // Seed an initial Aha! entry linked to Asymptotic Notation so ConceptInspectorDrawer shows it
  const linkedAhaRes = await request.post('/api/v1/aha', {
    data: {
      courseId: course.id,
      conceptId: concept1.id,
      studentInsight: 'Theta bounds sandwich a function from both above and below for large n.',
      triggerAnalogy: 'Two rails keeping a train locked inside a corridor',
    },
  });
  expect(linkedAhaRes.ok()).toBe(true);

  // Seed an upcoming exam for 2IL50 so Exam-Readiness Meter renders cleanly on Dashboard
  const upcomingExamIso = new Date(Date.now() + 6 * 24 * 60 * 60 * 1000).toISOString();
  const examRes = await request.post(`/api/v1/courses/${course.id}/exams`, {
    data: {
      kind: 'Final',
      title: '2IL50 Final Exam',
      examAt: upcomingExamIso,
      durationMinutes: 180,
      allowedAids: 'ClosedBook',
      passThreshold: 5.0,
      rampUpLeadDays: 14,
      conceptIds: [concept1.id, concept2.id],
    },
  });
  expect(examRes.ok()).toBe(true);

  // ── 2. Skill Tree + Inspector Drawer + One-Click Study Launch ─────────────
  await page.goto(`/courses/${course.id}`);
  await page.getByRole('button', { name: /Skill Tree/i }).click();

  const node1 = page.locator(`[data-concept-id="${concept1.id}"]`);
  const node2 = page.locator(`[data-concept-id="${concept2.id}"]`);
  await expect(node1).toBeVisible();
  await expect(node2).toBeVisible();
  await expect(node1).toHaveAttribute('data-mastery-state', 'Solid');
  await expect(node1).toHaveAttribute('data-needs-refresh', 'true');
  await expect(node1.getByText('Needs Refresh')).toBeVisible();
  await expect(node2).toHaveAttribute('data-mastery-state', 'Untouched');

  // Click Asymptotic Notation node to open ConceptInspectorDrawer
  await node1.click();
  const inspector = page.getByRole('complementary', { name: /Concept Inspector/i });
  await expect(inspector).toBeVisible();
  await expect(inspector.getByText('Asymptotic Notation')).toBeVisible();
  await expect(inspector.getByText(/Pages p\.2–4/i)).toBeVisible();
  await expect(inspector.getByText(/TeachBack/i)).toBeVisible();
  await expect(
    inspector.getByText(/Theta bounds sandwich a function from both above and below/i)
  ).toBeVisible();

  // One-click "Study / Refresh This Node" launches a session with concept1 in the agenda
  await inspector.getByTestId('study-refresh-node-btn').click();
  await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]+/);
  const refreshedSessionId = page.url().split('/').pop()!;
  const refreshedSessionRes = await request.get(`/api/v1/sessions/${refreshedSessionId}`);
  expect(refreshedSessionRes.ok()).toBe(true);
  const refreshedSession = (await refreshedSessionRes.json()) as {
    agenda: Array<{ conceptId: string; title: string }>;
  };
  expect(refreshedSession.agenda.some((item) => item.conceptId === concept1.id)).toBe(true);

  // ── 3. Personal Learner Model (/profile) Persistence ──────────────────────
  await page.goto('/profile');
  const patternText = 'Draw recursion trees before Master Theorem';
  await page.getByLabel('New effective explanation pattern').fill(patternText);
  await page.getByRole('button', { name: /Add Effective Pattern/i }).click();
  await expect(page.getByText(patternText)).toBeVisible();

  // Reload and assert SQLite persistence
  await page.reload();
  await expect(page.getByText(patternText)).toBeVisible();

  // ── 4. Aha! Journal (/aha) Search + Markdown Mirror Verification ──────────
  await page.goto('/aha');
  await page.getByRole('button', { name: /Log New Aha!/i }).click();
  await page.getByLabel('Course', { exact: true }).selectOption(course.id);

  const uniqueToken = 'RecurrenceCascadeToken947';
  const insightText = `${uniqueToken}: Master Theorem compares root work against leaf proliferation across recursion levels.`;
  const analogyText = 'Weighing a chandelier top-heavy vs bottom-heavy';
  await page.getByLabel(/What clicked/i).fill(insightText);
  await page.getByLabel(/Analogy \/ trigger/i).fill(analogyText);
  await page.getByRole('button', { name: /Save Aha! Moment/i }).click();

  // Search for unique keyword and verify filtered match appears
  await page.getByLabel('Search Aha! Journal').fill(uniqueToken);
  await expect(page.getByText(insightText)).toBeVisible();

  // Verify via GET /api/v1/aha that markdownExportRef exists on disk and contains the breakthrough text
  const ahaListRes = await request.get(`/api/v1/aha?q=${encodeURIComponent(uniqueToken)}`);
  expect(ahaListRes.ok()).toBe(true);
  const ahaList = (await ahaListRes.json()) as {
    entries: Array<{ studentInsight: string; markdownExportRef: string | null }>;
  };
  const matchingAha = ahaList.entries.find((e) => e.studentInsight.includes(uniqueToken));
  expect(matchingAha).toBeDefined();
  expect(matchingAha?.markdownExportRef).toBeTruthy();
  const exportPath = matchingAha!.markdownExportRef!;
  expect(fs.existsSync(exportPath)).toBe(true);
  const exportedMarkdown = fs.readFileSync(exportPath, 'utf8');
  expect(exportedMarkdown).toContain(uniqueToken);

  // ── 5. 4-Day Absence -> Calm Catch-Up Triage + Dashboard Widgets + 15-Min Win ─
  const seedAbsenceRes = await request.post('/api/v1/__test/streak/seed-absence', {
    data: {
      daysAgo: 4,
      priorStreakCount: 5,
      priorFreezeTokens: 1,
    },
  });
  expect(seedAbsenceRes.ok()).toBe(true);

  const catchUpSpecs = [
    {
      kind: 'MissedLecture',
      triageTier: 'Critical',
      estMinutes: 25,
      description: 'Review Week 2 Master Theorem recurrence cases',
    },
    {
      kind: 'DeferredAssignment',
      triageTier: 'Important',
      estMinutes: 20,
      description: 'Complete 2IL50 Problem Set 2 Q3',
    },
    {
      kind: 'UnfinishedSlides',
      triageTier: 'Skippable',
      estMinutes: 15,
      description: 'Optional historical note on Akra-Bazzi generalization',
    },
  ] as const;

  for (const item of catchUpSpecs) {
    const cuRes = await request.post('/api/v1/catchup', {
      data: { courseId: course.id, ...item },
    });
    expect(cuRes.ok()).toBe(true);
  }

  // Navigate to Dashboard (/)
  await page.goto('/');

  // Calm Catch-Up Triage modal MUST auto-open
  const triageDialog = page.getByRole('dialog', { name: /Catch-Up Triage/i });
  await expect(triageDialog).toBeVisible();
  await expect(triageDialog.getByText(/Welcome back/i)).toBeVisible();
  await expect(
    triageDialog.getByText('Review Week 2 Master Theorem recurrence cases')
  ).toBeVisible();
  await expect(triageDialog.getByText('Complete 2IL50 Problem Set 2 Q3')).toBeVisible();
  await expect(
    triageDialog.getByText('Optional historical note on Akra-Bazzi generalization')
  ).toBeVisible();

  // Dismiss/skip the Skippable item without guilt
  const skippableRow = triageDialog.locator('li', {
    hasText: 'Optional historical note on Akra-Bazzi generalization',
  });
  await skippableRow.getByRole('button', { name: /Skip without guilt/i }).click();
  await expect(
    triageDialog.getByText('Optional historical note on Akra-Bazzi generalization')
  ).toHaveCount(0);

  // Close triage modal
  await triageDialog.getByRole('button', { name: /Close for now/i }).click();
  await expect(triageDialog).toHaveCount(0);

  // Verify Streak & Freeze Shield, Exam-Readiness Meter, and Weekly Quests Card are all visible
  await expect(
    page.getByRole('region', { name: /Consistency Streak & 15-Min Minimum Viable Win/i })
  ).toBeVisible();
  await expect(page.getByText(/2IL50 Final Exam/i).first()).toBeVisible();

  const questsCard = page.getByTestId('weekly-quests-card');
  await expect(questsCard).toBeVisible();
  await expect(questsCard.getByText(/Weekly Quests & Mastery XP/i)).toBeVisible();
  // Verify non-zero verified XP (Solid concept + Aha! entries from our journey)
  const xpText = await questsCard.getByText(/\d+\s+XP/).first().textContent();
  const xpMatch = /(\d+)\s+XP/.exec(xpText ?? '');
  expect(Number(xpMatch?.[1] ?? 0)).toBeGreaterThan(0);

  // Click "15-Min Minimum Viable Win" -> lands in /sessions/:id with mode=LowEnergyWin & stage=CoreWork
  await page.getByTestId('min-viable-win-btn').click();
  await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]+/);
  const winSessionId = page.url().split('/').pop()!;

  const winSessionRes = await request.get(`/api/v1/sessions/${winSessionId}`);
  expect(winSessionRes.ok()).toBe(true);
  const winSession = (await winSessionRes.json()) as { mode: string; stage: string };
  expect(winSession.mode).toBe('LowEnergyWin');
  expect(winSession.stage).toBe('CoreWork');
});
