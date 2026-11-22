import { execFile } from 'node:child_process';
import type {
  DomainStore,
  LearnerQuietHours,
  NotificationLogEntry,
} from '@aristotle/domain-store';

export const DEFAULT_NOTIFIER_INTERVAL_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

const SAFE_NOTIFY_ENV_KEYS = [
  'PATH',
  'HOME',
  'DBUS_SESSION_BUS_ADDRESS',
  'XDG_RUNTIME_DIR',
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'USER',
  'LOGNAME',
  'XDG_CURRENT_DESKTOP',
  'LANG',
  'LC_ALL',
] as const;

export interface NotificationDeliveryResult {
  delivered: boolean;
  error?: string;
}

export type NotificationRunner = (
  title: string,
  body: string
) => Promise<NotificationDeliveryResult>;

export type NotifierCandidateKind =
  | 'deadline_assignment'
  | 'deadline_exam'
  | 'lecture_upcoming'
  | 'exam_rampup'
  | 'inactivity';

export interface NotifierCandidate {
  dedupeKey: string;
  kind: NotifierCandidateKind;
  courseId?: string;
  title: string;
  body: string;
}

export interface NotifierCheckResult {
  checkedAt: string;
  skippedReason: 'disabled' | 'snoozed' | 'quiet_hours' | null;
  sent: Array<{
    dedupeKey: string;
    kind: NotifierCandidateKind;
    title: string;
    body: string;
  }>;
  suppressed: Array<{
    dedupeKey: string;
    kind: NotifierCandidateKind;
    reason: 'deduped' | 'delivery_failed';
    error?: string;
  }>;
}

export interface NotifierStatus {
  enabled: boolean;
  running: boolean;
  inQuietHours: boolean;
  snoozedUntil: string | null;
  recentNotifications: NotificationLogEntry[];
}

export interface NotifierServiceOptions {
  store: DomainStore;
  intervalMs?: number;
  runner?: NotificationRunner;
  enabled?: boolean;
  onError?: (err: unknown) => void;
}

/**
 * Constructs a clean child environment for Fedora `/usr/bin/notify-send`.
 * Explicitly omits `LD_LIBRARY_PATH` and `LD_PRELOAD` so an Electron AppImage's
 * bundled libraries never cause libnotify.so.4 symbol lookup failures.
 */
export function buildCleanNotifySendEnv(
  sourceEnv: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  const cleanEnv: NodeJS.ProcessEnv = {
    DO_NOT_TRACK: '1',
  };

  for (const key of SAFE_NOTIFY_ENV_KEYS) {
    const val = sourceEnv[key];
    if (typeof val === 'string' && val.length > 0) {
      cleanEnv[key] = val;
    }
  }

  return cleanEnv;
}

export function sendFedoraDesktopNotification(
  title: string,
  body: string,
  options?: {
    env?: NodeJS.ProcessEnv;
    execFileFn?: typeof execFile;
    binaryPath?: string;
    timeoutMs?: number;
  }
): Promise<NotificationDeliveryResult> {
  const binaryPath = options?.binaryPath ?? '/usr/bin/notify-send';
  const cleanEnv = buildCleanNotifySendEnv(options?.env ?? process.env);
  const execFn = options?.execFileFn ?? execFile;
  const timeout = options?.timeoutMs ?? 5000;

  return new Promise((resolve) => {
    try {
      execFn(
        binaryPath,
        ['--app-name=Aristotle', '--', title, body],
        { env: cleanEnv, timeout },
        (err) => {
          if (err) {
            resolve({
              delivered: false,
              error: err instanceof Error ? err.message : String(err),
            });
            return;
          }
          resolve({ delivered: true });
        }
      );
    } catch (err) {
      resolve({
        delivered: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}

function parseMinutesOfDay(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const hours = Number.parseInt(match[1]!, 10);
  const minutes = Number.parseInt(match[2]!, 10);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/**
 * Evaluates quiet hours against local wall-clock time of `nowDate`.
 * Supports both same-day windows (`09:00` -> `17:00`) and overnight
 * wrap-around windows (`22:30` -> `08:30`).
 */
export function isWithinQuietHours(
  nowDate: Date,
  quietHours: LearnerQuietHours
): boolean {
  if (!quietHours.enabled) return false;
  const startMin = parseMinutesOfDay(quietHours.start);
  const endMin = parseMinutesOfDay(quietHours.end);
  if (startMin === null || endMin === null || startMin === endMin) {
    return false;
  }

  const currentMin = nowDate.getHours() * 60 + nowDate.getMinutes();
  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  // Overnight wrap-around (e.g. 22:30 -> 08:30)
  return currentMin >= startMin || currentMin < endMin;
}

export class NotifierService {
  private readonly store: DomainStore;
  private readonly intervalMs: number;
  private readonly runner: NotificationRunner;
  private readonly schedulerEnabled: boolean;
  private readonly onError?: (err: unknown) => void;
  private timer: ReturnType<typeof setInterval> | null = null;
  private snoozedUntilMs: number | null = null;
  private inFlightCheck: Promise<NotifierCheckResult> | null = null;

  constructor(options: NotifierServiceOptions) {
    this.store = options.store;
    this.intervalMs = Math.max(
      1000,
      Math.floor(options.intervalMs ?? DEFAULT_NOTIFIER_INTERVAL_MS)
    );
    this.runner =
      options.runner ?? ((title, body) => sendFedoraDesktopNotification(title, body));
    this.schedulerEnabled = options.enabled ?? false;
    this.onError = options.onError;
  }

  start(): void {
    if (!this.schedulerEnabled || this.timer !== null) {
      return;
    }
    this.timer = setInterval(() => {
      void this.runCheck().catch((err) => {
        this.onError?.(err);
      });
    }, this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  snooze(minutes: number, nowDate: Date = new Date()): { snoozedUntil: string } {
    const safeMinutes = Math.max(1, Math.floor(minutes));
    const untilMs = nowDate.getTime() + safeMinutes * 60 * 1000;
    this.snoozedUntilMs = untilMs;
    return { snoozedUntil: new Date(untilMs).toISOString() };
  }

  clearSnooze(): void {
    this.snoozedUntilMs = null;
  }

  getStatus(nowDate: Date = new Date()): NotifierStatus {
    const profile = this.store.queue.getLearnerProfile();
    const nowMs = nowDate.getTime();
    const activeSnooze =
      this.snoozedUntilMs !== null && this.snoozedUntilMs > nowMs
        ? new Date(this.snoozedUntilMs).toISOString()
        : null;

    return {
      enabled: profile.notificationPrefs.enabled,
      running: this.timer !== null,
      inQuietHours: isWithinQuietHours(nowDate, profile.quietHours),
      snoozedUntil: activeSnooze,
      recentNotifications: this.store.gamification.listRecentNotifications(15),
    };
  }

  runCheck(nowDate: Date = new Date()): Promise<NotifierCheckResult> {
    if (this.inFlightCheck) {
      return this.inFlightCheck;
    }
    const checkPromise = this.executeRunCheck(nowDate).finally(() => {
      if (this.inFlightCheck === checkPromise) {
        this.inFlightCheck = null;
      }
    });
    this.inFlightCheck = checkPromise;
    return checkPromise;
  }

  private async executeRunCheck(nowDate: Date): Promise<NotifierCheckResult> {
    const nowIsoStr = nowDate.toISOString();
    const nowMs = nowDate.getTime();
    const dayDate = nowIsoStr.slice(0, 10);
    const profile = this.store.queue.getLearnerProfile();

    if (!profile.notificationPrefs.enabled) {
      return {
        checkedAt: nowIsoStr,
        skippedReason: 'disabled',
        sent: [],
        suppressed: [],
      };
    }

    if (this.snoozedUntilMs !== null && this.snoozedUntilMs > nowMs) {
      return {
        checkedAt: nowIsoStr,
        skippedReason: 'snoozed',
        sent: [],
        suppressed: [],
      };
    }

    if (isWithinQuietHours(nowDate, profile.quietHours)) {
      return {
        checkedAt: nowIsoStr,
        skippedReason: 'quiet_hours',
        sent: [],
        suppressed: [],
      };
    }

    const activeCourses = this.store.academic
      .listCourses({ includeArchived: false })
      .filter((course) => !course.notificationsMuted);

    const deadlineLeadMs = Math.max(1, profile.notificationPrefs.deadlineLeadHours) * HOUR_MS;
    const candidates: NotifierCandidate[] = [];

    for (const course of activeCourses) {
      // 1. Approaching assignment deadlines
      const assignments = this.store.academic.listAssignments(course.id);
      for (const assignment of assignments) {
        if (!assignment.dueAt) continue;
        if (assignment.status === 'Submitted' || assignment.status === 'Missed') continue;
        const dueMs = Date.parse(assignment.dueAt);
        if (Number.isNaN(dueMs) || dueMs <= nowMs || dueMs - nowMs > deadlineLeadMs) {
          continue;
        }
        const hoursLeft = Math.max(1, Math.round((dueMs - nowMs) / HOUR_MS));
        candidates.push({
          dedupeKey: `deadline:assignment:${assignment.id}:${dayDate}`,
          kind: 'deadline_assignment',
          courseId: course.id,
          title: `${course.code} Assignment Due Soon`,
          body: `${assignment.title} is due in ~${hoursLeft}h. Ready for a calm focus block?`,
        });
      }

      // 2. Approaching exams (within deadline lead hours) or inside exam ramp-up window
      const exams = this.store.academic.listExams(course.id);
      for (const exam of exams) {
        if (exam.status !== 'Upcoming' && exam.status !== 'InRampUp') continue;
        const examMs = Date.parse(exam.examAt);
        if (Number.isNaN(examMs) || examMs <= nowMs) continue;

        if (examMs - nowMs <= deadlineLeadMs) {
          const hoursLeft = Math.max(1, Math.round((examMs - nowMs) / HOUR_MS));
          candidates.push({
            dedupeKey: `deadline:exam:${exam.id}:${dayDate}`,
            kind: 'deadline_exam',
            courseId: course.id,
            title: `${course.code} Exam Approaching`,
            body: `${exam.title} starts in ~${hoursLeft}h. A calm short review can lock in key concepts.`,
          });
        } else {
          const daysLeft = Math.ceil((examMs - nowMs) / DAY_MS);
          if (daysLeft <= exam.rampUpLeadDays) {
            candidates.push({
              dedupeKey: `exam-rampup:${exam.id}:${dayDate}`,
              kind: 'exam_rampup',
              courseId: course.id,
              title: `${course.code} Exam Prep Ramp-Up`,
              body: `${exam.title} is in ${daysLeft} day${daysLeft === 1 ? '' : 's'}. Want a quick focused drill today?`,
            });
          }
        }
      }

      // 3. Scheduled lectures starting within the next 60 minutes
      const lectures = this.store.academic.listLectures(course.id);
      for (const lecture of lectures) {
        if (!lecture.scheduledAt || lecture.status !== 'Planned') continue;
        const scheduledMs = Date.parse(lecture.scheduledAt);
        if (
          Number.isNaN(scheduledMs) ||
          scheduledMs < nowMs ||
          scheduledMs - nowMs > HOUR_MS
        ) {
          continue;
        }
        const minsLeft = Math.max(1, Math.round((scheduledMs - nowMs) / 60_000));
        candidates.push({
          dedupeKey: `lecture:${lecture.id}:${dayDate}`,
          kind: 'lecture_upcoming',
          courseId: course.id,
          title: `${course.code} Lecture Starting Soon`,
          body: `Week ${lecture.weekNumber}: ${lecture.title} starts in ~${minsLeft} min.`,
        });
      }
    }

    // 4. Gentle, guilt-free inactivity re-entry nudge
    const inactivity = this.store.queue.getInactivitySummary(nowIsoStr);
    const inactivityDaysThreshold = Math.max(
      1,
      Math.floor(profile.notificationPrefs.inactivityDays || 1)
    );
    if (
      inactivity.inactiveDays >= inactivityDaysThreshold &&
      activeCourses.length > 0
    ) {
      const gentleCourse = activeCourses[0]!;
      candidates.push({
        dedupeKey: `inactivity:${dayDate}`,
        kind: 'inactivity',
        courseId: gentleCourse.id,
        title: `Gentle Check-In · ${gentleCourse.code}`,
        body: `Want a quick 15-min Win on ${gentleCourse.code} (${gentleCourse.name})? Zero pressure — one small step counts.`,
      });
    }

    const sent: NotifierCheckResult['sent'] = [];
    const suppressed: NotifierCheckResult['suppressed'] = [];

    for (const candidate of candidates) {
      if (this.store.gamification.hasNotificationDedupeKey(candidate.dedupeKey)) {
        suppressed.push({
          dedupeKey: candidate.dedupeKey,
          kind: candidate.kind,
          reason: 'deduped',
        });
        continue;
      }

      let delivery: NotificationDeliveryResult;
      try {
        delivery = await this.runner(candidate.title, candidate.body);
      } catch (err) {
        delivery = {
          delivered: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }

      if (delivery.delivered) {
        this.store.gamification.recordNotificationLog({
          dedupeKey: candidate.dedupeKey,
          title: candidate.title,
          body: candidate.body,
          sentAt: nowIsoStr,
        });
        sent.push({
          dedupeKey: candidate.dedupeKey,
          kind: candidate.kind,
          title: candidate.title,
          body: candidate.body,
        });
      } else {
        suppressed.push({
          dedupeKey: candidate.dedupeKey,
          kind: candidate.kind,
          reason: 'delivery_failed',
          error: delivery.error,
        });
      }
    }

    return {
      checkedAt: nowIsoStr,
      skippedReason: null,
      sent,
      suppressed,
    };
  }
}
