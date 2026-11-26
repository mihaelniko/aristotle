import fs from 'node:fs';
import { expect, test } from '@playwright/test';

test('Phase 1 end-to-end 6-stage flow, reload hydration, ACP crash recovery, and Markdown export', async ({
  page,
  request,
}) => {
  await page.goto('/');

  // 1. Create quartile + course + upload fixture PDF + launch Lecture Learning session
  await page.getByRole('button', { name: /New Quartile/i }).click();
  await page.getByLabel(/Academic Year/i).fill('2026-2027');
  await page.getByRole('button', { name: /Save Quartile/i }).click();

  await expect(page.getByRole('button', { name: /Add Course/i })).toBeEnabled();
  await page.getByRole('button', { name: /Add Course/i }).click();
  await page.getByLabel(/Course Code/i).fill('2IT60');
  await page.getByLabel(/Course Name/i).fill('Logic & Set Theory');
  await page.getByRole('button', { name: /Create Course/i }).click();

  await page.getByRole('link', { name: /2IT60/i }).click();
  await page.setInputFiles('input[type="file"]', 'tests/e2e/fixtures/sample-lecture.pdf');
  await expect(page.getByText('sample-lecture.pdf')).toBeVisible();

  await page.getByRole('button', { name: /Start Lecture Session/i }).click();
  await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]+/);

  // Wait for WebSocket live connection before sending turn
  await expect(page.getByText('Live', { exact: true })).toBeVisible();

  // 2. Send turn & verify clickable citation sync
  await page.getByPlaceholder(/Message Aristotle/i).fill('Teach me page 1');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const citationBtn = page.getByRole('button', { name: /p\.1/i });
  await expect(citationBtn).toBeVisible();
  await citationBtn.click();

  // Also verify staged Exam proposal card appeared live over WebSocket
  await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toBeVisible();

  // 3. Reload mid-session and confirm transcript & timer hydrate from SQLite
  await page.reload();
  await expect(page.getByText('Teach me page 1')).toBeVisible();
  await expect(page.getByLabel('Active focus timer')).toBeVisible();
  await expect(page.getByText('Live', { exact: true })).toBeVisible();

  // 4. Simulate ACP crash (test hook active when enableTestHooks / ARISTOTLE_TEST_MODE=1) and resume cleanly
  const sessionId = page.url().split('/').pop()!;
  const crashRes = await request.post(`/api/v1/__test/sessions/${sessionId}/crash-acp`);
  expect(crashRes.ok()).toBe(true);

  const recoveryBanner = page.getByRole('alert');
  await expect(recoveryBanner.getByText(/Session paused|Reconnect/i)).toBeVisible();
  await recoveryBanner.getByRole('button', { name: /Resume Session/i }).click();
  await expect(recoveryBanner).toHaveCount(0);

  // 5. Confirm staged Exam proposal and wrap up -> verify SQLite + Markdown export
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByText('Confirmed', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: /End & Wrap Up/i }).click();
  const endConfirmDialog = page.getByRole('dialog', { name: /End & Wrap Up Session/i });
  await expect(endConfirmDialog).toBeVisible();
  await expect(
    endConfirmDialog.getByText(/cannot be continued once wrapped up/i)
  ).toBeVisible();
  await expect(endConfirmDialog.getByRole('button', { name: /Pause Instead/i })).toBeVisible();
  await endConfirmDialog.getByRole('button', { name: /Confirm End & Wrap Up/i }).click();
  await expect(page.getByText(/Session Wrap-Up Completed/i)).toBeVisible();

  const sessionRes = await request.get(`/api/v1/sessions/${sessionId}`);
  expect(sessionRes.ok()).toBe(true);
  const data = (await sessionRes.json()) as {
    status: string;
    courseId: string;
    markdownExportPath: string | null;
  };
  expect(data.status).toBe('Completed');
  expect(data.markdownExportPath).toBeTruthy();
  expect(fs.existsSync(data.markdownExportPath!)).toBe(true);

  const exportedMd = fs.readFileSync(data.markdownExportPath!, 'utf8');
  expect(exportedMd).toContain('2IT60');
  expect(exportedMd).toContain('Session Wrap-Up');

  // Verify confirming the Exam proposal persisted a real Exam row in SQLite
  const examsRes = await request.get(`/api/v1/courses/${data.courseId}/exams`);
  expect(examsRes.ok()).toBe(true);
  const exams = (await examsRes.json()) as Array<{ title: string; kind: string }>;
  expect(exams.some((e) => e.title === '2IT60 Midterm Exam' && e.kind === 'Midterm')).toBe(true);
});
