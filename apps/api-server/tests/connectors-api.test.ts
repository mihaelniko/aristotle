import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MockRuntimeAdapter } from '@aristotle/agent-runtime';
import type { IcsFetcher, IcsFetchRequest, IcsFetchResult } from '@aristotle/tue-connectors';
import { buildApiServer } from '../src/app.js';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) {
    await fn();
  }
});

function createInMemoryFetcher(
  feeds: Map<string, { icsText: string; etag: string | null }>
): IcsFetcher {
  return {
    async fetch(req: IcsFetchRequest): Promise<IcsFetchResult> {
      const entry = feeds.get(req.url);
      if (!entry) {
        throw new Error(`No fixture registered for ${req.url}`);
      }
      if (req.etag && entry.etag && req.etag === entry.etag) {
        return { notModified: true, etag: entry.etag, finalUrl: req.url };
      }
      return {
        notModified: false,
        icsText: entry.icsText,
        etag: entry.etag,
        finalUrl: req.url,
        byteLength: Buffer.byteLength(entry.icsText, 'utf8'),
      };
    },
  };
}

async function createConnectorFixture(options?: {
  useInjectedFetcher?: boolean;
  enableTestHooks?: boolean;
}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-connectors-api-'));
  const feeds = new Map<string, { icsText: string; etag: string | null }>();
  const app = await buildApiServer({
    dataRoot: dir,
    runtimeAdapter: new MockRuntimeAdapter(),
    bindHost: '127.0.0.1',
    port: 0,
    enableTestHooks: options?.enableTestHooks ?? true,
    icsFetcher: options?.useInjectedFetcher ? createInMemoryFetcher(feeds) : undefined,
  });

  cleanups.push(async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const quartile = (
    await app.inject({
      method: 'POST',
      url: '/api/v1/quartiles',
      payload: {
        academicYearLabel: '2026-2027',
        number: 2,
        startDate: '2026-11-09',
        endDate: '2027-01-24',
        examStartDate: '2027-01-11',
        examEndDate: '2027-01-24',
        resitStartDate: '2027-03-29',
        resitEndDate: '2027-04-09',
        status: 'Active',
      },
    })
  ).json();

  const course2it60 = (
    await app.inject({
      method: 'POST',
      url: '/api/v1/courses',
      payload: {
        quartileId: quartile.id,
        code: '2IT60',
        name: 'Logic and Set Theory',
        ects: 5,
        archetype: 'MathTheory',
      },
    })
  ).json();

  const course2il50 = (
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

  return { app, feeds, quartile, course2it60, course2il50 };
}

describe('TU/e .ics Connectors REST API (Task 4.1)', () => {
  it('supports subscription CRUD, resets lastEtag on feedUrl/courseMapping PATCH, and rejects non-HTTPS/SSRF URLs', async () => {
    const { app } = await createConnectorFixture({ useInjectedFetcher: true });

    for (const badUrl of [
      'http://canvas.tue.nl/feeds/calendars/user_1.ics',
      'https://127.0.0.1/feed.ics',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.5/feed.ics',
      'https://localhost/feed.ics',
      'https://user:pass@canvas.tue.nl/feeds/calendars/user_1.ics',
      'https://canvas.tue.nl:8443/feeds/calendars/user_1.ics',
    ]) {
      const badRes = await app.inject({
        method: 'POST',
        url: '/api/v1/connectors/ics',
        payload: {
          kind: 'CanvasCalendar',
          label: 'Unsafe Feed',
          feedUrl: badUrl,
        },
      });
      expect(badRes.statusCode, `expected 400 for ${badUrl}`).toBe(400);
    }

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/connectors/ics',
      payload: {
        kind: 'CanvasCalendar',
        label: 'Q2 Canvas Deadlines',
        feedUrl: 'https://canvas.tue.nl/feeds/calendars/user_test.ics',
        courseMapping: { 'LOGIC-Q2': '2IT60' },
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json();
    expect(created).toMatchObject({
      kind: 'CanvasCalendar',
      label: 'Q2 Canvas Deadlines',
      feedUrl: 'https://canvas.tue.nl/feeds/calendars/user_test.ics',
      courseMapping: { 'LOGIC-Q2': '2IT60' },
      enabled: true,
      lastSyncedAt: null,
    });

    // Seed lastEtag and verify PATCHing courseMapping resets lastEtag to null
    app.aristotleStore.connectors.updateSubscription(created.id, { lastEtag: '"old-etag"' });

    const listRes = await app.inject({ method: 'GET', url: '/api/v1/connectors/ics' });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json()).toHaveLength(1);

    const badPatch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/connectors/ics/${created.id}`,
      payload: { feedUrl: 'http://192.168.1.1/feed.ics' },
    });
    expect(badPatch.statusCode).toBe(400);

    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/connectors/ics/${created.id}`,
      payload: {
        label: 'Q2 Canvas Updated',
        courseMapping: { 'LOGIC-Q2': '2IT60', 'DS-Q2': '2IL50' },
        enabled: false,
      },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json()).toMatchObject({
      id: created.id,
      label: 'Q2 Canvas Updated',
      lastEtag: null,
      enabled: false,
    });

    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/connectors/ics/${created.id}`,
    });
    expect(delRes.statusCode).toBe(200);
    expect(delRes.json()).toEqual({ deleted: true });

    const afterList = await app.inject({ method: 'GET', url: '/api/v1/connectors/ics' });
    expect(afterList.json()).toHaveLength(0);
  });

  it('enforces previewHash TOCTOU (409 on stale feed), confirmed=true, manualOverride protection on update & removal, notes/status preservation, and 304 + forceRefresh', async () => {
    const { app, feeds, course2it60, course2il50 } = await createConnectorFixture({
      useInjectedFetcher: true,
    });

    const feedUrl = 'https://mytimetable.tue.nl/ical/q2-schedule.ics';
    const icsV1 = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:lec-1',
      'DTSTART:20261110T090000Z',
      'DTEND:20261110T104500Z',
      'SUMMARY:2IT60 Lecture 1: Propositional Logic',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:lec-2',
      'DTSTART:20261112T130000Z',
      'DTEND:20261112T144500Z',
      'SUMMARY:2IT60 Lecture 2: Natural Deduction',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:lec-3',
      'DTSTART:20261113T100000Z',
      'DTEND:20261113T114500Z',
      'SUMMARY:2IL50 Lecture 1: Asymptotic Bounds',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:lec-4-keep',
      'DTSTART:20261114T100000Z',
      'DTEND:20261114T114500Z',
      'SUMMARY:2IL50 Lecture 2: Recurrence Trees',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:exam-1',
      'DTSTART:20270115T090000Z',
      'DTEND:20270115T120000Z',
      'SUMMARY:2IT60 Final Exam',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    feeds.set(feedUrl, { icsText: icsV1, etag: '"etag-v1"' });

    const sub = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/connectors/ics',
        payload: {
          kind: 'MyTimetable',
          label: 'Q2 Timetable',
          feedUrl,
        },
      })
    ).json();

    const previewRes1 = await app.inject({
      method: 'POST',
      url: `/api/v1/connectors/ics/${sub.id}/preview`,
      payload: {},
    });
    expect(previewRes1.statusCode).toBe(200);
    const preview1 = previewRes1.json();
    expect(preview1.notModified).toBe(false);
    expect(preview1.etag).toBe('"etag-v1"');
    expect(preview1.previewHash).toMatch(/^[a-f0-9]{64}$/);
    expect(preview1.diff.added).toHaveLength(5);

    // Preview must never mutate DB
    expect(app.aristotleStore.academic.listLectures(course2it60.id)).toHaveLength(0);
    expect(app.aristotleStore.connectors.getSubscription(sub.id)?.lastSyncedAt).toBeNull();

    // Apply without confirmed: true must reject 400
    const unconfirmedRes = await app.inject({
      method: 'POST',
      url: `/api/v1/connectors/ics/${sub.id}/apply`,
      payload: { confirmed: false, previewHash: preview1.previewHash },
    });
    expect(unconfirmedRes.statusCode).toBe(400);
    expect(unconfirmedRes.json().error).toBe('ERR_CONFIRMATION_REQUIRED');

    // Apply without previewHash must reject 400
    const missingHashRes = await app.inject({
      method: 'POST',
      url: `/api/v1/connectors/ics/${sub.id}/apply`,
      payload: { confirmed: true },
    });
    expect(missingHashRes.statusCode).toBe(400);
    expect(missingHashRes.json().error).toBe('ERR_PREVIEW_HASH_REQUIRED');

    // Apply with mismatched/stale previewHash must reject 409 Conflict
    const staleHashRes = await app.inject({
      method: 'POST',
      url: `/api/v1/connectors/ics/${sub.id}/apply`,
      payload: { confirmed: true, previewHash: '0'.repeat(64) },
    });
    expect(staleHashRes.statusCode).toBe(409);
    expect(staleHashRes.json().error).toBe('ERR_ICS_PREVIEW_STALE');
    expect(app.aristotleStore.academic.listLectures(course2it60.id)).toHaveLength(0);

    // Apply with confirmed: true and exact previewHash succeeds
    const applyRes1 = await app.inject({
      method: 'POST',
      url: `/api/v1/connectors/ics/${sub.id}/apply`,
      payload: { confirmed: true, previewHash: preview1.previewHash },
    });
    expect(applyRes1.statusCode).toBe(200);
    const apply1 = applyRes1.json();
    expect(apply1.applied).toEqual({
      added: 5,
      updated: 0,
      removed: 0,
      skippedManualOverrides: 0,
    });
    expect(apply1.subscription.lastEtag).toBe('"etag-v1"');

    // Subsequent preview with same ETag returns 304 notModified, while forceRefresh: true parses fully
    const preview304 = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/connectors/ics/${sub.id}/preview`,
        payload: {},
      })
    ).json();
    expect(preview304.notModified).toBe(true);

    const previewForced = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/connectors/ics/${sub.id}/preview`,
        payload: { forceRefresh: true },
      })
    ).json();
    expect(previewForced.notModified).toBe(false);
    expect(previewForced.diff.unchangedCount).toBe(5);

    const logicLectures = app.aristotleStore.academic.listLectures(course2it60.id);
    const dsLectures = app.aristotleStore.academic.listLectures(course2il50.id);
    const lec1 = logicLectures.find((l) => l.externalUid === 'lec-1')!;
    const lec2 = logicLectures.find((l) => l.externalUid === 'lec-2')!;
    const dsLec1 = dsLectures.find((l) => l.externalUid === 'lec-3')!;
    const dsLecKeep = dsLectures.find((l) => l.externalUid === 'lec-4-keep')!;
    const exam1 = app.aristotleStore.academic.listExams(course2it60.id)[0]!;

    // Notes + status update on lec1 must NOT set manualOverride
    const notesPatch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/lectures/${lec1.id}`,
      payload: { notes: 'Review truth tables before tutorial', status: 'Studied' },
    });
    expect(notesPatch.statusCode).toBe(200);
    expect(notesPatch.json().manualOverride).toBe(false);

    // Schedule edit on lec2 & dsLecKeep auto-sets manualOverride = true
    const schedPatch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/lectures/${lec2.id}`,
      payload: { title: 'My Custom Deduction Workshop', notes: 'Custom study plan' },
    });
    expect(schedPatch.statusCode).toBe(200);
    expect(schedPatch.json().manualOverride).toBe(true);

    await app.inject({
      method: 'PATCH',
      url: `/api/v1/lectures/${dsLecKeep.id}`,
      payload: { title: 'My Kept Recurrence Trees Session' },
    });

    // Update exam allowedAids (non-schedule) -> must NOT set manualOverride, and must be preserved on exam schedule update
    const examAidsPatch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/exams/${exam1.id}`,
      payload: { allowedAids: 'FormulaSheet' },
    });
    expect(examAidsPatch.statusCode).toBe(200);
    expect(examAidsPatch.json().manualOverride).toBe(false);

    // Feed v2: lec-1 updated, lec-2 changed (manualOverride protects), exam-1 duration changed, lec-3 & lec-4-keep removed from feed
    const icsV2 = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:lec-1',
      'DTSTART:20261110T110000Z',
      'DTEND:20261110T124500Z',
      'SUMMARY:2IT60 Lecture 1: Propositional Logic (Room Change)',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:lec-2',
      'DTSTART:20261112T160000Z',
      'DTEND:20261112T174500Z',
      'SUMMARY:2IT60 Lecture 2: Feed Attempt Overwrite',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:exam-1',
      'DTSTART:20270115T090000Z',
      'DTEND:20270115T113000Z',
      'SUMMARY:2IT60 Final Exam',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    feeds.set(feedUrl, { icsText: icsV2, etag: '"etag-v2"' });

    const preview2 = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/connectors/ics/${sub.id}/preview`,
        payload: {},
      })
    ).json();
    expect(preview2.diff.updated).toHaveLength(2); // lec-1 and exam-1
    expect(preview2.diff.removed).toHaveLength(1); // dsLec1 only
    expect(preview2.diff.skippedManualOverrides).toHaveLength(2); // lec-2 (update) + dsLecKeep (removal)

    // Default applyRemovals=false must keep dsLec1 and NOT persist lastEtag because removals were deferred
    const applyNoRemovals = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/connectors/ics/${sub.id}/apply`,
        payload: { confirmed: true, previewHash: preview2.previewHash },
      })
    ).json();
    expect(applyNoRemovals.applied).toEqual({
      added: 0,
      updated: 2,
      removed: 0,
      skippedManualOverrides: 2,
    });
    expect(applyNoRemovals.subscription.lastEtag).toBeNull();
    expect(app.aristotleStore.academic.getLecture(dsLec1.id)).not.toBeNull();

    // Re-preview (not trapped by 304!) and apply with applyRemovals: true
    const preview3 = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/connectors/ics/${sub.id}/preview`,
        payload: {},
      })
    ).json();
    expect(preview3.notModified).toBe(false);
    expect(preview3.diff.removed).toHaveLength(1);

    const applyWithRemovals = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/connectors/ics/${sub.id}/apply`,
        payload: {
          confirmed: true,
          previewHash: preview3.previewHash,
          applyRemovals: true,
        },
      })
    ).json();
    expect(applyWithRemovals.applied).toEqual({
      added: 0,
      updated: 0,
      removed: 1,
      skippedManualOverrides: 2,
    });

    // Verify lec-1 preserved user notes & Studied status
    const refreshedLec1 = app.aristotleStore.academic.getLecture(lec1.id)!;
    expect(refreshedLec1.title).toBe('2IT60 Lecture 1: Propositional Logic (Room Change)');
    expect(refreshedLec1.notes).toBe('Review truth tables before tutorial');
    expect(refreshedLec1.status).toBe('Studied');

    // Verify exam-1 updated durationMinutes while preserving allowedAids = FormulaSheet
    const refreshedExam1 = app.aristotleStore.academic.getExam(exam1.id)!;
    expect(refreshedExam1.durationMinutes).toBe(150);
    expect(refreshedExam1.allowedAids).toBe('FormulaSheet');

    // Verify lec-2 and dsLecKeep (manualOverride = true) were protected from update AND deletion!
    expect(app.aristotleStore.academic.getLecture(lec2.id)?.title).toBe(
      'My Custom Deduction Workshop'
    );
    expect(app.aristotleStore.academic.getLecture(dsLecKeep.id)?.title).toBe(
      'My Kept Recurrence Trees Session'
    );
    expect(app.aristotleStore.academic.getLecture(dsLec1.id)).toBeNull();

    // Deleting subscription preserves all imported academic rows
    const delSub = await app.inject({
      method: 'DELETE',
      url: `/api/v1/connectors/ics/${sub.id}`,
    });
    expect(delSub.statusCode).toBe(200);
    expect(app.aristotleStore.academic.listLectures(course2it60.id)).toHaveLength(2);
    expect(app.aristotleStore.academic.listExams(course2it60.id)).toHaveLength(1);
  });

  it('auto-marks manualOverride on assignment & exam schedule PATCH and preserves assignment status/hintTiers on sync updates', async () => {
    const { app, feeds, course2it60 } = await createConnectorFixture({
      useInjectedFetcher: true,
    });

    const feedUrl = 'https://canvas.tue.nl/feeds/calendars/user_asg.ics';
    feeds.set(feedUrl, {
      etag: '"c1"',
      icsText: [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:asg-1',
        'DTSTART:20261118T225900Z',
        'DTEND:20261118T225900Z',
        'SUMMARY:Homework 1 [2IT60]',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:asg-2',
        'DTSTART:20261125T225900Z',
        'DTEND:20261125T225900Z',
        'SUMMARY:Homework 2 [2IT60]',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:mid-1',
        'DTSTART:20261205T123000Z',
        'DTEND:20261205T143000Z',
        'SUMMARY:Midterm Exam [2IT60]',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'),
    });

    const sub = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/connectors/ics',
        payload: { kind: 'CanvasCalendar', label: 'Canvas Q2', feedUrl },
      })
    ).json();

    const p1 = (
      await app.inject({ method: 'POST', url: `/api/v1/connectors/ics/${sub.id}/preview`, payload: {} })
    ).json();
    await app.inject({
      method: 'POST',
      url: `/api/v1/connectors/ics/${sub.id}/apply`,
      payload: { confirmed: true, previewHash: p1.previewHash },
    });

    const asgs = app.aristotleStore.academic.listAssignments(course2it60.id);
    const asg1 = asgs.find((a) => a.externalUid === 'asg-1')!;
    const asg2 = asgs.find((a) => a.externalUid === 'asg-2')!;
    const mid1 = app.aristotleStore.academic.listExams(course2it60.id)[0]!;

    // Update status + notes + hintTiers on asg1 (not schedule) -> manualOverride stays false
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/assignments/${asg1.id}`,
      payload: { status: 'InProgress', notes: 'Stuck on Q3' },
    });
    app.aristotleStore.academic.updateAssignment(asg1.id, { hintTiers: { Q3: 2 } });

    // Schedule edit on asg2 and mid1 -> auto-sets manualOverride = true
    const asg2Patch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/assignments/${asg2.id}`,
      payload: { dueAt: '2026-11-26T22:59:00.000Z' },
    });
    expect(asg2Patch.json().manualOverride).toBe(true);

    const mid1Patch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/exams/${mid1.id}`,
      payload: { durationMinutes: 150 },
    });
    expect(mid1Patch.json().manualOverride).toBe(true);

    // Feed v2 modifies all 3
    feeds.set(feedUrl, {
      etag: '"c2"',
      icsText: [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:asg-1',
        'DTSTART:20261119T225900Z',
        'DTEND:20261119T225900Z',
        'SUMMARY:Homework 1 (Extended) [2IT60]',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:asg-2',
        'DTSTART:20261124T225900Z',
        'DTEND:20261124T225900Z',
        'SUMMARY:Homework 2 Feed Attempt [2IT60]',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:mid-1',
        'DTSTART:20261205T123000Z',
        'DTEND:20261205T140000Z',
        'SUMMARY:Midterm Exam Feed Attempt [2IT60]',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'),
    });

    const p2 = (
      await app.inject({ method: 'POST', url: `/api/v1/connectors/ics/${sub.id}/preview`, payload: {} })
    ).json();
    expect(p2.diff.updated).toHaveLength(1);
    expect(p2.diff.skippedManualOverrides).toHaveLength(2);

    await app.inject({
      method: 'POST',
      url: `/api/v1/connectors/ics/${sub.id}/apply`,
      payload: { confirmed: true, previewHash: p2.previewHash },
    });

    const refreshedAsg1 = app.aristotleStore.academic.getAssignment(asg1.id)!;
    expect(refreshedAsg1.title).toBe('Homework 1 (Extended) [2IT60]');
    expect(refreshedAsg1.status).toBe('InProgress');
    expect(refreshedAsg1.notes).toBe('Stuck on Q3');
    expect(refreshedAsg1.hintTiers).toEqual({ Q3: 2 });

    expect(app.aristotleStore.academic.getAssignment(asg2.id)?.dueAt).toBe(
      '2026-11-26T22:59:00.000Z'
    );
    expect(app.aristotleStore.academic.getExam(mid1.id)?.durationMinutes).toBe(150);
  });

  it('exposes test-only offline ICS fixtures hook ONLY when enableTestHooks is true and still enforces HTTPS/SSRF validation', async () => {
    // When enableTestHooks is false, __test route must return 404
    const disabledFx = await createConnectorFixture({
      useInjectedFetcher: false,
      enableTestHooks: false,
    });
    const hiddenRes = await disabledFx.app.inject({
      method: 'POST',
      url: '/api/v1/__test/connectors/ics-fixtures',
      payload: {
        url: 'https://canvas.tue.nl/feeds/calendars/user_e2e.ics',
        icsText: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR',
      },
    });
    expect(hiddenRes.statusCode).toBe(404);

    // When enableTestHooks is true, still enforces HTTPS/SSRF validation
    const { app, course2it60 } = await createConnectorFixture({
      useInjectedFetcher: false,
      enableTestHooks: true,
    });

    const badFixture = await app.inject({
      method: 'POST',
      url: '/api/v1/__test/connectors/ics-fixtures',
      payload: {
        url: 'http://127.0.0.1/evil.ics',
        icsText: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR',
      },
    });
    expect(badFixture.statusCode).toBe(400);

    const fixtureUrl = 'https://canvas.tue.nl/feeds/calendars/user_e2e.ics';
    const regFixture = await app.inject({
      method: 'POST',
      url: '/api/v1/__test/connectors/ics-fixtures',
      payload: {
        url: fixtureUrl,
        etag: '"e2e-etag-1"',
        icsText: [
          'BEGIN:VCALENDAR',
          'VERSION:2.0',
          'BEGIN:VEVENT',
          'UID:e2e-hw-1',
          'DTSTART:20261119T225900Z',
          'DTEND:20261119T225900Z',
          'SUMMARY:Assignment 1: Sets [2IT60]',
          'END:VEVENT',
          'END:VCALENDAR',
        ].join('\r\n'),
      },
    });
    expect(regFixture.statusCode).toBe(200);

    const sub = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/connectors/ics',
        payload: {
          kind: 'CanvasCalendar',
          label: 'Canvas E2E Feed',
          feedUrl: fixtureUrl,
        },
      })
    ).json();

    const preview = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/connectors/ics/${sub.id}/preview`,
        payload: {},
      })
    ).json();
    expect(preview.diff.added).toHaveLength(1);
    expect(preview.diff.added[0]).toMatchObject({
      entityType: 'assignment',
      courseId: course2it60.id,
      title: 'Assignment 1: Sets [2IT60]',
    });

    const apply = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/connectors/ics/${sub.id}/apply`,
        payload: { confirmed: true, previewHash: preview.previewHash },
      })
    ).json();
    expect(apply.applied.added).toBe(1);
    expect(app.aristotleStore.academic.listAssignments(course2it60.id)).toHaveLength(1);
  });
});
