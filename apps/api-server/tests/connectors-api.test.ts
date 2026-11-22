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

async function createConnectorFixture(options?: { useInjectedFetcher?: boolean }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-connectors-api-'));
  const feeds = new Map<string, { icsText: string; etag: string | null }>();
  const app = await buildApiServer({
    dataRoot: dir,
    runtimeAdapter: new MockRuntimeAdapter(),
    bindHost: '127.0.0.1',
    port: 0,
    enableTestHooks: true,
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
  it('supports subscription CRUD and rejects non-HTTPS and SSRF URLs on POST and PATCH', async () => {
    const { app } = await createConnectorFixture({ useInjectedFetcher: true });

    for (const badUrl of [
      'http://canvas.tue.nl/feeds/calendars/user_1.ics',
      'https://127.0.0.1/feed.ics',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.5/feed.ics',
      'https://localhost/feed.ics',
      'https://user:pass@canvas.tue.nl/feeds/calendars/user_1.ics',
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
      payload: { label: 'Q2 Canvas Updated', enabled: false },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json()).toMatchObject({
      id: created.id,
      label: 'Q2 Canvas Updated',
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

  it('previews without mutating DB, requires confirmed=true on apply, preserves notes & manualOverride=1, and auto-marks manualOverride on schedule PATCH', async () => {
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
    expect(preview1.diff.added).toHaveLength(4);
    expect(preview1.diff.updated).toHaveLength(0);
    expect(preview1.diff.removed).toHaveLength(0);
    expect(preview1.diff.skippedManualOverrides).toHaveLength(0);

    expect(app.aristotleStore.academic.listLectures(course2it60.id)).toHaveLength(0);
    expect(app.aristotleStore.academic.listLectures(course2il50.id)).toHaveLength(0);
    expect(app.aristotleStore.academic.listExams(course2it60.id)).toHaveLength(0);
    expect(app.aristotleStore.connectors.getSubscription(sub.id)?.lastSyncedAt).toBeNull();

    const unconfirmedRes = await app.inject({
      method: 'POST',
      url: `/api/v1/connectors/ics/${sub.id}/apply`,
      payload: { confirmed: false },
    });
    expect(unconfirmedRes.statusCode).toBe(400);
    expect(unconfirmedRes.json().error).toBe('ERR_CONFIRMATION_REQUIRED');
    expect(app.aristotleStore.academic.listLectures(course2it60.id)).toHaveLength(0);

    const applyRes1 = await app.inject({
      method: 'POST',
      url: `/api/v1/connectors/ics/${sub.id}/apply`,
      payload: { confirmed: true },
    });
    expect(applyRes1.statusCode).toBe(200);
    const apply1 = applyRes1.json();
    expect(apply1.applied).toEqual({
      added: 4,
      updated: 0,
      removed: 0,
      skippedManualOverrides: 0,
    });
    expect(apply1.subscription.lastSyncedAt).toBeTruthy();
    expect(apply1.subscription.lastEtag).toBe('"etag-v1"');

    const logicLectures = app.aristotleStore.academic.listLectures(course2it60.id);
    expect(logicLectures).toHaveLength(2);
    const lec1 = logicLectures.find((l) => l.externalUid === 'lec-1')!;
    const lec2 = logicLectures.find((l) => l.externalUid === 'lec-2')!;
    const dsLec = app.aristotleStore.academic.listLectures(course2il50.id)[0]!;
    expect(lec1.manualOverride).toBe(false);
    expect(lec2.manualOverride).toBe(false);

    const notesPatch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/lectures/${lec1.id}`,
      payload: { notes: 'Review truth tables before tutorial' },
    });
    expect(notesPatch.statusCode).toBe(200);
    expect(notesPatch.json().manualOverride).toBe(false);
    expect(notesPatch.json().notes).toBe('Review truth tables before tutorial');

    const schedPatch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/lectures/${lec2.id}`,
      payload: { title: 'My Custom Deduction Workshop', notes: 'Custom study plan' },
    });
    expect(schedPatch.statusCode).toBe(200);
    expect(schedPatch.json().manualOverride).toBe(true);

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
      'DTEND:20270115T120000Z',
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
    expect(preview2.diff.updated).toHaveLength(1);
    expect(preview2.diff.updated[0].entityId).toBe(lec1.id);
    expect(preview2.diff.removed).toHaveLength(1);
    expect(preview2.diff.removed[0].entityId).toBe(dsLec.id);
    expect(preview2.diff.skippedManualOverrides).toHaveLength(1);
    expect(preview2.diff.skippedManualOverrides[0]).toMatchObject({
      entityId: lec2.id,
      reason: 'manual_override_update',
    });

    const apply2 = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/connectors/ics/${sub.id}/apply`,
        payload: { confirmed: true, applyRemovals: true },
      })
    ).json();
    expect(apply2.applied).toEqual({
      added: 0,
      updated: 1,
      removed: 1,
      skippedManualOverrides: 1,
    });

    const refreshedLec1 = app.aristotleStore.academic.getLecture(lec1.id)!;
    expect(refreshedLec1.title).toBe('2IT60 Lecture 1: Propositional Logic (Room Change)');
    expect(refreshedLec1.scheduledAt).toBe('2026-11-10T11:00:00.000Z');
    expect(refreshedLec1.notes).toBe('Review truth tables before tutorial');

    const refreshedLec2 = app.aristotleStore.academic.getLecture(lec2.id)!;
    expect(refreshedLec2.title).toBe('My Custom Deduction Workshop');
    expect(refreshedLec2.scheduledAt).toBe('2026-11-12T13:00:00.000Z');
    expect(refreshedLec2.notes).toBe('Custom study plan');

    expect(app.aristotleStore.academic.getLecture(dsLec.id)).toBeNull();

    const delSub = await app.inject({
      method: 'DELETE',
      url: `/api/v1/connectors/ics/${sub.id}`,
    });
    expect(delSub.statusCode).toBe(200);
    expect(app.aristotleStore.academic.listLectures(course2it60.id)).toHaveLength(2);
    expect(app.aristotleStore.academic.listExams(course2it60.id)).toHaveLength(1);
  });

  it('supports test-only offline ICS fixtures hook while still enforcing HTTPS/SSRF validation', async () => {
    const { app, course2it60 } = await createConnectorFixture({ useInjectedFetcher: false });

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
        payload: { confirmed: true },
      })
    ).json();
    expect(apply.applied.added).toBe(1);
    expect(app.aristotleStore.academic.listAssignments(course2it60.id)).toHaveLength(1);
  });
});
