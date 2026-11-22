import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  computeConceptRetrievability,
  computeExamReadinessForExam,
  evaluateTueGrading,
  nowIso,
  type ConceptNode,
  type DomainStore,
  type MaterialAsset,
  type RecordedGrade,
} from '@aristotle/domain-store';
import {
  AllowedAidsSchema,
  AssetKindSchema,
  AssignmentPlatformSchema,
  AssignmentStatusSchema,
  CodeLanguageSchema,
  CourseArchetypeSchema,
  DblStatusSchema,
  ExamFormatTagSchema,
  ExamKindSchema,
  ExamStatusSchema,
  GradingRulesSchema,
  LectureStatusSchema,
  QuartileStatusSchema,
  type AssetKind,
} from '@aristotle/shared';
import { HttpError, parseBody, parseQuery } from '../http-utils.js';
import type { CropRect, PdfService } from '../services/pdf-service.js';
import type { StoredFileMeta, VaultService } from '../services/vault-service.js';

export interface AcademicRouteDeps {
  store: DomainStore;
  pdfService: PdfService;
  vaultService: VaultService;
}

const ExamReadinessQuerySchema = z.object({
  nowIso: z
    .string()
    .min(10)
    .refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid ISO timestamp')
    .optional(),
});

const CreateQuartileBodySchema = z
  .object({
    academicYearId: z.string().min(1).optional(),
    academicYearLabel: z.string().min(1).optional(),
    number: z.number().int().min(1).max(4),
    startDate: z.string().min(8),
    endDate: z.string().min(8),
    examStartDate: z.string().min(8),
    examEndDate: z.string().min(8),
    resitStartDate: z.string().nullable().optional(),
    resitEndDate: z.string().nullable().optional(),
    status: QuartileStatusSchema.optional(),
  })
  .refine((v) => Boolean(v.academicYearId || v.academicYearLabel), {
    message: 'Either academicYearId or academicYearLabel is required.',
  });

const UpdateQuartileBodySchema = z.object({
  number: z.number().int().min(1).max(4).optional(),
  startDate: z.string().min(8).optional(),
  endDate: z.string().min(8).optional(),
  examStartDate: z.string().min(8).optional(),
  examEndDate: z.string().min(8).optional(),
  resitStartDate: z.string().nullable().optional(),
  resitEndDate: z.string().nullable().optional(),
  status: QuartileStatusSchema.optional(),
});

const ListQuartilesQuerySchema = z.object({
  academicYearId: z.string().min(1).optional(),
});

const ListCoursesQuerySchema = z.object({
  quartileId: z.string().min(1).optional(),
  includeArchived: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .optional()
    .transform((v) => v === true || v === 'true' || v === '1'),
});

const CreateCourseBodySchema = z.object({
  quartileId: z.string().min(1),
  code: z.string().min(1),
  name: z.string().min(1),
  ects: z.number().positive().optional(),
  archetype: CourseArchetypeSchema,
  colorHex: z.string().min(4).optional(),
  targetGrade: z.number().min(1).max(10).optional(),
  gradingRules: GradingRulesSchema.optional(),
  defaultCodeLanguage: CodeLanguageSchema.optional(),
  notificationsMuted: z.boolean().optional(),
  archived: z.boolean().optional(),
});

const UpdateCourseBodySchema = z.object({
  quartileId: z.string().min(1).optional(),
  code: z.string().min(1).optional(),
  name: z.string().min(1).optional(),
  ects: z.number().positive().optional(),
  archetype: CourseArchetypeSchema.optional(),
  colorHex: z.string().min(4).optional(),
  targetGrade: z.number().min(1).max(10).optional(),
  gradingRules: GradingRulesSchema.optional(),
  defaultCodeLanguage: CodeLanguageSchema.optional(),
  notificationsMuted: z.boolean().optional(),
  archived: z.boolean().optional(),
});

const CreateLectureBodySchema = z.object({
  weekNumber: z.number().int().min(1).max(12),
  title: z.string().min(1),
  scheduledAt: z.string().nullable().optional(),
  status: LectureStatusSchema.optional(),
  slideStartPage: z.number().int().min(1).nullable().optional(),
  slideEndPage: z.number().int().min(1).nullable().optional(),
  notes: z.string().optional(),
  externalUid: z.string().nullable().optional(),
  manualOverride: z.boolean().optional(),
});

const UpdateLectureBodySchema = z.object({
  weekNumber: z.number().int().min(1).max(12).optional(),
  title: z.string().min(1).optional(),
  scheduledAt: z.string().nullable().optional(),
  status: LectureStatusSchema.optional(),
  slideStartPage: z.number().int().min(1).nullable().optional(),
  slideEndPage: z.number().int().min(1).nullable().optional(),
  notes: z.string().optional(),
  externalUid: z.string().nullable().optional(),
  manualOverride: z.boolean().optional(),
});

const CreateAssignmentBodySchema = z.object({
  title: z.string().min(1),
  dueAt: z.string().nullable().optional(),
  weightPct: z.number().min(0).max(100).optional(),
  platform: AssignmentPlatformSchema.optional(),
  status: AssignmentStatusSchema.optional(),
  notes: z.string().optional(),
  conceptIds: z.array(z.string().min(1)).optional(),
  externalUid: z.string().nullable().optional(),
  manualOverride: z.boolean().optional(),
});

const UpdateAssignmentBodySchema = z.object({
  title: z.string().min(1).optional(),
  dueAt: z.string().nullable().optional(),
  weightPct: z.number().min(0).max(100).optional(),
  platform: AssignmentPlatformSchema.optional(),
  status: AssignmentStatusSchema.optional(),
  notes: z.string().optional(),
  conceptIds: z.array(z.string().min(1)).optional(),
  externalUid: z.string().nullable().optional(),
  manualOverride: z.boolean().optional(),
});

const CreateDblMilestoneBodySchema = z.object({
  title: z.string().min(1),
  dueAt: z.string().nullable().optional(),
  ownedDeliverables: z.array(z.string()).optional(),
  teamBlockers: z.array(z.string()).optional(),
  status: DblStatusSchema.optional(),
  meetingPrepNotes: z.string().optional(),
});

const UpdateDblMilestoneBodySchema = z.object({
  title: z.string().min(1).optional(),
  dueAt: z.string().nullable().optional(),
  ownedDeliverables: z.array(z.string()).optional(),
  teamBlockers: z.array(z.string()).optional(),
  status: DblStatusSchema.optional(),
  meetingPrepNotes: z.string().optional(),
});

const ExamBlueprintSchema = z.object({
  sections: z.array(z.record(z.string(), z.unknown())),
  pointTotal: z.number().positive(),
  notes: z.string(),
});

const CreateExamBodySchema = z.object({
  kind: ExamKindSchema,
  title: z.string().min(1),
  examAt: z.string().min(8),
  durationMinutes: z.number().int().positive().optional(),
  allowedAids: AllowedAidsSchema.optional(),
  formatTags: z.array(ExamFormatTagSchema).optional(),
  passThreshold: z.number().min(1).max(10).nullable().optional(),
  rampUpLeadDays: z.number().int().min(1).optional(),
  formulaSheetAssetId: z.string().nullable().optional(),
  blueprint: ExamBlueprintSchema.optional(),
  status: ExamStatusSchema.optional(),
  recordedGrade: z.number().min(1).max(10).nullable().optional(),
  lectureIds: z.array(z.string().min(1)).optional(),
  conceptIds: z.array(z.string().min(1)).optional(),
  externalUid: z.string().nullable().optional(),
  manualOverride: z.boolean().optional(),
});

const UpdateExamBodySchema = z.object({
  kind: ExamKindSchema.optional(),
  title: z.string().min(1).optional(),
  examAt: z.string().min(8).optional(),
  durationMinutes: z.number().int().positive().optional(),
  allowedAids: AllowedAidsSchema.optional(),
  formatTags: z.array(ExamFormatTagSchema).optional(),
  passThreshold: z.number().min(1).max(10).nullable().optional(),
  rampUpLeadDays: z.number().int().min(1).optional(),
  formulaSheetAssetId: z.string().nullable().optional(),
  blueprint: ExamBlueprintSchema.optional(),
  status: ExamStatusSchema.optional(),
  recordedGrade: z.number().min(1).max(10).nullable().optional(),
  lectureIds: z.array(z.string().min(1)).optional(),
  conceptIds: z.array(z.string().min(1)).optional(),
  externalUid: z.string().nullable().optional(),
  manualOverride: z.boolean().optional(),
});

const ListAssetsQuerySchema = z.object({
  lectureId: z.string().min(1).optional(),
  examId: z.string().min(1).optional(),
  kind: AssetKindSchema.optional(),
});

const PageRenderQuerySchema = z.object({
  dpi: z.coerce.number().int().min(72).max(300).optional(),
  x: z.coerce.number().int().min(0).optional(),
  y: z.coerce.number().int().min(0).optional(),
  w: z.coerce.number().int().positive().optional(),
  h: z.coerce.number().int().positive().optional(),
});

const CreateConceptBodySchema = z
  .object({
    lectureId: z.string().min(1).nullable().optional(),
    title: z.string().trim().min(1),
    summary: z.string().optional(),
    sourceAssetId: z.string().min(1).nullable().optional(),
    sourcePageStart: z.number().int().min(1).nullable().optional(),
    sourcePageEnd: z.number().int().min(1).nullable().optional(),
    examYieldWeight: z.number().min(0).optional(),
    sortOrder: z.number().int().optional(),
    prerequisiteIds: z.array(z.string().min(1)).optional(),
  })
  .refine(
    (v) =>
      v.sourcePageStart == null ||
      v.sourcePageEnd == null ||
      v.sourcePageEnd >= v.sourcePageStart,
    { message: 'sourcePageEnd must be greater than or equal to sourcePageStart.' }
  );

const UpdateConceptBaseSchema = z.object({
  lectureId: z.string().min(1).nullable().optional(),
  title: z.string().trim().min(1).optional(),
  summary: z.string().optional(),
  sourceAssetId: z.string().min(1).nullable().optional(),
  sourcePageStart: z.number().int().min(1).nullable().optional(),
  sourcePageEnd: z.number().int().min(1).nullable().optional(),
  examYieldWeight: z.number().min(0).optional(),
  sortOrder: z.number().int().optional(),
});

const UpdateConceptBodySchema = UpdateConceptBaseSchema.refine(
  (v) =>
    v.sourcePageStart == null ||
    v.sourcePageEnd == null ||
    v.sourcePageEnd >= v.sourcePageStart,
  { message: 'sourcePageEnd must be greater than or equal to sourcePageStart.' }
);

const CoursePatchConceptBodySchema = UpdateConceptBaseSchema.extend({
  conceptId: z.string().min(1),
}).refine(
  (v) =>
    v.sourcePageStart == null ||
    v.sourcePageEnd == null ||
    v.sourcePageEnd >= v.sourcePageStart,
  { message: 'sourcePageEnd must be greater than or equal to sourcePageStart.' }
);

const ConceptEdgeBodySchema = z.object({
  prerequisiteId: z.string().min(1),
  dependentId: z.string().min(1),
});

function assertNoManualMasteryMutation(rawBody: unknown): void {
  if (rawBody && typeof rawBody === 'object') {
    const record = rawBody as Record<string, unknown>;
    if ('masteryState' in record || 'mastery_state' in record) {
      throw new HttpError(
        400,
        'ERR_MASTERY_REQUIRES_CHECK',
        'Mastery state can only be updated through a verified mastery check, never manually.'
      );
    }
  }
}

function inferAssetKind(filename: string, fallback: AssetKind = 'Slides'): AssetKind {
  const ext = path.extname(filename).toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) {
    return 'Screenshot';
  }
  if (['.py', '.java', '.c', '.cpp', '.h', '.sql', '.ts', '.js'].includes(ext)) {
    return 'CodeStarter';
  }
  return fallback;
}

function isPdfFile(meta: StoredFileMeta): boolean {
  return (
    meta.mimeType === 'application/pdf' ||
    path.extname(meta.originalFilename).toLowerCase() === '.pdf'
  );
}

function isZipUpload(filename: string, mimeType: string): boolean {
  return (
    mimeType === 'application/zip' ||
    mimeType === 'application/x-zip-compressed' ||
    path.extname(filename).toLowerCase() === '.zip'
  );
}

function buildExcerpt(text: string, maxChars = 180): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxChars) {
    return normalized;
  }
  return `${normalized.slice(0, maxChars - 3).trimEnd()}...`;
}

export async function registerAcademicRoutes(
  app: FastifyInstance,
  deps: AcademicRouteDeps
): Promise<void> {
  // ── Quartiles ──────────────────────────────────────────────────────────────
  app.get('/api/v1/quartiles', async (request) => {
    const query = parseQuery(ListQuartilesQuerySchema, request.query);
    return deps.store.academic.listQuartiles(query.academicYearId);
  });

  app.post('/api/v1/quartiles', async (request, reply) => {
    const body = parseBody(CreateQuartileBodySchema, request.body);
    let academicYearId = body.academicYearId;
    if (!academicYearId && body.academicYearLabel) {
      const year = deps.store.academic.getOrCreateAcademicYear(body.academicYearLabel);
      academicYearId = year.id;
    }
    const created = deps.store.academic.createQuartile({
      academicYearId: academicYearId!,
      number: body.number,
      startDate: body.startDate,
      endDate: body.endDate,
      examStartDate: body.examStartDate,
      examEndDate: body.examEndDate,
      resitStartDate: body.resitStartDate ?? null,
      resitEndDate: body.resitEndDate ?? null,
      status: body.status,
    });
    return reply.code(201).send(created);
  });

  app.patch<{ Params: { id: string } }>('/api/v1/quartiles/:id', async (request) => {
    const body = parseBody(UpdateQuartileBodySchema, request.body);
    const updated = deps.store.academic.updateQuartile(request.params.id, body);
    if (!updated) {
      throw new HttpError(404, 'ERR_QUARTILE_NOT_FOUND', `Quartile '${request.params.id}' not found.`);
    }
    return updated;
  });

  app.post<{ Params: { id: string } }>('/api/v1/quartiles/:id/archive', async (request) => {
    const archived = deps.store.academic.archiveQuartile(request.params.id);
    if (!archived) {
      throw new HttpError(404, 'ERR_QUARTILE_NOT_FOUND', `Quartile '${request.params.id}' not found.`);
    }
    return archived;
  });

  // ── Courses ────────────────────────────────────────────────────────────────
  app.get('/api/v1/courses', async (request) => {
    const query = parseQuery(ListCoursesQuerySchema, request.query);
    return deps.store.academic.listCourses({
      quartileId: query.quartileId,
      includeArchived: query.includeArchived,
    });
  });

  app.post('/api/v1/courses', async (request, reply) => {
    const body = parseBody(CreateCourseBodySchema, request.body);
    const quartile = deps.store.academic.getQuartile(body.quartileId);
    if (!quartile) {
      throw new HttpError(404, 'ERR_QUARTILE_NOT_FOUND', `Quartile '${body.quartileId}' not found.`);
    }
    const created = deps.store.academic.createCourse(body);
    return reply.code(201).send(created);
  });

  app.get<{ Params: { id: string } }>('/api/v1/courses/:id', async (request) => {
    const course = deps.store.academic.getCourse(request.params.id);
    if (!course) {
      throw new HttpError(404, 'ERR_COURSE_NOT_FOUND', `Course '${request.params.id}' not found.`);
    }
    return course;
  });

  app.patch<{ Params: { id: string } }>('/api/v1/courses/:id', async (request) => {
    const body = parseBody(UpdateCourseBodySchema, request.body);
    const updated = deps.store.academic.updateCourse(request.params.id, body);
    if (!updated) {
      throw new HttpError(404, 'ERR_COURSE_NOT_FOUND', `Course '${request.params.id}' not found.`);
    }
    return updated;
  });

  app.delete<{ Params: { id: string } }>('/api/v1/courses/:id', async (request) => {
    const deleted = deps.store.academic.deleteCourse(request.params.id);
    if (!deleted) {
      throw new HttpError(404, 'ERR_COURSE_NOT_FOUND', `Course '${request.params.id}' not found.`);
    }
    return { deleted: true };
  });

  app.get<{ Params: { id: string } }>('/api/v1/courses/:id/pass-risk', async (request) => {
    const course = deps.store.academic.getCourse(request.params.id);
    if (!course) {
      throw new HttpError(404, 'ERR_COURSE_NOT_FOUND', `Course '${request.params.id}' not found.`);
    }

    const graph = deps.store.concepts.getConceptGraph(course.id);
    const totalConcepts = graph.nodes.length;
    const solidOrReady = graph.nodes.filter(
      (n) => n.masteryState === 'Solid' || n.masteryState === 'ExamReady'
    ).length;
    const verifiedExamMasteryPct =
      totalConcepts > 0 ? Math.round((solidOrReady / totalConcepts) * 100) : 0;

    const exams = deps.store.academic.listExams(course.id);
    const recordedGrades: RecordedGrade[] = [];
    for (const component of course.gradingRules.components) {
      const matchingExamScores: number[] = [];
      for (const exam of exams) {
        if (exam.recordedGrade === null) continue;
        if (
          (component.category === 'FinalExam' && (exam.kind === 'Final' || exam.kind === 'Resit')) ||
          (component.category === 'Midterm' && exam.kind === 'Midterm') ||
          (component.category === 'WeeklyQuiz' && exam.kind === 'Quiz')
        ) {
          matchingExamScores.push(exam.recordedGrade);
        }
      }
      if (matchingExamScores.length > 0) {
        recordedGrades.push({ componentId: component.id, scores: matchingExamScores });
      }
    }

    const evaluation = evaluateTueGrading(course.gradingRules, recordedGrades, {
      verifiedExamMasteryPct,
    });

    return {
      courseId: course.id,
      gradingRules: course.gradingRules,
      verifiedExamMasteryPct,
      evaluation,
    };
  });

  function enrichConceptWithFsrs(concept: ConceptNode, nowIsoStr: string) {
    const telemetry = computeConceptRetrievability(concept, nowIsoStr);
    return {
      ...concept,
      retrievability: telemetry.retrievability,
      fsrsStabilityDays: telemetry.stabilityDays,
      fsrsDifficulty: telemetry.difficulty,
      needsRefresh: telemetry.needsRefresh,
    };
  }

  app.get<{ Params: { courseId: string } }>('/api/v1/courses/:courseId/concepts', async (request) => {
    const course = deps.store.academic.getCourse(request.params.courseId);
    if (!course) {
      throw new HttpError(
        404,
        'ERR_COURSE_NOT_FOUND',
        `Course '${request.params.courseId}' not found.`
      );
    }
    const query = parseQuery(ExamReadinessQuerySchema, request.query);
    const effectiveNowIso = query.nowIso
      ? new Date(Date.parse(query.nowIso)).toISOString()
      : nowIso();
    const graph = deps.store.concepts.getConceptGraph(course.id);
    return {
      ...graph,
      nodes: graph.nodes.map((node) => enrichConceptWithFsrs(node, effectiveNowIso)),
    };
  });

  app.post<{ Params: { courseId: string } }>(
    '/api/v1/courses/:courseId/concepts',
    async (request, reply) => {
      assertNoManualMasteryMutation(request.body);
      const course = deps.store.academic.getCourse(request.params.courseId);
      if (!course) {
        throw new HttpError(
          404,
          'ERR_COURSE_NOT_FOUND',
          `Course '${request.params.courseId}' not found.`
        );
      }
      const body = parseBody(CreateConceptBodySchema, request.body);
      const created = deps.store.concepts.createConcept({
        courseId: course.id,
        ...body,
      });
      return reply.code(201).send(created);
    }
  );

  app.patch<{ Params: { courseId: string } }>(
    '/api/v1/courses/:courseId/concepts',
    async (request) => {
      assertNoManualMasteryMutation(request.body);
      const course = deps.store.academic.getCourse(request.params.courseId);
      if (!course) {
        throw new HttpError(
          404,
          'ERR_COURSE_NOT_FOUND',
          `Course '${request.params.courseId}' not found.`
        );
      }
      const { conceptId, ...patch } = parseBody(CoursePatchConceptBodySchema, request.body);
      const existing = deps.store.concepts.getConcept(conceptId);
      if (!existing) {
        throw new HttpError(404, 'ERR_CONCEPT_NOT_FOUND', `Concept '${conceptId}' not found.`);
      }
      if (existing.courseId !== course.id) {
        throw new HttpError(
          403,
          'ERR_CROSS_COURSE_DENIED',
          `Concept '${conceptId}' does not belong to course '${course.id}'.`
        );
      }
      const updated = deps.store.concepts.updateConcept(conceptId, patch);
      return updated!;
    }
  );

  app.get<{ Params: { id: string } }>('/api/v1/concepts/:id', async (request) => {
    const concept = deps.store.concepts.getConcept(request.params.id);
    if (!concept) {
      throw new HttpError(
        404,
        'ERR_CONCEPT_NOT_FOUND',
        `Concept '${request.params.id}' not found.`
      );
    }
    const query = parseQuery(ExamReadinessQuerySchema, request.query);
    const effectiveNowIso = query.nowIso
      ? new Date(Date.parse(query.nowIso)).toISOString()
      : nowIso();

    const lecture = concept.lectureId ? deps.store.academic.getLecture(concept.lectureId) : null;
    const sourceAsset = concept.sourceAssetId
      ? deps.store.academic.getMaterialAsset(concept.sourceAssetId)
      : null;
    const masteryChecks = deps.store.concepts.listMasteryCheckEvents(concept.id);
    const ahaEntries = deps.store.concepts.listAhaEntriesByConcept(concept.id);
    const graph = deps.store.concepts.getConceptGraph(concept.courseId);
    const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
    const prerequisites = graph.edges
      .filter((e) => e.dependentId === concept.id)
      .map((e) => nodeById.get(e.prerequisiteId))
      .filter((n): n is NonNullable<typeof n> => Boolean(n))
      .map((n) => enrichConceptWithFsrs(n, effectiveNowIso));
    const dependents = graph.edges
      .filter((e) => e.prerequisiteId === concept.id)
      .map((e) => nodeById.get(e.dependentId))
      .filter((n): n is NonNullable<typeof n> => Boolean(n))
      .map((n) => enrichConceptWithFsrs(n, effectiveNowIso));

    return {
      concept: enrichConceptWithFsrs(concept, effectiveNowIso),
      lecture,
      sourceAsset,
      masteryChecks,
      ahaEntries,
      prerequisites,
      dependents,
    };
  });

  app.patch<{ Params: { id: string } }>('/api/v1/concepts/:id', async (request) => {
    assertNoManualMasteryMutation(request.body);
    const patch = parseBody(UpdateConceptBodySchema, request.body);
    const updated = deps.store.concepts.updateConcept(request.params.id, patch);
    if (!updated) {
      throw new HttpError(
        404,
        'ERR_CONCEPT_NOT_FOUND',
        `Concept '${request.params.id}' not found.`
      );
    }
    return updated;
  });

  app.delete<{ Params: { id: string } }>('/api/v1/concepts/:id', async (request) => {
    const deleted = deps.store.concepts.deleteConcept(request.params.id);
    if (!deleted) {
      throw new HttpError(
        404,
        'ERR_CONCEPT_NOT_FOUND',
        `Concept '${request.params.id}' not found.`
      );
    }
    return { deleted: true };
  });

  app.post<{ Params: { courseId: string } }>(
    '/api/v1/courses/:courseId/concept-edges',
    async (request, reply) => {
      const course = deps.store.academic.getCourse(request.params.courseId);
      if (!course) {
        throw new HttpError(
          404,
          'ERR_COURSE_NOT_FOUND',
          `Course '${request.params.courseId}' not found.`
        );
      }
      const body = parseBody(ConceptEdgeBodySchema, request.body);
      const edge = deps.store.concepts.addConceptEdge(
        course.id,
        body.prerequisiteId,
        body.dependentId
      );
      return reply.code(201).send(edge);
    }
  );

  app.delete<{ Params: { courseId: string } }>(
    '/api/v1/courses/:courseId/concept-edges',
    async (request) => {
      const course = deps.store.academic.getCourse(request.params.courseId);
      if (!course) {
        throw new HttpError(
          404,
          'ERR_COURSE_NOT_FOUND',
          `Course '${request.params.courseId}' not found.`
        );
      }
      const queryRecord =
        request.query && typeof request.query === 'object'
          ? (request.query as Record<string, unknown>)
          : {};
      const bodyRecord =
        request.body && typeof request.body === 'object'
          ? (request.body as Record<string, unknown>)
          : {};
      const merged = {
        prerequisiteId: queryRecord.prerequisiteId ?? bodyRecord.prerequisiteId,
        dependentId: queryRecord.dependentId ?? bodyRecord.dependentId,
      };
      const parsed = parseBody(ConceptEdgeBodySchema, merged);
      const deleted = deps.store.concepts.removeConceptEdge(
        course.id,
        parsed.prerequisiteId,
        parsed.dependentId
      );
      if (!deleted) {
        throw new HttpError(
          404,
          'ERR_CONCEPT_EDGE_NOT_FOUND',
          `Concept edge '${parsed.prerequisiteId} -> ${parsed.dependentId}' not found.`
        );
      }
      return { deleted: true };
    }
  );

  // ── Lectures ───────────────────────────────────────────────────────────────
  app.get<{ Params: { courseId: string } }>('/api/v1/courses/:courseId/lectures', async (request) => {
    const course = deps.store.academic.getCourse(request.params.courseId);
    if (!course) {
      throw new HttpError(
        404,
        'ERR_COURSE_NOT_FOUND',
        `Course '${request.params.courseId}' not found.`
      );
    }
    return deps.store.academic.listLectures(course.id);
  });

  app.post<{ Params: { courseId: string } }>(
    '/api/v1/courses/:courseId/lectures',
    async (request, reply) => {
      const course = deps.store.academic.getCourse(request.params.courseId);
      if (!course) {
        throw new HttpError(
          404,
          'ERR_COURSE_NOT_FOUND',
          `Course '${request.params.courseId}' not found.`
        );
      }
      const body = parseBody(CreateLectureBodySchema, request.body);
      const created = deps.store.academic.createLecture({
        courseId: course.id,
        ...body,
      });
      return reply.code(201).send(created);
    }
  );

  app.patch<{ Params: { id: string } }>('/api/v1/lectures/:id', async (request) => {
    const body = parseBody(UpdateLectureBodySchema, request.body);
    const existing = deps.store.academic.getLecture(request.params.id);
    if (!existing) {
      throw new HttpError(404, 'ERR_LECTURE_NOT_FOUND', `Lecture '${request.params.id}' not found.`);
    }
    const touchesSchedule =
      (body.title !== undefined && body.title !== existing.title) ||
      (body.scheduledAt !== undefined && body.scheduledAt !== existing.scheduledAt) ||
      (body.weekNumber !== undefined && body.weekNumber !== existing.weekNumber);
    const patch =
      existing.externalUid !== null && touchesSchedule && body.manualOverride === undefined
        ? { ...body, manualOverride: true }
        : body;
    const updated = deps.store.academic.updateLecture(request.params.id, patch);
    return updated!;
  });

  app.delete<{ Params: { id: string } }>('/api/v1/lectures/:id', async (request) => {
    const deleted = deps.store.academic.deleteLecture(request.params.id);
    if (!deleted) {
      throw new HttpError(404, 'ERR_LECTURE_NOT_FOUND', `Lecture '${request.params.id}' not found.`);
    }
    return { deleted: true };
  });

  // ── Assignments ────────────────────────────────────────────────────────────
  app.get<{ Params: { courseId: string } }>(
    '/api/v1/courses/:courseId/assignments',
    async (request) => {
      const course = deps.store.academic.getCourse(request.params.courseId);
      if (!course) {
        throw new HttpError(
          404,
          'ERR_COURSE_NOT_FOUND',
          `Course '${request.params.courseId}' not found.`
        );
      }
      return deps.store.academic.listAssignments(course.id);
    }
  );

  app.post<{ Params: { courseId: string } }>(
    '/api/v1/courses/:courseId/assignments',
    async (request, reply) => {
      const course = deps.store.academic.getCourse(request.params.courseId);
      if (!course) {
        throw new HttpError(
          404,
          'ERR_COURSE_NOT_FOUND',
          `Course '${request.params.courseId}' not found.`
        );
      }
      const { conceptIds, ...rest } = parseBody(CreateAssignmentBodySchema, request.body);
      const created = deps.store.academic.createAssignment({
        courseId: course.id,
        ...rest,
      });
      if (conceptIds && conceptIds.length > 0) {
        deps.store.academic.linkAssignmentConcepts(created.id, conceptIds, true);
      }
      return reply.code(201).send(created);
    }
  );

  app.patch<{ Params: { id: string } }>('/api/v1/assignments/:id', async (request) => {
    const { conceptIds, ...rest } = parseBody(UpdateAssignmentBodySchema, request.body);
    const existing = deps.store.academic.getAssignment(request.params.id);
    if (!existing) {
      throw new HttpError(
        404,
        'ERR_ASSIGNMENT_NOT_FOUND',
        `Assignment '${request.params.id}' not found.`
      );
    }
    const touchesSchedule =
      (rest.title !== undefined && rest.title !== existing.title) ||
      (rest.dueAt !== undefined && rest.dueAt !== existing.dueAt);
    const patch =
      existing.externalUid !== null && touchesSchedule && rest.manualOverride === undefined
        ? { ...rest, manualOverride: true }
        : rest;
    const updated = deps.store.academic.updateAssignment(request.params.id, patch);
    if (conceptIds !== undefined) {
      deps.store.academic.linkAssignmentConcepts(updated!.id, conceptIds, true);
    }
    return updated!;
  });

  app.delete<{ Params: { id: string } }>('/api/v1/assignments/:id', async (request) => {
    const deleted = deps.store.academic.deleteAssignment(request.params.id);
    if (!deleted) {
      throw new HttpError(
        404,
        'ERR_ASSIGNMENT_NOT_FOUND',
        `Assignment '${request.params.id}' not found.`
      );
    }
    return { deleted: true };
  });

  // ── DBL Milestones ─────────────────────────────────────────────────────────
  app.get<{ Params: { courseId: string } }>(
    '/api/v1/courses/:courseId/dbl-milestones',
    async (request) => {
      const course = deps.store.academic.getCourse(request.params.courseId);
      if (!course) {
        throw new HttpError(
          404,
          'ERR_COURSE_NOT_FOUND',
          `Course '${request.params.courseId}' not found.`
        );
      }
      return deps.store.academic.listDblMilestones(course.id);
    }
  );

  app.post<{ Params: { courseId: string } }>(
    '/api/v1/courses/:courseId/dbl-milestones',
    async (request, reply) => {
      const course = deps.store.academic.getCourse(request.params.courseId);
      if (!course) {
        throw new HttpError(
          404,
          'ERR_COURSE_NOT_FOUND',
          `Course '${request.params.courseId}' not found.`
        );
      }
      const body = parseBody(CreateDblMilestoneBodySchema, request.body);
      const created = deps.store.academic.createDblMilestone({
        courseId: course.id,
        ...body,
      });
      return reply.code(201).send(created);
    }
  );

  app.patch<{ Params: { id: string } }>('/api/v1/dbl-milestones/:id', async (request) => {
    const body = parseBody(UpdateDblMilestoneBodySchema, request.body);
    const updated = deps.store.academic.updateDblMilestone(request.params.id, body);
    if (!updated) {
      throw new HttpError(
        404,
        'ERR_DBL_MILESTONE_NOT_FOUND',
        `DBL milestone '${request.params.id}' not found.`
      );
    }
    return updated;
  });

  app.delete<{ Params: { id: string } }>('/api/v1/dbl-milestones/:id', async (request) => {
    const deleted = deps.store.academic.deleteDblMilestone(request.params.id);
    if (!deleted) {
      throw new HttpError(
        404,
        'ERR_DBL_MILESTONE_NOT_FOUND',
        `DBL milestone '${request.params.id}' not found.`
      );
    }
    return { deleted: true };
  });

  // ── Exams ──────────────────────────────────────────────────────────────────
  app.get<{ Params: { courseId: string } }>('/api/v1/courses/:courseId/exams', async (request) => {
    const course = deps.store.academic.getCourse(request.params.courseId);
    if (!course) {
      throw new HttpError(
        404,
        'ERR_COURSE_NOT_FOUND',
        `Course '${request.params.courseId}' not found.`
      );
    }
    return deps.store.academic.listExams(course.id);
  });

  app.post<{ Params: { courseId: string } }>(
    '/api/v1/courses/:courseId/exams',
    async (request, reply) => {
      const course = deps.store.academic.getCourse(request.params.courseId);
      if (!course) {
        throw new HttpError(
          404,
          'ERR_COURSE_NOT_FOUND',
          `Course '${request.params.courseId}' not found.`
        );
      }
      const { lectureIds, conceptIds, ...rest } = parseBody(CreateExamBodySchema, request.body);
      const created = deps.store.academic.createExam({
        courseId: course.id,
        ...rest,
      });
      if (lectureIds && lectureIds.length > 0) {
        deps.store.academic.linkExamLectures(created.id, lectureIds, true);
      }
      if (conceptIds && conceptIds.length > 0) {
        deps.store.academic.linkExamConcepts(created.id, conceptIds, true);
      }
      return reply.code(201).send(created);
    }
  );

  app.get<{ Params: { id: string } }>('/api/v1/exams/:id', async (request) => {
    const exam = deps.store.academic.getExam(request.params.id);
    if (!exam) {
      throw new HttpError(404, 'ERR_EXAM_NOT_FOUND', `Exam '${request.params.id}' not found.`);
    }
    return exam;
  });

  app.patch<{ Params: { id: string } }>('/api/v1/exams/:id', async (request) => {
    const { lectureIds, conceptIds, ...rest } = parseBody(UpdateExamBodySchema, request.body);
    const existing = deps.store.academic.getExam(request.params.id);
    if (!existing) {
      throw new HttpError(404, 'ERR_EXAM_NOT_FOUND', `Exam '${request.params.id}' not found.`);
    }
    const touchesSchedule =
      (rest.title !== undefined && rest.title !== existing.title) ||
      (rest.examAt !== undefined && rest.examAt !== existing.examAt) ||
      (rest.durationMinutes !== undefined && rest.durationMinutes !== existing.durationMinutes);
    const patch =
      existing.externalUid !== null && touchesSchedule && rest.manualOverride === undefined
        ? { ...rest, manualOverride: true }
        : rest;
    const updated = deps.store.academic.updateExam(request.params.id, patch);
    if (lectureIds !== undefined) {
      deps.store.academic.linkExamLectures(updated!.id, lectureIds, true);
    }
    if (conceptIds !== undefined) {
      deps.store.academic.linkExamConcepts(updated!.id, conceptIds, true);
    }
    return updated!;
  });

  app.delete<{ Params: { id: string } }>('/api/v1/exams/:id', async (request) => {
    const deleted = deps.store.academic.deleteExam(request.params.id);
    if (!deleted) {
      throw new HttpError(404, 'ERR_EXAM_NOT_FOUND', `Exam '${request.params.id}' not found.`);
    }
    return { deleted: true };
  });

  app.get<{ Params: { id: string } }>('/api/v1/exams/:id/readiness', async (request) => {
    const query = parseQuery(ExamReadinessQuerySchema, request.query);
    const exam = deps.store.academic.getExam(request.params.id);
    if (!exam) {
      throw new HttpError(404, 'ERR_EXAM_NOT_FOUND', `Exam '${request.params.id}' not found.`);
    }

    const effectiveNow = query.nowIso ? new Date(Date.parse(query.nowIso)).toISOString() : nowIso();
    const { coveredConcepts, daysRemaining, readiness } = computeExamReadinessForExam(
      deps.store.db,
      exam,
      effectiveNow
    );

    return {
      examId: exam.id,
      daysRemaining,
      conceptCount: coveredConcepts.length,
      ...readiness,
    };
  });

  // ── Assets & PDFs ──────────────────────────────────────────────────────────
  app.get<{ Params: { courseId: string } }>('/api/v1/courses/:courseId/assets', async (request) => {
    const course = deps.store.academic.getCourse(request.params.courseId);
    if (!course) {
      throw new HttpError(
        404,
        'ERR_COURSE_NOT_FOUND',
        `Course '${request.params.courseId}' not found.`
      );
    }
    const query = parseQuery(ListAssetsQuerySchema, request.query);
    return deps.store.academic.listMaterialAssets({
      courseId: course.id,
      lectureId: query.lectureId,
      examId: query.examId,
      kind: query.kind,
    });
  });

  app.post<{ Params: { courseId: string } }>(
    '/api/v1/courses/:courseId/assets',
    async (request, reply) => {
      const course = deps.store.academic.getCourse(request.params.courseId);
      if (!course) {
        throw new HttpError(
          404,
          'ERR_COURSE_NOT_FOUND',
          `Course '${request.params.courseId}' not found.`
        );
      }

      const quartile = deps.store.academic.getQuartile(course.quartileId);
      const academicYear = quartile
        ? deps.store.academic.listAcademicYears().find((y) => y.id === quartile.academicYearId)
        : undefined;

      const fields: Record<string, string> = {};
      const uploadedFiles: Array<{ filename: string; mimeType: string; buffer: Buffer }> = [];

      for await (const part of request.parts()) {
        if (part.type === 'file') {
          const buffer = await part.toBuffer();
          uploadedFiles.push({
            filename: part.filename || 'upload.bin',
            mimeType: part.mimetype || 'application/octet-stream',
            buffer,
          });
        } else if (typeof part.value === 'string') {
          fields[part.fieldname] = part.value;
        }
      }

      if (uploadedFiles.length === 0) {
        throw new HttpError(400, 'ERR_NO_FILE', 'Multipart upload must include at least one file.');
      }

      let explicitKind: AssetKind | undefined;
      if (fields.kind) {
        explicitKind = parseBody(AssetKindSchema, fields.kind);
      }
      const lectureId = fields.lectureId?.trim() || null;
      const examId = fields.examId?.trim() || null;

      if (lectureId) {
        const lecture = deps.store.academic.getLecture(lectureId);
        if (!lecture) {
          throw new HttpError(404, 'ERR_LECTURE_NOT_FOUND', `Lecture '${lectureId}' not found.`);
        }
        if (lecture.courseId !== course.id) {
          throw new HttpError(
            403,
            'ERR_CROSS_COURSE_DENIED',
            `Lecture '${lectureId}' does not belong to course '${course.id}'.`
          );
        }
      }

      if (examId) {
        const exam = deps.store.academic.getExam(examId);
        if (!exam) {
          throw new HttpError(404, 'ERR_EXAM_NOT_FOUND', `Exam '${examId}' not found.`);
        }
        if (exam.courseId !== course.id) {
          throw new HttpError(
            403,
            'ERR_CROSS_COURSE_DENIED',
            `Exam '${examId}' does not belong to course '${course.id}'.`
          );
        }
      }

      const storedMetas: StoredFileMeta[] = [];
      for (const file of uploadedFiles) {
        if (isZipUpload(file.filename, file.mimeType)) {
          const extracted = await deps.vaultService.extractAndStoreZip({
            year: academicYear?.label,
            quartile: quartile?.number,
            courseCode: course.code,
            courseId: course.id,
            zipData: file.buffer,
          });
          storedMetas.push(...extracted);
        } else {
          const stored = await deps.vaultService.storeUpload({
            year: academicYear?.label,
            quartile: quartile?.number,
            courseCode: course.code,
            courseId: course.id,
            originalFilename: file.filename,
            mimeType: file.mimeType,
            data: file.buffer,
          });
          storedMetas.push(stored);
        }
      }

      const createdAssets: MaterialAsset[] = [];
      for (const meta of storedMetas) {
        const kind = explicitKind ?? inferAssetKind(meta.originalFilename, 'Slides');
        const isPdf = isPdfFile(meta);

        let asset = deps.store.academic.createMaterialAsset({
          courseId: course.id,
          lectureId,
          examId,
          kind,
          originalFilename: meta.originalFilename,
          vaultRelPath: meta.vaultRelPath,
          mimeType: meta.mimeType,
          byteSize: meta.byteSize,
          pageCount: 0,
          sha256: meta.sha256,
          outline: [],
          textIndexStatus: isPdf ? 'Pending' : 'NotApplicable',
        });

        if (isPdf) {
          try {
            const indexed = await deps.pdfService.indexPdf(meta.absPath);
            deps.store.academic.saveMaterialPages(
              asset.id,
              indexed.pages.map((p) => ({
                pageNumber: p.pageNumber,
                heading: p.heading,
                extractedText: p.extractedText,
              }))
            );
            const outline = indexed.pages.map((p) => ({
              pageNumber: p.pageNumber,
              title: p.heading,
              excerpt: buildExcerpt(p.extractedText),
            }));
            asset =
              deps.store.academic.updateMaterialAsset(asset.id, {
                pageCount: indexed.pageCount,
                outline,
                textIndexStatus: 'Indexed',
              }) ?? asset;
          } catch {
            asset =
              deps.store.academic.updateMaterialAsset(asset.id, {
                textIndexStatus: 'Failed',
              }) ?? asset;
          }
        }

        if (kind === 'FormulaSheet' && examId) {
          deps.store.academic.updateExam(examId, { formulaSheetAssetId: asset.id });
        }

        createdAssets.push(asset);
      }

      if (createdAssets.length === 1) {
        return reply.code(201).send({
          ...createdAssets[0],
          assets: createdAssets,
        });
      }
      return reply.code(201).send({
        assets: createdAssets,
      });
    }
  );

  app.get<{ Params: { id: string } }>('/api/v1/assets/:id/file', async (request, reply) => {
    const asset = deps.store.academic.getMaterialAsset(request.params.id);
    if (!asset) {
      throw new HttpError(404, 'ERR_ASSET_NOT_FOUND', `Asset '${request.params.id}' not found.`);
    }

    const absPath = deps.vaultService.resolveVaultPath(asset.vaultRelPath);
    if (!fs.existsSync(absPath)) {
      throw new HttpError(404, 'ERR_ASSET_FILE_MISSING', `Vault file missing for asset '${asset.id}'.`);
    }

    const safeFilename = asset.originalFilename.replace(/["\r\n]/g, '_');
    reply.header('Content-Disposition', `inline; filename="${safeFilename}"`);
    return reply.type(asset.mimeType).send(fs.createReadStream(absPath));
  });

  app.get<{ Params: { id: string } }>('/api/v1/assets/:id/outline', async (request) => {
    const asset = deps.store.academic.getMaterialAsset(request.params.id);
    if (!asset) {
      throw new HttpError(404, 'ERR_ASSET_NOT_FOUND', `Asset '${request.params.id}' not found.`);
    }

    const pages = deps.store.academic.listMaterialPages(asset.id);
    const outline =
      asset.outline.length > 0
        ? asset.outline
        : pages.map((p) => ({
            pageNumber: p.pageNumber,
            title: p.heading,
            excerpt: buildExcerpt(p.extractedText),
          }));

    return {
      assetId: asset.id,
      filename: asset.originalFilename,
      pageCount: asset.pageCount,
      textIndexStatus: asset.textIndexStatus,
      outline,
    };
  });

  app.get<{ Params: { id: string; page: string } }>(
    '/api/v1/assets/:id/pages/:page',
    async (request, reply) => {
      const asset = deps.store.academic.getMaterialAsset(request.params.id);
      if (!asset) {
        throw new HttpError(404, 'ERR_ASSET_NOT_FOUND', `Asset '${request.params.id}' not found.`);
      }
      if (asset.mimeType !== 'application/pdf' && !asset.originalFilename.toLowerCase().endsWith('.pdf')) {
        throw new HttpError(400, 'ERR_NOT_A_PDF', `Asset '${asset.id}' is not a PDF document.`);
      }

      const pageNumber = Number.parseInt(request.params.page, 10);
      if (!Number.isInteger(pageNumber) || pageNumber < 1) {
        throw new HttpError(
          400,
          'ERR_INVALID_PAGE_NUMBER',
          `Invalid page number '${request.params.page}'.`
        );
      }

      const query = parseQuery(PageRenderQuerySchema, request.query);
      let crop: CropRect | undefined;
      if (
        query.x !== undefined ||
        query.y !== undefined ||
        query.w !== undefined ||
        query.h !== undefined
      ) {
        if (
          query.x === undefined ||
          query.y === undefined ||
          query.w === undefined ||
          query.h === undefined
        ) {
          throw new HttpError(
            400,
            'ERR_INVALID_CROP',
            'Crop parameters require all of x, y, w, and h.'
          );
        }
        crop = { x: query.x, y: query.y, w: query.w, h: query.h };
      }

      const pdfAbsPath = deps.vaultService.resolveVaultPath(asset.vaultRelPath);
      const rendered = await deps.pdfService.renderPagePng({
        assetId: asset.id,
        pdfAbsPath,
        pageNumber,
        dpi: query.dpi,
        crop,
      });

      reply.header('Cache-Control', 'private, max-age=3600');
      return reply.type('image/png').send(rendered.buffer);
    }
  );
}
