import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  nowIso,
  type DomainStore,
  type IcsSubscription,
  type IcsSyncedEventRecord,
  type Quartile,
} from '@aristotle/domain-store';
import { IcsSubscriptionKindSchema } from '@aristotle/shared';
import {
  computeIcsDiff,
  computePreviewHash,
  defaultIcsFetcher,
  parseIcsFeed,
  validateIcsFeedUrl,
  type CourseRef,
  type ExistingSyncedEntity,
  type IcsDiffResult,
  type IcsFetcher,
  type IcsFetchRequest,
  type IcsFetchResult,
} from '@aristotle/tue-connectors';
import { HttpError, parseBody } from '../http-utils.js';

export interface ConnectorRouteDeps {
  store: DomainStore;
  icsFetcher?: IcsFetcher;
  enableTestHooks: boolean;
}

const CreateIcsSubscriptionBodySchema = z.object({
  kind: IcsSubscriptionKindSchema,
  label: z.string().trim().min(1).max(160),
  feedUrl: z.string().min(1),
  courseMapping: z.record(z.string(), z.string()).optional(),
  enabled: z.boolean().optional(),
});

const UpdateIcsSubscriptionBodySchema = z.object({
  label: z.string().trim().min(1).max(160).optional(),
  feedUrl: z.string().min(1).optional(),
  courseMapping: z.record(z.string(), z.string()).optional(),
  enabled: z.boolean().optional(),
});

const PreviewIcsBodySchema = z.object({
  quartileId: z.string().min(1).optional(),
  forceRefresh: z.boolean().optional(),
});

const ApplyIcsBodySchema = z.object({
  confirmed: z.boolean().optional(),
  previewHash: z.string().regex(/^[a-f0-9]{64}$/, 'previewHash must be a 64-char hex SHA-256 hash').optional(),
  quartileId: z.string().min(1).optional(),
  applyRemovals: z.boolean().optional(),
  selectedExternalUids: z.array(z.string().min(1)).optional(),
});

const RegisterTestIcsFixtureBodySchema = z.object({
  url: z.string().min(1),
  icsText: z.string(),
  etag: z.string().nullable().optional(),
});

function resolveTargetQuartile(store: DomainStore, quartileId?: string): Quartile | null {
  if (quartileId) {
    const explicit = store.academic.getQuartile(quartileId);
    if (!explicit) {
      throw new HttpError(404, 'ERR_QUARTILE_NOT_FOUND', `Quartile '${quartileId}' not found.`);
    }
    return explicit;
  }
  const allQuartiles = store.academic.listQuartiles();
  return allQuartiles.find((q) => q.status === 'Active') ?? allQuartiles[0] ?? null;
}

function resolveWindowBounds(quartile: Quartile | null): {
  windowStart: string;
  windowEnd: string;
  resitWindowEnd?: string;
  quartileStartDate: string;
} {
  if (quartile) {
    const regularEndDate =
      quartile.examEndDate && quartile.examEndDate > quartile.endDate
        ? quartile.examEndDate
        : quartile.endDate;
    const resitWindowEnd =
      quartile.resitEndDate && quartile.resitEndDate > regularEndDate
        ? `${quartile.resitEndDate}T23:59:59.999Z`
        : undefined;
    return {
      windowStart: `${quartile.startDate}T00:00:00.000Z`,
      windowEnd: `${regularEndDate}T23:59:59.999Z`,
      resitWindowEnd,
      quartileStartDate: quartile.startDate,
    };
  }
  const now = new Date();
  const startDate = now.toISOString().slice(0, 10);
  const end = new Date(now.getTime() + 120 * 86_400_000);
  const endDate = end.toISOString().slice(0, 10);
  return {
    windowStart: `${startDate}T00:00:00.000Z`,
    windowEnd: `${endDate}T23:59:59.999Z`,
    quartileStartDate: startDate,
  };
}

function collectExistingEntities(
  store: DomainStore,
  courses: CourseRef[],
  previouslySynced: IcsSyncedEventRecord[]
): ExistingSyncedEntity[] {
  const byKey = new Map<string, ExistingSyncedEntity>();

  for (const course of courses) {
    for (const lec of store.academic.listLectures(course.id)) {
      byKey.set(`lecture:${lec.id}`, {
        id: lec.id,
        entityType: 'lecture',
        courseId: lec.courseId,
        externalUid: lec.externalUid,
        manualOverride: lec.manualOverride,
        title: lec.title,
        scheduledAt: lec.scheduledAt,
        weekNumber: lec.weekNumber,
        notes: lec.notes,
      });
    }
    for (const asg of store.academic.listAssignments(course.id)) {
      byKey.set(`assignment:${asg.id}`, {
        id: asg.id,
        entityType: 'assignment',
        courseId: asg.courseId,
        externalUid: asg.externalUid,
        manualOverride: asg.manualOverride,
        title: asg.title,
        dueAt: asg.dueAt,
        notes: asg.notes,
      });
    }
    for (const exam of store.academic.listExams(course.id)) {
      byKey.set(`exam:${exam.id}`, {
        id: exam.id,
        entityType: 'exam',
        courseId: exam.courseId,
        externalUid: exam.externalUid,
        manualOverride: exam.manualOverride,
        title: exam.title,
        examAt: exam.examAt,
        durationMinutes: exam.durationMinutes,
        examKind: exam.kind,
      });
    }
  }

  // Also include any previously synced entities that might belong to archived or other quartiles
  for (const ref of previouslySynced) {
    const key = `${ref.entityType}:${ref.entityId}`;
    if (byKey.has(key)) continue;

    if (ref.entityType === 'lecture') {
      const lec = store.academic.getLecture(ref.entityId);
      if (lec) {
        byKey.set(key, {
          id: lec.id,
          entityType: 'lecture',
          courseId: lec.courseId,
          externalUid: lec.externalUid,
          manualOverride: lec.manualOverride,
          title: lec.title,
          scheduledAt: lec.scheduledAt,
          weekNumber: lec.weekNumber,
          notes: lec.notes,
        });
      }
    } else if (ref.entityType === 'assignment') {
      const asg = store.academic.getAssignment(ref.entityId);
      if (asg) {
        byKey.set(key, {
          id: asg.id,
          entityType: 'assignment',
          courseId: asg.courseId,
          externalUid: asg.externalUid,
          manualOverride: asg.manualOverride,
          title: asg.title,
          dueAt: asg.dueAt,
          notes: asg.notes,
        });
      }
    } else {
      const exam = store.academic.getExam(ref.entityId);
      if (exam) {
        byKey.set(key, {
          id: exam.id,
          entityType: 'exam',
          courseId: exam.courseId,
          externalUid: exam.externalUid,
          manualOverride: exam.manualOverride,
          title: exam.title,
          examAt: exam.examAt,
          durationMinutes: exam.durationMinutes,
          examKind: exam.kind,
        });
      }
    }
  }

  return Array.from(byKey.values());
}

export async function registerConnectorRoutes(
  app: FastifyInstance,
  deps: ConnectorRouteDeps
): Promise<void> {
  const testFixtures = new Map<string, { icsText: string; etag: string | null }>();

  const effectiveFetcher: IcsFetcher = {
    async fetch(req: IcsFetchRequest): Promise<IcsFetchResult> {
      const validated = validateIcsFeedUrl(req.url);
      if (deps.enableTestHooks) {
        const fixture = testFixtures.get(validated.normalizedUrl);
        if (fixture) {
          if (req.etag && fixture.etag && req.etag === fixture.etag) {
            return {
              notModified: true,
              etag: fixture.etag,
              finalUrl: validated.normalizedUrl,
            };
          }
          return {
            notModified: false,
            icsText: fixture.icsText,
            etag: fixture.etag,
            finalUrl: validated.normalizedUrl,
            byteLength: Buffer.byteLength(fixture.icsText, 'utf8'),
          };
        }
      }
      const delegate = deps.icsFetcher ?? defaultIcsFetcher;
      return delegate.fetch({
        ...req,
        url: validated.normalizedUrl,
      });
    },
  };

  function getSubscriptionOrThrow(id: string): IcsSubscription {
    const sub = deps.store.connectors.getSubscription(id);
    if (!sub) {
      throw new HttpError(
        404,
        'ERR_ICS_SUBSCRIPTION_NOT_FOUND',
        `ICS subscription '${id}' not found.`
      );
    }
    return sub;
  }

  function loadTargetCourses(quartile: Quartile | null): CourseRef[] {
    const courses = quartile
      ? deps.store.academic.listCourses({ quartileId: quartile.id, includeArchived: false })
      : deps.store.academic.listCourses({ includeArchived: false });
    return courses.map((c) => ({ id: c.id, code: c.code, name: c.name }));
  }

  app.get('/api/v1/connectors/ics', async () => {
    return deps.store.connectors.listSubscriptions();
  });

  app.post('/api/v1/connectors/ics', async (request, reply) => {
    const body = parseBody(CreateIcsSubscriptionBodySchema, request.body);
    const validated = validateIcsFeedUrl(body.feedUrl);
    const created = deps.store.connectors.createSubscription({
      kind: body.kind,
      label: body.label,
      feedUrl: validated.normalizedUrl,
      courseMapping: body.courseMapping,
      enabled: body.enabled,
    });
    return reply.code(201).send(created);
  });

  app.patch<{ Params: { id: string } }>('/api/v1/connectors/ics/:id', async (request) => {
    const body = parseBody(UpdateIcsSubscriptionBodySchema, request.body);
    const normalizedFeedUrl =
      body.feedUrl !== undefined ? validateIcsFeedUrl(body.feedUrl).normalizedUrl : undefined;
    const shouldResetEtag = body.feedUrl !== undefined || body.courseMapping !== undefined;
    const updated = deps.store.connectors.updateSubscription(request.params.id, {
      label: body.label,
      feedUrl: normalizedFeedUrl,
      courseMapping: body.courseMapping,
      enabled: body.enabled,
      ...(shouldResetEtag ? { lastEtag: null } : {}),
    });
    if (!updated) {
      throw new HttpError(
        404,
        'ERR_ICS_SUBSCRIPTION_NOT_FOUND',
        `ICS subscription '${request.params.id}' not found.`
      );
    }
    return updated;
  });

  app.delete<{ Params: { id: string } }>('/api/v1/connectors/ics/:id', async (request) => {
    const deleted = deps.store.connectors.deleteSubscription(request.params.id);
    if (!deleted) {
      throw new HttpError(
        404,
        'ERR_ICS_SUBSCRIPTION_NOT_FOUND',
        `ICS subscription '${request.params.id}' not found.`
      );
    }
    return { deleted: true };
  });

  app.post<{ Params: { id: string } }>('/api/v1/connectors/ics/:id/preview', async (request) => {
    const subscription = getSubscriptionOrThrow(request.params.id);
    const body = parseBody(PreviewIcsBodySchema, request.body ?? {});
    const quartile = resolveTargetQuartile(deps.store, body.quartileId);
    const { windowStart, windowEnd, resitWindowEnd, quartileStartDate } =
      resolveWindowBounds(quartile);

    const previouslySynced = deps.store.connectors.listSyncedEvents(subscription.id);
    const fetchResult = await effectiveFetcher.fetch({
      url: subscription.feedUrl,
      etag: body.forceRefresh ? undefined : subscription.lastEtag,
    });

    if (fetchResult.notModified) {
      const emptyDiff: IcsDiffResult = {
        added: [],
        updated: [],
        removed: [],
        skippedManualOverrides: [],
        unchangedCount: previouslySynced.length,
        unmatchedEvents: [],
      };
      return {
        subscription,
        windowStart,
        windowEnd,
        etag: fetchResult.etag,
        notModified: true,
        previewHash: computePreviewHash(emptyDiff),
        diff: emptyDiff,
      };
    }

    const courses = loadTargetCourses(quartile);
    const parsed = parseIcsFeed(fetchResult.icsText, {
      kind: subscription.kind,
      windowStart,
      windowEnd,
      resitWindowEnd,
      quartileStartDate,
      courseMapping: subscription.courseMapping,
      courses,
    });

    const existingEntities = collectExistingEntities(deps.store, courses, previouslySynced);
    const diff = computeIcsDiff({
      parsedEvents: parsed.events,
      unmatchedEvents: parsed.unmatchedEvents,
      previouslySynced,
      existingEntities,
    });

    return {
      subscription,
      windowStart,
      windowEnd,
      etag: fetchResult.etag,
      notModified: false,
      previewHash: computePreviewHash(diff),
      diff,
    };
  });

  app.post<{ Params: { id: string } }>('/api/v1/connectors/ics/:id/apply', async (request) => {
    const subscription = getSubscriptionOrThrow(request.params.id);
    const body = parseBody(ApplyIcsBodySchema, request.body ?? {});

    if (body.confirmed !== true) {
      throw new HttpError(
        400,
        'ERR_CONFIRMATION_REQUIRED',
        'Explicit user confirmation (confirmed: true) is required before applying .ics sync changes.'
      );
    }

    if (!body.previewHash) {
      throw new HttpError(
        400,
        'ERR_PREVIEW_HASH_REQUIRED',
        'previewHash from a fresh Preview Sync response is required before applying .ics sync changes.'
      );
    }

    const quartile = resolveTargetQuartile(deps.store, body.quartileId);
    const { windowStart, windowEnd, resitWindowEnd, quartileStartDate } =
      resolveWindowBounds(quartile);
    const courses = loadTargetCourses(quartile);

    // Fetch fresh feed without If-None-Match so full content is available to apply
    const fetchResult = await effectiveFetcher.fetch({
      url: subscription.feedUrl,
      etag: undefined,
    });

    if (fetchResult.notModified) {
      return {
        applied: {
          added: 0,
          updated: 0,
          removed: 0,
          skippedManualOverrides: 0,
        },
        subscription,
      };
    }

    const parsed = parseIcsFeed(fetchResult.icsText, {
      kind: subscription.kind,
      windowStart,
      windowEnd,
      resitWindowEnd,
      quartileStartDate,
      courseMapping: subscription.courseMapping,
      courses,
    });

    const selectedUidSet = body.selectedExternalUids ? new Set(body.selectedExternalUids) : null;
    const applyRemovals = body.applyRemovals === true;
    const syncedAt = nowIso();

    const result = deps.store.db.withTransaction(() => {
      const previouslySynced = deps.store.connectors.listSyncedEvents(subscription.id);
      const existingEntities = collectExistingEntities(deps.store, courses, previouslySynced);
      const diff = computeIcsDiff({
        parsedEvents: parsed.events,
        unmatchedEvents: parsed.unmatchedEvents,
        previouslySynced,
        existingEntities,
      });

      const currentPreviewHash = computePreviewHash(diff);
      if (body.previewHash !== currentPreviewHash) {
        throw new HttpError(
          409,
          'ERR_ICS_PREVIEW_STALE',
          'The .ics feed or local schedule changed since your last preview. Please re-run Preview Sync before applying.'
        );
      }

      let addedCount = 0;
      let updatedCount = 0;
      let removedCount = 0;
      let skippedManualOverridesCount = diff.skippedManualOverrides.length;

      // 1. Apply additions
      for (const item of diff.added) {
        if (selectedUidSet && !selectedUidSet.has(item.externalUid)) {
          continue;
        }
        const ev = item.event;
        let entityId: string;
        if (ev.entityType === 'lecture') {
          const created = deps.store.academic.createLecture({
            courseId: ev.courseId,
            weekNumber: ev.weekNumber,
            scheduledAt: ev.scheduledAt,
            title: ev.title,
            externalUid: ev.externalUid,
            manualOverride: false,
          });
          entityId = created.id;
        } else if (ev.entityType === 'assignment') {
          const created = deps.store.academic.createAssignment({
            courseId: ev.courseId,
            title: ev.title,
            dueAt: ev.dueAt,
            platform: ev.platform,
            externalUid: ev.externalUid,
            manualOverride: false,
          });
          entityId = created.id;
        } else {
          const created = deps.store.academic.createExam({
            courseId: ev.courseId,
            kind: ev.examKind,
            title: ev.title,
            examAt: ev.examAt,
            durationMinutes: ev.durationMinutes,
            externalUid: ev.externalUid,
            manualOverride: false,
          });
          entityId = created.id;
        }

        deps.store.connectors.upsertSyncedEvent({
          subscriptionId: subscription.id,
          externalUid: ev.externalUid,
          entityType: ev.entityType,
          entityId,
          lastHash: ev.contentHash,
          lastSeenAt: syncedAt,
        });
        addedCount += 1;
      }

      // 2. Apply schedule-only updates (re-checking manualOverride inside tx, preserving notes & status)
      for (const item of diff.updated) {
        if (selectedUidSet && !selectedUidSet.has(item.externalUid)) {
          continue;
        }
        const ev = item.event;
        if (ev.entityType === 'lecture') {
          const current = deps.store.academic.getLecture(item.entityId);
          if (!current) continue;
          if (current.manualOverride) {
            skippedManualOverridesCount += 1;
            continue;
          }
          deps.store.academic.updateLecture(item.entityId, {
            title: ev.title,
            scheduledAt: ev.scheduledAt,
            weekNumber: ev.weekNumber,
          });
        } else if (ev.entityType === 'assignment') {
          const current = deps.store.academic.getAssignment(item.entityId);
          if (!current) continue;
          if (current.manualOverride) {
            skippedManualOverridesCount += 1;
            continue;
          }
          deps.store.academic.updateAssignment(item.entityId, {
            title: ev.title,
            dueAt: ev.dueAt,
          });
        } else {
          const current = deps.store.academic.getExam(item.entityId);
          if (!current) continue;
          if (current.manualOverride) {
            skippedManualOverridesCount += 1;
            continue;
          }
          deps.store.academic.updateExam(item.entityId, {
            title: ev.title,
            examAt: ev.examAt,
            durationMinutes: ev.durationMinutes,
          });
        }

        deps.store.connectors.upsertSyncedEvent({
          subscriptionId: subscription.id,
          externalUid: ev.externalUid,
          entityType: ev.entityType,
          entityId: item.entityId,
          lastHash: ev.contentHash,
          lastSeenAt: syncedAt,
        });
        updatedCount += 1;
      }

      // 3. Apply optional removals (re-checking manualOverride inside tx)
      if (applyRemovals) {
        for (const item of diff.removed) {
          if (selectedUidSet && !selectedUidSet.has(item.externalUid)) {
            continue;
          }
          if (item.entityType === 'lecture') {
            const current = deps.store.academic.getLecture(item.entityId);
            if (!current) continue;
            if (current.manualOverride) {
              skippedManualOverridesCount += 1;
              continue;
            }
            deps.store.academic.deleteLecture(item.entityId);
          } else if (item.entityType === 'assignment') {
            const current = deps.store.academic.getAssignment(item.entityId);
            if (!current) continue;
            if (current.manualOverride) {
              skippedManualOverridesCount += 1;
              continue;
            }
            deps.store.academic.deleteAssignment(item.entityId);
          } else {
            const current = deps.store.academic.getExam(item.entityId);
            if (!current) continue;
            if (current.manualOverride) {
              skippedManualOverridesCount += 1;
              continue;
            }
            deps.store.academic.deleteExam(item.entityId);
          }

          deps.store.connectors.deleteSyncedEvent(subscription.id, item.externalUid);
          removedCount += 1;
        }
      }

      // 4. Refresh last_seen_at for previously synced unchanged items still present
      const parsedByUid = new Map(parsed.events.map((e) => [e.externalUid, e]));
      const touchedUids = new Set<string>([
        ...diff.added.map((a) => a.externalUid),
        ...diff.updated.map((u) => u.externalUid),
        ...diff.removed.map((r) => r.externalUid),
      ]);
      for (const prev of previouslySynced) {
        if (touchedUids.has(prev.externalUid)) continue;
        const incoming = parsedByUid.get(prev.externalUid);
        if (!incoming) continue;
        deps.store.connectors.upsertSyncedEvent({
          subscriptionId: subscription.id,
          externalUid: prev.externalUid,
          entityType: prev.entityType,
          entityId: prev.entityId,
          lastHash: incoming.contentHash,
          lastSeenAt: syncedAt,
        });
      }

      // Only persist ETag when the entire previewed diff was applied with no deferred/unmatched items
      const hasDeferredOrUnmatched =
        diff.unmatchedEvents.length > 0 ||
        (diff.removed.length > 0 && !applyRemovals) ||
        selectedUidSet !== null;
      const updatedSub = deps.store.connectors.updateSubscription(subscription.id, {
        lastSyncedAt: syncedAt,
        lastEtag: hasDeferredOrUnmatched ? null : fetchResult.etag,
      })!;

      return {
        applied: {
          added: addedCount,
          updated: updatedCount,
          removed: removedCount,
          skippedManualOverrides: skippedManualOverridesCount,
        },
        subscription: updatedSub,
      };
    });

    return result;
  });

  // ── Test-only Offline ICS Fixture Hook ─────────────────────────────────────
  if (deps.enableTestHooks) {
    app.post('/api/v1/__test/connectors/ics-fixtures', async (request) => {
      const body = parseBody(RegisterTestIcsFixtureBodySchema, request.body);
      const validated = validateIcsFeedUrl(body.url);
      testFixtures.set(validated.normalizedUrl, {
        icsText: body.icsText,
        etag: body.etag ?? null,
      });
      return {
        ok: true,
        url: validated.normalizedUrl,
        etag: body.etag ?? null,
      };
    });
  }
}
