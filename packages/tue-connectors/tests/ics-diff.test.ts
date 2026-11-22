import { EventEmitter } from 'node:events';
import type https from 'node:https';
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
const RESIT_WINDOW_END = '2027-04-09T23:59:59.999Z';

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

  it('rejects non-HTTPS protocols, non-443 ports, embedded credentials, local hostnames, and private/special-use IPs', () => {
    const forbiddenUrls = [
      'http://canvas.tue.nl/feeds/calendars/user_1.ics',
      'file:///etc/passwd',
      'data:text/calendar,BEGIN:VCALENDAR',
      'javascript:alert(1)',
      'https://canvas.tue.nl:8443/feeds/calendars/user_1.ics',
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
      'https://192.88.99.1/feed.ics',
      'https://169.254.169.254/latest/meta-data/',
      'https://100.64.0.10/feed.ics',
      'https://[::1]/feed.ics',
      'https://[fe80::1]/feed.ics',
      'https://[fc00::1]/feed.ics',
      'https://[fd12:3456::1]/feed.ics',
      'https://[::ffff:127.0.0.1]/feed.ics',
      'https://[::ffff:169.254.169.254]/feed.ics',
      'https://[::ffff:0:127.0.0.1]/feed.ics',
      'https://[2002:7f00:0001::1]/feed.ics',
      'https://[2001:0000:4136:e378:8000:63bf:3fff:fdd2]/feed.ics',
      'https://[64:ff9b:1::127.0.0.1]/feed.ics',
    ];

    for (const url of forbiddenUrls) {
      expect(() => validateIcsFeedUrl(url), `expected rejection for ${url}`).toThrow(
        IcsConnectorError
      );
    }
  });

  it('classifies private, loopback, link-local, CGNAT, ULA, tunneling, and IPv4-mapped IPv6 addresses accurately', () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('10.20.30.40')).toBe(true);
    expect(isPrivateOrReservedIp('172.20.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('192.168.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('192.88.99.1')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('100.100.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('fe80::abcd')).toBe(true);
    expect(isPrivateOrReservedIp('fd00::1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:192.168.1.1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:7f00:1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:0:7f00:1')).toBe(true);
    expect(isPrivateOrReservedIp('2002:7f00:0001::1')).toBe(true);
    expect(isPrivateOrReservedIp('2001::1')).toBe(true);
    expect(isPrivateOrReservedIp('64:ff9b:1::1')).toBe(true);

    // Public IPs must be permitted
    expect(isPrivateOrReservedIp('131.155.2.7')).toBe(false);
    expect(isPrivateOrReservedIp('172.32.0.1')).toBe(false);
    expect(isPrivateOrReservedIp('2001:610:1108::1')).toBe(false);
  });

  it('pins the validated IP into node:https socket lookup (defeating DNS rebinding), preserves SNI/Host, and never sends credentials', async () => {
    let capturedOptions: Record<string, unknown> | null = null;
    const fakeHttpsRequest = ((
      options: Record<string, unknown>,
      onResponse: (res: unknown) => void
    ) => {
      capturedOptions = options;
      const req = new EventEmitter() as EventEmitter & {
        end: () => void;
        destroy: () => void;
      };
      req.destroy = () => {};
      req.end = () => {
        const res = new EventEmitter() as EventEmitter & {
          statusCode: number;
          headers: Record<string, string>;
          resume: () => void;
          destroy: () => void;
        };
        res.statusCode = 200;
        res.headers = { etag: '"pinned-v1"' };
        res.resume = () => {};
        res.destroy = () => {};
        onResponse(res);
        queueMicrotask(() => {
          res.emit('data', Buffer.from('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR'));
          res.emit('end');
        });
      };
      return req;
    }) as unknown as typeof https.request;

    const dnsLookup = vi.fn().mockResolvedValue([{ address: '131.155.2.7', family: 4 }]);
    const res = await fetchIcsFeed(
      { url: 'https://canvas.tue.nl/feeds/calendars/user_1.ics', etag: '"old-etag"' },
      { dnsLookup, httpsRequestImpl: fakeHttpsRequest }
    );

    expect(res.notModified).toBe(false);
    expect(dnsLookup).toHaveBeenCalledTimes(1);
    expect(capturedOptions).not.toBeNull();
    expect(capturedOptions!.servername).toBe('canvas.tue.nl');
    expect(capturedOptions!.rejectUnauthorized).toBe(true);
    const reqHeaders = capturedOptions!.headers as Record<string, string>;
    expect(reqHeaders.Host).toBe('canvas.tue.nl');
    expect(reqHeaders['If-None-Match']).toBe('"old-etag"');
    expect(reqHeaders.Authorization).toBeUndefined();
    expect(reqHeaders.Cookie).toBeUndefined();

    // Verify the custom lookup callback returns the exact pinned public IP without re-querying DNS
    const lookupFn = capturedOptions!.lookup as (
      host: string,
      opts: Record<string, unknown>,
      cb: (err: Error | null, addr: unknown, fam?: number) => void
    ) => void;
    let resolvedAddr: unknown = null;
    let resolvedFam: number | undefined;
    lookupFn('canvas.tue.nl', {}, (_err, addr, fam) => {
      resolvedAddr = addr;
      resolvedFam = fam;
    });
    expect(resolvedAddr).toBe('131.155.2.7');
    expect(resolvedFam).toBe(4);
    expect(dnsLookup).toHaveBeenCalledTimes(1);
    expect(capturedOptions!.agent).toBe(false);
  });

  it('enforces DNS timeout, destroys redirect/error streams, enforces body size cap, and handles premature close and stalled body timeout on the production node:https path', async () => {
    // 1. Stalled DNS lookup respects overall timeoutMs
    await expect(
      fetchIcsFeed(
        { url: 'https://slow-dns.tue.nl/feed.ics', timeoutMs: 40 },
        {
          dnsLookup: () => new Promise(() => {}),
          httpsRequestImpl: vi.fn() as unknown as typeof https.request,
        }
      )
    ).rejects.toMatchObject({ code: 'ERR_ICS_TIMEOUT' });

    const makeMockHttps = (
      handler: (
        res: EventEmitter & {
          statusCode: number;
          headers: Record<string, string>;
          complete: boolean;
          destroy: ReturnType<typeof vi.fn>;
        },
        req: EventEmitter & { end: () => void; destroy: ReturnType<typeof vi.fn> }
      ) => void
    ) =>
      ((_opts: Record<string, unknown>, onResponse: (res: unknown) => void) => {
        const req = new EventEmitter() as EventEmitter & {
          end: () => void;
          destroy: ReturnType<typeof vi.fn>;
        };
        req.destroy = vi.fn();
        req.end = () => {
          const res = new EventEmitter() as EventEmitter & {
            statusCode: number;
            headers: Record<string, string>;
            complete: boolean;
            destroy: ReturnType<typeof vi.fn>;
          };
          res.statusCode = 200;
          res.headers = {};
          res.complete = false;
          res.destroy = vi.fn();
          handler(res, req);
          onResponse(res);
        };
        return req;
      }) as unknown as typeof https.request;

    const publicDns = async () => [{ address: '131.155.2.7', family: 4 }];

    // 2. Non-2xx response destroys both res and req instead of draining body
    let errorResDestroy: ReturnType<typeof vi.fn> | null = null;
    let errorReqDestroy: ReturnType<typeof vi.fn> | null = null;
    await expect(
      fetchIcsFeed(
        { url: 'https://canvas.tue.nl/feeds/err.ics' },
        {
          dnsLookup: publicDns,
          httpsRequestImpl: makeMockHttps((res, req) => {
            res.statusCode = 500;
            errorResDestroy = res.destroy;
            errorReqDestroy = req.destroy;
          }),
        }
      )
    ).rejects.toMatchObject({ code: 'ERR_ICS_FETCH_FAILED' });
    expect(errorResDestroy).toHaveBeenCalled();
    expect(errorReqDestroy).toHaveBeenCalled();

    // 3. Redirect destroys hop stream and rejects unsafe redirect target
    let redirectResDestroy: ReturnType<typeof vi.fn> | null = null;
    await expect(
      fetchIcsFeed(
        { url: 'https://canvas.tue.nl/feeds/redir.ics' },
        {
          dnsLookup: publicDns,
          httpsRequestImpl: makeMockHttps((res) => {
            res.statusCode = 302;
            res.headers = { location: 'https://127.0.0.1/internal.ics' };
            redirectResDestroy = res.destroy;
          }),
        }
      )
    ).rejects.toMatchObject({ code: 'ERR_ICS_SSRF_BLOCKED' });
    expect(redirectResDestroy).toHaveBeenCalled();

    // 4. Oversized streaming body on node:https destroys stream and throws ERR_ICS_TOO_LARGE
    await expect(
      fetchIcsFeed(
        { url: 'https://canvas.tue.nl/feeds/huge.ics', maxBytes: 128 },
        {
          dnsLookup: publicDns,
          httpsRequestImpl: makeMockHttps((res) => {
            queueMicrotask(() => {
              res.emit('data', Buffer.alloc(256, 0x41));
            });
          }),
        }
      )
    ).rejects.toMatchObject({ code: 'ERR_ICS_TOO_LARGE' });

    // 5. Premature close before end rejects immediately with ERR_ICS_FETCH_FAILED
    await expect(
      fetchIcsFeed(
        { url: 'https://canvas.tue.nl/feeds/truncated.ics', timeoutMs: 2000 },
        {
          dnsLookup: publicDns,
          httpsRequestImpl: makeMockHttps((res) => {
            queueMicrotask(() => {
              res.emit('data', Buffer.from('BEGIN:VCALENDAR\r\n'));
              res.complete = false;
              res.emit('close');
            });
          }),
        }
      )
    ).rejects.toMatchObject({ code: 'ERR_ICS_FETCH_FAILED' });

    // 6. Stalled body on node:https destroys activeRes & req on timeoutMs
    let stalledResDestroy: ReturnType<typeof vi.fn> | null = null;
    await expect(
      fetchIcsFeed(
        { url: 'https://canvas.tue.nl/feeds/stalled.ics', timeoutMs: 40 },
        {
          dnsLookup: publicDns,
          httpsRequestImpl: makeMockHttps((res) => {
            stalledResDestroy = res.destroy;
            queueMicrotask(() => {
              res.emit('data', Buffer.from('BEGIN:VCALENDAR\r\n'));
            });
          }),
        }
      )
    ).rejects.toMatchObject({ code: 'ERR_ICS_TIMEOUT' });
    expect(stalledResDestroy).toHaveBeenCalled();

    // 7. UTF-8 BOM-prefixed .ics feeds parse cleanly
    const bomIcs = `\uFEFFBEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:bom-1\r\nDTSTART:20261116T225900Z\r\nDTEND:20261116T225900Z\r\nSUMMARY:BOM HW [2IT60]\r\nEND:VEVENT\r\nEND:VCALENDAR`;
    const parsedBom = parseIcsFeed(bomIcs, {
      kind: 'CanvasCalendar',
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      courses: COURSES,
    });
    expect(parsedBom.events).toHaveLength(1);
    expect(parsedBom.events[0]?.externalUid).toBe('bom-1');
  });

  it('blocks DNS private resolution, unsafe/downgraded redirects, redirect loops, oversized responses, and header/body timeouts while supporting 304 ETag', async () => {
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

    // Redirect to private IP blocked
    await expect(
      fetchIcsFeed(
        { url: 'https://canvas.tue.nl/feeds/calendars/user_1.ics' },
        {
          dnsLookup: async () => [{ address: '131.155.2.7', family: 4 }],
          fetchImpl: vi
            .fn()
            .mockResolvedValueOnce(
              new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/secret.ics' } })
            ) as unknown as typeof globalThis.fetch,
        }
      )
    ).rejects.toMatchObject({ code: 'ERR_ICS_SSRF_BLOCKED' });

    // Redirect HTTPS -> HTTP downgrade blocked
    await expect(
      fetchIcsFeed(
        { url: 'https://canvas.tue.nl/feeds/calendars/user_1.ics' },
        {
          dnsLookup: async () => [{ address: '131.155.2.7', family: 4 }],
          fetchImpl: vi
            .fn()
            .mockResolvedValueOnce(
              new Response(null, {
                status: 302,
                headers: { location: 'http://canvas.tue.nl/feeds/calendars/user_1.ics' },
              })
            ) as unknown as typeof globalThis.fetch,
        }
      )
    ).rejects.toMatchObject({ code: 'ERR_ICS_INVALID_URL' });

    // Too many redirects blocked
    await expect(
      fetchIcsFeed(
        { url: 'https://canvas.tue.nl/feeds/calendars/hop0.ics', maxRedirects: 2 },
        {
          dnsLookup: async () => [{ address: '131.155.2.7', family: 4 }],
          fetchImpl: vi.fn().mockImplementation(async () =>
            new Response(null, {
              status: 302,
              headers: { location: 'https://canvas.tue.nl/feeds/calendars/next.ics' },
            })
          ) as unknown as typeof globalThis.fetch,
        }
      )
    ).rejects.toMatchObject({ code: 'ERR_ICS_TOO_MANY_REDIRECTS' });

    // 304 Not Modified without credentials
    const capturedHeaders: Headers[] = [];
    const notModifiedFetch = vi
      .fn()
      .mockImplementation(async (_input: unknown, init?: RequestInit) => {
        capturedHeaders.push(new Headers(init?.headers));
        return new Response(null, { status: 304, headers: { etag: '"v2-etag"' } });
      });

    const res304 = await fetchIcsFeed(
      { url: 'https://canvas.tue.nl/feeds/calendars/user_1.ics', etag: '"v2-etag"' },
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

    // Oversized body blocked
    await expect(
      fetchIcsFeed(
        { url: 'https://canvas.tue.nl/feeds/calendars/user_1.ics', maxBytes: 512 },
        {
          dnsLookup: async () => [{ address: '131.155.2.7', family: 4 }],
          fetchImpl: vi
            .fn()
            .mockResolvedValueOnce(
              new Response('A'.repeat(2048), {
                status: 200,
                headers: { 'content-type': 'text/calendar' },
              })
            ) as unknown as typeof globalThis.fetch,
        }
      )
    ).rejects.toMatchObject({ code: 'ERR_ICS_TOO_LARGE' });

    // Stalled headers timeout
    await expect(
      fetchIcsFeed(
        { url: 'https://canvas.tue.nl/feeds/calendars/slow-headers.ics', timeoutMs: 40 },
        {
          dnsLookup: async () => [{ address: '131.155.2.7', family: 4 }],
          fetchImpl: vi.fn().mockImplementation(
            (_url: unknown, init?: RequestInit) =>
              new Promise((_resolve, reject) => {
                init?.signal?.addEventListener('abort', () => reject(new Error('Aborted')));
              })
          ) as unknown as typeof globalThis.fetch,
        }
      )
    ).rejects.toMatchObject({ code: 'ERR_ICS_TIMEOUT' });

    // Stalled body streaming timeout (Slowloris defense)
    const stalledStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('BEGIN:VCALENDAR\r\n'));
        // Never closes
      },
    });
    await expect(
      fetchIcsFeed(
        { url: 'https://canvas.tue.nl/feeds/calendars/slow-body.ics', timeoutMs: 50 },
        {
          dnsLookup: async () => [{ address: '131.155.2.7', family: 4 }],
          fetchImpl: vi
            .fn()
            .mockResolvedValueOnce(
              new Response(stalledStream, {
                status: 200,
                headers: { 'content-type': 'text/calendar' },
              })
            ) as unknown as typeof globalThis.fetch,
        }
      )
    ).rejects.toMatchObject({ code: 'ERR_ICS_TIMEOUT' });
  });
});

describe('ICS Parser: CanvasCalendar & MyTimetable with RRULE / EXDATE / RECURRENCE-ID (Task 4.1)', () => {
  it('rejects non-iCalendar HTTP 200 HTML/text responses instead of treating them as empty feeds', () => {
    const htmlLogin = '<!doctype html><html><body><h1>TU/e SSO Login</h1></body></html>';
    expect(() =>
      parseIcsFeed(htmlLogin, {
        kind: 'CanvasCalendar',
        windowStart: WINDOW_START,
        windowEnd: WINDOW_END,
        courses: COURSES,
      })
    ).toThrow(IcsConnectorError);

    try {
      parseIcsFeed('{"error":"session expired"}', {
        kind: 'MyTimetable',
        windowStart: WINDOW_START,
        windowEnd: WINDOW_END,
        courses: COURSES,
      });
    } catch (err) {
      expect(err).toMatchObject({ code: 'ERR_ICS_PARSE_FAILED' });
    }
  });

  it('parses CanvasCalendar events into assignments and exams, excludes exam-prep phrases from exams, uses courseMapping, and separates unmatched events', () => {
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
      'UID:canvas-practice-exam',
      'DTSTAMP:20261108T080000Z',
      'DTSTART:20261128T180000Z',
      'DTEND:20261128T180000Z',
      'SUMMARY:Practice Exam Questions [2IT60]',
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

    expect(parsed.events).toHaveLength(4);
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

    // "Practice Exam Questions" must stay an assignment, not an Exam
    const practiceExam = parsed.events.find((e) => e.externalUid === 'canvas-practice-exam');
    expect(practiceExam?.entityType).toBe('assignment');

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

  it('expands MyTimetable RRULE lectures strictly within regular quartile end (not resit end), honors EXDATE, RECURRENCE-ID & CANCELLED overrides, and includes Resit exams in resitWindowEnd', () => {
    const timetableIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TimeEdit//MyTimetable TU/e//EN',
      'BEGIN:VEVENT',
      'UID:tt-2il50-lec',
      'DTSTAMP:20261108T080000Z',
      'DTSTART:20261109T090000Z',
      'DTEND:20261109T104500Z',
      'RRULE:FREQ=WEEKLY;COUNT=25',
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
      'UID:tt-2il50-lec',
      'DTSTAMP:20261108T080600Z',
      'RECURRENCE-ID:20261130T090000Z',
      'DTSTART:20261130T090000Z',
      'DTEND:20261130T104500Z',
      'STATUS:CANCELLED',
      'SUMMARY:2IL50 Lecture - Cancelled Holiday',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:tt-2il50-final',
      'DTSTAMP:20261108T080000Z',
      'DTSTART:20270118T080000Z',
      'DTEND:20270118T110000Z',
      'CATEGORIES:Tentamen',
      'SUMMARY:2IL50 Final Tentamen',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:tt-2il50-resit',
      'DTSTAMP:20261108T080000Z',
      'DTSTART:20270402T080000Z',
      'DTEND:20270402T110000Z',
      'CATEGORIES:Hertentamen',
      'SUMMARY:2IL50 Resit Exam',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const parsedFull = parseIcsFeed(timetableIcs, {
      kind: 'MyTimetable',
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      resitWindowEnd: RESIT_WINDOW_END,
      quartileStartDate: QUARTILE_START,
      courses: COURSES,
    });

    const fullLectures = parsedFull.events.filter((e) => e.entityType === 'lecture');
    // Nov 9 -> Jan 18 has 11 Mondays; Nov 16 excluded via EXDATE, Nov 30 excluded via STATUS:CANCELLED -> 9 lectures
    // Crucially: recurring lectures NEVER spill into Feb-Apr even though resitWindowEnd is 2027-04-09!
    expect(fullLectures).toHaveLength(9);
    expect(fullLectures.every((l) => l.scheduledAt <= WINDOW_END)).toBe(true);
    expect(fullLectures.some((l) => l.scheduledAt.startsWith('2026-11-16'))).toBe(false);
    expect(fullLectures.some((l) => l.scheduledAt.startsWith('2026-11-30'))).toBe(false);

    const overridden = fullLectures.find((l) => l.weekNumber === 3);
    expect(overridden).toMatchObject({
      externalUid: 'tt-2il50-lec::2026-11-23T09:00:00.000Z',
      title: '2IL50 Lecture - Moved Guest Session',
      scheduledAt: '2026-11-23T13:00:00.000Z',
      isRecurringInstance: true,
      isOverride: true,
    });

    const finalExam = parsedFull.events.find((e) => e.externalUid === 'tt-2il50-final');
    expect(finalExam).toMatchObject({
      entityType: 'exam',
      courseId: 'course-2il50',
      examKind: 'Final',
      examAt: '2027-01-18T08:00:00.000Z',
      durationMinutes: 180,
    });

    // Resit exam within resitWindowEnd IS included
    const resitExam = parsedFull.events.find((e) => e.externalUid === 'tt-2il50-resit');
    expect(resitExam).toMatchObject({
      entityType: 'exam',
      courseId: 'course-2il50',
      examKind: 'Resit',
      examAt: '2027-04-02T08:00:00.000Z',
      durationMinutes: 180,
    });

    // Verify RECURRENCE-ID override updates an existing previously-synced occurrence in computeIcsDiff
    const diffOverride = computeIcsDiff({
      parsedEvents: [overridden!],
      previouslySynced: [
        {
          externalUid: 'tt-2il50-lec::2026-11-23T09:00:00.000Z',
          entityType: 'lecture',
          entityId: 'lec-w3',
          lastHash: 'old',
        },
      ],
      existingEntities: [
        {
          id: 'lec-w3',
          entityType: 'lecture',
          courseId: 'course-2il50',
          externalUid: 'tt-2il50-lec::2026-11-23T09:00:00.000Z',
          manualOverride: false,
          title: '2IL50 Lecture - Algorithms & Trees',
          scheduledAt: '2026-11-23T09:00:00.000Z',
          weekNumber: 3,
        },
      ],
    });
    expect(diffOverride.added).toHaveLength(0);
    expect(diffOverride.updated).toHaveLength(1);
    expect(diffOverride.updated[0]?.entityId).toBe('lec-w3');
    expect(diffOverride.updated[0]?.changes).toEqual(
      expect.arrayContaining([
        {
          field: 'scheduledAt',
          before: '2026-11-23T09:00:00.000Z',
          after: '2026-11-23T13:00:00.000Z',
        },
      ])
    );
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
