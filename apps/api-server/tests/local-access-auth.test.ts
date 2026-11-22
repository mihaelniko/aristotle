import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { MockRuntimeAdapter } from '@aristotle/agent-runtime';
import { buildApiServer } from '../src/app.js';
import {
  hashAccessPin,
  isLoopbackHost,
  verifyAccessPin,
} from '../src/plugins/local-access-auth.js';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) {
    await fn();
  }
});

function extractSessionCookie(setCookieHeader: string | string[] | undefined): string | null {
  const raw = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  if (!raw) return null;
  const match = /aristotle_session=([^;]+)/.exec(raw);
  return match?.[1] ?? null;
}

describe('Task 4.4: Optional Opt-In LAN/Tailscale Access Guard (local-access-auth)', () => {
  it('validates loopback hosts and hashes/verifies 6+ digit PINs with scrypt + timingSafeEqual', () => {
    expect(isLoopbackHost('127.0.0.1')).toBe(true);
    expect(isLoopbackHost('localhost')).toBe(true);
    expect(isLoopbackHost('::1')).toBe(true);
    expect(isLoopbackHost('[::1]')).toBe(true);
    expect(isLoopbackHost('::ffff:127.0.0.1')).toBe(true);

    expect(isLoopbackHost('0.0.0.0')).toBe(false);
    expect(isLoopbackHost('::')).toBe(false);
    expect(isLoopbackHost('192.168.1.42')).toBe(false);
    expect(isLoopbackHost('100.64.0.8')).toBe(false);

    expect(() => hashAccessPin('12345')).toThrow(/ERR_INVALID_ACCESS_PIN/);
    expect(() => hashAccessPin('12345a')).toThrow(/ERR_INVALID_ACCESS_PIN/);
    expect(() => hashAccessPin('')).toThrow(/ERR_INVALID_ACCESS_PIN/);

    const pinHash = hashAccessPin('246810');
    expect(pinHash).toMatch(/^scrypt\$[0-9a-f]{32,}\$[0-9a-f]{64,}$/);
    expect(verifyAccessPin('246810', pinHash)).toBe(true);
    expect(verifyAccessPin('246811', pinHash)).toBe(false);
    expect(verifyAccessPin('short', pinHash)).toBe(false);
    expect(verifyAccessPin('246810', 'scrypt$malformed')).toBe(false);
  });

  it('keeps auth disabled by default on loopback bind and refuses non-loopback bind without valid PIN hash or >=12-char token', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-auth-startup-'));
    cleanups.push(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    // 1. Default loopback bind requires no auth
    const loopbackApp = await buildApiServer({
      dataRoot: dir,
      runtimeAdapter: new MockRuntimeAdapter(),
      bindHost: '127.0.0.1',
    });
    cleanups.push(async () => {
      await loopbackApp.close();
    });

    const statusRes = await loopbackApp.inject({
      method: 'GET',
      url: '/api/v1/auth/status',
    });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json()).toEqual({
      authRequired: false,
      authenticated: true,
      bindHost: '127.0.0.1',
      authMode: 'none',
    });

    const quartilesRes = await loopbackApp.inject({
      method: 'GET',
      url: '/api/v1/quartiles',
    });
    expect(quartilesRes.statusCode).toBe(200);

    // 2. Non-loopback bind without credentials refuses startup with ERR_UNSAFE_BIND_NO_AUTH
    await expect(
      buildApiServer({
        dataRoot: dir,
        runtimeAdapter: new MockRuntimeAdapter(),
        bindHost: '0.0.0.0',
      })
    ).rejects.toThrow(/ERR_UNSAFE_BIND_NO_AUTH/);

    await expect(
      buildApiServer({
        dataRoot: dir,
        runtimeAdapter: new MockRuntimeAdapter(),
        bindHost: '100.64.0.42',
      })
    ).rejects.toThrow(/ERR_UNSAFE_BIND_NO_AUTH/);

    // 3. Non-loopback bind with < 12-char token or malformed PIN hash also refuses startup
    await expect(
      buildApiServer({
        dataRoot: dir,
        runtimeAdapter: new MockRuntimeAdapter(),
        bindHost: '192.168.1.25',
        accessToken: 'short-token',
      })
    ).rejects.toThrow(/ERR_UNSAFE_BIND_NO_AUTH/);

    await expect(
      buildApiServer({
        dataRoot: dir,
        runtimeAdapter: new MockRuntimeAdapter(),
        bindHost: '192.168.1.25',
        accessPinHash: 'not-a-valid-scrypt-hash',
      })
    ).rejects.toThrow(/ERR_UNSAFE_BIND_NO_AUTH/);

    // 4. Non-loopback bind with one valid credential and one invalid credential MUST also fail fast
    const validPinHash = hashAccessPin('654321');
    await expect(
      buildApiServer({
        dataRoot: dir,
        runtimeAdapter: new MockRuntimeAdapter(),
        bindHost: '192.168.1.25',
        accessPinHash: validPinHash,
        accessToken: 'too-short',
      })
    ).rejects.toThrow(/ERR_UNSAFE_BIND_NO_AUTH/);

    await expect(
      buildApiServer({
        dataRoot: dir,
        runtimeAdapter: new MockRuntimeAdapter(),
        bindHost: '192.168.1.25',
        accessToken: 'valid-long-access-token-2026',
        accessPinHash: '123456',
      })
    ).rejects.toThrow(/ERR_UNSAFE_BIND_NO_AUTH/);
  });

  it('enforces session cookie / Bearer token on /api/v1/*, supports PIN unlock & logout, rate-limits failed PIN attempts, and restricts /internal/* to loopback peers', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-auth-guard-'));
    const pinHash = hashAccessPin('654321');
    const accessToken = 'tailscale-stylus-secret-2026';

    const app = await buildApiServer({
      dataRoot: dir,
      runtimeAdapter: new MockRuntimeAdapter(),
      bindHost: '100.64.10.9',
      accessPinHash: pinHash,
      accessToken,
      allowedOrigins: ['http://ipad.tailnet.ts.net:5173'],
    });
    cleanups.push(async () => {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });

    // Public auth status endpoint
    const unauthStatus = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/status',
    });
    expect(unauthStatus.statusCode).toBe(200);
    expect(unauthStatus.json()).toEqual({
      authRequired: true,
      authenticated: false,
      bindHost: '100.64.10.9',
      authMode: 'pin_or_token',
    });

    // Protected /api/v1/* endpoints reject unauthenticated requests with 401 ERR_AUTH_REQUIRED
    for (const url of ['/api/v1/health', '/api/v1/quartiles', '/api/v1/dashboard/today']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(401);
      expect(res.json().error).toBe('ERR_AUTH_REQUIRED');
    }

    // Bearer token authentication works
    const bearerRes = await app.inject({
      method: 'GET',
      url: '/api/v1/quartiles',
      headers: {
        authorization: `Bearer ${accessToken}`,
      },
    });
    expect(bearerRes.statusCode).toBe(200);

    // Wrong PIN returns 401 ERR_INVALID_CREDENTIALS
    const badUnlock = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/unlock',
      remoteAddress: '100.64.10.20',
      payload: { pin: '000000' },
    });
    expect(badUnlock.statusCode).toBe(401);
    expect(badUnlock.json().error).toBe('ERR_INVALID_CREDENTIALS');

    // Correct PIN sets HttpOnly SameSite=Strict session cookie
    const okUnlock = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/unlock',
      remoteAddress: '100.64.10.20',
      payload: { pin: '654321' },
    });
    expect(okUnlock.statusCode).toBe(200);
    expect(okUnlock.json().authenticated).toBe(true);
    expect(typeof okUnlock.json().expiresAt).toBe('string');

    const rawSetCookie = okUnlock.headers['set-cookie'];
    const cookieStr = Array.isArray(rawSetCookie) ? rawSetCookie[0]! : rawSetCookie!;
    expect(cookieStr).toContain('aristotle_session=');
    expect(cookieStr).toContain('HttpOnly');
    expect(cookieStr).toContain('SameSite=Strict');
    expect(cookieStr).toContain('Path=/');
    expect(cookieStr).toContain('Max-Age=86400');

    const sessionToken = extractSessionCookie(rawSetCookie);
    expect(sessionToken).toBeTruthy();

    // Authenticated via cookie
    const authedStatus = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/status',
      headers: { cookie: `aristotle_session=${sessionToken}` },
    });
    expect(authedStatus.statusCode).toBe(200);
    expect(authedStatus.json().authenticated).toBe(true);

    const authedQuartiles = await app.inject({
      method: 'GET',
      url: '/api/v1/quartiles',
      headers: { cookie: `aristotle_session=${sessionToken}` },
    });
    expect(authedQuartiles.statusCode).toBe(200);

    // Logout clears session in memory and expires cookie
    const logoutRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { cookie: `aristotle_session=${sessionToken}` },
    });
    expect(logoutRes.statusCode).toBe(200);
    expect(logoutRes.json()).toEqual({ authenticated: false });
    const logoutCookie = Array.isArray(logoutRes.headers['set-cookie'])
      ? logoutRes.headers['set-cookie'][0]!
      : logoutRes.headers['set-cookie']!;
    expect(logoutCookie).toContain('Max-Age=0');

    const afterLogout = await app.inject({
      method: 'GET',
      url: '/api/v1/quartiles',
      headers: { cookie: `aristotle_session=${sessionToken}` },
    });
    expect(afterLogout.statusCode).toBe(401);
    expect(afterLogout.json().error).toBe('ERR_AUTH_REQUIRED');

    // Rate limiting: 5 bad attempts from 100.64.10.88 -> 6th attempt returns 429 ERR_AUTH_RATE_LIMITED
    for (let i = 0; i < 5; i++) {
      const failRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/unlock',
        remoteAddress: '100.64.10.88',
        payload: { pin: '111111' },
      });
      expect(failRes.statusCode).toBe(401);
    }

    const rateLimitedRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/unlock',
      remoteAddress: '100.64.10.88',
      payload: { pin: '654321' },
    });
    expect(rateLimitedRes.statusCode).toBe(429);
    expect(rateLimitedRes.json().error).toBe('ERR_AUTH_RATE_LIMITED');
    expect(rateLimitedRes.json().retryAfterSec).toBeGreaterThan(0);
    expect(rateLimitedRes.headers['retry-after']).toBeDefined();

    // Another tablet IP is not blocked by 100.64.10.88's rate limit
    const otherIpUnlock = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/unlock',
      remoteAddress: '100.64.10.99',
      payload: { token: accessToken },
    });
    expect(otherIpUnlock.statusCode).toBe(200);

    // /internal/* routes: reject non-loopback peer with 403 ERR_INTERNAL_LOOPBACK_ONLY,
    // allow loopback peer without aristotle_session cookie (delegating to X-Aristotle-Internal-Token)
    const remoteInternal = await app.inject({
      method: 'POST',
      url: '/internal/sessions/non-existent/events',
      remoteAddress: '100.64.10.99',
      payload: { type: 'stage.changed', stage: 'CoreWork' },
    });
    expect(remoteInternal.statusCode).toBe(403);
    expect(remoteInternal.json().error).toBe('ERR_INTERNAL_LOOPBACK_ONLY');

    const loopbackInternal = await app.inject({
      method: 'POST',
      url: '/internal/sessions/non-existent/events',
      remoteAddress: '127.0.0.1',
      payload: { type: 'stage.changed', stage: 'CoreWork' },
    });
    // Loopback passes local-access-auth and reaches internal.ts X-Aristotle-Internal-Token check (401 ERR_UNAUTHORIZED)
    expect(loopbackInternal.statusCode).toBe(401);
    expect(loopbackInternal.json().error).toBe('ERR_UNAUTHORIZED');

    // CORS origin checks
    const allowedOriginRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/status',
      headers: { origin: 'http://ipad.tailnet.ts.net:5173' },
    });
    expect(allowedOriginRes.headers['access-control-allow-origin']).toBe(
      'http://ipad.tailnet.ts.net:5173'
    );

    const bindHostOriginRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/status',
      headers: { origin: 'http://100.64.10.9:5173' },
    });
    expect(bindHostOriginRes.headers['access-control-allow-origin']).toBe(
      'http://100.64.10.9:5173'
    );

    const evilOriginRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/status',
      headers: { origin: 'https://evil.example.com' },
    });
    expect(evilOriginRes.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('guards WebSocket /ws/sessions/:sessionId upgrades and supports single-use wsTicket & session cookie handshakes', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-ws-auth-'));
    const pinHash = hashAccessPin('987654');

    const app = await buildApiServer({
      dataRoot: dir,
      runtimeAdapter: new MockRuntimeAdapter(),
      bindHost: '0.0.0.0',
      port: 0,
      accessPinHash: pinHash,
    });
    const addr = await app.listen({ host: '127.0.0.1', port: 0 });
    cleanups.push(async () => {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });

    // Unlock to obtain session cookie
    const unlockRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/unlock',
      payload: { pin: '987654' },
    });
    expect(unlockRes.statusCode).toBe(200);
    const sessionCookie = extractSessionCookie(unlockRes.headers['set-cookie']);
    expect(sessionCookie).toBeTruthy();
    const authHeaders = { cookie: `aristotle_session=${sessionCookie}` };

    // Create a quartile, course, and session
    const q = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/quartiles',
        headers: authHeaders,
        payload: {
          academicYearLabel: '2026-2027',
          number: 2,
          startDate: '2026-11-09',
          endDate: '2027-01-24',
          examStartDate: '2027-01-11',
          examEndDate: '2027-01-24',
          status: 'Active',
        },
      })
    ).json();

    const course = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/courses',
        headers: authHeaders,
        payload: {
          quartileId: q.id,
          code: '2IT60',
          name: 'Logic & Set Theory',
          archetype: 'MathTheory',
        },
      })
    ).json();

    const session = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/sessions',
        headers: authHeaders,
        payload: {
          courseId: course.id,
          mode: 'LectureLearning',
        },
      })
    ).json();

    const wsBase = addr.replace(/^http/, 'ws');

    // 1. Unauthenticated WebSocket connection must be rejected without receiving session.snapshot
    await new Promise<void>((resolve, reject) => {
      const unauthWs = new WebSocket(`${wsBase}/ws/sessions/${session.id}`);
      let gotSnapshot = false;
      unauthWs.on('message', (raw) => {
        const parsed = JSON.parse(raw.toString()) as { type?: string };
        if (parsed.type === 'session.snapshot') {
          gotSnapshot = true;
        }
      });
      unauthWs.on('unexpected-response', (_req, res) => {
        expect(res.statusCode).toBe(401);
        expect(gotSnapshot).toBe(false);
        res.resume();
        unauthWs.terminate();
        resolve();
      });
      unauthWs.on('close', (code) => {
        if (gotSnapshot) {
          reject(new Error('Unauthenticated WebSocket received session.snapshot'));
          return;
        }
        expect([1006, 4401]).toContain(code);
        resolve();
      });
      unauthWs.on('error', () => {
        // Handled by unexpected-response / close
      });
    });

    // 2. WebSocket with valid Cookie header connects and receives session.snapshot
    await new Promise<void>((resolve, reject) => {
      const cookieWs = new WebSocket(`${wsBase}/ws/sessions/${session.id}`, {
        headers: authHeaders,
      });
      cookieWs.on('error', reject);
      cookieWs.on('message', (raw) => {
        const frame = JSON.parse(raw.toString()) as { type?: string };
        if (frame.type === 'session.snapshot') {
          cookieWs.once('close', () => resolve());
          cookieWs.close();
        }
      });
    });

    // 3. Mint a single-use wsTicket and connect via ?wsTicket=<ticket>
    const ticketRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/ws-ticket',
      headers: authHeaders,
    });
    expect(ticketRes.statusCode).toBe(200);
    const { ticket } = ticketRes.json() as { ticket: string; expiresAt: string };
    expect(ticket).toBeTruthy();

    await new Promise<void>((resolve, reject) => {
      const ticketWs = new WebSocket(
        `${wsBase}/ws/sessions/${session.id}?wsTicket=${encodeURIComponent(ticket)}`
      );
      ticketWs.on('error', reject);
      ticketWs.on('message', (raw) => {
        const frame = JSON.parse(raw.toString()) as { type?: string };
        if (frame.type === 'session.snapshot') {
          ticketWs.once('close', () => resolve());
          ticketWs.close();
        }
      });
    });

    // 4. Replaying the single-use wsTicket must be rejected
    await new Promise<void>((resolve) => {
      const replayWs = new WebSocket(
        `${wsBase}/ws/sessions/${session.id}?wsTicket=${encodeURIComponent(ticket)}`
      );
      replayWs.on('unexpected-response', (_req, res) => {
        expect(res.statusCode).toBe(401);
        res.resume();
        replayWs.terminate();
        resolve();
      });
      replayWs.on('close', () => {
        resolve();
      });
      replayWs.on('error', () => {
        // Expected on 401 rejection
      });
    });
  });
});
