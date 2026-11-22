import { describe, expect, it, vi } from 'vitest';
import {
  IcsConnectorError,
  computeIcsDiff,
  computePreviewHash,
  fetchIcsFeed,
  isPrivateOrReservedIp,
  parseIcsFeed,
  validateIcsFeedUrl,
  type CourseRef,
  type ExistingSyncedEntity,
  type PreviouslySyncedEventRef,
} from '../src/index.js';

const COURSES: CourseRef[] = [
  { id: 'course-2it60', code: '2IT60', name: 'Logic and Set Theory' },
  { id: 'course-2ip90', code: '2IP90', name: 'Programming' },
  { id: 'course-2il50', code: '2IL50', name: 'Data Structures' },
];

const QUARTILE_START = '2026-11-09';
const WINDOW_START = '2026-11-09T00:00:00.000Z';
const WINDOW_END = '2027-01-24T23:59:59.999Z';

describe('HTTPS & SSRF URL Validation (Task 4.1)', () => {
  it('accepts legitimate HTTPS TU/e Canvas and MyTimetable feed URLs', () => {
    const canvas = validateIcsFeedUrl('https://canvas.tue.nl/feeds/calendars/user_abc123.ics');
    expect(canvas.hostname).toBe('canvas.tue.nl');
    expect(canvas.normalizedUrl).toBe('https://canvas.tue.nl/feeds/calendars/user_abc123.ics');

    const timetable = validateIcsFeedUrl(
      'https://mytimetable.tue.nl/ical/personal?token=readonly-feed'
    );
    expect(timetable.hostname).toBe('mytimetable.tue.nl');
  });

  it('rejects non-HTTPS protocols, embedded credentials, local hostnames, and private/metadata IPs', () => {
    const forbiddenUrls = [
      'http://canvas.tue.nl/feeds/calendars/user_1.ics',
      'file:///etc/passwd',
      'data:text/calendar,BEGIN:VCALENDAR',
      'javascript:alert(1)',
      'https://user:secret@canvas.tue.nl/feeds/calendars/user_1.ics',
      'https://localhost/feed.ics',
      'https://api.localhost/feed.ics',
      'https://printer.local/feed.ics',
      'https://service.internal/feed.ics',
      'https://127.0.0.1/feed.ics',
      'https://127.10.20.30/feed.ics',
      'https://0.0.0.0/feed.ics',
      'https://10.0.0.42/feed.ics',
      'https://172.16.0.5/feed.ics',
      'https://172.31.255.10/feed.ics',
      'https://192.168.1.15/feed.ics',
      'https://169.254.169.254/latest/meta-data/',
      'https://100.64.0.10/feed.ics',
      'https://[::1]/feed.ics',
      'https://[fe80::1]/feed.ics',
      'https://[fc00::1]/feed.ics',
      'https://[fd12:3456::1]/feed.ics',
      'https://[::ffff:127.0.0.1]/feed.ics',
      'https://[::ffff:169.254.169.254]/feed.ics',
    ];

    for (const url of forbiddenUrls) {
      expect(() => validateIcsFeedUrl(url), `expected rejection for ${url}`).toThrow(
        IcsConnectorError
      );
    }
  });

  it('classifies private, loopback, link-local, CGNAT, ULA, and IPv4-mapped IPv6 addresses accurately', () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('10.20.30.40')).toBe(true);
    expect(isPrivateOrReservedIp('172.20.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('192.168.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('100.100.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('fe80::abcd')).toBe(true);
    expect(isPrivateOrReservedIp('fd00::1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:192.168.1.1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:7f00:1')).toBe(true);

    // Public IPs must be permitted
    expect(isPrivateOrReservedIp('131.155.2.7')).toBe(false);
    expect(isPrivateOrReservedIp('172.32.0.1')).toBe(false);
    expect(isPrivateOrReservedIp('2001:610:1108::1')).toBe(false);
  });

  it('blocks DNS rebinding to private IPs, unsafe redirects, and oversized responses while supporting ETag 304 without credentials', async () => {
    const fetchSpy = vi.fn();
    await expect(
      fetchIcsFeed(
        { url: 'https://evil-rebind.example.com/feed.ics' },
        {
          dnsLookup: async () => [{ address: '169.254.169.254', family: 4 }],
          fetchImpl: fetchSpy as unknown as typeof globalThis.fetch,
        }
      )
    ).rejects.toMatchObject({ code: 'ERR_ICS_SSRF_BLOCKED' });
    expect(fetchSpy).not.toHaveBeenCalled();

    const redirectToPrivateFetch = vi.fn().mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: 'https://127.0.0.1/secret.ics' },
      })
    );
    await expect(
      fetchIcsFeed(
        { url: 'https://canvas.tue.nl/feeds/calendars/user_1.ics' },
        {
          dnsLookup: async () => [{ address: '131.155.2.7', family: 4 }],
          fetchImpl: redirectToPrivateFetch as unknown as typeof globalThis.fetch,
        }
      )
    ).rejects.toMatchObject({ code: 'ERR_ICS_SSRF_BLOCKED' });

    const capturedHeaders: Headers[] = [];
    const notModifiedFetch = vi
      .fn()
      .mockImplementation(async (_input: unknown, init?: RequestInit) => {
        capturedHeaders.push(new Headers(init?.headers));
        return new Response(null, {
          status: 304,
          headers: { etag: '"v2-etag"' },
        });
      });

    const res304 = await fetchIcsFeed(
      {
        url: 'https://canvas.tue.nl/feeds/calendars/user_1.ics',
        etag: '"v2-etag"',
      },
      {
        dnsLookup: async () => [{ address: '131.155.2.7', family: 4 }],
        fetchImpl: notModifiedFetch as unknown as typeof globalThis.fetch,
      }
    );
    expect(res304.notModified).toBe(true);
    expect(res304.etag).toBe('"v2-etag"');
    expect(capturedHeaders[0]?.get('if-none-match')).toBe('"v2-etag"');
    expect(capturedHeaders[0]?.get('authorization')).toBeNull();
    expect(capturedHeaders[0]?.get('cookie')).toBeNull();

    const hugeFetch = vi.fn().mockResolvedValueOnce(
      new Response('A'.repeat(2048), {
        status: 200,
        headers: { 'content-type': 'text/calendar' },
      })
    );
    await expect(
      fetchIcsFeed(
        { url: 'https://canvas.tue.nl/feeds/calendars/user_1.ics', maxBytes: 512 },
        {
          dnsLookup: async () => [{ address: '131.155.2.7', family: 4 }],
          fetchImpl: hugeFetch as unknown as typeof globalThis.fetch,
        }
      )
    ).rejects.toMatchObject({ code: 'ERR_ICS_TOO_LARGE' });
  });
});

describe('ICS Parser: CanvasCalendar & MyTimetable with RRULE / EXDATE / RECURRENCE-ID (Task 4.1)', () => {
  it('parses CanvasCalendar events into assignments and exams, uses courseMapping, and separates unmatched events', () => {
    const canvasIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Instructure//Canvas//EN',
      'BEGIN:VEVENT',
      'UID:canvas-hw-1',
      'DTSTAMP:20261108T080000Z',
      'DTSTART:20261116T225900Z',
      'DTEND:20261116T225900Z',
      'SUMMARY:Homework 1: Propositional Logic [2IT60]',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:canvas-midterm-1',
      'DTSTAMP:20261108T080000Z',
      'DTSTART:20261203T123000Z',
      'DTEND:20261203T143000Z',
      'SUMMARY:Midterm Exam [2IT60]',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:canvas-mapped-lab',
      'DTSTAMP:20261108T080000Z',
      'DTSTART:20261120T160000Z',
      'DTEND:20261120T160000Z',
      'SUMMARY:Lab 2: Recursion [PROG-Q2]',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:canvas-unknown-course',
      'DTSTAMP:20261108T080000Z',
      'DTSTART:20261122T180000Z',
      'DTEND:20261122T180000Z',
      'SUMMARY:Career Workshop [0XYZ9]',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const parsed = parseIcsFeed(canvasIcs, {
      kind: 'CanvasCalendar',
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      quartileStartDate: QUARTILE_START,
      courseMapping: { 'PROG-Q2': 'course-2ip90' },
      courses: COURSES,
    });

    expect(parsed.events).toHaveLength(3);
    expect(parsed.unmatchedEvents).toHaveLength(1);
    expect(parsed.unmatchedEvents[0]).toMatchObject({
      externalUid: 'canvas-unknown-course',
      reason: 'no_course_match',
    });

    const hw = parsed.events.find((e) => e.externalUid === 'canvas-hw-1');
    expect(hw).toMatchObject({
      entityType: 'assignment',
      courseId: 'course-2it60',
      courseCode: '2IT60',
      platform: 'Canvas',
      dueAt: '2026-11-16T22:59:00.000Z',
    });
    expect(hw?.contentHash).toMatch(/^[a-f0-9]{64}$/);

    const midterm = parsed.events.find((e) => e.externalUid === 'canvas-midterm-1');
    expect(midterm).toMatchObject({
      entityType: 'exam',
      courseId: 'course-2it60',
      examKind: 'Midterm',
      examAt: '2026-12-03T12:30:00.000Z',
      durationMinutes: 120,
    });

    const mappedLab = parsed.events.find((e) => e.externalUid === 'canvas-mapped-lab');
    expect(mappedLab).toMatchObject({
      entityType: 'assignment',
      courseId: 'course-2ip90',
      courseCode: '2IP90',
    });
  });

  it('expands MyTimetable RRULE lectures strictly within quartile bounds, honors EXDATE and RECURRENCE-ID overrides, and detects exams', () => {
    const timetableIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TimeEdit//MyTimetable TU/e//EN',
      'BEGIN:VEVENT',
      'UID:tt-2il50-lec',
      'DTSTAMP:20261108T080000Z',
      'DTSTART:20261109T090000Z',
      'DTEND:20261109T104500Z',
      'RRULE:FREQ=WEEKLY;COUNT=15',
      'EXDATE:20261116T090000Z',
      'SUMMARY:2IL50 Lecture - Algorithms & Trees',
      'LOCATION:Aud 4',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:tt-2il50-lec',
      'DTSTAMP:20261108T080500Z',
      'RECURRENCE-ID:20261123T090000Z',
      'DTSTART:20261123T130000Z',
      'DTEND:20261123T144500Z',
      'SUMMARY:2IL50 Lecture - Moved Guest Session',
      'LOCATION:Atlas 1.100',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:tt-2il50-final',
      'DTSTAMP:20261108T080000Z',
      'DTSTART:20270118T080000Z',
      'DTEND:20270118T110000Z',
      'CATEGORIES:Tentamen',
      'SUMMARY:2IL50 Final Tentamen',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const shortWindowEnd = '2026-12-02T23:59:59.999Z';
    const parsedShort = parseIcsFeed(timetableIcs, {
      kind: 'MyTimetable',
      windowStart: WINDOW_START,
      windowEnd: shortWindowEnd,
      quartileStartDate: QUARTILE_START,
      courses: COURSES,
    });

    const lectures = parsedShort.events.filter((e) => e.entityType === 'lecture');
    expect(lectures).toHaveLength(3);
    expect(lectures.map((l) => l.weekNumber)).toEqual([1, 3, 4]);
    expect(lectures.some((l) => l.scheduledAt.startsWith('2026-11-16'))).toBe(false);

    const overridden = lectures.find((l) => l.weekNumber === 3);
    expect(overridden).toMatchObject({
      externalUid: 'tt-2il50-lec::2026-11-23T09:00:00.000Z',
      title: '2IL50 Lecture - Moved Guest Session',
      scheduledAt: '2026-11-23T13:00:00.000Z',
      isRecurringInstance: true,
      isOverride: true,
    });

    const parsedFull = parseIcsFeed(timetableIcs, {
      kind: 'MyTimetable',
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      quartileStartDate: QUARTILE_START,
      courses: COURSES,
    });
    const fullLectures = parsedFull.events.filter((e) => e.entityType === 'lecture');
    expect(fullLectures).toHaveLength(10);
    expect(fullLectures.every((l) => l.weekNumber >= 1 && l.weekNumber <= 12)).toBe(true);

    const finalExam = parsedFull.events.find((e) => e.externalUid === 'tt-2il50-final');
    expect(finalExam).toMatchObject({
      entityType: 'exam',
      courseId: 'course-2il50',
      examKind: 'Final',
      examAt: '2027-01-18T08:00:00.000Z',
      durationMinutes: 180,
    });
  });
});

describe('Conflict-Safe Diff Engine (Task 4.1)', () => {
  it('computes added, updated, removed, unchanged, and protects manualOverride=true and user notes', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:uid-new-lec',
      'DTSTART:20261124T100000Z',
      'DTEND:20261124T114500Z',
      'SUMMARY:2IT60 Lecture 5: Relations',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:uid-upd-lec',
      'DTSTART:20261117T140000Z',
      'DTEND:20261117T154500Z',
      'SUMMARY:2IT60 Lecture 2: Predicate Logic (Rescheduled)',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:uid-manual-upd',
      'DTSTART:20261118T110000Z',
      'DTEND:20261118T124500Z',
      'SUMMARY:2IT60 Feed Title Attempt',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:uid-unchanged',
      'DTSTART:20261110T090000Z',
      'DTEND:20261110T104500Z',
      'SUMMARY:2IT60 Lecture 1: Propositions',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const parsed = parseIcsFeed(ics, {
      kind: 'MyTimetable',
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      quartileStartDate: QUARTILE_START,
      courses: COURSES,
    });

    const previouslySynced: PreviouslySyncedEventRef[] = [
      { externalUid: 'uid-upd-lec', entityType: 'lecture', entityId: 'lec-upd', lastHash: 'old-hash-1' },
      { externalUid: 'uid-manual-upd', entityType: 'lecture', entityId: 'lec-manual-upd', lastHash: 'old-hash-2' },
      { externalUid: 'uid-unchanged', entityType: 'lecture', entityId: 'lec-unchanged', lastHash: 'old-hash-3' },
      { externalUid: 'uid-removed-normal', entityType: 'lecture', entityId: 'lec-rem-normal', lastHash: 'old-hash-4' },
      { externalUid: 'uid-removed-manual', entityType: 'lecture', entityId: 'lec-rem-manual', lastHash: 'old-hash-5' },
    ];

    const existingEntities: ExistingSyncedEntity[] = [
      {
        id: 'lec-upd',
        entityType: 'lecture',
        courseId: 'course-2it60',
        externalUid: 'uid-upd-lec',
        manualOverride: false,
        title: '2IT60 Lecture 2: Predicate Logic',
        scheduledAt: '2026-11-17T09:00:00.000Z',
        weekNumber: 2,
        notes: 'My important personal notes about quantifiers',
      },
      {
        id: 'lec-manual-upd',
        entityType: 'lecture',
        courseId: 'course-2it60',
        externalUid: 'uid-manual-upd',
        manualOverride: true,
        title: 'My Custom Lecture Title',
        scheduledAt: '2026-11-18T15:00:00.000Z',
        weekNumber: 2,
        notes: 'Keep my custom time!',
      },
      {
        id: 'lec-unchanged',
        entityType: 'lecture',
        courseId: 'course-2it60',
        externalUid: 'uid-unchanged',
        manualOverride: false,
        title: '2IT60 Lecture 1: Propositions',
        scheduledAt: '2026-11-10T09:00:00.000Z',
        weekNumber: 1,
        notes: 'User notes must never cause false diff',
      },
      {
        id: 'lec-rem-normal',
        entityType: 'lecture',
        courseId: 'course-2it60',
        externalUid: 'uid-removed-normal',
        manualOverride: false,
        title: 'Cancelled Tutorial',
        scheduledAt: '2026-11-12T10:00:00.000Z',
        weekNumber: 1,
      },
      {
        id: 'lec-rem-manual',
        entityType: 'lecture',
        courseId: 'course-2it60',
        externalUid: 'uid-removed-manual',
        manualOverride: true,
        title: 'Manually Kept Session',
        scheduledAt: '2026-11-13T10:00:00.000Z',
        weekNumber: 1,
      },
    ];

    const diff = computeIcsDiff({
      parsedEvents: parsed.events,
      unmatchedEvents: parsed.unmatchedEvents,
      previouslySynced,
      existingEntities,
    });

    expect(diff.added).toHaveLength(1);
    expect(diff.added[0]?.externalUid).toBe('uid-new-lec');

    expect(diff.updated).toHaveLength(1);
    expect(diff.updated[0]?.entityId).toBe('lec-upd');
    expect(diff.updated[0]?.changes).toEqual(
      expect.arrayContaining([
        {
          field: 'title',
          before: '2IT60 Lecture 2: Predicate Logic',
          after: '2IT60 Lecture 2: Predicate Logic (Rescheduled)',
        },
        {
          field: 'scheduledAt',
          before: '2026-11-17T09:00:00.000Z',
          after: '2026-11-17T14:00:00.000Z',
        },
      ])
    );
    expect(diff.updated[0]?.changes.some((c) => (c.field as string) === 'notes')).toBe(false);

    expect(diff.removed).toHaveLength(1);
    expect(diff.removed[0]).toMatchObject({
      externalUid: 'uid-removed-normal',
      entityId: 'lec-rem-normal',
    });

    expect(diff.skippedManualOverrides).toHaveLength(2);
    expect(diff.skippedManualOverrides).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          externalUid: 'uid-manual-upd',
          entityId: 'lec-manual-upd',
          reason: 'manual_override_update',
        }),
        expect.objectContaining({
          externalUid: 'uid-removed-manual',
          entityId: 'lec-rem-manual',
          reason: 'manual_override_removal',
        }),
      ])
    );

    expect(diff.unchangedCount).toBe(1);

    const hash1 = computePreviewHash(diff);
    const hash2 = computePreviewHash(diff);
    expect(hash1).toBe(hash2);
    expect(hash1).toMatch(/^[a-f0-9]{64}$/);
  });
});
