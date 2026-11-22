import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { MockRuntimeAdapter } from '../../packages/agent-runtime/src/mock-adapter.js';
import { buildApiServer } from '../../apps/api-server/src/app.js';
import { hashAccessPin } from '../../apps/api-server/src/plugins/local-access-auth.js';

test('Phase 4 E2E: TU/e .ics Diff-Preview Sync & Manual-Override Safety, FSRS Retention & Decay Halos, Pre-Exam Cheat Sheet, Multi-Quartile Archive Search, and Opt-In LAN/Tailscale PIN Guard', async ({
  page,
  request,
}) => {
  // 1. Seed Quartile 1 of 2027-2028 (so it never collides with Phase 1 Q2, Phase 2 Q3, or Phase 3 Q4 in 2026-2027)
  const qRes = await request.post('/api/v1/quartiles', {
    data: {
      academicYearLabel: '2027-2028',
      number: 1,
      startDate: '2027-09-01',
      endDate: '2027-11-14',
      examStartDate: '2027-11-01',
      examEndDate: '2027-11-14',
      status: 'Active',
    },
  });
  expect(qRes.ok()).toBe(true);
  const quartile = (await qRes.json()) as { id: string; number: number };

  const cRes = await request.post('/api/v1/courses', {
    data: {
      quartileId: quartile.id,
      code: '2IP90',
      name: 'Programming',
      ects: 5,
      archetype: 'ProgrammingSystems',
      defaultCodeLanguage: 'python',
    },
  });
  expect(cRes.ok()).toBe(true);
  const course = (await cRes.json()) as { id: string; code: string };

  const lecRes = await request.post(`/api/v1/courses/${course.id}/lectures`, {
    data: {
      weekNumber: 3,
      title: 'Amortized Analysis & Red-Black Trees',
      status: 'Attended',
    },
  });
  expect(lecRes.ok()).toBe(true);
  const lecture = (await lecRes.json()) as { id: string };

  // Create a session to verify a concept with a backdated FSRS review timestamp (14 days ago)
  const sessRes = await request.post('/api/v1/sessions', {
    data: {
      courseId: course.id,
      mode: 'LectureLearning',
      linkedLectureIds: [lecture.id],
    },
  });
  expect(sessRes.ok()).toBe(true);
  const session = (await sessRes.json()) as { id: string };

  const fourteenDaysAgoIso = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
  const twoDaysAgoIso = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const conceptRes = await request.post(`/api/v1/__test/lectures/${lecture.id}/seed-concept`, {
    data: {
      title: 'Amortized Potential Method',
      summary: 'Choosing potential function Phi(D_i) >= Phi(D_0) to bound operation sequences.',
      sourcePageStart: 8,
      sourcePageEnd: 12,
      examYieldWeight: 2.5,
      sessionId: session.id,
      promoteToSolid: true,
      verifiedAtIso: fourteenDaysAgoIso,
      nextReviewAt: twoDaysAgoIso,
    },
  });
  expect(conceptRes.ok()).toBe(true);
  const concept = (await conceptRes.json()) as { id: string; title: string };

  // Log an Aha! breakthrough linked to the concept so it appears in both the Cheat Sheet and Archive Search
  const ahaRes = await request.post('/api/v1/aha', {
    data: {
      courseId: course.id,
      conceptId: concept.id,
      sessionId: session.id,
      studentInsight:
        'Potential Phi acts like a savings account pre-paid by cheap push operations before an expensive table doubling.',
      triggerAnalogy: 'Bank savings account for dynamic array doubling',
    },
  });
  expect(ahaRes.ok()).toBe(true);

  // Create an upcoming Final Exam covering the lecture and concept
  const examRes = await request.post(`/api/v1/courses/${course.id}/exams`, {
    data: {
      kind: 'Final',
      title: '2IP90 Programming Final',
      examAt: '2027-11-05T09:00:00.000Z',
      durationMinutes: 180,
      allowedAids: 'FormulaSheet',
      passThreshold: 5.0,
      lectureIds: [lecture.id],
      conceptIds: [concept.id],
    },
  });
  expect(examRes.ok()).toBe(true);
  const exam = (await examRes.json()) as { id: string; title: string };

  // 2. Pillar 1: TU/e .ics Connector Diff-Preview Sync & Conflict Safety (manual_override = 1 + notes preserved)
  const feedUrl = 'https://canvas.tue.nl/feeds/calendars/user_phase4_e2e.ics';
  const initialIcs = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//TU/e Canvas//NONSGML v1.0//EN',
    'BEGIN:VEVENT',
    'UID:canvas-assignment-2ip90-hw1',
    'DTSTAMP:20271001T080000Z',
    'DTSTART:20271012T215900Z',
    'SUMMARY:2IP90 Homework 1: Amortized Potential Proofs [2IP90]',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:canvas-assignment-2ip90-hw2',
    'DTSTAMP:20271001T080000Z',
    'DTSTART:20271019T215900Z',
    'SUMMARY:2IP90 Homework 2: Red-Black Tree Invariants [2IP90]',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const fix1Res = await request.post('/api/v1/__test/connectors/ics-fixtures', {
    data: {
      url: feedUrl,
      icsText: initialIcs,
      etag: '"etag-phase4-v1"',
    },
  });
  expect(fix1Res.ok()).toBe(true);

  await page.goto('/profile');
  await expect(page.getByRole('heading', { name: /TU\/e Calendar Sync \(\.ics\)/i })).toBeVisible();

  await page.getByLabel('Feed label').fill('Q1 Canvas Deadlines');
  await page.getByLabel('ICS feed URL').fill(feedUrl);
  await page.getByRole('button', { name: /Add \.ics Feed/i }).click();
  await expect(page.getByText(/Added Canvas Calendar feed "Q1 Canvas Deadlines"/i)).toBeVisible();

  await page.getByRole('button', { name: 'Preview Sync' }).click();
  const previewPanel = page.getByRole('region', { name: 'ICS Sync Diff Preview' });
  await expect(previewPanel).toBeVisible();
  await expect(previewPanel.getByText('Added: 2')).toBeVisible();
  await expect(
    previewPanel.getByText(/2IP90 Homework 1: Amortized Potential Proofs/i)
  ).toBeVisible();

  await previewPanel.getByRole('button', { name: /Confirm & Apply Sync/i }).click();
  await expect(page.getByText(/Applied sync: 2 added, 0 updated, 0 removed/i)).toBeVisible();

  // Verify both assignments exist in SQLite; manually edit HW1 schedule (sets manualOverride = true) and add user notes to HW2
  const assignmentsBeforeRes = await request.get(`/api/v1/courses/${course.id}/assignments`);
  expect(assignmentsBeforeRes.ok()).toBe(true);
  const assignmentsBefore = (await assignmentsBeforeRes.json()) as Array<{
    id: string;
    title: string;
    dueAt: string;
    notes: string;
    externalUid: string | null;
    manualOverride: boolean;
  }>;
  const hw1 = assignmentsBefore.find((a) => a.externalUid === 'canvas-assignment-2ip90-hw1')!;
  const hw2 = assignmentsBefore.find((a) => a.externalUid === 'canvas-assignment-2ip90-hw2')!;
  expect(hw1).toBeDefined();
  expect(hw2).toBeDefined();

  // Manual schedule edit on HW1 -> flips manualOverride = true
  const patchHw1 = await request.patch(`/api/v1/assignments/${hw1.id}`, {
    data: {
      title: '2IP90 Homework 1 (Custom Extended Deadline)',
      notes: 'Lecturer granted personal extension — keep manual schedule!',
    },
  });
  expect(patchHw1.ok()).toBe(true);
  expect(((await patchHw1.json()) as { manualOverride: boolean }).manualOverride).toBe(true);

  // Notes-only edit on HW2 -> manualOverride stays false, notes must be preserved when feed updates dueAt
  const patchHw2 = await request.patch(`/api/v1/assignments/${hw2.id}`, {
    data: {
      notes: 'My RB-tree rotation invariants checklist',
    },
  });
  expect(patchHw2.ok()).toBe(true);
  expect(((await patchHw2.json()) as { manualOverride: boolean }).manualOverride).toBe(false);

  // Publish updated .ics feed shifting both HW1 and HW2 dates
  const updatedIcs = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//TU/e Canvas//NONSGML v1.0//EN',
    'BEGIN:VEVENT',
    'UID:canvas-assignment-2ip90-hw1',
    'DTSTAMP:20271002T080000Z',
    'DTSTART:20271015T215900Z',
    'SUMMARY:2IP90 Homework 1: Amortized Potential Proofs (Shifted) [2IP90]',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:canvas-assignment-2ip90-hw2',
    'DTSTAMP:20271002T080000Z',
    'DTSTART:20271022T215900Z',
    'SUMMARY:2IP90 Homework 2: Red-Black Tree Invariants [2IP90]',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  await request.post('/api/v1/__test/connectors/ics-fixtures', {
    data: {
      url: feedUrl,
      icsText: updatedIcs,
      etag: '"etag-phase4-v2"',
    },
  });

  await page.getByRole('button', { name: 'Preview Sync' }).click();
  await expect(previewPanel.getByText('Updated: 1')).toBeVisible();
  await expect(previewPanel.getByText('Protected Overrides: 1')).toBeVisible();
  await expect(
    previewPanel.getByText(/Protected Manual Overrides \(1\) — skipped automatically/i)
  ).toBeVisible();

  await previewPanel.getByRole('button', { name: /Confirm & Apply Sync/i }).click();
  await expect(
    page.getByText(/Applied sync: 0 added, 1 updated, 0 removed \(1 manual overrides protected\)/i)
  ).toBeVisible();

  const assignmentsAfterRes = await request.get(`/api/v1/courses/${course.id}/assignments`);
  const assignmentsAfter = (await assignmentsAfterRes.json()) as typeof assignmentsBefore;
  const hw1After = assignmentsAfter.find((a) => a.id === hw1.id)!;
  const hw2After = assignmentsAfter.find((a) => a.id === hw2.id)!;
  expect(hw1After.title).toBe('2IP90 Homework 1 (Custom Extended Deadline)');
  expect(hw1After.notes).toBe('Lecturer granted personal extension — keep manual schedule!');
  expect(hw2After.dueAt).toBe('2027-10-22T21:59:00.000Z');
  expect(hw2After.notes).toBe('My RB-tree rotation invariants checklist');

  // 3. Pillar 2: FSRS Spaced-Repetition Decay Halo & Retention % in Skill Tree + Dashboard Due Cold Recalls
  await page.goto(`/courses/${course.id}`);
  await page.getByRole('button', { name: /Skill Tree/i }).click();

  const conceptNodeCard = page.locator(`[data-concept-id="${concept.id}"]`);
  await expect(conceptNodeCard).toBeVisible();
  await expect(conceptNodeCard).toHaveAttribute('data-needs-refresh', 'true');
  await expect(conceptNodeCard.getByText('Needs Refresh')).toBeVisible();
  await expect(conceptNodeCard.getByText(/% retention/i)).toBeVisible();

  // Also verify Today's Study Queue on Dashboard surfaces the decayed concept in Due Cold Recalls
  await page.goto('/');
  await expect(page.getByText('Amortized Potential Method').first()).toBeVisible();
  await expect(page.getByText(/% retention/i).first()).toBeVisible();

  // 4. Pillar 3a: Pre-Exam Cheat Sheet Exporter on ExamDetailPage
  await page.goto(`/exams/${exam.id}`);
  await page.getByRole('button', { name: /Generate Pre-Exam Cheat Sheet/i }).click();
  await expect(page.getByText(/Saved to: exports\/cheatsheets\//i)).toBeVisible();

  const cheatSheetPre = page.locator('pre', { hasText: 'Amortized Potential Method' });
  await expect(cheatSheetPre).toBeVisible();
  await expect(cheatSheetPre).toContainText('Bank savings account for dynamic array doubling');

  // 5. Pillar 3b: Archive Quartile & Multi-Quartile Read-Only Archive Search (/archive)
  await page.goto('/courses');
  await page.getByRole('button', { name: 'Archive quartile 1' }).click();
  await expect(page.getByText('Archived').first()).toBeVisible();

  await page.getByRole('link', { name: 'Archive', exact: true }).click();
  await expect(page).toHaveURL(/\/archive$/);
  await expect(
    page.getByRole('heading', { name: /Multi-Quartile Archive & Search/i })
  ).toBeVisible();
  await expect(page.getByText(/Q1 · 2027-2028/i).first()).toBeVisible();

  const searchInput = page.getByLabel('Search archive');
  await searchInput.fill('Amortized Potential');
  await expect(page.getByText('Amortized Potential Method').first()).toBeVisible();

  // Filter by Archived quartiles only + Aha! entity filter
  await page.getByLabel(/Archived quartiles only/i).check();
  await page
    .getByRole('group', { name: 'Entity type filters' })
    .getByRole('button', { name: 'Aha!' })
    .click();
  await searchInput.fill('savings account');
  await expect(
    page.getByText(/Bank savings account for dynamic array doubling/i).first()
  ).toBeVisible();

  // 6. Pillar 4: Opt-In LAN/Tailscale Access Guard & PinUnlockModal Flow
  // Spin up an isolated non-loopback-configured API server instance with PIN '246810' and proxy /api/v1/auth/* to it
  const authDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-e2e-pin-guard-'));
  const guardedApp = await buildApiServer({
    dataRoot: authDir,
    runtimeAdapter: new MockRuntimeAdapter(),
    bindHost: '100.64.0.77',
    port: 0,
    accessPinHash: hashAccessPin('246810'),
  });
  try {
    let sessionCookieHeader: string | undefined;

    await page.route('**/api/v1/auth/**', async (route) => {
      const req = route.request();
      const urlObj = new URL(req.url());
      const res = await guardedApp.inject({
        method: req.method() as 'GET' | 'POST',
        url: urlObj.pathname + urlObj.search,
        headers: {
          ...(sessionCookieHeader ? { cookie: sessionCookieHeader } : {}),
          ...(req.headers()['content-type']
            ? { 'content-type': req.headers()['content-type'] }
            : {}),
        },
        payload: req.postDataBuffer() ?? undefined,
      });

      const rawSetCookie = res.headers['set-cookie'];
      const cookieStr = Array.isArray(rawSetCookie) ? rawSetCookie[0] : rawSetCookie;
      if (cookieStr) {
        const match = /aristotle_session=([^;]+)/.exec(cookieStr);
        if (match && match[1]) {
          sessionCookieHeader = `aristotle_session=${match[1]}`;
        } else if (cookieStr.includes('Max-Age=0')) {
          sessionCookieHeader = undefined;
        }
      }

      await route.fulfill({
        status: res.statusCode,
        contentType: 'application/json',
        body: res.payload,
      });
    });

    await page.goto('/archive');
    const unlockDialog = page.getByRole('dialog', { name: /Unlock Aristotle Study Desk/i });
    await expect(unlockDialog).toBeVisible();
    await expect(unlockDialog.getByText(/100\.64\.0\.77/)).toBeVisible();

    // Wrong PIN -> calm error alert inside modal
    const pinInput = unlockDialog.getByLabel(/Access PIN or token/i);
    await pinInput.fill('000000');
    await unlockDialog.getByRole('button', { name: /Unlock Study Desk/i }).click();
    await expect(unlockDialog.getByText(/Invalid access PIN or token/i)).toBeVisible();

    // Correct PIN -> modal closes and Lock Session button appears in top bar
    await pinInput.fill('246810');
    await unlockDialog.getByRole('button', { name: /Unlock Study Desk/i }).click();
    await expect(unlockDialog).toHaveCount(0);

    const lockBtn = page.getByRole('button', { name: 'Lock Session' });
    await expect(lockBtn).toBeVisible();

    // Clicking Lock Session logs out and re-locks the Study Desk
    await lockBtn.click();
    await expect(
      page.getByRole('dialog', { name: /Unlock Aristotle Study Desk/i })
    ).toBeVisible();
  } finally {
    await page.unroute('**/api/v1/auth/**');
    await guardedApp.close();
    fs.rmSync(authDir, { recursive: true, force: true });
  }
});
