import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import {
  AGENT_METHODS,
  CLIENT_METHODS,
  PROTOCOL_VERSION,
  RequestError,
  client,
  ndJsonStream,
  type ClientConnection,
  type ContentBlock,
  type InitializeResponse,
  type McpServerStdio,
  type NewSessionRequest,
  type PermissionOption,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type ResumeSessionRequest,
  type SessionConfigOption,
  type SessionConfigSelectOption,
  type SessionConfigSelectOptions,
  type SessionNotification,
  type ToolCallUpdate,
} from '@agentclientprotocol/sdk';
import { ARISTOTLE_TOOL_NAMES } from '@aristotle/shared';
import type {
  AgentRuntimeAdapter,
  AuthCheckResult,
  McpServerLaunchConfig,
  ResumeSessionParams,
  RuntimeErrorCode,
  RuntimeEvent,
  RuntimeSessionHandle,
  StartSessionParams,
  TurnAttachment,
} from './types.js';

const ARISTOTLE_TOOL_SET = new Set<string>(ARISTOTLE_TOOL_NAMES);

const STRIPPED_AGY_ENV_KEYS = [
  'AGY_ACP_FORCE_FILE_STORAGE',
  'GEMINI_HOME',
  'SSH_CONNECTION',
  'SSH_CLIENT',
  'SSH_TTY',
] as const;

const SCOPED_ARISTOTLE_TOOL_PATTERNS = [
  /^mcp__aristotle__([a-z0-9_]+)$/i,
  /^mcp_aristotle_([a-z0-9_]+)$/i,
  /^aristotle\/([a-z0-9_]+)$/i,
  /^aristotle:([a-z0-9_]+)$/i,
  /^aristotle\.([a-z0-9_]+)$/i,
] as const;

export interface AcpPermissionRequestInput {
  serverName?: string;
  toolName?: string;
  title?: string;
  kind?: string;
}

export type AcpPermissionDecision = 'allow' | 'deny';

export interface AcpPermissionOptionLike {
  optionId: string;
  kind: string;
  name?: string;
}

export const DEFAULT_AGY_MODEL = 'gemini-4-neon';
export const DEFAULT_AGY_THOUGHT_LEVEL = 'high';

const THOUGHT_LEVEL_SUFFIX_RE = /^(.*)-(low|medium|high|xhigh|max)$/i;

export interface AcpAntigravityAdapterOptions {
  dataRoot?: string;
  env?: NodeJS.ProcessEnv;
  model?: string;
  thoughtLevel?: string;
  probeTimeoutMs?: number;
  killGraceMs?: number;
  onUnexpectedCrash?: (
    sessionId: string,
    event: Extract<RuntimeEvent, { type: 'error' }>
  ) => void;
}

export function resolveAgyModelConfig(
  options: Pick<AcpAntigravityAdapterOptions, 'model' | 'thoughtLevel'> = {},
  env: NodeJS.ProcessEnv = process.env
): { model: string; thoughtLevel: string; explicitThoughtLevel: boolean } {
  const model =
    options.model?.trim() || env.ARISTOTLE_AGY_MODEL?.trim() || DEFAULT_AGY_MODEL;
  const rawThoughtLevel =
    options.thoughtLevel?.trim() || env.ARISTOTLE_AGY_THOUGHT_LEVEL?.trim();
  return {
    model,
    thoughtLevel: rawThoughtLevel || DEFAULT_AGY_THOUGHT_LEVEL,
    explicitThoughtLevel: Boolean(rawThoughtLevel),
  };
}

function flattenSelectOptions(
  options: SessionConfigSelectOptions
): SessionConfigSelectOption[] {
  const flat: SessionConfigSelectOption[] = [];
  for (const entry of options) {
    if ('group' in entry) {
      flat.push(...entry.options);
    } else {
      flat.push(entry);
    }
  }
  return flat;
}

function findSelectConfigOption(
  configOptions: ReadonlyArray<SessionConfigOption> | null | undefined,
  idOrCategory: 'model' | 'thought_level'
): Extract<SessionConfigOption, { type: 'select' }> | undefined {
  if (!configOptions) return undefined;
  return configOptions.find(
    (opt): opt is Extract<SessionConfigOption, { type: 'select' }> =>
      opt.type === 'select' && (opt.category === idOrCategory || opt.id === idOrCategory)
  );
}

function isExecutableFile(candidate: string): boolean {
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isFile()) return false;
    fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves the `agy` CLI binary path:
 * 1. `env.ARISTOTLE_AGY_BIN`
 * 2. `$PATH`
 * 3. `~/.local/bin/agy`
 */
export function resolveAgyBinary(env: NodeJS.ProcessEnv = process.env): string | null {
  const override = env.ARISTOTLE_AGY_BIN?.trim();
  if (override && isExecutableFile(override)) {
    return override;
  }

  const pathVar = env.PATH ?? '';
  if (pathVar.length > 0) {
    for (const dir of pathVar.split(path.delimiter)) {
      const trimmed = dir.trim();
      if (!trimmed) continue;
      const candidate = path.join(trimmed, 'agy');
      if (isExecutableFile(candidate)) {
        return candidate;
      }
    }
  }

  const home = env.HOME?.trim() || os.homedir();
  if (home) {
    const fallback = path.join(home, '.local', 'bin', 'agy');
    if (isExecutableFile(fallback)) {
      return fallback;
    }
  }

  return null;
}

/**
 * Strips IDE/harness environment overrides that interfere with native KDE Secret Service
 * oauth-personal keyring auth (unless ARISTOTLE_AGY_KEEP_ENV === '1') and disables telemetry.
 */
export function buildCleanAgyEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = { ...baseEnv };
  if (baseEnv.ARISTOTLE_AGY_KEEP_ENV !== '1') {
    for (const key of STRIPPED_AGY_ENV_KEYS) {
      delete clean[key];
    }
  }
  clean.DO_NOT_TRACK = '1';
  return clean;
}

function extractScopedAristotleToolName(rawToolName: string): string | null {
  const trimmed = rawToolName.trim();
  for (const pattern of SCOPED_ARISTOTLE_TOOL_PATTERNS) {
    const match = pattern.exec(trimmed);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

/**
 * Strict ACP tool-permission gate: returns 'allow' ONLY when the request is unambiguously
 * scoped to the `aristotle` MCP server AND names a valid Aristotle MCP tool.
 * Every host shell, filesystem, web, unknown, or non-aristotle tool is denied.
 */
export function evaluateAcpPermissionRequest(
  req: AcpPermissionRequestInput
): AcpPermissionDecision {
  const rawServer = req.serverName?.trim();
  const rawTool = req.toolName?.trim();

  if (!rawTool) {
    return 'deny';
  }

  if (rawServer !== undefined && rawServer.length > 0) {
    if (rawServer.toLowerCase() !== 'aristotle') {
      return 'deny';
    }
    const baseTool = extractScopedAristotleToolName(rawTool) ?? rawTool;
    return ARISTOTLE_TOOL_SET.has(baseTool) ? 'allow' : 'deny';
  }

  const scopedTool = extractScopedAristotleToolName(rawTool);
  if (scopedTool && ARISTOTLE_TOOL_SET.has(scopedTool)) {
    return 'allow';
  }

  return 'deny';
}

/**
 * Selects the safest ACP permission optionId matching an allow/deny decision.
 * Prefers `allow_once` over `allow_always`, and `reject_once` over `reject_always`.
 */
export function selectAcpPermissionOptionId(
  options: ReadonlyArray<AcpPermissionOptionLike>,
  decision: AcpPermissionDecision
): string | null {
  const preferenceOrder =
    decision === 'allow'
      ? (['allow_once', 'allow_always'] as const)
      : (['reject_once', 'reject_always'] as const);

  for (const kind of preferenceOrder) {
    const found = options.find((opt) => opt.kind === kind);
    if (found) {
      return found.optionId;
    }
  }
  return null;
}

function extractServerNameFromMeta(meta: unknown): string | undefined {
  if (!meta || typeof meta !== 'object') {
    return undefined;
  }
  const record = meta as Record<string, unknown>;
  const directServer = record.serverName ?? record.mcpServer ?? record.server;
  if (typeof directServer === 'string' && directServer.trim().length > 0) {
    return directServer.trim();
  }
  const mcpMeta = record.mcp;
  if (mcpMeta && typeof mcpMeta === 'object') {
    const nested =
      (mcpMeta as Record<string, unknown>).serverName ??
      (mcpMeta as Record<string, unknown>).server;
    if (typeof nested === 'string' && nested.trim().length > 0) {
      return nested.trim();
    }
  }
  const agyMeta = record.antigravity;
  if (agyMeta && typeof agyMeta === 'object') {
    const nested =
      (agyMeta as Record<string, unknown>).mcpServer ??
      (agyMeta as Record<string, unknown>).serverName;
    if (typeof nested === 'string' && nested.trim().length > 0) {
      return nested.trim();
    }
  }
  return undefined;
}

export function extractPermissionInputFromAcp(
  params: RequestPermissionRequest
): AcpPermissionRequestInput {
  const tc = params.toolCall;
  const serverName =
    extractServerNameFromMeta(tc._meta) ?? extractServerNameFromMeta(params._meta);

  return {
    serverName,
    toolName: tc.name ?? undefined,
    title: tc.title ?? undefined,
    kind: tc.kind ?? undefined,
  };
}

function toAcpMcpServer(config: McpServerLaunchConfig): McpServerStdio {
  return {
    name: config.name,
    command: config.command,
    args: [...config.args],
    env: Object.entries(config.env).map(([name, value]) => ({ name, value })),
  };
}

/**
 * Composes the effective session priming prompt combining `systemPrompt` and the
 * compact serialized `SessionDossier` JSON, while avoiding duplication if
 * `systemPrompt` already embeds the serialized dossier.
 */
export function composeSessionPrimingPrompt(
  systemPrompt: string,
  dossier: StartSessionParams['dossier'] | undefined
): string {
  if (!dossier || typeof dossier !== 'object') {
    return systemPrompt;
  }
  const compactDossierJson = JSON.stringify(dossier);
  if (!compactDossierJson || compactDossierJson === '{}') {
    return systemPrompt;
  }
  const prettyDossierJson = JSON.stringify(dossier, null, 2);
  if (
    systemPrompt.includes(compactDossierJson) ||
    systemPrompt.includes(prettyDossierJson)
  ) {
    return systemPrompt;
  }
  return `${systemPrompt}\n\n## Session Dossier (JSON)\n${compactDossierJson}`;
}

function execFileWithTimeout(
  file: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number
): Promise<{ stdout: string; stderr: string; exitCode: number | null }> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { env, timeout: timeoutMs, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        const exitCode =
          error && typeof (error as { code?: unknown }).code === 'number'
            ? ((error as { code: number }).code)
            : error
              ? 1
              : 0;
        resolve({
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
          exitCode,
        });
      }
    );
  });
}

async function reapChildProcess(child: ChildProcess, graceMs = 2000): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };

    child.once('exit', finish);
    child.once('close', finish);

    try {
      child.kill('SIGTERM');
    } catch {
      finish();
      return;
    }

    const timer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill('SIGKILL');
        } catch {
          // already gone
        }
      }
      finish();
    }, graceMs);
    timer.unref();
  });
}

function detectAntigravitySystemPromptAppend(initRes: InitializeResponse): boolean {
  const inspectMeta = (meta: Record<string, unknown> | null | undefined): boolean => {
    if (!meta || typeof meta !== 'object') return false;
    const agy = meta.antigravity;
    if (!agy || typeof agy !== 'object') return false;
    const sp = (agy as Record<string, unknown>).systemPrompt;
    if (sp === true) return true;
    if (sp && typeof sp === 'object') {
      const append = (sp as Record<string, unknown>).append;
      return append !== false;
    }
    return false;
  };

  if (inspectMeta(initRes.agentCapabilities?._meta) || inspectMeta(initRes._meta)) {
    return true;
  }

  const agentName = initRes.agentInfo?.name?.toLowerCase() ?? '';
  if (agentName.includes('antigravity') || agentName === 'agy') {
    return true;
  }

  return false;
}

function detectAuthStateFromInitialize(
  initRes: InitializeResponse
): { authState: AuthCheckResult['authState']; remediationHint?: string } {
  const meta = {
    ...(initRes._meta ?? {}),
    ...(initRes.agentCapabilities?._meta ?? {}),
  };

  if (meta.authenticated === false || meta.authState === 'auth_required') {
    return {
      authState: 'auth_required',
      remediationHint: 'Run `agy acp --login` in your terminal to authenticate with Antigravity.',
    };
  }

  return { authState: 'authenticated' };
}

function classifyAcpError(err: unknown): { code: RuntimeErrorCode; message: string } {
  const message = err instanceof Error ? err.message : String(err);
  const lower = message.toLowerCase();
  if (
    lower.includes('auth') ||
    lower.includes('unauthenticated') ||
    lower.includes('login') ||
    lower.includes('401') ||
    lower.includes('credential')
  ) {
    return { code: 'AUTH_REQUIRED', message };
  }
  if (
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('resource_exhausted') ||
    lower.includes('429')
  ) {
    return { code: 'QUOTA_EXCEEDED', message };
  }
  if (
    lower.includes('closed') ||
    lower.includes('epipe') ||
    lower.includes('crash') ||
    lower.includes('exited')
  ) {
    return { code: 'SUBPROCESS_CRASHED', message };
  }
  return { code: 'INTERNAL', message };
}

function formatArgsPreview(rawInput: unknown): string {
  if (rawInput === undefined || rawInput === null) {
    return '{}';
  }
  try {
    const serialized = typeof rawInput === 'string' ? rawInput : JSON.stringify(rawInput);
    return serialized.length > 240 ? `${serialized.slice(0, 237)}...` : serialized;
  } catch {
    return '{}';
  }
}

function formatToolUpdateSummary(update: ToolCallUpdate): string {
  if (update.content && update.content.length > 0) {
    for (const item of update.content) {
      if (item.type === 'content' && item.content.type === 'text') {
        const text = item.content.text.trim();
        if (text.length > 0) {
          return text.length > 200 ? `${text.slice(0, 197)}...` : text;
        }
      }
    }
  }
  if (typeof update.rawOutput === 'string' && update.rawOutput.trim().length > 0) {
    return update.rawOutput.trim().slice(0, 200);
  }
  return update.title ?? update.status ?? 'completed';
}

interface ActiveAcpProcess {
  sessionId: string;
  acpSessionId: string;
  agentCwd: string;
  child: ChildProcess;
  connection: ClientConnection;
  supportsImageInput: boolean;
  supportsSessionClose: boolean;
  supportsSessionResume: boolean;
  supportsStandardSystemPrompt: boolean;
  supportsAntigravitySystemPromptAppend: boolean;
  needsOpeningPromptFraming: boolean;
  systemPrompt: string;
  ending: boolean;
  crashed: boolean;
  activeTurnListener: ((ev: RuntimeEvent) => void) | null;
  activeTurnCharCount: number;
}

export class AcpAntigravityAdapter implements AgentRuntimeAdapter {
  private readonly dataRoot?: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly targetModel: string;
  private readonly targetThoughtLevel: string;
  private readonly explicitThoughtLevel: boolean;
  private readonly probeTimeoutMs: number;
  private readonly killGraceMs: number;
  private readonly onUnexpectedCrash?: (
    sessionId: string,
    event: Extract<RuntimeEvent, { type: 'error' }>
  ) => void;
  private readonly activeProcesses = new Map<string, ActiveAcpProcess>();
  private cachedProcessPerSessionSupport: boolean | null = null;

  constructor(options: AcpAntigravityAdapterOptions = {}) {
    this.dataRoot = options.dataRoot;
    this.env = options.env ?? process.env;
    const resolvedModel = resolveAgyModelConfig(options, this.env);
    this.targetModel = resolvedModel.model;
    this.targetThoughtLevel = resolvedModel.thoughtLevel;
    this.explicitThoughtLevel = resolvedModel.explicitThoughtLevel;
    this.probeTimeoutMs = options.probeTimeoutMs ?? 5_000;
    this.killGraceMs = options.killGraceMs ?? 2_000;
    this.onUnexpectedCrash = options.onUnexpectedCrash;
  }

  private resolveLogPath(sessionId: string, agentCwd: string): string {
    const safeSessionId = sessionId.replace(/[^a-zA-Z0-9._-]/g, '_');
    const logsDir = this.dataRoot
      ? path.join(this.dataRoot, 'logs')
      : path.join(path.dirname(path.resolve(agentCwd)), 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    return path.join(logsDir, `acp-${safeSessionId}.log`);
  }

  private async probeProcessPerSession(binaryPath: string): Promise<boolean> {
    if (this.cachedProcessPerSessionSupport !== null) {
      return this.cachedProcessPerSessionSupport;
    }
    const helpRes = await execFileWithTimeout(
      binaryPath,
      ['acp', '--help'],
      buildCleanAgyEnv(this.env),
      this.probeTimeoutMs
    );
    const combined = `${helpRes.stdout}\n${helpRes.stderr}`;
    this.cachedProcessPerSessionSupport = combined.includes('--process-per-session');
    return this.cachedProcessPerSessionSupport;
  }

  private createClientApp(
    onSessionUpdate?: (notification: SessionNotification) => void
  ) {
    return client({ name: 'aristotle-acp-client' })
      .onNotification(CLIENT_METHODS.session_update, ({ params }) => {
        onSessionUpdate?.(params);
      })
      .onRequest(
        CLIENT_METHODS.session_request_permission,
        ({ params }): RequestPermissionResponse => {
          const permInput = extractPermissionInputFromAcp(params);
          const decision = evaluateAcpPermissionRequest(permInput);
          const optionId = selectAcpPermissionOptionId(
            params.options as ReadonlyArray<PermissionOption>,
            decision
          );
          if (optionId) {
            return {
              outcome: {
                outcome: 'selected',
                optionId,
              },
            };
          }
          return {
            outcome: {
              outcome: 'cancelled',
            },
          };
        }
      )
      .onRequest(CLIENT_METHODS.fs_read_text_file, () => {
        throw RequestError.methodNotFound(CLIENT_METHODS.fs_read_text_file);
      })
      .onRequest(CLIENT_METHODS.fs_write_text_file, () => {
        throw RequestError.methodNotFound(CLIENT_METHODS.fs_write_text_file);
      })
      .onRequest(CLIENT_METHODS.terminal_create, () => {
        throw RequestError.methodNotFound(CLIENT_METHODS.terminal_create);
      });
  }

  private async spawnAndInitialize(
    binaryPath: string,
    args: string[],
    cwd: string,
    onSessionUpdate?: (notification: SessionNotification) => void
  ): Promise<{
    child: ChildProcess;
    connection: ClientConnection;
    initRes: InitializeResponse;
  }> {
    const child = spawn(binaryPath, args, {
      cwd,
      env: buildCleanAgyEnv(this.env),
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    if (!child.stdin || !child.stdout) {
      await reapChildProcess(child, this.killGraceMs);
      throw new Error('Failed to open stdio pipes for agy acp subprocess.');
    }

    // Prevent EPIPE unhandled errors on sudden child exit and drain stderr so the pipe never blocks.
    child.stdin.on('error', () => {});
    let stderrTail = '';
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderrTail = `${stderrTail}${String(chunk)}`.slice(-2048);
    });

    const writable = Writable.toWeb(child.stdin) as WritableStream<Uint8Array>;
    const readable = Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>;
    const stream = ndJsonStream(writable, readable);
    const app = this.createClientApp(onSessionUpdate);
    const connection = app.connect(stream);

    const ac = new AbortController();
    const timeout = setTimeout(() => ac.abort(), this.probeTimeoutMs);
    timeout.unref();

    try {
      const initRes = await connection.agent.request(
        AGENT_METHODS.initialize,
        {
          protocolVersion: PROTOCOL_VERSION,
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
          clientInfo: {
            name: 'aristotle',
            title: 'Aristotle Private Tutor',
            version: '0.1.0',
          },
        },
        { cancellationSignal: ac.signal, stopWaitingOnCancel: true }
      );
      return { child, connection, initRes };
    } catch (err) {
      connection.close();
      await reapChildProcess(child, this.killGraceMs);
      if (stderrTail.trim().length > 0 && err instanceof Error) {
        err.message = `${err.message} (stderr: ${stderrTail.trim()})`;
      }
      throw err;
    } finally {
      clearTimeout(timeout);
    }
  }

  async checkAuth(): Promise<AuthCheckResult> {
    const binaryPath = resolveAgyBinary(this.env);
    if (!binaryPath) {
      return {
        ready: false,
        runtimeKind: 'acp',
        binaryPath: null,
        version: null,
        supportsProcessPerSession: false,
        supportsImageInput: false,
        authState: 'binary_missing',
        remediationHint:
          'Install the Antigravity CLI (`agy`) on your PATH (or ~/.local/bin/agy), or set ARISTOTLE_AGY_BIN.',
      };
    }

    const cleanEnv = buildCleanAgyEnv(this.env);
    const [versionRes, supportsProcessPerSession] = await Promise.all([
      execFileWithTimeout(binaryPath, ['--version'], cleanEnv, this.probeTimeoutMs),
      this.probeProcessPerSession(binaryPath),
    ]);

    const rawVersion = (versionRes.stdout || versionRes.stderr).trim();
    const version = rawVersion.split(/\r?\n/)[0]?.trim() || null;

    const probeArgs = ['acp', '--disable-telemetry'];
    if (supportsProcessPerSession) {
      probeArgs.push('--process-per-session');
    }

    let child: ChildProcess | null = null;
    let connection: ClientConnection | null = null;

    try {
      const spawned = await this.spawnAndInitialize(binaryPath, probeArgs, os.tmpdir());
      child = spawned.child;
      connection = spawned.connection;

      const supportsImageInput = Boolean(
        spawned.initRes.agentCapabilities?.promptCapabilities?.image
      );
      const { authState, remediationHint } = detectAuthStateFromInitialize(spawned.initRes);

      return {
        ready: authState === 'authenticated',
        runtimeKind: 'acp',
        binaryPath,
        version,
        supportsProcessPerSession,
        supportsImageInput,
        authState,
        model: this.targetModel,
        thoughtLevel: this.targetThoughtLevel,
        ...(remediationHint ? { remediationHint } : {}),
      };
    } catch (err) {
      const classified = classifyAcpError(err);
      const isAuth = classified.code === 'AUTH_REQUIRED';
      return {
        ready: false,
        runtimeKind: 'acp',
        binaryPath,
        version,
        supportsProcessPerSession,
        supportsImageInput: false,
        authState: isAuth ? 'auth_required' : 'error',
        remediationHint: isAuth
          ? 'Run `agy acp --login` in your terminal to authenticate with Antigravity.'
          : `Failed to initialize agy acp: ${classified.message}`,
      };
    } finally {
      connection?.close();
      if (child) {
        await reapChildProcess(child, this.killGraceMs);
      }
    }
  }

  private async applySessionModelSelection(
    connection: ClientConnection,
    acpSessionId: string,
    initialConfigOptions: ReadonlyArray<SessionConfigOption> | null | undefined
  ): Promise<{ model: string; thoughtLevel: string }> {
    let currentOptions: ReadonlyArray<SessionConfigOption> | null =
      initialConfigOptions ?? null;
    let resolvedModel = this.targetModel;
    let resolvedThoughtLevel = this.targetThoughtLevel;

    const initialModelOption = findSelectConfigOption(currentOptions, 'model');
    if (initialModelOption) {
      const availableValues = flattenSelectOptions(initialModelOption.options).map(
        (opt) => opt.value
      );
      if (availableValues.length > 0 && !availableValues.includes(resolvedModel)) {
        const suffixMatch = THOUGHT_LEVEL_SUFFIX_RE.exec(resolvedModel);
        if (suffixMatch?.[1] && suffixMatch[2] && availableValues.includes(suffixMatch[1])) {
          resolvedModel = suffixMatch[1];
          if (!this.explicitThoughtLevel) {
            resolvedThoughtLevel = suffixMatch[2].toLowerCase();
          }
        } else {
          throw new Error(
            `ERR_AGY_MODEL_UNAVAILABLE: Requested Antigravity model '${this.targetModel}' is not available on the active agy login (available: ${availableValues.join(', ')}). Run \`agy acp --login\` with an account that has access to '${this.targetModel}', or override ARISTOTLE_AGY_MODEL.`
          );
        }
      }

      if (initialModelOption.currentValue !== resolvedModel) {
        const setModelRes = await connection.agent.request(
          AGENT_METHODS.session_set_config_option,
          {
            sessionId: acpSessionId,
            configId: initialModelOption.id,
            value: resolvedModel,
          }
        );
        currentOptions = setModelRes.configOptions;
      }
    } else {
      try {
        const setModelRes = await connection.agent.request(
          AGENT_METHODS.session_set_config_option,
          {
            sessionId: acpSessionId,
            configId: 'model',
            value: resolvedModel,
          }
        );
        currentOptions = setModelRes.configOptions;
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        throw new Error(
          `ERR_AGY_MODEL_UNAVAILABLE: Failed to select Antigravity model '${resolvedModel}': ${detail}`
        );
      }
    }

    const thoughtOption = findSelectConfigOption(currentOptions, 'thought_level');
    if (thoughtOption && resolvedThoughtLevel.length > 0) {
      const availableLevels = flattenSelectOptions(thoughtOption.options).map(
        (opt) => opt.value
      );
      if (availableLevels.length > 0 && !availableLevels.includes(resolvedThoughtLevel)) {
        throw new Error(
          `ERR_AGY_MODEL_UNAVAILABLE: Requested thinking level '${resolvedThoughtLevel}' is not available for model '${resolvedModel}' (available: ${availableLevels.join(', ')}).`
        );
      }
      if (thoughtOption.currentValue !== resolvedThoughtLevel) {
        const setThoughtRes = await connection.agent.request(
          AGENT_METHODS.session_set_config_option,
          {
            sessionId: acpSessionId,
            configId: thoughtOption.id,
            value: resolvedThoughtLevel,
          }
        );
        currentOptions = setThoughtRes.configOptions;
      }
    }

    const finalModelOption = findSelectConfigOption(currentOptions, 'model');
    if (finalModelOption && finalModelOption.currentValue !== resolvedModel) {
      throw new Error(
        `ERR_AGY_MODEL_UNAVAILABLE: Antigravity ACP session kept model '${finalModelOption.currentValue}' instead of requested '${resolvedModel}'.`
      );
    }

    const finalThoughtOption = findSelectConfigOption(currentOptions, 'thought_level');
    if (
      finalThoughtOption &&
      resolvedThoughtLevel.length > 0 &&
      finalThoughtOption.currentValue !== resolvedThoughtLevel
    ) {
      throw new Error(
        `ERR_AGY_MODEL_UNAVAILABLE: Antigravity ACP session kept thought_level '${finalThoughtOption.currentValue}' instead of requested '${resolvedThoughtLevel}'.`
      );
    }

    return {
      model: finalModelOption?.currentValue ?? resolvedModel,
      thoughtLevel: finalThoughtOption?.currentValue ?? resolvedThoughtLevel,
    };
  }

  private async launchSessionProcess(
    params: StartSessionParams,
    resumeAcpSessionId?: string
  ): Promise<RuntimeSessionHandle> {
    const binaryPath = resolveAgyBinary(this.env);
    if (!binaryPath) {
      throw new Error('ERR_AGY_BINARY_MISSING: Could not resolve `agy` binary.');
    }

    const existing = this.activeProcesses.get(params.sessionId);
    if (existing) {
      await this.teardownProcess(existing, false);
      this.activeProcesses.delete(params.sessionId);
    }

    const resolvedCwd = path.resolve(params.agentCwd);
    fs.mkdirSync(resolvedCwd, { recursive: true });

    const logPath = this.resolveLogPath(params.sessionId, resolvedCwd);
    const supportsProcessPerSession = await this.probeProcessPerSession(binaryPath);

    const spawnArgs = ['acp', '--disable-telemetry', '--log-file', logPath];
    if (supportsProcessPerSession) {
      spawnArgs.push('--process-per-session');
    }

    let activeRef: ActiveAcpProcess | null = null;
    const handleNotification = (notification: SessionNotification) => {
      if (!activeRef) return;
      this.dispatchSessionUpdate(activeRef, notification);
    };

    const { child, connection, initRes } = await this.spawnAndInitialize(
      binaryPath,
      spawnArgs,
      resolvedCwd,
      handleNotification
    );

    const supportsImageInput = Boolean(initRes.agentCapabilities?.promptCapabilities?.image);
    const supportsSessionClose = Boolean(initRes.agentCapabilities?.sessionCapabilities?.close);
    const supportsSessionResume = Boolean(initRes.agentCapabilities?.sessionCapabilities?.resume);
    const supportsStandardSystemPrompt = Boolean(
      initRes.agentCapabilities?.sessionCapabilities?.systemPrompt
    );
    const supportsAntigravitySystemPromptAppend = detectAntigravitySystemPromptAppend(initRes);

    const mcpServers: McpServerStdio[] = [toAcpMcpServer(params.mcpServer)];
    const primingPrompt = composeSessionPrimingPrompt(params.systemPrompt, params.dossier);

    const systemPromptFields: {
      systemPrompt?: { mode: 'append'; content: ContentBlock[] };
      _meta?: Record<string, unknown>;
    } = {};

    let needsOpeningPromptFraming = false;
    if (supportsAntigravitySystemPromptAppend) {
      systemPromptFields._meta = {
        antigravity: {
          systemPrompt: {
            append: primingPrompt,
          },
        },
      };
    } else if (supportsStandardSystemPrompt) {
      systemPromptFields.systemPrompt = {
        mode: 'append',
        content: [{ type: 'text', text: primingPrompt }],
      };
    } else {
      needsOpeningPromptFraming = true;
    }

    let acpSessionId: string | null = null;
    let initialConfigOptions: ReadonlyArray<SessionConfigOption> | null = null;
    let appliedModel: { model: string; thoughtLevel: string };
    try {
      if (resumeAcpSessionId && supportsSessionResume) {
        try {
          const resumeReq: ResumeSessionRequest = {
            sessionId: resumeAcpSessionId,
            cwd: resolvedCwd,
            mcpServers,
            ...systemPromptFields,
          };
          const resumeRes = await connection.agent.request(
            AGENT_METHODS.session_resume,
            resumeReq
          );
          acpSessionId = resumeAcpSessionId;
          initialConfigOptions = resumeRes.configOptions ?? null;
          // Resumed session already received prior context; still refresh framing on fallback only
        } catch {
          // Fall through cleanly to fresh session/new
          acpSessionId = null;
          initialConfigOptions = null;
        }
      }

      if (!acpSessionId) {
        const newSessionReq: NewSessionRequest = {
          cwd: resolvedCwd,
          mcpServers,
          ...systemPromptFields,
        };
        const newSessionRes = await connection.agent.request(
          AGENT_METHODS.session_new,
          newSessionReq
        );
        acpSessionId = newSessionRes.sessionId;
        initialConfigOptions = newSessionRes.configOptions ?? null;
      }

      appliedModel = await this.applySessionModelSelection(
        connection,
        acpSessionId,
        initialConfigOptions
      );
    } catch (err) {
      connection.close();
      await reapChildProcess(child, this.killGraceMs);
      throw err;
    }

    const resolvedAcpSessionId = acpSessionId;

    const active: ActiveAcpProcess = {
      sessionId: params.sessionId,
      acpSessionId: resolvedAcpSessionId,
      agentCwd: resolvedCwd,
      child,
      connection,
      supportsImageInput,
      supportsSessionClose,
      supportsSessionResume,
      supportsStandardSystemPrompt,
      supportsAntigravitySystemPromptAppend,
      needsOpeningPromptFraming,
      systemPrompt: primingPrompt,
      ending: false,
      crashed: false,
      activeTurnListener: null,
      activeTurnCharCount: 0,
    };
    activeRef = active;
    this.activeProcesses.set(params.sessionId, active);

    const onProcessGone = (exitCode: number | null, signal: NodeJS.Signals | null) => {
      if (active.ending || active.crashed) {
        return;
      }
      active.crashed = true;
      if (this.activeProcesses.get(params.sessionId) === active) {
        this.activeProcesses.delete(params.sessionId);
      }
      const event: Extract<RuntimeEvent, { type: 'error' }> = {
        type: 'error',
        code: 'SUBPROCESS_CRASHED',
        message: `agy acp subprocess exited unexpectedly (code=${exitCode ?? 'null'}, signal=${signal ?? 'null'})`,
      };
      active.activeTurnListener?.(event);
      this.onUnexpectedCrash?.(params.sessionId, event);
    };

    child.once('exit', onProcessGone);
    child.once('close', onProcessGone);

    return {
      sessionId: params.sessionId,
      acpSessionId: resolvedAcpSessionId,
      agentCwd: resolvedCwd,
      model: appliedModel.model,
      thoughtLevel: appliedModel.thoughtLevel,
    };
  }

  private dispatchSessionUpdate(
    active: ActiveAcpProcess,
    notification: SessionNotification
  ): void {
    const onEvent = active.activeTurnListener;
    if (!onEvent) {
      return;
    }

    const update = notification.update;
    switch (update.sessionUpdate) {
      case 'agent_message_chunk': {
        if (update.content.type === 'text' && update.content.text.length > 0) {
          active.activeTurnCharCount += update.content.text.length;
          onEvent({ type: 'text_delta', text: update.content.text });
        }
        break;
      }
      case 'agent_thought_chunk': {
        if (update.content.type === 'text' && update.content.text.length > 0) {
          onEvent({ type: 'thought_delta', text: update.content.text });
        }
        break;
      }
      case 'tool_call': {
        onEvent({
          type: 'tool_call_start',
          callId: update.toolCallId,
          toolName: update.name ?? update.title,
          argsPreview: formatArgsPreview(update.rawInput),
        });
        break;
      }
      case 'tool_call_update': {
        if (update.status === 'completed' || update.status === 'failed') {
          onEvent({
            type: 'tool_call_end',
            callId: update.toolCallId,
            ok: update.status === 'completed',
            summary: formatToolUpdateSummary(update),
          });
        }
        break;
      }
      default:
        break;
    }
  }

  private async teardownProcess(
    active: ActiveAcpProcess,
    closeRemoteSession: boolean
  ): Promise<void> {
    active.ending = true;
    active.activeTurnListener = null;

    if (closeRemoteSession && active.supportsSessionClose && !active.crashed) {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 1_500);
      timer.unref();
      try {
        await active.connection.agent.request(
          AGENT_METHODS.session_close,
          { sessionId: active.acpSessionId },
          { cancellationSignal: ac.signal, stopWaitingOnCancel: true }
        );
      } catch {
        // best-effort close before reaping child
      } finally {
        clearTimeout(timer);
      }
    }

    try {
      active.connection.close();
    } catch {
      // ignore close errors
    }
    await reapChildProcess(active.child, this.killGraceMs);
  }

  async startSession(params: StartSessionParams): Promise<RuntimeSessionHandle> {
    return this.launchSessionProcess(params);
  }

  async resumeSession(params: ResumeSessionParams): Promise<RuntimeSessionHandle> {
    return this.launchSessionProcess(params, params.acpSessionId);
  }

  async sendTurn(
    handle: RuntimeSessionHandle,
    text: string,
    attachments: TurnAttachment[],
    onEvent: (ev: RuntimeEvent) => void
  ): Promise<void> {
    const active = this.activeProcesses.get(handle.sessionId);
    if (!active || active.crashed) {
      onEvent({
        type: 'error',
        code: 'SUBPROCESS_CRASHED',
        message: `No live ACP subprocess for session '${handle.sessionId}'.`,
      });
      return;
    }

    const promptBlocks: ContentBlock[] = [];
    const fallbackNotes: string[] = [];

    if (active.needsOpeningPromptFraming) {
      promptBlocks.push({
        type: 'text',
        text: `${active.systemPrompt}\n\n---\nStudent message:\n`,
      });
      active.needsOpeningPromptFraming = false;
    }

    for (const att of attachments) {
      if (
        (att.mimeType === 'image/png' || att.mimeType === 'image/jpeg') &&
        att.base64Data
      ) {
        if (active.supportsImageInput) {
          if (att.caption) {
            promptBlocks.push({ type: 'text', text: `[Attachment: ${att.caption}]` });
          }
          promptBlocks.push({
            type: 'image',
            mimeType: att.mimeType,
            data: att.base64Data,
          });
        } else {
          fallbackNotes.push(
            `[Image attachment (${att.kind}: ${att.caption || att.mimeType}) omitted because the active ACP runtime does not advertise image input capability.]`
          );
        }
      } else if (att.mimeType === 'text/plain' && att.textContent !== undefined) {
        promptBlocks.push({
          type: 'text',
          text: att.caption
            ? `[Attachment (${att.kind}): ${att.caption}]\n${att.textContent}`
            : att.textContent,
        });
      }
    }

    const finalText =
      fallbackNotes.length > 0 ? `${text}\n\n${fallbackNotes.join('\n')}` : text;
    promptBlocks.push({ type: 'text', text: finalText });

    let emittedError = false;
    const guardedListener = (ev: RuntimeEvent) => {
      if (ev.type === 'error') {
        if (emittedError) return;
        emittedError = true;
      }
      onEvent(ev);
    };

    active.activeTurnListener = guardedListener;
    active.activeTurnCharCount = 0;

    try {
      let response = await active.connection.agent.request(AGENT_METHODS.session_prompt, {
        sessionId: handle.acpSessionId,
        prompt: promptBlocks,
      });

      // Drain any already-buffered session/update notification microtasks before checking char count.
      await new Promise<void>((resolve) => setImmediate(resolve));

      let stopReason: 'end_turn' | 'cancelled' | 'max_tokens' =
        response.stopReason === 'cancelled'
          ? 'cancelled'
          : response.stopReason === 'max_tokens'
            ? 'max_tokens'
            : 'end_turn';

      // Live ACP edge case: upstream model can occasionally end a turn after thoughts or tool calls
      // with zero visible assistant text. Issue a single continuation prompt on the same ACP session
      // so the student never receives a blank tutor bubble.
      if (
        stopReason === 'end_turn' &&
        active.activeTurnCharCount === 0 &&
        !emittedError &&
        !active.crashed &&
        !active.ending
      ) {
        response = await active.connection.agent.request(AGENT_METHODS.session_prompt, {
          sessionId: handle.acpSessionId,
          prompt: [
            {
              type: 'text',
              text: 'Please provide your concise tutoring response to the student now.',
            },
          ],
        });
        await new Promise<void>((resolve) => setImmediate(resolve));
        stopReason =
          response.stopReason === 'cancelled'
            ? 'cancelled'
            : response.stopReason === 'max_tokens'
              ? 'max_tokens'
              : 'end_turn';
      }

      const tokenEstimate = Math.max(
        1,
        Math.ceil((finalText.length + active.activeTurnCharCount) / 4)
      );
      guardedListener({
        type: 'turn_done',
        stopReason,
        tokenEstimate,
      });
    } catch (err) {
      if (!emittedError) {
        const classified = classifyAcpError(err);
        guardedListener({
          type: 'error',
          code: active.crashed ? 'SUBPROCESS_CRASHED' : classified.code,
          message: classified.message,
        });
      }
    } finally {
      if (active.activeTurnListener === guardedListener) {
        active.activeTurnListener = null;
      }
    }
  }

  async cancelTurn(handle: RuntimeSessionHandle): Promise<void> {
    const active = this.activeProcesses.get(handle.sessionId);
    if (!active || active.crashed || active.ending) {
      return;
    }
    try {
      await active.connection.agent.notify(AGENT_METHODS.session_cancel, {
        sessionId: handle.acpSessionId,
      });
    } catch {
      // ignore if process already exited
    }
  }

  async endSession(handle: RuntimeSessionHandle): Promise<void> {
    const active = this.activeProcesses.get(handle.sessionId);
    if (!active) {
      return;
    }
    this.activeProcesses.delete(handle.sessionId);
    await this.teardownProcess(active, true);
  }
}
