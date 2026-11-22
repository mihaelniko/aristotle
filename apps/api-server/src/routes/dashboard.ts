import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { nowIso, type DomainStore } from '@aristotle/domain-store';
import {
  ActivityTypeSchema,
  CatchUpKindSchema,
  CatchUpStatusSchema,
  TriageTierSchema,
} from '@aristotle/shared';
import { HttpError, parseBody, parseQuery } from '../http-utils.js';

export interface DashboardRouteDeps {
  store: DomainStore;
}

const TodayQuerySchema = z.object({
  nowIso: z
    .string()
    .min(10)
    .refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid ISO timestamp')
    .optional(),
});

const TimeLogsQuerySchema = z.object({
  courseId: z.string().min(1).optional(),
  sessionId: z.string().min(1).optional(),
  fromIso: z.string().min(10).optional(),
  toIso: z.string().min(10).optional(),
});

const ManualTimeLogBodySchema = z.object({
  courseId: z.string().min(1),
  sessionId: z.string().nullable().optional(),
  activityType: ActivityTypeSchema,
  startedAt: z.string().min(10),
  endedAt: z.string().min(10),
  activeSec: z.number().int().min(0),
  note: z.string().optional(),
});

const CatchUpListQuerySchema = z.object({
  courseId: z.string().min(1).optional(),
  status: CatchUpStatusSchema.optional(),
  triageTier: TriageTierSchema.optional(),
});

const CreateCatchUpBodySchema = z.object({
  courseId: z.string().min(1),
  kind: CatchUpKindSchema,
  refType: z.string().nullable().optional(),
  refId: z.string().nullable().optional(),
  description: z.string().min(1),
  triageTier: TriageTierSchema.optional(),
  estMinutes: z.number().int().positive().optional(),
  status: CatchUpStatusSchema.optional(),
  scheduledFor: z.string().nullable().optional(),
});

const UpdateCatchUpBodySchema = z.object({
  description: z.string().min(1).optional(),
  triageTier: TriageTierSchema.optional(),
  estMinutes: z.number().int().positive().optional(),
  status: CatchUpStatusSchema.optional(),
  scheduledFor: z.string().nullable().optional(),
  resolvedAt: z.string().nullable().optional(),
});

const TriageBodySchema = z.object({
  courseId: z.string().min(1).optional(),
});

export async function registerDashboardRoutes(
  app: FastifyInstance,
  deps: DashboardRouteDeps
): Promise<void> {
  app.get('/api/v1/dashboard/today', async (request) => {
    const query = parseQuery(TodayQuerySchema, request.query);
    return deps.store.queue.buildTodayQueue(query.nowIso ?? nowIso());
  });

  app.get('/api/v1/time-logs', async (request) => {
    const query = parseQuery(TimeLogsQuerySchema, request.query);
    const logs = deps.store.sessions.listTimeLogs({
      courseId: query.courseId,
      sessionId: query.sessionId,
      fromIso: query.fromIso,
      toIso: query.toIso,
    });

    let totalActiveSec = 0;
    let manualActiveSec = 0;
    let trackedActiveSec = 0;
    for (const log of logs) {
      totalActiveSec += log.activeSec;
      if (log.isManual) {
        manualActiveSec += log.activeSec;
      } else {
        trackedActiveSec += log.activeSec;
      }
    }

    return {
      logs,
      totalActiveSec,
      trackedActiveSec,
      manualActiveSec,
    };
  });

  app.post('/api/v1/time-logs/manual', async (request, reply) => {
    const body = parseBody(ManualTimeLogBodySchema, request.body);
    const course = deps.store.academic.getCourse(body.courseId);
    if (!course) {
      throw new HttpError(404, 'ERR_COURSE_NOT_FOUND', `Course '${body.courseId}' not found.`);
    }
    const created = deps.store.sessions.addManualTimeLog(body);
    return reply.code(201).send(created);
  });

  app.get('/api/v1/catchup', async (request) => {
    const query = parseQuery(CatchUpListQuerySchema, request.query);
    return deps.store.queue.listCatchUpItems({
      courseId: query.courseId,
      status: query.status,
      triageTier: query.triageTier,
    });
  });

  app.post('/api/v1/catchup', async (request, reply) => {
    const body = parseBody(CreateCatchUpBodySchema, request.body);
    const course = deps.store.academic.getCourse(body.courseId);
    if (!course) {
      throw new HttpError(404, 'ERR_COURSE_NOT_FOUND', `Course '${body.courseId}' not found.`);
    }
    const created = deps.store.queue.addCatchUpItem(body);
    return reply.code(201).send(created);
  });

  app.patch<{ Params: { id: string } }>('/api/v1/catchup/:id', async (request) => {
    const body = parseBody(UpdateCatchUpBodySchema, request.body);
    const updated = deps.store.queue.updateCatchUpItem(request.params.id, body);
    if (!updated) {
      throw new HttpError(404, 'ERR_CATCHUP_NOT_FOUND', `Catch-up item '${request.params.id}' not found.`);
    }
    return updated;
  });

  app.post('/api/v1/catchup/triage', async (request) => {
    const body = parseBody(TriageBodySchema, request.body ?? {});
    const items = deps.store.queue.getRankedCatchUpItems(body.courseId);
    const totalEstMinutes = items.reduce((sum, item) => sum + item.estMinutes, 0);
    return {
      items,
      totalEstMinutes,
      byTier: {
        Critical: items.filter((i) => i.triageTier === 'Critical'),
        Important: items.filter((i) => i.triageTier === 'Important'),
        Skippable: items.filter((i) => i.triageTier === 'Skippable'),
      },
    };
  });
}
