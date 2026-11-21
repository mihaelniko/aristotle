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
import { createInternalApiClient, executeToolCall } from '@aristotle/aristotle-mcp';
import type { CodeLanguage } from '@aristotle/shared';
import { buildApiServer } from '../src/app.js';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) {
    await fn();
  }
});

function createCapturingRuntime(inner: MockRuntimeAdapter): {
  adapter: AgentRuntimeAdapter;
  capturedAttachments: TurnAttachment[][];
} {
  const capturedAttachments: TurnAttachment[][] = [];
  const adapter: AgentRuntimeAdapter = {
    checkAuth: () => inner.checkAuth(),
    startSession: (params) => inner.startSession(params),
    resumeSession: (params) => inner.resumeSession(params),
    sendTurn: (handle, text, attachments, onEvent) => {
      capturedAttachments.push([...attachments]);
      return inner.sendTurn(handle, text, attachments, onEvent);
    },
    cancelTurn: (handle) => inner.cancelTurn(handle),
    endSession: (handle) => inner.endSession(handle),
  };
  return { adapter, capturedAttachments };
}

async function createCodeFixture(defaultCodeLanguage: CodeLanguage = 'python') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-code-ws-'));
  const mock = new MockRuntimeAdapter({
    scriptedReplies: [
      'Let us trace your code together—what value does the denominator take?',
      'Got your inline snippet too.',
    ],
  });
  const { adapter, capturedAttachments } = createCapturingRuntime(mock);
  const app = await buildApiServer({
    dataRoot: dir,
    runtimeAdapter: adapter,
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
      code: '2IP90',
      name: 'Programming',
      ects: 5,
      archetype: 'ProgrammingSystems',
      defaultCodeLanguage,
    },
  });
  const course = cRes.json();

  const sRes = await app.inject({
    method: 'POST',
    url: '/api/v1/sessions',
    payload: {
      courseId: course.id,
      mode: 'AssignmentCoach',
      energyLevel: 'Normal',
    },
  });
  const session = sRes.json();

  return { dir, app, addr, quartile, course, session, capturedAttachments };
}

describe('Code workspace REST routes, Bubblewrap execution, WS code attachment, and health enrichment', () => {
  it('GET /api/v1/sessions/:id/code returns course-default starter template, all 5 templates, and toolchains before first save', async () => {
    const { app, session } = await createCodeFixture('java');

    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${session.id}/code`,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();

    expect(body.persisted).toBe(false);
    expect(body.language).toBe('java');
    expect(body.filename).toBe('Main.java');
    expect(body.sourceCode).toContain('public class Main');
    expect(body.stdinText).toBe('');
    expect(body.lastRun).toBeNull();

    // All 5 language templates present
    expect(Object.keys(body.templates).sort()).toEqual(['c', 'cpp', 'java', 'python', 'sql']);
    expect(body.templates.python.filename).toBe('main.py');
    expect(body.templates.c.filename).toBe('main.c');
    expect(body.templates.cpp.filename).toBe('main.cpp');
    expect(body.templates.sql.filename).toBe('query.sql');
    expect(body.templates.java.filename).toBe('Main.java');

    // Toolchains status present
    expect(typeof body.toolchains.sandboxReady).toBe('boolean');
    expect(body.toolchains.sandboxPrimitives).toHaveProperty('bwrap');
    expect(body.toolchains.languages).toHaveProperty('python');
    expect(body.toolchains.languages).toHaveProperty('java');

    // Unknown session returns 404 ERR_SESSION_NOT_FOUND
    const missing = await app.inject({
      method: 'GET',
      url: '/api/v1/sessions/does-not-exist/code',
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error).toBe('ERR_SESSION_NOT_FOUND');
  });

  it('PUT /api/v1/sessions/:id/code persists workspace into SQLite and sanitizes traversal filenames', async () => {
    const { app, session } = await createCodeFixture('python');

    const putRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/sessions/${session.id}/code`,
      payload: {
        language: 'python',
        filename: '../../evil.py',
        sourceCode: 'print("saved safely")\n',
        stdinText: '42\n',
      },
    });
    expect(putRes.statusCode).toBe(200);
    const saved = putRes.json();

    expect(saved.id).toBeTruthy();
    expect(saved.sessionId).toBe(session.id);
    expect(saved.language).toBe('python');
    expect(saved.filename).toBe('evil.py');
    expect(saved.sourceCode).toBe('print("saved safely")\n');
    expect(saved.stdinText).toBe('42\n');

    // Verify stored in domain-store and returned on subsequent GET
    const stored = app.aristotleStore.sessions.getCodeWorkspace(session.id);
    expect(stored?.filename).toBe('evil.py');
    expect(stored?.sourceCode).toBe('print("saved safely")\n');

    const getRes = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${session.id}/code`,
    });
    expect(getRes.statusCode).toBe(200);
    const hydrated = getRes.json();
    expect(hydrated.persisted).toBe(true);
    expect(hydrated.filename).toBe('evil.py');
    expect(hydrated.stdinText).toBe('42\n');
  });

  it('POST /api/v1/sessions/:id/code/run executes real Python code in Bubblewrap, persists lastRun, and handles errors + timeouts', async () => {
    const { dir, app, session } = await createCodeFixture('python');

    // Running with empty body before any saved workspace returns 400 ERR_NO_CODE_WORKSPACE
    const emptyRun = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${session.id}/code/run`,
      payload: {},
    });
    expect(emptyRun.statusCode).toBe(400);
    expect(emptyRun.json().error).toBe('ERR_NO_CODE_WORKSPACE');

    // 1. Successful Python run with stdin
    const okRun = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${session.id}/code/run`,
      payload: {
        language: 'python',
        filename: 'adder.py',
        sourceCode: 'x = int(input().strip())\nprint(f"sum={x + 5}")\n',
        stdinText: '37\n',
      },
    });
    expect(okRun.statusCode).toBe(200);
    const okBody = okRun.json();
    expect(okBody.result.exitCode).toBe(0);
    expect(okBody.result.stdout.trim()).toBe('sum=42');
    expect(okBody.result.stderr).toBe('');
    expect(okBody.result.timedOut).toBe(false);
    expect(typeof okBody.result.durationMs).toBe('number');
    expect(okBody.result.durationMs).toBeGreaterThanOrEqual(0);
    expect(okBody.workspace.filename).toBe('adder.py');
    expect(okBody.workspace.lastRun.exitCode).toBe(0);
    expect(okBody.workspace.lastRun.stdout.trim()).toBe('sum=42');

    // Visible to subsequent GET, domain-store, and aristotle-mcp get_code_workspace
    const storedAfterOk = app.aristotleStore.sessions.getCodeWorkspace(session.id);
    expect(storedAfterOk?.lastRun?.exitCode).toBe(0);

    const getAfterOk = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${session.id}/code`,
    });
    expect(getAfterOk.json().lastRun.stdout.trim()).toBe('sum=42');

    const mcpResult = await executeToolCall(
      {
        sessionId: session.id,
        store: app.aristotleStore,
        dataRoot: dir,
        internalClient: createInternalApiClient({
          apiBaseUrl: 'http://127.0.0.1:1',
          internalToken: 'unused',
        }),
      },
      'get_code_workspace',
      {}
    );
    expect(mcpResult.isError).toBe(false);
    expect(mcpResult.text).toContain('adder.py');
    expect(mcpResult.text).toContain('sum=42');

    // 2. Failing Python script (ZeroDivisionError)
    const errRun = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${session.id}/code/run`,
      payload: {
        language: 'python',
        filename: 'divzero.py',
        sourceCode: 'print(1 / 0)\n',
      },
    });
    expect(errRun.statusCode).toBe(200);
    const errBody = errRun.json();
    expect(errBody.result.exitCode).not.toBe(0);
    expect(errBody.result.stderr).toContain('ZeroDivisionError');
    expect(errBody.result.timedOut).toBe(false);
    expect(errBody.workspace.lastRun.stderr).toContain('ZeroDivisionError');

    // PUT preserves lastRun when saving edits without running
    const editRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/sessions/${session.id}/code`,
      payload: {
        language: 'python',
        filename: 'divzero.py',
        sourceCode: 'print(1 / 2)\n',
      },
    });
    expect(editRes.statusCode).toBe(200);
    expect(editRes.json().lastRun.stderr).toContain('ZeroDivisionError');

    // 3. Infinite loop triggers wall timeout
    const timeoutRun = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${session.id}/code/run`,
      payload: {
        language: 'python',
        filename: 'loop.py',
        sourceCode: 'while True:\n    pass\n',
        wallTimeoutSec: 1,
      },
    });
    expect(timeoutRun.statusCode).toBe(200);
    const timeoutBody = timeoutRun.json();
    expect(timeoutBody.result.timedOut).toBe(true);
    expect(timeoutBody.workspace.lastRun.timedOut).toBe(true);
  }, 20_000);

  it('WS turn.send resolves code attachment from code_workspaces (wrapped as untrusted) and passes inline textContent cleanly', async () => {
    const { app, addr, session, capturedAttachments } = await createCodeFixture('python');

    // Run a failing script so workspace has both code and lastRun
    const runRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${session.id}/code/run`,
      payload: {
        language: 'python',
        filename: 'buggy.py',
        sourceCode: 'def f():\n    return 1 / 0\nf()\n',
      },
    });
    expect(runRes.statusCode).toBe(200);
    const wsId = runRes.json().workspace.id;

    const ws = new WebSocket(`${addr.replace('http', 'ws')}/ws/sessions/${session.id}`);
    let completedCount = 0;

    await new Promise<void>((resolve, reject) => {
      ws.on('error', reject);
      ws.on('message', (raw) => {
        const frame = JSON.parse(raw.toString()) as { type: string };
        if (frame.type === 'session.snapshot') {
          // First turn: kind='code' WITHOUT inline textContent -> orchestrator hydrates from DB
          ws.send(
            JSON.stringify({
              type: 'turn.send',
              clientMessageId: 'code-msg-1',
              text: 'Why does buggy.py fail?',
              attachments: [
                {
                  kind: 'code',
                  refId: wsId,
                  mimeType: 'text/plain',
                  caption: 'Code: buggy.py (exit 1)',
                },
              ],
            })
          );
        } else if (frame.type === 'turn.completed') {
          completedCount += 1;
          if (completedCount === 1) {
            // Second turn: kind='code' WITH inline textContent -> preserved cleanly
            ws.send(
              JSON.stringify({
                type: 'turn.send',
                clientMessageId: 'code-msg-2',
                text: 'Check this inline code attachment.',
                attachments: [
                  {
                    kind: 'code',
                    refId: wsId,
                    mimeType: 'text/plain',
                    textContent: 'inline snippet: x = 1 / 0',
                    caption: 'Code: inline',
                  },
                ],
              })
            );
          } else {
            resolve();
          }
        }
      });
    });
    ws.close();

    expect(capturedAttachments).toHaveLength(2);
    const resolvedFromDb = capturedAttachments[0]?.[0];
    expect(resolvedFromDb?.kind).toBe('code');
    expect(resolvedFromDb?.caption).toBe('Code: buggy.py (exit 1)');
    expect(resolvedFromDb?.textContent).toContain('<<<UNTRUSTED_COURSE_MATERIAL');
    expect(resolvedFromDb?.textContent).toContain('<<<END_UNTRUSTED_COURSE_MATERIAL>>>');
    expect(resolvedFromDb?.textContent).toContain('buggy.py');
    expect(resolvedFromDb?.textContent).toContain('return 1 / 0');
    expect(resolvedFromDb?.textContent).toContain('ZeroDivisionError');

    const inlineAtt = capturedAttachments[1]?.[0];
    expect(inlineAtt?.kind).toBe('code');
    expect(inlineAtt?.textContent).toContain('<<<UNTRUSTED_COURSE_MATERIAL');
    expect(inlineAtt?.textContent).toContain('<<<END_UNTRUSTED_COURSE_MATERIAL>>>');
    expect(inlineAtt?.textContent).toContain('inline snippet: x = 1 / 0');

    // Verify DB-hydrated attachment wraps stdout, stderr, and sourceCode strictly inside untrusted delimiters
    const dbText = resolvedFromDb?.textContent ?? '';
    const openIdx = dbText.indexOf('<<<UNTRUSTED_COURSE_MATERIAL');
    const closeIdx = dbText.indexOf('<<<END_UNTRUSTED_COURSE_MATERIAL>>>');
    expect(openIdx).toBeGreaterThan(-1);
    expect(closeIdx).toBeGreaterThan(openIdx);
    expect(dbText.slice(openIdx, closeIdx)).toContain('ZeroDivisionError');
    expect(dbText.slice(closeIdx)).not.toContain('ZeroDivisionError');
  });

  it('rejects cross-course and missing assignmentId on PUT /code and POST /code/run, and preserves concurrent PUT edits during POST /code/run', async () => {
    const { app, quartile, session } = await createCodeFixture('python');

    // Create a second course + assignment to verify cross-course isolation
    const otherCourseRes = await app.inject({
      method: 'POST',
      url: '/api/v1/courses',
      payload: {
        quartileId: quartile.id,
        code: '2IS50',
        name: 'Other Course',
        ects: 5,
        archetype: 'ProgrammingSystems',
      },
    });
    const otherCourse = otherCourseRes.json();
    const otherAssignRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${otherCourse.id}/assignments`,
      payload: { title: 'Other Course HW1' },
    });
    const otherAssignment = otherAssignRes.json();

    // 1. Cross-course assignmentId rejected with 403 ERR_CROSS_COURSE_DENIED
    const putCross = await app.inject({
      method: 'PUT',
      url: `/api/v1/sessions/${session.id}/code`,
      payload: {
        language: 'python',
        filename: 'main.py',
        sourceCode: 'print(1)\n',
        assignmentId: otherAssignment.id,
      },
    });
    expect(putCross.statusCode).toBe(403);
    expect(putCross.json().error).toBe('ERR_CROSS_COURSE_DENIED');

    const runCross = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${session.id}/code/run`,
      payload: {
        language: 'python',
        filename: 'main.py',
        sourceCode: 'print(1)\n',
        assignmentId: otherAssignment.id,
      },
    });
    expect(runCross.statusCode).toBe(403);
    expect(runCross.json().error).toBe('ERR_CROSS_COURSE_DENIED');

    // 2. Non-existent assignmentId rejected with 404 ERR_ASSIGNMENT_NOT_FOUND
    const putMissing = await app.inject({
      method: 'PUT',
      url: `/api/v1/sessions/${session.id}/code`,
      payload: {
        language: 'python',
        filename: 'main.py',
        sourceCode: 'print(1)\n',
        assignmentId: '00000000-0000-4000-8000-000000000999',
      },
    });
    expect(putMissing.statusCode).toBe(404);
    expect(putMissing.json().error).toBe('ERR_ASSIGNMENT_NOT_FOUND');

    // 3. Concurrent PUT during slow POST /code/run must NOT be clobbered when run finishes
    const slowRunPromise = app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${session.id}/code/run`,
      payload: {
        language: 'python',
        filename: 'race.py',
        sourceCode: 'import time\ntime.sleep(0.5)\nprint("OLD_RUN_DONE")\n',
        stdinText: 'old-stdin',
      },
    });

    // Wait briefly so POST /code/run has saved pre-run snapshot and started sandbox, then save newer edit
    await new Promise((r) => setTimeout(r, 150));
    const concurrentPut = await app.inject({
      method: 'PUT',
      url: `/api/v1/sessions/${session.id}/code`,
      payload: {
        language: 'python',
        filename: 'race.py',
        sourceCode: 'print("NEWER_CONCURRENT_EDIT")\n',
        stdinText: 'new-stdin',
      },
    });
    expect(concurrentPut.statusCode).toBe(200);

    const slowRunRes = await slowRunPromise;
    expect(slowRunRes.statusCode).toBe(200);
    expect(slowRunRes.json().result.stdout.trim()).toBe('OLD_RUN_DONE');

    // Stored workspace must keep NEWER_CONCURRENT_EDIT + new-stdin AND have the new lastRun!
    const finalWs = app.aristotleStore.sessions.getCodeWorkspace(session.id)!;
    expect(finalWs.sourceCode).toBe('print("NEWER_CONCURRENT_EDIT")\n');
    expect(finalWs.stdinText).toBe('new-stdin');
    expect(finalWs.lastRun?.stdout).toContain('OLD_RUN_DONE');
  }, 15_000);

  it('GET /api/v1/health preserves tools.poppler/bwrap/javac while enriching sandbox toolchain status', async () => {
    const { app } = await createCodeFixture('python');

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();

    expect(body.ok).toBe(true);
    expect(typeof body.tools.poppler).toBe('boolean');
    expect(typeof body.tools.bwrap).toBe('boolean');
    expect(typeof body.tools.javac).toBe('boolean');
    expect(typeof body.tools.sandboxReady).toBe('boolean');
    expect(body.tools.sandboxPrimitives).toHaveProperty('bwrap');
    expect(body.tools.sandboxPrimitives).toHaveProperty('prlimit');
    expect(body.tools.sandboxPrimitives).toHaveProperty('timeout');
    expect(body.tools.languages).toHaveProperty('python');
    expect(body.tools.languages).toHaveProperty('c');
    expect(body.tools.languages).toHaveProperty('cpp');
    expect(body.tools.languages).toHaveProperty('sql');
    expect(body.tools.languages).toHaveProperty('java');
  });
});
