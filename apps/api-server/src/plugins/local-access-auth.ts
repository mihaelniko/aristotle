import crypto from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { HttpError, parseBody } from '../http-utils.js';

export const SESSION_COOKIE_NAME = 'aristotle_session';
const DEFAULT_SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const DEFAULT_WS_TICKET_TTL_MS = 60 * 1000; // 60 seconds
const DEFAULT_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const DEFAULT_RATE_LIMIT_MAX_ATTEMPTS = 5;
const MAX_ACTIVE_SESSIONS = 512;
const MAX_ACTIVE_WS_TICKETS = 1024;
const MAX_FAILED_IP_RECORDS = 2048;

function setBoundedMapEntry<K, V>(map: Map<K, V>, key: K, value: V, maxEntries: number): void {
  if (map.has(key)) {
    map.delete(key);
  }
  while (map.size >= maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
  map.set(key, value);
}

export type LocalAccessAuthMode = 'none' | 'pin' | 'token' | 'pin_or_token';

export interface LocalAccessAuthStatus {
  authRequired: boolean;
  authenticated: boolean;
  bindHost: string;
  authMode: LocalAccessAuthMode;
}

export interface LocalAccessAuthOptions {
  bindHost: string;
  accessToken?: string;
  accessPinHash?: string;
  sessionTtlMs?: number;
  wsTicketTtlMs?: number;
  rateLimitWindowMs?: number;
  rateLimitMaxAttempts?: number;
}

const UnlockBodySchema = z.object({
  pin: z.string().optional(),
  token: z.string().optional(),
});

export function isLoopbackHost(host: string | undefined): boolean {
  if (!host) return false;
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (
    normalized === '127.0.0.1' ||
    normalized === 'localhost' ||
    normalized === '::1' ||
    normalized === '::ffff:127.0.0.1'
  ) {
    return true;
  }
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(normalized)) {
    return true;
  }
  if (/^::ffff:127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(normalized)) {
    return true;
  }
  return false;
}

export function isValidScryptPinHash(storedHash: string | undefined): boolean {
  if (!storedHash) return false;
  const parts = storedHash.trim().split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, saltHex, keyHex] = parts;
  if (!saltHex || !keyHex) return false;
  if (saltHex.length < 32 || saltHex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(saltHex)) {
    return false;
  }
  if (keyHex.length < 64 || keyHex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(keyHex)) {
    return false;
  }
  return true;
}

export function hashAccessPin(pin: string, saltHex?: string): string {
  const trimmed = pin.trim();
  if (!/^\d{6,32}$/.test(trimmed)) {
    throw new HttpError(
      400,
      'ERR_INVALID_ACCESS_PIN',
      'ERR_INVALID_ACCESS_PIN: Access PIN must be 6 to 32 digits.'
    );
  }
  const salt = saltHex ? Buffer.from(saltHex, 'hex') : crypto.randomBytes(16);
  if (salt.length < 16) {
    throw new HttpError(
      400,
      'ERR_INVALID_ACCESS_PIN',
      'ERR_INVALID_ACCESS_PIN: Salt must be at least 16 bytes.'
    );
  }
  const derived = crypto.scryptSync(trimmed, salt, 32);
  return `scrypt$${salt.toString('hex').toLowerCase()}$${derived.toString('hex').toLowerCase()}`;
}

export function verifyAccessPin(pin: string, storedHash: string): boolean {
  const trimmedPin = pin.trim();
  if (!/^\d{6,32}$/.test(trimmedPin) || !isValidScryptPinHash(storedHash)) {
    return false;
  }
  const [, saltHex, expectedHex] = storedHash.trim().split('$');
  if (!saltHex || !expectedHex) return false;
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  const derived = crypto.scryptSync(trimmedPin, salt, expected.length);
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseCookies(cookieHeader: string | string[] | undefined): Record<string, string> {
  const raw = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : cookieHeader;
  if (!raw) return {};
  const result: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      result[key] = val;
    }
  }
  return result;
}

function extractBearerToken(authHeader: string | string[] | undefined): string | null {
  const raw = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (!raw) return null;
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
  return match?.[1]?.trim() ?? null;
}

export async function registerLocalAccessAuth(
  app: FastifyInstance,
  options: LocalAccessAuthOptions
): Promise<void> {
  const bindHost = options.bindHost.trim() || '127.0.0.1';
  const loopbackBind = isLoopbackHost(bindHost);

  const rawToken = options.accessToken?.trim() ?? '';
  const rawPinHash = options.accessPinHash?.trim() ?? '';

  const hasValidToken = rawToken.length >= 12;
  const hasValidPin = isValidScryptPinHash(rawPinHash);

  if (!loopbackBind) {
    const hasInvalidProvidedToken = rawToken.length > 0 && !hasValidToken;
    const hasInvalidProvidedPin = rawPinHash.length > 0 && !hasValidPin;
    if (hasInvalidProvidedToken || hasInvalidProvidedPin || (!hasValidToken && !hasValidPin)) {
      const reason = hasInvalidProvidedToken
        ? 'ARISTOTLE_ACCESS_TOKEN must be at least 12 characters'
        : hasInvalidProvidedPin
          ? 'ARISTOTLE_ACCESS_PIN_HASH is malformed (expected scrypt$<saltHex>$<keyHex>)'
          : 'neither ARISTOTLE_ACCESS_PIN_HASH nor ARISTOTLE_ACCESS_TOKEN is configured';
      const err = new Error(
        `ERR_UNSAFE_BIND_NO_AUTH: Refusing to bind Aristotle API server to non-loopback host "${bindHost}" (${reason}).`
      ) as Error & { code: string };
      err.code = 'ERR_UNSAFE_BIND_NO_AUTH';
      throw err;
    }
  }

  const authRequired = !loopbackBind;
  const authMode: LocalAccessAuthMode = !authRequired
    ? 'none'
    : hasValidPin && hasValidToken
      ? 'pin_or_token'
      : hasValidPin
        ? 'pin'
        : 'token';

  const sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
  const wsTicketTtlMs = options.wsTicketTtlMs ?? DEFAULT_WS_TICKET_TTL_MS;
  const rateLimitWindowMs = options.rateLimitWindowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS;
  const rateLimitMaxAttempts = options.rateLimitMaxAttempts ?? DEFAULT_RATE_LIMIT_MAX_ATTEMPTS;

  const activeSessions = new Map<string, number>();
  const activeWsTickets = new Map<string, number>();
  const failedAttemptsByIp = new Map<string, { count: number; resetAtMs: number }>();

  function pruneExpired(nowMs: number): void {
    for (const [token, exp] of activeSessions) {
      if (exp <= nowMs) activeSessions.delete(token);
    }
    for (const [ticket, exp] of activeWsTickets) {
      if (exp <= nowMs) activeWsTickets.delete(ticket);
    }
    for (const [ip, state] of failedAttemptsByIp) {
      if (state.resetAtMs <= nowMs) failedAttemptsByIp.delete(ip);
    }
  }

  function isRequestAuthenticated(
    request: FastifyRequest,
    opts?: { consumeWsTicket?: boolean }
  ): boolean {
    if (!authRequired) return true;
    const nowMs = Date.now();
    pruneExpired(nowMs);

    // 1. Check Authorization: Bearer <accessToken>
    const bearer = extractBearerToken(request.headers.authorization);
    if (bearer) {
      if (hasValidToken && timingSafeStringEqual(bearer, rawToken)) {
        return true;
      }
      const sessionExpiry = activeSessions.get(bearer);
      if (sessionExpiry !== undefined && sessionExpiry > nowMs) {
        return true;
      }
    }

    // 2. Check HttpOnly session cookie
    const cookies = parseCookies(request.headers.cookie);
    const sessionToken = cookies[SESSION_COOKIE_NAME];
    if (sessionToken) {
      const expiry = activeSessions.get(sessionToken);
      if (expiry !== undefined && expiry > nowMs) {
        return true;
      }
    }

    // 3. Check single-use WebSocket upgrade ticket (?wsTicket=...)
    if (opts?.consumeWsTicket) {
      const qIndex = request.url.indexOf('?');
      if (qIndex >= 0) {
        const sp = new URLSearchParams(request.url.slice(qIndex + 1));
        const ticket = sp.get('wsTicket')?.trim();
        if (ticket) {
          const ticketExpiry = activeWsTickets.get(ticket);
          if (ticketExpiry !== undefined && ticketExpiry > nowMs) {
            activeWsTickets.delete(ticket);
            return true;
          }
        }
      }
    }

    return false;
  }

  app.addHook('preValidation', async (request, reply) => {
    const qIndex = request.url.indexOf('?');
    const pathname = qIndex >= 0 ? request.url.slice(0, qIndex) : request.url;

    // /internal/* endpoints are strictly restricted to loopback peers (aristotle-mcp subprocesses)
    if (pathname.startsWith('/internal/')) {
      const reqIp = request.ip || '';
      const socketIp = request.socket?.remoteAddress || '';
      const peerLoopback =
        (reqIp ? isLoopbackHost(reqIp) : isLoopbackHost(socketIp)) &&
        (!socketIp || isLoopbackHost(socketIp));
      if (!peerLoopback) {
        return reply.code(403).send({
          error: 'ERR_INTERNAL_LOOPBACK_ONLY',
          message: 'Internal MCP callback endpoints are restricted to local loopback peers.',
        });
      }
      return;
    }

    if (!authRequired) {
      return;
    }

    if (
      request.method === 'OPTIONS' ||
      pathname === '/api/v1/auth/status' ||
      pathname === '/api/v1/auth/unlock' ||
      pathname === '/api/v1/auth/logout'
    ) {
      return;
    }

    if (pathname.startsWith('/ws/')) {
      if (!isRequestAuthenticated(request, { consumeWsTicket: true })) {
        reply.header('Connection', 'close');
        return reply.code(401).send({
          error: 'ERR_AUTH_REQUIRED',
          message: 'Authentication required to open a Study Desk WebSocket connection.',
        });
      }
      return;
    }

    if (pathname.startsWith('/api/v1/')) {
      if (!isRequestAuthenticated(request)) {
        return reply.code(401).send({
          error: 'ERR_AUTH_REQUIRED',
          message:
            'LAN/Tailscale access guard is active. Unlock the Study Desk with your PIN or access token.',
        });
      }
    }
  });

  app.get('/api/v1/auth/status', async (request): Promise<LocalAccessAuthStatus> => {
    return {
      authRequired,
      authenticated: isRequestAuthenticated(request),
      bindHost,
      authMode,
    };
  });

  app.post('/api/v1/auth/unlock', async (request, reply) => {
    const nowMs = Date.now();
    pruneExpired(nowMs);

    const clientIp = request.ip || request.socket?.remoteAddress || 'unknown';
    const rateState = failedAttemptsByIp.get(clientIp);
    if (rateState && rateState.resetAtMs > nowMs && rateState.count >= rateLimitMaxAttempts) {
      const retryAfterSec = Math.max(1, Math.ceil((rateState.resetAtMs - nowMs) / 1000));
      reply.header('Retry-After', String(retryAfterSec));
      return reply.code(429).send({
        error: 'ERR_AUTH_RATE_LIMITED',
        message: `Too many failed unlock attempts. Please wait ${retryAfterSec} seconds before trying again.`,
        retryAfterSec,
      });
    }

    const body = parseBody(UnlockBodySchema, request.body ?? {});
    const candidatePin = body.pin?.trim() ?? '';
    const candidateToken = body.token?.trim() ?? '';

    let valid = false;
    if (!authRequired) {
      valid = true;
    } else {
      if (hasValidPin && candidatePin && verifyAccessPin(candidatePin, rawPinHash)) {
        valid = true;
      }
      if (!valid && hasValidToken) {
        const tokenInput = candidateToken || candidatePin;
        if (tokenInput && timingSafeStringEqual(tokenInput, rawToken)) {
          valid = true;
        }
      }
    }

    if (!valid) {
      const existing = failedAttemptsByIp.get(clientIp);
      if (!existing || existing.resetAtMs <= nowMs) {
        setBoundedMapEntry(
          failedAttemptsByIp,
          clientIp,
          {
            count: 1,
            resetAtMs: nowMs + rateLimitWindowMs,
          },
          MAX_FAILED_IP_RECORDS
        );
      } else {
        existing.count += 1;
      }
      return reply.code(401).send({
        error: 'ERR_INVALID_CREDENTIALS',
        message: 'Invalid access PIN or token.',
      });
    }

    failedAttemptsByIp.delete(clientIp);

    const sessionToken = crypto.randomBytes(32).toString('hex');
    const expiresAtMs = nowMs + sessionTtlMs;
    setBoundedMapEntry(activeSessions, sessionToken, expiresAtMs, MAX_ACTIVE_SESSIONS);

    const maxAgeSec = Math.max(1, Math.floor(sessionTtlMs / 1000));
    const isSecure =
      request.protocol === 'https' || request.headers['x-forwarded-proto'] === 'https';
    reply.header(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${sessionToken}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}${isSecure ? '; Secure' : ''}`
    );

    return {
      authenticated: true,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  });

  app.post('/api/v1/auth/logout', async (request, reply) => {
    const cookies = parseCookies(request.headers.cookie);
    const sessionToken = cookies[SESSION_COOKIE_NAME];
    if (sessionToken) {
      activeSessions.delete(sessionToken);
    }
    const bearer = extractBearerToken(request.headers.authorization);
    if (bearer) {
      activeSessions.delete(bearer);
    }
    const isSecure =
      request.protocol === 'https' || request.headers['x-forwarded-proto'] === 'https';
    reply.header(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${isSecure ? '; Secure' : ''}`
    );
    return { authenticated: false };
  });

  app.post('/api/v1/auth/ws-ticket', async (request, reply) => {
    if (!isRequestAuthenticated(request)) {
      return reply.code(401).send({
        error: 'ERR_AUTH_REQUIRED',
        message: 'Authentication required to mint a WebSocket ticket.',
      });
    }
    const nowMs = Date.now();
    const ticket = crypto.randomBytes(24).toString('hex');
    const expiresAtMs = nowMs + wsTicketTtlMs;
    setBoundedMapEntry(activeWsTickets, ticket, expiresAtMs, MAX_ACTIVE_WS_TICKETS);
    return {
      ticket,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  });
}
