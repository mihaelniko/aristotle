import crypto from 'node:crypto';
import type { ExamKind, IcsSyncedEntityType } from '@aristotle/shared';
import type { ParsedIcsEvent, UnmatchedIcsEvent } from './ics-parser.js';

export interface ExistingSyncedEntity {
  id: string;
  entityType: IcsSyncedEntityType;
  courseId: string;
  externalUid: string | null;
  manualOverride: boolean;
  title: string;
  scheduledAt?: string | null;
  weekNumber?: number;
  dueAt?: string | null;
  examAt?: string;
  durationMinutes?: number;
  examKind?: ExamKind;
  notes?: string;
}

export interface PreviouslySyncedEventRef {
  externalUid: string;
  entityType: IcsSyncedEntityType;
  entityId: string;
  lastHash: string;
}

export type SyncedScheduleField =
  | 'title'
  | 'scheduledAt'
  | 'weekNumber'
  | 'dueAt'
  | 'examAt'
  | 'durationMinutes';

export interface IcsFieldChange {
  field: SyncedScheduleField;
  before: string | number | null;
  after: string | number | null;
}

export interface IcsDiffAddedItem {
  externalUid: string;
  entityType: IcsSyncedEntityType;
  courseId: string;
  courseCode: string;
  title: string;
  contentHash: string;
  event: ParsedIcsEvent;
}

export interface IcsDiffUpdatedItem {
  externalUid: string;
  entityType: IcsSyncedEntityType;
  entityId: string;
  courseId: string;
  courseCode: string;
  title: string;
  contentHash: string;
  changes: IcsFieldChange[];
  event: ParsedIcsEvent;
}

export interface IcsDiffRemovedItem {
  externalUid: string;
  entityType: IcsSyncedEntityType;
  entityId: string;
  courseId: string;
  title: string;
}

export interface IcsDiffSkippedManualOverride {
  externalUid: string;
  entityType: IcsSyncedEntityType;
  entityId: string;
  courseId: string;
  title: string;
  reason: 'manual_override_update' | 'manual_override_removal';
  incomingTitle?: string;
  pendingChanges?: IcsFieldChange[];
}

export interface ComputeIcsDiffInput {
  parsedEvents: ParsedIcsEvent[];
  unmatchedEvents?: UnmatchedIcsEvent[];
  previouslySynced: PreviouslySyncedEventRef[];
  existingEntities: ExistingSyncedEntity[];
}

export interface IcsDiffResult {
  added: IcsDiffAddedItem[];
  updated: IcsDiffUpdatedItem[];
  removed: IcsDiffRemovedItem[];
  skippedManualOverrides: IcsDiffSkippedManualOverride[];
  unchangedCount: number;
  unmatchedEvents: UnmatchedIcsEvent[];
}

function normalizeIsoTimestamp(value: string | null | undefined): string | null {
  if (value == null) return null;
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return value;
  return new Date(parsed).toISOString();
}

/**
 * Computes field-level diffs strictly over synced schedule fields.
 * User notes and study progress/status are NEVER compared or overwritten.
 */
function computeScheduleFieldChanges(
  existing: ExistingSyncedEntity,
  incoming: ParsedIcsEvent
): IcsFieldChange[] {
  const changes: IcsFieldChange[] = [];

  if (existing.title !== incoming.title) {
    changes.push({
      field: 'title',
      before: existing.title,
      after: incoming.title,
    });
  }

  if (incoming.entityType === 'lecture') {
    const beforeScheduled = normalizeIsoTimestamp(existing.scheduledAt);
    const afterScheduled = normalizeIsoTimestamp(incoming.scheduledAt);
    if (beforeScheduled !== afterScheduled) {
      changes.push({
        field: 'scheduledAt',
        before: beforeScheduled,
        after: afterScheduled,
      });
    }
    if (existing.weekNumber !== incoming.weekNumber) {
      changes.push({
        field: 'weekNumber',
        before: existing.weekNumber ?? null,
        after: incoming.weekNumber,
      });
    }
  } else if (incoming.entityType === 'assignment') {
    const beforeDue = normalizeIsoTimestamp(existing.dueAt);
    const afterDue = normalizeIsoTimestamp(incoming.dueAt);
    if (beforeDue !== afterDue) {
      changes.push({
        field: 'dueAt',
        before: beforeDue,
        after: afterDue,
      });
    }
  } else {
    const beforeExamAt = normalizeIsoTimestamp(existing.examAt);
    const afterExamAt = normalizeIsoTimestamp(incoming.examAt);
    if (beforeExamAt !== afterExamAt) {
      changes.push({
        field: 'examAt',
        before: beforeExamAt,
        after: afterExamAt,
      });
    }
    if (existing.durationMinutes !== incoming.durationMinutes) {
      changes.push({
        field: 'durationMinutes',
        before: existing.durationMinutes ?? null,
        after: incoming.durationMinutes,
      });
    }
  }

  return changes;
}

export function computeIcsDiff(input: ComputeIcsDiffInput): IcsDiffResult {
  const entityByKey = new Map<string, ExistingSyncedEntity>();
  const entityByExternalUidKey = new Map<string, ExistingSyncedEntity>();

  for (const entity of input.existingEntities) {
    entityByKey.set(`${entity.entityType}:${entity.id}`, entity);
    if (entity.externalUid) {
      entityByExternalUidKey.set(`${entity.entityType}:${entity.externalUid}`, entity);
    }
  }

  const prevByUid = new Map<string, PreviouslySyncedEventRef>();
  for (const ref of input.previouslySynced) {
    prevByUid.set(ref.externalUid, ref);
  }

  const added: IcsDiffAddedItem[] = [];
  const updated: IcsDiffUpdatedItem[] = [];
  const removed: IcsDiffRemovedItem[] = [];
  const skippedManualOverrides: IcsDiffSkippedManualOverride[] = [];
  let unchangedCount = 0;

  const incomingUidSet = new Set<string>();

  for (const event of input.parsedEvents) {
    if (incomingUidSet.has(event.externalUid)) {
      continue;
    }
    incomingUidSet.add(event.externalUid);

    const prevRef = prevByUid.get(event.externalUid);
    const matchedExisting =
      (prevRef ? entityByKey.get(`${prevRef.entityType}:${prevRef.entityId}`) : undefined) ??
      entityByExternalUidKey.get(`${event.entityType}:${event.externalUid}`);

    if (!matchedExisting || matchedExisting.entityType !== event.entityType) {
      added.push({
        externalUid: event.externalUid,
        entityType: event.entityType,
        courseId: event.courseId,
        courseCode: event.courseCode,
        title: event.title,
        contentHash: event.contentHash,
        event,
      });
      continue;
    }

    const changes = computeScheduleFieldChanges(matchedExisting, event);

    // Hard invariant: never update rows flagged with manualOverride = true
    if (matchedExisting.manualOverride) {
      if (changes.length > 0) {
        skippedManualOverrides.push({
          externalUid: event.externalUid,
          entityType: matchedExisting.entityType,
          entityId: matchedExisting.id,
          courseId: matchedExisting.courseId,
          title: matchedExisting.title,
          reason: 'manual_override_update',
          incomingTitle: event.title,
          pendingChanges: changes,
        });
      } else {
        unchangedCount += 1;
      }
      continue;
    }

    if (changes.length === 0) {
      unchangedCount += 1;
      continue;
    }

    updated.push({
      externalUid: event.externalUid,
      entityType: event.entityType,
      entityId: matchedExisting.id,
      courseId: matchedExisting.courseId,
      courseCode: event.courseCode,
      title: event.title,
      contentHash: event.contentHash,
      changes,
      event,
    });
  }

  for (const prevRef of input.previouslySynced) {
    if (incomingUidSet.has(prevRef.externalUid)) {
      continue;
    }

    const existing = entityByKey.get(`${prevRef.entityType}:${prevRef.entityId}`);
    if (!existing) {
      continue;
    }

    // Hard invariant: never remove rows flagged with manualOverride = true
    if (existing.manualOverride) {
      skippedManualOverrides.push({
        externalUid: prevRef.externalUid,
        entityType: existing.entityType,
        entityId: existing.id,
        courseId: existing.courseId,
        title: existing.title,
        reason: 'manual_override_removal',
      });
      continue;
    }

    removed.push({
      externalUid: prevRef.externalUid,
      entityType: existing.entityType,
      entityId: existing.id,
      courseId: existing.courseId,
      title: existing.title,
    });
  }

  return {
    added,
    updated,
    removed,
    skippedManualOverrides,
    unchangedCount,
    unmatchedEvents: input.unmatchedEvents ?? [],
  };
}

export function computePreviewHash(diff: IcsDiffResult): string {
  return crypto.createHash('sha256').update(JSON.stringify(diff)).digest('hex');
}
