import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import {
  expandRecurringEvent,
  sync as icalSync,
  type EventInstance,
  type ParameterValue,
  type VEvent,
} from 'node-ical';
import type {
  ExamKind,
  IcsSubscriptionKind,
  IcsSyncedEntityType,
} from '@aristotle/shared';

export type IcsConnectorErrorCode =
  | 'ERR_ICS_INVALID_URL'
  | 'ERR_ICS_SSRF_BLOCKED'
  | 'ERR_ICS_FETCH_FAILED'
  | 'ERR_ICS_TOO_LARGE'
  | 'ERR_ICS_TIMEOUT'
  | 'ERR_ICS_TOO_MANY_REDIRECTS'
  | 'ERR_ICS_PARSE_FAILED';

export class IcsConnectorError extends Error {
  readonly code: IcsConnectorErrorCode;

  constructor(code: IcsConnectorErrorCode, message: string) {
    super(message);
    this.name = 'IcsConnectorError';
    this.code = code;
  }
}

export interface ValidatedIcsUrl {
  url: URL;
  normalizedUrl: string;
  hostname: string;
}

export interface IcsFetchRequest {
  url: string;
  etag?: string | null;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

export type IcsFetchResult =
  | {
      notModified: true;
      etag: string | null;
      finalUrl: string;
    }
  | {
      notModified: false;
      icsText: string;
      etag: string | null;
      finalUrl: string;
      byteLength: number;
    };

export interface IcsFetcher {
  fetch(request: IcsFetchRequest): Promise<IcsFetchResult>;
}

export type DnsLookupFn = (
  hostname: string
) => Promise<Array<{ address: string; family: number }>>;

export interface FetchIcsFeedDeps {
  dnsLookup?: DnsLookupFn;
  fetchImpl?: typeof globalThis.fetch;
}

export interface CourseRef {
  id: string;
  code: string;
  name?: string;
}

export interface ParseIcsFeedOptions {
  kind: IcsSubscriptionKind;
  windowStart: string;
  windowEnd: string;
  quartileStartDate?: string;
  courseMapping?: Record<string, string>;
  courses: CourseRef[];
  maxInstancesPerEvent?: number;
}

export interface ParsedIcsEventBase {
  externalUid: string;
  rawUid: string;
  entityType: IcsSyncedEntityType;
  courseId: string;
  courseCode: string;
  title: string;
  contentHash: string;
  isRecurringInstance: boolean;
  isOverride: boolean;
  location: string | null;
}

export interface ParsedLectureEvent extends ParsedIcsEventBase {
  entityType: 'lecture';
  scheduledAt: string;
  weekNumber: number;
}

export interface ParsedAssignmentEvent extends ParsedIcsEventBase {
  entityType: 'assignment';
  dueAt: string;
  platform: 'Canvas';
}

export interface ParsedExamEvent extends ParsedIcsEventBase {
  entityType: 'exam';
  examAt: string;
  examKind: ExamKind;
  durationMinutes: number;
}

export type ParsedIcsEvent = ParsedLectureEvent | ParsedAssignmentEvent | ParsedExamEvent;

export interface UnmatchedIcsEvent {
  externalUid: string;
  rawUid: string;
  entityType: IcsSyncedEntityType;
  title: string;
  startAt: string;
  extractedCourseHints: string[];
  reason: 'no_course_match';
}

export interface ParseIcsFeedResult {
  events: ParsedIcsEvent[];
  unmatchedEvents: UnmatchedIcsEvent[];
  totalRawVEvents: number;
  windowStart: string;
  windowEnd: string;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024; // 10 MiB
const DEFAULT_MAX_REDIRECTS = 3;
const DEFAULT_MAX_INSTANCES_PER_EVENT = 500;
const MAX_URL_LENGTH = 2048;

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);

function unwrapIpLiteral(raw: string): string {
  let cleaned = raw.trim().toLowerCase();
  if (cleaned.startsWith('[') && cleaned.endsWith(']')) {
    cleaned = cleaned.slice(1, -1);
  }
  const zoneIdx = cleaned.indexOf('%');
  if (zoneIdx !== -1) {
    cleaned = cleaned.slice(0, zoneIdx);
  }
  return cleaned;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return true;
  const nums = parts.map((p) => Number.parseInt(p, 10));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = nums as [number, number, number, number];

  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24, 192.0.2.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24
  if (a >= 224) return true; // Multicast + reserved + broadcast

  return false;
}

function parseIpv6Groups(ip: string): number[] | null {
  const lower = unwrapIpLiteral(ip);
  const doubleColonParts = lower.split('::');
  if (doubleColonParts.length > 2) {
    return null;
  }

  const expandHalf = (half: string): number[] | null => {
    if (half === '') return [];
    const tokens = half.split(':');
    const groups: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]!;
      if (token.includes('.')) {
        if (i !== tokens.length - 1 || !net.isIPv4(token)) {
          return null;
        }
        const octets = token.split('.').map((o) => Number.parseInt(o, 10));
        groups.push(((octets[0]! << 8) | octets[1]!) & 0xffff);
        groups.push(((octets[2]! << 8) | octets[3]!) & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(token)) {
          return null;
        }
        groups.push(Number.parseInt(token, 16));
      }
    }
    return groups;
  };

  if (doubleColonParts.length === 1) {
    const groups = expandHalf(doubleColonParts[0]!);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = expandHalf(doubleColonParts[0]!);
  const right = expandHalf(doubleColonParts[1]!);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const cleaned = unwrapIpLiteral(ip);
  const ipVersion = net.isIP(cleaned);
  if (ipVersion === 4) {
    return isPrivateOrReservedIpv4(cleaned);
  }
  if (ipVersion === 6) {
    const groups = parseIpv6Groups(cleaned);
    if (!groups) return true;
    const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];

    // Unspecified (::) and loopback (::1)
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0) {
      if (g7 === 0 || g7 === 1) return true;
    }

    // IPv4-mapped IPv6 (::ffff:0:0/96) — rejected unconditionally for SSRF defense
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
      return true;
    }

    // IPv4-compatible IPv6 (::/96)
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      return true;
    }

    // NAT64 well-known prefix (64:ff9b::/96)
    if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      return true;
    }

    // Discard prefix (100::/64)
    if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) {
      return true;
    }

    // Documentation (2001:db8::/32)
    if (g0 === 0x2001 && g1 === 0x0db8) {
      return true;
    }

    // ULA (fc00::/7)
    if ((g0 & 0xfe00) === 0xfc00) {
      return true;
    }

    // Link-local (fe80::/10) and deprecated site-local (fec0::/10)
    if ((g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0) {
      return true;
    }

    // Multicast (ff00::/8)
    if ((g0 & 0xff00) === 0xff00) {
      return true;
    }

    return false;
  }

  // Anything not recognized as a valid IP is treated as unsafe when checked as an IP.
  return true;
}

export function validateIcsFeedUrl(rawUrl: string): ValidatedIcsUrl {
  if (typeof rawUrl !== 'string') {
    throw new IcsConnectorError('ERR_ICS_INVALID_URL', 'ICS feed URL must be a string.');
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH) {
    throw new IcsConnectorError(
      'ERR_ICS_INVALID_URL',
      'ICS feed URL must be non-empty and at most 2048 characters.'
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new IcsConnectorError('ERR_ICS_INVALID_URL', `Invalid ICS feed URL: '${trimmed}'.`);
  }

  if (parsed.protocol !== 'https:') {
    throw new IcsConnectorError(
      'ERR_ICS_INVALID_URL',
      `Only read-only HTTPS .ics URLs are allowed (received '${parsed.protocol}').`
    );
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new IcsConnectorError(
      'ERR_ICS_SSRF_BLOCKED',
      'ICS feed URLs must not contain embedded credentials.'
    );
  }

  const rawHost = parsed.hostname.toLowerCase();
  const hostNoTrailingDot = rawHost.endsWith('.') ? rawHost.slice(0, -1) : rawHost;
  const unwrappedHost = unwrapIpLiteral(hostNoTrailingDot);

  if (!unwrappedHost) {
    throw new IcsConnectorError('ERR_ICS_INVALID_URL', 'ICS feed URL must include a hostname.');
  }

  if (
    unwrappedHost === 'localhost' ||
    unwrappedHost.endsWith('.localhost') ||
    unwrappedHost.endsWith('.local') ||
    unwrappedHost.endsWith('.internal') ||
    unwrappedHost.endsWith('.home.arpa') ||
    unwrappedHost.endsWith('.lan')
  ) {
    throw new IcsConnectorError(
      'ERR_ICS_SSRF_BLOCKED',
      `Local or internal hostname '${unwrappedHost}' is blocked for .ics sync.`
    );
  }

  const ipType = net.isIP(unwrappedHost);
  if (ipType !== 0) {
    if (isPrivateOrReservedIp(unwrappedHost)) {
      throw new IcsConnectorError(
        'ERR_ICS_SSRF_BLOCKED',
        `Private, loopback, or reserved IP '${unwrappedHost}' is blocked for .ics sync.`
      );
    }
  } else if (!unwrappedHost.includes('.')) {
    throw new IcsConnectorError(
      'ERR_ICS_SSRF_BLOCKED',
      `Single-label hostname '${unwrappedHost}' is blocked for .ics sync.`
    );
  }

  return {
    url: parsed,
    normalizedUrl: parsed.toString(),
    hostname: unwrappedHost,
  };
}

async function readResponseTextWithCap(
  response: Response,
  maxBytes: number
): Promise<{
  text: string;
  byteLength: number;
}> {
  const contentLength = response.headers.get('content-length');
  if (contentLength !== null) {
    const declared = Number.parseInt(contentLength, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new IcsConnectorError(
        'ERR_ICS_TOO_LARGE',
        `ICS feed size (${declared} bytes) exceeds maximum allowed limit (${maxBytes} bytes).`
      );
    }
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new IcsConnectorError(
            'ERR_ICS_TOO_LARGE',
            `ICS feed exceeded maximum allowed size of ${maxBytes} bytes.`
          );
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return {
      text: new TextDecoder('utf-8').decode(merged),
      byteLength: totalBytes,
    };
  }

  const buffer = new Uint8Array(await response.arrayBuffer());
  if (buffer.byteLength > maxBytes) {
    throw new IcsConnectorError(
      'ERR_ICS_TOO_LARGE',
      `ICS feed exceeded maximum allowed size of ${maxBytes} bytes.`
    );
  }
  return {
    text: new TextDecoder('utf-8').decode(buffer),
    byteLength: buffer.byteLength,
  };
}

export async function fetchIcsFeed(
  request: IcsFetchRequest,
  deps: FetchIcsFeedDeps = {}
): Promise<IcsFetchResult> {
  const dnsLookup: DnsLookupFn =
    deps.dnsLookup ??
    (async (hostname: string) => {
      const records = await dns.lookup(hostname, { all: true });
      return records.map((r) => ({ address: r.address, family: r.family }));
    });
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = request.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = request.maxRedirects ?? DEFAULT_MAX_REDIRECTS;

  let currentValidated = validateIcsFeedUrl(request.url);
  let redirectHops = 0;

  while (true) {
    if (net.isIP(currentValidated.hostname) === 0) {
      let resolved: Array<{ address: string; family: number }>;
      try {
        resolved = await dnsLookup(currentValidated.hostname);
      } catch (err) {
        throw new IcsConnectorError(
          'ERR_ICS_FETCH_FAILED',
          `DNS lookup failed for '${currentValidated.hostname}': ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }

      if (!resolved || resolved.length === 0) {
        throw new IcsConnectorError(
          'ERR_ICS_FETCH_FAILED',
          `DNS lookup returned no addresses for '${currentValidated.hostname}'.`
        );
      }

      for (const addr of resolved) {
        if (isPrivateOrReservedIp(addr.address)) {
          throw new IcsConnectorError(
            'ERR_ICS_SSRF_BLOCKED',
            `Host '${currentValidated.hostname}' resolved to non-public IP '${addr.address}'.`
          );
        }
      }
    }

    // Strictly read-only headers: never send Canvas PAT, Authorization, or Cookie headers
    const headers: Record<string, string> = {
      Accept: 'text/calendar, text/plain;q=0.9',
      'User-Agent': 'Aristotle-ICS-Sync/1.0 (read-only)',
    };
    if (request.etag) {
      headers['If-None-Match'] = request.etag;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response: Response;
    try {
      response = await fetchImpl(currentValidated.normalizedUrl, {
        method: 'GET',
        redirect: 'manual',
        headers,
        signal: controller.signal,
      });
    } catch (err) {
      if (controller.signal.aborted) {
        throw new IcsConnectorError(
          'ERR_ICS_TIMEOUT',
          `Fetching ICS feed timed out after ${timeoutMs}ms.`
        );
      }
      throw new IcsConnectorError(
        'ERR_ICS_FETCH_FAILED',
        `Failed to fetch ICS feed: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      clearTimeout(timer);
    }

    if (REDIRECT_STATUS_CODES.has(response.status)) {
      if (redirectHops >= maxRedirects) {
        throw new IcsConnectorError(
          'ERR_ICS_TOO_MANY_REDIRECTS',
          `ICS feed exceeded maximum redirect limit (${maxRedirects}).`
        );
      }
      const location = response.headers.get('location');
      if (!location) {
        throw new IcsConnectorError(
          'ERR_ICS_FETCH_FAILED',
          `ICS feed redirect (${response.status}) missing Location header.`
        );
      }
      let nextRawUrl: string;
      try {
        nextRawUrl = new URL(location, currentValidated.normalizedUrl).toString();
      } catch {
        throw new IcsConnectorError(
          'ERR_ICS_INVALID_URL',
          `Invalid redirect Location '${location}'.`
        );
      }
      currentValidated = validateIcsFeedUrl(nextRawUrl);
      redirectHops += 1;
      continue;
    }

    if (response.status === 304) {
      return {
        notModified: true,
        etag: response.headers.get('etag') ?? request.etag ?? null,
        finalUrl: currentValidated.normalizedUrl,
      };
    }

    if (!response.ok) {
      throw new IcsConnectorError(
        'ERR_ICS_FETCH_FAILED',
        `ICS feed responded with HTTP ${response.status}.`
      );
    }

    const { text, byteLength } = await readResponseTextWithCap(response, maxBytes);
    return {
      notModified: false,
      icsText: text,
      etag: response.headers.get('etag'),
      finalUrl: currentValidated.normalizedUrl,
      byteLength,
    };
  }
}

export const defaultIcsFetcher: IcsFetcher = {
  fetch: (request) => fetchIcsFeed(request),
};

// ── ICS Parsing, RRULE Expansion & TU/e Classification ───────────────────────

function extractParamValue(value: ParameterValue | undefined): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object' && 'val' in value && typeof value.val === 'string') {
    return value.val;
  }
  return String(value);
}

function normalizeTitle(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function extractCategories(event: VEvent): string[] {
  const raw = event.categories;
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw
      .flatMap((item) => extractParamValue(item as ParameterValue).split(','))
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return extractParamValue(raw as unknown as ParameterValue)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const EXAM_SUMMARY_PATTERN =
  /\b(midterm(\s+exam)?|final\s+exam|final\s+test|final\s+tentamen|resit(\s+exam)?|re-?exam|tentamen|hertentamen|deeltentamen|written\s+exam|interim\s+exam|exam)\b/i;

function inferExamKind(text: string): ExamKind {
  if (/\b(resit|hertentamen|re-?exam|retake)\b/i.test(text)) {
    return 'Resit';
  }
  if (/\b(midterm|deeltentamen|interim|tussentoets)\b/i.test(text)) {
    return 'Midterm';
  }
  if (/\bquiz\b/i.test(text)) {
    return 'Quiz';
  }
  return 'Final';
}

function inferExamDurationMinutes(start: Date, end: Date | undefined, examKind: ExamKind): number {
  if (end instanceof Date && !Number.isNaN(end.getTime())) {
    const diffMin = Math.round((end.getTime() - start.getTime()) / 60_000);
    if (diffMin >= 15 && diffMin <= 600) {
      return diffMin;
    }
  }
  switch (examKind) {
    case 'Midterm':
      return 120;
    case 'Quiz':
      return 60;
    case 'Final':
    case 'Resit':
      return 180;
  }
}

function classifyEntityType(
  kind: IcsSubscriptionKind,
  summary: string,
  categories: string[]
): IcsSyncedEntityType {
  const categoriesJoined = categories.join(' ');
  if (kind === 'CanvasCalendar') {
    if (EXAM_SUMMARY_PATTERN.test(summary)) {
      return 'exam';
    }
    return 'assignment';
  }

  // MyTimetable
  if (
    EXAM_SUMMARY_PATTERN.test(summary) ||
    EXAM_SUMMARY_PATTERN.test(categoriesJoined) ||
    categories.some((c) => /^(exam|tentamen|hertentamen|deeltentamen|midterm|resit)$/i.test(c))
  ) {
    return 'exam';
  }
  return 'lecture';
}

export function extractCourseCodeHints(text: string): string[] {
  const hints: string[] = [];
  const seen = new Set<string>();

  const pushHint = (raw: string): void => {
    const cleaned = raw.trim();
    if (!cleaned) return;
    const upper = cleaned.toUpperCase();
    if (!seen.has(upper)) {
      seen.add(upper);
      hints.push(cleaned);
    }
  };

  // 1. Explicit bracketed tags like [2IT60], [PROG-Q2], [2IT60-2026]
  for (const match of text.matchAll(/\[([^\[\]]{2,32})\]/g)) {
    const inside = match[1]?.trim();
    if (inside) {
      pushHint(inside);
      // Also push prefix before dash/space if formatted like [2IT60-2026]
      const prefix = inside.split(/[\s_-]+/)[0];
      if (prefix && prefix.length >= 4 && prefix !== inside) {
        pushHint(prefix);
      }
    }
  }

  // 2. Parenthesized course tags like (2IL50)
  for (const match of text.matchAll(/\(([A-Za-z0-9_-]{4,16})\)/g)) {
    const inside = match[1]?.trim();
    if (inside && /[A-Za-z]/.test(inside) && /\d/.test(inside)) {
      pushHint(inside);
    }
  }

  // 3. Standard TU/e alphanumeric course codes (e.g., 2IT60, 2IP90, 2IL50, 2IRR00, JBM010, 0SAB0)
  for (const match of text.matchAll(
    /\b([0-9][A-Za-z]{2,3}[A-Za-z0-9]{1,3}|[A-Za-z]{2,4}[0-9]{2,4}[A-Za-z0-9]?)\b/g
  )) {
    const token = match[1];
    if (!token || token.length < 4 || token.length > 8) continue;
    const letterCount = (token.match(/[A-Za-z]/g) ?? []).length;
    const digitCount = (token.match(/\d/g) ?? []).length;
    if (letterCount >= 2 && digitCount >= 1) {
      pushHint(token.toUpperCase());
    }
  }

  return hints;
}

function resolveCourse(
  hints: string[],
  searchableText: string,
  courseMapping: Record<string, string>,
  courses: CourseRef[]
): CourseRef | null {
  const courseById = new Map(courses.map((c) => [c.id, c]));
  const courseByUpperCode = new Map(courses.map((c) => [c.code.trim().toUpperCase(), c]));

  const resolveMappedTarget = (target: string): CourseRef | null => {
    const trimmed = target.trim();
    return courseById.get(trimmed) ?? courseByUpperCode.get(trimmed.toUpperCase()) ?? null;
  };

  // 1. Explicit courseMapping by extracted hints (case-insensitive)
  const mappingByUpperKey = new Map<string, string>();
  for (const [k, v] of Object.entries(courseMapping)) {
    const key = k.trim().toUpperCase();
    if (key) {
      mappingByUpperKey.set(key, v);
    }
  }

  for (const hint of hints) {
    const mapped = mappingByUpperKey.get(hint.toUpperCase());
    if (mapped) {
      const course = resolveMappedTarget(mapped);
      if (course) return course;
    }
  }

  // 2. Explicit courseMapping substring match in summary/categories/description
  const upperText = searchableText.toUpperCase();
  for (const [upperKey, mappedTarget] of mappingByUpperKey.entries()) {
    if (upperKey.length >= 2 && upperText.includes(upperKey)) {
      const course = resolveMappedTarget(mappedTarget);
      if (course) return course;
    }
  }

  // 3. Direct match of extracted hints against course codes
  for (const hint of hints) {
    const direct = courseByUpperCode.get(hint.toUpperCase());
    if (direct) return direct;
  }

  // 4. Whole-token match of any known course code in searchable text
  for (const course of courses) {
    const escapedCode = course.code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(^|[^A-Za-z0-9])${escapedCode}([^A-Za-z0-9]|$)`, 'i').test(searchableText)) {
      return course;
    }
  }

  return null;
}

function computeWeekNumber(eventStart: Date, quartileStartDate: string): number {
  const startMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(quartileStartDate.trim());
  let baseUtcMs: number;
  if (startMatch) {
    baseUtcMs = Date.UTC(
      Number.parseInt(startMatch[1]!, 10),
      Number.parseInt(startMatch[2]!, 10) - 1,
      Number.parseInt(startMatch[3]!, 10)
    );
  } else {
    const parsed = new Date(quartileStartDate);
    baseUtcMs = Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate());
  }

  const eventUtcDayMs = Date.UTC(
    eventStart.getUTCFullYear(),
    eventStart.getUTCMonth(),
    eventStart.getUTCDate()
  );
  const diffDays = Math.floor((eventUtcDayMs - baseUtcMs) / 86_400_000);
  const rawWeek = Math.floor(diffDays / 7) + 1;
  return Math.max(1, Math.min(12, rawWeek));
}

function computeEventContentHash(payload: Record<string, unknown>): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function parseIcsFeed(icsText: string, options: ParseIcsFeedOptions): ParseIcsFeedResult {
  const from = new Date(options.windowStart);
  const to = new Date(options.windowEnd);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
    throw new IcsConnectorError(
      'ERR_ICS_PARSE_FAILED',
      `Invalid parse window [${options.windowStart}, ${options.windowEnd}].`
    );
  }

  let parsedCalendar: ReturnType<typeof icalSync.parseICS>;
  try {
    parsedCalendar = icalSync.parseICS(icsText);
  } catch (err) {
    throw new IcsConnectorError(
      'ERR_ICS_PARSE_FAILED',
      `Failed to parse .ics content: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const maxInstances = options.maxInstancesPerEvent ?? DEFAULT_MAX_INSTANCES_PER_EVENT;
  const maxIterations = Math.max(maxInstances * 10, 5000);
  const courseMapping = options.courseMapping ?? {};
  const quartileStartDate = options.quartileStartDate ?? options.windowStart.slice(0, 10);

  const events: ParsedIcsEvent[] = [];
  const unmatchedEvents: UnmatchedIcsEvent[] = [];
  const seenExternalUids = new Set<string>();
  let totalRawVEvents = 0;

  for (const component of Object.values(parsedCalendar)) {
    if (!component || typeof component !== 'object' || !('type' in component)) {
      continue;
    }
    if (component.type !== 'VEVENT') {
      continue;
    }

    const vevent = component as VEvent;
    if (!vevent.start) {
      continue;
    }
    totalRawVEvents += 1;

    let instances: EventInstance[];
    try {
      instances = expandRecurringEvent(vevent, {
        from,
        to,
        includeOverrides: true,
        excludeExdates: true,
        maxIterations,
      });
    } catch (err) {
      throw new IcsConnectorError(
        'ERR_ICS_PARSE_FAILED',
        `Failed to expand VEVENT '${vevent.uid ?? 'unknown'}': ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }

    const cappedInstances =
      instances.length > maxInstances ? instances.slice(0, maxInstances) : instances;

    for (const instance of cappedInstances) {
      const instanceEvent = instance.event;
      if (instanceEvent.status === 'CANCELLED') {
        continue;
      }

      const startIso = instance.start.toISOString();
      const rawUid = (instanceEvent.uid || vevent.uid || '').trim();
      const effectiveRawUid =
        rawUid ||
        crypto
          .createHash('sha256')
          .update(`${extractParamValue(instance.summary)}|${startIso}`)
          .digest('hex')
          .slice(0, 24);

      const occurrenceKey =
        instance.isOverride && instanceEvent.recurrenceid instanceof Date
          ? instanceEvent.recurrenceid.toISOString()
          : startIso;

      const externalUid = instance.isRecurring
        ? `${effectiveRawUid}::${occurrenceKey}`
        : effectiveRawUid;

      if (seenExternalUids.has(externalUid)) {
        continue;
      }
      seenExternalUids.add(externalUid);

      const title = normalizeTitle(
        extractParamValue(instance.summary) ||
          extractParamValue(instanceEvent.summary) ||
          extractParamValue(vevent.summary) ||
          'Untitled Event'
      );
      const description = extractParamValue(instanceEvent.description ?? vevent.description);
      const locationRaw = normalizeTitle(
        extractParamValue(instanceEvent.location ?? vevent.location)
      );
      const location = locationRaw.length > 0 ? locationRaw : null;
      const categories = [...extractCategories(instanceEvent), ...extractCategories(vevent)];

      const entityType = classifyEntityType(options.kind, title, categories);
      const searchableText = [title, categories.join(' '), description].filter(Boolean).join(' ');
      const hints = extractCourseCodeHints(searchableText);
      const matchedCourse = resolveCourse(hints, searchableText, courseMapping, options.courses);

      if (!matchedCourse) {
        unmatchedEvents.push({
          externalUid,
          rawUid: effectiveRawUid,
          entityType,
          title,
          startAt: startIso,
          extractedCourseHints: hints,
          reason: 'no_course_match',
        });
        continue;
      }

      if (entityType === 'lecture') {
        const weekNumber = computeWeekNumber(instance.start, quartileStartDate);
        const contentHash = computeEventContentHash({
          entityType: 'lecture',
          courseId: matchedCourse.id,
          title,
          scheduledAt: startIso,
          weekNumber,
        });
        events.push({
          externalUid,
          rawUid: effectiveRawUid,
          entityType: 'lecture',
          courseId: matchedCourse.id,
          courseCode: matchedCourse.code,
          title,
          scheduledAt: startIso,
          weekNumber,
          contentHash,
          isRecurringInstance: instance.isRecurring,
          isOverride: instance.isOverride,
          location,
        });
      } else if (entityType === 'assignment') {
        const contentHash = computeEventContentHash({
          entityType: 'assignment',
          courseId: matchedCourse.id,
          title,
          dueAt: startIso,
        });
        events.push({
          externalUid,
          rawUid: effectiveRawUid,
          entityType: 'assignment',
          courseId: matchedCourse.id,
          courseCode: matchedCourse.code,
          title,
          dueAt: startIso,
          platform: 'Canvas',
          contentHash,
          isRecurringInstance: instance.isRecurring,
          isOverride: instance.isOverride,
          location,
        });
      } else {
        const examKind = inferExamKind(`${title} ${categories.join(' ')}`);
        const durationMinutes = inferExamDurationMinutes(instance.start, instance.end, examKind);
        const contentHash = computeEventContentHash({
          entityType: 'exam',
          courseId: matchedCourse.id,
          title,
          examAt: startIso,
          durationMinutes,
          examKind,
        });
        events.push({
          externalUid,
          rawUid: effectiveRawUid,
          entityType: 'exam',
          courseId: matchedCourse.id,
          courseCode: matchedCourse.code,
          title,
          examAt: startIso,
          examKind,
          durationMinutes,
          contentHash,
          isRecurringInstance: instance.isRecurring,
          isOverride: instance.isOverride,
          location,
        });
      }
    }
  }

  events.sort((a, b) => {
    const timeA =
      a.entityType === 'lecture'
        ? a.scheduledAt
        : a.entityType === 'assignment'
          ? a.dueAt
          : a.examAt;
    const timeB =
      b.entityType === 'lecture'
        ? b.scheduledAt
        : b.entityType === 'assignment'
          ? b.dueAt
          : b.examAt;
    return timeA.localeCompare(timeB) || a.externalUid.localeCompare(b.externalUid);
  });

  return {
    events,
    unmatchedEvents,
    totalRawVEvents,
    windowStart: from.toISOString(),
    windowEnd: to.toISOString(),
  };
}
