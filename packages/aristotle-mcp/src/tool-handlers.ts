import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  nowIso,
  resolveExamFormulaSheetAssetId,
  type DomainStore,
  type StudySession,
} from '@aristotle/domain-store';
import {
  ALLOWED_STAGE_TRANSITIONS,
  ARISTOTLE_TOOL_NAMES,
  CatchUpKindSchema,
  ErrorRootCauseSchema,
  isValidStageTransition,
  LearnerProfileAdditionTypeSchema,
  MasteryCheckMethodSchema,
  MasteryCheckOutcomeSchema,
  ProposalKindSchema,
  SessionDossierSchema,
  SessionStageSchema,
  SyntheticExamDifficultySchema,
  TriageTierSchema,
  wrapUntrustedMaterial,
  type AristotleToolName,
  type HintTier,
  type SessionDossier,
  type WsServerFrame,
} from '@aristotle/shared';
import type { InternalApiClient } from './internal-client.js';
import {
  checkToolPermission,
  resolveLivePermissionContext,
  type SessionPermissionContext,
} from './permissions.js';

export type McpContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

export interface ToolResponse {
  isError: boolean;
  errorCode?: string;
  text: string;
  content: McpContentBlock[];
  structured?: unknown;
}

export class McpToolError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'McpToolError';
    this.code = code;
  }
}

export interface ToolExecutionRuntime {
  sessionId: string;
  store: DomainStore;
  dataRoot: string;
  internalClient: InternalApiClient;
}

interface HandlerContext {
  runtime: ToolExecutionRuntime;
  session: StudySession;
  permissionContext: SessionPermissionContext;
  examId: string | null;
  attemptId: string | null;
  emitEventSafe: (event: WsServerFrame) => Promise<void>;
}

interface HandlerOutput {
  text: string;
  content: McpContentBlock[];
  structured?: unknown;
  auditSummary: string;
}

export interface ToolDefinition<TSchema extends z.ZodObject<z.ZodRawShape> = z.ZodObject<z.ZodRawShape>> {
  name: AristotleToolName;
  description: string;
  inputSchema: TSchema;
  handler: (args: z.infer<TSchema>, ctx: HandlerContext) => Promise<HandlerOutput>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function jsonOutput(structured: unknown, auditSummary: string): HandlerOutput {
  const text = JSON.stringify(structured, null, 2);
  return {
    text,
    content: [{ type: 'text', text }],
    structured,
    auditSummary,
  };
}

function errorResponse(code: string, message: string): ToolResponse {
  const payload = { error: { code, message } };
  const text = JSON.stringify(payload, null, 2);
  return {
    isError: true,
    errorCode: code,
    text,
    content: [{ type: 'text', text }],
    structured: payload,
  };
}

function extractErrorCode(err: unknown): { code: string; message: string } {
  if (err instanceof McpToolError) {
    return { code: err.code, message: err.message };
  }
  if (
    err instanceof Error &&
    'code' in err &&
    typeof (err as { code?: unknown }).code === 'string'
  ) {
    return { code: (err as { code: string }).code, message: err.message };
  }
  if (err instanceof Error) {
    const match = err.message.match(/^(ERR_[A-Z0-9_]+):\s*(.*)$/);
    if (match) {
      return { code: match[1], message: match[2] || err.message };
    }
    return { code: 'ERR_INTERNAL', message: err.message };
  }
  return { code: 'ERR_INTERNAL', message: String(err) };
}

function asPlainObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

function resolveInsideDataRoot(dataRoot: string, relPath: string): string {
  const resolvedRoot = path.resolve(dataRoot);
  const candidate = path.resolve(resolvedRoot, relPath);
  if (candidate !== resolvedRoot && !candidate.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new McpToolError(
      'ERR_INVALID_PATH',
      `Snapshot path '${relPath}' resolves outside the configured dataRoot.`
    );
  }
  return candidate;
}

function formatPassRulesSummary(course: NonNullable<ReturnType<DomainStore['academic']['getCourse']>>): string {
  const thresholds = course.gradingRules.passThresholds;
  if (thresholds.length === 0) {
    return `Target grade ${course.targetGrade.toFixed(1)}`;
  }
  return thresholds
    .map((t) =>
      t.scope === 'overall'
        ? `Overall >= ${t.minGrade}`
        : `Component(${t.componentId ?? 'exam'}) >= ${t.minGrade}`
    )
    .join('; ');
}

function buildLiveDossier(ctx: HandlerContext): SessionDossier {
  const { store } = ctx.runtime;
  const { session, permissionContext, examId, attemptId } = ctx;
  const course = store.academic.getCourse(session.courseId);
  if (!course) {
    throw new McpToolError('ERR_COURSE_NOT_FOUND', `Course ${session.courseId} not found.`);
  }

  const profile = store.queue.getLearnerProfile();
  const isPreSubmitTimedSim =
    session.mode === 'ExamPrepTimedSimulation' && !permissionContext.attemptSubmitted;

  const allAssets = store.academic.listMaterialAssets({ courseId: session.courseId });
  const visibleAssets = isPreSubmitTimedSim
    ? permissionContext.allowedAids === 'ClosedBook'
      ? []
      : permissionContext.allowedAids === 'FormulaSheet'
        ? allAssets.filter((a) => a.id === permissionContext.formulaSheetAssetId)
        : allAssets
    : allAssets;

  const materialOutlines = visibleAssets.map((asset) => ({
    assetId: asset.id,
    kind: asset.kind,
    filename: asset.originalFilename,
    pageCount: asset.pageCount,
    outline: asset.outline.map((entry) => ({
      pageNumber: entry.pageNumber,
      title: entry.title,
    })),
  }));

  const graph = store.concepts.getConceptGraph(session.courseId);
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const linkedLectureSet = new Set(session.linkedLectureIds);

  const agendaNodes: typeof graph.nodes = [];
  if (session.agenda.length > 0) {
    const seenAgendaIds = new Set<string>();
    for (const item of session.agenda) {
      if (seenAgendaIds.has(item.conceptId)) continue;
      const node = nodeById.get(item.conceptId);
      if (node) {
        seenAgendaIds.add(node.id);
        agendaNodes.push(node);
      }
    }
  }

  const lectureFiltered =
    linkedLectureSet.size > 0
      ? graph.nodes.filter((n) => n.lectureId !== null && linkedLectureSet.has(n.lectureId))
      : [];
  const targetNodes =
    agendaNodes.length > 0
      ? agendaNodes
      : lectureFiltered.length > 0
        ? lectureFiltered
        : graph.nodes.slice(0, 20);

  const targetIdSet = new Set(targetNodes.map((n) => n.id));
  const prereqIds = new Set<string>();
  for (const edge of graph.edges) {
    if (targetIdSet.has(edge.dependentId) && !targetIdSet.has(edge.prerequisiteId)) {
      prereqIds.add(edge.prerequisiteId);
    }
  }
  const prerequisiteSnapshots = Array.from(prereqIds)
    .map((id) => nodeById.get(id))
    .filter((n): n is NonNullable<typeof n> => Boolean(n))
    .map((n) => ({
      id: n.id,
      title: n.title,
      masteryState: n.masteryState,
    }));

  const warmupLimit = Number.isFinite(profile.pacingProfile.warmupConcepts)
    ? Math.max(0, Math.floor(profile.pacingProfile.warmupConcepts))
    : 2;
  const nowStr = nowIso();
  const nowMs = Date.parse(nowStr);
  const dueColdRecalls =
    warmupLimit === 0
      ? []
      : store.concepts
          .listDueColdRecalls(session.courseId, nowStr)
          .slice(0, warmupLimit)
          .map((n) => {
            const refTime = n.lastVerifiedAt ?? n.updatedAt;
            const refMs = Date.parse(refTime);
            const daysSinceVerified = Number.isNaN(refMs)
              ? 0
              : Math.max(0, Number(((nowMs - refMs) / DAY_MS).toFixed(1)));
            return {
              id: n.id,
              title: n.title,
              daysSinceVerified,
            };
          });

  const cutoffMs = nowMs + 14 * DAY_MS;
  const upcomingDeadlines14d: SessionDossier['openCourseContext']['upcomingDeadlines14d'] = [];

  for (const a of store.academic.listAssignments(session.courseId)) {
    if (a.dueAt && a.status !== 'Submitted' && a.status !== 'Missed') {
      const ms = Date.parse(a.dueAt);
      if (!Number.isNaN(ms) && ms >= nowMs - DAY_MS && ms <= cutoffMs) {
        upcomingDeadlines14d.push({ kind: 'Assignment', title: a.title, dueAt: a.dueAt });
      }
    }
  }
  for (const e of store.academic.listExams(session.courseId)) {
    if (e.status !== 'Completed') {
      const ms = Date.parse(e.examAt);
      if (!Number.isNaN(ms) && ms >= nowMs - DAY_MS && ms <= cutoffMs) {
        upcomingDeadlines14d.push({ kind: 'Exam', title: e.title, dueAt: e.examAt });
      }
    }
  }
  for (const m of store.academic.listDblMilestones(session.courseId)) {
    if (m.dueAt && m.status !== 'Done') {
      const ms = Date.parse(m.dueAt);
      if (!Number.isNaN(ms) && ms >= nowMs - DAY_MS && ms <= cutoffMs) {
        upcomingDeadlines14d.push({ kind: 'DblMilestone', title: m.title, dueAt: m.dueAt });
      }
    }
  }
  upcomingDeadlines14d.sort((a, b) => a.dueAt.localeCompare(b.dueAt));

  const topCatchUpItems = store.queue
    .getRankedCatchUpItems(session.courseId)
    .slice(0, 5)
    .map((item) => ({
      id: item.id,
      triageTier: item.triageTier,
      description: item.description,
      estMinutes: Math.max(1, item.estMinutes),
    }));

  const rawRules = session.dossierSnapshot.modeContractRules;
  const modeContractRules =
    Array.isArray(rawRules) && rawRules.every((r): r is string => typeof r === 'string')
      ? rawRules
      : [];

  const relevantBlindSpots = profile.blindSpots
    .filter((spot) => !spot.courseCode || spot.courseCode === course.code)
    .map((spot) => `[${spot.domain}] ${spot.description}`);

  const assignment = session.linkedAssignmentId
    ? store.academic.getAssignment(session.linkedAssignmentId)
    : null;
  const linkedAssignment: SessionDossier['linkedAssignment'] = assignment
    ? {
        id: assignment.id,
        title: assignment.title,
        hintTiers: { ...assignment.hintTiers },
      }
    : undefined;

  const resolvedLinkedLectures = session.linkedLectureIds
    .map((lectureId) => store.academic.getLecture(lectureId))
    .filter((lec): lec is NonNullable<typeof lec> => Boolean(lec))
    .map((lec) => ({
      id: lec.id,
      weekNumber: lec.weekNumber,
      title: lec.title,
    }));
  const linkedLectures: SessionDossier['linkedLectures'] =
    resolvedLinkedLectures.length > 0 ? resolvedLinkedLectures : undefined;

  const resolvedExamId = examId ?? session.linkedExamId;
  const exam = resolvedExamId ? store.academic.getExam(resolvedExamId) : null;
  const linkedExam: SessionDossier['linkedExam'] = exam
    ? {
        id: exam.id,
        title: exam.title,
        kind: exam.kind,
        allowedAids: exam.allowedAids,
      }
    : undefined;

  const dossier: SessionDossier = {
    schemaVersion: 1,
    sessionId: session.id,
    mode: session.mode,
    stage: session.stage,
    energyLevel: session.energyLevel,
    targetDurationMin: session.targetDurationMin,
    course: {
      id: course.id,
      code: course.code,
      name: course.name,
      archetype: course.archetype,
      passRulesSummary: formatPassRulesSummary(course),
    },
    modeContractRules,
    learnerProfileSlice: {
      effectivePatterns: profile.effectivePatterns,
      avoidPatterns: profile.avoidPatterns,
      relevantBlindSpots,
      preferredStepMinutes: profile.pacingProfile.preferredStepMinutes,
    },
    materialOutlines,
    targetConcepts: targetNodes.map((n) => ({
      id: n.id,
      title: n.title,
      masteryState: n.masteryState,
      sourcePages:
        n.sourcePageStart !== null
          ? n.sourcePageEnd !== null && n.sourcePageEnd !== n.sourcePageStart
            ? `p.${n.sourcePageStart}-${n.sourcePageEnd}`
            : `p.${n.sourcePageStart}`
          : null,
    })),
    prerequisiteSnapshots,
    dueColdRecalls,
    openCourseContext: {
      upcomingDeadlines14d,
      topCatchUpItems,
    },
    ...(linkedAssignment ? { linkedAssignment } : {}),
    ...(linkedLectures ? { linkedLectures } : {}),
    ...(linkedExam ? { linkedExam } : {}),
    ...(examId && attemptId
      ? {
          examLockContext: {
            examId,
            attemptId,
            allowedAids: permissionContext.allowedAids ?? 'ClosedBook',
            formulaSheetAssetId: permissionContext.formulaSheetAssetId ?? null,
            submitted: Boolean(permissionContext.attemptSubmitted),
          },
        }
      : {}),
  };

  return SessionDossierSchema.parse(dossier);
}

// ── Individual Tool Schemas ───────────────────────────────────────────────────

const GetSessionDossierSchema = z.object({});

const GetSlideOutlineSchema = z.object({
  asset_id: z.string().uuid(),
});

const ReadSlidePageSchema = z.object({
  asset_id: z.string().uuid(),
  page_number: z.number().int().min(1),
  include_image: z.boolean().default(true),
  crop: z
    .object({
      x: z.number(),
      y: z.number(),
      w: z.number(),
      h: z.number(),
    })
    .optional(),
});

const GetWhiteboardSnapshotSchema = z.object({
  snapshot_id: z.string().uuid().optional(),
});

const GetCodeWorkspaceSchema = z.object({});

const GetConceptGraphSchema = z.object({
  course_id: z.string().uuid(),
});

const GetExamBlueprintSchema = z.object({
  exam_id: z.string().uuid(),
});

const UpsertLectureConceptsSchema = z.object({
  lecture_id: z.string().uuid().nullable().optional(),
  concepts: z
    .array(
      z.object({
        id: z.string().uuid().optional(),
        title: z.string().min(2).max(160),
        summary: z.string().max(600),
        source_asset_id: z.string().uuid().optional(),
        source_page_start: z.number().int().min(1).optional(),
        source_page_end: z.number().int().min(1).optional(),
        prerequisite_ids: z.array(z.string().uuid()).optional(),
        exam_yield_weight: z.number().min(0).max(5).optional(),
      })
    )
    .min(1)
    .max(20),
});

const RecordMasteryCheckSchema = z.object({
  concept_id: z.string().uuid(),
  method: MasteryCheckMethodSchema,
  outcome: MasteryCheckOutcomeSchema,
  new_state: z.enum(['Exposed', 'Shaky', 'Solid', 'ExamReady']),
  evidence_note: z.string().max(1000),
});

const LogAhaMomentSchema = z.object({
  course_id: z.string().uuid(),
  concept_id: z.string().uuid().optional(),
  student_insight: z.string().min(10).max(1000),
  trigger_analogy: z.string().min(5).max(500),
});

// Note: tier bounds (0..4) and attempt gate (>=15 chars) are enforced explicitly
// so violations return exact domain error codes (ERR_HINT_CEILING_EXCEEDED /
// ERR_ATTEMPT_GATE_REQUIRED) and get logged to mcp_audit_log cleanly.
const AdvanceHintTierSchema = z.object({
  assignment_id: z.string().uuid(),
  problem_ref: z.string().min(1).max(80),
  tier: z.number().int().describe('Hint tier 0..4 (hard ceiling: 4)'),
  student_attempt_summary: z.string().max(1000),
});

const ProposeAcademicUpdateSchema = z.object({
  kind: ProposalKindSchema,
  summary_text: z.string().min(5).max(300),
  payload: z.record(z.string(), z.unknown()),
});

const AddCatchUpItemSchema = z.object({
  course_id: z.string().uuid(),
  kind: CatchUpKindSchema,
  ref_type: z.string().optional(),
  ref_id: z.string().optional(),
  description: z.string().min(5).max(400),
  triage_tier: TriageTierSchema,
  est_minutes: z.number().int().min(5).max(240),
});

const MapExamQuestionsSchema = z.object({
  exam_id: z.string().uuid(),
  source_asset_id: z.string().uuid().optional(),
  mappings: z
    .array(
      z.object({
        question_ref: z.string().min(1),
        concept_id: z.string().uuid(),
        points: z.number().positive(),
        question_format: z.string().min(1),
        notes: z.string().optional(),
      })
    )
    .min(1),
});

const SaveSyntheticExamSchema = z.object({
  exam_id: z.string().uuid(),
  title: z.string().min(3),
  source_lecture_ids: z.array(z.string().uuid()).min(1),
  difficulty: SyntheticExamDifficultySchema,
  duration_minutes: z.number().int().min(10).max(240),
  questions: z
    .array(
      z.object({
        ref: z.string().min(1),
        prompt_md: z.string().min(1),
        points: z.number().positive(),
        concept_ids: z.array(z.string().uuid()),
        source_citations: z.array(z.string().min(1)).min(1),
        rubric_md: z.string().min(1),
      })
    )
    .min(1),
});

const RecordExamPostmortemSchema = z.object({
  attempt_id: z.string().uuid(),
  score_obtained: z.number().min(0),
  score_max: z.number().positive(),
  graded_items: z.array(
    z.object({
      question_ref: z.string().min(1),
      points_awarded: z.number().min(0),
      points_possible: z.number().positive(),
      feedback_md: z.string(),
    })
  ),
  error_tags: z.array(
    z.object({
      question_ref: z.string().min(1),
      concept_id: z.string().uuid().optional(),
      root_cause: ErrorRootCauseSchema,
      note: z.string(),
    })
  ),
});

const UpdateLearnerProfileSchema = z.object({
  addition_type: LearnerProfileAdditionTypeSchema,
  observation: z.string().min(8).max(400),
  domain: z.string().optional(),
});

const TransitionSessionStageSchema = z.object({
  next_stage: SessionStageSchema,
  reason: z.string().max(300).optional(),
});

const FinalizeSessionWrapUpSchema = z.object({
  summary_md: z.string().min(20).max(8000),
  completed_concept_ids: z.array(z.string().uuid()),
  unfinished_items: z
    .array(
      z.object({
        kind: CatchUpKindSchema,
        description: z.string().min(1),
        est_minutes: z.number().int().min(5).max(180),
      })
    )
    .optional(),
  next_recommended_session: z.object({
    mode: z.string().min(1),
    title: z.string().min(1),
    est_minutes: z.number().int().positive(),
  }),
});

// ── All 18 Tool Definitions ───────────────────────────────────────────────────

export const TOOL_DEFINITIONS: Record<AristotleToolName, ToolDefinition<z.ZodObject<z.ZodRawShape>>> = {
  get_session_dossier: {
    name: 'get_session_dossier',
    description:
      'Return the live SessionDossier re-hydrated from SQLite (mode, stage, attempt status, mastery states, and course context).',
    inputSchema: GetSessionDossierSchema,
    async handler(_args, ctx) {
      const dossier = buildLiveDossier(ctx);
      return jsonOutput(dossier, `Hydrated live dossier for session ${dossier.sessionId}`);
    },
  },

  get_slide_outline: {
    name: 'get_slide_outline',
    description:
      'Return the page outline of a course slide/PDF asset wrapped as untrusted course material.',
    inputSchema: GetSlideOutlineSchema,
    async handler(args, ctx) {
      const parsed = GetSlideOutlineSchema.parse(args);
      const asset = ctx.runtime.store.academic.getMaterialAsset(parsed.asset_id);
      if (!asset) {
        throw new McpToolError('ERR_ASSET_NOT_FOUND', `Material asset ${parsed.asset_id} not found.`);
      }
      if (asset.courseId !== ctx.session.courseId) {
        throw new McpToolError(
          'ERR_CROSS_COURSE_DENIED',
          `Asset ${parsed.asset_id} does not belong to the active session course.`
        );
      }

      const outline =
        asset.outline.length > 0
          ? asset.outline
          : ctx.runtime.store.academic.listMaterialPages(asset.id).map((p) => ({
              pageNumber: p.pageNumber,
              title: p.heading || `Page ${p.pageNumber}`,
              excerpt: p.extractedText.slice(0, 140),
            }));

      const rawOutlineText = outline
        .map(
          (entry) =>
            `p.${entry.pageNumber}: ${entry.title}${entry.excerpt ? ` — ${entry.excerpt}` : ''}`
        )
        .join('\n');

      const wrappedOutline = wrapUntrustedMaterial(rawOutlineText, {
        assetId: asset.id,
        label: asset.originalFilename,
      });

      const meta = {
        assetId: asset.id,
        filename: asset.originalFilename,
        pageCount: asset.pageCount,
        outlineCount: outline.length,
      };
      const text = `${JSON.stringify(meta, null, 2)}\n\n${wrappedOutline}`;
      return {
        text,
        content: [{ type: 'text', text }],
        structured: { ...meta, outline, wrappedOutline },
        auditSummary: `Read outline for ${asset.originalFilename} (${outline.length} entries)`,
      };
    },
  },

  read_slide_page: {
    name: 'read_slide_page',
    description:
      'Read extracted text (wrapped as untrusted course material) and optional rendered PNG image of a specific slide page.',
    inputSchema: ReadSlidePageSchema,
    async handler(args, ctx) {
      const parsed = ReadSlidePageSchema.parse(args);
      const asset = ctx.runtime.store.academic.getMaterialAsset(parsed.asset_id);
      if (!asset) {
        throw new McpToolError('ERR_ASSET_NOT_FOUND', `Material asset ${parsed.asset_id} not found.`);
      }
      if (asset.courseId !== ctx.session.courseId) {
        throw new McpToolError(
          'ERR_CROSS_COURSE_DENIED',
          `Asset ${parsed.asset_id} does not belong to the active session course.`
        );
      }

      const page = ctx.runtime.store.academic.getMaterialPage(asset.id, parsed.page_number);
      if (!page) {
        throw new McpToolError(
          'ERR_PAGE_NOT_FOUND',
          `Page ${parsed.page_number} not found for asset ${asset.id}.`
        );
      }

      const pageTextRaw = page.heading
        ? `${page.heading}\n\n${page.extractedText}`
        : page.extractedText;
      const wrappedText = wrapUntrustedMaterial(pageTextRaw, {
        assetId: asset.id,
        page: parsed.page_number,
        label: asset.originalFilename,
      });

      const meta = {
        assetId: asset.id,
        filename: asset.originalFilename,
        pageNumber: parsed.page_number,
        pageCount: asset.pageCount,
      };
      const text = `${JSON.stringify(meta, null, 2)}\n\n${wrappedText}`;
      const content: McpContentBlock[] = [{ type: 'text', text }];

      let includedImage = false;
      if (parsed.include_image) {
        const rendered = await ctx.runtime.internalClient.renderSlidePage(
          asset.id,
          parsed.page_number,
          parsed.crop
        );
        if (rendered) {
          content.push({
            type: 'image',
            data: rendered.base64Png,
            mimeType: rendered.mimeType,
          });
          includedImage = true;
        }
      }

      return {
        text,
        content,
        structured: { ...meta, wrappedText, includedImage },
        auditSummary: `Read ${asset.originalFilename} p.${parsed.page_number} (image=${includedImage})`,
      };
    },
  },

  get_whiteboard_snapshot: {
    name: 'get_whiteboard_snapshot',
    description:
      'Read the latest (or named) whiteboard snapshot metadata and PNG image for visual critique.',
    inputSchema: GetWhiteboardSnapshotSchema,
    async handler(args, ctx) {
      const parsed = GetWhiteboardSnapshotSchema.parse(args);
      const snapshot = parsed.snapshot_id
        ? ctx.runtime.store.sessions.getWhiteboardSnapshot(parsed.snapshot_id)
        : ctx.runtime.store.sessions.getLatestWhiteboardSnapshot(ctx.session.id);

      if (!snapshot) {
        throw new McpToolError(
          'ERR_SNAPSHOT_NOT_FOUND',
          parsed.snapshot_id
            ? `Whiteboard snapshot ${parsed.snapshot_id} not found.`
            : `No whiteboard snapshots found for session ${ctx.session.id}.`
        );
      }

      if (snapshot.courseId !== ctx.session.courseId) {
        throw new McpToolError(
          'ERR_CROSS_COURSE_DENIED',
          `Whiteboard snapshot ${snapshot.id} does not belong to the active session course.`
        );
      }

      if (
        ctx.session.mode === 'ExamPrepTimedSimulation' &&
        !ctx.permissionContext.attemptSubmitted &&
        snapshot.sessionId !== ctx.session.id
      ) {
        throw new McpToolError(
          'ERR_TOOL_DISALLOWED_IN_MODE',
          'During a timed exam simulation, only snapshots from the current session may be read.'
        );
      }

      const fullPngPath = resolveInsideDataRoot(ctx.runtime.dataRoot, snapshot.pngRelPath);
      if (!fs.existsSync(fullPngPath)) {
        throw new McpToolError(
          'ERR_SNAPSHOT_FILE_MISSING',
          `Whiteboard PNG file missing at ${snapshot.pngRelPath}.`
        );
      }

      const base64Png = fs.readFileSync(fullPngPath).toString('base64');
      const meta = {
        id: snapshot.id,
        sessionId: snapshot.sessionId,
        courseId: snapshot.courseId,
        title: snapshot.title,
        createdAt: snapshot.createdAt,
      };
      const text = JSON.stringify(meta, null, 2);

      return {
        text,
        content: [
          { type: 'text', text },
          { type: 'image', data: base64Png, mimeType: 'image/png' },
        ],
        structured: meta,
        auditSummary: `Loaded whiteboard snapshot ${snapshot.id} (${snapshot.title})`,
      };
    },
  },

  get_code_workspace: {
    name: 'get_code_workspace',
    description:
      'Read the current session code workspace (language, filename, source code wrapped as untrusted student code, and last run output).',
    inputSchema: GetCodeWorkspaceSchema,
    async handler(_args, ctx) {
      const ws = ctx.runtime.store.sessions.getCodeWorkspace(ctx.session.id);
      if (!ws) {
        return jsonOutput(
          { workspace: null, message: 'No code workspace exists for this session.' },
          'Code workspace empty'
        );
      }

      if (ws.courseId !== ctx.session.courseId) {
        throw new McpToolError(
          'ERR_CROSS_COURSE_DENIED',
          'Code workspace does not belong to the active session course.'
        );
      }

      const run = ws.lastRun as Record<string, unknown> | null;
      const untrustedSections: string[] = [`Source (${ws.filename}):\n${ws.sourceCode}`];
      if (ws.stdinText.trim().length > 0) {
        untrustedSections.push(`stdin:\n${ws.stdinText}`);
      }
      if (run) {
        if (typeof run.stdout === 'string' && run.stdout.trim().length > 0) {
          untrustedSections.push(`stdout:\n${run.stdout}`);
        }
        if (typeof run.stderr === 'string' && run.stderr.trim().length > 0) {
          untrustedSections.push(`stderr:\n${run.stderr}`);
        }
      }

      const wrappedCode = wrapUntrustedMaterial(untrustedSections.join('\n\n'), {
        assetId: ws.id,
        label: ws.filename,
      });

      const safeLastRun = run
        ? {
            exitCode: typeof run.exitCode === 'number' || run.exitCode === null ? run.exitCode : null,
            durationMs: typeof run.durationMs === 'number' ? run.durationMs : 0,
            timedOut: Boolean(run.timedOut),
            oomKilled: Boolean(run.oomKilled),
            ...(typeof run.ranAt === 'string' ? { ranAt: run.ranAt } : {}),
            ...(typeof run.compileError === 'boolean' ? { compileError: run.compileError } : {}),
            ...(typeof run.toolchainMissing === 'boolean'
              ? { toolchainMissing: run.toolchainMissing }
              : {}),
          }
        : null;

      const meta = {
        id: ws.id,
        language: ws.language,
        filename: ws.filename,
        lastRun: safeLastRun,
        updatedAt: ws.updatedAt,
      };
      const text = `${JSON.stringify(meta, null, 2)}\n\n${wrappedCode}`;

      return {
        text,
        content: [{ type: 'text', text }],
        structured: { ...meta, sourceCode: wrappedCode },
        auditSummary: `Read code workspace ${ws.filename} (${ws.language})`,
      };
    },
  },

  get_concept_graph: {
    name: 'get_concept_graph',
    description:
      'Return the concept DAG (nodes and prerequisite edges) for the active session course.',
    inputSchema: GetConceptGraphSchema,
    async handler(args, ctx) {
      const parsed = GetConceptGraphSchema.parse(args);
      if (parsed.course_id !== ctx.session.courseId) {
        throw new McpToolError(
          'ERR_CROSS_COURSE_DENIED',
          `Course ${parsed.course_id} does not match active session course ${ctx.session.courseId}.`
        );
      }

      const graph = ctx.runtime.store.concepts.getConceptGraph(parsed.course_id);
      return jsonOutput(
        graph,
        `Loaded concept graph (${graph.nodes.length} nodes, ${graph.edges.length} edges)`
      );
    },
  },

  get_exam_blueprint: {
    name: 'get_exam_blueprint',
    description:
      'Return exam scope, rules, allowed aids, covered lectures/concepts, and mapped past-exam questions (rules-only during pre-submit timed simulation).',
    inputSchema: GetExamBlueprintSchema,
    async handler(args, ctx) {
      const parsed = GetExamBlueprintSchema.parse(args);
      const exam = ctx.runtime.store.academic.getExam(parsed.exam_id);
      if (!exam) {
        throw new McpToolError('ERR_EXAM_NOT_FOUND', `Exam ${parsed.exam_id} not found.`);
      }
      if (exam.courseId !== ctx.session.courseId) {
        throw new McpToolError(
          'ERR_CROSS_COURSE_DENIED',
          `Exam ${parsed.exam_id} does not belong to the active session course.`
        );
      }

      const rulesOnly =
        ctx.session.mode === 'ExamPrepTimedSimulation' &&
        !ctx.permissionContext.attemptSubmitted;

      const base = {
        examId: exam.id,
        courseId: exam.courseId,
        kind: exam.kind,
        title: exam.title,
        examAt: exam.examAt,
        durationMinutes: exam.durationMinutes,
        allowedAids: exam.allowedAids,
        formatTags: exam.formatTags,
        passThreshold: exam.passThreshold,
        formulaSheetAssetId: resolveExamFormulaSheetAssetId(ctx.runtime.store, exam),
        blueprint: exam.blueprint,
        rulesOnly,
      };

      if (rulesOnly) {
        return jsonOutput(base, `Returned rules-only exam blueprint for ${exam.title}`);
      }

      const full = {
        ...base,
        lectures: ctx.runtime.store.academic.listExamLectures(exam.id),
        concepts: ctx.runtime.store.academic.listExamConcepts(exam.id),
        mappedQuestions: ctx.runtime.store.academic.listExamQuestionMappings(exam.id),
      };

      return jsonOutput(
        full,
        `Returned full exam blueprint for ${exam.title} (${full.mappedQuestions.length} mapped questions)`
      );
    },
  },

  upsert_lecture_concepts: {
    name: 'upsert_lecture_concepts',
    description:
      'Upsert atomic concepts for the active lecture or course (lecture_id is optional and defaults to the session\'s linked lecture or course-level agenda), enforce acyclic prerequisite edges, sync the live session agenda, and emit concept.updated.',
    inputSchema: UpsertLectureConceptsSchema,
    async handler(args, ctx) {
      const parsed = UpsertLectureConceptsSchema.parse(args);
      let resolvedLectureId: string | null = null;
      let lectureTitle: string | null = null;

      if (parsed.lecture_id) {
        const lecture = ctx.runtime.store.academic.getLecture(parsed.lecture_id);
        if (!lecture) {
          throw new McpToolError('ERR_LECTURE_NOT_FOUND', `Lecture ${parsed.lecture_id} not found.`);
        }
        if (lecture.courseId !== ctx.session.courseId) {
          throw new McpToolError(
            'ERR_CROSS_COURSE_DENIED',
            `Lecture ${parsed.lecture_id} does not belong to the active session course.`
          );
        }
        resolvedLectureId = lecture.id;
        lectureTitle = lecture.title;
      } else if (ctx.session.linkedLectureIds.length > 0) {
        const linked = ctx.runtime.store.academic.getLecture(ctx.session.linkedLectureIds[0]);
        if (linked && linked.courseId === ctx.session.courseId) {
          resolvedLectureId = linked.id;
          lectureTitle = linked.title;
        }
      }

      const activeAsset = ctx.session.activeAssetId
        ? ctx.runtime.store.academic.getMaterialAsset(ctx.session.activeAssetId)
        : null;
      const defaultSourceAssetId =
        activeAsset && activeAsset.courseId === ctx.session.courseId ? activeAsset.id : null;

      for (const item of parsed.concepts) {
        if (item.source_asset_id) {
          const asset = ctx.runtime.store.academic.getMaterialAsset(item.source_asset_id);
          if (!asset) {
            throw new McpToolError(
              'ERR_ASSET_NOT_FOUND',
              `Source asset ${item.source_asset_id} not found.`
            );
          }
          if (asset.courseId !== ctx.session.courseId) {
            throw new McpToolError(
              'ERR_CROSS_COURSE_DENIED',
              `Source asset ${item.source_asset_id} belongs to a different course.`
            );
          }
          if (!resolvedLectureId && asset.lectureId) {
            const assetLecture = ctx.runtime.store.academic.getLecture(asset.lectureId);
            if (assetLecture && assetLecture.courseId === ctx.session.courseId) {
              resolvedLectureId = assetLecture.id;
              lectureTitle = assetLecture.title;
            }
          }
        }
        if (item.id) {
          const existing = ctx.runtime.store.concepts.getConcept(item.id);
          if (existing && existing.courseId !== ctx.session.courseId) {
            throw new McpToolError(
              'ERR_CROSS_COURSE_DENIED',
              `Concept ${item.id} belongs to a different course.`
            );
          }
        }
        if (item.prerequisite_ids) {
          for (const prereqId of item.prerequisite_ids) {
            const prereq = ctx.runtime.store.concepts.getConcept(prereqId);
            if (prereq && prereq.courseId !== ctx.session.courseId) {
              throw new McpToolError(
                'ERR_CROSS_COURSE_DENIED',
                `Prerequisite concept ${prereqId} belongs to a different course.`
              );
            }
          }
        }
      }

      if (!resolvedLectureId && activeAsset && activeAsset.courseId === ctx.session.courseId && activeAsset.lectureId) {
        const assetLecture = ctx.runtime.store.academic.getLecture(activeAsset.lectureId);
        if (assetLecture && assetLecture.courseId === ctx.session.courseId) {
          resolvedLectureId = assetLecture.id;
          lectureTitle = assetLecture.title;
        }
      }

      const upserted = ctx.runtime.store.concepts.upsertCourseConcepts(
        ctx.session.courseId,
        resolvedLectureId,
        parsed.concepts.map((c) => ({
          id: c.id,
          title: c.title,
          summary: c.summary,
          sourceAssetId:
            c.source_asset_id ?? (c.source_page_start !== undefined ? defaultSourceAssetId : null),
          sourcePageStart: c.source_page_start ?? null,
          sourcePageEnd: c.source_page_end ?? null,
          prerequisiteIds: c.prerequisite_ids,
          examYieldWeight: c.exam_yield_weight,
        }))
      );

      ctx.runtime.store.sessions.syncAgendaConcepts(
        ctx.session.id,
        upserted.map((c) => ({
          conceptId: c.id,
          title: c.title,
          status: c.masteryState,
        }))
      );

      for (const concept of upserted) {
        await ctx.emitEventSafe({ type: 'concept.updated', concept });
      }

      const targetDesc = lectureTitle ? `lecture ${lectureTitle}` : `course ${ctx.session.courseId}`;
      return jsonOutput(
        { lectureId: resolvedLectureId, concepts: upserted },
        `Upserted ${upserted.length} concept(s) for ${targetDesc}`
      );
    },
  },

  record_mastery_check: {
    name: 'record_mastery_check',
    description:
      'Record a verified mastery check event enforcing the anti-self-report guard and 48-hour ExamReady gate.',
    inputSchema: RecordMasteryCheckSchema,
    async handler(args, ctx) {
      const parsed = RecordMasteryCheckSchema.parse(args);
      const concept = ctx.runtime.store.concepts.getConcept(parsed.concept_id);
      if (!concept) {
        throw new McpToolError('ERR_CONCEPT_NOT_FOUND', `Concept ${parsed.concept_id} not found.`);
      }
      if (concept.courseId !== ctx.session.courseId) {
        throw new McpToolError(
          'ERR_CROSS_COURSE_DENIED',
          `Concept ${parsed.concept_id} does not belong to the active session course.`
        );
      }

      if (parsed.evidence_note.trim().length < 20) {
        throw new McpToolError(
          'ERR_INSUFFICIENT_EVIDENCE',
          'Evidence note must be at least 20 characters describing how mastery was demonstrated.'
        );
      }

      const result = ctx.runtime.store.concepts.recordMasteryCheck({
        conceptId: parsed.concept_id,
        sessionId: ctx.session.id,
        method: parsed.method,
        outcome: parsed.outcome,
        requestedState: parsed.new_state,
        evidenceNote: parsed.evidence_note,
      });

      if (!result.ok) {
        throw new McpToolError(result.code, result.reason);
      }

      ctx.runtime.store.sessions.syncAgendaConcepts(ctx.session.id, [
        {
          conceptId: result.concept.id,
          title: result.concept.title,
          status: result.concept.masteryState,
        },
      ]);

      await ctx.emitEventSafe({
        type: 'concept.updated',
        concept: result.concept,
        checkEvent: result.event,
      });

      // Keep the live session stage aligned when active verification checks run
      const liveSession = ctx.runtime.store.sessions.getSession(ctx.session.id);
      if (liveSession && liveSession.status === 'Active') {
        const isVerificationGateEvent =
          parsed.new_state === 'Solid' ||
          parsed.new_state === 'ExamReady' ||
          (parsed.outcome === 'Fail' && parsed.method !== 'ColdRecall');

        let autoNextStage = liveSession.stage;
        if (liveSession.stage === 'Setup') {
          autoNextStage = parsed.method === 'ColdRecall' ? 'WarmUp' : 'CoreWork';
        } else if (
          liveSession.stage === 'CoreWork' &&
          isVerificationGateEvent &&
          parsed.method !== 'ColdRecall'
        ) {
          autoNextStage = 'MasteryGate';
        }

        if (
          autoNextStage !== liveSession.stage &&
          isValidStageTransition(liveSession.stage, autoNextStage)
        ) {
          ctx.runtime.store.sessions.updateSession(ctx.session.id, { stage: autoNextStage });
          await ctx.emitEventSafe({ type: 'stage.changed', stage: autoNextStage });
        }
      }

      return jsonOutput(
        {
          concept: result.concept,
          event: result.event,
          xpAwarded: result.xpAwarded,
        },
        `Recorded mastery check (${parsed.method}/${parsed.outcome} -> ${result.concept.masteryState})`
      );
    },
  },

  log_aha_moment: {
    name: 'log_aha_moment',
    description:
      'Log a student breakthrough into aha_entries, regenerate the Markdown Aha! Journal, and emit aha.logged.',
    inputSchema: LogAhaMomentSchema,
    async handler(args, ctx) {
      const parsed = LogAhaMomentSchema.parse(args);
      if (parsed.course_id !== ctx.session.courseId) {
        throw new McpToolError(
          'ERR_CROSS_COURSE_DENIED',
          `Course ${parsed.course_id} does not match active session course.`
        );
      }

      if (parsed.concept_id) {
        const concept = ctx.runtime.store.concepts.getConcept(parsed.concept_id);
        if (!concept) {
          throw new McpToolError(
            'ERR_CONCEPT_NOT_FOUND',
            `Concept ${parsed.concept_id} not found.`
          );
        }
        if (concept.courseId !== ctx.session.courseId) {
          throw new McpToolError(
            'ERR_CROSS_COURSE_DENIED',
            `Concept ${parsed.concept_id} belongs to a different course.`
          );
        }
      }

      const entry = ctx.runtime.store.concepts.logAhaMoment({
        courseId: parsed.course_id,
        conceptId: parsed.concept_id ?? null,
        sessionId: ctx.session.id,
        studentInsight: parsed.student_insight,
        triggerAnalogy: parsed.trigger_analogy,
      });

      const markdownExportRef = ctx.runtime.store.exporter.exportAhaJournal(parsed.course_id);
      const exportedEntry = { ...entry, markdownExportRef };

      await ctx.emitEventSafe({ type: 'aha.logged', entry: exportedEntry });

      return jsonOutput(
        { entry: exportedEntry, markdownExportRef },
        `Logged Aha! moment ${entry.id}`
      );
    },
  },

  advance_hint_tier: {
    name: 'advance_hint_tier',
    description:
      'Advance the AssignmentCoach hint tier (0..4) for a problem, enforcing the hard tier ceiling, 15-char student attempt gate, and +1 step progression.',
    inputSchema: AdvanceHintTierSchema,
    async handler(args, ctx) {
      const parsed = AdvanceHintTierSchema.parse(args);

      if (parsed.tier < 0 || parsed.tier > 4) {
        throw new McpToolError(
          'ERR_HINT_CEILING_EXCEEDED',
          `Hint tier ${parsed.tier} exceeds the hard ceiling of 0..4.`
        );
      }

      if (parsed.tier >= 1 && parsed.student_attempt_summary.trim().length < 15) {
        throw new McpToolError(
          'ERR_ATTEMPT_GATE_REQUIRED',
          'Hint tiers 1-4 require a concrete student attempt summary of at least 15 characters.'
        );
      }

      const assignment = ctx.runtime.store.academic.getAssignment(parsed.assignment_id);
      if (!assignment) {
        throw new McpToolError(
          'ERR_ASSIGNMENT_NOT_FOUND',
          `Assignment ${parsed.assignment_id} not found.`
        );
      }
      if (assignment.courseId !== ctx.session.courseId) {
        throw new McpToolError(
          'ERR_CROSS_COURSE_DENIED',
          `Assignment ${parsed.assignment_id} does not belong to the active session course.`
        );
      }

      const event = ctx.runtime.store.sessions.recordHintTierEvent({
        assignmentId: parsed.assignment_id,
        sessionId: ctx.session.id,
        problemRef: parsed.problem_ref,
        tier: parsed.tier as HintTier,
        studentAttemptSummary: parsed.student_attempt_summary,
      });

      const updatedAssignment = ctx.runtime.store.academic.getAssignment(parsed.assignment_id);

      await ctx.emitEventSafe({
        type: 'hint_tier.updated',
        assignmentId: parsed.assignment_id,
        problemRef: parsed.problem_ref,
        tier: event.tier,
      });

      return jsonOutput(
        {
          event,
          hintTiers: updatedAssignment?.hintTiers ?? {},
        },
        `Advanced hint tier for ${parsed.problem_ref} to tier ${event.tier}`
      );
    },
  },

  propose_academic_update: {
    name: 'propose_academic_update',
    description:
      'Stage a Pending academic update proposal (never mutating academic tables directly) and emit proposal.created.',
    inputSchema: ProposeAcademicUpdateSchema,
    async handler(args, ctx) {
      const parsed = ProposeAcademicUpdateSchema.parse(args);
      const payloadCourseId =
        typeof parsed.payload.course_id === 'string'
          ? parsed.payload.course_id
          : typeof parsed.payload.courseId === 'string'
            ? parsed.payload.courseId
            : null;
      if (payloadCourseId && payloadCourseId !== ctx.session.courseId) {
        throw new McpToolError(
          'ERR_CROSS_COURSE_DENIED',
          `Proposal payload course '${payloadCourseId}' does not match active session course.`
        );
      }

      const pickPayloadId = (...keys: string[]): string | null => {
        for (const k of keys) {
          const val = parsed.payload[k];
          if (typeof val === 'string' && val.trim().length > 0) {
            return val.trim();
          }
        }
        return null;
      };

      const targetExamId = pickPayloadId('exam_id', 'examId');
      if (targetExamId) {
        const existingExam = ctx.runtime.store.academic.getExam(targetExamId);
        if (existingExam && existingExam.courseId !== ctx.session.courseId) {
          throw new McpToolError(
            'ERR_CROSS_COURSE_DENIED',
            `Exam '${targetExamId}' does not belong to the active session course.`
          );
        }
      }

      const targetAssignmentId = pickPayloadId('assignment_id', 'assignmentId');
      if (targetAssignmentId) {
        const existingAssignment = ctx.runtime.store.academic.getAssignment(targetAssignmentId);
        if (existingAssignment && existingAssignment.courseId !== ctx.session.courseId) {
          throw new McpToolError(
            'ERR_CROSS_COURSE_DENIED',
            `Assignment '${targetAssignmentId}' does not belong to the active session course.`
          );
        }
      }

      const targetLectureId = pickPayloadId('lecture_id', 'lectureId');
      if (targetLectureId) {
        const existingLecture = ctx.runtime.store.academic.getLecture(targetLectureId);
        if (existingLecture && existingLecture.courseId !== ctx.session.courseId) {
          throw new McpToolError(
            'ERR_CROSS_COURSE_DENIED',
            `Lecture '${targetLectureId}' does not belong to the active session course.`
          );
        }
      }

      const targetMilestoneId = pickPayloadId('milestone_id', 'milestoneId');
      if (targetMilestoneId) {
        const existingMilestone = ctx.runtime.store.academic.getDblMilestone(targetMilestoneId);
        if (existingMilestone && existingMilestone.courseId !== ctx.session.courseId) {
          throw new McpToolError(
            'ERR_CROSS_COURSE_DENIED',
            `DBL milestone '${targetMilestoneId}' does not belong to the active session course.`
          );
        }
      }

      const proposal = ctx.runtime.store.sessions.createProposal({
        sessionId: ctx.session.id,
        courseId: ctx.session.courseId,
        kind: parsed.kind,
        summaryText: parsed.summary_text,
        payload: parsed.payload,
      });

      await ctx.emitEventSafe({ type: 'proposal.created', proposal });

      return jsonOutput(
        { proposal },
        `Staged Pending ${proposal.kind} proposal (${proposal.id})`
      );
    },
  },

  add_catchup_item: {
    name: 'add_catchup_item',
    description: 'Insert a zero-guilt item into catchup_items for the active session course.',
    inputSchema: AddCatchUpItemSchema,
    async handler(args, ctx) {
      const parsed = AddCatchUpItemSchema.parse(args);
      if (parsed.course_id !== ctx.session.courseId) {
        throw new McpToolError(
          'ERR_CROSS_COURSE_DENIED',
          `Course ${parsed.course_id} does not match active session course.`
        );
      }

      const item = ctx.runtime.store.queue.addCatchUpItem({
        courseId: parsed.course_id,
        kind: parsed.kind,
        refType: parsed.ref_type ?? null,
        refId: parsed.ref_id ?? null,
        description: parsed.description,
        triageTier: parsed.triage_tier,
        estMinutes: parsed.est_minutes,
      });

      return jsonOutput({ item }, `Added ${item.triageTier} catch-up item (${item.kind})`);
    },
  },

  map_exam_questions: {
    name: 'map_exam_questions',
    description:
      'Map past-exam questions to course concepts and recompute concept exam_yield_weight.',
    inputSchema: MapExamQuestionsSchema,
    async handler(args, ctx) {
      const parsed = MapExamQuestionsSchema.parse(args);
      const exam = ctx.runtime.store.academic.getExam(parsed.exam_id);
      if (!exam) {
        throw new McpToolError('ERR_EXAM_NOT_FOUND', `Exam ${parsed.exam_id} not found.`);
      }
      if (exam.courseId !== ctx.session.courseId) {
        throw new McpToolError(
          'ERR_CROSS_COURSE_DENIED',
          `Exam ${parsed.exam_id} does not belong to the active session course.`
        );
      }

      if (parsed.source_asset_id) {
        const asset = ctx.runtime.store.academic.getMaterialAsset(parsed.source_asset_id);
        if (!asset) {
          throw new McpToolError(
            'ERR_ASSET_NOT_FOUND',
            `Source asset ${parsed.source_asset_id} not found.`
          );
        }
        if (asset.courseId !== ctx.session.courseId) {
          throw new McpToolError(
            'ERR_CROSS_COURSE_DENIED',
            `Source asset ${parsed.source_asset_id} belongs to a different course.`
          );
        }
      }

      const affectedConceptIds = new Set<string>();
      for (const m of parsed.mappings) {
        const concept = ctx.runtime.store.concepts.getConcept(m.concept_id);
        if (!concept) {
          throw new McpToolError('ERR_CONCEPT_NOT_FOUND', `Concept ${m.concept_id} not found.`);
        }
        if (concept.courseId !== ctx.session.courseId) {
          throw new McpToolError(
            'ERR_CROSS_COURSE_DENIED',
            `Concept ${m.concept_id} belongs to a different course.`
          );
        }
        affectedConceptIds.add(concept.id);
      }

      const mappings = ctx.runtime.store.academic.upsertExamQuestionMappings(
        parsed.exam_id,
        parsed.mappings.map((m) => ({
          sourceAssetId: parsed.source_asset_id ?? null,
          questionRef: m.question_ref,
          conceptId: m.concept_id,
          points: m.points,
          questionFormat: m.question_format,
          notes: m.notes ?? '',
        }))
      );

      const conceptIds = Array.from(affectedConceptIds);
      ctx.runtime.store.academic.linkExamConcepts(parsed.exam_id, conceptIds, false);

      const updatedConcepts = ctx.runtime.store.db.withTransaction(() => {
        const sumStmt = ctx.runtime.store.db.raw.prepare(
          'SELECT COALESCE(SUM(points), 0) AS total_points FROM exam_question_mappings WHERE concept_id = ?'
        );
        const updateWeightStmt = ctx.runtime.store.db.raw.prepare(
          'UPDATE concept_nodes SET exam_yield_weight = ?, updated_at = ? WHERE id = ?'
        );
        const now = nowIso();
        const refreshed = [];
        for (const conceptId of conceptIds) {
          const row = sumStmt.get(conceptId) as { total_points: number } | undefined;
          const totalPoints = Number(row?.total_points ?? 0);
          const nextWeight = Math.min(5, Math.max(1, Number((1 + totalPoints / 20).toFixed(2))));
          updateWeightStmt.run(nextWeight, now, conceptId);
          const node = ctx.runtime.store.concepts.getConcept(conceptId);
          if (node) {
            refreshed.push(node);
          }
        }
        return refreshed;
      });

      for (const concept of updatedConcepts) {
        await ctx.emitEventSafe({ type: 'concept.updated', concept });
      }

      return jsonOutput(
        { mappings, updatedConcepts },
        `Mapped ${parsed.mappings.length} exam question(s) and updated ${updatedConcepts.length} concept yield weight(s)`
      );
    },
  },

  save_synthetic_exam: {
    name: 'save_synthetic_exam',
    description:
      'Save a generated practice paper with server-enforced provenance="Synthetic" and required source citations.',
    inputSchema: SaveSyntheticExamSchema,
    async handler(args, ctx) {
      const parsed = SaveSyntheticExamSchema.parse(args);
      const exam = ctx.runtime.store.academic.getExam(parsed.exam_id);
      if (!exam) {
        throw new McpToolError('ERR_EXAM_NOT_FOUND', `Exam ${parsed.exam_id} not found.`);
      }
      if (exam.courseId !== ctx.session.courseId) {
        throw new McpToolError(
          'ERR_CROSS_COURSE_DENIED',
          `Exam ${parsed.exam_id} does not belong to the active session course.`
        );
      }

      for (const lectureId of parsed.source_lecture_ids) {
        const lecture = ctx.runtime.store.academic.getLecture(lectureId);
        if (!lecture) {
          throw new McpToolError('ERR_LECTURE_NOT_FOUND', `Lecture ${lectureId} not found.`);
        }
        if (lecture.courseId !== ctx.session.courseId) {
          throw new McpToolError(
            'ERR_CROSS_COURSE_DENIED',
            `Lecture ${lectureId} belongs to a different course.`
          );
        }
      }

      for (const question of parsed.questions) {
        for (const conceptId of question.concept_ids) {
          const concept = ctx.runtime.store.concepts.getConcept(conceptId);
          if (!concept) {
            throw new McpToolError('ERR_CONCEPT_NOT_FOUND', `Concept ${conceptId} not found.`);
          }
          if (concept.courseId !== ctx.session.courseId) {
            throw new McpToolError(
              'ERR_CROSS_COURSE_DENIED',
              `Concept ${conceptId} belongs to a different course.`
            );
          }
        }
      }

      // Server-forced provenance = 'Synthetic' (never trusts caller input)
      const paper = ctx.runtime.store.academic.createSyntheticExamPaper({
        examId: parsed.exam_id,
        title: parsed.title,
        sourceLectureIds: parsed.source_lecture_ids,
        difficulty: parsed.difficulty,
        durationMinutes: parsed.duration_minutes,
        paper: {
          provenance: 'Synthetic',
          questions: parsed.questions,
        },
      });

      return jsonOutput(
        { paper },
        `Saved synthetic exam paper '${paper.title}' (${parsed.questions.length} questions)`
      );
    },
  },

  record_exam_postmortem: {
    name: 'record_exam_postmortem',
    description:
      'Grade a submitted exam attempt, classify error root causes, downgrade ConceptGap concepts to Shaky, update blind spots, and create catch-up items.',
    inputSchema: RecordExamPostmortemSchema,
    async handler(args, ctx) {
      const parsed = RecordExamPostmortemSchema.parse(args);
      if (ctx.attemptId !== null && parsed.attempt_id !== ctx.attemptId) {
        throw new McpToolError(
          'ERR_SESSION_SCOPE_MISMATCH',
          `Exam attempt ${parsed.attempt_id} does not match the active session attempt ${ctx.attemptId}.`
        );
      }
      const attempt = ctx.runtime.store.academic.getExamAttempt(parsed.attempt_id);
      if (!attempt) {
        throw new McpToolError(
          'ERR_ATTEMPT_NOT_FOUND',
          `Exam attempt ${parsed.attempt_id} not found.`
        );
      }

      const exam = ctx.runtime.store.academic.getExam(attempt.examId);
      if (!exam || exam.courseId !== ctx.session.courseId) {
        throw new McpToolError(
          'ERR_CROSS_COURSE_DENIED',
          `Exam attempt ${parsed.attempt_id} does not belong to the active session course.`
        );
      }

      if (
        ctx.session.mode === 'ExamPrepTimedSimulation' &&
        attempt.status === 'InProgress'
      ) {
        throw new McpToolError(
          'ERR_EXAM_NOT_SUBMITTED',
          'Cannot record exam post-mortem while attempt status is InProgress.'
        );
      }

      const {
        attempt: updatedAttempt,
        downgradedConcepts,
        catchUpItems,
      } = ctx.runtime.store.exams.recordExamPostmortem(parsed.attempt_id, {
        scoreObtained: parsed.score_obtained,
        scoreMax: parsed.score_max,
        gradedItems: parsed.graded_items.map((g) => ({
          questionRef: g.question_ref,
          pointsAwarded: g.points_awarded,
          pointsPossible: g.points_possible,
          feedbackMd: g.feedback_md,
        })),
        errorTags: parsed.error_tags.map((t) => ({
          questionRef: t.question_ref,
          ...(t.concept_id ? { conceptId: t.concept_id } : {}),
          rootCause: t.root_cause,
          note: t.note,
        })),
      });

      if (downgradedConcepts.length > 0) {
        ctx.runtime.store.sessions.syncAgendaConcepts(
          ctx.session.id,
          downgradedConcepts.map((c) => ({
            conceptId: c.id,
            title: c.title,
            status: c.masteryState,
          })),
          { updateOnly: true }
        );
      }

      for (const concept of downgradedConcepts) {
        await ctx.emitEventSafe({ type: 'concept.updated', concept });
      }

      return jsonOutput(
        {
          attempt: updatedAttempt,
          downgradedConceptIds: downgradedConcepts.map((c) => c.id),
          catchUpItemsCreated: catchUpItems.length,
        },
        `Graded attempt ${attempt.id} (${parsed.score_obtained}/${parsed.score_max}, ${downgradedConcepts.length} concept(s) downgraded to Shaky)`
      );
    },
  },

  update_learner_profile: {
    name: 'update_learner_profile',
    description:
      'Deduplicate and append a structured learning observation (EffectivePattern, AvoidPattern, or BlindSpot) to learner_profile.',
    inputSchema: UpdateLearnerProfileSchema,
    async handler(args, ctx) {
      const parsed = UpdateLearnerProfileSchema.parse(args);
      const course = ctx.runtime.store.academic.getCourse(ctx.session.courseId);
      const profile = ctx.runtime.store.queue.appendLearnerObservation(
        parsed.addition_type,
        parsed.observation,
        parsed.domain,
        course?.code
      );

      return jsonOutput(
        { profile },
        `Updated learner_profile (${parsed.addition_type})`
      );
    },
  },

  transition_session_stage: {
    name: 'transition_session_stage',
    description:
      'Advance the active study session through the 6-stage lifecycle (Setup -> WarmUp -> CoreWork <-> MasteryGate -> NewsIntake -> WrapUp), persist to SQLite, and emit stage.changed live to the UI.',
    inputSchema: TransitionSessionStageSchema,
    async handler(args, ctx) {
      const parsed = TransitionSessionStageSchema.parse(args);
      const liveSession = ctx.runtime.store.sessions.getSession(ctx.session.id);
      if (!liveSession) {
        throw new McpToolError('ERR_SESSION_NOT_FOUND', `Session ${ctx.session.id} not found.`);
      }
      if (liveSession.status === 'Completed' || liveSession.status === 'Abandoned') {
        throw new McpToolError(
          'ERR_SESSION_ENDED',
          `Session ${ctx.session.id} is already '${liveSession.status}' and cannot change stages.`
        );
      }

      const previousStage = liveSession.stage;
      if (!isValidStageTransition(previousStage, parsed.next_stage)) {
        const allowed = ALLOWED_STAGE_TRANSITIONS[previousStage];
        throw new McpToolError(
          'ERR_INVALID_STAGE_TRANSITION',
          `Invalid session stage transition from '${previousStage}' to '${parsed.next_stage}'. Allowed next stages: ${allowed.length > 0 ? allowed.join(', ') : 'none'}.`
        );
      }

      const updated =
        previousStage === parsed.next_stage
          ? liveSession
          : (ctx.runtime.store.sessions.updateSession(ctx.session.id, {
              stage: parsed.next_stage,
            }) ?? liveSession);

      await ctx.emitEventSafe({
        type: 'stage.changed',
        stage: updated.stage,
      });

      const reasonSuffix = parsed.reason?.trim() ? ` (${parsed.reason.trim()})` : '';
      return jsonOutput(
        {
          previousStage,
          stage: updated.stage,
          allowedNextStages: ALLOWED_STAGE_TRANSITIONS[updated.stage],
        },
        `Transitioned session stage ${previousStage} -> ${updated.stage}${reasonSuffix}`
      );
    },
  },

  finalize_session_wrapup: {
    name: 'finalize_session_wrapup',
    description:
      'Persist session wrap-up summary, log unfinished items to catchup_items, transition session to WrapUp/Completed, export Markdown note, and emit stage.changed.',
    inputSchema: FinalizeSessionWrapUpSchema,
    async handler(args, ctx) {
      const parsed = FinalizeSessionWrapUpSchema.parse(args);

      for (const conceptId of parsed.completed_concept_ids) {
        const concept = ctx.runtime.store.concepts.getConcept(conceptId);
        if (!concept) {
          throw new McpToolError('ERR_CONCEPT_NOT_FOUND', `Concept ${conceptId} not found.`);
        }
        if (concept.courseId !== ctx.session.courseId) {
          throw new McpToolError(
            'ERR_CROSS_COURSE_DENIED',
            `Concept ${conceptId} belongs to a different course.`
          );
        }
      }

      ctx.runtime.store.sessions.finalizeWrapUp(ctx.session.id, {
        summaryMd: parsed.summary_md,
        completedConceptIds: parsed.completed_concept_ids,
        unfinishedItems: parsed.unfinished_items?.map((item) => ({
          kind: item.kind,
          description: item.description,
          estMinutes: item.est_minutes,
        })),
        nextRecommendedSession: parsed.next_recommended_session,
      });

      const markdownExportPath = ctx.runtime.store.exporter.exportSessionNote(ctx.session.id);
      const updatedSession = ctx.runtime.store.sessions.getSession(ctx.session.id)!;

      await ctx.emitEventSafe({ type: 'stage.changed', stage: 'WrapUp' });

      return jsonOutput(
        {
          session: updatedSession,
          markdownExportPath,
        },
        `Finalized session wrap-up and exported ${path.basename(markdownExportPath)}`
      );
    },
  },
};

const TOOL_NAME_SET = new Set<string>(ARISTOTLE_TOOL_NAMES);

function isAristotleToolName(name: string): name is AristotleToolName {
  return TOOL_NAME_SET.has(name);
}

/**
 * Unified tool dispatcher used by both the live MCP server transport and `invokeToolForTest`.
 * Guarantees live SQLite permission re-hydration, strict Zod validation, cross-course
 * isolation, and complete `mcp_audit_log` coverage for BOTH allowed and denied calls.
 */
export async function executeToolCall(
  runtime: ToolExecutionRuntime,
  toolName: string,
  rawArgs: unknown
): Promise<ToolResponse> {
  const argsObj = asPlainObject(rawArgs);
  const session = runtime.store.sessions.getSession(runtime.sessionId);
  if (!session) {
    return errorResponse(
      'ERR_SESSION_NOT_FOUND',
      `Study session ${runtime.sessionId} not found.`
    );
  }

  const audit = (allowed: boolean, resultSummary: string, errorCode: string | null) => {
    runtime.store.sessions.logMcpAudit({
      sessionId: session.id,
      toolName,
      mode: session.mode,
      allowed,
      args: argsObj,
      resultSummary,
      errorCode,
    });
  };

  if (!isAristotleToolName(toolName)) {
    const msg = `Unknown MCP tool '${toolName}'.`;
    audit(false, msg, 'ERR_UNKNOWN_TOOL');
    return errorResponse('ERR_UNKNOWN_TOOL', msg);
  }

  const liveState = resolveLivePermissionContext(runtime.store, session.id);
  if (!liveState) {
    return errorResponse('ERR_SESSION_NOT_FOUND', `Study session ${session.id} not found.`);
  }

  const perm = checkToolPermission(liveState.permissionContext, toolName, argsObj);
  if (!perm.allowed) {
    audit(false, perm.message, perm.code);
    return errorResponse(perm.code, perm.message);
  }

  const definition = TOOL_DEFINITIONS[toolName];
  const parsedResult = definition.inputSchema.safeParse(argsObj);
  if (!parsedResult.success) {
    const msg = parsedResult.error.issues
      .map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`)
      .join('; ');
    audit(false, msg, 'ERR_INVALID_ARGS');
    return errorResponse('ERR_INVALID_ARGS', msg);
  }

  const emitEventSafe = async (event: WsServerFrame): Promise<void> => {
    try {
      await runtime.internalClient.emitEvent(session.id, event);
    } catch (err) {
      // Event delivery failures are logged to stderr (never stdout) and must not roll back DB writes
      process.stderr.write(
        `[aristotle-mcp] Failed to emit internal event '${event.type}': ${
          err instanceof Error ? err.message : String(err)
        }\n`
      );
    }
  };

  try {
    const output = await definition.handler(parsedResult.data, {
      runtime,
      session,
      permissionContext: liveState.permissionContext,
      examId: liveState.examId,
      attemptId: liveState.attemptId,
      emitEventSafe,
    });

    audit(true, output.auditSummary, null);
    return {
      isError: false,
      text: output.text,
      content: output.content,
      structured: output.structured,
    };
  } catch (err) {
    const { code, message } = extractErrorCode(err);
    audit(false, message, code);
    return errorResponse(code, message);
  }
}
