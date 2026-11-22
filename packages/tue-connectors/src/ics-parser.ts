import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import https from 'node:https';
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
  httpsRequestImpl?: typeof https.request;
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
  /** Optional extended end bound solely for Resit exam events (never expands regular lectures/assignments). */
  resitWindowEnd?: string;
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
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 (6to4 relay anycast)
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

    // SIIT IPv4-translated (::ffff:0:0:0/96)
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) {
      return true;
    }

    // IPv4-compatible IPv6 (::/96)
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      return true;
    }

    // NAT64 well-known prefix (64:ff9b::/96) and local-use prefix (64:ff9b:1::/48)
    if (g0 === 0x0064 && g1 === 0xff9b) {
      if (g2 === 0x0001) return true;
      if (g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return true;
    }

    // Discard prefix (100::/64)
    if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) {
      return true;
    }

    // Teredo tunneling (2001::/32)
    if (g0 === 0x2001 && g1 === 0x0000) {
      return true;
    }

    // Documentation (2001:db8::/32)
    if (g0 === 0x2001 && g1 === 0x0db8) {
      return true;
    }

    // 6to4 tunneling (2002::/16 — can embed private/loopback IPv4)
    if (g0 === 0x2002) {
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

  if (parsed.port !== '' && parsed.port !== '443') {
    throw new IcsConnectorError(
      'ERR_ICS_SSRF_BLOCKED',
      `Only standard HTTPS port 443 is allowed for .ics feeds (received port '${parsed.port}').`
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

function cancelResponseBodyQuietly(response: Response): void {
  if (response.body) {
    void response.body.cancel().catch(() => {});
  }
}

async function readResponseTextWithCapAndDeadline(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
  timeoutMs: number
): Promise<{
  text: string;
  byteLength: number;
}> {
  const contentLength = response.headers.get('content-length');
  if (contentLength !== null) {
    const declared = Number.parseInt(contentLength, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      cancelResponseBodyQuietly(response);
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

    const makeTimeoutError = () =>
      new IcsConnectorError(
        'ERR_ICS_TIMEOUT',
        `Fetching ICS feed timed out after ${timeoutMs}ms.`
      );

    if (signal.aborted) {
      await reader.cancel().catch(() => {});
      throw makeTimeoutError();
    }

    let onAbortRef: (() => void) | null = null;
    const abortPromise = new Promise<never>((_, reject) => {
      const handler = (): void => {
        reject(makeTimeoutError());
        void reader.cancel().catch(() => {});
      };
      onAbortRef = handler;
      signal.addEventListener('abort', handler, { once: true });
    });
    // Prevent unhandled rejection if timer fires during an awaited reader.cancel()
    void abortPromise.catch(() => {});

    try {
      while (true) {
        const { done, value } = await Promise.race([reader.read(), abortPromise]);
        if (signal.aborted) {
          throw makeTimeoutError();
        }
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
    } catch (err) {
      if (err instanceof IcsConnectorError) throw err;
      if (signal.aborted) {
        throw makeTimeoutError();
      }
      throw new IcsConnectorError(
        'ERR_ICS_FETCH_FAILED',
        `Failed to read ICS response body: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      if (onAbortRef) {
        signal.removeEventListener('abort', onAbortRef);
      }
      try {
        reader.releaseLock();
      } catch {
        // already released
      }
    }

    if (signal.aborted) {
      throw makeTimeoutError();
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
  if (signal.aborted) {
    throw new IcsConnectorError(
      'ERR_ICS_TIMEOUT',
      `Fetching ICS feed timed out after ${timeoutMs}ms.`
    );
  }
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

interface PinnedHopResponse {
  status: number;
  location: string | null;
  etag: string | null;
  text: string;
  byteLength: number;
}

/**
 * Executes a single HTTPS GET using node:https with a pinned socket `lookup`
 * callback returning the already-validated IP address. Eliminates DNS rebinding
 * TOCTOU while preserving TLS SNI (`servername`) and Host verification.
 */
function executePinnedHttpsGet(params: {
  validated: ValidatedIcsUrl;
  pinnedAddress: { address: string; family: number };
  headers: Record<string, string>;
  maxBytes: number;
  signal: AbortSignal;
  timeoutMs: number;
  httpsRequestImpl: typeof https.request;
}): Promise<PinnedHopResponse> {
  const { validated, pinnedAddress, headers, maxBytes, signal, timeoutMs, httpsRequestImpl } =
    params;

  return new Promise<PinnedHopResponse>((resolve, reject) => {
    if (signal.aborted) {
      reject(
        new IcsConnectorError(
          'ERR_ICS_TIMEOUT',
          `Fetching ICS feed timed out after ${timeoutMs}ms.`
        )
      );
      return;
    }

    let settled = false;
    let activeRes: { destroy: () => void } | null = null;
    const finishError = (err: IcsConnectorError): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      reject(err);
    };
    const finishOk = (res: PinnedHopResponse): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      resolve(res);
    };

    const req = httpsRequestImpl(
      {
        protocol: 'https:',
        hostname: validated.hostname,
        port: 443,
        path: `${validated.url.pathname}${validated.url.search}`,
        method: 'GET',
        agent: false,
        headers: {
          ...headers,
          Host: validated.url.host,
        },
        servername: net.isIP(validated.hostname) === 0 ? validated.hostname : undefined,
        rejectUnauthorized: true,
        lookup: (
          _hostname: string,
          options: unknown,
          callback: (
            err: NodeJS.ErrnoException | null,
            address: string | Array<{ address: string; family: number }>,
            family?: number
          ) => void
        ) => {
          const wantsAll =
            typeof options === 'object' &&
            options !== null &&
            'all' in options &&
            Boolean((options as { all?: boolean }).all);
          if (wantsAll) {
            callback(null, [{ address: pinnedAddress.address, family: pinnedAddress.family }]);
          } else {
            callback(null, pinnedAddress.address, pinnedAddress.family);
          }
        },
      },
      (res) => {
        activeRes = res;
        const status = res.statusCode ?? 0;
        const rawLocation = res.headers.location;
        const location = Array.isArray(rawLocation) ? (rawLocation[0] ?? null) : (rawLocation ?? null);
        const rawEtag = res.headers.etag;
        const etag = Array.isArray(rawEtag) ? (rawEtag[0] ?? null) : (rawEtag ?? null);

        if (REDIRECT_STATUS_CODES.has(status) || status === 304) {
          res.destroy();
          req.destroy();
          finishOk({ status, location, etag, text: '', byteLength: 0 });
          return;
        }

        if (status < 200 || status >= 300) {
          res.destroy();
          req.destroy();
          finishError(
            new IcsConnectorError('ERR_ICS_FETCH_FAILED', `ICS feed responded with HTTP ${status}.`)
          );
          return;
        }

        const rawLen = res.headers['content-length'];
        const lenStr = Array.isArray(rawLen) ? rawLen[0] : rawLen;
        if (lenStr !== undefined) {
          const declared = Number.parseInt(lenStr, 10);
          if (Number.isFinite(declared) && declared > maxBytes) {
            res.destroy();
            req.destroy();
            finishError(
              new IcsConnectorError(
                'ERR_ICS_TOO_LARGE',
                `ICS feed size (${declared} bytes) exceeds maximum allowed limit (${maxBytes} bytes).`
              )
            );
            return;
          }
        }

        const chunks: Buffer[] = [];
        let totalBytes = 0;

        res.on('data', (chunk: Buffer | string) => {
          if (settled) return;
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          totalBytes += buf.byteLength;
          if (totalBytes > maxBytes) {
            res.destroy();
            req.destroy();
            finishError(
              new IcsConnectorError(
                'ERR_ICS_TOO_LARGE',
                `ICS feed exceeded maximum allowed size of ${maxBytes} bytes.`
              )
            );
            return;
          }
          chunks.push(buf);
        });

        res.on('end', () => {
          if (settled) return;
          if (signal.aborted) {
            finishError(
              new IcsConnectorError(
                'ERR_ICS_TIMEOUT',
                `Fetching ICS feed timed out after ${timeoutMs}ms.`
              )
            );
            return;
          }
          const merged = Buffer.concat(chunks, totalBytes);
          finishOk({
            status,
            location,
            etag,
            text: new TextDecoder('utf-8').decode(merged),
            byteLength: totalBytes,
          });
        });

        res.on('close', () => {
          if (settled) return;
          if (signal.aborted) {
            finishError(
              new IcsConnectorError(
                'ERR_ICS_TIMEOUT',
                `Fetching ICS feed timed out after ${timeoutMs}ms.`
              )
            );
            return;
          }
          if (!res.complete) {
            finishError(
              new IcsConnectorError(
                'ERR_ICS_FETCH_FAILED',
                'ICS response stream closed prematurely before completion.'
              )
            );
          }
        });

        res.on('error', (err) => {
          if (signal.aborted) {
            finishError(
              new IcsConnectorError(
                'ERR_ICS_TIMEOUT',
                `Fetching ICS feed timed out after ${timeoutMs}ms.`
              )
            );
            return;
          }
          finishError(
            new IcsConnectorError(
              'ERR_ICS_FETCH_FAILED',
              `Failed to read ICS response body: ${err.message}`
            )
          );
        });
      }
    );

    const onAbort = (): void => {
      activeRes?.destroy();
      req.destroy();
      finishError(
        new IcsConnectorError(
          'ERR_ICS_TIMEOUT',
          `Fetching ICS feed timed out after ${timeoutMs}ms.`
        )
      );
    };
    signal.addEventListener('abort', onAbort, { once: true });

    req.on('error', (err) => {
      if (signal.aborted) {
        finishError(
          new IcsConnectorError(
            'ERR_ICS_TIMEOUT',
            `Fetching ICS feed timed out after ${timeoutMs}ms.`
          )
        );
        return;
      }
      finishError(
        new IcsConnectorError('ERR_ICS_FETCH_FAILED', `Failed to fetch ICS feed: ${err.message}`)
      );
    });

    req.end();
  });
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
  const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = request.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = request.maxRedirects ?? DEFAULT_MAX_REDIRECTS;

  let currentValidated = validateIcsFeedUrl(request.url);
  let redirectHops = 0;

  // Single total deadline across DNS, all redirect hops, and full body streaming
  const controller = new AbortController();
  const overallTimer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    while (true) {
      if (controller.signal.aborted) {
        throw new IcsConnectorError(
          'ERR_ICS_TIMEOUT',
          `Fetching ICS feed timed out after ${timeoutMs}ms.`
        );
      }

      let pinnedAddress: { address: string; family: number };
      const literalIpVersion = net.isIP(currentValidated.hostname);
      if (literalIpVersion === 0) {
        let resolved: Array<{ address: string; family: number }>;
        let onDnsAbort: (() => void) | null = null;
        try {
          const dnsPromise = dnsLookup(currentValidated.hostname);
          void dnsPromise.catch(() => {});
          const dnsAbortPromise = new Promise<never>((_, reject) => {
            if (controller.signal.aborted) {
              reject(
                new IcsConnectorError(
                  'ERR_ICS_TIMEOUT',
                  `Fetching ICS feed timed out after ${timeoutMs}ms.`
                )
              );
              return;
            }
            onDnsAbort = () => {
              reject(
                new IcsConnectorError(
                  'ERR_ICS_TIMEOUT',
                  `Fetching ICS feed timed out after ${timeoutMs}ms.`
                )
              );
            };
            controller.signal.addEventListener('abort', onDnsAbort, { once: true });
          });
          void dnsAbortPromise.catch(() => {});
          resolved = await Promise.race([dnsPromise, dnsAbortPromise]);
        } catch (err) {
          if (err instanceof IcsConnectorError) throw err;
          if (controller.signal.aborted) {
            throw new IcsConnectorError(
              'ERR_ICS_TIMEOUT',
              `Fetching ICS feed timed out after ${timeoutMs}ms.`
            );
          }
          throw new IcsConnectorError(
            'ERR_ICS_FETCH_FAILED',
            `DNS lookup failed for '${currentValidated.hostname}': ${
              err instanceof Error ? err.message : String(err)
            }`
          );
        } finally {
          if (onDnsAbort) {
            controller.signal.removeEventListener('abort', onDnsAbort);
          }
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
        pinnedAddress = resolved[0]!;
      } else {
        pinnedAddress = { address: currentValidated.hostname, family: literalIpVersion };
      }

      // Strictly read-only headers: never send Canvas PAT, Authorization, or Cookie headers
      const headers: Record<string, string> = {
        Accept: 'text/calendar, text/plain;q=0.9',
        'User-Agent': 'Aristotle-ICS-Sync/1.0 (read-only)',
      };
      if (request.etag) {
        headers['If-None-Match'] = request.etag;
      }

      // Use custom fetchImpl ONLY when explicitly injected by tests; default path uses
      // IP-pinned node:https to eliminate DNS rebinding TOCTOU completely.
      if (deps.fetchImpl) {
        let response: Response;
        try {
          response = await deps.fetchImpl(currentValidated.normalizedUrl, {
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
        }

        if (REDIRECT_STATUS_CODES.has(response.status)) {
          const location = response.headers.get('location');
          cancelResponseBodyQuietly(response);
          if (redirectHops >= maxRedirects) {
            throw new IcsConnectorError(
              'ERR_ICS_TOO_MANY_REDIRECTS',
              `ICS feed exceeded maximum redirect limit (${maxRedirects}).`
            );
          }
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
          const etag = response.headers.get('etag') ?? request.etag ?? null;
          cancelResponseBodyQuietly(response);
          return {
            notModified: true,
            etag,
            finalUrl: currentValidated.normalizedUrl,
          };
        }

        if (!response.ok) {
          cancelResponseBodyQuietly(response);
          throw new IcsConnectorError(
            'ERR_ICS_FETCH_FAILED',
            `ICS feed responded with HTTP ${response.status}.`
          );
        }

        const { text, byteLength } = await readResponseTextWithCapAndDeadline(
          response,
          maxBytes,
          controller.signal,
          timeoutMs
        );
        return {
          notModified: false,
          icsText: text,
          etag: response.headers.get('etag'),
          finalUrl: currentValidated.normalizedUrl,
          byteLength,
        };
      }

      const hop = await executePinnedHttpsGet({
        validated: currentValidated,
        pinnedAddress,
        headers,
        maxBytes,
        signal: controller.signal,
        timeoutMs,
        httpsRequestImpl: deps.httpsRequestImpl ?? https.request,
      });

      if (REDIRECT_STATUS_CODES.has(hop.status)) {
        if (redirectHops >= maxRedirects) {
          throw new IcsConnectorError(
            'ERR_ICS_TOO_MANY_REDIRECTS',
            `ICS feed exceeded maximum redirect limit (${maxRedirects}).`
          );
        }
        if (!hop.location) {
          throw new IcsConnectorError(
            'ERR_ICS_FETCH_FAILED',
            `ICS feed redirect (${hop.status}) missing Location header.`
          );
        }
        let nextRawUrl: string;
        try {
          nextRawUrl = new URL(hop.location, currentValidated.normalizedUrl).toString();
        } catch {
          throw new IcsConnectorError(
            'ERR_ICS_INVALID_URL',
            `Invalid redirect Location '${hop.location}'.`
          );
        }
        currentValidated = validateIcsFeedUrl(nextRawUrl);
        redirectHops += 1;
        continue;
      }

      if (hop.status === 304) {
        return {
          notModified: true,
          etag: hop.etag ?? request.etag ?? null,
          finalUrl: currentValidated.normalizedUrl,
        };
      }

      return {
        notModified: false,
        icsText: hop.text,
        etag: hop.etag,
        finalUrl: currentValidated.normalizedUrl,
        byteLength: hop.byteLength,
      };
    }
  } finally {
    clearTimeout(overallTimer);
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

const NON_EXAM_PREP_PHRASE_PATTERN =
  /\b(practice\s+exam|mock\s+exam|sample\s+exam|past\s+exam|exam\s+prep(aration)?|exam\s+review|exam\s+q&a|exam\s+tutorial|exam\s+practice)\b/i;

const EXAM_SUMMARY_PATTERN =
  /\b(midterm(\s+exam)?|final\s+exam|final\s+test|final\s+tentamen|resit(\s+exam)?|re-?exam|tentamen|hertentamen|deeltentamen|written\s+exam|interim\s+exam|exam)\b/i;

function isExamText(text: string): boolean {
  if (NON_EXAM_PREP_PHRASE_PATTERN.test(text)) {
    return false;
  }
  return EXAM_SUMMARY_PATTERN.test(text);
}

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
    if (isExamText(summary)) {
      return 'exam';
    }
    return 'assignment';
  }

  // MyTimetable
  if (
    isExamText(summary) ||
    isExamText(categoriesJoined) ||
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

  for (const match of text.matchAll(/\[([^\[\]]{2,32})\]/g)) {
    const inside = match[1]?.trim();
    if (inside) {
      pushHint(inside);
      const prefix = inside.split(/[\s_-]+/)[0];
      if (prefix && prefix.length >= 4 && prefix !== inside) {
        pushHint(prefix);
      }
    }
  }

  for (const match of text.matchAll(/\(([A-Za-z0-9_-]{4,16})\)/g)) {
    const inside = match[1]?.trim();
    if (inside && /[A-Za-z]/.test(inside) && /\d/.test(inside)) {
      pushHint(inside);
    }
  }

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

  const upperText = searchableText.toUpperCase();
  for (const [upperKey, mappedTarget] of mappingByUpperKey.entries()) {
    if (upperKey.length >= 2 && upperText.includes(upperKey)) {
      const course = resolveMappedTarget(mappedTarget);
      if (course) return course;
    }
  }

  for (const hint of hints) {
    const direct = courseByUpperCode.get(hint.toUpperCase());
    if (direct) return direct;
  }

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

function stripUtf8Bom(raw: string): string {
  return raw.startsWith('\uFEFF') ? raw.slice(1) : raw;
}

function assertValidIcsContainer(icsText: string): void {
  const cleaned = stripUtf8Bom(icsText);
  const hasBegin = /(?:^|\r?\n)BEGIN:VCALENDAR(?:\r?\n|$)/i.test(cleaned);
  const hasEnd = /(?:^|\r?\n)END:VCALENDAR(?:\r?\n|$)/i.test(cleaned);
  if (!hasBegin || !hasEnd) {
    throw new IcsConnectorError(
      'ERR_ICS_PARSE_FAILED',
      'Response is not a valid RFC 5545 iCalendar document (missing BEGIN:VCALENDAR / END:VCALENDAR).'
    );
  }
}

export function parseIcsFeed(icsText: string, options: ParseIcsFeedOptions): ParseIcsFeedResult {
  const normalizedIcsText = stripUtf8Bom(icsText);
  assertValidIcsContainer(normalizedIcsText);

  const from = new Date(options.windowStart);
  const regularTo = new Date(options.windowEnd);
  if (Number.isNaN(from.getTime()) || Number.isNaN(regularTo.getTime()) || from > regularTo) {
    throw new IcsConnectorError(
      'ERR_ICS_PARSE_FAILED',
      `Invalid parse window [${options.windowStart}, ${options.windowEnd}].`
    );
  }

  let resitTo: Date | null = null;
  if (options.resitWindowEnd) {
    const parsedResit = new Date(options.resitWindowEnd);
    if (Number.isNaN(parsedResit.getTime())) {
      throw new IcsConnectorError(
        'ERR_ICS_PARSE_FAILED',
        `Invalid resitWindowEnd '${options.resitWindowEnd}'.`
      );
    }
    if (parsedResit > regularTo) {
      resitTo = parsedResit;
    }
  }

  let parsedCalendar: ReturnType<typeof icalSync.parseICS>;
  try {
    parsedCalendar = icalSync.parseICS(normalizedIcsText);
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

    // Expand regular/recurring events strictly up to regularTo (quartile/exam end);
    // only allow non-recurring Resit exam events to use resitTo.
    const baseTitle = normalizeTitle(extractParamValue(vevent.summary));
    const baseCategories = extractCategories(vevent);
    const baseType = classifyEntityType(options.kind, baseTitle, baseCategories);
    const isResitCandidate =
      !vevent.rrule &&
      baseType === 'exam' &&
      inferExamKind(`${baseTitle} ${baseCategories.join(' ')}`) === 'Resit';
    const expansionTo = isResitCandidate && resitTo ? resitTo : regularTo;

    let instances: EventInstance[];
    try {
      instances = expandRecurringEvent(vevent, {
        from,
        to: expansionTo,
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
      const categories = instance.isOverride
        ? Array.from(new Set([...extractCategories(instanceEvent), ...extractCategories(vevent)]))
        : extractCategories(instanceEvent);

      const entityType = classifyEntityType(options.kind, title, categories);

      // Enforce regular window bound for all non-resit items (even if an override moved past regularTo)
      if (instance.start > regularTo) {
        const isResitExam =
          entityType === 'exam' && inferExamKind(`${title} ${categories.join(' ')}`) === 'Resit';
        if (!isResitExam || !resitTo || instance.start > resitTo) {
          continue;
        }
      }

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
    windowEnd: regularTo.toISOString(),
  };
}
