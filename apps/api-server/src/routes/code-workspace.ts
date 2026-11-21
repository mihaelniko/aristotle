import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  LANGUAGE_SPECS,
  MAX_WALL_TIMEOUT_SEC,
  MIN_WALL_TIMEOUT_SEC,
  checkLanguageToolchains,
  getStarterTemplate,
  runInSandbox,
  sanitizeFilename,
  type StarterTemplate,
} from '@aristotle/code-sandbox';
import { nowIso, type DomainStore } from '@aristotle/domain-store';
import {
  CODE_LANGUAGES,
  CodeLanguageSchema,
  type CodeLanguage,
} from '@aristotle/shared';
import { HttpError, parseBody } from '../http-utils.js';

export interface CodeWorkspaceRouteDeps {
  store: DomainStore;
}

const SaveCodeWorkspaceBodySchema = z.object({
  language: CodeLanguageSchema,
  filename: z.string().min(1).max(120),
  sourceCode: z.string().max(200_000),
  stdinText: z.string().max(65_536).optional().default(''),
  assignmentId: z.string().nullable().optional(),
});

const RunCodeWorkspaceBodySchema = z.object({
  language: CodeLanguageSchema.optional(),
  filename: z.string().min(1).max(120).optional(),
  sourceCode: z.string().max(200_000).optional(),
  stdinText: z.string().max(65_536).optional(),
  wallTimeoutSec: z
    .number()
    .int()
    .min(MIN_WALL_TIMEOUT_SEC)
    .max(MAX_WALL_TIMEOUT_SEC)
    .optional(),
  assignmentId: z.string().nullable().optional(),
});

interface StarterTemplateWithLabel extends StarterTemplate {
  displayName: string;
}

function buildTemplatesMap(): Record<CodeLanguage, StarterTemplateWithLabel> {
  const templates = {} as Record<CodeLanguage, StarterTemplateWithLabel>;
  for (const lang of CODE_LANGUAGES) {
    const starter = getStarterTemplate(lang);
    templates[lang] = {
      ...starter,
      displayName: LANGUAGE_SPECS[lang].displayName,
    };
  }
  return templates;
}

function validateAssignmentForCourse(
  store: DomainStore,
  courseId: string,
  assignmentId: string | null | undefined
): void {
  if (!assignmentId) return;
  const assignment = store.academic.getAssignment(assignmentId);
  if (!assignment) {
    throw new HttpError(
      404,
      'ERR_ASSIGNMENT_NOT_FOUND',
      `Assignment '${assignmentId}' not found.`
    );
  }
  if (assignment.courseId !== courseId) {
    throw new HttpError(
      403,
      'ERR_CROSS_COURSE_DENIED',
      `Assignment '${assignmentId}' does not belong to course '${courseId}'.`
    );
  }
}

export async function registerCodeWorkspaceRoutes(
  app: FastifyInstance,
  deps: CodeWorkspaceRouteDeps
): Promise<void> {
  app.get<{ Params: { id: string } }>(
    '/api/v1/sessions/:id/code',
    async (request) => {
      const session = deps.store.sessions.getSession(request.params.id);
      if (!session) {
        throw new HttpError(
          404,
          'ERR_SESSION_NOT_FOUND',
          `Session '${request.params.id}' not found.`
        );
      }

      const [existing, toolchains] = await Promise.all([
        Promise.resolve(deps.store.sessions.getCodeWorkspace(session.id)),
        checkLanguageToolchains(),
      ]);
      const templates = buildTemplatesMap();

      if (existing) {
        return {
          ...existing,
          persisted: true,
          templates,
          toolchains,
        };
      }

      const course = deps.store.academic.getCourse(session.courseId);
      const defaultLanguage: CodeLanguage = course?.defaultCodeLanguage ?? 'python';
      const starter = getStarterTemplate(defaultLanguage);

      return {
        id: null,
        sessionId: session.id,
        courseId: session.courseId,
        assignmentId: session.linkedAssignmentId,
        language: starter.language,
        filename: starter.filename,
        sourceCode: starter.sourceCode,
        stdinText: '',
        lastRun: null,
        updatedAt: null,
        persisted: false,
        templates,
        toolchains,
      };
    }
  );

  app.put<{ Params: { id: string } }>(
    '/api/v1/sessions/:id/code',
    async (request) => {
      const session = deps.store.sessions.getSession(request.params.id);
      if (!session) {
        throw new HttpError(
          404,
          'ERR_SESSION_NOT_FOUND',
          `Session '${request.params.id}' not found.`
        );
      }

      const body = parseBody(SaveCodeWorkspaceBodySchema, request.body);
      const safeFilename = sanitizeFilename(body.language, body.filename);
      const assignmentId =
        body.assignmentId !== undefined ? body.assignmentId : session.linkedAssignmentId;
      validateAssignmentForCourse(deps.store, session.courseId, assignmentId);

      const saved = deps.store.sessions.upsertCodeWorkspace({
        sessionId: session.id,
        courseId: session.courseId,
        assignmentId,
        language: body.language,
        filename: safeFilename,
        sourceCode: body.sourceCode,
        stdinText: body.stdinText,
      });

      return saved;
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/sessions/:id/code/run',
    async (request) => {
      const session = deps.store.sessions.getSession(request.params.id);
      if (!session) {
        throw new HttpError(
          404,
          'ERR_SESSION_NOT_FOUND',
          `Session '${request.params.id}' not found.`
        );
      }

      const body = parseBody(RunCodeWorkspaceBodySchema, request.body ?? {});
      const existing = deps.store.sessions.getCodeWorkspace(session.id);

      if (body.sourceCode === undefined && !existing) {
        throw new HttpError(
          400,
          'ERR_NO_CODE_WORKSPACE',
          'No source code provided and no saved code workspace exists for this session.'
        );
      }

      const course = deps.store.academic.getCourse(session.courseId);
      const language: CodeLanguage =
        body.language ?? existing?.language ?? course?.defaultCodeLanguage ?? 'python';
      const sourceCode = body.sourceCode ?? existing!.sourceCode;
      const rawFilename =
        body.filename ?? existing?.filename ?? getStarterTemplate(language).filename;
      const safeFilename = sanitizeFilename(language, rawFilename);
      const stdinText = body.stdinText ?? existing?.stdinText ?? '';
      const assignmentId =
        body.assignmentId !== undefined
          ? body.assignmentId
          : (existing?.assignmentId ?? session.linkedAssignmentId);
      validateAssignmentForCourse(deps.store, session.courseId, assignmentId);

      // Persist the latest buffer before running inside the sandbox
      deps.store.sessions.upsertCodeWorkspace({
        sessionId: session.id,
        courseId: session.courseId,
        assignmentId,
        language,
        filename: safeFilename,
        sourceCode,
        stdinText,
      });

      const result = await runInSandbox({
        language,
        filename: safeFilename,
        sourceCode,
        stdinText,
        wallTimeoutSec: body.wallTimeoutSec,
      });

      // Update ONLY last_run_json + updated_at so concurrent PUT /code edits are never clobbered
      const updatedWorkspace =
        deps.store.sessions.updateCodeWorkspaceLastRun(
          session.id,
          result as unknown as Record<string, unknown>
        ) ??
        deps.store.sessions.upsertCodeWorkspace({
          sessionId: session.id,
          courseId: session.courseId,
          assignmentId,
          language,
          filename: safeFilename,
          sourceCode,
          stdinText,
          lastRun: result as unknown as Record<string, unknown>,
        });

      if (session.status === 'Active') {
        deps.store.sessions.recordFocusHeartbeat(session.id, nowIso(), true);
      }

      return {
        workspace: updatedWorkspace,
        result,
      };
    }
  );
}
