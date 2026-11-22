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
        const session = appRef.aristotleStore.sessions.getSession(sessionId);
        if (session && session.mode === 'LectureLearning') {
          stagedSessions.add(sessionId);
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

  // Test-only helper for Phase 2 & 3 E2E: seed a lecture concept and optionally verify it to Solid
  app.post<{ Params: { lectureId: string } }>(
    '/api/v1/__test/lectures/:lectureId/seed-concept',
    async (request, reply) => {
      const body = (request.body ?? {}) as {
        title?: string;
        summary?: string;
        sourceAssetId?: string | null;
        sourcePageStart?: number | null;
        sourcePageEnd?: number | null;
        examYieldWeight?: number;
        sessionId?: string;
        promoteToSolid?: boolean;
        verifiedAtIso?: string;
        nextReviewAt?: string | null;
      };
      const [created] = app.aristotleStore.concepts.upsertLectureConcepts(
        request.params.lectureId,
        [
          {
            title: body.title ?? 'Structural Induction',
            summary: body.summary ?? 'Proving properties over recursively defined structures.',
            sourceAssetId: body.sourceAssetId ?? null,
            sourcePageStart: body.sourcePageStart ?? null,
            sourcePageEnd: body.sourcePageEnd ?? null,
            examYieldWeight: body.examYieldWeight,
          },
        ]
      );
      if (!created) {
        return reply.code(400).send({ error: 'ERR_CONCEPT_SEED_FAILED' });
      }

      let concept = created;
      if (body.promoteToSolid && body.sessionId) {
        const check = app.aristotleStore.concepts.recordMasteryCheck({
          conceptId: created.id,
          sessionId: body.sessionId,
          method: 'TeachBack',
          outcome: 'Pass',
          requestedState: 'Solid',
          evidenceNote: 'Verified base case and inductive hypothesis during E2E setup.',
          nowIso: body.verifiedAtIso,
        });
        if (!check.ok) {
          return reply.code(400).send({ error: check.code, message: check.reason });
        }
        concept = check.concept;
      }

      if (body.nextReviewAt !== undefined) {
        app.aristotleStore.db.raw
          .prepare('UPDATE concept_nodes SET next_review_at = ? WHERE id = ?')
          .run(body.nextReviewAt, concept.id);
        const refreshed = app.aristotleStore.concepts.getConcept(concept.id);
        if (refreshed) {
          concept = refreshed;
        }
      }

      return reply.code(201).send(concept);
    }
  );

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
