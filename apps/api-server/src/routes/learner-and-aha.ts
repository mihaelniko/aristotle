import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  nowIso,
  type DomainStore,
  type EnrichedAhaEntry,
  type LearnerBlindSpot,
  type UpdateLearnerProfilePatch,
} from '@aristotle/domain-store';
import { HttpError, parseBody, parseQuery } from '../http-utils.js';

export interface LearnerAndAhaRouteDeps {
  store: DomainStore;
}

const HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

const BlindSpotInputSchema = z.object({
  courseCode: z.string().trim().min(1).max(40).optional(),
  domain: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(400),
  observedAt: z.string().min(8).optional(),
});

const PatchLearnerProfileBodySchema = z.object({
  effectivePatterns: z.array(z.string().trim().min(1).max(400)).optional(),
  avoidPatterns: z.array(z.string().trim().min(1).max(400)).optional(),
  blindSpots: z.array(BlindSpotInputSchema).optional(),
  pacingProfile: z
    .object({
      preferredStepMinutes: z.number().int().min(2).max(30).optional(),
      comfortableSessionMinutes: z.number().int().min(15).max(180).optional(),
      warmupConcepts: z.number().int().min(0).max(5).optional(),
    })
    .optional(),
  dailyGoalMin: z.number().int().min(5).max(360).optional(),
  idleTimeoutSec: z.number().int().min(60).max(1800).optional(),
  quietHours: z
    .object({
      enabled: z.boolean().optional(),
      start: z.string().regex(HH_MM_REGEX).optional(),
      end: z.string().regex(HH_MM_REGEX).optional(),
    })
    .optional(),
  notificationPrefs: z
    .object({
      enabled: z.boolean().optional(),
      deadlineLeadHours: z.number().int().min(1).max(168).optional(),
      inactivityDays: z.number().int().min(1).max(30).optional(),
    })
    .optional(),
});

const AhaSearchQuerySchema = z.object({
  courseId: z.string().min(1).optional(),
  conceptId: z.string().min(1).optional(),
  q: z.string().optional(),
  query: z.string().optional(),
});

const CreateAhaBodySchema = z.object({
  courseId: z.string().min(1),
  conceptId: z.string().min(1).nullable().optional(),
  sessionId: z.string().min(1).nullable().optional(),
  studentInsight: z.string().trim().min(5).max(2000),
  triggerAnalogy: z.string().trim().min(3).max(1000),
});

const UpdateAhaBodySchema = z
  .object({
    conceptId: z.string().min(1).nullable().optional(),
    studentInsight: z.string().trim().min(5).max(2000).optional(),
    triggerAnalogy: z.string().trim().min(3).max(1000).optional(),
  })
  .refine(
    (value) =>
      value.conceptId !== undefined ||
      value.studentInsight !== undefined ||
      value.triggerAnalogy !== undefined,
    { message: 'At least one field (conceptId, studentInsight, triggerAnalogy) must be provided.' }
  );

const ExportAhaBodySchema = z.object({
  courseId: z.string().min(1).optional(),
});

function dedupeStringsCaseInsensitive(items: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

function getEnrichedAhaById(
  store: DomainStore,
  courseId: string,
  ahaId: string
): EnrichedAhaEntry | null {
  const entries = store.concepts.searchAhaEntries({ courseId });
  return entries.find((entry) => entry.id === ahaId) ?? null;
}

export async function registerLearnerAndAhaRoutes(
  app: FastifyInstance,
  deps: LearnerAndAhaRouteDeps
): Promise<void> {
  // ── Personal Learner Model ────────────────────────────────────────────────

  app.get('/api/v1/learner-profile', async () => {
    return deps.store.queue.getLearnerProfile();
  });

  app.patch('/api/v1/learner-profile', async (request) => {
    const body = parseBody(PatchLearnerProfileBodySchema, request.body ?? {});
    const timestamp = nowIso();

    const patch: UpdateLearnerProfilePatch = {};
    if (body.effectivePatterns !== undefined) {
      patch.effectivePatterns = dedupeStringsCaseInsensitive(body.effectivePatterns);
    }
    if (body.avoidPatterns !== undefined) {
      patch.avoidPatterns = dedupeStringsCaseInsensitive(body.avoidPatterns);
    }
    if (body.blindSpots !== undefined) {
      patch.blindSpots = body.blindSpots.map<LearnerBlindSpot>((spot) => ({
        ...(spot.courseCode ? { courseCode: spot.courseCode } : {}),
        domain: spot.domain,
        description: spot.description,
        observedAt: spot.observedAt ?? timestamp,
      }));
    }
    if (body.pacingProfile !== undefined) {
      patch.pacingProfile = body.pacingProfile;
    }
    if (body.dailyGoalMin !== undefined) {
      patch.dailyGoalMin = body.dailyGoalMin;
    }
    if (body.idleTimeoutSec !== undefined) {
      patch.idleTimeoutSec = body.idleTimeoutSec;
    }
    if (body.quietHours !== undefined) {
      patch.quietHours = body.quietHours;
    }
    if (body.notificationPrefs !== undefined) {
      patch.notificationPrefs = body.notificationPrefs;
    }

    return deps.store.queue.updateLearnerProfile(patch);
  });

  // ── Aha! Journal CRUD + Search + Markdown Mirror Export ───────────────────

  app.get('/api/v1/aha', async (request) => {
    const query = parseQuery(AhaSearchQuerySchema, request.query);
    const searchTerm = query.q ?? query.query;
    const entries = deps.store.concepts.searchAhaEntries({
      courseId: query.courseId,
      conceptId: query.conceptId,
      query: searchTerm,
    });
    return {
      entries,
      totalCount: entries.length,
    };
  });

  app.post('/api/v1/aha', async (request, reply) => {
    const body = parseBody(CreateAhaBodySchema, request.body);
    const course = deps.store.academic.getCourse(body.courseId);
    if (!course) {
      throw new HttpError(404, 'ERR_COURSE_NOT_FOUND', `Course '${body.courseId}' not found.`);
    }

    const created = deps.store.concepts.logAhaMoment({
      courseId: body.courseId,
      conceptId: body.conceptId ?? null,
      sessionId: body.sessionId ?? null,
      studentInsight: body.studentInsight,
      triggerAnalogy: body.triggerAnalogy,
    });

    const exportPath = deps.store.exporter.exportAhaJournal(created.courseId);
    const enriched = getEnrichedAhaById(deps.store, created.courseId, created.id);
    if (!enriched) {
      throw new HttpError(500, 'ERR_INTERNAL', 'Created Aha! entry could not be reloaded.');
    }

    return reply.code(201).send({
      ...enriched,
      exportPath,
    });
  });

  app.patch<{ Params: { id: string } }>('/api/v1/aha/:id', async (request) => {
    const body = parseBody(UpdateAhaBodySchema, request.body ?? {});
    const updated = deps.store.concepts.updateAhaEntry(request.params.id, {
      conceptId: body.conceptId,
      studentInsight: body.studentInsight,
      triggerAnalogy: body.triggerAnalogy,
    });
    if (!updated) {
      throw new HttpError(404, 'ERR_AHA_NOT_FOUND', `Aha! entry '${request.params.id}' not found.`);
    }

    const exportPath = deps.store.exporter.exportAhaJournal(updated.courseId);
    const enriched = getEnrichedAhaById(deps.store, updated.courseId, updated.id);
    if (!enriched) {
      throw new HttpError(500, 'ERR_INTERNAL', 'Updated Aha! entry could not be reloaded.');
    }

    return {
      ...enriched,
      exportPath,
    };
  });

  app.delete<{ Params: { id: string } }>('/api/v1/aha/:id', async (request) => {
    const existing = deps.store.concepts.getAhaEntry(request.params.id);
    if (!existing) {
      throw new HttpError(404, 'ERR_AHA_NOT_FOUND', `Aha! entry '${request.params.id}' not found.`);
    }

    deps.store.concepts.deleteAhaEntry(existing.id);
    const exportPath = deps.store.exporter.exportAhaJournal(existing.courseId);

    return {
      deleted: true,
      exportPath,
    };
  });

  app.post('/api/v1/aha/export', async (request) => {
    const body = parseBody(ExportAhaBodySchema, request.body ?? {});
    if (body.courseId) {
      const course = deps.store.academic.getCourse(body.courseId);
      if (!course) {
        throw new HttpError(404, 'ERR_COURSE_NOT_FOUND', `Course '${body.courseId}' not found.`);
      }
      const exportPath = deps.store.exporter.exportAhaJournal(body.courseId);
      return { exportedPaths: [exportPath] };
    }

    const allEntries = deps.store.concepts.listAhaEntries();
    const courseIds = Array.from(new Set(allEntries.map((entry) => entry.courseId))).sort();
    const exportedPaths = courseIds.map((courseId) =>
      deps.store.exporter.exportAhaJournal(courseId)
    );
    return { exportedPaths };
  });
}
