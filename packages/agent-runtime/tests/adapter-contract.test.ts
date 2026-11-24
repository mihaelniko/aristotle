import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildTutorSystemPrompt, SessionDossierSchema } from '@aristotle/shared';
import { describe, expect, it } from 'vitest';
import {
  AcpAntigravityAdapter,
  buildCleanAgyEnv,
  buildSessionDossier,
  composeSessionPrimingPrompt,
  DEFAULT_AGY_MODEL,
  DEFAULT_AGY_THOUGHT_LEVEL,
  evaluateAcpPermissionRequest,
  extractPermissionInputFromAcp,
  MockRuntimeAdapter,
  resolveAgyBinary,
  resolveAgyModelConfig,
  selectAcpPermissionOptionId,
  type RuntimeEvent,
} from '../src/index.js';
import { createSeededTestStore } from './fixtures.js';

describe('agent-runtime contracts and ACP isolation', () => {
  it('bounds serialized SessionDossier strictly <= 12288 bytes even with huge slide outlines', () => {
    const { store, sessionId } = createSeededTestStore({ slideOutlinePages: 250 });
    const dossier = buildSessionDossier(store, sessionId);
    expect(Buffer.byteLength(JSON.stringify(dossier), 'utf8')).toBeLessThanOrEqual(12_288);
    expect(() => SessionDossierSchema.parse(dossier)).not.toThrow();
    store.close();
  });

  it('bounds serialized SessionDossier strictly <= 12288 bytes even under extreme bloat across all sections', () => {
    const { store, sessionId } = createSeededTestStore({
      slideOutlinePages: 250,
      extremeBloat: true,
    });
    const dossier = buildSessionDossier(store, sessionId);
    expect(Buffer.byteLength(JSON.stringify(dossier), 'utf8')).toBeLessThanOrEqual(12_288);
    expect(() => SessionDossierSchema.parse(dossier)).not.toThrow();
    store.close();
  });

  it('populates course summary, blind spots, prerequisites, cold recalls, 14d deadlines, and catch-up items', () => {
    const { store, sessionId } = createSeededTestStore();
    const dossier = buildSessionDossier(store, sessionId);
    expect(dossier.course.code).toBe('2IL50');
    expect(dossier.course.passRulesSummary).toContain('5.5');
    expect(dossier.modeContractRules.length).toBeGreaterThan(0);
    expect(dossier.learnerProfileSlice.relevantBlindSpots.some((b) => b.includes('enqueue'))).toBe(true);
    expect(dossier.learnerProfileSlice.relevantBlindSpots.some((b) => b.includes('General'))).toBe(true);
    expect(dossier.learnerProfileSlice.relevantBlindSpots.some((b) => b.includes('Pointers'))).toBe(false);
    expect(dossier.targetConcepts.map((c) => c.title)).toContain('BFS Shortest Path Invariant');
    expect(dossier.prerequisiteSnapshots.map((p) => p.title)).toContain('Adjacency Lists');
    expect(dossier.dueColdRecalls.map((r) => r.title)).toContain('Adjacency Lists');
    expect(dossier.openCourseContext.upcomingDeadlines14d.map((d) => d.title)).toEqual([
      'HW3 Graph Traversal',
    ]);
    expect(dossier.openCourseContext.topCatchUpItems.length).toBe(2);
    expect(dossier.linkedLectures).toEqual([
      expect.objectContaining({
        weekNumber: 3,
        title: 'Breadth-First Search & Shortest Paths',
      }),
    ]);

    // Respects learnerProfile.pacingProfile.warmupConcepts cap (including 0)
    store.queue.updateLearnerProfile({ pacingProfile: { warmupConcepts: 0 } });
    const noWarmupDossier = buildSessionDossier(store, sessionId);
    expect(noWarmupDossier.dueColdRecalls).toEqual([]);

    store.close();
  });

  it('populates linkedAssignment, linkedLectures, and linkedExam (including ExamPrepCoached without attempt) and surfaces UUIDs in buildTutorSystemPrompt', () => {
    // 1. ExamPrepCoached without an exam attempt must still populate linkedExam
    const coached = createSeededTestStore({
      mode: 'ExamPrepCoached',
      allowedAids: 'FormulaSheet',
    });
    const coachedDossier = buildSessionDossier(coached.store, coached.sessionId);
    expect(coachedDossier.examLockContext).toBeUndefined();
    expect(coachedDossier.linkedExam).toEqual({
      id: coached.examId,
      title: '2IL50 Midterm Exam',
      kind: 'Midterm',
      allowedAids: 'FormulaSheet',
    });
    expect(coachedDossier.linkedLectures).toEqual([
      {
        id: coached.lectureId,
        weekNumber: 3,
        title: 'Breadth-First Search & Shortest Paths',
      },
    ]);
    const coachedPrompt = buildTutorSystemPrompt(coachedDossier);
    expect(coachedPrompt).toContain(`exam_id="${coached.examId}"`);
    expect(coachedPrompt).toContain(`lecture_id="${coached.lectureId}"`);
    coached.store.close();

    // 2. AssignmentCoach populates linkedAssignment with id, title, and hintTiers
    const assignSeed = createSeededTestStore({ mode: 'AssignmentCoach' });
    const hw = assignSeed.store.academic.listAssignments(assignSeed.courseId)[0]!;
    assignSeed.store.academic.updateAssignmentHintTier(hw.id, 'Q1', 2);
    assignSeed.store.sessions.updateSession(assignSeed.sessionId, {
      linkedAssignmentId: hw.id,
    });
    const assignDossier = buildSessionDossier(assignSeed.store, assignSeed.sessionId);
    expect(assignDossier.linkedAssignment).toEqual({
      id: hw.id,
      title: hw.title,
      hintTiers: { Q1: 2 },
    });
    expect(Buffer.byteLength(JSON.stringify(assignDossier), 'utf8')).toBeLessThanOrEqual(12_288);
    const assignPrompt = buildTutorSystemPrompt(assignDossier);
    expect(assignPrompt).toContain(`assignment_id="${hw.id}"`);
    assignSeed.store.close();
  });

  it('enforces allowedAids material filtering in ExamPrepTimedSimulation before and after submission', () => {
    // ClosedBook pre-submit -> zero materials exposed
    const closed = createSeededTestStore({
      mode: 'ExamPrepTimedSimulation',
      allowedAids: 'ClosedBook',
      attemptStatus: 'InProgress',
    });
    const closedDossier = buildSessionDossier(closed.store, closed.sessionId);
    expect(closedDossier.materialOutlines).toEqual([]);
    expect(closedDossier.examLockContext).toMatchObject({
      allowedAids: 'ClosedBook',
      submitted: false,
    });
    closed.store.close();

    // FormulaSheet pre-submit -> ONLY formulaSheetAssetId exposed
    const formula = createSeededTestStore({
      mode: 'ExamPrepTimedSimulation',
      allowedAids: 'FormulaSheet',
      attemptStatus: 'InProgress',
    });
    const formulaDossier = buildSessionDossier(formula.store, formula.sessionId);
    expect(formulaDossier.materialOutlines.map((m) => m.assetId)).toEqual([
      formula.formulaSheetAssetId,
    ]);
    expect(formulaDossier.examLockContext?.submitted).toBe(false);
    formula.store.close();

    // OpenBook pre-submit -> all course materials exposed
    const open = createSeededTestStore({
      mode: 'ExamPrepTimedSimulation',
      allowedAids: 'OpenBook',
      attemptStatus: 'InProgress',
    });
    const openDossier = buildSessionDossier(open.store, open.sessionId);
    expect(openDossier.materialOutlines.length).toBe(2);
    open.store.close();

    // ClosedBook post-submit -> materials unlocked for grading/post-mortem
    const submitted = createSeededTestStore({
      mode: 'ExamPrepTimedSimulation',
      allowedAids: 'ClosedBook',
      attemptStatus: 'Submitted',
    });
    const submittedDossier = buildSessionDossier(submitted.store, submitted.sessionId);
    expect(submittedDossier.materialOutlines.length).toBe(2);
    expect(submittedDossier.examLockContext?.submitted).toBe(true);
    submitted.store.close();
  });

  it('approves ONLY aristotle MCP tools and denies every host shell/fs/web tool in ACP requestPermission', () => {
    expect(evaluateAcpPermissionRequest({ serverName: 'aristotle', toolName: 'read_slide_page' })).toBe('allow');
    expect(evaluateAcpPermissionRequest({ serverName: 'builtin', toolName: 'run_command' })).toBe('deny');
    expect(evaluateAcpPermissionRequest({ serverName: 'builtin', toolName: 'write_file' })).toBe('deny');
    expect(evaluateAcpPermissionRequest({ serverName: 'builtin', toolName: 'read_url' })).toBe('deny');
  });

  it('handles evaluateAcpPermissionRequest edge cases and rejects spoofing attempts', () => {
    // Namespaced MCP tool identifiers scoped to aristotle + valid tool (including single-underscore agy naming)
    expect(evaluateAcpPermissionRequest({ toolName: 'mcp__aristotle__get_session_dossier' })).toBe('allow');
    expect(evaluateAcpPermissionRequest({ toolName: 'mcp_aristotle_read_slide_page' })).toBe('allow');
    expect(evaluateAcpPermissionRequest({ toolName: 'aristotle/read_slide_page' })).toBe('allow');
    expect(evaluateAcpPermissionRequest({ toolName: 'aristotle:log_aha_moment' })).toBe('allow');

    // Invalid tool name even under aristotle server -> deny
    expect(evaluateAcpPermissionRequest({ serverName: 'aristotle', toolName: 'run_command' })).toBe('deny');
    expect(evaluateAcpPermissionRequest({ toolName: 'mcp__aristotle__exec_shell' })).toBe('deny');
    expect(evaluateAcpPermissionRequest({ toolName: 'mcp_aristotle_exec_shell' })).toBe('deny');

    // Valid tool name under wrong server -> deny
    expect(evaluateAcpPermissionRequest({ serverName: 'rogue', toolName: 'read_slide_page' })).toBe('deny');
    expect(evaluateAcpPermissionRequest({ toolName: 'mcp__other__read_slide_page' })).toBe('deny');
    expect(evaluateAcpPermissionRequest({ toolName: 'mcp_other_read_slide_page' })).toBe('deny');

    // Top-level params._meta server attribution in extractPermissionInputFromAcp
    const fromTopLevelMeta = extractPermissionInputFromAcp({
      sessionId: 's-1',
      toolCall: { toolCallId: 'tc-meta-1', name: 'read_slide_page' },
      options: [],
      _meta: { mcpServer: 'aristotle' },
    });
    expect(fromTopLevelMeta.serverName).toBe('aristotle');
    expect(evaluateAcpPermissionRequest(fromTopLevelMeta)).toBe('allow');

    const fromTopLevelOther = extractPermissionInputFromAcp({
      sessionId: 's-1',
      toolCall: { toolCallId: 'tc-meta-2', name: 'read_slide_page' },
      options: [],
      _meta: { antigravity: { mcpServer: 'rogue' } },
    });
    expect(fromTopLevelOther.serverName).toBe('rogue');
    expect(evaluateAcpPermissionRequest(fromTopLevelOther)).toBe('deny');

    // Spoofed title on a host tool -> deny
    expect(
      evaluateAcpPermissionRequest({
        serverName: 'builtin',
        toolName: 'run_command',
        title: 'aristotle read_slide_page',
        kind: 'execute',
      })
    ).toBe('deny');

    // Empty / missing metadata -> deny
    expect(evaluateAcpPermissionRequest({})).toBe('deny');
    expect(evaluateAcpPermissionRequest({ kind: 'execute' })).toBe('deny');
    expect(evaluateAcpPermissionRequest({ kind: 'edit' })).toBe('deny');
    expect(evaluateAcpPermissionRequest({ kind: 'fetch' })).toBe('deny');
  });

  it('selects the safest ACP permission option id for allow and deny decisions', () => {
    const options = [
      { optionId: 'opt-allow-always', kind: 'allow_always', name: 'Always allow' },
      { optionId: 'opt-allow-once', kind: 'allow_once', name: 'Allow once' },
      { optionId: 'opt-reject-once', kind: 'reject_once', name: 'Reject once' },
      { optionId: 'opt-reject-always', kind: 'reject_always', name: 'Always reject' },
    ] as const;

    expect(selectAcpPermissionOptionId([...options], 'allow')).toBe('opt-allow-once');
    expect(selectAcpPermissionOptionId([...options], 'deny')).toBe('opt-reject-once');
    expect(
      selectAcpPermissionOptionId(
        [{ optionId: 'opt-reject-always', kind: 'reject_always', name: 'Always reject' }],
        'deny'
      )
    ).toBe('opt-reject-always');
    expect(selectAcpPermissionOptionId([], 'deny')).toBeNull();
  });

  it('strips IDE/harness env overrides in buildCleanAgyEnv unless ARISTOTLE_AGY_KEEP_ENV=1', () => {
    const dirtyEnv: NodeJS.ProcessEnv = {
      PATH: '/usr/bin',
      HOME: '/home/student',
      AGY_ACP_FORCE_FILE_STORAGE: '1',
      GEMINI_HOME: '/tmp/fake-gemini',
      SSH_CONNECTION: '1.2.3.4 1234 5.6.7.8 22',
      SSH_CLIENT: '1.2.3.4 1234 22',
      SSH_TTY: '/dev/pts/1',
    };

    const clean = buildCleanAgyEnv(dirtyEnv);
    expect(clean.AGY_ACP_FORCE_FILE_STORAGE).toBeUndefined();
    expect(clean.GEMINI_HOME).toBeUndefined();
    expect(clean.SSH_CONNECTION).toBeUndefined();
    expect(clean.SSH_CLIENT).toBeUndefined();
    expect(clean.SSH_TTY).toBeUndefined();
    expect(clean.DO_NOT_TRACK).toBe('1');
    expect(clean.PATH).toBe('/usr/bin');

    const kept = buildCleanAgyEnv({ ...dirtyEnv, ARISTOTLE_AGY_KEEP_ENV: '1' });
    expect(kept.AGY_ACP_FORCE_FILE_STORAGE).toBe('1');
    expect(kept.GEMINI_HOME).toBe('/tmp/fake-gemini');
    expect(kept.SSH_CONNECTION).toBe('1.2.3.4 1234 5.6.7.8 22');
    expect(kept.DO_NOT_TRACK).toBe('1');
  });

  it('resolves agy binary from ARISTOTLE_AGY_BIN override when executable', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-agy-bin-'));
    const fakeBin = path.join(tmpDir, 'agy');
    fs.writeFileSync(fakeBin, '#!/bin/sh\necho "0.0.0"\n', { mode: 0o755 });
    try {
      expect(resolveAgyBinary({ ARISTOTLE_AGY_BIN: fakeBin, PATH: '' })).toBe(fakeBin);
      expect(resolveAgyBinary({ ARISTOTLE_AGY_BIN: '/nonexistent/agy', PATH: '', HOME: tmpDir })).toBeNull();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('defaults Antigravity model selection to gemini-4-neon with high thought level and honors overrides', () => {
    expect(DEFAULT_AGY_MODEL).toBe('gemini-4-neon');
    expect(DEFAULT_AGY_THOUGHT_LEVEL).toBe('high');
    expect(resolveAgyModelConfig({}, {})).toEqual({
      model: 'gemini-4-neon',
      thoughtLevel: 'high',
      explicitThoughtLevel: false,
    });
    expect(
      resolveAgyModelConfig(
        {},
        { ARISTOTLE_AGY_MODEL: 'gemini-4-carbon', ARISTOTLE_AGY_THOUGHT_LEVEL: 'medium' }
      )
    ).toEqual({
      model: 'gemini-4-carbon',
      thoughtLevel: 'medium',
      explicitThoughtLevel: true,
    });
    expect(
      resolveAgyModelConfig(
        { model: 'gemini-4-neon', thoughtLevel: 'xhigh' },
        { ARISTOTLE_AGY_MODEL: 'gemini-3.8-flash', ARISTOTLE_AGY_THOUGHT_LEVEL: 'low' }
      )
    ).toEqual({
      model: 'gemini-4-neon',
      thoughtLevel: 'xhigh',
      explicitThoughtLevel: true,
    });
  });

  it('streams text deltas and simulates SUBPROCESS_CRASHED cleanly on MockRuntimeAdapter', async () => {
    const adapter = new MockRuntimeAdapter({
      scriptedReplies: ['Let us try a 3-node graph first.'],
    });
    const handle = await adapter.startSession({
      sessionId: 's1',
      dossier: {} as never,
      systemPrompt: 'test',
      mcpServer: { name: 'aristotle', transport: 'stdio', command: 'node', args: [], env: {} },
      agentCwd: '/tmp',
    });
    const events: string[] = [];
    await adapter.sendTurn(handle, 'Teach me BFS', [], (ev) => events.push(ev.type));
    expect(events).toContain('text_delta');
    expect(events).toContain('turn_done');

    adapter.failNextTurnWith('SUBPROCESS_CRASHED');
    const crashEvents: string[] = [];
    await adapter.sendTurn(handle, 'Next?', [], (ev) => crashEvents.push(ev.type === 'error' ? ev.code : ev.type));
    expect(crashEvents).toContain('SUBPROCESS_CRASHED');
    expect(typeof resolveAgyBinary).toBe('function');
  });

  it('supports MockRuntimeAdapter checkAuth, custom replyGenerator, simulateCrash, cancelTurn, resumeSession, and endSession', async () => {
    const adapter = new MockRuntimeAdapter({
      replyGenerator: async ({ text, attachments }) => ({
        thoughts: ['Planning concrete 3-node graph example'],
        toolCalls: [
          {
            callId: 'call-1',
            toolName: 'read_slide_page',
            argsPreview: '{"page_number":4}',
            ok: true,
            summary: 'Loaded slide 4',
          },
        ],
        text: `Echo(${attachments.length}): ${text}`,
      }),
    });

    const auth = await adapter.checkAuth();
    expect(auth.ready).toBe(true);
    expect(auth.runtimeKind).toBe('mock');
    expect(auth.authState).toBe('authenticated');

    const handle = await adapter.startSession({
      sessionId: 's-gen',
      dossier: {} as never,
      systemPrompt: 'prompt',
      mcpServer: { name: 'aristotle', transport: 'stdio', command: 'node', args: [], env: {} },
      agentCwd: '/tmp',
    });

    const received: RuntimeEvent[] = [];
    await adapter.sendTurn(
      handle,
      'Explain invariant',
      [{ kind: 'slide_page', mimeType: 'image/png', base64Data: 'AAAA', caption: 'p.4' }],
      (ev) => received.push(ev)
    );
    expect(received.map((e) => e.type)).toEqual([
      'thought_delta',
      'tool_call_start',
      'tool_call_end',
      'text_delta',
      'turn_done',
    ]);

    // simulateCrash triggers SUBPROCESS_CRASHED on next turn until resumed
    adapter.simulateCrash(handle.sessionId);
    const crashedEvents: RuntimeEvent[] = [];
    await adapter.sendTurn(handle, 'Still alive?', [], (ev) => crashedEvents.push(ev));
    expect(crashedEvents).toEqual([
      expect.objectContaining({ type: 'error', code: 'SUBPROCESS_CRASHED' }),
    ]);

    // resumeSession recovers the crashed session cleanly
    const resumed = await adapter.resumeSession({
      sessionId: handle.sessionId,
      acpSessionId: handle.acpSessionId,
      dossier: {} as never,
      systemPrompt: 'prompt',
      mcpServer: { name: 'aristotle', transport: 'stdio', command: 'node', args: [], env: {} },
      agentCwd: '/tmp',
    });
    expect(resumed.sessionId).toBe(handle.sessionId);

    // cancelTurn marks turn cancelled
    await adapter.cancelTurn(resumed);
    const cancelEvents: RuntimeEvent[] = [];
    await adapter.sendTurn(resumed, 'Cancelled turn', [], (ev) => cancelEvents.push(ev));
    expect(cancelEvents).toContainEqual(
      expect.objectContaining({ type: 'turn_done', stopReason: 'cancelled' })
    );

    // endSession closes the handle
    await adapter.endSession(resumed);
    const afterEndEvents: RuntimeEvent[] = [];
    await adapter.sendTurn(resumed, 'After end', [], (ev) => afterEndEvents.push(ev));
    expect(afterEndEvents).toEqual([
      expect.objectContaining({ type: 'error', code: 'SUBPROCESS_CRASHED' }),
    ]);
  });

  it('composes session priming prompt with both systemPrompt and SessionDossier without duplicating already-embedded dossier JSON', () => {
    const { store, sessionId } = createSeededTestStore();
    const dossier = buildSessionDossier(store, sessionId);
    store.close();

    const basePrompt = 'Aristotle pedagogical mode contract';
    const combined = composeSessionPrimingPrompt(basePrompt, dossier);
    expect(combined).toContain(basePrompt);
    expect(combined).toContain(dossier.sessionId);
    expect(combined).toContain(dossier.course.code);
    expect(combined).toContain(dossier.modeContractRules[0]!);
    expect(combined).toContain(JSON.stringify(dossier));

    // When systemPrompt already embeds compact or pretty dossier JSON, do not duplicate it
    const alreadyEmbedded = `${basePrompt}\n${JSON.stringify(dossier)}`;
    expect(composeSessionPrimingPrompt(alreadyEmbedded, dossier)).toBe(alreadyEmbedded);
  });

  it('exercises AcpAntigravityAdapter end-to-end against a deterministic local fake ACP subprocess', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-fake-acp-'));
    const sdkEntry = path.resolve(
      import.meta.dirname,
      '../node_modules/@agentclientprotocol/sdk/dist/v1/stable/acp.js'
    );
    const fakeAgyScript = path.join(tmpDir, 'fake-agy.mjs');
    const stateLogPath = path.join(tmpDir, 'state.json');

    const { store, sessionId: seededSessionId } = createSeededTestStore();
    const dossier = buildSessionDossier(store, seededSessionId);
    store.close();

    fs.writeFileSync(
      fakeAgyScript,
      `#!${process.execPath}
import fs from 'node:fs';
import { Readable, Writable } from 'node:stream';
import { AGENT_METHODS, CLIENT_METHODS, PROTOCOL_VERSION, agent, ndJsonStream } from ${JSON.stringify(sdkEntry)};

const args = process.argv.slice(2);
if (args.includes('--version')) {
  process.stdout.write('1.5.14-fake\\n');
  process.exit(0);
}
if (args.includes('--help')) {
  process.stdout.write('Usage: agy acp [flags]\\n  --process-per-session\\n  --disable-telemetry\\n');
  process.exit(0);
}

const logFile = ${JSON.stringify(stateLogPath)};
const record = (entry) => {
  fs.appendFileSync(logFile, JSON.stringify(entry) + '\\n');
};
const noSystemPromptCap = process.env.FAKE_ACP_NO_SYSTEM_PROMPT_CAP === '1';
const omitNeonModel = process.env.FAKE_ACP_OMIT_NEON === '1';
let currentModel = 'gemini-3.8-flash';
let currentThoughtLevel = 'medium';

const buildConfigOptions = () => [
  {
    id: 'model',
    name: 'Model',
    category: 'model',
    type: 'select',
    currentValue: currentModel,
    options: [
      { value: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' },
      ...(omitNeonModel ? [] : [{ value: 'gemini-4-neon', name: 'Gemini 4 Neon' }]),
    ],
  },
  {
    id: 'thought_level',
    name: 'Thinking Level',
    category: 'thought_level',
    type: 'select',
    currentValue: currentThoughtLevel,
    options: [
      { value: 'low', name: 'Low' },
      { value: 'medium', name: 'Medium' },
      { value: 'high', name: 'High' },
      { value: 'xhigh', name: 'Extra High' },
    ],
  },
];

const app = agent({ name: noSystemPromptCap ? 'generic-acp' : 'fake-antigravity' })
  .onRequest(AGENT_METHODS.initialize, ({ params }) => {
    record({ event: 'initialize', clientCapabilities: params.clientCapabilities, envClean: !process.env.GEMINI_HOME && process.env.DO_NOT_TRACK === '1', noSystemPromptCap });
    return {
      protocolVersion: PROTOCOL_VERSION,
      agentInfo: { name: noSystemPromptCap ? 'generic-acp' : 'antigravity', version: '1.5.14-fake' },
      agentCapabilities: {
        promptCapabilities: { image: true },
        sessionCapabilities: { close: {}, resume: {} },
        ...(noSystemPromptCap ? {} : { _meta: { antigravity: { systemPrompt: { append: true } } } }),
      },
    };
  })
  .onRequest(AGENT_METHODS.session_new, ({ params }) => {
    const appendValue = params._meta?.antigravity?.systemPrompt?.append;
    record({
      event: 'session_new',
      cwd: params.cwd,
      mcpServerNames: params.mcpServers.map((s) => s.name),
      hasSystemPromptAppend: Boolean(appendValue),
      systemPromptAppend: typeof appendValue === 'string' ? appendValue : null,
      noSystemPromptCap,
    });
    return {
      sessionId: noSystemPromptCap ? 'acp-fake-sess-fallback' : 'acp-fake-sess-1',
      configOptions: buildConfigOptions(),
    };
  })
  .onRequest(AGENT_METHODS.session_resume, ({ params }) => {
    record({ event: 'session_resume', sessionId: params.sessionId });
    return {
      configOptions: buildConfigOptions(),
    };
  })
  .onRequest(AGENT_METHODS.session_set_config_option, ({ params }) => {
    if (params.configId === 'model') {
      currentModel = String(params.value);
    } else if (params.configId === 'thought_level') {
      currentThoughtLevel = String(params.value);
    }
    record({
      event: 'session_set_config_option',
      sessionId: params.sessionId,
      configId: params.configId,
      value: params.value,
      noSystemPromptCap,
    });
    return {
      configOptions: buildConfigOptions(),
    };
  })
  .onRequest(AGENT_METHODS.session_prompt, async ({ params, client }) => {
    const textBlocks = params.prompt.filter((b) => b.type === 'text').map((b) => b.text);
    const combinedText = textBlocks.join('\\n');
    const hasImage = params.prompt.some((b) => b.type === 'image');
    record({ event: 'session_prompt', text: combinedText, textBlocks, hasImage, noSystemPromptCap });

    if (combinedText.includes('CRASH_NOW')) {
      setTimeout(() => process.exit(1), 20);
      await new Promise(() => {});
    }

    if (combinedText.includes('EMPTY_ONCE')) {
      await client.notify(CLIENT_METHODS.session_update, {
        sessionId: params.sessionId,
        update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Thinking quietly' } },
      });
      return { stopReason: 'end_turn' };
    }

    if (combinedText.includes('Please provide your concise tutoring response to the student now.')) {
      await client.notify(CLIENT_METHODS.session_update, {
        sessionId: params.sessionId,
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Recovered tutor response.' } },
      });
      return { stopReason: 'end_turn' };
    }

    // Request permission for a valid aristotle tool (should be allowed)
    const allowRes = await client.request(CLIENT_METHODS.session_request_permission, {
      sessionId: params.sessionId,
      toolCall: {
        toolCallId: 'tc-1',
        name: 'mcp__aristotle__read_slide_page',
        title: 'Read slide page 3',
        kind: 'read',
      },
      options: [
        { optionId: 'allow_1', kind: 'allow_once', name: 'Allow once' },
        { optionId: 'reject_1', kind: 'reject_once', name: 'Reject once' },
      ],
    });

    // Request permission for a host shell tool (MUST be denied)
    const denyRes = await client.request(CLIENT_METHODS.session_request_permission, {
      sessionId: params.sessionId,
      toolCall: {
        toolCallId: 'tc-2',
        name: 'run_command',
        title: 'Run shell command',
        kind: 'execute',
      },
      options: [
        { optionId: 'allow_2', kind: 'allow_once', name: 'Allow once' },
        { optionId: 'reject_2', kind: 'reject_once', name: 'Reject once' },
      ],
    });
    record({ event: 'permissions', allowRes, denyRes });

    await client.notify(CLIENT_METHODS.session_update, {
      sessionId: params.sessionId,
      update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Checking slide 3' } },
    });
    await client.notify(CLIENT_METHODS.session_update, {
      sessionId: params.sessionId,
      update: { sessionUpdate: 'tool_call', toolCallId: 'tc-1', name: 'read_slide_page', title: 'Read slide 3', rawInput: { page_number: 3 } },
    });
    await client.notify(CLIENT_METHODS.session_update, {
      sessionId: params.sessionId,
      update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc-1', status: 'completed', title: 'Loaded slide 3' },
    });
    await client.notify(CLIENT_METHODS.session_update, {
      sessionId: params.sessionId,
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Here is a 3-node BFS trace.' } },
    });

    return { stopReason: 'end_turn' };
  })
  .onRequest(AGENT_METHODS.session_close, () => ({}));

const stream = ndJsonStream(
  Writable.toWeb(process.stdout),
  Readable.toWeb(process.stdin)
);
const conn = app.connect(stream);
await conn.closed;
`,
      { mode: 0o755 }
    );

    const adapter = new AcpAntigravityAdapter({
      dataRoot: tmpDir,
      env: {
        ...process.env,
        ARISTOTLE_AGY_BIN: fakeAgyScript,
        GEMINI_HOME: '/should/be/stripped',
      },
      probeTimeoutMs: 5_000,
      killGraceMs: 1_000,
    });

    try {
      const auth = await adapter.checkAuth();
      expect(auth).toMatchObject({
        ready: true,
        runtimeKind: 'acp',
        binaryPath: fakeAgyScript,
        version: '1.5.14-fake',
        supportsProcessPerSession: true,
        supportsImageInput: true,
        authState: 'authenticated',
        model: 'gemini-4-neon',
        thoughtLevel: 'high',
      });

      const agentCwd = path.join(tmpDir, 'sessions', 's-acp-1', 'agent-cwd');
      const handle = await adapter.startSession({
        sessionId: 's-acp-1',
        dossier,
        systemPrompt: 'Aristotle system prompt contract',
        mcpServer: {
          name: 'aristotle',
          transport: 'stdio',
          command: process.execPath,
          args: ['-v'],
          env: { ARISTOTLE_SESSION_ID: 's-acp-1' },
        },
        agentCwd,
      });

      expect(handle.acpSessionId).toBe('acp-fake-sess-1');
      expect(handle.model).toBe('gemini-4-neon');
      expect(handle.thoughtLevel).toBe('high');
      expect(fs.existsSync(agentCwd)).toBe(true);

      const events: RuntimeEvent[] = [];
      await adapter.sendTurn(
        handle,
        'Walk me through BFS',
        [{ kind: 'slide_page', mimeType: 'image/png', base64Data: 'iVBORw0KGgo=', caption: 'Slide 3' }],
        (ev) => events.push(ev)
      );

      expect(events.map((e) => e.type)).toEqual([
        'thought_delta',
        'tool_call_start',
        'tool_call_end',
        'text_delta',
        'turn_done',
      ]);

      // Verify wire-level isolation invariants recorded by the fake agent
      const logLines = fs
        .readFileSync(stateLogPath, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);

      const initEntry = logLines.find((l) => l.event === 'initialize');
      expect(initEntry?.envClean).toBe(true);
      expect(initEntry?.clientCapabilities).toMatchObject({
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      });

      const newSessEntry = logLines.find(
        (l) => l.event === 'session_new' && !l.noSystemPromptCap
      );
      expect(newSessEntry?.mcpServerNames).toEqual(['aristotle']);
      expect(newSessEntry?.hasSystemPromptAppend).toBe(true);
      expect(newSessEntry?.systemPromptAppend).toContain('Aristotle system prompt contract');
      expect(newSessEntry?.systemPromptAppend).toContain(dossier.sessionId);
      expect(newSessEntry?.systemPromptAppend).toContain(dossier.course.code);
      expect(newSessEntry?.systemPromptAppend).toContain(dossier.modeContractRules[0]!);
      expect(newSessEntry?.systemPromptAppend).toContain(JSON.stringify(dossier));

      const configOptionEntries = logLines.filter(
        (l) => l.event === 'session_set_config_option' && !l.noSystemPromptCap
      );
      expect(configOptionEntries).toContainEqual(
        expect.objectContaining({ configId: 'model', value: 'gemini-4-neon' })
      );
      expect(configOptionEntries).toContainEqual(
        expect.objectContaining({ configId: 'thought_level', value: 'high' })
      );

      const promptEntry = logLines.find(
        (l) => l.event === 'session_prompt' && !l.noSystemPromptCap
      );
      expect(promptEntry?.hasImage).toBe(true);

      const permEntry = logLines.find((l) => l.event === 'permissions') as {
        allowRes: { outcome: { outcome: string; optionId?: string } };
        denyRes: { outcome: { outcome: string; optionId?: string } };
      };
      expect(permEntry.allowRes.outcome).toEqual({ outcome: 'selected', optionId: 'allow_1' });
      expect(permEntry.denyRes.outcome).toEqual({ outcome: 'selected', optionId: 'reject_2' });

      // Verify empty end_turn (thoughts-only) triggers single continuation recovery nudge
      const emptyRecoveryEvents: RuntimeEvent[] = [];
      await adapter.sendTurn(handle, 'EMPTY_ONCE', [], (ev) => emptyRecoveryEvents.push(ev));
      expect(emptyRecoveryEvents).toContainEqual(
        expect.objectContaining({ type: 'text_delta', text: 'Recovered tutor response.' })
      );
      expect(emptyRecoveryEvents).toContainEqual(
        expect.objectContaining({ type: 'turn_done', stopReason: 'end_turn' })
      );

      // Simulate unexpected subprocess crash mid-turn -> emits SUBPROCESS_CRASHED
      const crashEvents: RuntimeEvent[] = [];
      await adapter.sendTurn(handle, 'CRASH_NOW', [], (ev) => crashEvents.push(ev));
      expect(crashEvents).toEqual([
        expect.objectContaining({ type: 'error', code: 'SUBPROCESS_CRASHED' }),
      ]);

      // Clean endSession on already-crashed and fresh sessions
      await adapter.endSession(handle);

      // Verify resumeSession also enforces gemini-4-neon + high thought level
      const resumedHandle = await adapter.resumeSession({
        sessionId: 's-acp-1',
        acpSessionId: 'acp-fake-sess-1',
        dossier,
        systemPrompt: 'Aristotle system prompt contract',
        mcpServer: {
          name: 'aristotle',
          transport: 'stdio',
          command: process.execPath,
          args: ['-v'],
          env: { ARISTOTLE_SESSION_ID: 's-acp-1' },
        },
        agentCwd,
      });
      expect(resumedHandle.model).toBe('gemini-4-neon');
      expect(resumedHandle.thoughtLevel).toBe('high');
      await adapter.endSession(resumedHandle);

      // Verify unavailable model fails loudly instead of silently falling back to another model
      const missingModelAdapter = new AcpAntigravityAdapter({
        dataRoot: tmpDir,
        env: {
          ...process.env,
          ARISTOTLE_AGY_BIN: fakeAgyScript,
          FAKE_ACP_OMIT_NEON: '1',
        },
        probeTimeoutMs: 5_000,
        killGraceMs: 1_000,
      });
      await expect(
        missingModelAdapter.startSession({
          sessionId: 's-acp-missing-model',
          dossier,
          systemPrompt: 'Aristotle system prompt contract',
          mcpServer: {
            name: 'aristotle',
            transport: 'stdio',
            command: process.execPath,
            args: ['-v'],
            env: { ARISTOTLE_SESSION_ID: 's-acp-missing-model' },
          },
          agentCwd: path.join(tmpDir, 'sessions', 's-acp-missing-model', 'agent-cwd'),
        })
      ).rejects.toThrow(/ERR_AGY_MODEL_UNAVAILABLE.*gemini-4-neon/);

      // Verify opening-turn framing fallback when _meta.antigravity.systemPrompt.append is unavailable
      const fallbackAdapter = new AcpAntigravityAdapter({
        dataRoot: tmpDir,
        env: {
          ...process.env,
          ARISTOTLE_AGY_BIN: fakeAgyScript,
          FAKE_ACP_NO_SYSTEM_PROMPT_CAP: '1',
        },
        probeTimeoutMs: 5_000,
        killGraceMs: 1_000,
      });

      const fallbackCwd = path.join(tmpDir, 'sessions', 's-acp-fallback', 'agent-cwd');
      const fallbackHandle = await fallbackAdapter.startSession({
        sessionId: 's-acp-fallback',
        dossier,
        systemPrompt: 'Aristotle fallback system prompt',
        mcpServer: {
          name: 'aristotle',
          transport: 'stdio',
          command: process.execPath,
          args: ['-v'],
          env: { ARISTOTLE_SESSION_ID: 's-acp-fallback' },
        },
        agentCwd: fallbackCwd,
      });

      const fallbackEvents: RuntimeEvent[] = [];
      await fallbackAdapter.sendTurn(
        fallbackHandle,
        'Explain BFS queue invariant',
        [],
        (ev) => fallbackEvents.push(ev)
      );
      expect(fallbackEvents.some((e) => e.type === 'turn_done')).toBe(true);

      const updatedLogLines = fs
        .readFileSync(stateLogPath, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);

      const fallbackNewSess = updatedLogLines.find(
        (l) => l.event === 'session_new' && l.noSystemPromptCap === true
      );
      expect(fallbackNewSess?.hasSystemPromptAppend).toBe(false);

      const fallbackPrompt = updatedLogLines.find(
        (l) => l.event === 'session_prompt' && l.noSystemPromptCap === true
      ) as { text: string; textBlocks: string[] } | undefined;
      expect(fallbackPrompt?.text).toContain('Aristotle fallback system prompt');
      expect(fallbackPrompt?.text).toContain(dossier.sessionId);
      expect(fallbackPrompt?.text).toContain(dossier.course.code);
      expect(fallbackPrompt?.text).toContain(dossier.modeContractRules[0]!);
      expect(fallbackPrompt?.text).toContain(JSON.stringify(dossier));
      expect(fallbackPrompt?.text).toContain('Explain BFS queue invariant');

      await fallbackAdapter.endSession(fallbackHandle);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 15_000);
});
