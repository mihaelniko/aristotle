import type {
  AllowedAids,
  AssignmentPlatform,
  AssignmentStatus,
  CatchUpKind,
  CatchUpStatus,
  DblStatus,
  ExamKind,
  ExamStatus,
  LearnerProfileAdditionType,
  LectureStatus,
  MasteryState,
  TriageTier,
} from '@aristotle/shared';
import { rankCatchUpItems } from '../calculators/catchup.js';
import {
  computeExamReadiness,
  type ExamReadinessBreakdown,
} from '../calculators/readiness.js';
import { advanceStreakLedger, type StreakRow } from '../calculators/streaks.js';
import type { AristotleDb } from '../db.js';
import { newId, nowIso } from '../ids.js';

export interface CatchUpItem {
  id: string;
  courseId: string;
  kind: CatchUpKind;
  refType: string | null;
  refId: string | null;
  description: string;
  triageTier: TriageTier;
  estMinutes: number;
  status: CatchUpStatus;
  scheduledFor: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RankedCatchUpItem extends CatchUpItem {
  examLinked: boolean;
  prerequisiteCount: number;
  examYieldWeight: number;
}

export interface AddCatchUpItemInput {
  courseId: string;
  kind: CatchUpKind;
  refType?: string | null;
  refId?: string | null;
  description: string;
  triageTier?: TriageTier;
  estMinutes?: number;
  status?: CatchUpStatus;
  scheduledFor?: string | null;
}

export interface CatchUpListFilters {
  courseId?: string;
  status?: CatchUpStatus;
  triageTier?: TriageTier;
}

export interface UpdateCatchUpItemPatch {
  description?: string;
  triageTier?: TriageTier;
  estMinutes?: number;
  status?: CatchUpStatus;
  scheduledFor?: string | null;
  resolvedAt?: string | null;
}

export interface LearnerBlindSpot {
  courseCode?: string;
  domain: string;
  description: string;
  observedAt: string;
}

export interface LearnerPacingProfile {
  preferredStepMinutes: number;
  comfortableSessionMinutes: number;
  warmupConcepts: number;
}

export interface LearnerQuietHours {
  enabled: boolean;
  start: string;
  end: string;
}

export interface LearnerNotificationPrefs {
  enabled: boolean;
  deadlineLeadHours: number;
  inactivityDays: number;
}

export interface LearnerProfile {
  id: 1;
  effectivePatterns: string[];
  avoidPatterns: string[];
  blindSpots: LearnerBlindSpot[];
  pacingProfile: LearnerPacingProfile;
  dailyGoalMin: number;
  idleTimeoutSec: number;
  quietHours: LearnerQuietHours;
  notificationPrefs: LearnerNotificationPrefs;
  updatedAt: string;
}

export interface UpdateLearnerProfilePatch {
  effectivePatterns?: string[];
  avoidPatterns?: string[];
  blindSpots?: LearnerBlindSpot[];
  pacingProfile?: Partial<LearnerPacingProfile>;
  dailyGoalMin?: number;
  idleTimeoutSec?: number;
  quietHours?: Partial<LearnerQuietHours>;
  notificationPrefs?: Partial<LearnerNotificationPrefs>;
}

export interface StreakSummary extends StreakRow {
  dailyGoalMin: number;
  totalXp: number;
}

export interface InactivitySummary {
  lastActiveDayDate: string | null;
  inactiveDays: number;
  openCatchUpCount: number;
  shouldOfferTriage: boolean;
}

export interface TodayQueueLecture {
  id: string;
  courseId: string;
  courseCode: string;
  courseName: string;
  weekNumber: number;
  title: string;
  scheduledAt: string | null;
  status: LectureStatus;
}

export interface TodayQueueAssignment {
  id: string;
  courseId: string;
  courseCode: string;
  title: string;
  dueAt: string;
  weightPct: number;
  platform: AssignmentPlatform;
  status: AssignmentStatus;
}

export interface TodayQueueDblMilestone {
  id: string;
  courseId: string;
  courseCode: string;
  title: string;
  dueAt: string;
  status: DblStatus;
}

export interface TodayQueueExamPriorityConcept {
  conceptId: string;
  title: string;
  masteryState: MasteryState;
  examYieldWeight: number;
}

export interface TodayQueueExamPrepBlock {
  examId: string;
  courseId: string;
  courseCode: string;
  title: string;
  kind: ExamKind;
  examAt: string;
  allowedAids: AllowedAids;
  status: ExamStatus;
  daysRemaining: number;
  rampUpLeadDays: number;
  recommendedMode: 'ExamPrepCoached' | 'ExamPrepTimedSimulation';
  priorityDrillConcepts: TodayQueueExamPriorityConcept[];
  readiness: ExamReadinessBreakdown;
}

export interface TodayQueueDueRecall {
  conceptId: string;
  courseId: string;
  courseCode: string;
  title: string;
  masteryState: MasteryState;
  nextReviewAt: string;
  examYieldWeight: number;
}

export interface TodayStudyQueue {
  generatedAt: string;
  dayDate: string;
  todaysLectures: TodayQueueLecture[];
  urgentAssignments: TodayQueueAssignment[];
  urgentDblMilestones: TodayQueueDblMilestone[];
  examPrepBlocks: TodayQueueExamPrepBlock[];
  dueRecalls: TodayQueueDueRecall[];
  topCatchUpItem: RankedCatchUpItem | null;
  weeklyActiveMinutes: number;
  quartileActiveMinutes: number;
  streak: StreakSummary;
}

interface CatchUpRow {
  id: string;
  course_id: string;
  kind: CatchUpKind;
  ref_type: string | null;
  ref_id: string | null;
  description: string;
  triage_tier: TriageTier;
  est_minutes: number;
  status: CatchUpStatus;
  scheduled_for: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

interface LearnerProfileRow {
  id: number;
  effective_patterns_json: string;
  avoid_patterns_json: string;
  blind_spots_json: string;
  pacing_profile_json: string;
  daily_goal_min: number;
  idle_timeout_sec: number;
  quiet_hours_json: string;
  notification_prefs_json: string;
  updated_at: string;
}

interface StreakDbRow {
  day_date: string;
  active_study_sec: number;
  win_session_completed: number;
  daily_goal_met: number;
  freeze_token_used: number;
  freeze_tokens_balance: number;
  streak_count: number;
  xp_earned: number;
  updated_at: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapCatchUpRow(row: CatchUpRow): CatchUpItem {
  return {
    id: row.id,
    courseId: row.course_id,
    kind: row.kind,
    refType: row.ref_type,
    refId: row.ref_id,
    description: row.description,
    triageTier: row.triage_tier,
    estMinutes: row.est_minutes,
    status: row.status,
    scheduledFor: row.scheduled_for,
    resolvedAt: row.resolved_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapStreakRow(row: StreakDbRow): StreakRow {
  return {
    dayDate: row.day_date,
    activeStudySec: row.active_study_sec,
    winSessionCompleted: row.win_session_completed === 1,
    dailyGoalMet: row.daily_goal_met === 1,
    freezeTokenUsed: row.freeze_token_used === 1,
    freezeTokensBalance: row.freeze_tokens_balance,
    streakCount: row.streak_count,
    xpEarned: row.xp_earned,
  };
}

function mapLearnerProfileRow(row: LearnerProfileRow): LearnerProfile {
  return {
    id: 1,
    effectivePatterns: parseJson<string[]>(row.effective_patterns_json, []),
    avoidPatterns: parseJson<string[]>(row.avoid_patterns_json, []),
    blindSpots: parseJson<LearnerBlindSpot[]>(row.blind_spots_json, []),
    pacingProfile: parseJson<LearnerPacingProfile>(row.pacing_profile_json, {
      preferredStepMinutes: 8,
      comfortableSessionMinutes: 45,
      warmupConcepts: 2,
    }),
    dailyGoalMin: row.daily_goal_min,
    idleTimeoutSec: row.idle_timeout_sec,
    quietHours: parseJson<LearnerQuietHours>(row.quiet_hours_json, {
      enabled: true,
      start: '22:30',
      end: '08:30',
    }),
    notificationPrefs: parseJson<LearnerNotificationPrefs>(row.notification_prefs_json, {
      enabled: true,
      deadlineLeadHours: 24,
      inactivityDays: 3,
    }),
    updatedAt: row.updated_at,
  };
}

function startOfIsoWeekUtc(nowMs: number): string {
  const d = new Date(nowMs);
  const utcDay = d.getUTCDay(); // 0=Sun, 1=Mon, ...
  const diffToMonday = utcDay === 0 ? 6 : utcDay - 1;
  const mondayMs =
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - diffToMonday * DAY_MS;
  return new Date(mondayMs).toISOString();
}

export interface QueueRepo {
  addCatchUpItem(input: AddCatchUpItemInput): CatchUpItem;
  listCatchUpItems(filters?: CatchUpListFilters): CatchUpItem[];
  updateCatchUpItem(id: string, patch: UpdateCatchUpItemPatch): CatchUpItem | null;
  getRankedCatchUpItems(courseId?: string): RankedCatchUpItem[];

  getLearnerProfile(): LearnerProfile;
  updateLearnerProfile(patch: UpdateLearnerProfilePatch): LearnerProfile;
  appendLearnerObservation(
    additionType: LearnerProfileAdditionType,
    observation: string,
    domain?: string,
    courseCode?: string
  ): LearnerProfile;

  getStreakSummary(dayDate: string): StreakSummary;
  listRecentStreakDays(limit?: number): StreakRow[];
  getInactivitySummary(nowIsoStr: string): InactivitySummary;
  seedStreakLedgerDay(
    row: StreakRow,
    options?: { clearAfterDayDate?: boolean }
  ): StreakRow;
  recordDailyStudyActivity(
    dayDate: string,
    activeSecDelta: number,
    winSessionCompleted: boolean,
    xpDelta?: number
  ): StreakRow;

  buildTodayQueue(nowIsoStr: string): TodayStudyQueue;
}

export function createQueueRepo(db: AristotleDb): QueueRepo {
  // ── Catch-Up Items ────────────────────────────────────────────────────────
  function addCatchUpItem(input: AddCatchUpItemInput): CatchUpItem {
    const id = newId();
    const now = nowIso();
    db.raw
      .prepare(
        `INSERT INTO catchup_items (
          id, course_id, kind, ref_type, ref_id, description,
          triage_tier, est_minutes, status, scheduled_for,
          resolved_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
      )
      .run(
        id,
        input.courseId,
        input.kind,
        input.refType ?? null,
        input.refId ?? null,
        input.description,
        input.triageTier ?? 'Important',
        input.estMinutes ?? 20,
        input.status ?? 'Open',
        input.scheduledFor ?? null,
        now,
        now
      );
    const row = db.raw
      .prepare('SELECT * FROM catchup_items WHERE id = ?')
      .get(id) as unknown as CatchUpRow;
    return mapCatchUpRow(row);
  }

  function listCatchUpItems(filters?: CatchUpListFilters): CatchUpItem[] {
    const conditions: string[] = [];
    const params: string[] = [];

    if (filters?.courseId) {
      conditions.push('course_id = ?');
      params.push(filters.courseId);
    }
    if (filters?.status) {
      conditions.push('status = ?');
      params.push(filters.status);
    }
    if (filters?.triageTier) {
      conditions.push('triage_tier = ?');
      params.push(filters.triageTier);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db.raw
      .prepare(`SELECT * FROM catchup_items ${whereClause} ORDER BY created_at ASC, id ASC`)
      .all(...params) as unknown as CatchUpRow[];
    return rows.map(mapCatchUpRow);
  }

  function updateCatchUpItem(id: string, patch: UpdateCatchUpItemPatch): CatchUpItem | null {
    return db.withTransaction(() => {
      const existingRow = db.raw
        .prepare('SELECT * FROM catchup_items WHERE id = ?')
        .get(id) as unknown as CatchUpRow | undefined;
      if (!existingRow) return null;

      const existing = mapCatchUpRow(existingRow);
      const now = nowIso();
      const nextStatus = patch.status ?? existing.status;
      const nextResolvedAt =
        patch.resolvedAt !== undefined
          ? patch.resolvedAt
          : nextStatus === 'Resolved' && !existing.resolvedAt
            ? now
            : existing.resolvedAt;

      db.raw
        .prepare(
          `UPDATE catchup_items SET
            description = ?, triage_tier = ?, est_minutes = ?,
            status = ?, scheduled_for = ?, resolved_at = ?, updated_at = ?
          WHERE id = ?`
        )
        .run(
          patch.description ?? existing.description,
          patch.triageTier ?? existing.triageTier,
          patch.estMinutes ?? existing.estMinutes,
          nextStatus,
          patch.scheduledFor !== undefined ? patch.scheduledFor : existing.scheduledFor,
          nextResolvedAt,
          now,
          id
        );

      if (nextStatus === 'Resolved' && existing.status !== 'Resolved') {
        db.raw
          .prepare(
            `INSERT OR IGNORE INTO gamification_events (id, kind, ref_id, xp_delta, created_at)
             VALUES (?, 'CatchUpResolved', ?, 20, ?)`
          )
          .run(newId(), id, now);
      }

      const updatedRow = db.raw
        .prepare('SELECT * FROM catchup_items WHERE id = ?')
        .get(id) as unknown as CatchUpRow;
      return mapCatchUpRow(updatedRow);
    });
  }

  function getRankedCatchUpItems(courseId?: string): RankedCatchUpItem[] {
    const items = listCatchUpItems({ courseId, status: 'Open' });
    if (items.length === 0) {
      return [];
    }

    const examLectureStmt = db.raw.prepare(
      `SELECT 1 AS hit FROM exam_lectures el
       INNER JOIN exams e ON e.id = el.exam_id
       WHERE el.lecture_id = ? AND e.status IN ('Upcoming', 'InRampUp')
       LIMIT 1`
    );
    const examConceptStmt = db.raw.prepare(
      `SELECT 1 AS hit FROM exam_concepts ec
       INNER JOIN exams e ON e.id = ec.exam_id
       WHERE ec.concept_id = ? AND e.status IN ('Upcoming', 'InRampUp')
       LIMIT 1`
    );
    const courseExamStmt = db.raw.prepare(
      `SELECT 1 AS hit FROM exams
       WHERE course_id = ? AND status IN ('Upcoming', 'InRampUp')
       LIMIT 1`
    );
    const conceptStatsStmt = db.raw.prepare(
      `SELECT
        cn.exam_yield_weight AS yield_weight,
        (SELECT COUNT(*) FROM concept_edges ce WHERE ce.prerequisite_id = cn.id) AS dependent_count
       FROM concept_nodes cn
       WHERE cn.id = ?`
    );

    const enriched: RankedCatchUpItem[] = items.map((item) => {
      let examLinked = false;
      let prerequisiteCount = 0;
      let examYieldWeight = 0;

      if (item.refType === 'lecture' && item.refId) {
        examLinked = Boolean(examLectureStmt.get(item.refId));
      } else if (item.refType === 'concept' && item.refId) {
        examLinked = Boolean(examConceptStmt.get(item.refId));
        const stats = conceptStatsStmt.get(item.refId) as
          | { yield_weight: number; dependent_count: number }
          | undefined;
        if (stats) {
          examYieldWeight = stats.yield_weight;
          prerequisiteCount = stats.dependent_count;
        }
      } else if (item.kind === 'UnreviewedExamMistake') {
        examLinked = true;
      } else {
        examLinked = Boolean(courseExamStmt.get(item.courseId));
      }

      return {
        ...item,
        examLinked,
        prerequisiteCount,
        examYieldWeight,
      };
    });

    return rankCatchUpItems(enriched);
  }

  // ── Learner Profile ───────────────────────────────────────────────────────
  function getLearnerProfile(): LearnerProfile {
    const row = db.raw
      .prepare('SELECT * FROM learner_profile WHERE id = 1')
      .get() as unknown as LearnerProfileRow | undefined;
    if (!row) {
      const now = nowIso();
      db.raw
        .prepare('INSERT OR IGNORE INTO learner_profile (id, updated_at) VALUES (1, ?)')
        .run(now);
      const seeded = db.raw
        .prepare('SELECT * FROM learner_profile WHERE id = 1')
        .get() as unknown as LearnerProfileRow;
      return mapLearnerProfileRow(seeded);
    }
    return mapLearnerProfileRow(row);
  }

  function updateLearnerProfile(patch: UpdateLearnerProfilePatch): LearnerProfile {
    const existing = getLearnerProfile();
    const now = nowIso();
    const nextPacing: LearnerPacingProfile = {
      ...existing.pacingProfile,
      ...(patch.pacingProfile ?? {}),
    };
    const nextQuietHours: LearnerQuietHours = {
      ...existing.quietHours,
      ...(patch.quietHours ?? {}),
    };
    const nextNotificationPrefs: LearnerNotificationPrefs = {
      ...existing.notificationPrefs,
      ...(patch.notificationPrefs ?? {}),
    };

    db.raw
      .prepare(
        `UPDATE learner_profile SET
          effective_patterns_json = ?,
          avoid_patterns_json = ?,
          blind_spots_json = ?,
          pacing_profile_json = ?,
          daily_goal_min = ?,
          idle_timeout_sec = ?,
          quiet_hours_json = ?,
          notification_prefs_json = ?,
          updated_at = ?
        WHERE id = 1`
      )
      .run(
        JSON.stringify(patch.effectivePatterns ?? existing.effectivePatterns),
        JSON.stringify(patch.avoidPatterns ?? existing.avoidPatterns),
        JSON.stringify(patch.blindSpots ?? existing.blindSpots),
        JSON.stringify(nextPacing),
        patch.dailyGoalMin ?? existing.dailyGoalMin,
        patch.idleTimeoutSec ?? existing.idleTimeoutSec,
        JSON.stringify(nextQuietHours),
        JSON.stringify(nextNotificationPrefs),
        now
      );

    return getLearnerProfile();
  }

  function appendLearnerObservation(
    additionType: LearnerProfileAdditionType,
    observation: string,
    domain?: string,
    courseCode?: string
  ): LearnerProfile {
    const trimmed = observation.trim();
    if (!trimmed) {
      return getLearnerProfile();
    }

    return db.withTransaction(() => {
      const profile = getLearnerProfile();
      const normalizedKey = trimmed.toLowerCase();

      if (additionType === 'EffectivePattern') {
        const exists = profile.effectivePatterns.some(
          (entry) => entry.trim().toLowerCase() === normalizedKey
        );
        if (exists) return profile;
        return updateLearnerProfile({
          effectivePatterns: [...profile.effectivePatterns, trimmed],
        });
      }

      if (additionType === 'AvoidPattern') {
        const exists = profile.avoidPatterns.some(
          (entry) => entry.trim().toLowerCase() === normalizedKey
        );
        if (exists) return profile;
        return updateLearnerProfile({
          avoidPatterns: [...profile.avoidPatterns, trimmed],
        });
      }

      const normalizedDomain = (domain ?? 'general').trim().toLowerCase();
      const exists = profile.blindSpots.some(
        (spot) =>
          spot.description.trim().toLowerCase() === normalizedKey &&
          spot.domain.trim().toLowerCase() === normalizedDomain
      );
      if (exists) return profile;

      const newSpot: LearnerBlindSpot = {
        ...(courseCode ? { courseCode } : {}),
        domain: (domain ?? 'general').trim() || 'general',
        description: trimmed,
        observedAt: nowIso(),
      };
      return updateLearnerProfile({
        blindSpots: [...profile.blindSpots, newSpot],
      });
    });
  }

  // ── Streak Ledger ─────────────────────────────────────────────────────────
  function getTotalXp(): number {
    const row = db.raw
      .prepare('SELECT COALESCE(SUM(xp_delta), 0) AS total FROM gamification_events')
      .get() as unknown as { total: number };
    return Number(row?.total ?? 0);
  }

  function getStreakSummary(dayDate: string): StreakSummary {
    const profile = getLearnerProfile();
    const totalXp = getTotalXp();

    const todayRow = db.raw
      .prepare('SELECT * FROM streak_ledger WHERE day_date = ?')
      .get(dayDate) as unknown as StreakDbRow | undefined;

    if (todayRow) {
      return {
        ...mapStreakRow(todayRow),
        dailyGoalMin: profile.dailyGoalMin,
        totalXp,
      };
    }

    const prevRow = db.raw
      .prepare('SELECT * FROM streak_ledger WHERE day_date < ? ORDER BY day_date DESC LIMIT 1')
      .get(dayDate) as unknown as StreakDbRow | undefined;

    if (!prevRow) {
      return {
        dayDate,
        activeStudySec: 0,
        winSessionCompleted: false,
        dailyGoalMet: false,
        freezeTokenUsed: false,
        freezeTokensBalance: 0,
        streakCount: 0,
        xpEarned: 0,
        dailyGoalMin: profile.dailyGoalMin,
        totalXp,
      };
    }

    const prev = mapStreakRow(prevRow);
    const prevMs = Date.parse(`${prev.dayDate}T00:00:00Z`);
    const todayMs = Date.parse(`${dayDate}T00:00:00Z`);
    const dayDiff = !Number.isNaN(prevMs) && !Number.isNaN(todayMs)
      ? Math.round((todayMs - prevMs) / DAY_MS)
      : 1;

    let streakCount = prev.streakCount;
    let freezeTokensBalance = prev.freezeTokensBalance;
    let freezeTokenUsed = false;

    if (dayDiff > 1) {
      const missedIntermediateDays = dayDiff - 1;
      if (streakCount > 0) {
        if (missedIntermediateDays <= freezeTokensBalance) {
          freezeTokensBalance -= missedIntermediateDays;
          freezeTokenUsed = true;
        } else {
          freezeTokensBalance = 0;
          streakCount = 0;
        }
      }
    }

    return {
      dayDate,
      activeStudySec: 0,
      winSessionCompleted: false,
      dailyGoalMet: false,
      freezeTokenUsed,
      freezeTokensBalance,
      streakCount,
      xpEarned: 0,
      dailyGoalMin: profile.dailyGoalMin,
      totalXp,
    };
  }

  function listRecentStreakDays(limit = 14): StreakRow[] {
    const safeLimit = Math.max(1, Math.min(90, Math.floor(limit)));
    const rows = db.raw
      .prepare('SELECT * FROM streak_ledger ORDER BY day_date DESC LIMIT ?')
      .all(safeLimit) as unknown as StreakDbRow[];
    return rows.map(mapStreakRow).reverse();
  }

  function getInactivitySummary(nowIsoStr: string): InactivitySummary {
    const dayDate = nowIsoStr.slice(0, 10);
    const todayMs = Date.parse(`${dayDate}T00:00:00Z`);

    const latestStreakRow = db.raw
      .prepare(
        `SELECT day_date FROM streak_ledger
         WHERE day_date <= ?
           AND (active_study_sec > 0 OR win_session_completed = 1 OR daily_goal_met = 1)
         ORDER BY day_date DESC
         LIMIT 1`
      )
      .get(dayDate) as unknown as { day_date: string } | undefined;

    let lastActiveDayDate: string | null = latestStreakRow?.day_date ?? null;

    if (!lastActiveDayDate) {
      const latestSessionRow = db.raw
        .prepare(
          `SELECT MAX(COALESCE(last_activity_at, started_at)) AS ts
           FROM study_sessions
           WHERE substr(COALESCE(last_activity_at, started_at), 1, 10) <= ?`
        )
        .get(dayDate) as unknown as { ts: string | null } | undefined;

      const latestTimeLogRow = db.raw
        .prepare(
          `SELECT MAX(started_at) AS ts
           FROM time_log_slices
           WHERE substr(started_at, 1, 10) <= ?`
        )
        .get(dayDate) as unknown as { ts: string | null } | undefined;

      const candidates = [latestSessionRow?.ts, latestTimeLogRow?.ts]
        .filter((ts): ts is string => typeof ts === 'string' && ts.length >= 10)
        .map((ts) => ts.slice(0, 10))
        .filter((d) => d <= dayDate)
        .sort();

      if (candidates.length > 0) {
        lastActiveDayDate = candidates[candidates.length - 1] ?? null;
      }
    }

    let inactiveDays = 0;
    if (lastActiveDayDate) {
      const lastActiveMs = Date.parse(`${lastActiveDayDate}T00:00:00Z`);
      if (!Number.isNaN(todayMs) && !Number.isNaN(lastActiveMs)) {
        inactiveDays = Math.max(0, Math.round((todayMs - lastActiveMs) / DAY_MS));
      }
    }

    const openCatchUpRow = db.raw
      .prepare("SELECT COUNT(*) AS cnt FROM catchup_items WHERE status = 'Open'")
      .get() as unknown as { cnt: number };
    const openCatchUpCount = Number(openCatchUpRow?.cnt ?? 0);

    return {
      lastActiveDayDate,
      inactiveDays,
      openCatchUpCount,
      shouldOfferTriage: openCatchUpCount >= 3 || inactiveDays >= 3,
    };
  }

  function seedStreakLedgerDay(
    row: StreakRow,
    options?: { clearAfterDayDate?: boolean }
  ): StreakRow {
    return db.withTransaction(() => {
      if (options?.clearAfterDayDate) {
        db.raw.prepare('DELETE FROM streak_ledger WHERE day_date > ?').run(row.dayDate);
      }

      const clampedBalance = Math.min(2, Math.max(0, Math.floor(row.freezeTokensBalance)));
      const now = nowIso();
      db.raw
        .prepare(
          `INSERT INTO streak_ledger (
            day_date, active_study_sec, win_session_completed, daily_goal_met,
            freeze_token_used, freeze_tokens_balance, streak_count, xp_earned, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(day_date) DO UPDATE SET
            active_study_sec = excluded.active_study_sec,
            win_session_completed = excluded.win_session_completed,
            daily_goal_met = excluded.daily_goal_met,
            freeze_token_used = excluded.freeze_token_used,
            freeze_tokens_balance = excluded.freeze_tokens_balance,
            streak_count = excluded.streak_count,
            xp_earned = excluded.xp_earned,
            updated_at = excluded.updated_at`
        )
        .run(
          row.dayDate,
          Math.max(0, Math.floor(row.activeStudySec)),
          row.winSessionCompleted ? 1 : 0,
          row.dailyGoalMet ? 1 : 0,
          row.freezeTokenUsed ? 1 : 0,
          clampedBalance,
          Math.max(0, Math.floor(row.streakCount)),
          Math.max(0, Math.floor(row.xpEarned)),
          now
        );

      const saved = db.raw
        .prepare('SELECT * FROM streak_ledger WHERE day_date = ?')
        .get(row.dayDate) as unknown as StreakDbRow;
      return mapStreakRow(saved);
    });
  }

  function recordDailyStudyActivity(
    dayDate: string,
    activeSecDelta: number,
    winSessionCompleted: boolean,
    xpDelta = 0
  ): StreakRow {
    return db.withTransaction(() => {
      const profile = getLearnerProfile();
      const existingRow = db.raw
        .prepare('SELECT * FROM streak_ledger WHERE day_date = ?')
        .get(dayDate) as unknown as StreakDbRow | undefined;
      const prevRow = db.raw
        .prepare('SELECT * FROM streak_ledger WHERE day_date < ? ORDER BY day_date DESC LIMIT 1')
        .get(dayDate) as unknown as StreakDbRow | undefined;

      const existing = existingRow ? mapStreakRow(existingRow) : null;
      const prev = prevRow ? mapStreakRow(prevRow) : null;

      const nextActiveSec = (existing?.activeStudySec ?? 0) + Math.max(0, Math.floor(activeSecDelta));
      const nextWinCompleted = (existing?.winSessionCompleted ?? false) || winSessionCompleted;
      const nextXpEarned = (existing?.xpEarned ?? 0) + Math.max(0, Math.floor(xpDelta));

      const computed = advanceStreakLedger(prev, {
        dayDate,
        activeStudySec: nextActiveSec,
        winSessionCompleted: nextWinCompleted,
        dailyGoalMin: profile.dailyGoalMin,
        xpEarned: nextXpEarned,
      });

      const now = nowIso();
      db.raw
        .prepare(
          `INSERT INTO streak_ledger (
            day_date, active_study_sec, win_session_completed, daily_goal_met,
            freeze_token_used, freeze_tokens_balance, streak_count, xp_earned, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(day_date) DO UPDATE SET
            active_study_sec = excluded.active_study_sec,
            win_session_completed = excluded.win_session_completed,
            daily_goal_met = excluded.daily_goal_met,
            freeze_token_used = excluded.freeze_token_used,
            freeze_tokens_balance = excluded.freeze_tokens_balance,
            streak_count = excluded.streak_count,
            xp_earned = excluded.xp_earned,
            updated_at = excluded.updated_at`
        )
        .run(
          computed.dayDate,
          computed.activeStudySec,
          computed.winSessionCompleted ? 1 : 0,
          computed.dailyGoalMet ? 1 : 0,
          computed.freezeTokenUsed ? 1 : 0,
          computed.freezeTokensBalance,
          computed.streakCount,
          computed.xpEarned,
          now
        );

      return computed;
    });
  }

  // ── Today's Study Queue Composer ──────────────────────────────────────────
  function buildTodayQueue(nowIsoStr: string): TodayStudyQueue {
    const dayDate = nowIsoStr.slice(0, 10);
    const parsedNowMs = Date.parse(nowIsoStr);
    const nowMs = Number.isNaN(parsedNowMs) ? Date.now() : parsedNowMs;
    const sevenDaysAheadIso = new Date(nowMs + 7 * DAY_MS).toISOString();

    // 1. Today's Lectures
    const lectureRows = db.raw
      .prepare(
        `SELECT l.id, l.course_id, c.code AS course_code, c.name AS course_name,
                l.week_number, l.title, l.scheduled_at, l.status
         FROM lectures l
         INNER JOIN courses c ON c.id = l.course_id
         WHERE c.archived = 0 AND l.scheduled_at LIKE ?
         ORDER BY l.scheduled_at ASC, l.week_number ASC`
      )
      .all(`${dayDate}%`) as unknown as Array<{
      id: string;
      course_id: string;
      course_code: string;
      course_name: string;
      week_number: number;
      title: string;
      scheduled_at: string | null;
      status: LectureStatus;
    }>;

    const todaysLectures: TodayQueueLecture[] = lectureRows.map((r) => ({
      id: r.id,
      courseId: r.course_id,
      courseCode: r.course_code,
      courseName: r.course_name,
      weekNumber: r.week_number,
      title: r.title,
      scheduledAt: r.scheduled_at,
      status: r.status,
    }));

    // 2. Urgent Assignments (open and due within 7 days or overdue)
    const assignmentRows = db.raw
      .prepare(
        `SELECT a.id, a.course_id, c.code AS course_code, a.title, a.due_at,
                a.weight_pct, a.platform, a.status
         FROM assignments a
         INNER JOIN courses c ON c.id = a.course_id
         WHERE c.archived = 0
           AND a.status NOT IN ('Submitted', 'Missed')
           AND a.due_at IS NOT NULL
           AND a.due_at <= ?
         ORDER BY a.due_at ASC`
      )
      .all(sevenDaysAheadIso) as unknown as Array<{
      id: string;
      course_id: string;
      course_code: string;
      title: string;
      due_at: string;
      weight_pct: number;
      platform: AssignmentPlatform;
      status: AssignmentStatus;
    }>;

    const urgentAssignments: TodayQueueAssignment[] = assignmentRows.map((r) => ({
      id: r.id,
      courseId: r.course_id,
      courseCode: r.course_code,
      title: r.title,
      dueAt: r.due_at,
      weightPct: r.weight_pct,
      platform: r.platform,
      status: r.status,
    }));

    // 3. Urgent DBL Milestones (open and due within 7 days or overdue)
    const dblRows = db.raw
      .prepare(
        `SELECT d.id, d.course_id, c.code AS course_code, d.title, d.due_at, d.status
         FROM dbl_milestones d
         INNER JOIN courses c ON c.id = d.course_id
         WHERE c.archived = 0
           AND d.status != 'Done'
           AND d.due_at IS NOT NULL
           AND d.due_at <= ?
         ORDER BY d.due_at ASC`
      )
      .all(sevenDaysAheadIso) as unknown as Array<{
      id: string;
      course_id: string;
      course_code: string;
      title: string;
      due_at: string;
      status: DblStatus;
    }>;

    const urgentDblMilestones: TodayQueueDblMilestone[] = dblRows.map((r) => ({
      id: r.id,
      courseId: r.course_id,
      courseCode: r.course_code,
      title: r.title,
      dueAt: r.due_at,
      status: r.status,
    }));

    // 4. Exam Prep Blocks (upcoming exams inside their ramp-up window)
    const examRows = db.raw
      .prepare(
        `SELECT e.id, e.course_id, c.code AS course_code, e.title, e.kind, e.exam_at,
                e.allowed_aids, e.pass_threshold, e.ramp_up_lead_days, e.status
         FROM exams e
         INNER JOIN courses c ON c.id = e.course_id
         WHERE c.archived = 0 AND e.status IN ('Upcoming', 'InRampUp')
         ORDER BY e.exam_at ASC`
      )
      .all() as unknown as Array<{
      id: string;
      course_id: string;
      course_code: string;
      title: string;
      kind: ExamKind;
      exam_at: string;
      allowed_aids: AllowedAids;
      pass_threshold: number | null;
      ramp_up_lead_days: number;
      status: ExamStatus;
    }>;

    const examConceptStmt = db.raw.prepare(
      `SELECT cn.id, cn.title, cn.mastery_state, cn.exam_yield_weight, cn.next_review_at
       FROM concept_nodes cn
       INNER JOIN exam_concepts ec ON ec.concept_id = cn.id
       WHERE ec.exam_id = ?`
    );
    const examLectureConceptStmt = db.raw.prepare(
      `SELECT cn.id, cn.title, cn.mastery_state, cn.exam_yield_weight, cn.next_review_at
       FROM concept_nodes cn
       INNER JOIN exam_lectures el ON el.lecture_id = cn.lecture_id
       WHERE el.exam_id = ?`
    );
    const courseConceptStmt = db.raw.prepare(
      `SELECT id, title, mastery_state, exam_yield_weight, next_review_at
       FROM concept_nodes
       WHERE course_id = ?`
    );
    const attemptStmt = db.raw.prepare(
      `SELECT score_obtained, score_max FROM exam_attempts
       WHERE exam_id = ? AND status = 'Graded' AND score_obtained IS NOT NULL AND score_max IS NOT NULL`
    );

    const priorityTier = (state: MasteryState, nextReviewAt: string | null): number => {
      if (state === 'Untouched' || state === 'Shaky') return 4;
      if (state === 'Exposed') return 3;
      if (state === 'Solid') {
        if (nextReviewAt) {
          const reviewMs = Date.parse(nextReviewAt);
          if (!Number.isNaN(reviewMs) && reviewMs <= nowMs) return 2;
        }
        return 1;
      }
      return 0;
    };

    const examPrepBlocks: TodayQueueExamPrepBlock[] = [];
    for (const exam of examRows) {
      const examMs = Date.parse(exam.exam_at);
      if (Number.isNaN(examMs)) continue;
      const daysRemaining = Math.ceil((examMs - nowMs) / DAY_MS);
      if (daysRemaining < 0 || daysRemaining > exam.ramp_up_lead_days) {
        continue;
      }

      let conceptRows = examConceptStmt.all(exam.id) as unknown as Array<{
        id: string;
        title: string;
        mastery_state: MasteryState;
        exam_yield_weight: number;
        next_review_at: string | null;
      }>;
      if (conceptRows.length === 0) {
        conceptRows = examLectureConceptStmt.all(exam.id) as unknown as Array<{
          id: string;
          title: string;
          mastery_state: MasteryState;
          exam_yield_weight: number;
          next_review_at: string | null;
        }>;
      }
      if (conceptRows.length === 0) {
        conceptRows = courseConceptStmt.all(exam.course_id) as unknown as Array<{
          id: string;
          title: string;
          mastery_state: MasteryState;
          exam_yield_weight: number;
          next_review_at: string | null;
        }>;
      }

      const attemptRows = attemptStmt.all(exam.id) as unknown as Array<{
        score_obtained: number;
        score_max: number;
      }>;

      const readiness = computeExamReadiness({
        concepts: conceptRows.map((c) => ({
          id: c.id,
          title: c.title,
          masteryState: c.mastery_state,
          examYieldWeight: c.exam_yield_weight,
          nextReviewAt: c.next_review_at,
        })),
        practiceAttempts: attemptRows.map((a) => ({
          scoreObtained: a.score_obtained,
          scoreMax: a.score_max,
        })),
        daysRemaining,
        passThreshold: exam.pass_threshold,
        nowIso: nowIsoStr,
      });

      const priorityDrillConcepts: TodayQueueExamPriorityConcept[] = [...conceptRows]
        .sort((a, b) => {
          const tierDiff =
            priorityTier(b.mastery_state, b.next_review_at) -
            priorityTier(a.mastery_state, a.next_review_at);
          if (tierDiff !== 0) return tierDiff;
          if (b.exam_yield_weight !== a.exam_yield_weight) {
            return b.exam_yield_weight - a.exam_yield_weight;
          }
          return a.title.localeCompare(b.title);
        })
        .slice(0, 3)
        .map((c) => ({
          conceptId: c.id,
          title: c.title,
          masteryState: c.mastery_state,
          examYieldWeight: c.exam_yield_weight,
        }));

      const recommendedMode: 'ExamPrepCoached' | 'ExamPrepTimedSimulation' =
        daysRemaining <= 3 || (readiness.overallReadinessPct >= 70 && readiness.weakConceptCount === 0)
          ? 'ExamPrepTimedSimulation'
          : 'ExamPrepCoached';

      examPrepBlocks.push({
        examId: exam.id,
        courseId: exam.course_id,
        courseCode: exam.course_code,
        title: exam.title,
        kind: exam.kind,
        examAt: exam.exam_at,
        allowedAids: exam.allowed_aids,
        status: exam.status,
        daysRemaining,
        rampUpLeadDays: exam.ramp_up_lead_days,
        recommendedMode,
        priorityDrillConcepts,
        readiness,
      });
    }

    // 5. Due Cold Recalls
    const dueRecallRows = db.raw
      .prepare(
        `SELECT cn.id, cn.course_id, c.code AS course_code, cn.title,
                cn.mastery_state, cn.next_review_at, cn.exam_yield_weight
         FROM concept_nodes cn
         INNER JOIN courses c ON c.id = cn.course_id
         WHERE c.archived = 0
           AND cn.next_review_at IS NOT NULL
           AND cn.next_review_at <= ?
         ORDER BY cn.next_review_at ASC, cn.exam_yield_weight DESC`
      )
      .all(nowIsoStr) as unknown as Array<{
      id: string;
      course_id: string;
      course_code: string;
      title: string;
      mastery_state: MasteryState;
      next_review_at: string;
      exam_yield_weight: number;
    }>;

    const dueRecalls: TodayQueueDueRecall[] = dueRecallRows.map((r) => ({
      conceptId: r.id,
      courseId: r.course_id,
      courseCode: r.course_code,
      title: r.title,
      masteryState: r.mastery_state,
      nextReviewAt: r.next_review_at,
      examYieldWeight: r.exam_yield_weight,
    }));

    // 6. Top Catch-Up Item — STRICTLY capped to SINGLE highest-ranked open Critical item (or null)
    const rankedOpen = getRankedCatchUpItems();
    const topCritical = rankedOpen.find((item) => item.triageTier === 'Critical') ?? null;

    // 7. Weekly & Quartile Active Minutes
    const weekStartIso = startOfIsoWeekUtc(nowMs);
    const weeklyRow = db.raw
      .prepare(
        `SELECT COALESCE(SUM(active_sec), 0) AS total_sec
         FROM time_log_slices
         WHERE started_at >= ? AND started_at <= ?`
      )
      .get(weekStartIso, nowIsoStr) as unknown as { total_sec: number };
    const weeklyActiveMinutes = Math.round(Number(weeklyRow?.total_sec ?? 0) / 60);

    const quartileRow = db.raw
      .prepare(
        `SELECT COALESCE(SUM(t.active_sec), 0) AS total_sec
         FROM time_log_slices t
         INNER JOIN courses c ON c.id = t.course_id
         INNER JOIN quartiles q ON q.id = c.quartile_id
         WHERE q.status = 'Active'`
      )
      .get() as unknown as { total_sec: number };
    const quartileActiveMinutes = Math.round(Number(quartileRow?.total_sec ?? 0) / 60);

    // 8. Streak Summary
    const streak = getStreakSummary(dayDate);

    return {
      generatedAt: nowIsoStr,
      dayDate,
      todaysLectures,
      urgentAssignments,
      urgentDblMilestones,
      examPrepBlocks,
      dueRecalls,
      topCatchUpItem: topCritical,
      weeklyActiveMinutes,
      quartileActiveMinutes,
      streak,
    };
  }

  return {
    addCatchUpItem,
    listCatchUpItems,
    updateCatchUpItem,
    getRankedCatchUpItems,
    getLearnerProfile,
    updateLearnerProfile,
    appendLearnerObservation,
    getStreakSummary,
    listRecentStreakDays,
    getInactivitySummary,
    seedStreakLedgerDay,
    recordDailyStudyActivity,
    buildTodayQueue,
  };
}
