import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { MockRuntimeAdapter } from '../../packages/agent-runtime/src/mock-adapter.js';
import { buildApiServer } from '../../apps/api-server/src/app.js';

const PORT = Number.parseInt(process.env.E2E_API_PORT ?? '4317', 10);
const BIND_HOST = '127.0.0.1';

async function main(): Promise<void> {
  const tempDataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-e2e-'));
  const stagedSessions = new Set<string>();
  let appRef: FastifyInstance | null = null;

  const e2eMockAdapter = new MockRuntimeAdapter({
    replyGenerator: async (ctx) => {
      const sessionId = ctx.handle.sessionId;
      if (appRef && !stagedSessions.has(sessionId)) {
        stagedSessions.add(sessionId);
        const session = appRef.aristotleStore.sessions.getSession(sessionId);
        if (session) {
          const proposal = appRef.aristotleStore.sessions.createProposal({
            sessionId,
            courseId: session.courseId,
            kind: 'Exam',
            summaryText: 'Add 2IT60 Midterm Exam (ClosedBook, pass floor 5.0)',
            payload: {
              kind: 'Midterm',
              title: '2IT60 Midterm Exam',
              examAt: '2026-12-15T09:00:00.000Z',
              durationMinutes: 120,
              allowedAids: 'ClosedBook',
              passThreshold: 5.0,
            },
          });
          appRef.aristotleOrchestrator.broadcast(sessionId, {
            type: 'proposal.created',
            proposal,
          });
        }
      }

      if (/page\s*1/i.test(ctx.text)) {
        return {
          text: "Let's try a tiny 3-row truth table from [p.1] before formal definitions. If P is false and Q is true, what value does `P -> Q` take?",
        };
      }

      return {
        text: `Good step! Building on [p.1], how would you check the remaining case for "${ctx.text.slice(0, 60)}"?`,
      };
    },
  });

  const app = await buildApiServer({
    dataRoot: tempDataRoot,
    runtimeAdapter: e2eMockAdapter,
    bindHost: BIND_HOST,
    port: PORT,
    enableTestHooks: true,
    logger: false,
  });
  appRef = app;

  let cleaningUp = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (cleaningUp) return;
    cleaningUp = true;
    process.stderr.write(`[e2e-server] Received ${signal}, shutting down...\n`);
    try {
      await app.close();
    } finally {
      fs.rmSync(tempDataRoot, { recursive: true, force: true });
      process.exit(0);
    }
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  await app.listen({ host: BIND_HOST, port: PORT });
  process.stdout.write(
    `[e2e-server] Listening on http://${BIND_HOST}:${PORT} (dataRoot=${tempDataRoot})\n`
  );
}

main().catch((err) => {
  process.stderr.write(
    `[e2e-server] Startup failed: ${err instanceof Error ? err.message : String(err)}\n`
  );
  process.exit(1);
});
