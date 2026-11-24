import type { SessionDossier } from '@aristotle/shared';

export type { SessionDossier };

export interface AuthCheckResult {
  ready: boolean;
  runtimeKind: 'acp' | 'mock' | 'sdk';
  binaryPath: string | null;
  version: string | null;
  supportsProcessPerSession: boolean;
  supportsImageInput: boolean;
  authState: 'authenticated' | 'auth_required' | 'binary_missing' | 'error';
  model?: string;
  thoughtLevel?: string;
  remediationHint?: string;
}

export interface McpServerLaunchConfig {
  name: 'aristotle';
  transport: 'stdio';
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface TurnAttachment {
  kind: 'slide_crop' | 'slide_page' | 'whiteboard' | 'code';
  mimeType: 'image/png' | 'image/jpeg' | 'text/plain';
  base64Data?: string;
  textContent?: string;
  caption: string;
}

export type RuntimeErrorCode =
  | 'AUTH_REQUIRED'
  | 'QUOTA_EXCEEDED'
  | 'SUBPROCESS_CRASHED'
  | 'INTERNAL';

export type RuntimeEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'thought_delta'; text: string }
  | { type: 'tool_call_start'; callId: string; toolName: string; argsPreview: string }
  | { type: 'tool_call_end'; callId: string; ok: boolean; summary: string }
  | { type: 'turn_done'; stopReason: 'end_turn' | 'cancelled' | 'max_tokens'; tokenEstimate: number }
  | { type: 'error'; code: RuntimeErrorCode; message: string };

export interface RuntimeSessionHandle {
  sessionId: string;
  acpSessionId: string;
  agentCwd: string;
  model?: string;
  thoughtLevel?: string;
}

export interface StartSessionParams {
  sessionId: string;
  dossier: SessionDossier;
  systemPrompt: string;
  mcpServer: McpServerLaunchConfig;
  agentCwd: string;
}

export interface ResumeSessionParams {
  sessionId: string;
  acpSessionId: string;
  dossier: SessionDossier;
  systemPrompt: string;
  mcpServer: McpServerLaunchConfig;
  agentCwd: string;
}

export interface AgentRuntimeAdapter {
  checkAuth(): Promise<AuthCheckResult>;
  startSession(params: StartSessionParams): Promise<RuntimeSessionHandle>;
  resumeSession(params: ResumeSessionParams): Promise<RuntimeSessionHandle>;
  sendTurn(
    handle: RuntimeSessionHandle,
    text: string,
    attachments: TurnAttachment[],
    onEvent: (ev: RuntimeEvent) => void
  ): Promise<void>;
  cancelTurn(handle: RuntimeSessionHandle): Promise<void>;
  endSession(handle: RuntimeSessionHandle): Promise<void>;
}
