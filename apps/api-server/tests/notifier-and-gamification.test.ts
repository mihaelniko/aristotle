import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { execFile } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MockRuntimeAdapter } from '@aristotle/agent-runtime';
import { getIsoWeekBounds, getIsoWeekKey } from '@aristotle/domain-store';
import { buildApiServer } from '../src/app.js';
import {
  buildCleanNotifySendEnv,
  isWithinQuietHours,
  sendFedoraDesktopNotification,
  type NotificationDeliveryResult,
} from '../src/services/notifier-service.js';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) {
    await fn();
  }
});

async function createFixture(options?: {
  runner?: (title: string, body: string) => Promise<NotificationDeliveryResult>;
  notifierEnabled?: boolean;
}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-gamif-notif-'));
  const sentCalls: Array<{ title: string; body: string }> = [];
  const runner =
    options?.runner ??
    (async (title: string, body: string): Promise<NotificationDeliveryResult> => {
      sentCalls.push({ title, body });
      return { delivered: true };
    });

  const app = await buildApiServer({
    dataRoot: dir,
    runtimeAdapter: new MockRuntimeAdapter({ scriptedReplies: ['Great question — let us check.'] }),
    bindHost: '127.0.0.1',
    port: 0,
    enableTestHooks: true,
    notifier: {
      enabled: options?.notifierEnabled ?? false,
      runner,
    },
  });
  await app.listen({ host: '127.0.0.1', port: 0 });

  cleanups.push(async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const qRes = await app.inject({
    method: 'POST',
    url: '/api/v1/quartiles',
    payload: {
      academicYearLabel: '2026-2027',
      number: 4,
      startDate: '2026-11-09',
      endDate: '2027-01-24',
      examStartDate: '2027-01-11',
      examEndDate: '2027-01-24',
      status: 'Active',
    },
  });
  const quartile = qRes.json();

  const course1 = (
    await app.inject({
      method: 'POST',
      url: '/api/v1/courses',
      payload: {
        quartileId: quartile.id,
        code: '2IL50',
        name: 'Data Structures',
        ects: 5,
        archetype: 'Hybrid',
      },
    })
  ).json();

  const course2 = (
    await app.inject({
      method: 'POST',
      url: '/api/v1/courses',
      payload: {
        quartileId: quartile.id,
        code: '2IT60',
        name: 'Logic and Set Theory',
        ects: 5,
        archetype: 'MathTheory',
        notificationsMuted: true,
      },
    })
  ).json();

  return { dir, app, quartile, course1, course2, sentCalls };
}

describe('Anti-Grind Gamification Engine (Task 3.4)', () => {
  it('computes ISO-8601 week keys and UTC bounds accurately including year boundaries', () => {
    expect(getIsoWeekKey('2026-11-21T10:00:00.000Z')).toBe('2026-W47');
    expect(getIsoWeekBounds('2026-W47')).toEqual({
      startIso: '2026-11-16T00:00:00.000Z',
      endIso: '2026-11-23T00:00:00.000Z',
    });
    // 2026-12-31 is Thursday of 2026-W53
    expect(getIsoWeekKey('2026-12-31T12:00:00.000Z')).toBe('2026-W53');
    // 2027-01-01 is Friday of 2026-W53
    expect(getIsoWeekKey('2027-01-01T12:00:00.000Z')).toBe('2026-W53');
  });

  it('enforces Anti-Grind Invariant: chat spam earns 0 XP, duplicate mastery checks earn 0 extra XP, and xpDelta <= 0 is rejected', async () => {
    const { app, course1 } = await createFixture();
    const now = '2026-11-21T10:00:00.000Z';

    const concept = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/courses/${course1.id}/concepts`,
        payload: { title: 'Asymptotic Notation', summary: 'Big-O and Theta bounds' },
      })
    ).json();

    const session = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/sessions',
        payload: { courseId: course1.id, mode: 'LectureLearning' },
      })
    ).json();

    // Spam 10 chat turns — must earn strictly 0 XP
    for (let i = 0; i < 10; i++) {
      app.aristotleStore.sessions.appendTurn({
        sessionId: session.id,
        role: i % 2 === 0 ? 'student' : 'tutor',
        contentMd: `Spam message #${i}`,
      });
    }

    const beforeRes = await app.inject({
      method: 'GET',
      url: `/api/v1/gamification?nowIso=${encodeURIComponent(now)}`,
    });
    expect(beforeRes.statusCode).toBe(200);
    const before = beforeRes.json();
    expect(before.totalXp).toBe(0);
    expect(before.level).toBe(1);
    expect(before.rankTitle).toBe('Apprentice');
    expect(before.weeklyQuests).toHaveLength(4);
    expect(before.antiGrindNote).toMatch(/never chat spam/i);

    // Reject non-positive XP awards
    expect(() =>
      app.aristotleStore.gamification.awardXpEvent({
        kind: 'MasterySolid',
        refId: 'bad-zero',
        xpDelta: 0,
      })
    ).toThrow();
    expect(() =>
      app.aristotleStore.gamification.awardXpEvent({
        kind: 'MasterySolid',
        refId: 'bad-neg',
        xpDelta: -10,
      })
    ).toThrow();

    // First verified Solid check awards 25 XP
    const firstCheck = app.aristotleStore.concepts.recordMasteryCheck({
      conceptId: concept.id,
      sessionId: session.id,
      method: 'TeachBack',
      outcome: 'Pass',
      requestedState: 'Solid',
      evidenceNote: 'Derived tight Theta bound cleanly.',
      nowIso: now,
    });
    expect(firstCheck.ok).toBe(true);
    if (firstCheck.ok) {
      expect(firstCheck.xpAwarded).toBe(25);
    }

    // Duplicate Solid check for the same concept earns 0 extra XP
    const secondCheck = app.aristotleStore.concepts.recordMasteryCheck({
      conceptId: concept.id,
      sessionId: session.id,
      method: 'MiniTwist',
      outcome: 'Pass',
      requestedState: 'Solid',
      evidenceNote: 'Repeated check on same concept.',
      nowIso: now,
    });
    expect(secondCheck.ok).toBe(true);
    if (secondCheck.ok) {
      expect(secondCheck.xpAwarded).toBe(0);
    }

    // Direct duplicate awardXpEvent also returns awarded: false
    const dupDirect = app.aristotleStore.gamification.awardXpEvent({
      kind: 'MasterySolid',
      refId: concept.id,
      xpDelta: 25,
      createdAt: now,
    });
    expect(dupDirect).toEqual({ awarded: false, xpDelta: 0, event: null });

    const after = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/gamification?nowIso=${encodeURIComponent(now)}`,
      })
    ).json();
    expect(after.totalXp).toBe(25);
    expect(after.courseMilestones).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          courseId: course1.id,
          courseCode: '2IL50',
          totalConcepts: 1,
          solidConcepts: 1,
          masteryPct: 100,
          milestoneReached: 'ExamReady',
        }),
      ])
    );
  });

  it('syncs weekly quests from authoritative SQLite tables and awards QuestCompleted XP idempotently once', async () => {
    const { app, course1 } = await createFixture();

    // Create an exam and submit + grade an attempt (60 XP ExamAttemptCompleted + completes 1/1 ExamQuestionsCompleted quest for +75 XP = 135 XP)
    const exam = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/courses/${course1.id}/exams`,
        payload: {
          kind: 'Midterm',
          title: '2IL50 Midterm',
          examAt: '2026-12-01T09:00:00.000Z',
          durationMinutes: 120,
          allowedAids: 'ClosedBook',
        },
      })
    ).json();

    const attempt = app.aristotleStore.exams.startExamAttempt(exam.id, {
      provenance: 'PastExam',
      mode: 'TimedSimulation',
    });
    app.aristotleStore.exams.submitExamAttempt(attempt.id, { timeSpentSec: 1200 });
    app.aristotleStore.exams.recordExamPostmortem(attempt.id, {
      scoreObtained: 8,
      scoreMax: 10,
      gradedItems: [{ questionRef: 'Q1', pointsAwarded: 8, pointsPossible: 10, feedbackMd: 'Solid' }],
      errorTags: [],
    });

    // Also log 3 Aha! breakthroughs (3 * 15 = 45 XP + completes AhaLogged quest for +45 XP)
    for (let i = 1; i <= 3; i++) {
      const ahaRes = await app.inject({
        method: 'POST',
        url: '/api/v1/aha',
        payload: {
          courseId: course1.id,
          studentInsight: `Recursion tree insight #${i} explaining branching work`,
          triggerAnalogy: `Layer sum analogy #${i}`,
        },
      });
      expect(ahaRes.statusCode).toBe(201);
    }

    // Use real current time since exam/aha rows were created with nowIso()
    const firstSummaryRes = await app.inject({
      method: 'GET',
      url: '/api/v1/gamification',
    });
    expect(firstSummaryRes.statusCode).toBe(200);
    const firstSummary = firstSummaryRes.json();

    const examQuest = firstSummary.weeklyQuests.find(
      (q: { metricKind: string }) => q.metricKind === 'ExamQuestionsCompleted'
    );
    const ahaQuest = firstSummary.weeklyQuests.find(
      (q: { metricKind: string }) => q.metricKind === 'AhaLogged'
    );
    expect(examQuest.currentCount).toBe(1);
    expect(examQuest.completedAt).toBeTruthy();
    expect(ahaQuest.currentCount).toBe(3);
    expect(ahaQuest.completedAt).toBeTruthy();

    // 60 (exam) + 75 (exam quest) + 45 (3 ahas) + 45 (aha quest) = 225 XP -> Level 2 (Explorer), 25/200
    expect(firstSummary.totalXp).toBe(225);
    expect(firstSummary.level).toBe(2);
    expect(firstSummary.currentLevelXp).toBe(25);
    expect(firstSummary.nextLevelXp).toBe(200);
    expect(firstSummary.rankTitle).toBe('Explorer');

    // Calling GET /api/v1/gamification again MUST NOT re-award QuestCompleted XP
    const secondSummary = (
      await app.inject({
        method: 'GET',
        url: '/api/v1/gamification',
      })
    ).json();
    expect(secondSummary.totalXp).toBe(225);
    expect(
      secondSummary.recentEvents.filter((e: { kind: string }) => e.kind === 'QuestCompleted')
    ).toHaveLength(2);
  });
});

describe('Fedora Desktop Notification Scheduler & Service (Task 3.4)', () => {
  it('evaluates quiet hours accurately for both same-day and overnight wrap windows (22:30 -> 08:30)', () => {
    const overnight = { enabled: true, start: '22:30', end: '08:30' };
    expect(isWithinQuietHours(new Date(2026, 10, 21, 23, 15, 0), overnight)).toBe(true);
    expect(isWithinQuietHours(new Date(2026, 10, 21, 7, 45, 0), overnight)).toBe(true);
    expect(isWithinQuietHours(new Date(2026, 10, 21, 22, 30, 0), overnight)).toBe(true);
    expect(isWithinQuietHours(new Date(2026, 10, 21, 8, 30, 0), overnight)).toBe(false);
    expect(isWithinQuietHours(new Date(2026, 10, 21, 14, 0, 0), overnight)).toBe(false);

    const sameDay = { enabled: true, start: '09:00', end: '17:00' };
    expect(isWithinQuietHours(new Date(2026, 10, 21, 12, 0, 0), sameDay)).toBe(true);
    expect(isWithinQuietHours(new Date(2026, 10, 21, 18, 0, 0), sameDay)).toBe(false);

    const disabled = { enabled: false, start: '22:30', end: '08:30' };
    expect(isWithinQuietHours(new Date(2026, 10, 21, 23, 15, 0), disabled)).toBe(false);
  });

  it('strips LD_LIBRARY_PATH and LD_PRELOAD when spawning /usr/bin/notify-send and handles D-Bus failures gracefully', async () => {
    const cleanEnv = buildCleanNotifySendEnv({
      PATH: '/usr/bin:/bin',
      HOME: '/home/mihael',
      DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
      XDG_RUNTIME_DIR: '/run/user/1000',
      DISPLAY: ':0',
      WAYLAND_DISPLAY: 'wayland-0',
      LD_LIBRARY_PATH: '/tmp/.mount_AppImage/usr/lib',
      LD_PRELOAD: '/tmp/fake.so',
      UNRELATED_SECRET: 'should-not-leak',
    });

    expect(cleanEnv.LD_LIBRARY_PATH).toBeUndefined();
    expect(cleanEnv.LD_PRELOAD).toBeUndefined();
    expect(cleanEnv.UNRELATED_SECRET).toBeUndefined();
    expect(cleanEnv.PATH).toBe('/usr/bin:/bin');
    expect(cleanEnv.DBUS_SESSION_BUS_ADDRESS).toBe('unix:path=/run/user/1000/bus');
    expect(cleanEnv.WAYLAND_DISPLAY).toBe('wayland-0');
    expect(cleanEnv.DO_NOT_TRACK).toBe('1');

    // Mock execFile verifying exact args + sanitized env
    const execSpy = vi.fn(
      (
        _file: string,
        _args: readonly string[],
        _opts: Record<string, unknown>,
        cb: (err: Error | null) => void
      ) => {
        cb(null);
      }
    );

    const okRes = await sendFedoraDesktopNotification('2IL50 Reminder', 'Quick 15-min Win?', {
      env: {
        PATH: '/usr/bin',
        HOME: '/home/mihael',
        DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
        LD_LIBRARY_PATH: '/tmp/.mount_Electron/lib',
      },
      execFileFn: execSpy as unknown as typeof execFile,
    });
    expect(okRes).toEqual({ delivered: true });
    expect(execSpy).toHaveBeenCalledTimes(1);
    const [calledBin, calledArgs, calledOpts] = execSpy.mock.calls[0]!;
    expect(calledBin).toBe('/usr/bin/notify-send');
    expect(calledArgs).toEqual(['--app-name=Aristotle', '--', '2IL50 Reminder', 'Quick 15-min Win?']);
    expect((calledOpts.env as Record<string, string | undefined>).LD_LIBRARY_PATH).toBeUndefined();
    expect((calledOpts.env as Record<string, string | undefined>).DO_NOT_TRACK).toBe('1');

    // Verify '--' option terminator protects dash-prefixed titles/bodies from GLib option parsing
    const dashRes = await sendFedoraDesktopNotification('-u critical', '--icon=malicious', {
      execFileFn: execSpy as unknown as typeof execFile,
    });
    expect(dashRes).toEqual({ delivered: true });
    expect(execSpy.mock.calls[1]![1]).toEqual([
      '--app-name=Aristotle',
      '--',
      '-u critical',
      '--icon=malicious',
    ]);

    // Graceful failure when D-Bus / notify-send is unavailable (never throws)
    const failExec = vi.fn(
      (
        _file: string,
        _args: readonly string[],
        _opts: Record<string, unknown>,
        cb: (err: Error | null) => void
      ) => {
        cb(new Error('GDBus.Error:org.freedesktop.DBus.Error.ServiceUnknown'));
      }
    );
    const failRes = await sendFedoraDesktopNotification('Title', 'Body', {
      execFileFn: failExec as unknown as typeof execFile,
    });
    expect(failRes.delivered).toBe(false);
    expect(failRes.error).toContain('GDBus.Error');
  });

  it('honors per-course mute, dedupe_key idempotency, quiet hours, snooze, and inactivity nudges via NotifierService & API', async () => {
    const { app, course1, course2, sentCalls } = await createFixture();
    // Pick a daytime local timestamp (14:00 local) so it is outside 22:30-08:30 quiet hours
    const daytimeDate = new Date(2026, 10, 21, 14, 0, 0);
    const daytimeIso = daytimeDate.toISOString();
    const quietNightDate = new Date(2026, 10, 21, 23, 15, 0);
    const quietNightIso = quietNightDate.toISOString();

    // Seed approaching assignment on course1 (unmuted, due in 6h) AND course2 (muted, due in 6h)
    const dueIn6h = new Date(daytimeDate.getTime() + 6 * 60 * 60 * 1000).toISOString();
    await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course1.id}/assignments`,
      payload: { title: 'Assignment 3: Heaps', dueAt: dueIn6h, status: 'InProgress' },
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course2.id}/assignments`,
      payload: { title: 'Muted Course Assignment', dueAt: dueIn6h, status: 'InProgress' },
    });

    // Seed upcoming lecture in 30 min on course1
    const lectureIn30m = new Date(daytimeDate.getTime() + 30 * 60 * 1000).toISOString();
    await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course1.id}/lectures`,
      payload: { weekNumber: 3, title: 'Balanced Search Trees', scheduledAt: lectureIn30m, status: 'Planned' },
    });

    // Seed 4-day absence for gentle inactivity nudge
    await app.inject({
      method: 'POST',
      url: '/api/v1/__test/streak/seed-absence',
      payload: { daysAgo: 4, priorStreakCount: 5, priorFreezeTokens: 1, nowIso: daytimeIso },
    });

    // 1. Quiet hours check at 23:15 -> suppressed
    const quietRes = await app.inject({
      method: 'POST',
      url: '/api/v1/notifications/run-check',
      payload: { nowIso: quietNightIso },
    });
    expect(quietRes.statusCode).toBe(200);
    expect(quietRes.json().skippedReason).toBe('quiet_hours');
    expect(sentCalls).toHaveLength(0);

    // 2. Daytime check -> sends assignment, lecture, and gentle inactivity nudge ONLY for unmuted course1
    const dayRes = await app.inject({
      method: 'POST',
      url: '/api/v1/notifications/run-check',
      payload: { nowIso: daytimeIso },
    });
    expect(dayRes.statusCode).toBe(200);
    const dayBody = dayRes.json();
    expect(dayBody.skippedReason).toBeNull();
    expect(dayBody.sent.length).toBe(3);
    expect(sentCalls.every((c) => !c.body.includes('Muted Course Assignment'))).toBe(true);
    expect(dayBody.sent.some((s: { kind: string }) => s.kind === 'deadline_assignment')).toBe(true);
    expect(dayBody.sent.some((s: { kind: string }) => s.kind === 'lecture_upcoming')).toBe(true);
    expect(dayBody.sent.some((s: { kind: string }) => s.kind === 'inactivity')).toBe(true);

    // 3. Running check again on the same day -> all deduped, 0 new sends
    const repeatRes = await app.inject({
      method: 'POST',
      url: '/api/v1/notifications/run-check',
      payload: { nowIso: daytimeIso },
    });
    expect(repeatRes.statusCode).toBe(200);
    const repeatBody = repeatRes.json();
    expect(repeatBody.sent).toHaveLength(0);
    expect(repeatBody.suppressed).toHaveLength(3);
    expect(repeatBody.suppressed.every((s: { reason: string }) => s.reason === 'deduped')).toBe(true);

    // 4. Snooze endpoint pauses notifications and reflects in status
    const snoozeRes = await app.inject({
      method: 'POST',
      url: '/api/v1/notifications/snooze',
      payload: { minutes: 60, nowIso: daytimeIso },
    });
    expect(snoozeRes.statusCode).toBe(200);
    expect(snoozeRes.json().snoozedUntil).toBeTruthy();

    const statusRes = await app.inject({
      method: 'GET',
      url: `/api/v1/notifications/status?nowIso=${encodeURIComponent(daytimeIso)}`,
    });
    expect(statusRes.statusCode).toBe(200);
    const statusBody = statusRes.json();
    expect(statusBody.snoozedUntil).toBeTruthy();
    expect(statusBody.recentNotifications.length).toBe(3);

    const snoozedCheck = await app.inject({
      method: 'POST',
      url: '/api/v1/notifications/run-check',
      payload: { nowIso: daytimeIso },
    });
    expect(snoozedCheck.json().skippedReason).toBe('snoozed');

    // 5. Disabling notifications in learner profile yields skippedReason='disabled'
    const disableRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/learner-profile',
      payload: { notificationPrefs: { enabled: false } },
    });
    expect(disableRes.statusCode).toBe(200);
    const disabledCheck = await app.inject({
      method: 'POST',
      url: '/api/v1/notifications/run-check',
      payload: { nowIso: daytimeIso },
    });
    expect(disabledCheck.json().skippedReason).toBe('disabled');
  });

  it('does not record notification_log when delivery fails so transient D-Bus failures can retry later', async () => {
    let shouldSucceed = false;
    const { app, course1 } = await createFixture({
      runner: async () =>
        shouldSucceed ? { delivered: true } : { delivered: false, error: 'D-Bus unavailable' },
    });

    const daytimeDate = new Date(2026, 10, 21, 14, 0, 0);
    const daytimeIso = daytimeDate.toISOString();
    const dueIn4h = new Date(daytimeDate.getTime() + 4 * 60 * 60 * 1000).toISOString();
    await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course1.id}/assignments`,
      payload: { title: 'Retryable Assignment', dueAt: dueIn4h, status: 'NotStarted' },
    });

    const failRun = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/notifications/run-check',
        payload: { nowIso: daytimeIso },
      })
    ).json();
    expect(failRun.sent).toHaveLength(0);
    expect(failRun.suppressed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ reason: 'delivery_failed', error: 'D-Bus unavailable' }),
      ])
    );

    // Now D-Bus comes back -> retry succeeds and records dedupe_key
    shouldSucceed = true;
    const okRun = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/notifications/run-check',
        payload: { nowIso: daytimeIso },
      })
    ).json();
    expect(okRun.sent).toHaveLength(1);
    expect(app.aristotleStore.gamification.listRecentNotifications(10)).toHaveLength(1);
  });

  it('coalesces simultaneous NotifierService.runCheck() calls via single-flight guard without duplicate popups', async () => {
    let runnerInvocations = 0;
    let releaseRunner!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseRunner = resolve;
    });

    const { app, course1 } = await createFixture({
      runner: async () => {
        runnerInvocations += 1;
        await gate;
        return { delivered: true };
      },
    });

    const daytimeDate = new Date(2026, 10, 21, 14, 0, 0);
    const dueIn4h = new Date(daytimeDate.getTime() + 4 * 60 * 60 * 1000).toISOString();
    await app.inject({
      method: 'POST',
      url: `/api/v1/courses/${course1.id}/assignments`,
      payload: { title: 'Concurrent Check Assignment', dueAt: dueIn4h, status: 'NotStarted' },
    });

    const p1 = app.aristotleNotifier.runCheck(daytimeDate);
    const p2 = app.aristotleNotifier.runCheck(daytimeDate);

    // Yield microtasks so the in-flight runner is awaiting the gate
    await Promise.resolve();
    releaseRunner();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(runnerInvocations).toBe(1);
    expect(r1).toEqual(r2);
    expect(r1.sent).toHaveLength(1);
  });

  it('normalizes offset ISO timestamps to canonical UTC before persisting weekly_quests and gamification_events', async () => {
    const { app } = await createFixture();
    const offsetIso = '2026-11-21T12:00:00+02:00';
    const expectedUtc = '2026-11-21T10:00:00.000Z';

    const summary = app.aristotleStore.gamification.getGamificationSummary(offsetIso);
    expect(summary.weeklyQuests.length).toBeGreaterThan(0);
    for (const quest of summary.weeklyQuests) {
      expect(quest.createdAt).toBe(expectedUtc);
    }

    const awarded = app.aristotleStore.gamification.awardXpEvent({
      kind: 'AhaEntry',
      refId: 'utc-norm-test-ref',
      xpDelta: 15,
      createdAt: offsetIso,
    });
    expect(awarded.awarded).toBe(true);
    expect(awarded.event?.createdAt).toBe(expectedUtc);
  });
});
