import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { resolveExamFormulaSheetAssetId, type DomainStore } from '@aristotle/domain-store';
import {
  EnergyLevelSchema,
  ErrorRootCauseSchema,
  ExamAttemptModeSchema,
  ExamAttemptProvenanceSchema,
  SyntheticExamDifficultySchema,
} from '@aristotle/shared';
import { HttpError, parseBody, parseQuery } from '../http-utils.js';
import type { SessionOrchestrator } from '../session-orchestrator.js';

export interface ExamRouteDeps {
  store: DomainStore;
  orchestrator: SessionOrchestrator;
}

const ListExamsQuerySchema = z.object({
  courseId: z.string().min(1).optional(),
  nowIso: z.string().min(10).optional(),
});

const BlueprintQuerySchema = z.object({
  nowIso: z.string().min(10).optional(),
});

const MapExamQuestionsBodySchema = z.object({
  sourceAssetId: z.string().min(1).nullable().optional(),
  mappings: z
    .array(
      z.object({
        id: z.string().min(1).optional(),
        sourceAssetId: z.string().min(1).nullable().optional(),
        questionRef: z.string().min(1),
        conceptId: z.string().min(1),
        points: z.number().positive(),
        questionFormat: z.string().min(1).optional(),
        notes: z.string().optional(),
      })
    )
    .min(1),
});

const GenerateSyntheticExamBodySchema = z.object({
  title: z.string().min(1).optional(),
  scope: z.enum(['FullExam', 'WeakSpotMiniMock']).optional(),
  difficulty: SyntheticExamDifficultySchema.optional(),
  durationMinutes: z.number().int().min(10).max(300).optional(),
  questionCount: z.number().int().min(1).max(12).optional(),
  sourceLectureIds: z.array(z.string().min(1)).optional(),
  questions: z
    .array(
      z.object({
        ref: z.string().min(1),
        prompt_md: z.string().min(1),
        points: z.number().positive(),
        format: z.string().min(1).optional(),
        concept_ids: z.array(z.string().min(1)),
        source_citations: z.array(z.string().min(1)),
        rubric_md: z.string().min(1),
      })
    )
    .min(1)
    .optional(),
});

const StartExamAttemptBodySchema = z.object({
  provenance: ExamAttemptProvenanceSchema,
  mode: ExamAttemptModeSchema,
  sourceAssetId: z.string().min(1).nullable().optional(),
  syntheticPaperId: z.string().min(1).nullable().optional(),
  durationLimitSec: z.number().int().positive().optional(),
  launchSession: z.boolean().optional(),
  energyLevel: EnergyLevelSchema.optional(),
});

const CheckpointAnswersBodySchema = z.object({
  answers: z.record(z.string(), z.unknown()).optional(),
  timeSpentSec: z.number().int().min(0).optional(),
});

const SubmitAttemptBodySchema = z.object({
  answers: z.record(z.string(), z.unknown()).optional(),
  timeSpentSec: z.number().int().min(0).optional(),
});

const PostmortemBodySchema = z.object({
  scoreObtained: z.number().min(0),
  scoreMax: z.number().positive(),
  gradedItems: z.array(
    z.object({
      questionRef: z.string().min(1),
      pointsAwarded: z.number().min(0),
      pointsPossible: z.number().positive(),
      feedbackMd: z.string(),
    })
  ),
  errorTags: z.array(
    z.object({
      questionRef: z.string().min(1),
      conceptId: z.string().min(1).optional(),
      rootCause: ErrorRootCauseSchema,
      note: z.string(),
    })
  ),
});

const GenerateCheatSheetBodySchema = z.object({
  nowIso: z
    .string()
    .min(10)
    .refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid ISO timestamp')
    .optional(),
});

export async function registerExamRoutes(
  app: FastifyInstance,
  deps: ExamRouteDeps
): Promise<void> {
  // 1. Exam Hub summary list across active courses (or filtered by ?courseId=...)
  app.get('/api/v1/exams', async (request) => {
    const query = parseQuery(ListExamsQuerySchema, request.query);
    return deps.store.exams.listAllExamsWithSummary(query.courseId, query.nowIso);
  });

  // 2. Full Exam Blueprint Detail
  app.get<{ Params: { id: string } }>('/api/v1/exams/:id/blueprint', async (request) => {
    const query = parseQuery(BlueprintQuerySchema, request.query);
    const detail = deps.store.exams.getExamBlueprintDetail(request.params.id, query.nowIso);
    if (!detail) {
      throw new HttpError(404, 'ERR_EXAM_NOT_FOUND', `Exam '${request.params.id}' not found.`);
    }
    return detail;
  });

  // 3. Past-Exam Question Mapping & Yield Weight Recompute
  app.post<{ Params: { id: string } }>(
    '/api/v1/exams/:id/question-mappings',
    async (request) => {
      const body = parseBody(MapExamQuestionsBodySchema, request.body);
      return deps.store.exams.mapQuestionsAndRecomputeYield(request.params.id, body);
    }
  );

  // 4. Synthetic Exam Paper Generator (strictly server-enforced provenance = 'Synthetic')
  app.post<{ Params: { id: string } }>(
    '/api/v1/exams/:id/synthetic',
    async (request, reply) => {
      const body = parseBody(GenerateSyntheticExamBodySchema, request.body ?? {});
      const paper = deps.store.exams.generateSyntheticExamPaper(request.params.id, body);
      return reply.code(201).send(paper);
    }
  );

  // 5. List attempts for an exam
  app.get<{ Params: { id: string } }>('/api/v1/exams/:id/attempts', async (request) => {
    return deps.store.exams.listEnrichedAttempts(request.params.id);
  });

  // 6. Start a TimedSimulation or CoachedWalkthrough attempt (+ optional linked StudySession)
  app.post<{ Params: { id: string } }>(
    '/api/v1/exams/:id/attempts',
    async (request, reply) => {
      const body = parseBody(StartExamAttemptBodySchema, request.body);
      const exam = deps.store.academic.getExam(request.params.id);
      if (!exam) {
        throw new HttpError(404, 'ERR_EXAM_NOT_FOUND', `Exam '${request.params.id}' not found.`);
      }

      const attempt = deps.store.exams.startExamAttempt(exam.id, {
        provenance: body.provenance,
        mode: body.mode,
        sourceAssetId: body.sourceAssetId ?? null,
        syntheticPaperId: body.syntheticPaperId ?? null,
        durationLimitSec: body.durationLimitSec,
      });

      const shouldLaunchSession = body.launchSession !== false;
      if (!shouldLaunchSession) {
        return reply.code(201).send({ attempt, session: null });
      }

      const sessionMode =
        body.mode === 'TimedSimulation' ? 'ExamPrepTimedSimulation' : 'ExamPrepCoached';

      const resolvedFormulaSheetAssetId = resolveExamFormulaSheetAssetId(deps.store, exam);

      // ClosedBook safety: NEVER attach slides/notes/source assets as activeAssetId during ClosedBook TimedSimulation!
      let activeAssetId: string | null = null;
      if (body.mode === 'CoachedWalkthrough') {
        activeAssetId = attempt.sourceAssetId ?? resolvedFormulaSheetAssetId;
      } else if (exam.allowedAids === 'FormulaSheet') {
        activeAssetId = resolvedFormulaSheetAssetId;
      } else if (exam.allowedAids === 'OpenBook' || exam.allowedAids === 'Laptop') {
        activeAssetId = attempt.sourceAssetId ?? resolvedFormulaSheetAssetId;
      }

      let session;
      try {
        session = await deps.orchestrator.startSession({
          courseId: exam.courseId,
          mode: sessionMode,
          energyLevel: body.energyLevel,
          targetDurationMin: Math.max(5, Math.round(attempt.durationLimitSec / 60)),
          linkedExamId: exam.id,
          linkedAttemptId: attempt.id,
          activeAssetId,
        });
      } catch (err) {
        deps.store.academic.deleteExamAttempt(attempt.id, true);
        throw err;
      }

      const linkedAttempt =
        deps.store.academic.updateExamAttempt(attempt.id, { sessionId: session.id }) ?? attempt;

      return reply.code(201).send({ attempt: linkedAttempt, session });
    }
  );

  // 7. Get single attempt + exam + syntheticPaper / sourceAsset
  app.get<{ Params: { attemptId: string } }>(
    '/api/v1/exam-attempts/:attemptId',
    async (request) => {
      const attempt = deps.store.academic.getExamAttempt(request.params.attemptId);
      if (!attempt) {
        throw new HttpError(
          404,
          'ERR_ATTEMPT_NOT_FOUND',
          `Exam attempt '${request.params.attemptId}' not found.`
        );
      }
      const rawExam = deps.store.academic.getExam(attempt.examId);
      const exam = rawExam
        ? {
            ...rawExam,
            formulaSheetAssetId: resolveExamFormulaSheetAssetId(deps.store, rawExam),
          }
        : null;
      const rawSyntheticPaper = attempt.syntheticPaperId
        ? deps.store.academic.getSyntheticExamPaper(attempt.syntheticPaperId)
        : null;
      const syntheticPaper = rawSyntheticPaper
        ? {
            ...rawSyntheticPaper,
            sourceLectures: rawSyntheticPaper.sourceLectureIds
              .map((lid) => deps.store.academic.getLecture(lid))
              .filter((lec): lec is NonNullable<typeof lec> => lec !== null)
              .map((lec) => ({
                id: lec.id,
                weekNumber: lec.weekNumber,
                title: lec.title,
              })),
          }
        : null;
      const sourceAsset = attempt.sourceAssetId
        ? deps.store.academic.getMaterialAsset(attempt.sourceAssetId)
        : null;

      return {
        attempt,
        exam,
        syntheticPaper,
        sourceAsset,
      };
    }
  );

  // 8. Checkpoint in-progress answers & elapsed time
  app.patch<{ Params: { attemptId: string } }>(
    '/api/v1/exam-attempts/:attemptId/answers',
    async (request) => {
      const body = parseBody(CheckpointAnswersBodySchema, request.body ?? {});
      const attempt = deps.store.exams.checkpointExamAttemptAnswers(request.params.attemptId, body);
      return { attempt };
    }
  );

  // 9. Submit attempt atomically & broadcast exam.submitted over WebSocket
  app.post<{ Params: { attemptId: string } }>(
    '/api/v1/exam-attempts/:attemptId/submit',
    async (request) => {
      const body = parseBody(SubmitAttemptBodySchema, request.body ?? {});
      const result = deps.store.exams.submitExamAttempt(request.params.attemptId, body);

      if (result.attempt.sessionId && !result.alreadySubmitted) {
        deps.orchestrator.broadcast(result.attempt.sessionId, {
          type: 'exam.submitted',
          attemptId: result.attempt.id,
          unlockedGrading: true,
        });
      }

      return {
        attempt: result.attempt,
        unlockedGrading: true,
        alreadySubmitted: result.alreadySubmitted,
      };
    }
  );

  // 10. Record structured Error Post-Mortem & broadcast concept.updated for downgraded concepts
  app.post<{ Params: { attemptId: string } }>(
    '/api/v1/exam-attempts/:attemptId/postmortem',
    async (request) => {
      const body = parseBody(PostmortemBodySchema, request.body);
      const result = deps.store.exams.recordExamPostmortem(request.params.attemptId, body);

      if (result.attempt.sessionId && result.downgradedConcepts.length > 0) {
        for (const concept of result.downgradedConcepts) {
          deps.orchestrator.broadcast(result.attempt.sessionId, {
            type: 'concept.updated',
            concept,
          });
        }
      }

      return result;
    }
  );

  // 11. Generate deterministic printable Pre-Exam Cheat Sheet Markdown export
  app.post<{ Params: { id: string } }>(
    '/api/v1/exams/:id/cheatsheet',
    async (request) => {
      const body = parseBody(GenerateCheatSheetBodySchema, request.body ?? {});
      return deps.store.cheatsheets.generateExamCheatSheet(request.params.id, {
        nowIso: body.nowIso,
      });
    }
  );
}
