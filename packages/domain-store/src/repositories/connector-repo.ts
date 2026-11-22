import type { IcsSubscriptionKind, IcsSyncedEntityType } from '@aristotle/shared';
import type { AristotleDb } from '../db.js';
import { newId, nowIso } from '../ids.js';

export interface IcsSubscription {
  id: string;
  kind: IcsSubscriptionKind;
  label: string;
  feedUrl: string;
  courseMapping: Record<string, string>;
  lastEtag: string | null;
  lastSyncedAt: string | null;
  enabled: boolean;
  createdAt: string;
}

export interface CreateIcsSubscriptionInput {
  kind: IcsSubscriptionKind;
  label: string;
  feedUrl: string;
  courseMapping?: Record<string, string>;
  enabled?: boolean;
}

export interface UpdateIcsSubscriptionPatch {
  label?: string;
  feedUrl?: string;
  courseMapping?: Record<string, string>;
  lastEtag?: string | null;
  lastSyncedAt?: string | null;
  enabled?: boolean;
}

export interface IcsSyncedEventRecord {
  subscriptionId: string;
  externalUid: string;
  entityType: IcsSyncedEntityType;
  entityId: string;
  lastHash: string;
  lastSeenAt: string;
}

export interface UpsertIcsSyncedEventInput {
  subscriptionId: string;
  externalUid: string;
  entityType: IcsSyncedEntityType;
  entityId: string;
  lastHash: string;
  lastSeenAt?: string;
}

interface IcsSubscriptionRow {
  id: string;
  kind: IcsSubscriptionKind;
  label: string;
  feed_url: string;
  course_mapping_json: string;
  last_etag: string | null;
  last_synced_at: string | null;
  enabled: number;
  created_at: string;
}

interface IcsSyncedEventRow {
  subscription_id: string;
  external_uid: string;
  entity_type: IcsSyncedEntityType;
  entity_id: string;
  last_hash: string;
  last_seen_at: string;
}

function parseCourseMapping(raw: string): Record<string, string> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === 'string') {
          out[k] = v;
        }
      }
      return out;
    }
  } catch {
    // fallback to empty mapping
  }
  return {};
}

function mapSubscription(row: IcsSubscriptionRow): IcsSubscription {
  return {
    id: row.id,
    kind: row.kind,
    label: row.label,
    feedUrl: row.feed_url,
    courseMapping: parseCourseMapping(row.course_mapping_json),
    lastEtag: row.last_etag,
    lastSyncedAt: row.last_synced_at,
    enabled: row.enabled === 1,
    createdAt: row.created_at,
  };
}

function mapSyncedEvent(row: IcsSyncedEventRow): IcsSyncedEventRecord {
  return {
    subscriptionId: row.subscription_id,
    externalUid: row.external_uid,
    entityType: row.entity_type,
    entityId: row.entity_id,
    lastHash: row.last_hash,
    lastSeenAt: row.last_seen_at,
  };
}

export interface ConnectorRepo {
  listSubscriptions(): IcsSubscription[];
  getSubscription(id: string): IcsSubscription | null;
  createSubscription(input: CreateIcsSubscriptionInput): IcsSubscription;
  updateSubscription(id: string, patch: UpdateIcsSubscriptionPatch): IcsSubscription | null;
  deleteSubscription(id: string): boolean;

  listSyncedEvents(subscriptionId: string): IcsSyncedEventRecord[];
  upsertSyncedEvent(input: UpsertIcsSyncedEventInput): IcsSyncedEventRecord;
  deleteSyncedEvent(subscriptionId: string, externalUid: string): boolean;
}

export function createConnectorRepo(db: AristotleDb): ConnectorRepo {
  function listSubscriptions(): IcsSubscription[] {
    const rows = db.raw
      .prepare('SELECT * FROM ics_subscriptions ORDER BY created_at ASC')
      .all() as unknown as IcsSubscriptionRow[];
    return rows.map(mapSubscription);
  }

  function getSubscription(id: string): IcsSubscription | null {
    const row = db.raw
      .prepare('SELECT * FROM ics_subscriptions WHERE id = ?')
      .get(id) as unknown as IcsSubscriptionRow | undefined;
    return row ? mapSubscription(row) : null;
  }

  function createSubscription(input: CreateIcsSubscriptionInput): IcsSubscription {
    const id = newId();
    const createdAt = nowIso();
    db.raw
      .prepare(
        `INSERT INTO ics_subscriptions (
          id, kind, label, feed_url, course_mapping_json,
          last_etag, last_synced_at, enabled, created_at
        ) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)`
      )
      .run(
        id,
        input.kind,
        input.label,
        input.feedUrl,
        JSON.stringify(input.courseMapping ?? {}),
        input.enabled === false ? 0 : 1,
        createdAt
      );
    return getSubscription(id)!;
  }

  function updateSubscription(
    id: string,
    patch: UpdateIcsSubscriptionPatch
  ): IcsSubscription | null {
    const existing = getSubscription(id);
    if (!existing) return null;

    db.raw
      .prepare(
        `UPDATE ics_subscriptions SET
          label = ?,
          feed_url = ?,
          course_mapping_json = ?,
          last_etag = ?,
          last_synced_at = ?,
          enabled = ?
        WHERE id = ?`
      )
      .run(
        patch.label ?? existing.label,
        patch.feedUrl ?? existing.feedUrl,
        JSON.stringify(patch.courseMapping ?? existing.courseMapping),
        patch.lastEtag !== undefined ? patch.lastEtag : existing.lastEtag,
        patch.lastSyncedAt !== undefined ? patch.lastSyncedAt : existing.lastSyncedAt,
        (patch.enabled ?? existing.enabled) ? 1 : 0,
        id
      );

    return getSubscription(id);
  }

  function deleteSubscription(id: string): boolean {
    const res = db.raw.prepare('DELETE FROM ics_subscriptions WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  function listSyncedEvents(subscriptionId: string): IcsSyncedEventRecord[] {
    const rows = db.raw
      .prepare(
        'SELECT * FROM ics_synced_events WHERE subscription_id = ? ORDER BY external_uid ASC'
      )
      .all(subscriptionId) as unknown as IcsSyncedEventRow[];
    return rows.map(mapSyncedEvent);
  }

  function upsertSyncedEvent(input: UpsertIcsSyncedEventInput): IcsSyncedEventRecord {
    const seenAt = input.lastSeenAt ?? nowIso();
    db.raw
      .prepare(
        `INSERT INTO ics_synced_events (
          subscription_id, external_uid, entity_type, entity_id, last_hash, last_seen_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(subscription_id, external_uid) DO UPDATE SET
          entity_type = excluded.entity_type,
          entity_id = excluded.entity_id,
          last_hash = excluded.last_hash,
          last_seen_at = excluded.last_seen_at`
      )
      .run(
        input.subscriptionId,
        input.externalUid,
        input.entityType,
        input.entityId,
        input.lastHash,
        seenAt
      );

    const row = db.raw
      .prepare(
        'SELECT * FROM ics_synced_events WHERE subscription_id = ? AND external_uid = ?'
      )
      .get(input.subscriptionId, input.externalUid) as unknown as IcsSyncedEventRow;
    return mapSyncedEvent(row);
  }

  function deleteSyncedEvent(subscriptionId: string, externalUid: string): boolean {
    const res = db.raw
      .prepare('DELETE FROM ics_synced_events WHERE subscription_id = ? AND external_uid = ?')
      .run(subscriptionId, externalUid);
    return Number(res.changes) > 0;
  }

  return {
    listSubscriptions,
    getSubscription,
    createSubscription,
    updateSubscription,
    deleteSubscription,
    listSyncedEvents,
    upsertSyncedEvent,
    deleteSyncedEvent,
  };
}
