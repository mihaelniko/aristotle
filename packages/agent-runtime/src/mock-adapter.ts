import type {
  AgentRuntimeAdapter,
  AuthCheckResult,
  ResumeSessionParams,
  RuntimeErrorCode,
  RuntimeEvent,
  RuntimeSessionHandle,
  SessionDossier,
  StartSessionParams,
  TurnAttachment,
} from './types.js';

export interface MockToolCallScript {
  callId?: string;
  toolName: string;
  argsPreview?: string;
  ok?: boolean;
  summary?: string;
}

export interface MockTurnScript {
  text: string;
  thoughts?: string[];
  toolCalls?: MockToolCallScript[];
  chunkSize?: number;
  stopReason?: 'end_turn' | 'cancelled' | 'max_tokens';
  tokenEstimate?: number;
  error?: {
    code: RuntimeErrorCode;
    message: string;
  };
}

export interface MockTurnContext {
  handle: RuntimeSessionHandle;
  text: string;
  attachments: TurnAttachment[];
  turnIndex: number;
  dossier: SessionDossier;
  systemPrompt: string;
}

export interface MockRuntimeAdapterOptions {
  scriptedReplies?: string[];
  replyGenerator?: (ctx: MockTurnContext) => Promise<MockTurnScript> | MockTurnScript;
  chunkSize?: number;
  onCrash?: (sessionId: string, event: Extract<RuntimeEvent, { type: 'error' }>) => void;
}

interface MockSessionState {
  sessionId: string;
  acpSessionId: string;
  agentCwd: string;
  dossier: SessionDossier;
  systemPrompt: string;
  turnCount: number;
  crashed: boolean;
  cancelRequested: boolean;
}

export class MockRuntimeAdapter implements AgentRuntimeAdapter {
  private readonly scriptedReplies: string[];
  private readonly replyGenerator?: (
    ctx: MockTurnContext
  ) => Promise<MockTurnScript> | MockTurnScript;
  private readonly defaultChunkSize: number;
  private readonly onCrashCallback?: (
    sessionId: string,
    event: Extract<RuntimeEvent, { type: 'error' }>
  ) => void;
  private readonly crashListeners = new Map<
    string,
    Set<(event: Extract<RuntimeEvent, { type: 'error' }>) => void>
  >();
  private readonly sessions = new Map<string, MockSessionState>();
  private globalReplyCursor = 0;
  private sessionCounter = 0;
  private nextTurnError: { code: RuntimeErrorCode; message: string } | null = null;

  constructor(options: MockRuntimeAdapterOptions = {}) {
    this.scriptedReplies = [...(options.scriptedReplies ?? [])];
    this.replyGenerator = options.replyGenerator;
    this.defaultChunkSize = Math.max(1, options.chunkSize ?? 48);
    this.onCrashCallback = options.onCrash;
  }

  failNextTurnWith(code: RuntimeErrorCode, message?: string): void {
    this.nextTurnError = {
      code,
      message: message ?? `Simulated runtime failure: ${code}`,
    };
  }

  simulateCrash(sessionId: string, message = 'Simulated mock subprocess crash'): void {
    const state = this.sessions.get(sessionId);
    if (state) {
      state.crashed = true;
    }
    const event: Extract<RuntimeEvent, { type: 'error' }> = {
      type: 'error',
      code: 'SUBPROCESS_CRASHED',
      message,
    };
    this.onCrashCallback?.(sessionId, event);
    const listeners = this.crashListeners.get(sessionId);
    if (listeners) {
      for (const listener of listeners) {
        listener(event);
      }
    }
  }

  onSessionCrash(
    sessionId: string,
    listener: (event: Extract<RuntimeEvent, { type: 'error' }>) => void
  ): () => void {
    let set = this.crashListeners.get(sessionId);
    if (!set) {
      set = new Set();
      this.crashListeners.set(sessionId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  }

  async checkAuth(): Promise<AuthCheckResult> {
    return {
      ready: true,
      runtimeKind: 'mock',
      binaryPath: null,
      version: 'mock-1.0.0',
      supportsProcessPerSession: true,
      supportsImageInput: true,
      authState: 'authenticated',
    };
  }

  async startSession(params: StartSessionParams): Promise<RuntimeSessionHandle> {
    this.sessionCounter += 1;
    const acpSessionId = `mock-acp-${params.sessionId}-${this.sessionCounter}`;
    this.sessions.set(params.sessionId, {
      sessionId: params.sessionId,
      acpSessionId,
      agentCwd: params.agentCwd,
      dossier: params.dossier,
      systemPrompt: params.systemPrompt,
      turnCount: 0,
      crashed: false,
      cancelRequested: false,
    });
    return {
      sessionId: params.sessionId,
      acpSessionId,
      agentCwd: params.agentCwd,
    };
  }

  async resumeSession(params: ResumeSessionParams): Promise<RuntimeSessionHandle> {
    const existing = this.sessions.get(params.sessionId);
    const acpSessionId = params.acpSessionId || existing?.acpSessionId || `mock-acp-${params.sessionId}-resumed`;
    this.sessions.set(params.sessionId, {
      sessionId: params.sessionId,
      acpSessionId,
      agentCwd: params.agentCwd,
      dossier: params.dossier,
      systemPrompt: params.systemPrompt,
      turnCount: existing?.turnCount ?? 0,
      crashed: false,
      cancelRequested: false,
    });
    return {
      sessionId: params.sessionId,
      acpSessionId,
      agentCwd: params.agentCwd,
    };
  }

  async sendTurn(
    handle: RuntimeSessionHandle,
    text: string,
    attachments: TurnAttachment[],
    onEvent: (ev: RuntimeEvent) => void
  ): Promise<void> {
    if (this.nextTurnError) {
      const err = this.nextTurnError;
      this.nextTurnError = null;
      onEvent({ type: 'error', code: err.code, message: err.message });
      return;
    }

    const state = this.sessions.get(handle.sessionId);
    if (!state || state.crashed) {
      onEvent({
        type: 'error',
        code: 'SUBPROCESS_CRASHED',
        message: !state
          ? `Session '${handle.sessionId}' is not active.`
          : `Session '${handle.sessionId}' subprocess crashed and must be resumed.`,
      });
      return;
    }

    if (state.cancelRequested) {
      state.cancelRequested = false;
      onEvent({
        type: 'turn_done',
        stopReason: 'cancelled',
        tokenEstimate: 0,
      });
      return;
    }

    const turnIndex = state.turnCount;
    state.turnCount += 1;

    let script: MockTurnScript;
    if (this.replyGenerator) {
      script = await this.replyGenerator({
        handle,
        text,
        attachments,
        turnIndex,
        dossier: state.dossier,
        systemPrompt: state.systemPrompt,
      });
    } else if (this.scriptedReplies.length > 0) {
      const idx = Math.min(this.globalReplyCursor, this.scriptedReplies.length - 1);
      this.globalReplyCursor += 1;
      script = { text: this.scriptedReplies[idx] };
    } else {
      script = {
        text: `Let us work through one small concrete example for: ${text.slice(0, 120)}`,
      };
    }

    if (script.error) {
      onEvent({
        type: 'error',
        code: script.error.code,
        message: script.error.message,
      });
      return;
    }

    for (const thought of script.thoughts ?? []) {
      if (state.cancelRequested) {
        state.cancelRequested = false;
        onEvent({ type: 'turn_done', stopReason: 'cancelled', tokenEstimate: 0 });
        return;
      }
      onEvent({ type: 'thought_delta', text: thought });
    }

    for (let i = 0; i < (script.toolCalls ?? []).length; i++) {
      if (state.cancelRequested) {
        state.cancelRequested = false;
        onEvent({ type: 'turn_done', stopReason: 'cancelled', tokenEstimate: 0 });
        return;
      }
      const call = script.toolCalls![i];
      const callId = call.callId ?? `mock-call-${turnIndex + 1}-${i + 1}`;
      onEvent({
        type: 'tool_call_start',
        callId,
        toolName: call.toolName,
        argsPreview: call.argsPreview ?? '{}',
      });
      onEvent({
        type: 'tool_call_end',
        callId,
        ok: call.ok ?? true,
        summary: call.summary ?? 'Completed',
      });
    }

    const chunkSize = Math.max(1, script.chunkSize ?? this.defaultChunkSize);
    const replyText = script.text;
    for (let offset = 0; offset < replyText.length; offset += chunkSize) {
      if (state.cancelRequested) {
        state.cancelRequested = false;
        onEvent({
          type: 'turn_done',
          stopReason: 'cancelled',
          tokenEstimate: Math.ceil(offset / 4),
        });
        return;
      }
      onEvent({
        type: 'text_delta',
        text: replyText.slice(offset, offset + chunkSize),
      });
    }

    onEvent({
      type: 'turn_done',
      stopReason: script.stopReason ?? 'end_turn',
      tokenEstimate:
        script.tokenEstimate ?? Math.max(1, Math.ceil((text.length + replyText.length) / 4)),
    });
  }

  async cancelTurn(handle: RuntimeSessionHandle): Promise<void> {
    const state = this.sessions.get(handle.sessionId);
    if (state) {
      state.cancelRequested = true;
    }
  }

  async endSession(handle: RuntimeSessionHandle): Promise<void> {
    this.sessions.delete(handle.sessionId);
    this.crashListeners.delete(handle.sessionId);
  }
}
