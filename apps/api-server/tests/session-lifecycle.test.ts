import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MockRuntimeAdapter,
  type AgentRuntimeAdapter,
  type McpServerLaunchConfig,
  type StartSessionParams,
} from '@aristotle/agent-runtime';
import { createDomainStore } from '@aristotle/domain-store';
import { buildApiServer } from '../src/app.js';
import { writeMinimalTwoPagePdf } from './pdf-fixture.js';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) {
    await fn();
  }
});

function buildMultipartForm(
  fields: Record<string, string>,
  file: { fieldName: string; filename: string; contentType: string; data: Buffer }
): { payload: Buffer; contentType: string } {
  const boundary = '----AristotleTestBoundary7MA4YWxkTrZu0gW';
  const parts: Buffer[] = [];
  for (const [key, value] of Object.entries(fields)) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`,
        'utf8'
      )
    );
  }
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.fieldName}"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
      'utf8'
    )
  );
  parts.push(file.data);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'));
  return {
    payload: Buffer.concat(parts),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

function createSpyRuntime(inner: MockRuntimeAdapter): {
  adapter: AgentRuntimeAdapter;
  launchedMcp: Map<string, McpServerLaunchConfig>;
} {
  const launchedMcp = new Map<string, McpServerLaunchConfig>();
  const adapter: AgentRuntimeAdapter = {
    checkAuth: () => inner.checkAuth(),
    startSession: async (params: StartSessionParams) => {
      launchedMcp.set(params.sessionId, params.mcpServer);
      return inner.startSession(params);
    },
    resumeSession: (params) => {
      launchedMcp.set(params.sessionId, params.mcpServer);
      return inner.resumeSession(params);
    },
    sendTurn: (handle, text, attachments, onEvent) =>
      inner.sendTurn(handle, text, attachments, onEvent),
    cancelTurn: (handle) => inner.cancelTurn(handle),
    endSession: (handle) => inner.endSession(handle),
  };
  return { adapter, launchedMcp };
}

function extractInternalToken(config: McpServerLaunchConfig | undefined): string {
  if (!config) {
    throw new Error('Missing McpServerLaunchConfig');
  }
  const idx = config.args.indexOf('--internal-token');
  if (idx >= 0 && config.args[idx + 1]) {
    return config.args[idx + 1];
  }
  if (config.env.ARISTOTLE_INTERNAL_TOKEN) {
    return config.env.ARISTOTLE_INTERNAL_TOKEN;
  }
  throw new Error('Internal token not found in McpServerLaunchConfig');
}

describe('api-server session lifecycle, WS streaming, crash recovery, and internal token auth', () => {
  it('runs session CRUD, streams WS turn, recovers from ACP crash preserving minutes, and exports Markdown on end', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-api-'));
    const mock = new MockRuntimeAdapter({
      scriptedReplies: ['Tiny example first [p.1].', 'Welcome back!'],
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
    const sRes = await app.inject({
      method: 'POST',
      url: '/api/v1/sessions',
      payload: {
        courseId: course.id,
        mode: 'LectureLearning',
        energyLevel: 'Normal',
      },
    });
    expect(sRes.statusCode).toBe(201);
    const session = sRes.json();

    // Reject unauthenticated internal MCP push
    const unauth = await app.inject({
      method: 'POST',
      url: `/internal/sessions/${session.id}/events`,
      payload: { type: 'stage.changed', stage: 'CoreWork' },
    });
    expect(unauth.statusCode).toBe(401);

    // Connect WS, stream turn, then simulate crash and verify pause + resume
    const ws = new WebSocket(`${addr.replace('http', 'ws')}/ws/sessions/${session.id}`);
    const received: Array<{ type: string; code?: string; turn?: { citations?: Array<{ pageNumber: number }> } }> = [];
    await new Promise<void>((resolve, reject) => {
      ws.on('error', reject);
      ws.on('message', (raw) => {
        const frame = JSON.parse(raw.toString());
        received.push(frame);
        if (frame.type === 'session.snapshot') {
          ws.send(
            JSON.stringify({
              type: 'turn.send',
              clientMessageId: 'm1',
              text: 'Explain implication',
            })
          );
        } else if (frame.type === 'turn.completed') {
          mock.failNextTurnWith('SUBPROCESS_CRASHED');
          ws.send(
            JSON.stringify({
              type: 'turn.send',
              clientMessageId: 'm2',
              text: 'Continue',
            })
          );
        } else if (frame.type === 'turn.error' && frame.code === 'SUBPROCESS_CRASHED') {
          resolve();
        }
      });
    });
    ws.close();
    expect(received.some((f) => f.type === 'turn.delta')).toBe(true);
    const completed = received.find((f) => f.type === 'turn.completed');
    expect(completed?.turn?.citations?.some((c) => c.pageNumber === 1)).toBe(true);

    // Verify timer paused on crash before resume
    const afterCrash = await app.inject({ method: 'GET', url: `/api/v1/sessions/${session.id}` });
    expect(afterCrash.statusCode).toBe(200);
    expect(afterCrash.json().status).toBe('Paused');

    const resumed = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${session.id}/resume`,
    });
    expect(resumed.statusCode).toBe(200);
    expect(resumed.json().status).toBe('Active');

    const ended = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${session.id}/end`,
      payload: { summaryMd: 'Covered implication.' },
    });
    expect(ended.statusCode).toBe(200);
    expect(fs.existsSync(ended.json().markdownExportPath)).toBe(true);
  });

  it('serves health preflight and triggers atomic rolling backups', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-health-'));
    const mock = new MockRuntimeAdapter();
    const app = await buildApiServer({
      dataRoot: dir,
      runtimeAdapter: mock,
      bindHost: '127.0.0.1',
      port: 0,
    });
    cleanups.push(async () => {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });

    const healthRes = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(healthRes.statusCode).toBe(200);
    const health = healthRes.json();
    expect(health.ok).toBe(true);
    expect(health.db.journalMode).toBe('wal');
    expect(health.runtime.ready).toBe(true);
    expect(health.runtime.runtimeKind).toBe('mock');
    expect(typeof health.tools.poppler).toBe('boolean');
    expect(typeof health.tools.bwrap).toBe('boolean');
    expect(typeof health.tools.javac).toBe('boolean');
    expect(health.cache).toMatchObject({ fileCount: 0, totalBytes: 0 });

    const backupRes = await app.inject({ method: 'POST', url: '/api/v1/backups/run' });
    expect(backupRes.statusCode).toBe(200);
    const backup = backupRes.json();
    expect(fs.existsSync(backup.backupPath)).toBe(true);
    expect(Array.isArray(backup.backups)).toBe(true);
    expect(backup.backups.length).toBeGreaterThanOrEqual(1);
  });

  it('handles multipart PDF upload, outline, raw stream, rendered PNG page, and academic pass-risk/readiness endpoints', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-pdf-api-'));
    const mock = new MockRuntimeAdapter();
    const app = await buildApiServer({
      dataRoot: dir,
      runtimeAdapter: mock,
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
      },
    });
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
        gradingRules: {
          components: [
            { id: 'hw', name: 'Weekly Homework', category: 'Homework', weightPct: 30, dropLowestK: 1 },
            { id: 'final', name: 'Final Exam', category: 'FinalExam', weightPct: 70, dropLowestK: 0 },
          ],
          passThresholds: [
            { scope: 'component', componentId: 'final', minGrade: 5.0 },
            { scope: 'overall', minGrade: 5.5 },
          ],
        },
      },
    });
    expect(cRes.statusCode).toBe(201);
    const course = cRes.json();

    const passRiskRes = await app.inject({
      method: 'GET',
      url: `/api/v1/courses/${course.id}/pass-risk`,
    });
    expect(passRiskRes.statusCode).toBe(200);
    expect(passRiskRes.json()).toHaveProperty('evaluation');

    const examRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/exams`,
      payload: {
        kind: 'Final',
        title: 'Logic Final',
        examAt: '2027-01-18T09:00:00Z',
        durationMinutes: 180,
        allowedAids: 'ClosedBook',
        passThreshold: 5.0,
      },
    });
    expect(examRes.statusCode).toBe(201);
    const exam = examRes.json();

    const readinessRes = await app.inject({
      method: 'GET',
      url: `/api/v1/exams/${exam.id}/readiness`,
    });
    expect(readinessRes.statusCode).toBe(200);
    expect(readinessRes.json()).toHaveProperty('overallReadinessPct');

    // Create a minimal 2-page PDF and upload via multipart
    const pdfPath = path.join(dir, 'sample-lecture.pdf');
    writeMinimalTwoPagePdf(pdfPath, [
      'Lecture 1 Propositional Logic',
      'Truth Tables and Implication',
    ]);
    const pdfBytes = fs.readFileSync(pdfPath);
    const form = buildMultipartForm(
      { kind: 'Slides' },
      {
        fieldName: 'file',
        filename: 'lecture-1.pdf',
        contentType: 'application/pdf',
        data: pdfBytes,
      }
    );

    const uploadRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/assets`,
      headers: { 'content-type': form.contentType },
      payload: form.payload,
    });
    expect(uploadRes.statusCode).toBe(201);
    const uploaded = uploadRes.json();
    const asset = Array.isArray(uploaded.assets) ? uploaded.assets[0] : uploaded;
    expect(asset.pageCount).toBe(2);
    expect(asset.textIndexStatus).toBe('Indexed');

    const listRes = await app.inject({
      method: 'GET',
      url: `/api/v1/courses/${course.id}/assets`,
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().length).toBe(1);

    const outlineRes = await app.inject({
      method: 'GET',
      url: `/api/v1/assets/${asset.id}/outline`,
    });
    expect(outlineRes.statusCode).toBe(200);
    expect(outlineRes.json().outline.length).toBe(2);

    const rawFileRes = await app.inject({
      method: 'GET',
      url: `/api/v1/assets/${asset.id}/file`,
    });
    expect(rawFileRes.statusCode).toBe(200);
    expect(rawFileRes.headers['content-type']).toContain('application/pdf');
    expect(rawFileRes.rawPayload.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const pagePngRes = await app.inject({
      method: 'GET',
      url: `/api/v1/assets/${asset.id}/pages/1?dpi=150`,
    });
    expect(pagePngRes.statusCode).toBe(200);
    expect(pagePngRes.headers['content-type']).toContain('image/png');
    // PNG magic bytes: 89 50 4E 47
    expect(pagePngRes.rawPayload[0]).toBe(0x89);
    expect(pagePngRes.rawPayload[1]).toBe(0x50);
    expect(pagePngRes.rawPayload[2]).toBe(0x4e);
    expect(pagePngRes.rawPayload[3]).toBe(0x47);
  });

  it('enforces 6-stage state machine, idle focus heartbeat + auto-pause, proposal resolve + WS broadcast, Part 2 handoff, internal MCP bridge, and test crash hook', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-full-'));
    const mock = new MockRuntimeAdapter({
      scriptedReplies: ['Step 1 reply.', 'Part 2 reply.'],
    });
    const { adapter, launchedMcp } = createSpyRuntime(mock);
    const app = await buildApiServer({
      dataRoot: dir,
      runtimeAdapter: adapter,
      bindHost: '127.0.0.1',
      port: 0,
      enableTestHooks: true,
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
      },
    });
    const quartile = qRes.json();

    const c1 = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/courses',
        payload: { quartileId: quartile.id, code: '2IT60', name: 'Logic', archetype: 'MathTheory' },
      })
    ).json();
    const c2 = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/courses',
        payload: { quartileId: quartile.id, code: '2IP90', name: 'Programming', archetype: 'ProgrammingSystems' },
      })
    ).json();

    // Upload PDFs to both courses so we can test cross-course asset denial on internal endpoint
    const pdf1Path = path.join(dir, 'c1.pdf');
    const pdf2Path = path.join(dir, 'c2.pdf');
    writeMinimalTwoPagePdf(pdf1Path, ['Logic Page 1', 'Logic Page 2']);
    writeMinimalTwoPagePdf(pdf2Path, ['Prog Page 1', 'Prog Page 2']);

    const form1 = buildMultipartForm(
      { kind: 'Slides' },
      { fieldName: 'file', filename: 'logic.pdf', contentType: 'application/pdf', data: fs.readFileSync(pdf1Path) }
    );
    const form2 = buildMultipartForm(
      { kind: 'Slides' },
      { fieldName: 'file', filename: 'prog.pdf', contentType: 'application/pdf', data: fs.readFileSync(pdf2Path) }
    );
    const a1Res = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${c1.id}/assets`,
      headers: { 'content-type': form1.contentType },
      payload: form1.payload,
    });
    const a2Res = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${c2.id}/assets`,
      headers: { 'content-type': form2.contentType },
      payload: form2.payload,
    });
    const asset1 = a1Res.json().assets ? a1Res.json().assets[0] : a1Res.json();
    const asset2 = a2Res.json().assets ? a2Res.json().assets[0] : a2Res.json();

    // Add lecture + concept for c1 so early exit creates catchup item
    const lec1 = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/courses/${c1.id}/lectures`,
        payload: { weekNumber: 1, title: 'Propositional Logic' },
      })
    ).json();

    // Seed a concept directly via DomainStore to verify /courses/:courseId/concepts & early exit catch-up
    const directStore = createDomainStore(path.join(dir, 'aristotle.sqlite'), dir);
    const [concept1] = directStore.concepts.upsertLectureConcepts(lec1.id, [
      { title: 'Implication Truth Table', summary: 'P -> Q semantics' },
    ]);
    const sessionRes = await app.inject({
      method: 'POST',
      url: '/api/v1/sessions',
      payload: {
        courseId: c1.id,
        mode: 'LectureLearning',
        linkedLectureIds: [lec1.id],
      },
    });
    expect(sessionRes.statusCode).toBe(201);
    const session = sessionRes.json();

    const conceptsRes = await app.inject({
      method: 'GET',
      url: `/api/v1/courses/${c1.id}/concepts`,
    });
    expect(conceptsRes.statusCode).toBe(200);
    expect(conceptsRes.json().nodes.some((n: { id: string }) => n.id === concept1.id)).toBe(true);

    // Stage a pending proposal in SQLite to test proposal resolve + WS broadcast
    const proposal = directStore.sessions.createProposal({
      sessionId: session.id,
      courseId: c1.id,
      kind: 'Assignment',
      summaryText: 'Homework 1 due Friday',
      payload: { title: 'Homework 1', dueAt: '2026-11-27T23:59:00Z', weightPct: 10 },
    });
    // Also backdate last_activity_at slightly so we can test idle auto-pause after a heartbeat
    directStore.close();

    const internalToken = extractInternalToken(launchedMcp.get(session.id));
    expect(launchedMcp.get(session.id)?.args).not.toContain('--internal-token');

    // Upload a non-PDF text asset to verify ERR_NOT_A_PDF guard on internal page-render endpoint
    const txtForm = buildMultipartForm(
      { kind: 'Notes' },
      {
        fieldName: 'file',
        filename: 'notes.txt',
        contentType: 'text/plain',
        data: Buffer.from('Plain text notes, not a PDF', 'utf8'),
      }
    );
    const txtAssetRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${c1.id}/assets`,
      headers: { 'content-type': txtForm.contentType },
      payload: txtForm.payload,
    });
    expect(txtAssetRes.statusCode).toBe(201);
    const txtAsset = txtAssetRes.json().assets ? txtAssetRes.json().assets[0] : txtAssetRes.json();

    const nonPdfInternalRes = await app.inject({
      method: 'GET',
      url: `/internal/assets/${txtAsset.id}/pages/1`,
      headers: { 'x-aristotle-internal-token': internalToken },
    });
    expect(nonPdfInternalRes.statusCode).toBe(400);
    expect(nonPdfInternalRes.json().error).toBe('ERR_NOT_A_PDF');

    // Week number > 12 rejected with 400; cross-course lectureId on asset upload rejected with 403
    const badWeekRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${c1.id}/lectures`,
      payload: { weekNumber: 13, title: 'Out of range week' },
    });
    expect(badWeekRes.statusCode).toBe(400);

    const crossLecForm = buildMultipartForm(
      { kind: 'Notes', lectureId: lec1.id },
      {
        fieldName: 'file',
        filename: 'wrong-course.txt',
        contentType: 'text/plain',
        data: Buffer.from('Wrong course link', 'utf8'),
      }
    );
    const crossLecUpload = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${c2.id}/assets`,
      headers: { 'content-type': crossLecForm.contentType },
      payload: crossLecForm.payload,
    });
    expect(crossLecUpload.statusCode).toBe(403);

    // Mid-session upserted concept on linked lecture appears in hydrated session agenda with live status
    const [midSessionConcept] = app.aristotleStore.concepts.upsertLectureConcepts(lec1.id, [
      { title: 'Contrapositive Rule', summary: '~Q -> ~P equivalence' },
    ]);
    const refreshedSessionRes = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${session.id}`,
    });
    expect(refreshedSessionRes.statusCode).toBe(200);
    expect(
      refreshedSessionRes
        .json()
        .agenda.some((item: { conceptId: string }) => item.conceptId === midSessionConcept.id)
    ).toBe(true);

    // Internal asset endpoint: 401 without token, 403 for wrong course, 200 PNG for own course
    const noTokAsset = await app.inject({
      method: 'GET',
      url: `/internal/assets/${asset1.id}/pages/1`,
    });
    expect(noTokAsset.statusCode).toBe(401);

    const wrongCourseAsset = await app.inject({
      method: 'GET',
      url: `/internal/assets/${asset2.id}/pages/1`,
      headers: { 'x-aristotle-internal-token': internalToken },
    });
    expect(wrongCourseAsset.statusCode).toBe(403);

    const okInternalAsset = await app.inject({
      method: 'GET',
      url: `/internal/assets/${asset1.id}/pages/1`,
      headers: { 'x-aristotle-internal-token': internalToken },
    });
    expect(okInternalAsset.statusCode).toBe(200);
    expect(okInternalAsset.headers['content-type']).toContain('image/png');

    // Connect WebSocket and test stage transitions (valid & invalid), internal event push, proposal resolve, and test crash hook
    const ws = new WebSocket(`${addr.replace('http', 'ws')}/ws/sessions/${session.id}`);
    const frames: Array<Record<string, unknown>> = [];
    const waitForFrame = (predicate: (f: Record<string, unknown>) => boolean, timeoutMs = 4000) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const existing = frames.find(predicate);
        if (existing) {
          resolve(existing);
          return;
        }
        const timer = setTimeout(() => reject(new Error('Timed out waiting for WS frame')), timeoutMs);
        const onMsg = (raw: WebSocket.RawData) => {
          const parsed = JSON.parse(raw.toString()) as Record<string, unknown>;
          if (predicate(parsed)) {
            clearTimeout(timer);
            ws.off('message', onMsg);
            resolve(parsed);
          }
        };
        ws.on('message', onMsg);
      });

    ws.on('message', (raw) => {
      frames.push(JSON.parse(raw.toString()) as Record<string, unknown>);
    });

    await waitForFrame((f) => f.type === 'session.snapshot');

    // Invalid transition: Setup -> WrapUp should emit turn.error and NOT change stage
    ws.send(JSON.stringify({ type: 'session.transition', nextStage: 'WrapUp' }));
    const invalidErr = await waitForFrame((f) => f.type === 'turn.error');
    expect(invalidErr.code).toBe('INTERNAL');

    // Valid transition: Setup -> WarmUp -> CoreWork
    ws.send(JSON.stringify({ type: 'session.transition', nextStage: 'WarmUp' }));
    await waitForFrame((f) => f.type === 'stage.changed' && f.stage === 'WarmUp');

    ws.send(JSON.stringify({ type: 'session.transition', nextStage: 'CoreWork' }));
    await waitForFrame((f) => f.type === 'stage.changed' && f.stage === 'CoreWork');

    // Authenticated internal MCP push broadcasts to WS
    const pushRes = await app.inject({
      method: 'POST',
      url: `/internal/sessions/${session.id}/events`,
      headers: { 'x-aristotle-internal-token': internalToken },
      payload: { type: 'stage.changed', stage: 'MasteryGate' },
    });
    expect(pushRes.statusCode).toBe(200);
    await waitForFrame((f) => f.type === 'stage.changed' && f.stage === 'MasteryGate');

    // Resolve proposal via REST -> commits Assignment to SQLite and broadcasts proposal.resolved
    const resolveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${session.id}/proposals/${proposal.id}/resolve`,
      payload: { action: 'Confirm' },
    });
    expect(resolveRes.statusCode).toBe(200);
    expect(resolveRes.json().proposal.status).toBe('Confirmed');
    expect(resolveRes.json().committedEntityId).toBeTruthy();
    await waitForFrame((f) => f.type === 'proposal.resolved');

    // Idle focus heartbeat & auto-pause check
    const storeForIdle = createDomainStore(path.join(dir, 'aristotle.sqlite'), dir);
    const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    storeForIdle.sessions.updateSession(session.id, {
      status: 'Active',
      lastActivityAt: tenMinAgo,
      idleTimeoutSec: 300,
    });
    storeForIdle.close();

    ws.send(JSON.stringify({ type: 'timer.heartbeat', activeInteraction: false }));
    const idleTick = await waitForFrame(
      (f) => f.type === 'timer.tick' && f.autoPausedIdle === true && f.status === 'Paused'
    );
    expect(idleTick.autoPausedIdle).toBe(true);

    // Resume via WS then trigger test crash hook
    ws.send(JSON.stringify({ type: 'timer.resume' }));
    await waitForFrame((f) => f.type === 'timer.tick' && f.status === 'Active');

    const crashRes = await app.inject({
      method: 'POST',
      url: `/api/v1/__test/sessions/${session.id}/crash-acp`,
    });
    expect(crashRes.statusCode).toBe(200);
    await waitForFrame((f) => f.type === 'turn.error' && f.code === 'SUBPROCESS_CRASHED');
    ws.close();

    // Part 2 handoff spawns fresh child session with parentSessionId
    const handoffRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${session.id}/handoff-part2`,
    });
    expect(handoffRes.statusCode).toBe(201);
    const part2 = handoffRes.json();
    expect(part2.id).not.toBe(session.id);
    expect(part2.parentSessionId).toBe(session.id);

    // Early exit on original session logs unfinished target concept into catchup_items
    const endRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${session.id}/end`,
      payload: { summaryMd: 'Early exit summary' },
    });
    expect(endRes.statusCode).toBe(200);

    // Dashboard & Catch-up & Manual Time Logs
    const catchupRes = await app.inject({ method: 'GET', url: `/api/v1/catchup?courseId=${c1.id}` });
    expect(catchupRes.statusCode).toBe(200);
    expect(catchupRes.json().length).toBeGreaterThanOrEqual(1);

    const triageRes = await app.inject({
      method: 'POST',
      url: '/api/v1/catchup/triage',
      payload: { courseId: c1.id },
    });
    expect(triageRes.statusCode).toBe(200);
    expect(Array.isArray(triageRes.json().items)).toBe(true);

    const manualTimeRes = await app.inject({
      method: 'POST',
      url: '/api/v1/time-logs/manual',
      payload: {
        courseId: c1.id,
        activityType: 'Lecture',
        startedAt: '2026-11-21T10:00:00Z',
        endedAt: '2026-11-21T10:30:00Z',
        activeSec: 1800,
        note: 'Offline slide review',
      },
    });
    expect(manualTimeRes.statusCode).toBe(201);

    const timeLogsRes = await app.inject({
      method: 'GET',
      url: `/api/v1/time-logs?courseId=${c1.id}`,
    });
    expect(timeLogsRes.statusCode).toBe(200);
    expect(timeLogsRes.json().manualActiveSec).toBe(1800);

    const todayRes = await app.inject({ method: 'GET', url: '/api/v1/dashboard/today' });
    expect(todayRes.statusCode).toBe(200);
    expect(todayRes.json()).toHaveProperty('streak');
    expect(todayRes.json()).toHaveProperty('todaysLectures');

    // End part2 cleanly too
    await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${part2.id}/end`,
      payload: { summaryMd: 'Part 2 done.' },
    });
  });

  it('sets recommendHandoff=true at >= 60_000 cumulative tokens and allows LowEnergyWin Setup->CoreWork', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-handoff-threshold-'));
    const mock = new MockRuntimeAdapter({
      replyGenerator: () => ({
        text: 'Quick low-energy step [Lecture 2, p.4].',
        tokenEstimate: 60_500,
      }),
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

    const q = (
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
        },
      })
    ).json();
    const c = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/courses',
        payload: { quartileId: q.id, code: '2IT60', name: 'Logic', archetype: 'MathTheory' },
      })
    ).json();
    const s = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/sessions',
        payload: { courseId: c.id, mode: 'LowEnergyWin' },
      })
    ).json();
    expect(s.targetDurationMin).toBe(15);

    const ws = new WebSocket(`${addr.replace('http', 'ws')}/ws/sessions/${s.id}`);
    const completedFrame = await new Promise<{
      recommendHandoff?: boolean;
      turn?: { citations?: Array<{ pageNumber: number; label: string }> };
    }>((resolve, reject) => {
      ws.on('error', reject);
      ws.on('message', (raw) => {
        const frame = JSON.parse(raw.toString());
        if (frame.type === 'session.snapshot') {
          ws.send(JSON.stringify({ type: 'session.transition', nextStage: 'CoreWork' }));
        } else if (frame.type === 'stage.changed' && frame.stage === 'CoreWork') {
          ws.send(JSON.stringify({ type: 'turn.send', clientMessageId: 'h1', text: 'Go' }));
        } else if (frame.type === 'turn.completed') {
          resolve(frame);
        }
      });
    });
    ws.close();

    expect(completedFrame.recommendHandoff).toBe(true);
    expect(completedFrame.turn?.citations?.[0]).toMatchObject({
      pageNumber: 4,
      label: 'Lecture 2, p.4',
    });
  });

  it('does not expose test crash hook when enableTestHooks is false', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-no-test-hook-'));
    const mock = new MockRuntimeAdapter();
    const app = await buildApiServer({
      dataRoot: dir,
      runtimeAdapter: mock,
      bindHost: '127.0.0.1',
      port: 0,
      enableTestHooks: false,
    });
    cleanups.push(async () => {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/__test/sessions/non-existent/crash-acp',
    });
    expect(res.statusCode).toBe(404);
  });

  it('keeps session Paused in SQLite when runtimeAdapter.resumeSession or startSession throws during POST /api/v1/sessions/:id/resume', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-resume-failure-'));
    const inner = new MockRuntimeAdapter();
    let failResume = false;
    let failStart = false;

    const adapter: AgentRuntimeAdapter = {
      checkAuth: () => inner.checkAuth(),
      startSession: async (params) => {
        if (failStart) {
          throw new Error('AUTH_REQUIRED: agy acp authentication expired');
        }
        return inner.startSession(params);
      },
      resumeSession: async (params) => {
        if (failResume) {
          throw new Error('ERR_AGY_BINARY_MISSING: Could not resolve `agy` binary.');
        }
        return inner.resumeSession(params);
      },
      sendTurn: (handle, text, attachments, onEvent) =>
        inner.sendTurn(handle, text, attachments, onEvent),
      cancelTurn: (handle) => inner.cancelTurn(handle),
      endSession: (handle) => inner.endSession(handle),
    };

    const app = await buildApiServer({
      dataRoot: dir,
      runtimeAdapter: adapter,
      bindHost: '127.0.0.1',
      port: 0,
    });
    cleanups.push(async () => {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });

    const q = (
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
        },
      })
    ).json();
    const c = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/courses',
        payload: { quartileId: q.id, code: '2IT60', name: 'Logic', archetype: 'MathTheory' },
      })
    ).json();

    const created = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/sessions',
        payload: { courseId: c.id, mode: 'LectureLearning' },
      })
    ).json();
    expect(created.status).toBe('Active');

    const paused = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${created.id}/pause`,
      })
    ).json();
    expect(paused.status).toBe('Paused');
    expect(paused.pausedAt).toBeTruthy();

    // 1. Failing runtimeAdapter.resumeSession must NOT leave session Active in SQLite
    failResume = true;
    const failedResumeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${created.id}/resume`,
    });
    expect(failedResumeRes.statusCode).toBe(500);

    const afterFailedResume = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${created.id}`,
      })
    ).json();
    expect(afterFailedResume.status).toBe('Paused');
    expect(afterFailedResume.pausedAt).toBe(paused.pausedAt);
    expect(app.aristotleStore.sessions.getSession(created.id)?.status).toBe('Paused');

    // 2. Failing runtimeAdapter.startSession fallback (when acpSessionId is null) must also keep session Paused
    app.aristotleStore.sessions.updateSession(created.id, { acpSessionId: null });
    failResume = false;
    failStart = true;

    const failedStartFallbackRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${created.id}/resume`,
    });
    expect(failedStartFallbackRes.statusCode).toBe(500);
    expect(app.aristotleStore.sessions.getSession(created.id)?.status).toBe('Paused');

    // 3. Once runtime reconnect succeeds, session transitions cleanly to Active
    failStart = false;
    const recoveredRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${created.id}/resume`,
    });
    expect(recoveredRes.statusCode).toBe(200);
    expect(recoveredRes.json().status).toBe('Active');
    expect(recoveredRes.json().pausedAt).toBeNull();
    expect(app.aristotleStore.sessions.getSession(created.id)?.status).toBe('Active');
  });

  it('auto-advances stages across turns as fallback, syncs Completed snapshot after MCP wrap-up, and ignores crashes on Completed sessions', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-api-stage-'));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    let activeSessionIdForMock = '';
    let storeRef: ReturnType<typeof createDomainStore> | null = null;
    const mock = new MockRuntimeAdapter({
      replyGenerator: async ({ turnIndex, handle }) => {
        activeSessionIdForMock = handle.sessionId;
        if (turnIndex === 0) {
          return {
            text: 'Let us walk through alphabets and words from [p.2]. What is the difference between {epsilon} and the empty set?',
            toolCalls: [
              {
                toolName: 'mcp_aristotle_read_slide_page',
                argsPreview: '{"page_number":2}',
                ok: true,
                summary: 'Read p.2',
              },
            ],
          };
        }
        if (turnIndex === 1) {
          return {
            text: 'Final MiniTwist check for Lecture 1 ([p.29]): how would you adjust the accepting set F for union instead of intersection?',
          };
        }
        if (turnIndex === 2) {
          return {
            text: 'That wraps up Lecture 1! Before we wrap up: did the lecturer or Canvas mention anything new for this course — shifted deadlines, exam scope hints, newly posted exercises, or anything we didn\'t finish today?',
          };
        }
        // Turn 3: simulate MCP finalize_session_wrapup mutating SQLite during the turn
        if (storeRef) {
          storeRef.sessions.finalizeWrapUp(handle.sessionId, {
            summaryMd: '# Wrap-Up Summary\nCovered Lecture 1 cleanly.',
            completedConceptIds: [],
          });
        }
        return {
          text: 'All wrapped up! Summary exported.',
          toolCalls: [
            {
              toolName: 'mcp_aristotle_finalize_session_wrapup',
              argsPreview: '{}',
              ok: true,
              summary: 'Finalized wrap-up',
            },
          ],
        };
      },
    });

    const app = await buildApiServer({
      dataRoot: dir,
      runtimeAdapter: mock,
      enableTestHooks: true,
    });
    cleanups.push(() => app.close());
    storeRef = app.aristotleStore;
    const addr = await app.listen({ host: '127.0.0.1', port: 0 });

    const q = (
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
        },
      })
    ).json();
    const c = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/courses',
        payload: { quartileId: q.id, code: '2IRR90', name: 'Automata', archetype: 'MathTheory' },
      })
    ).json();

    const created = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/sessions',
        payload: { courseId: c.id, mode: 'LectureLearning' },
      })
    ).json();
    expect(created.stage).toBe('Setup');

    const ws = new WebSocket(`${addr.replace('http', 'ws')}/ws/sessions/${created.id}`);
    const frames: Array<Record<string, unknown>> = [];
    const waitForFrame = (predicate: (f: Record<string, unknown>) => boolean, timeoutMs = 4000) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const existing = frames.find(predicate);
        if (existing) {
          resolve(existing);
          return;
        }
        const timer = setTimeout(() => reject(new Error('Timed out waiting for WS frame')), timeoutMs);
        const onMsg = (raw: WebSocket.RawData) => {
          const parsed = JSON.parse(raw.toString()) as Record<string, unknown>;
          if (predicate(parsed)) {
            clearTimeout(timer);
            ws.off('message', onMsg);
            resolve(parsed);
          }
        };
        ws.on('message', onMsg);
      });
    ws.on('message', (raw) => {
      frames.push(JSON.parse(raw.toString()) as Record<string, unknown>);
    });

    await waitForFrame((f) => f.type === 'session.snapshot');

    // Turn 1: Setup -> CoreWork automatically
    ws.send(JSON.stringify({ type: 'turn.send', clientMessageId: 'm1', text: 'Teach me Lecture 1' }));
    await waitForFrame((f) => f.type === 'stage.changed' && f.stage === 'CoreWork');
    expect(app.aristotleStore.sessions.getSession(created.id)?.stage).toBe('CoreWork');

    // Turn 2: CoreWork -> MasteryGate on MiniTwist verification cue
    ws.send(JSON.stringify({ type: 'turn.send', clientMessageId: 'm2', text: 'One word vs zero words' }));
    await waitForFrame((f) => f.type === 'stage.changed' && f.stage === 'MasteryGate');
    expect(app.aristotleStore.sessions.getSession(created.id)?.stage).toBe('MasteryGate');

    // Turn 3: MasteryGate -> NewsIntake on mandatory intake ritual cue
    ws.send(JSON.stringify({ type: 'turn.send', clientMessageId: 'm3', text: '(FA x Q) U (P x FB)' }));
    await waitForFrame((f) => f.type === 'stage.changed' && f.stage === 'NewsIntake');
    expect(app.aristotleStore.sessions.getSession(created.id)?.stage).toBe('NewsIntake');

    // Turn 4: MCP finalize_session_wrapup -> broadcasts Completed session.snapshot and ignores trailing crash
    ws.send(JSON.stringify({ type: 'turn.send', clientMessageId: 'm4', text: 'nope' }));
    const completedSnapshot = await waitForFrame(
      (f) =>
        f.type === 'session.snapshot' &&
        typeof f.session === 'object' &&
        f.session !== null &&
        (f.session as { status?: string }).status === 'Completed'
    );
    expect((completedSnapshot.session as { stage: string; summaryMd: string }).stage).toBe('WrapUp');
    expect((completedSnapshot.session as { summaryMd: string }).summaryMd).toContain('Wrap-Up Summary');

    // Trailing unexpected subprocess crash on a Completed session must NOT overwrite status back to Paused
    expect(activeSessionIdForMock).toBe(created.id);
    app.aristotleOrchestrator.handleUnexpectedCrash(
      created.id,
      'SUBPROCESS_CRASHED',
      'Process exited after wrap-up'
    );
    expect(app.aristotleStore.sessions.getSession(created.id)?.status).toBe('Completed');
    expect(frames.some((f) => f.type === 'turn.error' && f.code === 'SUBPROCESS_CRASHED')).toBe(false);

    ws.close();
  });
});
