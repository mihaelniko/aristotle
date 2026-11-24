import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildSessionDossier,
  type AgentRuntimeAdapter,
  type McpServerLaunchConfig,
  type RuntimeErrorCode,
  type RuntimeEvent,
  type RuntimeSessionHandle,
  type TurnAttachment,
} from '@aristotle/agent-runtime';
import {
  newId,
  nowIso,
  resolveExamFormulaSheetAssetId,
  type DomainStore,
  type FinalizeUnfinishedItemInput,
  type ResolveProposalInput,
  type ResolveProposalResult,
  type StudySession,
} from '@aristotle/domain-store';
import {
  buildTutorSystemPrompt,
  isValidStageTransition,
  wrapUntrustedMaterial,
  type AllowedAids,
  type CreateSessionRequest,
  type HydratedSessionDto,
  type SessionAgendaItemDto,
  type SessionMode,
  type SessionStage,
  type TurnAttachmentInput,
  type TurnCitationDto,
  type WsErrorCode,
  type WsServerFrame,
} from '@aristotle/shared';
import { HttpError } from './http-utils.js';
import type { CropRect, PdfService } from './services/pdf-service.js';
import type { VaultService } from './services/vault-service.js';

export const HANDOFF_TOKEN_THRESHOLD = 60_000;

export interface WsLikeSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface HydratedSessionResponse extends HydratedSessionDto {
  parentSessionId: string | null;
}

export interface EndSessionRequestInput {
  summaryMd?: string;
  completedConceptIds?: string[];
  unfinishedItems?: FinalizeUnfinishedItemInput[];
  nextRecommendedSession?: Record<string, unknown> | null;
}

export interface SessionOrchestratorOptions {
  store: DomainStore;
  runtimeAdapter: AgentRuntimeAdapter;
  pdfService: PdfService;
  vaultService: VaultService;
  dataRoot: string;
  dbPath: string;
  getApiBaseUrl: () => string;
}

export { isValidStageTransition };

function normalizeToolBaseName(rawName: unknown): string {
  if (typeof rawName !== 'string') {
    return '';
  }
  const trimmed = rawName.trim();
  const scopedMatch =
    /^(?:mcp__aristotle__|mcp_aristotle_|aristotle[/:.])([a-z0-9_]+)$/i.exec(trimmed);
  return (scopedMatch?.[1] ?? trimmed).toLowerCase();
}

function detectNewsIntakeCue(text: string): boolean {
  return /\bbefore we wrap up\b[\s\S]{0,160}\b(?:lecturer|canvas|mention anything new|shifted deadlines|exam scope|anything we didn't finish)\b/i.test(
    text
  );
}

function detectMasteryGateCue(text: string): boolean {
  return /\b(?:teach[- ]?back|minitwist|mini[- ]?twist|spot[- ]?flaw|mastery (?:check|verification|gate))\b/i.test(
    text
  );
}

export function extractSlideCitations(
  text: string,
  activeAssetId?: string | null
): TurnCitationDto[] {
  const citations: TurnCitationDto[] = [];
  const seen = new Set<string>();
  const regex = /\[(?:Lecture\s+([^\],]+),\s*)?p\.\s*(\d+)\]/gi;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    const pageNumber = Number.parseInt(match[2], 10);
    if (!Number.isInteger(pageNumber) || pageNumber < 1) {
      continue;
    }
    const label = match[0].slice(1, -1).trim();
    const dedupKey = `${pageNumber}:${label.toLowerCase()}`;
    if (seen.has(dedupKey)) {
      continue;
    }
    seen.add(dedupKey);
    citations.push({
      ...(activeAssetId ? { assetId: activeAssetId } : {}),
      pageNumber,
      label,
    });
  }

  return citations;
}

function timingSafeTokenEquals(expected: string, actual: string): boolean {
  const expectedBuf = Buffer.from(expected, 'utf8');
  const actualBuf = Buffer.from(actual, 'utf8');
  if (expectedBuf.byteLength !== actualBuf.byteLength) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

function parseSlideRef(refId: string): {
  assetId: string;
  pageNumber?: number;
  crop?: CropRect;
} {
  const parts = refId.split(':');
  const assetId = parts[0] ?? '';
  const pageNumber = parts[1] ? Number.parseInt(parts[1], 10) : undefined;
  let crop: CropRect | undefined;
  if (parts[2]) {
    const nums = parts[2].split(',').map((n) => Number.parseInt(n, 10));
    if (nums.length === 4 && nums.every((n) => Number.isInteger(n))) {
      crop = { x: nums[0], y: nums[1], w: nums[2], h: nums[3] };
    }
  }
  return {
    assetId,
    ...(pageNumber !== undefined && Number.isInteger(pageNumber) && pageNumber >= 1
      ? { pageNumber }
      : {}),
    ...(crop ? { crop } : {}),
  };
}

function isFullyBoundedUntrustedCode(text: string): boolean {
  const trimmed = text.trim();
  const openMarker = '<<<UNTRUSTED_COURSE_MATERIAL';
  const closeMarker = '<<<END_UNTRUSTED_COURSE_MATERIAL>>>';
  const openIdx = trimmed.indexOf(openMarker);
  const closeIdx = trimmed.indexOf(closeMarker);
  if (openIdx === -1 || closeIdx === -1 || closeIdx < openIdx) {
    return false;
  }
  if (trimmed.slice(closeIdx + closeMarker.length).trim().length > 0) {
    return false;
  }
  // Ensure there isn't a second unescaped close marker earlier in the payload
  if (trimmed.indexOf(closeMarker, openIdx) !== closeIdx) {
    return false;
  }
  const prefix = trimmed.slice(0, openIdx).trim();
  if (prefix.length === 0) {
    return true;
  }
  const prefixLines = prefix
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return (
    prefixLines.length <= 2 &&
    prefixLines.every(
      (line) =>
        /^File:\s+[^\r\n]{1,160}$/.test(line) ||
        /^Sandbox Result:\s+[A-Za-z0-9 ]{1,40}\(\d+ ms\)$/.test(line)
    )
  );
}

function resolveMcpCliEntry(): { command: string; prefixArgs: string[] } {
  const req = createRequire(import.meta.url);
  try {
    const pkgMain = req.resolve('@aristotle/aristotle-mcp');
    const distCli = path.join(path.dirname(pkgMain), 'cli.js');
    if (fs.existsSync(distCli)) {
      return { command: process.execPath, prefixArgs: [distCli] };
    }
  } catch {
    // Fallback below
  }

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const distCandidate = path.resolve(
    currentDir,
    '..',
    '..',
    '..',
    'packages',
    'aristotle-mcp',
    'dist',
    'cli.js'
  );
  if (fs.existsSync(distCandidate)) {
    return { command: process.execPath, prefixArgs: [distCandidate] };
  }

  const srcCandidate = path.resolve(
    currentDir,
    '..',
    '..',
    '..',
    'packages',
    'aristotle-mcp',
    'src',
    'cli.ts'
  );
  try {
    const tsxCli = req.resolve('tsx/cli');
    return { command: process.execPath, prefixArgs: [tsxCli, srcCandidate] };
  } catch {
    return { command: 'tsx', prefixArgs: [srcCandidate] };
  }
}

export class SessionOrchestrator {
  private readonly store: DomainStore;
  private readonly runtimeAdapter: AgentRuntimeAdapter;
  private readonly pdfService: PdfService;
  private readonly vaultService: VaultService;
  private readonly dataRoot: string;
  private readonly dbPath: string;
  private readonly getApiBaseUrl: () => string;

  private readonly handles = new Map<string, RuntimeSessionHandle>();
  private readonly internalTokens = new Map<string, string>();
  private readonly wsClients = new Map<string, Set<WsLikeSocket>>();
  private readonly activeTurnSessions = new Set<string>();

  constructor(options: SessionOrchestratorOptions) {
    this.store = options.store;
    this.runtimeAdapter = options.runtimeAdapter;
    this.pdfService = options.pdfService;
    this.vaultService = options.vaultService;
    this.dataRoot = path.resolve(options.dataRoot);
    this.dbPath = path.resolve(options.dbPath);
    this.getApiBaseUrl = options.getApiBaseUrl;
  }

  private getAgentCwd(sessionId: string): string {
    const safeSessionId = sessionId.replace(/[^a-zA-Z0-9._-]/g, '_');
    const cwd = path.join(this.dataRoot, 'sessions', safeSessionId, 'agent-cwd');
    fs.mkdirSync(cwd, { recursive: true });
    return cwd;
  }

  private buildMcpLaunchConfig(sessionId: string, internalToken: string): McpServerLaunchConfig {
    const { command, prefixArgs } = resolveMcpCliEntry();
    const apiUrl = this.getApiBaseUrl();
    return {
      name: 'aristotle',
      transport: 'stdio',
      command,
      args: [
        ...prefixArgs,
        '--session-id',
        sessionId,
        '--db',
        this.dbPath,
        '--data-root',
        this.dataRoot,
        '--api-url',
        apiUrl,
      ],
      env: {
        ARISTOTLE_API_URL: apiUrl,
        ARISTOTLE_INTERNAL_TOKEN: internalToken,
        DO_NOT_TRACK: '1',
      },
    };
  }

  private ensureInternalToken(sessionId: string): string {
    const existing = this.internalTokens.get(sessionId);
    if (existing) {
      return existing;
    }
    const token = crypto.randomBytes(32).toString('hex');
    this.internalTokens.set(sessionId, token);
    return token;
  }

  verifyInternalToken(sessionId: string, token: string | undefined): boolean {
    if (!token) {
      return false;
    }
    const expected = this.internalTokens.get(sessionId);
    if (!expected) {
      return false;
    }
    return timingSafeTokenEquals(expected, token);
  }

  findSessionIdByInternalToken(token: string | undefined): string | null {
    if (!token) {
      return null;
    }
    let matchedSessionId: string | null = null;
    for (const [sessionId, expected] of this.internalTokens.entries()) {
      if (timingSafeTokenEquals(expected, token)) {
        matchedSessionId = sessionId;
      }
    }
    return matchedSessionId;
  }

  isTurnActive(sessionId: string): boolean {
    return this.activeTurnSessions.has(sessionId);
  }

  registerWsClient(sessionId: string, socket: WsLikeSocket): void {
    let clients = this.wsClients.get(sessionId);
    if (!clients) {
      clients = new Set();
      this.wsClients.set(sessionId, clients);
    }
    clients.add(socket);
  }

  unregisterWsClient(sessionId: string, socket: WsLikeSocket): void {
    const clients = this.wsClients.get(sessionId);
    if (!clients) return;
    clients.delete(socket);
    if (clients.size === 0) {
      this.wsClients.delete(sessionId);
    }
  }

  broadcast(sessionId: string, frame: WsServerFrame): void {
    const clients = this.wsClients.get(sessionId);
    if (!clients || clients.size === 0) {
      return;
    }
    const payload = JSON.stringify(frame);
    for (const client of clients) {
      if (client.readyState === 1) {
        try {
          client.send(payload);
        } catch {
          // Ignore individual socket write errors; socket close handler cleans up
        }
      }
    }
  }

  private toHydratedDto(session: StudySession): HydratedSessionResponse {
    const turns = this.store.sessions.listTurns(session.id);
    const proposals = this.store.sessions.listProposals(session.id);
    const graph = this.store.concepts.getConceptGraph(session.courseId);
    const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
    const seenConceptIds = new Set<string>();
    const reconciledAgenda: SessionAgendaItemDto[] = [];

    for (const item of session.agenda) {
      const liveNode = nodeById.get(item.conceptId);
      seenConceptIds.add(item.conceptId);
      reconciledAgenda.push({
        conceptId: item.conceptId,
        title: liveNode?.title ?? item.title,
        status: liveNode?.masteryState ?? item.status,
      });
    }

    const linkedLectureSet = new Set(session.linkedLectureIds);
    const additionalNodes =
      linkedLectureSet.size > 0
        ? graph.nodes.filter((n) => n.lectureId !== null && linkedLectureSet.has(n.lectureId))
        : session.agenda.length === 0
          ? graph.nodes.slice(0, 12)
          : [];

    for (const node of additionalNodes) {
      if (!seenConceptIds.has(node.id)) {
        seenConceptIds.add(node.id);
        reconciledAgenda.push({
          conceptId: node.id,
          title: node.title,
          status: node.masteryState,
        });
      }
    }

    return {
      id: session.id,
      courseId: session.courseId,
      mode: session.mode,
      stage: session.stage,
      energyLevel: session.energyLevel,
      status: session.status,
      targetDurationMin: session.targetDurationMin,
      activeFocusSec: session.activeFocusSec,
      idleTimeoutSec: session.idleTimeoutSec,
      startedAt: session.startedAt,
      lastActivityAt: session.lastActivityAt,
      pausedAt: session.pausedAt,
      endedAt: session.endedAt,
      acpSessionId: session.acpSessionId,
      linkedLectureIds: session.linkedLectureIds,
      linkedAssignmentId: session.linkedAssignmentId,
      linkedExamId: session.linkedExamId,
      linkedAttemptId: session.linkedAttemptId,
      activeAssetId: session.activeAssetId,
      activePageNumber: session.activePageNumber,
      agenda: reconciledAgenda,
      turns,
      proposals,
      summaryMd: session.summaryMd,
      markdownExportPath: session.markdownExportPath,
      parentSessionId: session.parentSessionId,
    };
  }

  getHydratedSession(sessionId: string): HydratedSessionResponse | null {
    const session = this.store.sessions.getSession(sessionId);
    if (!session) {
      return null;
    }
    return this.toHydratedDto(session);
  }

  private buildInitialAgenda(
    courseId: string,
    linkedLectureIds: string[],
    targetConceptIds: string[] = []
  ): SessionAgendaItemDto[] {
    const graph = this.store.concepts.getConceptGraph(courseId);
    const lectureSet = new Set(linkedLectureIds);

    if (targetConceptIds.length > 0) {
      const agenda: SessionAgendaItemDto[] = [];
      const seen = new Set<string>();

      for (const conceptId of targetConceptIds) {
        if (seen.has(conceptId)) continue;
        const concept = this.store.concepts.getConcept(conceptId);
        if (!concept) {
          throw new HttpError(
            404,
            'ERR_CONCEPT_NOT_FOUND',
            `Target concept '${conceptId}' not found.`
          );
        }
        if (concept.courseId !== courseId) {
          throw new HttpError(
            403,
            'ERR_CROSS_COURSE_DENIED',
            `Target concept '${conceptId}' does not belong to course '${courseId}'.`
          );
        }
        seen.add(concept.id);
        agenda.push({
          conceptId: concept.id,
          title: concept.title,
          status: concept.masteryState,
        });
      }

      if (lectureSet.size > 0) {
        for (const node of graph.nodes) {
          if (node.lectureId !== null && lectureSet.has(node.lectureId) && !seen.has(node.id)) {
            seen.add(node.id);
            agenda.push({
              conceptId: node.id,
              title: node.title,
              status: node.masteryState,
            });
          }
        }
      }

      return agenda;
    }

    const filtered =
      lectureSet.size > 0
        ? graph.nodes.filter((n) => n.lectureId !== null && lectureSet.has(n.lectureId))
        : graph.nodes.slice(0, 12);
    return filtered.map((n) => ({
      conceptId: n.id,
      title: n.title,
      status: n.masteryState,
    }));
  }

  async startSession(
    req: CreateSessionRequest,
    opts?: { parentSessionId?: string | null }
  ): Promise<HydratedSessionResponse> {
    const course = this.store.academic.getCourse(req.courseId);
    if (!course) {
      throw new HttpError(404, 'ERR_COURSE_NOT_FOUND', `Course '${req.courseId}' not found.`);
    }

    let sanitizedActiveAssetId: string | null = req.activeAssetId ?? null;
    let activeAssetLectureId: string | null = null;
    if (sanitizedActiveAssetId) {
      const asset = this.store.academic.getMaterialAsset(sanitizedActiveAssetId);
      if (!asset || asset.courseId !== req.courseId) {
        sanitizedActiveAssetId = null;
      } else if (asset.lectureId) {
        activeAssetLectureId = asset.lectureId;
      }
    }

    const linkedLectureIds =
      req.linkedLectureIds && req.linkedLectureIds.length > 0
        ? req.linkedLectureIds
        : activeAssetLectureId
          ? [activeAssetLectureId]
          : [];
    const targetConceptIds = req.targetConceptIds ?? [];
    const agenda = this.buildInitialAgenda(req.courseId, linkedLectureIds, targetConceptIds);
    const learnerProfile = this.store.queue.getLearnerProfile();
    const comfortableMin = Number.isFinite(learnerProfile.pacingProfile.comfortableSessionMinutes)
      ? Math.max(5, Math.min(240, Math.floor(learnerProfile.pacingProfile.comfortableSessionMinutes)))
      : 45;
    const defaultDuration = req.mode === 'LowEnergyWin' ? 15 : comfortableMin;
    if (req.mode === 'ExamPrepTimedSimulation' && sanitizedActiveAssetId !== null) {
      const lock = this.resolveTimedExamLockContext({
        courseId: req.courseId,
        mode: req.mode,
        linkedExamId: req.linkedExamId ?? null,
        linkedAttemptId: req.linkedAttemptId ?? null,
      });
      if (lock.preSubmitTimedSim) {
        if (lock.allowedAids === 'ClosedBook') {
          sanitizedActiveAssetId = null;
        } else if (
          lock.allowedAids === 'FormulaSheet' &&
          sanitizedActiveAssetId !== lock.formulaSheetAssetId
        ) {
          sanitizedActiveAssetId = null;
        }
      }
    }

    const initialStage: SessionStage = req.mode === 'LowEnergyWin' ? 'CoreWork' : 'Setup';

    const created = this.store.sessions.createSession({
      courseId: req.courseId,
      mode: req.mode,
      stage: initialStage,
      energyLevel: req.energyLevel ?? (req.mode === 'LowEnergyWin' ? 'Low' : 'Normal'),
      status: 'Active',
      targetDurationMin: req.targetDurationMin ?? defaultDuration,
      idleTimeoutSec: learnerProfile.idleTimeoutSec,
      linkedLectureIds,
      linkedAssignmentId: req.linkedAssignmentId ?? null,
      linkedExamId: req.linkedExamId ?? null,
      linkedAttemptId: req.linkedAttemptId ?? null,
      activeAssetId: sanitizedActiveAssetId,
      activePageNumber: sanitizedActiveAssetId && req.activePageNumber ? req.activePageNumber : null,
      agenda,
      parentSessionId: opts?.parentSessionId ?? null,
    });

    const dossier = buildSessionDossier(this.store, created.id);
    const systemPrompt = buildTutorSystemPrompt(dossier);
    const agentCwd = this.getAgentCwd(created.id);
    const internalToken = this.ensureInternalToken(created.id);
    const mcpServer = this.buildMcpLaunchConfig(created.id, internalToken);

    try {
      const handle = await this.runtimeAdapter.startSession({
        sessionId: created.id,
        dossier,
        systemPrompt,
        mcpServer,
        agentCwd,
      });

      this.handles.set(created.id, handle);
      const updated = this.store.sessions.updateSession(created.id, {
        acpSessionId: handle.acpSessionId,
        dossierSnapshot: dossier as unknown as Record<string, unknown>,
      });

      return this.toHydratedDto(updated ?? created);
    } catch (err) {
      this.internalTokens.delete(created.id);
      this.store.sessions.updateSession(created.id, {
        status: 'Paused',
        pausedAt: nowIso(),
        dossierSnapshot: dossier as unknown as Record<string, unknown>,
      });
      throw err;
    }
  }

  transitionStage(sessionId: string, nextStage: SessionStage): HydratedSessionResponse {
    const session = this.store.sessions.getSession(sessionId);
    if (!session) {
      throw new HttpError(404, 'ERR_SESSION_NOT_FOUND', `Session '${sessionId}' not found.`);
    }

    if (!isValidStageTransition(session.stage, nextStage)) {
      throw new HttpError(
        400,
        'ERR_INVALID_STAGE_TRANSITION',
        `Invalid session stage transition from '${session.stage}' to '${nextStage}'.`
      );
    }

    const updated =
      session.stage === nextStage
        ? session
        : (this.store.sessions.updateSession(sessionId, { stage: nextStage }) ?? session);

    this.broadcast(sessionId, {
      type: 'stage.changed',
      stage: updated.stage,
    });

    return this.toHydratedDto(updated);
  }

  handleFocusHeartbeat(
    sessionId: string,
    activeInteraction: boolean
  ): { activeFocusSec: number; status: 'Active' | 'Paused'; autoPausedIdle: boolean } {
    const res = this.store.sessions.recordFocusHeartbeat(sessionId, nowIso(), activeInteraction);
    const status: 'Active' | 'Paused' = res.session.status === 'Active' ? 'Active' : 'Paused';
    this.broadcast(sessionId, {
      type: 'timer.tick',
      activeFocusSec: res.activeFocusSec,
      status,
      autoPausedIdle: res.autoPaused,
    });
    return {
      activeFocusSec: res.activeFocusSec,
      status,
      autoPausedIdle: res.autoPaused,
    };
  }

  handleSlideFocus(sessionId: string, assetId: string, pageNumber: number): void {
    const session = this.store.sessions.getSession(sessionId);
    if (!session) {
      throw new HttpError(404, 'ERR_SESSION_NOT_FOUND', `Session '${sessionId}' not found.`);
    }

    const asset = this.store.academic.getMaterialAsset(assetId);
    if (!asset) {
      throw new HttpError(404, 'ERR_ASSET_NOT_FOUND', `Material asset '${assetId}' not found.`);
    }
    if (asset.courseId !== session.courseId) {
      throw new HttpError(
        403,
        'ERR_CROSS_COURSE_DENIED',
        `Material asset '${assetId}' does not belong to the active session course.`
      );
    }

    const lock = this.resolveTimedExamLockContext(session);
    if (lock.preSubmitTimedSim) {
      if (lock.allowedAids === 'ClosedBook') {
        throw new HttpError(
          403,
          'ERR_ALLOWED_AIDS_DENIED',
          'Slide focus is denied under ClosedBook exam rules.'
        );
      }
      if (
        lock.allowedAids === 'FormulaSheet' &&
        asset.id !== lock.formulaSheetAssetId
      ) {
        throw new HttpError(
          403,
          'ERR_ALLOWED_AIDS_DENIED',
          'Under FormulaSheet exam rules, slide focus is restricted to the designated formula sheet.'
        );
      }
    }

    this.store.sessions.updateSession(sessionId, {
      activeAssetId: assetId,
      activePageNumber: pageNumber,
      lastActivityAt: nowIso(),
    });
  }

  pauseSession(sessionId: string): HydratedSessionResponse {
    const session = this.store.sessions.getSession(sessionId);
    if (!session) {
      throw new HttpError(404, 'ERR_SESSION_NOT_FOUND', `Session '${sessionId}' not found.`);
    }
    if (session.status === 'Completed' || session.status === 'Abandoned') {
      return this.toHydratedDto(session);
    }

    const now = nowIso();
    if (session.status === 'Active') {
      this.store.sessions.recordFocusHeartbeat(sessionId, now, true);
    }

    const paused =
      this.store.sessions.updateSession(sessionId, {
        status: 'Paused',
        pausedAt: now,
      }) ?? this.store.sessions.getSession(sessionId)!;

    this.broadcast(sessionId, {
      type: 'timer.tick',
      activeFocusSec: paused.activeFocusSec,
      status: 'Paused',
      autoPausedIdle: false,
    });

    return this.toHydratedDto(paused);
  }

  async resumeSession(sessionId: string): Promise<HydratedSessionResponse> {
    const session = this.store.sessions.getSession(sessionId);
    if (!session) {
      throw new HttpError(404, 'ERR_SESSION_NOT_FOUND', `Session '${sessionId}' not found.`);
    }
    if (session.status === 'Completed' || session.status === 'Abandoned') {
      throw new HttpError(
        409,
        'ERR_SESSION_ENDED',
        `Session '${sessionId}' is already '${session.status}' and cannot be resumed.`
      );
    }

    const dossier = buildSessionDossier(this.store, sessionId);
    const systemPrompt = buildTutorSystemPrompt(dossier);
    const agentCwd = this.getAgentCwd(sessionId);
    const internalToken = this.ensureInternalToken(sessionId);
    const mcpServer = this.buildMcpLaunchConfig(sessionId, internalToken);

    let handle: RuntimeSessionHandle;
    try {
      handle = session.acpSessionId
        ? await this.runtimeAdapter.resumeSession({
            sessionId,
            acpSessionId: session.acpSessionId,
            dossier,
            systemPrompt,
            mcpServer,
            agentCwd,
          })
        : await this.runtimeAdapter.startSession({
            sessionId,
            dossier,
            systemPrompt,
            mcpServer,
            agentCwd,
          });
    } catch (err) {
      this.handles.delete(sessionId);
      this.internalTokens.delete(sessionId);
      this.store.sessions.updateSession(sessionId, {
        status: 'Paused',
        pausedAt: session.pausedAt ?? nowIso(),
        dossierSnapshot: dossier as unknown as Record<string, unknown>,
      });
      throw err;
    }

    const now = nowIso();
    this.handles.set(sessionId, handle);
    const updated =
      this.store.sessions.updateSession(sessionId, {
        status: 'Active',
        pausedAt: null,
        lastActivityAt: now,
        acpSessionId: handle.acpSessionId,
        dossierSnapshot: dossier as unknown as Record<string, unknown>,
      }) ?? this.store.sessions.getSession(sessionId)!;

    const hydrated = this.toHydratedDto(updated);
    this.broadcast(sessionId, {
      type: 'timer.tick',
      activeFocusSec: updated.activeFocusSec,
      status: 'Active',
      autoPausedIdle: false,
    });
    this.broadcast(sessionId, {
      type: 'session.snapshot',
      session: hydrated,
    });

    return hydrated;
  }

  private resolveTimedExamLockContext(session: {
    id?: string;
    courseId: string;
    mode: SessionMode;
    linkedExamId: string | null;
    linkedAttemptId: string | null;
  }): {
    preSubmitTimedSim: boolean;
    allowedAids: AllowedAids;
    formulaSheetAssetId: string | null;
  } {
    let attempt = session.linkedAttemptId
      ? this.store.academic.getExamAttempt(session.linkedAttemptId)
      : null;
    let exam = session.linkedExamId
      ? this.store.academic.getExam(session.linkedExamId)
      : null;

    if (!attempt && session.id && exam) {
      attempt =
        this.store.academic
          .listExamAttempts(exam.id)
          .find((a) => a.sessionId === session.id) ?? null;
    }
    if (!exam && attempt) {
      exam = this.store.academic.getExam(attempt.examId);
    }
    if (exam && exam.courseId !== session.courseId) {
      exam = null;
    }

    const submitted =
      attempt !== null && (attempt.status === 'Submitted' || attempt.status === 'Graded');
    const preSubmitTimedSim = session.mode === 'ExamPrepTimedSimulation' && !submitted;
    const allowedAids: AllowedAids = exam?.allowedAids ?? 'ClosedBook';
    const formulaSheetAssetId = resolveExamFormulaSheetAssetId(this.store, exam);

    return {
      preSubmitTimedSim,
      allowedAids,
      formulaSheetAssetId,
    };
  }

  private async resolveAttachments(
    session: StudySession,
    inputs: TurnAttachmentInput[] | undefined
  ): Promise<TurnAttachment[]> {
    if (!inputs || inputs.length === 0) {
      return [];
    }

    const lock = this.resolveTimedExamLockContext(session);
    const resolved: TurnAttachment[] = [];
    for (const item of inputs) {
      let base64Data = item.base64Data;
      let textContent = item.textContent;

      if (item.kind === 'slide_crop' || item.kind === 'slide_page') {
        if (lock.preSubmitTimedSim) {
          if (lock.allowedAids === 'ClosedBook') {
            continue;
          }
          if (lock.allowedAids === 'FormulaSheet') {
            if (!item.refId) {
              continue;
            }
            const parsed = parseSlideRef(item.refId);
            if (!lock.formulaSheetAssetId || parsed.assetId !== lock.formulaSheetAssetId) {
              continue;
            }
            const asset = this.store.academic.getMaterialAsset(parsed.assetId);
            if (!asset || asset.courseId !== session.courseId) {
              continue;
            }
            if (!base64Data && parsed.pageNumber) {
              const pdfAbsPath = this.vaultService.resolveVaultPath(asset.vaultRelPath);
              const rendered = await this.pdfService.renderPagePng({
                assetId: asset.id,
                pdfAbsPath,
                pageNumber: parsed.pageNumber,
                crop: parsed.crop,
              });
              base64Data = rendered.buffer.toString('base64');
            }
          } else if (item.refId) {
            const parsed = parseSlideRef(item.refId);
            const asset = this.store.academic.getMaterialAsset(parsed.assetId);
            if (!asset || asset.courseId !== session.courseId) {
              continue;
            }
            if (!base64Data && parsed.pageNumber) {
              const pdfAbsPath = this.vaultService.resolveVaultPath(asset.vaultRelPath);
              const rendered = await this.pdfService.renderPagePng({
                assetId: asset.id,
                pdfAbsPath,
                pageNumber: parsed.pageNumber,
                crop: parsed.crop,
              });
              base64Data = rendered.buffer.toString('base64');
            }
          }
        } else if (item.refId) {
          const parsed = parseSlideRef(item.refId);
          const asset = this.store.academic.getMaterialAsset(parsed.assetId);
          if (!asset || asset.courseId !== session.courseId) {
            continue;
          }
          if (!base64Data && parsed.pageNumber) {
            const pdfAbsPath = this.vaultService.resolveVaultPath(asset.vaultRelPath);
            const rendered = await this.pdfService.renderPagePng({
              assetId: asset.id,
              pdfAbsPath,
              pageNumber: parsed.pageNumber,
              crop: parsed.crop,
            });
            base64Data = rendered.buffer.toString('base64');
          }
        }
      } else if (item.kind === 'whiteboard' && item.refId) {
        const snapshot = this.store.sessions.getWhiteboardSnapshot(item.refId);
        const allowed =
          snapshot !== null &&
          snapshot.courseId === session.courseId &&
          (!lock.preSubmitTimedSim || snapshot.sessionId === session.id);
        if (!allowed) {
          base64Data = undefined;
        } else if (!base64Data && snapshot) {
          const pngAbsPath = this.vaultService.resolveVaultPath(snapshot.pngRelPath);
          if (fs.existsSync(pngAbsPath)) {
            const pngBuffer = await fs.promises.readFile(pngAbsPath);
            base64Data = pngBuffer.toString('base64');
          }
        }
      } else if (item.kind === 'code') {
        if (!textContent) {
          const ws = this.store.sessions.getCodeWorkspace(session.id);
          if (ws && ws.courseId === session.courseId) {
            const run = ws.lastRun as Record<string, unknown> | null;
            const untrustedSections: string[] = [`Source (${ws.filename}):\n${ws.sourceCode}`];
            if (ws.stdinText.trim().length > 0) {
              untrustedSections.push(`stdin:\n${ws.stdinText}`);
            }
            const headerLines: string[] = [`Code Workspace: ${ws.filename} (${ws.language})`];
            if (run) {
              headerLines.push(
                `Last Run: exitCode=${String(run.exitCode ?? 'null')}, timedOut=${Boolean(run.timedOut)}, oomKilled=${Boolean(run.oomKilled)}, durationMs=${String(run.durationMs ?? 0)}`
              );
              if (typeof run.stdout === 'string' && run.stdout.trim().length > 0) {
                untrustedSections.push(`stdout:\n${run.stdout}`);
              }
              if (typeof run.stderr === 'string' && run.stderr.trim().length > 0) {
                untrustedSections.push(`stderr:\n${run.stderr}`);
              }
            }
            const wrappedBundle = wrapUntrustedMaterial(untrustedSections.join('\n\n'), {
              assetId: ws.id,
              label: ws.filename,
            });
            textContent = [...headerLines, wrappedBundle].join('\n\n');
          }
        } else if (!isFullyBoundedUntrustedCode(textContent)) {
          textContent = wrapUntrustedMaterial(textContent, {
            assetId: item.refId ?? session.id,
            label: item.caption || 'inline-code',
          });
        }
      }

      resolved.push({
        kind: item.kind,
        mimeType: item.mimeType,
        ...(base64Data ? { base64Data } : {}),
        ...(textContent !== undefined ? { textContent } : {}),
        caption: item.caption ?? '',
      });
    }
    return resolved;
  }

  private handleRuntimeFailure(
    sessionId: string,
    code: RuntimeErrorCode,
    message: string
  ): void {
    const now = nowIso();
    const current = this.store.sessions.getSession(sessionId);
    if (!current || current.status === 'Completed' || current.status === 'Abandoned') {
      if (code === 'SUBPROCESS_CRASHED' || code === 'INTERNAL') {
        this.handles.delete(sessionId);
      }
      return;
    }

    if (current.status === 'Active') {
      this.store.sessions.recordFocusHeartbeat(sessionId, now, true);
    }

    const paused = this.store.sessions.updateSession(sessionId, {
      status: 'Paused',
      pausedAt: now,
    });

    if (code === 'SUBPROCESS_CRASHED' || code === 'INTERNAL') {
      this.handles.delete(sessionId);
    }

    const recoverable =
      code === 'SUBPROCESS_CRASHED' ||
      code === 'AUTH_REQUIRED' ||
      code === 'QUOTA_EXCEEDED';

    this.broadcast(sessionId, {
      type: 'turn.error',
      code,
      message,
      recoverable,
    });

    this.broadcast(sessionId, {
      type: 'timer.tick',
      activeFocusSec: paused?.activeFocusSec ?? current?.activeFocusSec ?? 0,
      status: 'Paused',
      autoPausedIdle: false,
    });
  }

  async handleClientTurn(
    sessionId: string,
    frame: {
      clientMessageId: string;
      text: string;
      attachments?: TurnAttachmentInput[];
    }
  ): Promise<void> {
    const session = this.store.sessions.getSession(sessionId);
    if (!session) {
      this.broadcast(sessionId, {
        type: 'turn.error',
        code: 'INTERNAL',
        message: `Session '${sessionId}' not found.`,
        recoverable: false,
      });
      return;
    }

    if (session.status === 'Completed' || session.status === 'Abandoned') {
      this.broadcast(sessionId, {
        type: 'turn.error',
        code: 'INTERNAL',
        message: `Session '${sessionId}' has already ended.`,
        recoverable: false,
      });
      return;
    }

    if (this.activeTurnSessions.has(sessionId)) {
      this.broadcast(sessionId, {
        type: 'turn.error',
        code: 'INTERNAL',
        message: 'A tutor turn is already in progress for this session.',
        recoverable: true,
      });
      return;
    }

    this.activeTurnSessions.add(sessionId);
    try {
      // Record active focus interaction on turn submission
      const prevStatus = session.status;
      const hb = this.store.sessions.recordFocusHeartbeat(sessionId, nowIso(), true);
      if (hb.deltaSec > 0 || hb.autoPaused || hb.session.status !== prevStatus) {
        this.broadcast(sessionId, {
          type: 'timer.tick',
          activeFocusSec: hb.activeFocusSec,
          status: hb.session.status === 'Active' ? 'Active' : 'Paused',
          autoPausedIdle: hb.autoPaused,
        });
      }

      const persistedAttachments: Array<Record<string, unknown>> = (frame.attachments ?? []).map(
        (att) => ({
          kind: att.kind,
          ...(att.refId ? { refId: att.refId } : {}),
          ...(att.relPath ? { relPath: att.relPath } : {}),
          mimeType: att.mimeType,
          caption: att.caption ?? '',
        })
      );

      const studentTurn = this.store.sessions.appendTurn({
        sessionId,
        role: 'student',
        contentMd: frame.text,
        attachments: persistedAttachments,
        tokenEstimate: Math.max(1, Math.ceil(frame.text.length / 4)),
      });

      const handle = this.handles.get(sessionId);
      if (!handle) {
        this.handleRuntimeFailure(
          sessionId,
          'SUBPROCESS_CRASHED',
          'Agent runtime process is not running. Resume the session to reconnect.'
        );
        return;
      }

      const resolvedAttachments = await this.resolveAttachments(
        session,
        frame.attachments
      );

      const stageBeforeTurn = session.stage;
      const turnId = newId();
      const nextSeq = studentTurn.seq + 1;
      this.broadcast(sessionId, {
        type: 'turn.started',
        turnId,
        seq: nextSeq,
      });

      const textParts: string[] = [];
      const toolCalls: Array<Record<string, unknown>> = [];
      const toolCallIndexById = new Map<string, number>();
      let doneEvent: Extract<RuntimeEvent, { type: 'turn_done' }> | null = null;
      let errorEvent: Extract<RuntimeEvent, { type: 'error' }> | null = null;

      try {
        await this.runtimeAdapter.sendTurn(handle, frame.text, resolvedAttachments, (ev) => {
          switch (ev.type) {
            case 'text_delta':
              textParts.push(ev.text);
              this.broadcast(sessionId, {
                type: 'turn.delta',
                turnId,
                textDelta: ev.text,
              });
              break;
            case 'thought_delta':
              this.broadcast(sessionId, {
                type: 'turn.thought',
                turnId,
                thoughtDelta: ev.text,
              });
              break;
            case 'tool_call_start': {
              const entry: Record<string, unknown> = {
                callId: ev.callId,
                toolName: ev.toolName,
                argsPreview: ev.argsPreview,
                ok: null,
                summary: '',
              };
              toolCallIndexById.set(ev.callId, toolCalls.length);
              toolCalls.push(entry);
              this.broadcast(sessionId, {
                type: 'tool.call',
                turnId,
                callId: ev.callId,
                toolName: ev.toolName,
                argsPreview: ev.argsPreview,
              });
              break;
            }
            case 'tool_call_end': {
              const idx = toolCallIndexById.get(ev.callId);
              if (idx !== undefined) {
                toolCalls[idx] = {
                  ...toolCalls[idx],
                  ok: ev.ok,
                  summary: ev.summary,
                };
              }
              this.broadcast(sessionId, {
                type: 'tool.result',
                turnId,
                callId: ev.callId,
                ok: ev.ok,
                summary: ev.summary,
              });
              break;
            }
            case 'turn_done':
              doneEvent = ev;
              break;
            case 'error':
              errorEvent = ev;
              break;
          }
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.handleRuntimeFailure(sessionId, 'SUBPROCESS_CRASHED', message);
        return;
      }

      if (errorEvent) {
        const runtimeErr = errorEvent as Extract<RuntimeEvent, { type: 'error' }>;
        this.handleRuntimeFailure(sessionId, runtimeErr.code, runtimeErr.message);
        return;
      }

      const finalDone = doneEvent as Extract<RuntimeEvent, { type: 'turn_done' }> | null;
      if (finalDone?.stopReason === 'cancelled') {
        const cancelCode: WsErrorCode = 'CANCELLED';
        this.broadcast(sessionId, {
          type: 'turn.error',
          code: cancelCode,
          message: 'Turn was cancelled.',
          recoverable: true,
        });
        return;
      }

      const contentMd = textParts.join('');
      const refreshedSession = this.store.sessions.getSession(sessionId) ?? session;
      const citations = extractSlideCitations(contentMd, refreshedSession.activeAssetId);
      const turnTokenEstimate =
        finalDone?.tokenEstimate ??
        Math.max(1, Math.ceil((frame.text.length + contentMd.length) / 4));

      const tutorTurn = this.store.sessions.appendTurn({
        sessionId,
        role: 'tutor',
        contentMd,
        citations,
        toolCalls,
        tokenEstimate: turnTokenEstimate,
      });

      const allTurns = this.store.sessions.listTurns(sessionId);
      const cumulativeTokens = allTurns.reduce((sum, t) => sum + (t.tokenEstimate ?? 0), 0);
      const recommendHandoff = cumulativeTokens >= HANDOFF_TOKEN_THRESHOLD;

      this.broadcast(sessionId, {
        type: 'turn.completed',
        turn: tutorTurn,
        tokenEstimate: cumulativeTokens,
        recommendHandoff,
      });

      const postTurnSession = this.store.sessions.getSession(sessionId) ?? refreshedSession;
      if (postTurnSession.status === 'Completed' || postTurnSession.status === 'Abandoned') {
        this.broadcast(sessionId, {
          type: 'session.snapshot',
          session: this.toHydratedDto(postTurnSession),
        });
        const liveHandle = this.handles.get(sessionId);
        if (liveHandle) {
          this.handles.delete(sessionId);
          this.internalTokens.delete(sessionId);
          try {
            await this.runtimeAdapter.endSession(liveHandle);
          } catch {
            // Best-effort cleanup after MCP-triggered finalize_session_wrapup
          }
        }
      } else if (
        postTurnSession.status === 'Active' &&
        postTurnSession.stage === stageBeforeTurn
      ) {
        const calledTools = new Set(
          toolCalls.map((tc) => normalizeToolBaseName(tc.toolName)).filter(Boolean)
        );
        if (!calledTools.has('transition_session_stage')) {
          const tutorTurnCount = allTurns.filter((t) => t.role === 'tutor').length;
          let fallbackStage: SessionStage | null = null;

          if (
            detectNewsIntakeCue(contentMd) &&
            isValidStageTransition(postTurnSession.stage, 'NewsIntake')
          ) {
            fallbackStage = 'NewsIntake';
          } else if (postTurnSession.stage === 'Setup') {
            const hasDueRecalls =
              postTurnSession.mode !== 'LowEnergyWin' &&
              postTurnSession.mode !== 'ExamPrepTimedSimulation' &&
              this.store.concepts.listDueColdRecalls(postTurnSession.courseId, nowIso()).length > 0;
            const startedTeachingMaterial =
              calledTools.has('read_slide_page') || calledTools.has('upsert_lecture_concepts');
            fallbackStage = hasDueRecalls && !startedTeachingMaterial ? 'WarmUp' : 'CoreWork';
          } else if (postTurnSession.stage === 'WarmUp') {
            if (
              calledTools.has('read_slide_page') ||
              calledTools.has('upsert_lecture_concepts') ||
              tutorTurnCount >= 2
            ) {
              fallbackStage = 'CoreWork';
            }
          } else if (postTurnSession.stage === 'CoreWork') {
            if (detectMasteryGateCue(contentMd)) {
              fallbackStage = 'MasteryGate';
            }
          } else if (postTurnSession.stage === 'MasteryGate') {
            if (
              (calledTools.has('read_slide_page') ||
                calledTools.has('upsert_lecture_concepts')) &&
              !detectMasteryGateCue(contentMd) &&
              !calledTools.has('record_mastery_check')
            ) {
              fallbackStage = 'CoreWork';
            }
          }

          if (
            fallbackStage !== null &&
            fallbackStage !== postTurnSession.stage &&
            isValidStageTransition(postTurnSession.stage, fallbackStage)
          ) {
            this.store.sessions.updateSession(sessionId, { stage: fallbackStage });
            this.broadcast(sessionId, {
              type: 'stage.changed',
              stage: fallbackStage,
            });
          }
        }
      }
    } finally {
      this.activeTurnSessions.delete(sessionId);
    }
  }

  async cancelTurn(sessionId: string): Promise<void> {
    const handle = this.handles.get(sessionId);
    if (!handle) {
      return;
    }
    await this.runtimeAdapter.cancelTurn(handle);
  }

  resolveProposal(
    sessionId: string,
    proposalId: string,
    resolution: ResolveProposalInput
  ): ResolveProposalResult {
    const existing = this.store.sessions.getProposal(proposalId);
    if (!existing || existing.sessionId !== sessionId) {
      throw new HttpError(
        404,
        'ERR_PROPOSAL_NOT_FOUND',
        `Proposal '${proposalId}' not found for session '${sessionId}'.`
      );
    }

    const result = this.store.sessions.resolveProposal(proposalId, resolution);
    this.broadcast(sessionId, {
      type: 'proposal.resolved',
      proposal: result.proposal,
    });
    return result;
  }

  async endSession(
    sessionId: string,
    input: EndSessionRequestInput = {}
  ): Promise<HydratedSessionResponse> {
    const session = this.store.sessions.getSession(sessionId);
    if (!session) {
      throw new HttpError(404, 'ERR_SESSION_NOT_FOUND', `Session '${sessionId}' not found.`);
    }

    const now = nowIso();
    if (session.status === 'Active') {
      this.store.sessions.recordFocusHeartbeat(sessionId, now, true);
    }

    const completedSet = new Set(input.completedConceptIds ?? []);
    const unfinishedItems: FinalizeUnfinishedItemInput[] = [...(input.unfinishedItems ?? [])];

    // Add uncompleted target concepts to catch-up items if not already tracked
    const existingOpenCatchUp = this.store.queue.listCatchUpItems({
      courseId: session.courseId,
      status: 'Open',
    });
    const existingConceptRefs = new Set(
      existingOpenCatchUp
        .filter((item) => item.refType === 'concept' && item.refId)
        .map((item) => item.refId!)
    );
    const pendingUnfinishedRefs = new Set(
      unfinishedItems
        .filter((item) => item.refType === 'concept' && item.refId)
        .map((item) => item.refId!)
    );

    const graph = this.store.concepts.getConceptGraph(session.courseId);
    const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
    const targetConceptIds = new Set<string>(session.agenda.map((a) => a.conceptId));
    if (session.linkedLectureIds.length > 0) {
      const lecSet = new Set(session.linkedLectureIds);
      for (const node of graph.nodes) {
        if (node.lectureId && lecSet.has(node.lectureId)) {
          targetConceptIds.add(node.id);
        }
      }
    }

    for (const conceptId of targetConceptIds) {
      if (completedSet.has(conceptId)) continue;
      if (existingConceptRefs.has(conceptId) || pendingUnfinishedRefs.has(conceptId)) continue;
      const node = nodeById.get(conceptId);
      if (!node) continue;
      if (node.masteryState === 'Solid' || node.masteryState === 'ExamReady') continue;

      unfinishedItems.push({
        kind: 'UnfinishedSlides',
        refType: 'concept',
        refId: node.id,
        description: `Unfinished target concept from session: ${node.title}`,
        triageTier: 'Important',
        estMinutes: 15,
      });
      pendingUnfinishedRefs.add(node.id);
    }

    this.store.sessions.finalizeWrapUp(sessionId, {
      summaryMd: input.summaryMd ?? session.summaryMd ?? '',
      completedConceptIds: input.completedConceptIds ?? [],
      unfinishedItems,
      nextRecommendedSession: input.nextRecommendedSession ?? null,
      nowIso: now,
    });

    this.store.exporter.exportSessionNote(sessionId);

    const handle = this.handles.get(sessionId);
    if (handle) {
      this.handles.delete(sessionId);
      try {
        await this.runtimeAdapter.endSession(handle);
      } catch {
        // Ensure cleanup completes even if subprocess already exited
      }
    }

    this.internalTokens.delete(sessionId);

    const finalized = this.store.sessions.getSession(sessionId)!;
    const hydrated = this.toHydratedDto(finalized);
    this.broadcast(sessionId, { type: 'stage.changed', stage: 'WrapUp' });
    this.broadcast(sessionId, { type: 'session.snapshot', session: hydrated });

    return hydrated;
  }

  async handoffPart2(sessionId: string): Promise<HydratedSessionResponse> {
    const parent = this.store.sessions.getSession(sessionId);
    if (!parent) {
      throw new HttpError(404, 'ERR_SESSION_NOT_FOUND', `Session '${sessionId}' not found.`);
    }

    const targetConceptIds =
      parent.agenda.length > 0 ? parent.agenda.map((item) => item.conceptId) : undefined;

    return this.startSession(
      {
        courseId: parent.courseId,
        mode: parent.mode,
        energyLevel: parent.energyLevel,
        targetDurationMin: parent.targetDurationMin,
        linkedLectureIds: parent.linkedLectureIds,
        ...(targetConceptIds ? { targetConceptIds } : {}),
        linkedAssignmentId: parent.linkedAssignmentId,
        linkedExamId: parent.linkedExamId,
        linkedAttemptId: parent.linkedAttemptId,
        activeAssetId: parent.activeAssetId,
        activePageNumber: parent.activePageNumber,
      },
      { parentSessionId: parent.id }
    );
  }

  handleUnexpectedCrash(sessionId: string, code: RuntimeErrorCode, message: string): void {
    if (!this.store.sessions.getSession(sessionId)) {
      return;
    }
    this.handleRuntimeFailure(sessionId, code, message);
  }

  simulateAcpCrash(sessionId: string): HydratedSessionResponse {
    const session = this.store.sessions.getSession(sessionId);
    if (!session) {
      throw new HttpError(404, 'ERR_SESSION_NOT_FOUND', `Session '${sessionId}' not found.`);
    }

    const maybeMock = this.runtimeAdapter as {
      simulateCrash?: (id: string, message?: string) => void;
    };
    if (typeof maybeMock.simulateCrash === 'function') {
      maybeMock.simulateCrash(sessionId, 'Simulated ACP subprocess crash via test hook.');
    }

    this.handleRuntimeFailure(
      sessionId,
      'SUBPROCESS_CRASHED',
      'Simulated ACP subprocess crash via test hook.'
    );

    const updated = this.store.sessions.getSession(sessionId)!;
    return this.toHydratedDto(updated);
  }

  async closeAll(): Promise<void> {
    for (const clients of this.wsClients.values()) {
      for (const client of clients) {
        try {
          client.close(1001, 'Server shutting down');
        } catch {
          // ignore
        }
      }
    }
    this.wsClients.clear();

    const handles = Array.from(this.handles.values());
    this.handles.clear();
    this.internalTokens.clear();

    await Promise.allSettled(handles.map((handle) => this.runtimeAdapter.endSession(handle)));
  }
}
