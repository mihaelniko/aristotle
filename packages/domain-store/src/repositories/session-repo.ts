import type {
  ActivityType,
  AllowedAids,
  AssignmentPlatform,
  AssignmentStatus,
  CatchUpKind,
  CodeLanguage,
  DblStatus,
  EnergyLevel,
  ExamFormatTag,
  ExamKind,
  GradingRules,
  HintTier,
  LectureStatus,
  ProposalKind,
  ProposalResolutionAction,
  ProposalStatus,
  SessionAgendaItemDto,
  SessionMode,
  SessionStage,
  SessionStatus,
  TriageTier,
  TurnCitationDto,
  TurnRole,
} from '@aristotle/shared';
import { computeActiveFocusIncrement } from '../calculators/idle-timer.js';
import type { AristotleDb } from '../db.js';
import { newId, nowIso } from '../ids.js';
import type { AcademicRepo } from './academic-repo.js';
import type { QueueRepo } from './queue-repo.js';

export interface StudySession {
  id: string;
  courseId: string;
  mode: SessionMode;
  stage: SessionStage;
  energyLevel: EnergyLevel;
  status: SessionStatus;
  targetDurationMin: number;
  activeFocusSec: number;
  idleTimeoutSec: number;
  startedAt: string;
  lastActivityAt: string;
  pausedAt: string | null;
  endedAt: string | null;
  acpSessionId: string | null;
  linkedLectureIds: string[];
  linkedAssignmentId: string | null;
  linkedExamId: string | null;
  linkedAttemptId: string | null;
  activeAssetId: string | null;
  activePageNumber: number | null;
  agenda: SessionAgendaItemDto[];
  dossierSnapshot: Record<string, unknown>;
  summaryMd: string;
  nextRecommended: Record<string, unknown> | null;
  markdownExportPath: string | null;
  parentSessionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSessionInput {
  courseId: string;
  mode: SessionMode;
  stage?: SessionStage;
  energyLevel?: EnergyLevel;
  status?: SessionStatus;
  targetDurationMin?: number;
  idleTimeoutSec?: number;
  startedAt?: string;
  acpSessionId?: string | null;
  linkedLectureIds?: string[];
  linkedAssignmentId?: string | null;
  linkedExamId?: string | null;
  linkedAttemptId?: string | null;
  activeAssetId?: string | null;
  activePageNumber?: number | null;
  agenda?: SessionAgendaItemDto[];
  dossierSnapshot?: Record<string, unknown>;
  parentSessionId?: string | null;
}

export interface UpdateSessionPatch {
  stage?: SessionStage;
  energyLevel?: EnergyLevel;
  status?: SessionStatus;
  targetDurationMin?: number;
  activeFocusSec?: number;
  idleTimeoutSec?: number;
  lastActivityAt?: string;
  pausedAt?: string | null;
  endedAt?: string | null;
  acpSessionId?: string | null;
  linkedLectureIds?: string[];
  linkedAssignmentId?: string | null;
  linkedExamId?: string | null;
  linkedAttemptId?: string | null;
  activeAssetId?: string | null;
  activePageNumber?: number | null;
  agenda?: SessionAgendaItemDto[];
  dossierSnapshot?: Record<string, unknown>;
  summaryMd?: string;
  nextRecommended?: Record<string, unknown> | null;
  markdownExportPath?: string | null;
}

export interface SessionTurn {
  id: string;
  sessionId: string;
  seq: number;
  role: TurnRole;
  contentMd: string;
  attachments: Array<Record<string, unknown>>;
  citations: TurnCitationDto[];
  toolCalls: Array<Record<string, unknown>>;
  tokenEstimate: number;
  createdAt: string;
}

export interface AppendTurnInput {
  sessionId: string;
  role: TurnRole;
  contentMd: string;
  attachments?: Array<Record<string, unknown>>;
  citations?: TurnCitationDto[];
  toolCalls?: Array<Record<string, unknown>>;
  tokenEstimate?: number;
  createdAt?: string;
}

export interface FocusHeartbeatResult {
  session: StudySession;
  deltaSec: number;
  autoPaused: boolean;
  activeFocusSec: number;
}

export interface TimeLogSlice {
  id: string;
  sessionId: string | null;
  courseId: string;
  activityType: ActivityType;
  startedAt: string;
  endedAt: string;
  activeSec: number;
  isManual: boolean;
  note: string;
  createdAt: string;
}

export interface AddManualTimeLogInput {
  courseId: string;
  sessionId?: string | null;
  activityType: ActivityType;
  startedAt: string;
  endedAt: string;
  activeSec: number;
  note?: string;
}

export interface TimeLogFilters {
  courseId?: string;
  sessionId?: string;
  fromIso?: string;
  toIso?: string;
}

export interface HintTierEvent {
  id: string;
  assignmentId: string;
  sessionId: string;
  problemRef: string;
  tier: HintTier;
  studentAttemptSummary: string;
  createdAt: string;
}

export interface RecordHintTierEventInput {
  assignmentId: string;
  sessionId: string;
  problemRef: string;
  tier: HintTier;
  studentAttemptSummary: string;
  createdAt?: string;
}

export interface SessionProposal {
  id: string;
  sessionId: string;
  courseId: string;
  kind: ProposalKind;
  summaryText: string;
  payload: Record<string, unknown>;
  status: ProposalStatus;
  resolvedPayload: Record<string, unknown> | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface CreateProposalInput {
  sessionId: string;
  courseId: string;
  kind: ProposalKind;
  summaryText: string;
  payload: Record<string, unknown>;
}

export interface ResolveProposalInput {
  action: ProposalResolutionAction;
  editedPayload?: Record<string, unknown>;
}

export interface ResolveProposalResult {
  proposal: SessionProposal;
  committedEntityId: string | null;
}

export interface McpAuditLogEntry {
  id: string;
  sessionId: string;
  toolName: string;
  mode: string;
  allowed: boolean;
  args: Record<string, unknown>;
  resultSummary: string;
  errorCode: string | null;
  createdAt: string;
}

export interface LogMcpAuditInput {
  sessionId: string;
  toolName: string;
  mode: string;
  allowed: boolean;
  args: Record<string, unknown>;
  resultSummary?: string;
  errorCode?: string | null;
}

export interface WhiteboardSnapshot {
  id: string;
  sessionId: string;
  courseId: string;
  title: string;
  sceneRelPath: string;
  pngRelPath: string;
  createdAt: string;
}

export interface SaveWhiteboardSnapshotInput {
  id?: string;
  sessionId: string;
  courseId: string;
  title?: string;
  sceneRelPath: string;
  pngRelPath: string;
}

export interface CodeWorkspace {
  id: string;
  sessionId: string;
  courseId: string;
  assignmentId: string | null;
  language: CodeLanguage;
  filename: string;
  sourceCode: string;
  stdinText: string;
  lastRun: Record<string, unknown> | null;
  updatedAt: string;
}

export interface UpsertCodeWorkspaceInput {
  sessionId: string;
  courseId: string;
  assignmentId?: string | null;
  language: CodeLanguage;
  filename: string;
  sourceCode?: string;
  stdinText?: string;
  lastRun?: Record<string, unknown> | null;
}

export interface FinalizeUnfinishedItemInput {
  kind: CatchUpKind;
  refType?: string | null;
  refId?: string | null;
  description: string;
  triageTier?: TriageTier;
  estMinutes?: number;
}

export interface FinalizeWrapUpInput {
  summaryMd: string;
  completedConceptIds: string[];
  unfinishedItems?: FinalizeUnfinishedItemInput[];
  nextRecommendedSession?: Record<string, unknown> | null;
  nowIso?: string;
}

interface StudySessionRow {
  id: string;
  course_id: string;
  mode: SessionMode;
  stage: SessionStage;
  energy_level: EnergyLevel;
  status: SessionStatus;
  target_duration_min: number;
  active_focus_sec: number;
  idle_timeout_sec: number;
  started_at: string;
  last_activity_at: string;
  paused_at: string | null;
  ended_at: string | null;
  acp_session_id: string | null;
  linked_lecture_ids_json: string;
  linked_assignment_id: string | null;
  linked_exam_id: string | null;
  linked_attempt_id: string | null;
  active_asset_id: string | null;
  active_page_number: number | null;
  agenda_json: string;
  dossier_snapshot_json: string;
  summary_md: string;
  next_recommended_json: string | null;
  markdown_export_path: string | null;
  parent_session_id: string | null;
  created_at: string;
  updated_at: string;
}

interface SessionTurnRow {
  id: string;
  session_id: string;
  seq: number;
  role: TurnRole;
  content_md: string;
  attachments_json: string;
  citations_json: string;
  tool_calls_json: string;
  token_estimate: number;
  created_at: string;
}

interface TimeLogSliceRow {
  id: string;
  session_id: string | null;
  course_id: string;
  activity_type: ActivityType;
  started_at: string;
  ended_at: string;
  active_sec: number;
  is_manual: number;
  note: string;
  created_at: string;
}

interface HintTierEventRow {
  id: string;
  assignment_id: string;
  session_id: string;
  problem_ref: string;
  tier: number;
  student_attempt_summary: string;
  created_at: string;
}

interface SessionProposalRow {
  id: string;
  session_id: string;
  course_id: string;
  kind: ProposalKind;
  summary_text: string;
  payload_json: string;
  status: ProposalStatus;
  resolved_payload_json: string | null;
  created_at: string;
  resolved_at: string | null;
}

interface McpAuditLogRow {
  id: string;
  session_id: string;
  tool_name: string;
  mode: string;
  allowed: number;
  args_json: string;
  result_summary: string;
  error_code: string | null;
  created_at: string;
}

interface WhiteboardSnapshotRow {
  id: string;
  session_id: string;
  course_id: string;
  title: string;
  scene_rel_path: string;
  png_rel_path: string;
  created_at: string;
}

interface CodeWorkspaceRow {
  id: string;
  session_id: string;
  course_id: string;
  assignment_id: string | null;
  language: CodeLanguage;
  filename: string;
  source_code: string;
  stdin_text: string;
  last_run_json: string | null;
  updated_at: string;
}

class SessionDomainError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = 'SessionDomainError';
    this.code = code;
  }
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function pickField(payload: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    if (key in payload && payload[key] !== undefined) {
      return payload[key];
    }
  }
  return undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asNullableString(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === 'string' ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === 'string');
}

function mapModeToActivityType(mode: SessionMode): ActivityType {
  switch (mode) {
    case 'LectureLearning':
      return 'Lecture';
    case 'AssignmentCoach':
      return 'Assignment';
    case 'ExamPrepCoached':
    case 'ExamPrepTimedSimulation':
      return 'ExamPrep';
    case 'CatchUpTriage':
    case 'LowEnergyWin':
      return 'CatchUp';
  }
}

function mapSessionRow(row: StudySessionRow): StudySession {
  return {
    id: row.id,
    courseId: row.course_id,
    mode: row.mode,
    stage: row.stage,
    energyLevel: row.energy_level,
    status: row.status,
    targetDurationMin: row.target_duration_min,
    activeFocusSec: row.active_focus_sec,
    idleTimeoutSec: row.idle_timeout_sec,
    startedAt: row.started_at,
    lastActivityAt: row.last_activity_at,
    pausedAt: row.paused_at,
    endedAt: row.ended_at,
    acpSessionId: row.acp_session_id,
    linkedLectureIds: parseJson<string[]>(row.linked_lecture_ids_json, []),
    linkedAssignmentId: row.linked_assignment_id,
    linkedExamId: row.linked_exam_id,
    linkedAttemptId: row.linked_attempt_id,
    activeAssetId: row.active_asset_id,
    activePageNumber: row.active_page_number,
    agenda: parseJson<SessionAgendaItemDto[]>(row.agenda_json, []),
    dossierSnapshot: parseJson<Record<string, unknown>>(row.dossier_snapshot_json, {}),
    summaryMd: row.summary_md,
    nextRecommended: row.next_recommended_json
      ? parseJson<Record<string, unknown> | null>(row.next_recommended_json, null)
      : null,
    markdownExportPath: row.markdown_export_path,
    parentSessionId: row.parent_session_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapTurnRow(row: SessionTurnRow): SessionTurn {
  return {
    id: row.id,
    sessionId: row.session_id,
    seq: row.seq,
    role: row.role,
    contentMd: row.content_md,
    attachments: parseJson<Array<Record<string, unknown>>>(row.attachments_json, []),
    citations: parseJson<TurnCitationDto[]>(row.citations_json, []),
    toolCalls: parseJson<Array<Record<string, unknown>>>(row.tool_calls_json, []),
    tokenEstimate: row.token_estimate,
    createdAt: row.created_at,
  };
}

function mapTimeLogRow(row: TimeLogSliceRow): TimeLogSlice {
  return {
    id: row.id,
    sessionId: row.session_id,
    courseId: row.course_id,
    activityType: row.activity_type,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    activeSec: row.active_sec,
    isManual: row.is_manual === 1,
    note: row.note,
    createdAt: row.created_at,
  };
}

function mapHintTierRow(row: HintTierEventRow): HintTierEvent {
  return {
    id: row.id,
    assignmentId: row.assignment_id,
    sessionId: row.session_id,
    problemRef: row.problem_ref,
    tier: row.tier as HintTier,
    studentAttemptSummary: row.student_attempt_summary,
    createdAt: row.created_at,
  };
}

function mapProposalRow(row: SessionProposalRow): SessionProposal {
  return {
    id: row.id,
    sessionId: row.session_id,
    courseId: row.course_id,
    kind: row.kind,
    summaryText: row.summary_text,
    payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
    status: row.status,
    resolvedPayload: row.resolved_payload_json
      ? parseJson<Record<string, unknown> | null>(row.resolved_payload_json, null)
      : null,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

function mapAuditRow(row: McpAuditLogRow): McpAuditLogEntry {
  return {
    id: row.id,
    sessionId: row.session_id,
    toolName: row.tool_name,
    mode: row.mode,
    allowed: row.allowed === 1,
    args: parseJson<Record<string, unknown>>(row.args_json, {}),
    resultSummary: row.result_summary,
    errorCode: row.error_code,
    createdAt: row.created_at,
  };
}

function mapWhiteboardRow(row: WhiteboardSnapshotRow): WhiteboardSnapshot {
  return {
    id: row.id,
    sessionId: row.session_id,
    courseId: row.course_id,
    title: row.title,
    sceneRelPath: row.scene_rel_path,
    pngRelPath: row.png_rel_path,
    createdAt: row.created_at,
  };
}

function mapCodeWorkspaceRow(row: CodeWorkspaceRow): CodeWorkspace {
  return {
    id: row.id,
    sessionId: row.session_id,
    courseId: row.course_id,
    assignmentId: row.assignment_id,
    language: row.language,
    filename: row.filename,
    sourceCode: row.source_code,
    stdinText: row.stdin_text,
    lastRun: row.last_run_json
      ? parseJson<Record<string, unknown> | null>(row.last_run_json, null)
      : null,
    updatedAt: row.updated_at,
  };
}

export interface SessionRepoDeps {
  academic: AcademicRepo;
  queue: QueueRepo;
}

export interface SessionRepo {
  createSession(input: CreateSessionInput): StudySession;
  getSession(id: string): StudySession | null;
  listSessions(courseId?: string): StudySession[];
  updateSession(id: string, patch: UpdateSessionPatch): StudySession | null;
  syncAgendaConcepts(
    sessionId: string,
    items: SessionAgendaItemDto[],
    options?: { updateOnly?: boolean }
  ): StudySession | null;

  appendTurn(input: AppendTurnInput): SessionTurn;
  listTurns(sessionId: string): SessionTurn[];

  recordFocusHeartbeat(
    sessionId: string,
    nowIsoStr: string,
    activeInteraction: boolean
  ): FocusHeartbeatResult;
  addManualTimeLog(input: AddManualTimeLogInput): TimeLogSlice;
  listTimeLogs(filters?: TimeLogFilters): TimeLogSlice[];

  recordHintTierEvent(input: RecordHintTierEventInput): HintTierEvent;

  createProposal(input: CreateProposalInput): SessionProposal;
  listProposals(sessionId: string): SessionProposal[];
  getProposal(id: string): SessionProposal | null;
  resolveProposal(proposalId: string, resolution: ResolveProposalInput): ResolveProposalResult;

  logMcpAudit(input: LogMcpAuditInput): McpAuditLogEntry;
  listMcpAuditLogs(sessionId: string): McpAuditLogEntry[];

  saveWhiteboardSnapshot(input: SaveWhiteboardSnapshotInput): WhiteboardSnapshot;
  getWhiteboardSnapshot(id: string): WhiteboardSnapshot | null;
  getLatestWhiteboardSnapshot(sessionId: string): WhiteboardSnapshot | null;
  listWhiteboardSnapshots(sessionId: string): WhiteboardSnapshot[];

  upsertCodeWorkspace(input: UpsertCodeWorkspaceInput): CodeWorkspace;
  updateCodeWorkspaceLastRun(
    sessionId: string,
    lastRun: Record<string, unknown> | null
  ): CodeWorkspace | null;
  getCodeWorkspace(sessionId: string): CodeWorkspace | null;

  finalizeWrapUp(sessionId: string, input: FinalizeWrapUpInput): StudySession;
}

export function createSessionRepo(db: AristotleDb, deps: SessionRepoDeps): SessionRepo {
  // ── Study Sessions ────────────────────────────────────────────────────────
  function createSession(input: CreateSessionInput): StudySession {
    const id = newId();
    const now = nowIso();
    const startedAt = input.startedAt ?? now;
    const defaultIdle = deps.queue.getLearnerProfile().idleTimeoutSec;

    db.raw
      .prepare(
        `INSERT INTO study_sessions (
          id, course_id, mode, stage, energy_level, status,
          target_duration_min, active_focus_sec, idle_timeout_sec,
          started_at, last_activity_at, paused_at, ended_at, acp_session_id,
          linked_lecture_ids_json, linked_assignment_id, linked_exam_id,
          linked_attempt_id, active_asset_id, active_page_number,
          agenda_json, dossier_snapshot_json, summary_md, next_recommended_json,
          markdown_export_path, parent_session_id, created_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?,
          ?, 0, ?,
          ?, ?, NULL, NULL, ?,
          ?, ?, ?,
          ?, ?, ?,
          ?, ?, '', NULL,
          NULL, ?, ?, ?
        )`
      )
      .run(
        id,
        input.courseId,
        input.mode,
        input.stage ?? 'Setup',
        input.energyLevel ?? 'Normal',
        input.status ?? 'Active',
        input.targetDurationMin ?? 45,
        input.idleTimeoutSec ?? defaultIdle,
        startedAt,
        startedAt,
        input.acpSessionId ?? null,
        JSON.stringify(input.linkedLectureIds ?? []),
        input.linkedAssignmentId ?? null,
        input.linkedExamId ?? null,
        input.linkedAttemptId ?? null,
        input.activeAssetId ?? null,
        input.activePageNumber ?? null,
        JSON.stringify(input.agenda ?? []),
        JSON.stringify(input.dossierSnapshot ?? {}),
        input.parentSessionId ?? null,
        now,
        now
      );

    return getSession(id)!;
  }

  function getSession(id: string): StudySession | null {
    const row = db.raw
      .prepare('SELECT * FROM study_sessions WHERE id = ?')
      .get(id) as unknown as StudySessionRow | undefined;
    return row ? mapSessionRow(row) : null;
  }

  function listSessions(courseId?: string): StudySession[] {
    const rows = (
      courseId
        ? db.raw
            .prepare('SELECT * FROM study_sessions WHERE course_id = ? ORDER BY started_at DESC')
            .all(courseId)
        : db.raw.prepare('SELECT * FROM study_sessions ORDER BY started_at DESC').all()
    ) as unknown as StudySessionRow[];
    return rows.map(mapSessionRow);
  }

  function updateSession(id: string, patch: UpdateSessionPatch): StudySession | null {
    const existing = getSession(id);
    if (!existing) return null;
    const now = nowIso();
    db.raw
      .prepare(
        `UPDATE study_sessions SET
          stage = ?, energy_level = ?, status = ?, target_duration_min = ?,
          active_focus_sec = ?, idle_timeout_sec = ?, last_activity_at = ?,
          paused_at = ?, ended_at = ?, acp_session_id = ?,
          linked_lecture_ids_json = ?, linked_assignment_id = ?,
          linked_exam_id = ?, linked_attempt_id = ?, active_asset_id = ?,
          active_page_number = ?, agenda_json = ?, dossier_snapshot_json = ?,
          summary_md = ?, next_recommended_json = ?, markdown_export_path = ?,
          updated_at = ?
        WHERE id = ?`
      )
      .run(
        patch.stage ?? existing.stage,
        patch.energyLevel ?? existing.energyLevel,
        patch.status ?? existing.status,
        patch.targetDurationMin ?? existing.targetDurationMin,
        patch.activeFocusSec ?? existing.activeFocusSec,
        patch.idleTimeoutSec ?? existing.idleTimeoutSec,
        patch.lastActivityAt ?? existing.lastActivityAt,
        patch.pausedAt !== undefined ? patch.pausedAt : existing.pausedAt,
        patch.endedAt !== undefined ? patch.endedAt : existing.endedAt,
        patch.acpSessionId !== undefined ? patch.acpSessionId : existing.acpSessionId,
        JSON.stringify(patch.linkedLectureIds ?? existing.linkedLectureIds),
        patch.linkedAssignmentId !== undefined
          ? patch.linkedAssignmentId
          : existing.linkedAssignmentId,
        patch.linkedExamId !== undefined ? patch.linkedExamId : existing.linkedExamId,
        patch.linkedAttemptId !== undefined ? patch.linkedAttemptId : existing.linkedAttemptId,
        patch.activeAssetId !== undefined ? patch.activeAssetId : existing.activeAssetId,
        patch.activePageNumber !== undefined ? patch.activePageNumber : existing.activePageNumber,
        JSON.stringify(patch.agenda ?? existing.agenda),
        JSON.stringify(patch.dossierSnapshot ?? existing.dossierSnapshot),
        patch.summaryMd ?? existing.summaryMd,
        patch.nextRecommended !== undefined
          ? patch.nextRecommended === null
            ? null
            : JSON.stringify(patch.nextRecommended)
          : existing.nextRecommended === null
            ? null
            : JSON.stringify(existing.nextRecommended),
        patch.markdownExportPath !== undefined
          ? patch.markdownExportPath
          : existing.markdownExportPath,
        now,
        id
      );
    return getSession(id);
  }

  function syncAgendaConcepts(
    sessionId: string,
    items: SessionAgendaItemDto[],
    options?: { updateOnly?: boolean }
  ): StudySession | null {
    if (items.length === 0) {
      return getSession(sessionId);
    }
    return db.withTransaction(() => {
      const existing = getSession(sessionId);
      if (!existing) {
        return null;
      }

      const nextAgenda = existing.agenda.map((entry) => ({ ...entry }));
      const indexByConceptId = new Map<string, number>();
      for (let i = 0; i < nextAgenda.length; i++) {
        indexByConceptId.set(nextAgenda[i].conceptId, i);
      }

      let changed = false;
      for (const incoming of items) {
        const idx = indexByConceptId.get(incoming.conceptId);
        if (idx !== undefined) {
          const prev = nextAgenda[idx];
          if (prev.title !== incoming.title || prev.status !== incoming.status) {
            nextAgenda[idx] = {
              conceptId: incoming.conceptId,
              title: incoming.title,
              status: incoming.status,
            };
            changed = true;
          }
        } else if (!options?.updateOnly) {
          indexByConceptId.set(incoming.conceptId, nextAgenda.length);
          nextAgenda.push({
            conceptId: incoming.conceptId,
            title: incoming.title,
            status: incoming.status,
          });
          changed = true;
        }
      }

      if (!changed) {
        return existing;
      }

      return updateSession(sessionId, { agenda: nextAgenda });
    });
  }

  // ── Session Turns (Atomic Seq) ────────────────────────────────────────────
  function appendTurn(input: AppendTurnInput): SessionTurn {
    return db.withTransaction(() => {
      const id = newId();
      const createdAt = input.createdAt ?? nowIso();
      const nextSeqRow = db.raw
        .prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM session_turns WHERE session_id = ?')
        .get(input.sessionId) as unknown as { next_seq: number };
      const seq = Number(nextSeqRow.next_seq);

      db.raw
        .prepare(
          `INSERT INTO session_turns (
            id, session_id, seq, role, content_md,
            attachments_json, citations_json, tool_calls_json,
            token_estimate, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.sessionId,
          seq,
          input.role,
          input.contentMd,
          JSON.stringify(input.attachments ?? []),
          JSON.stringify(input.citations ?? []),
          JSON.stringify(input.toolCalls ?? []),
          input.tokenEstimate ?? 0,
          createdAt
        );

      const row = db.raw
        .prepare('SELECT * FROM session_turns WHERE id = ?')
        .get(id) as unknown as SessionTurnRow;
      return mapTurnRow(row);
    });
  }

  function listTurns(sessionId: string): SessionTurn[] {
    const rows = db.raw
      .prepare('SELECT * FROM session_turns WHERE session_id = ? ORDER BY seq ASC')
      .all(sessionId) as unknown as SessionTurnRow[];
    return rows.map(mapTurnRow);
  }

  // ── Focus Heartbeats & Time Logs ──────────────────────────────────────────
  function recordFocusHeartbeat(
    sessionId: string,
    nowIsoStr: string,
    activeInteraction: boolean
  ): FocusHeartbeatResult {
    return db.withTransaction(() => {
      const session = getSession(sessionId);
      if (!session) {
        throw new SessionDomainError('ERR_SESSION_NOT_FOUND', `Session ${sessionId} not found.`);
      }

      if (session.status === 'Completed' || session.status === 'Abandoned') {
        return {
          session,
          deltaSec: 0,
          autoPaused: false,
          activeFocusSec: session.activeFocusSec,
        };
      }

      if (session.status === 'Paused') {
        if (!activeInteraction) {
          return {
            session,
            deltaSec: 0,
            autoPaused: false,
            activeFocusSec: session.activeFocusSec,
          };
        }

        // Student resumed interacting after pause
        db.raw
          .prepare(
            `UPDATE study_sessions SET
              status = 'Active', paused_at = NULL, last_activity_at = ?, updated_at = ?
            WHERE id = ?`
          )
          .run(nowIsoStr, nowIsoStr, sessionId);

        const resumed = getSession(sessionId)!;
        return {
          session: resumed,
          deltaSec: 0,
          autoPaused: false,
          activeFocusSec: resumed.activeFocusSec,
        };
      }

      const prevActivityAtMs = Date.parse(session.lastActivityAt);
      const nowMs = Date.parse(nowIsoStr);
      const increment = computeActiveFocusIncrement(
        prevActivityAtMs,
        nowMs,
        session.idleTimeoutSec,
        false
      );

      if (increment.autoPaused) {
        if (activeInteraction) {
          // Discard unpolled idle gap, refresh last_activity_at, and keep session Active
          db.raw
            .prepare(
              `UPDATE study_sessions SET
                status = 'Active', paused_at = NULL, last_activity_at = ?, updated_at = ?
              WHERE id = ?`
            )
            .run(nowIsoStr, nowIsoStr, sessionId);

          const activeSession = getSession(sessionId)!;
          return {
            session: activeSession,
            deltaSec: 0,
            autoPaused: false,
            activeFocusSec: activeSession.activeFocusSec,
          };
        }

        db.raw
          .prepare(
            `UPDATE study_sessions SET
              status = 'Paused', paused_at = ?, updated_at = ?
            WHERE id = ?`
          )
          .run(nowIsoStr, nowIsoStr, sessionId);

        const paused = getSession(sessionId)!;
        return {
          session: paused,
          deltaSec: 0,
          autoPaused: true,
          activeFocusSec: paused.activeFocusSec,
        };
      }

      if (!activeInteraction) {
        return {
          session,
          deltaSec: 0,
          autoPaused: false,
          activeFocusSec: session.activeFocusSec,
        };
      }

      const nextActiveFocusSec = session.activeFocusSec + increment.deltaSec;
      db.raw
        .prepare(
          `UPDATE study_sessions SET
            active_focus_sec = ?, last_activity_at = ?, updated_at = ?
          WHERE id = ?`
        )
        .run(nextActiveFocusSec, nowIsoStr, nowIsoStr, sessionId);

      if (increment.deltaSec > 0) {
        const latestSlice = db.raw
          .prepare(
            `SELECT * FROM time_log_slices
             WHERE session_id = ? AND is_manual = 0
             ORDER BY ended_at DESC, created_at DESC
             LIMIT 1`
          )
          .get(sessionId) as unknown as TimeLogSliceRow | undefined;

        if (latestSlice && latestSlice.ended_at === session.lastActivityAt) {
          db.raw
            .prepare(
              `UPDATE time_log_slices SET ended_at = ?, active_sec = active_sec + ? WHERE id = ?`
            )
            .run(nowIsoStr, increment.deltaSec, latestSlice.id);
        } else {
          db.raw
            .prepare(
              `INSERT INTO time_log_slices (
                id, session_id, course_id, activity_type,
                started_at, ended_at, active_sec, is_manual, note, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, '', ?)`
            )
            .run(
              newId(),
              sessionId,
              session.courseId,
              mapModeToActivityType(session.mode),
              session.lastActivityAt,
              nowIsoStr,
              increment.deltaSec,
              nowIsoStr
            );
        }
      }

      const updated = getSession(sessionId)!;
      return {
        session: updated,
        deltaSec: increment.deltaSec,
        autoPaused: false,
        activeFocusSec: updated.activeFocusSec,
      };
    });
  }

  function addManualTimeLog(input: AddManualTimeLogInput): TimeLogSlice {
    const id = newId();
    const createdAt = nowIso();
    db.raw
      .prepare(
        `INSERT INTO time_log_slices (
          id, session_id, course_id, activity_type,
          started_at, ended_at, active_sec, is_manual, note, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(
        id,
        input.sessionId ?? null,
        input.courseId,
        input.activityType,
        input.startedAt,
        input.endedAt,
        Math.max(0, Math.floor(input.activeSec)),
        input.note ?? '',
        createdAt
      );
    const row = db.raw
      .prepare('SELECT * FROM time_log_slices WHERE id = ?')
      .get(id) as unknown as TimeLogSliceRow;
    return mapTimeLogRow(row);
  }

  function listTimeLogs(filters?: TimeLogFilters): TimeLogSlice[] {
    const conditions: string[] = [];
    const params: string[] = [];

    if (filters?.courseId) {
      conditions.push('course_id = ?');
      params.push(filters.courseId);
    }
    if (filters?.sessionId) {
      conditions.push('session_id = ?');
      params.push(filters.sessionId);
    }
    if (filters?.fromIso) {
      conditions.push('started_at >= ?');
      params.push(filters.fromIso);
    }
    if (filters?.toIso) {
      conditions.push('started_at <= ?');
      params.push(filters.toIso);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db.raw
      .prepare(`SELECT * FROM time_log_slices ${whereClause} ORDER BY started_at ASC`)
      .all(...params) as unknown as TimeLogSliceRow[];
    return rows.map(mapTimeLogRow);
  }

  // ── Hint Tier Events (Hard Invariants) ────────────────────────────────────
  function recordHintTierEvent(input: RecordHintTierEventInput): HintTierEvent {
    const rawTier = Number(input.tier);
    if (!Number.isInteger(rawTier) || rawTier < 0 || rawTier > 4) {
      throw new SessionDomainError(
        'ERR_HINT_CEILING_EXCEEDED',
        `Hint tier ${String(input.tier)} is outside the allowed 0..4 range.`
      );
    }

    const trimmedAttempt = input.studentAttemptSummary.trim();
    if (rawTier >= 1 && trimmedAttempt.length < 15) {
      throw new SessionDomainError(
        'ERR_ATTEMPT_GATE_REQUIRED',
        'Hint tiers 1-4 require a student attempt summary of at least 15 characters.'
      );
    }

    return db.withTransaction(() => {
      const assignment = deps.academic.getAssignment(input.assignmentId);
      if (!assignment) {
        throw new SessionDomainError(
          'ERR_ASSIGNMENT_NOT_FOUND',
          `Assignment ${input.assignmentId} not found.`
        );
      }

      const maxEventRow = db.raw
        .prepare(
          'SELECT MAX(tier) AS max_tier FROM hint_tier_events WHERE assignment_id = ? AND problem_ref = ?'
        )
        .get(input.assignmentId, input.problemRef) as unknown as { max_tier: number | null };

      const priorEventMax = maxEventRow.max_tier ?? 0;
      const priorJsonMax = assignment.hintTiers[input.problemRef] ?? 0;
      const priorMax = Math.max(priorEventMax, priorJsonMax);

      if (rawTier > priorMax + 1) {
        throw new SessionDomainError(
          'ERR_HINT_TIER_JUMP',
          `Cannot jump from tier ${priorMax} to tier ${rawTier} for problem '${input.problemRef}'. Advance by at most +1.`
        );
      }

      const id = newId();
      const createdAt = input.createdAt ?? nowIso();
      db.raw
        .prepare(
          `INSERT INTO hint_tier_events (
            id, assignment_id, session_id, problem_ref,
            tier, student_attempt_summary, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.assignmentId,
          input.sessionId,
          input.problemRef,
          rawTier,
          trimmedAttempt,
          createdAt
        );

      const nextTier = Math.max(priorJsonMax, rawTier) as HintTier;
      deps.academic.updateAssignmentHintTier(input.assignmentId, input.problemRef, nextTier);

      const row = db.raw
        .prepare('SELECT * FROM hint_tier_events WHERE id = ?')
        .get(id) as unknown as HintTierEventRow;
      return mapHintTierRow(row);
    });
  }

  // ── Session Proposals & Commit Dispatcher ─────────────────────────────────
  function createProposal(input: CreateProposalInput): SessionProposal {
    const id = newId();
    const createdAt = nowIso();
    db.raw
      .prepare(
        `INSERT INTO session_proposals (
          id, session_id, course_id, kind, summary_text,
          payload_json, status, resolved_payload_json, created_at, resolved_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'Pending', NULL, ?, NULL)`
      )
      .run(
        id,
        input.sessionId,
        input.courseId,
        input.kind,
        input.summaryText,
        JSON.stringify(input.payload),
        createdAt
      );
    return getProposal(id)!;
  }

  function listProposals(sessionId: string): SessionProposal[] {
    const rows = db.raw
      .prepare('SELECT * FROM session_proposals WHERE session_id = ? ORDER BY created_at ASC')
      .all(sessionId) as unknown as SessionProposalRow[];
    return rows.map(mapProposalRow);
  }

  function getProposal(id: string): SessionProposal | null {
    const row = db.raw
      .prepare('SELECT * FROM session_proposals WHERE id = ?')
      .get(id) as unknown as SessionProposalRow | undefined;
    return row ? mapProposalRow(row) : null;
  }

  function commitProposalPayload(
    proposal: SessionProposal,
    payload: Record<string, unknown>
  ): string | null {
    const payloadCourseId = asString(pickField(payload, 'courseId', 'course_id'));
    if (payloadCourseId !== undefined && payloadCourseId !== proposal.courseId) {
      throw new SessionDomainError(
        'ERR_CROSS_COURSE_DENIED',
        `Proposal payload course '${payloadCourseId}' does not match proposal course '${proposal.courseId}'.`
      );
    }
    const courseId = proposal.courseId;

    switch (proposal.kind) {
      case 'Exam': {
        const examId = asString(pickField(payload, 'examId', 'exam_id'));
        const kind = (asString(pickField(payload, 'kind')) ?? 'Midterm') as ExamKind;
        const title = asString(pickField(payload, 'title')) ?? proposal.summaryText;
        const examAt = asString(pickField(payload, 'examAt', 'exam_at'));
        const durationMinutes = asNumber(pickField(payload, 'durationMinutes', 'duration_minutes'));
        const allowedAids = asString(pickField(payload, 'allowedAids', 'allowed_aids')) as
          | AllowedAids
          | undefined;
        const formatTags = asStringArray(pickField(payload, 'formatTags', 'format_tags')) as
          | ExamFormatTag[]
          | undefined;
        const passThreshold = asNumber(pickField(payload, 'passThreshold', 'pass_threshold'));
        const rampUpLeadDays = asNumber(pickField(payload, 'rampUpLeadDays', 'ramp_up_lead_days'));

        if (examId) {
          const existingExam = deps.academic.getExam(examId);
          if (existingExam) {
            if (existingExam.courseId !== courseId) {
              throw new SessionDomainError(
                'ERR_CROSS_COURSE_DENIED',
                `Exam '${examId}' belongs to a different course than proposal course '${courseId}'.`
              );
            }
            const updated = deps.academic.updateExam(examId, {
              kind,
              title,
              ...(examAt ? { examAt } : {}),
              ...(durationMinutes !== undefined ? { durationMinutes } : {}),
              ...(allowedAids ? { allowedAids } : {}),
              ...(formatTags ? { formatTags } : {}),
              ...(passThreshold !== undefined ? { passThreshold } : {}),
              ...(rampUpLeadDays !== undefined ? { rampUpLeadDays } : {}),
              manualOverride: true,
            });
            return updated?.id ?? examId;
          }
        }

        const created = deps.academic.createExam({
          courseId,
          kind,
          title,
          examAt: examAt ?? nowIso(),
          ...(durationMinutes !== undefined ? { durationMinutes } : {}),
          ...(allowedAids ? { allowedAids } : {}),
          ...(formatTags ? { formatTags } : {}),
          ...(passThreshold !== undefined ? { passThreshold } : {}),
          ...(rampUpLeadDays !== undefined ? { rampUpLeadDays } : {}),
          manualOverride: true,
        });
        return created.id;
      }

      case 'Assignment': {
        const assignmentId = asString(pickField(payload, 'assignmentId', 'assignment_id'));
        const title = asString(pickField(payload, 'title')) ?? proposal.summaryText;
        const dueAt = asNullableString(pickField(payload, 'dueAt', 'due_at'));
        const weightPct = asNumber(pickField(payload, 'weightPct', 'weight_pct'));
        const platform = asString(pickField(payload, 'platform')) as
          | AssignmentPlatform
          | undefined;
        const status = asString(pickField(payload, 'status')) as AssignmentStatus | undefined;
        const notes = asString(pickField(payload, 'notes'));

        if (assignmentId) {
          const existingAssignment = deps.academic.getAssignment(assignmentId);
          if (existingAssignment) {
            if (existingAssignment.courseId !== courseId) {
              throw new SessionDomainError(
                'ERR_CROSS_COURSE_DENIED',
                `Assignment '${assignmentId}' belongs to a different course than proposal course '${courseId}'.`
              );
            }
            const updated = deps.academic.updateAssignment(assignmentId, {
              title,
              ...(dueAt !== undefined ? { dueAt } : {}),
              ...(weightPct !== undefined ? { weightPct } : {}),
              ...(platform ? { platform } : {}),
              ...(status ? { status } : {}),
              ...(notes !== undefined ? { notes } : {}),
              manualOverride: true,
            });
            return updated?.id ?? assignmentId;
          }
        }

        const created = deps.academic.createAssignment({
          courseId,
          title,
          ...(dueAt !== undefined ? { dueAt } : {}),
          ...(weightPct !== undefined ? { weightPct } : {}),
          ...(platform ? { platform } : {}),
          ...(status ? { status } : {}),
          ...(notes !== undefined ? { notes } : {}),
          manualOverride: true,
        });
        return created.id;
      }

      case 'LectureUpdate': {
        const lectureId = asString(pickField(payload, 'lectureId', 'lecture_id'));
        const weekNumber = asNumber(pickField(payload, 'weekNumber', 'week_number'));
        const scheduledAt = asNullableString(pickField(payload, 'scheduledAt', 'scheduled_at'));
        const title = asString(pickField(payload, 'title'));
        const status = asString(pickField(payload, 'status')) as LectureStatus | undefined;
        const slideStartPage = asNumber(pickField(payload, 'slideStartPage', 'slide_start_page'));
        const slideEndPage = asNumber(pickField(payload, 'slideEndPage', 'slide_end_page'));
        const notes = asString(pickField(payload, 'notes'));

        if (lectureId) {
          const existingLecture = deps.academic.getLecture(lectureId);
          if (existingLecture) {
            if (existingLecture.courseId !== courseId) {
              throw new SessionDomainError(
                'ERR_CROSS_COURSE_DENIED',
                `Lecture '${lectureId}' belongs to a different course than proposal course '${courseId}'.`
              );
            }
            const updated = deps.academic.updateLecture(lectureId, {
              ...(weekNumber !== undefined ? { weekNumber } : {}),
              ...(scheduledAt !== undefined ? { scheduledAt } : {}),
              ...(title !== undefined ? { title } : {}),
              ...(status ? { status } : {}),
              ...(slideStartPage !== undefined ? { slideStartPage } : {}),
              ...(slideEndPage !== undefined ? { slideEndPage } : {}),
              ...(notes !== undefined ? { notes } : {}),
              manualOverride: true,
            });
            return updated?.id ?? lectureId;
          }
        }

        const created = deps.academic.createLecture({
          courseId,
          weekNumber: weekNumber ?? 1,
          title: title ?? proposal.summaryText,
          ...(scheduledAt !== undefined ? { scheduledAt } : {}),
          ...(status ? { status } : {}),
          ...(slideStartPage !== undefined ? { slideStartPage } : {}),
          ...(slideEndPage !== undefined ? { slideEndPage } : {}),
          ...(notes !== undefined ? { notes } : {}),
          manualOverride: true,
        });
        return created.id;
      }

      case 'DblMilestone': {
        const milestoneId = asString(pickField(payload, 'milestoneId', 'milestone_id'));
        const title = asString(pickField(payload, 'title')) ?? proposal.summaryText;
        const dueAt = asNullableString(pickField(payload, 'dueAt', 'due_at'));
        const ownedDeliverables = asStringArray(
          pickField(payload, 'ownedDeliverables', 'owned_deliverables')
        );
        const teamBlockers = asStringArray(pickField(payload, 'teamBlockers', 'team_blockers'));
        const status = asString(pickField(payload, 'status')) as DblStatus | undefined;
        const meetingPrepNotes = asString(
          pickField(payload, 'meetingPrepNotes', 'meeting_prep_notes')
        );

        if (milestoneId) {
          const existingMilestone = deps.academic.getDblMilestone(milestoneId);
          if (existingMilestone) {
            if (existingMilestone.courseId !== courseId) {
              throw new SessionDomainError(
                'ERR_CROSS_COURSE_DENIED',
                `DBL milestone '${milestoneId}' belongs to a different course than proposal course '${courseId}'.`
              );
            }
            const updated = deps.academic.updateDblMilestone(milestoneId, {
              title,
              ...(dueAt !== undefined ? { dueAt } : {}),
              ...(ownedDeliverables ? { ownedDeliverables } : {}),
              ...(teamBlockers ? { teamBlockers } : {}),
              ...(status ? { status } : {}),
              ...(meetingPrepNotes !== undefined ? { meetingPrepNotes } : {}),
            });
            return updated?.id ?? milestoneId;
          }
        }

        const created = deps.academic.createDblMilestone({
          courseId,
          title,
          ...(dueAt !== undefined ? { dueAt } : {}),
          ...(ownedDeliverables ? { ownedDeliverables } : {}),
          ...(teamBlockers ? { teamBlockers } : {}),
          ...(status ? { status } : {}),
          ...(meetingPrepNotes !== undefined ? { meetingPrepNotes } : {}),
        });
        return created.id;
      }

      case 'SyllabusRule': {
        const course = deps.academic.getCourse(courseId);
        if (!course) {
          throw new SessionDomainError(
            'ERR_COURSE_NOT_FOUND',
            `Course ${courseId} not found for SyllabusRule proposal.`
          );
        }

        const rawGradingRules = pickField(payload, 'gradingRules', 'grading_rules');
        let nextRules: GradingRules = {
          components: [...course.gradingRules.components],
          passThresholds: [...course.gradingRules.passThresholds],
        };

        const normalizeComponents = (raw: unknown): GradingRules['components'] | undefined => {
          if (!Array.isArray(raw)) return undefined;
          return raw.map((entry) => {
            const obj = entry as Record<string, unknown>;
            return {
              id: asString(obj.id) ?? newId(),
              name: asString(obj.name) ?? 'Component',
              category: (asString(obj.category) ?? 'FinalExam') as GradingRules['components'][number]['category'],
              weightPct: asNumber(pickField(obj, 'weightPct', 'weight_pct')) ?? 0,
              dropLowestK: asNumber(pickField(obj, 'dropLowestK', 'drop_lowest_k')) ?? 0,
            };
          });
        };

        const normalizeThresholds = (raw: unknown): GradingRules['passThresholds'] | undefined => {
          if (!Array.isArray(raw)) return undefined;
          return raw.map((entry) => {
            const obj = entry as Record<string, unknown>;
            const componentId = asString(pickField(obj, 'componentId', 'component_id'));
            const scope = (asString(obj.scope) ?? (componentId ? 'component' : 'overall')) as
              | 'component'
              | 'overall';
            return {
              scope,
              ...(componentId ? { componentId } : {}),
              minGrade: asNumber(pickField(obj, 'minGrade', 'min_grade')) ?? 5.5,
            };
          });
        };

        if (rawGradingRules && typeof rawGradingRules === 'object') {
          const grObj = rawGradingRules as Record<string, unknown>;
          const normalizedComponents = normalizeComponents(pickField(grObj, 'components'));
          const normalizedThresholds = normalizeThresholds(
            pickField(grObj, 'passThresholds', 'pass_thresholds')
          );
          if (normalizedComponents) {
            nextRules = { ...nextRules, components: normalizedComponents };
          }
          if (normalizedThresholds) {
            nextRules = { ...nextRules, passThresholds: normalizedThresholds };
          }
        } else {
          const normalizedComponents = normalizeComponents(pickField(payload, 'components'));
          const normalizedThresholds = normalizeThresholds(
            pickField(payload, 'passThresholds', 'pass_thresholds')
          );
          const singleThreshold = asNumber(pickField(payload, 'passThreshold', 'pass_threshold'));

          if (normalizedComponents) {
            nextRules = { ...nextRules, components: normalizedComponents };
          }
          if (normalizedThresholds) {
            nextRules = { ...nextRules, passThresholds: normalizedThresholds };
          } else if (singleThreshold !== undefined) {
            const componentId = asString(pickField(payload, 'componentId', 'component_id'));
            const scope: 'component' | 'overall' = componentId ? 'component' : 'overall';
            nextRules = {
              ...nextRules,
              passThresholds: [
                ...nextRules.passThresholds,
                {
                  scope,
                  ...(componentId ? { componentId } : {}),
                  minGrade: singleThreshold,
                },
              ],
            };
          }
        }

        const targetGrade = asNumber(pickField(payload, 'targetGrade', 'target_grade'));
        deps.academic.updateCourse(course.id, {
          gradingRules: nextRules,
          ...(targetGrade !== undefined ? { targetGrade } : {}),
        });
        return course.id;
      }
    }
  }

  function resolveProposal(
    proposalId: string,
    resolution: ResolveProposalInput
  ): ResolveProposalResult {
    return db.withTransaction(() => {
      const existing = getProposal(proposalId);
      if (!existing) {
        throw new SessionDomainError(
          'ERR_PROPOSAL_NOT_FOUND',
          `Proposal ${proposalId} not found.`
        );
      }

      if (existing.status !== 'Pending') {
        throw new SessionDomainError(
          'ERR_PROPOSAL_ALREADY_RESOLVED',
          `Proposal ${proposalId} is already resolved with status '${existing.status}'.`
        );
      }

      const resolvedAt = nowIso();

      if (resolution.action === 'Dismiss') {
        db.raw
          .prepare(
            `UPDATE session_proposals SET
              status = 'Dismissed', resolved_at = ?
            WHERE id = ?`
          )
          .run(resolvedAt, proposalId);
        return {
          proposal: getProposal(proposalId)!,
          committedEntityId: null,
        };
      }

      const finalPayload: Record<string, unknown> =
        resolution.action === 'Edit' && resolution.editedPayload
          ? { ...existing.payload, ...resolution.editedPayload }
          : { ...existing.payload };

      const nextStatus: ProposalStatus =
        resolution.action === 'Edit' ? 'Edited' : 'Confirmed';

      const committedEntityId = commitProposalPayload(existing, finalPayload);

      db.raw
        .prepare(
          `UPDATE session_proposals SET
            status = ?, resolved_payload_json = ?, resolved_at = ?
          WHERE id = ?`
        )
        .run(nextStatus, JSON.stringify(finalPayload), resolvedAt, proposalId);

      return {
        proposal: getProposal(proposalId)!,
        committedEntityId,
      };
    });
  }

  // ── MCP Audit Log ─────────────────────────────────────────────────────────
  function logMcpAudit(input: LogMcpAuditInput): McpAuditLogEntry {
    const id = newId();
    const createdAt = nowIso();
    db.raw
      .prepare(
        `INSERT INTO mcp_audit_log (
          id, session_id, tool_name, mode, allowed,
          args_json, result_summary, error_code, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.sessionId,
        input.toolName,
        input.mode,
        input.allowed ? 1 : 0,
        JSON.stringify(input.args),
        input.resultSummary ?? '',
        input.errorCode ?? null,
        createdAt
      );
    const row = db.raw
      .prepare('SELECT * FROM mcp_audit_log WHERE id = ?')
      .get(id) as unknown as McpAuditLogRow;
    return mapAuditRow(row);
  }

  function listMcpAuditLogs(sessionId: string): McpAuditLogEntry[] {
    const rows = db.raw
      .prepare('SELECT * FROM mcp_audit_log WHERE session_id = ? ORDER BY created_at ASC')
      .all(sessionId) as unknown as McpAuditLogRow[];
    return rows.map(mapAuditRow);
  }

  // ── Whiteboard Snapshots ──────────────────────────────────────────────────
  function saveWhiteboardSnapshot(input: SaveWhiteboardSnapshotInput): WhiteboardSnapshot {
    const id = input.id ?? newId();
    const createdAt = nowIso();
    db.raw
      .prepare(
        `INSERT INTO whiteboard_snapshots (
          id, session_id, course_id, title, scene_rel_path, png_rel_path, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.sessionId,
        input.courseId,
        input.title ?? 'Sketch',
        input.sceneRelPath,
        input.pngRelPath,
        createdAt
      );
    return getWhiteboardSnapshot(id)!;
  }

  function getWhiteboardSnapshot(id: string): WhiteboardSnapshot | null {
    const row = db.raw
      .prepare('SELECT * FROM whiteboard_snapshots WHERE id = ?')
      .get(id) as unknown as WhiteboardSnapshotRow | undefined;
    return row ? mapWhiteboardRow(row) : null;
  }

  function getLatestWhiteboardSnapshot(sessionId: string): WhiteboardSnapshot | null {
    const row = db.raw
      .prepare(
        'SELECT * FROM whiteboard_snapshots WHERE session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1'
      )
      .get(sessionId) as unknown as WhiteboardSnapshotRow | undefined;
    return row ? mapWhiteboardRow(row) : null;
  }

  function listWhiteboardSnapshots(sessionId: string): WhiteboardSnapshot[] {
    const rows = db.raw
      .prepare(
        'SELECT * FROM whiteboard_snapshots WHERE session_id = ? ORDER BY created_at ASC, rowid ASC'
      )
      .all(sessionId) as unknown as WhiteboardSnapshotRow[];
    return rows.map(mapWhiteboardRow);
  }

  // ── Code Workspaces ───────────────────────────────────────────────────────
  function upsertCodeWorkspace(input: UpsertCodeWorkspaceInput): CodeWorkspace {
    const now = nowIso();
    const existing = getCodeWorkspace(input.sessionId);
    if (existing) {
      db.raw
        .prepare(
          `UPDATE code_workspaces SET
            assignment_id = ?, language = ?, filename = ?,
            source_code = ?, stdin_text = ?, last_run_json = ?, updated_at = ?
          WHERE session_id = ?`
        )
        .run(
          input.assignmentId !== undefined ? input.assignmentId : existing.assignmentId,
          input.language,
          input.filename,
          input.sourceCode ?? existing.sourceCode,
          input.stdinText ?? existing.stdinText,
          input.lastRun !== undefined
            ? input.lastRun === null
              ? null
              : JSON.stringify(input.lastRun)
            : existing.lastRun === null
              ? null
              : JSON.stringify(existing.lastRun),
          now,
          input.sessionId
        );
      return getCodeWorkspace(input.sessionId)!;
    }

    const id = newId();
    db.raw
      .prepare(
        `INSERT INTO code_workspaces (
          id, session_id, course_id, assignment_id, language,
          filename, source_code, stdin_text, last_run_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.sessionId,
        input.courseId,
        input.assignmentId ?? null,
        input.language,
        input.filename,
        input.sourceCode ?? '',
        input.stdinText ?? '',
        input.lastRun ? JSON.stringify(input.lastRun) : null,
        now
      );
    return getCodeWorkspace(input.sessionId)!;
  }

  function updateCodeWorkspaceLastRun(
    sessionId: string,
    lastRun: Record<string, unknown> | null
  ): CodeWorkspace | null {
    const now = nowIso();
    db.raw
      .prepare('UPDATE code_workspaces SET last_run_json = ?, updated_at = ? WHERE session_id = ?')
      .run(lastRun === null ? null : JSON.stringify(lastRun), now, sessionId);
    return getCodeWorkspace(sessionId);
  }

  function getCodeWorkspace(sessionId: string): CodeWorkspace | null {
    const row = db.raw
      .prepare('SELECT * FROM code_workspaces WHERE session_id = ?')
      .get(sessionId) as unknown as CodeWorkspaceRow | undefined;
    return row ? mapCodeWorkspaceRow(row) : null;
  }

  // ── Finalize Session Wrap-Up ──────────────────────────────────────────────
  function finalizeWrapUp(sessionId: string, input: FinalizeWrapUpInput): StudySession {
    return db.withTransaction(() => {
      const session = getSession(sessionId);
      if (!session) {
        throw new SessionDomainError('ERR_SESSION_NOT_FOUND', `Session ${sessionId} not found.`);
      }

      const wrapTime = input.nowIso ?? nowIso();

      db.raw
        .prepare(
          `UPDATE study_sessions SET
            stage = 'WrapUp',
            status = 'Completed',
            ended_at = ?,
            paused_at = NULL,
            summary_md = ?,
            next_recommended_json = ?,
            updated_at = ?
          WHERE id = ?`
        )
        .run(
          wrapTime,
          input.summaryMd,
          input.nextRecommendedSession ? JSON.stringify(input.nextRecommendedSession) : null,
          wrapTime,
          sessionId
        );

      if (input.unfinishedItems && input.unfinishedItems.length > 0) {
        for (const item of input.unfinishedItems) {
          deps.queue.addCatchUpItem({
            courseId: session.courseId,
            kind: item.kind,
            refType: item.refType ?? null,
            refId: item.refId ?? null,
            description: item.description,
            triageTier: item.triageTier ?? 'Important',
            estMinutes: item.estMinutes ?? 20,
          });
        }
      }

      let xpDelta = 0;
      if (session.activeFocusSec >= 900) {
        const focusXpRes = db.raw
          .prepare(
            `INSERT OR IGNORE INTO gamification_events (id, kind, ref_id, xp_delta, created_at)
             VALUES (?, 'SessionFocusBlock', ?, 30, ?)`
          )
          .run(newId(), session.id, wrapTime);
        if (Number(focusXpRes.changes) > 0) {
          xpDelta += 30;
        }
      }

      const dayDate = wrapTime.slice(0, 10);
      const alreadyCompleted = session.status === 'Completed';
      deps.queue.recordDailyStudyActivity(
        dayDate,
        alreadyCompleted ? 0 : session.activeFocusSec,
        session.mode === 'LowEnergyWin',
        xpDelta
      );

      return getSession(sessionId)!;
    });
  }

  return {
    createSession,
    getSession,
    listSessions,
    updateSession,
    syncAgendaConcepts,
    appendTurn,
    listTurns,
    recordFocusHeartbeat,
    addManualTimeLog,
    listTimeLogs,
    recordHintTierEvent,
    createProposal,
    listProposals,
    getProposal,
    resolveProposal,
    logMcpAudit,
    listMcpAuditLogs,
    saveWhiteboardSnapshot,
    getWhiteboardSnapshot,
    getLatestWhiteboardSnapshot,
    listWhiteboardSnapshots,
    upsertCodeWorkspace,
    updateCodeWorkspaceLastRun,
    getCodeWorkspace,
    finalizeWrapUp,
  };
}
