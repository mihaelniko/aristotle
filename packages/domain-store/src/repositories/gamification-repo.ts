import type { GamificationEventKind, WeeklyQuestMetricKind } from '@aristotle/shared';
import type { AristotleDb } from '../db.js';
import { newId, nowIso } from '../ids.js';

export const XP_PER_LEVEL = 200;

export const ANTI_GRIND_NOTE =
  'XP is earned only from verified mastery checks, honest focus blocks, Aha! breakthroughs, exam attempts, catch-up resolutions, and weekly quests — never chat spam.';

const RANK_TITLES = [
  'Apprentice',
  'Explorer',
  'Builder',
  'Reasoner',
  'Scholar',
  'Master',
] as const;

const DEFAULT_WEEKLY_QUEST_SPECS: ReadonlyArray<{
  metricKind: WeeklyQuestMetricKind;
  title: string;
  targetCount: number;
  rewardXp: number;
}> = [
  {
    metricKind: 'ConceptsSolidified',
    title: 'Turn 3 concepts Solid or Exam-Ready',
    targetCount: 3,
    rewardXp: 60,
  },
  {
    metricKind: 'ExamQuestionsCompleted',
    title: 'Complete 1 Graded Exam Attempt or Practice Drill',
    targetCount: 1,
    rewardXp: 75,
  },
  {
    metricKind: 'AhaLogged',
    title: 'Log 3 Aha! self-discovery breakthroughs',
    targetCount: 3,
    rewardXp: 45,
  },
  {
    metricKind: 'ActiveSessions',
    title: 'Complete 3 focused study sessions',
    targetCount: 3,
    rewardXp: 50,
  },
];

export interface GamificationEvent {
  id: string;
  kind: GamificationEventKind;
  refId: string;
  xpDelta: number;
  createdAt: string;
}

export interface AwardXpEventInput {
  kind: GamificationEventKind;
  refId: string;
  xpDelta: number;
  createdAt?: string;
}

export interface AwardXpEventResult {
  awarded: boolean;
  xpDelta: number;
  event: GamificationEvent | null;
}

export interface WeeklyQuest {
  id: string;
  isoWeek: string;
  title: string;
  metricKind: WeeklyQuestMetricKind;
  targetCount: number;
  currentCount: number;
  rewardXp: number;
  completedAt: string | null;
  createdAt: string;
}

export type CourseMilestoneTier = 'Started' | 'Quarter' | 'Halfway' | 'ExamReady';

export interface CourseMilestoneProgress {
  courseId: string;
  courseCode: string;
  courseName: string;
  totalConcepts: number;
  solidConcepts: number;
  examReadyConcepts: number;
  masteryPct: number;
  milestoneReached: CourseMilestoneTier;
}

export interface GamificationSummary {
  totalXp: number;
  level: number;
  currentLevelXp: number;
  nextLevelXp: number;
  levelProgressPct: number;
  rankTitle: string;
  isoWeek: string;
  weeklyQuests: WeeklyQuest[];
  courseMilestones: CourseMilestoneProgress[];
  recentEvents: GamificationEvent[];
  antiGrindNote: string;
}

export interface NotificationLogEntry {
  id: string;
  dedupeKey: string;
  title: string;
  body: string;
  sentAt: string;
}

export interface RecordNotificationLogInput {
  dedupeKey: string;
  title: string;
  body: string;
  sentAt: string;
}

export interface RecordNotificationLogResult {
  inserted: boolean;
  entry: NotificationLogEntry | null;
}

export interface GamificationRepo {
  awardXpEvent(input: AwardXpEventInput): AwardXpEventResult;
  ensureWeeklyQuests(nowIsoStr?: string): WeeklyQuest[];
  syncWeeklyQuestsProgress(nowIsoStr?: string): WeeklyQuest[];
  getGamificationSummary(nowIsoStr?: string): GamificationSummary;
  hasNotificationDedupeKey(dedupeKey: string): boolean;
  recordNotificationLog(input: RecordNotificationLogInput): RecordNotificationLogResult;
  listRecentNotifications(limit?: number): NotificationLogEntry[];
}

interface GamificationEventRow {
  id: string;
  kind: GamificationEventKind;
  ref_id: string;
  xp_delta: number;
  created_at: string;
}

interface WeeklyQuestRow {
  id: string;
  iso_week: string;
  title: string;
  metric_kind: WeeklyQuestMetricKind;
  target_count: number;
  current_count: number;
  reward_xp: number;
  completed_at: string | null;
  created_at: string;
}

interface NotificationLogRow {
  id: string;
  dedupe_key: string;
  title: string;
  body: string;
  sent_at: string;
}

interface CourseMilestoneRow {
  course_id: string;
  course_code: string;
  course_name: string;
  total_concepts: number;
  solid_concepts: number;
  exam_ready_concepts: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function normalizeIsoUtc(raw?: string): string {
  if (!raw) return nowIso();
  const parsedMs = Date.parse(raw);
  return Number.isNaN(parsedMs) ? nowIso() : new Date(parsedMs).toISOString();
}

export function getIsoWeekKey(isoStr: string): string {
  const parsedMs = Date.parse(isoStr);
  const dt = Number.isNaN(parsedMs) ? new Date() : new Date(parsedMs);
  const utcDate = new Date(
    Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate())
  );
  const dayNum = utcDate.getUTCDay() || 7;
  utcDate.setUTCDate(utcDate.getUTCDate() + 4 - dayNum);
  const isoYear = utcDate.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNo = Math.ceil(((utcDate.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7);
  return `${isoYear}-W${String(weekNo).padStart(2, '0')}`;
}

export function getIsoWeekBounds(isoWeek: string): { startIso: string; endIso: string } {
  const match = /^(\d{4})-W(\d{2})$/.exec(isoWeek.trim());
  if (!match) {
    throw new Error(`Invalid ISO week key: "${isoWeek}"`);
  }
  const year = Number.parseInt(match[1]!, 10);
  const week = Number.parseInt(match[2]!, 10);
  if (week < 1 || week > 53) {
    throw new Error(`ISO week out of range: "${isoWeek}"`);
  }

  // Jan 4 is always in ISO week 1
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7;
  const week1MondayMs = jan4.getTime() - (jan4Day - 1) * DAY_MS;
  const startMs = week1MondayMs + (week - 1) * 7 * DAY_MS;
  const endMs = startMs + 7 * DAY_MS;

  return {
    startIso: new Date(startMs).toISOString(),
    endIso: new Date(endMs).toISOString(),
  };
}

function mapEventRow(row: GamificationEventRow): GamificationEvent {
  return {
    id: row.id,
    kind: row.kind,
    refId: row.ref_id,
    xpDelta: Number(row.xp_delta),
    createdAt: row.created_at,
  };
}

function mapQuestRow(row: WeeklyQuestRow): WeeklyQuest {
  return {
    id: row.id,
    isoWeek: row.iso_week,
    title: row.title,
    metricKind: row.metric_kind,
    targetCount: Number(row.target_count),
    currentCount: Number(row.current_count),
    rewardXp: Number(row.reward_xp),
    completedAt: row.completed_at,
    createdAt: row.created_at,
  };
}

function mapNotificationRow(row: NotificationLogRow): NotificationLogEntry {
  return {
    id: row.id,
    dedupeKey: row.dedupe_key,
    title: row.title,
    body: row.body,
    sentAt: row.sent_at,
  };
}

function resolveRankTitle(level: number): string {
  const idx = Math.max(0, Math.min(RANK_TITLES.length - 1, level - 1));
  return RANK_TITLES[idx]!;
}

function resolveCourseMilestone(
  totalConcepts: number,
  masteryPct: number
): CourseMilestoneTier {
  if (totalConcepts > 0 && masteryPct >= 85) return 'ExamReady';
  if (totalConcepts > 0 && masteryPct >= 50) return 'Halfway';
  if (totalConcepts > 0 && masteryPct >= 25) return 'Quarter';
  return 'Started';
}

export function createGamificationRepo(db: AristotleDb): GamificationRepo {
  function awardXpEvent(input: AwardXpEventInput): AwardXpEventResult {
    const intDelta = Math.floor(input.xpDelta);
    if (!Number.isFinite(input.xpDelta) || intDelta <= 0) {
      throw new Error('xpDelta must be a positive number');
    }
    const trimmedRef = input.refId.trim();
    if (!trimmedRef) {
      throw new Error('refId must be non-empty');
    }

    const id = newId();
    const createdAt = normalizeIsoUtc(input.createdAt);
    const res = db.raw
      .prepare(
        `INSERT OR IGNORE INTO gamification_events (id, kind, ref_id, xp_delta, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(id, input.kind, trimmedRef, intDelta, createdAt);

    if (Number(res.changes) === 0) {
      return { awarded: false, xpDelta: 0, event: null };
    }

    const row = db.raw
      .prepare('SELECT * FROM gamification_events WHERE id = ?')
      .get(id) as unknown as GamificationEventRow;

    return {
      awarded: true,
      xpDelta: intDelta,
      event: mapEventRow(row),
    };
  }

  function listQuestsForWeek(isoWeek: string): WeeklyQuest[] {
    const rows = db.raw
      .prepare('SELECT * FROM weekly_quests WHERE iso_week = ? ORDER BY rowid ASC')
      .all(isoWeek) as unknown as WeeklyQuestRow[];
    return rows.map(mapQuestRow);
  }

  function ensureWeeklyQuests(nowIsoStr?: string): WeeklyQuest[] {
    const normalizedNow = normalizeIsoUtc(nowIsoStr);
    const isoWeek = getIsoWeekKey(normalizedNow);
    return db.withTransaction(() => {
      const existing = listQuestsForWeek(isoWeek);
      if (existing.length > 0) {
        return existing;
      }

      const insertStmt = db.raw.prepare(
        `INSERT INTO weekly_quests (
          id, iso_week, title, metric_kind, target_count, current_count, reward_xp, completed_at, created_at
        ) VALUES (?, ?, ?, ?, ?, 0, ?, NULL, ?)`
      );

      for (const spec of DEFAULT_WEEKLY_QUEST_SPECS) {
        insertStmt.run(
          newId(),
          isoWeek,
          spec.title,
          spec.metricKind,
          spec.targetCount,
          spec.rewardXp,
          normalizedNow
        );
      }

      return listQuestsForWeek(isoWeek);
    });
  }

  function syncWeeklyQuestsProgress(nowIsoStr?: string): WeeklyQuest[] {
    const normalizedNow = normalizeIsoUtc(nowIsoStr);
    const isoWeek = getIsoWeekKey(normalizedNow);
    const { startIso, endIso } = getIsoWeekBounds(isoWeek);

    return db.withTransaction(() => {
      const quests = ensureWeeklyQuests(normalizedNow);

      const conceptsSolidified = Number(
        (
          db.raw
            .prepare(
              `SELECT COUNT(DISTINCT concept_id) AS cnt
               FROM mastery_check_events
               WHERE outcome = 'Pass'
                 AND new_state IN ('Solid', 'ExamReady')
                 AND created_at >= ?
                 AND created_at < ?`
            )
            .get(startIso, endIso) as unknown as { cnt: number }
        )?.cnt ?? 0
      );

      const examQuestionsCompleted = Number(
        (
          db.raw
            .prepare(
              `SELECT COUNT(DISTINCT id) AS cnt
               FROM exam_attempts
               WHERE status IN ('Submitted', 'Graded')
                 AND COALESCE(submitted_at, updated_at) >= ?
                 AND COALESCE(submitted_at, updated_at) < ?`
            )
            .get(startIso, endIso) as unknown as { cnt: number }
        )?.cnt ?? 0
      );

      const ahaLogged = Number(
        (
          db.raw
            .prepare(
              `SELECT COUNT(DISTINCT id) AS cnt
               FROM aha_entries
               WHERE created_at >= ?
                 AND created_at < ?`
            )
            .get(startIso, endIso) as unknown as { cnt: number }
        )?.cnt ?? 0
      );

      const activeSessions = Number(
        (
          db.raw
            .prepare(
              `SELECT COUNT(DISTINCT id) AS cnt
               FROM study_sessions
               WHERE status = 'Completed'
                 AND (active_focus_sec >= 600 OR mode = 'LowEnergyWin')
                 AND COALESCE(ended_at, updated_at) >= ?
                 AND COALESCE(ended_at, updated_at) < ?`
            )
            .get(startIso, endIso) as unknown as { cnt: number }
        )?.cnt ?? 0
      );

      const metricCounts: Record<WeeklyQuestMetricKind, number> = {
        ConceptsSolidified: conceptsSolidified,
        ExamQuestionsCompleted: examQuestionsCompleted,
        AhaLogged: ahaLogged,
        ActiveSessions: activeSessions,
      };

      const updateCountStmt = db.raw.prepare(
        'UPDATE weekly_quests SET current_count = ? WHERE id = ?'
      );
      const completeQuestStmt = db.raw.prepare(
        'UPDATE weekly_quests SET current_count = ?, completed_at = ? WHERE id = ?'
      );

      for (const quest of quests) {
        const count = metricCounts[quest.metricKind] ?? 0;
        if (count >= quest.targetCount && quest.completedAt === null) {
          completeQuestStmt.run(count, normalizedNow, quest.id);
          awardXpEvent({
            kind: 'QuestCompleted',
            refId: quest.id,
            xpDelta: quest.rewardXp,
            createdAt: normalizedNow,
          });
        } else if (count !== quest.currentCount) {
          updateCountStmt.run(count, quest.id);
        }
      }

      return listQuestsForWeek(isoWeek);
    });
  }

  function getGamificationSummary(nowIsoStr?: string): GamificationSummary {
    const normalizedNow = normalizeIsoUtc(nowIsoStr);
    const isoWeek = getIsoWeekKey(normalizedNow);
    const weeklyQuests = syncWeeklyQuestsProgress(normalizedNow);

    const totalXpRow = db.raw
      .prepare('SELECT COALESCE(SUM(xp_delta), 0) AS total FROM gamification_events')
      .get() as unknown as { total: number };
    const totalXp = Number(totalXpRow?.total ?? 0);

    const level = Math.floor(totalXp / XP_PER_LEVEL) + 1;
    const currentLevelXp = totalXp % XP_PER_LEVEL;
    const nextLevelXp = XP_PER_LEVEL;
    const levelProgressPct = Math.round((currentLevelXp / XP_PER_LEVEL) * 100);
    const rankTitle = resolveRankTitle(level);

    const courseRows = db.raw
      .prepare(
        `SELECT
           c.id AS course_id,
           c.code AS course_code,
           c.name AS course_name,
           COUNT(cn.id) AS total_concepts,
           SUM(CASE WHEN cn.mastery_state = 'Solid' THEN 1 ELSE 0 END) AS solid_concepts,
           SUM(CASE WHEN cn.mastery_state = 'ExamReady' THEN 1 ELSE 0 END) AS exam_ready_concepts
         FROM courses c
         LEFT JOIN concept_nodes cn ON cn.course_id = c.id
         WHERE c.archived = 0
         GROUP BY c.id
         ORDER BY c.code ASC`
      )
      .all() as unknown as CourseMilestoneRow[];

    const courseMilestones: CourseMilestoneProgress[] = courseRows.map((row) => {
      const totalConcepts = Number(row.total_concepts ?? 0);
      const solidConcepts = Number(row.solid_concepts ?? 0);
      const examReadyConcepts = Number(row.exam_ready_concepts ?? 0);
      const verifiedCount = solidConcepts + examReadyConcepts;
      const masteryPct =
        totalConcepts > 0 ? Math.round((verifiedCount / totalConcepts) * 100) : 0;

      return {
        courseId: row.course_id,
        courseCode: row.course_code,
        courseName: row.course_name,
        totalConcepts,
        solidConcepts,
        examReadyConcepts,
        masteryPct,
        milestoneReached: resolveCourseMilestone(totalConcepts, masteryPct),
      };
    });

    const recentRows = db.raw
      .prepare(
        'SELECT * FROM gamification_events ORDER BY created_at DESC, rowid DESC LIMIT 15'
      )
      .all() as unknown as GamificationEventRow[];

    return {
      totalXp,
      level,
      currentLevelXp,
      nextLevelXp,
      levelProgressPct,
      rankTitle,
      isoWeek,
      weeklyQuests,
      courseMilestones,
      recentEvents: recentRows.map(mapEventRow),
      antiGrindNote: ANTI_GRIND_NOTE,
    };
  }

  function hasNotificationDedupeKey(dedupeKey: string): boolean {
    const row = db.raw
      .prepare('SELECT 1 AS found FROM notification_log WHERE dedupe_key = ?')
      .get(dedupeKey) as unknown as { found: number } | undefined;
    return Boolean(row?.found);
  }

  function recordNotificationLog(
    input: RecordNotificationLogInput
  ): RecordNotificationLogResult {
    const id = newId();
    const res = db.raw
      .prepare(
        `INSERT OR IGNORE INTO notification_log (id, dedupe_key, title, body, sent_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(id, input.dedupeKey, input.title, input.body, input.sentAt);

    if (Number(res.changes) === 0) {
      return { inserted: false, entry: null };
    }

    const row = db.raw
      .prepare('SELECT * FROM notification_log WHERE id = ?')
      .get(id) as unknown as NotificationLogRow;

    return {
      inserted: true,
      entry: mapNotificationRow(row),
    };
  }

  function listRecentNotifications(limit = 20): NotificationLogEntry[] {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = db.raw
      .prepare('SELECT * FROM notification_log ORDER BY sent_at DESC, rowid DESC LIMIT ?')
      .all(safeLimit) as unknown as NotificationLogRow[];
    return rows.map(mapNotificationRow);
  }

  return {
    awardXpEvent,
    ensureWeeklyQuests,
    syncWeeklyQuestsProgress,
    getGamificationSummary,
    hasNotificationDedupeKey,
    recordNotificationLog,
    listRecentNotifications,
  };
}
