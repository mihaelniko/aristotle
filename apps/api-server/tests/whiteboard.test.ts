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
import { buildApiServer } from '../src/app.js';

// Valid 1x1 transparent PNG
const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const VALID_PNG_BUFFER = Buffer.from(VALID_PNG_BASE64, 'base64');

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

async function createBaseFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-wb-'));
  const mock = new MockRuntimeAdapter({
    scriptedReplies: ['Nice proof tree! Check the base case.', 'Second reply.'],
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
      code: '2IT60',
      name: 'Logic and Set Theory',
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
  const session = sRes.json();

  return { dir, app, addr, quartile, course, session, capturedAttachments };
}

describe('Whiteboard snapshot backend routes & orchestrator attachment resolution', () => {
  it('persists scene JSON + PNG into data/vault and whiteboard_snapshots, lists with hydrated latest.scene, and serves snapshot JSON & PNG', async () => {
    const { dir, app, session, course } = await createBaseFixture();

    // Initially empty
    const emptyRes = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${session.id}/whiteboard/snapshots`,
    });
    expect(emptyRes.statusCode).toBe(200);
    expect(emptyRes.json()).toEqual({ snapshots: [], latest: null });

    // Save first snapshot with data URL prefix
    const scene1 = {
      elements: [
        { id: 'el-1', type: 'rectangle', x: 10, y: 20, width: 120, height: 60 },
      ],
      appState: { viewBackgroundColor: '#ffffff' },
      files: {},
    };
    const save1 = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${session.id}/whiteboard/snapshots`,
      payload: {
        title: 'Induction Base Case',
        scene: scene1,
        pngBase64: `data:image/png;base64,${VALID_PNG_BASE64}`,
      },
    });
    expect(save1.statusCode).toBe(201);
    const snap1 = save1.json();
    expect(snap1.id).toBeTruthy();
    expect(snap1.sessionId).toBe(session.id);
    expect(snap1.courseId).toBe(course.id);
    expect(snap1.title).toBe('Induction Base Case');
    expect(snap1.pngUrl).toBe(`/api/v1/whiteboard/snapshots/${snap1.id}/png`);
    expect(snap1.sceneRelPath).toMatch(/^vault\/2026-2027\/Q2\/2IT60\/.+\.excalidraw\.json$/);
    expect(snap1.pngRelPath).toMatch(/^vault\/2026-2027\/Q2\/2IT60\/.+\.png$/);

    // Verify files physically exist inside dataRoot/vault/...
    const sceneAbs = path.resolve(dir, snap1.sceneRelPath);
    const pngAbs = path.resolve(dir, snap1.pngRelPath);
    expect(fs.existsSync(sceneAbs)).toBe(true);
    expect(fs.existsSync(pngAbs)).toBe(true);
    expect(JSON.parse(fs.readFileSync(sceneAbs, 'utf8'))).toEqual(scene1);
    expect(fs.readFileSync(pngAbs).equals(VALID_PNG_BUFFER)).toBe(true);

    // Save second snapshot with raw base64
    const scene2 = {
      elements: [
        { id: 'el-1', type: 'rectangle', x: 10, y: 20, width: 120, height: 60 },
        { id: 'el-2', type: 'arrow', x: 130, y: 50, points: [[0, 0], [80, 0]] },
      ],
      appState: { viewBackgroundColor: '#121212' },
    };
    const save2 = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${session.id}/whiteboard/snapshots`,
      payload: {
        title: 'Inductive Step',
        scene: scene2,
        pngBase64: VALID_PNG_BASE64,
      },
    });
    expect(save2.statusCode).toBe(201);
    const snap2 = save2.json();

    // GET session snapshots returns ordered list + hydrated latest.scene
    const listRes = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${session.id}/whiteboard/snapshots`,
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json();
    expect(listBody.snapshots).toHaveLength(2);
    expect(listBody.snapshots[0].id).toBe(snap1.id);
    expect(listBody.snapshots[1].id).toBe(snap2.id);
    expect(listBody.latest.id).toBe(snap2.id);
    expect(listBody.latest.scene).toEqual(scene2);

    // GET single snapshot JSON + optional includePngBase64=1
    const getRes = await app.inject({
      method: 'GET',
      url: `/api/v1/whiteboard/snapshots/${snap1.id}?includePngBase64=1`,
    });
    expect(getRes.statusCode).toBe(200);
    const getBody = getRes.json();
    expect(getBody.id).toBe(snap1.id);
    expect(getBody.scene).toEqual(scene1);
    expect(getBody.pngBase64).toBe(VALID_PNG_BASE64);

    // GET single snapshot PNG binary
    const pngRes = await app.inject({
      method: 'GET',
      url: snap1.pngUrl,
    });
    expect(pngRes.statusCode).toBe(200);
    expect(pngRes.headers['content-type']).toMatch(/^image\/png/);
    expect(pngRes.headers['cache-control']).toBe('private, max-age=3600');
    expect(pngRes.rawPayload.equals(VALID_PNG_BUFFER)).toBe(true);

    // Verify aristotle-mcp get_whiteboard_snapshot reads the persisted PNG directly via dataRoot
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
      'get_whiteboard_snapshot',
      {}
    );
    expect(mcpResult.isError).toBe(false);
    expect(mcpResult.content).toContainEqual({
      type: 'image',
      data: VALID_PNG_BASE64,
      mimeType: 'image/png',
    });

    // Path-traversal title is safely sanitized inside vault/2026-2027/Q2/2IT60/
    const traversalSave = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${session.id}/whiteboard/snapshots`,
      payload: {
        title: '../../etc/passwd',
        scene: { elements: [] },
        pngBase64: VALID_PNG_BASE64,
      },
    });
    expect(traversalSave.statusCode).toBe(201);
    const traversalSnap = traversalSave.json();
    expect(traversalSnap.sceneRelPath).toMatch(/^vault\/2026-2027\/Q2\/2IT60\/[^/]+\.excalidraw\.json$/);
    expect(traversalSnap.pngRelPath).toMatch(/^vault\/2026-2027\/Q2\/2IT60\/[^/]+\.png$/);

    // Blank/whitespace-only title transforms cleanly to default 'Sketch'
    const blankTitleSave = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${session.id}/whiteboard/snapshots`,
      payload: {
        title: '   ',
        scene: { elements: [] },
        pngBase64: VALID_PNG_BASE64,
      },
    });
    expect(blankTitleSave.statusCode).toBe(201);
    expect(blankTitleSave.json().title).toBe('Sketch');
  });

  it('rejects non-PNG payloads with 400 ERR_INVALID_PNG and unknown sessions/snapshots with 404', async () => {
    const { app, session } = await createBaseFixture();

    const badPng = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${session.id}/whiteboard/snapshots`,
      payload: {
        title: 'Not a PNG',
        scene: { elements: [] },
        pngBase64: Buffer.from('<html>not a png</html>', 'utf8').toString('base64'),
      },
    });
    expect(badPng.statusCode).toBe(400);
    expect(badPng.json().error).toBe('ERR_INVALID_PNG');

    const badMimeDataUrl = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${session.id}/whiteboard/snapshots`,
      payload: {
        title: 'JPEG disguised',
        scene: { elements: [] },
        pngBase64: `data:image/jpeg;base64,${VALID_PNG_BASE64}`,
      },
    });
    expect(badMimeDataUrl.statusCode).toBe(400);
    expect(badMimeDataUrl.json().error).toBe('ERR_INVALID_PNG');

    const unknownSessionPost = await app.inject({
      method: 'POST',
      url: '/api/v1/sessions/non-existent-session/whiteboard/snapshots',
      payload: {
        title: 'Ghost',
        scene: { elements: [] },
        pngBase64: VALID_PNG_BASE64,
      },
    });
    expect(unknownSessionPost.statusCode).toBe(404);
    expect(unknownSessionPost.json().error).toBe('ERR_SESSION_NOT_FOUND');

    const unknownSessionGet = await app.inject({
      method: 'GET',
      url: '/api/v1/sessions/non-existent-session/whiteboard/snapshots',
    });
    expect(unknownSessionGet.statusCode).toBe(404);
    expect(unknownSessionGet.json().error).toBe('ERR_SESSION_NOT_FOUND');

    const unknownSnapGet = await app.inject({
      method: 'GET',
      url: '/api/v1/whiteboard/snapshots/non-existent-snap',
    });
    expect(unknownSnapGet.statusCode).toBe(404);
    expect(unknownSnapGet.json().error).toBe('ERR_SNAPSHOT_NOT_FOUND');

    const unknownSnapPng = await app.inject({
      method: 'GET',
      url: '/api/v1/whiteboard/snapshots/non-existent-snap/png',
    });
    expect(unknownSnapPng.statusCode).toBe(404);
    expect(unknownSnapPng.json().error).toBe('ERR_SNAPSHOT_NOT_FOUND');
  });

  it('resolves whiteboard attachment PNG from disk on WS turn.send when refId is provided without inline base64Data, and isolates pre-submit timed exam sessions', async () => {
    const { app, addr, quartile, course, session, capturedAttachments } = await createBaseFixture();

    const saveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${session.id}/whiteboard/snapshots`,
      payload: {
        title: 'Automaton Sketch',
        scene: { elements: [{ id: 'n1', type: 'ellipse', x: 0, y: 0 }] },
        pngBase64: VALID_PNG_BASE64,
      },
    });
    expect(saveRes.statusCode).toBe(201);
    const snap = saveRes.json();

    // Connect WS to same session and send turn with refId ONLY (no base64Data)
    const ws = new WebSocket(`${addr.replace('http', 'ws')}/ws/sessions/${session.id}`);
    await new Promise<void>((resolve, reject) => {
      ws.on('error', reject);
      ws.on('message', (raw) => {
        const frame = JSON.parse(raw.toString()) as { type: string };
        if (frame.type === 'session.snapshot') {
          ws.send(
            JSON.stringify({
              type: 'turn.send',
              clientMessageId: 'wb-msg-1',
              text: 'Please critique my automaton sketch.',
              attachments: [
                {
                  kind: 'whiteboard',
                  refId: snap.id,
                  relPath: snap.pngRelPath,
                  mimeType: 'image/png',
                  caption: 'Whiteboard: Automaton Sketch',
                },
              ],
            })
          );
        } else if (frame.type === 'turn.completed') {
          resolve();
        }
      });
    });
    ws.close();

    expect(capturedAttachments).toHaveLength(1);
    expect(capturedAttachments[0]).toHaveLength(1);
    expect(capturedAttachments[0][0]).toEqual({
      kind: 'whiteboard',
      mimeType: 'image/png',
      base64Data: VALID_PNG_BASE64,
      caption: 'Whiteboard: Automaton Sketch',
    });

    // Verify student turn persisted attachment metadata without storing raw base64
    const turns = app.aristotleStore.sessions.listTurns(session.id);
    const studentTurn = turns.find((t) => t.role === 'student');
    expect(studentTurn?.attachments).toEqual([
      {
        kind: 'whiteboard',
        refId: snap.id,
        relPath: snap.pngRelPath,
        mimeType: 'image/png',
        caption: 'Whiteboard: Automaton Sketch',
      },
    ]);

    // Pre-submit ExamPrepTimedSimulation must NOT resolve another session's snapshot
    const examRes = await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course.id}/exams`,
      payload: {
        kind: 'Midterm',
        title: 'Midterm 1',
        examAt: '2027-01-12T09:00:00.000Z',
        allowedAids: 'ClosedBook',
      },
    });
    const exam = examRes.json();
    const timedSessionRes = await app.inject({
      method: 'POST',
      url: '/api/v1/sessions',
      payload: {
        courseId: course.id,
        mode: 'ExamPrepTimedSimulation',
        linkedExamId: exam.id,
      },
    });
    const timedSession = timedSessionRes.json();

    const wsTimed = new WebSocket(`${addr.replace('http', 'ws')}/ws/sessions/${timedSession.id}`);
    await new Promise<void>((resolve, reject) => {
      wsTimed.on('error', reject);
      wsTimed.on('message', (raw) => {
        const frame = JSON.parse(raw.toString()) as { type: string };
        if (frame.type === 'session.snapshot') {
          wsTimed.send(
            JSON.stringify({
              type: 'turn.send',
              clientMessageId: 'wb-msg-timed',
              text: 'Try referencing another session sketch.',
              attachments: [
                {
                  kind: 'whiteboard',
                  refId: snap.id,
                  mimeType: 'image/png',
                  caption: 'Sneaky cross-session sketch',
                },
              ],
            })
          );
        } else if (frame.type === 'turn.completed') {
          resolve();
        }
      });
    });
    wsTimed.close();

    expect(capturedAttachments).toHaveLength(2);
    expect(capturedAttachments[1][0].base64Data).toBeUndefined();

    // Also ensure cross-course snapshot is not resolved in another course's session
    const c2Res = await app.inject({
      method: 'POST',
      url: '/api/v1/courses',
      payload: {
        quartileId: quartile.id,
        code: '2IS50',
        name: 'Data Structures',
        ects: 5,
        archetype: 'MathTheory',
      },
    });
    expect(c2Res.statusCode).toBe(201);
    const course2 = c2Res.json();
    const s2Res = await app.inject({
      method: 'POST',
      url: '/api/v1/sessions',
      payload: {
        courseId: course2.id,
        mode: 'LectureLearning',
      },
    });
    expect(s2Res.statusCode).toBe(201);
    const session2 = s2Res.json();

    const wsCourse2 = new WebSocket(`${addr.replace('http', 'ws')}/ws/sessions/${session2.id}`);
    await new Promise<void>((resolve, reject) => {
      wsCourse2.on('error', reject);
      wsCourse2.on('message', (raw) => {
        const frame = JSON.parse(raw.toString()) as { type: string };
        if (frame.type === 'session.snapshot') {
          wsCourse2.send(
            JSON.stringify({
              type: 'turn.send',
              clientMessageId: 'wb-msg-cross-course',
              text: 'Cross-course snapshot test.',
              attachments: [
                {
                  kind: 'whiteboard',
                  refId: snap.id,
                  mimeType: 'image/png',
                  caption: 'Cross-course sketch',
                },
              ],
            })
          );
        } else if (frame.type === 'turn.completed') {
          resolve();
        }
      });
    });
    wsCourse2.close();

    expect(capturedAttachments).toHaveLength(3);
    expect(capturedAttachments[2][0].base64Data).toBeUndefined();
  });
});
