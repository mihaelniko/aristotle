import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DomainStore } from '@aristotle/domain-store';
import {
  CatchUpKindSchema,
  CreateSessionRequestSchema,
  ProposalResolutionActionSchema,
  TriageTierSchema,
  WsClientFrameSchema,
  type WsServerFrame,
} from '@aristotle/shared';
import { HttpError, parseBody, parseQuery } from '../http-utils.js';
import type { SessionOrchestrator } from '../session-orchestrator.js';

export interface SessionRouteDeps {
  store: DomainStore;
  orchestrator: SessionOrchestrator;
  enableTestHooks: boolean;
}

const ListSessionsQuerySchema = z.object({
  courseId: z.string().min(1).optional(),
});

const EndSessionBodySchema = z.object({
  summaryMd: z.string().optional(),
  completedConceptIds: z.array(z.string().min(1)).optional(),
  unfinishedItems: z
    .array(
      z.object({
        kind: CatchUpKindSchema,
        refType: z.string().nullable().optional(),
        refId: z.string().nullable().optional(),
        description: z.string().min(1),
        triageTier: TriageTierSchema.optional(),
        estMinutes: z.number().int().positive().optional(),
      })
    )
    .optional(),
  nextRecommendedSession: z.record(z.string(), z.unknown()).nullable().optional(),
});

const ResolveProposalBodySchema = z.object({
  action: ProposalResolutionActionSchema,
  editedPayload: z.record(z.string(), z.unknown()).optional(),
});

function sendWsFrame(socket: { readyState: number; send(data: string): void }, frame: WsServerFrame): void {
  if (socket.readyState === 1) {
    socket.send(JSON.stringify(frame));
  }
}

export async function registerSessionRoutes(
  app: FastifyInstance,
  deps: SessionRouteDeps
): Promise<void> {
  app.post('/api/v1/sessions', async (request, reply) => {
    const body = parseBody(CreateSessionRequestSchema, request.body);
    const hydrated = await deps.orchestrator.startSession(body);
    return reply.code(201).send(hydrated);
  });

  app.get('/api/v1/sessions', async (request) => {
    const query = parseQuery(ListSessionsQuerySchema, request.query);
    return deps.store.sessions.listSessions(query.courseId);
  });

  app.get<{ Params: { id: string } }>('/api/v1/sessions/:id', async (request) => {
    const session = deps.orchestrator.getHydratedSession(request.params.id);
    if (!session) {
      throw new HttpError(404, 'ERR_SESSION_NOT_FOUND', `Session '${request.params.id}' not found.`);
    }
    return session;
  });

  app.post<{ Params: { id: string } }>('/api/v1/sessions/:id/pause', async (request) => {
    return deps.orchestrator.pauseSession(request.params.id);
  });

  app.post<{ Params: { id: string } }>('/api/v1/sessions/:id/resume', async (request) => {
    return deps.orchestrator.resumeSession(request.params.id);
  });

  app.post<{ Params: { id: string } }>('/api/v1/sessions/:id/end', async (request) => {
    const body = parseBody(EndSessionBodySchema, request.body ?? {});
    return deps.orchestrator.endSession(request.params.id, body);
  });

  app.post<{ Params: { id: string } }>(
    '/api/v1/sessions/:id/handoff-part2',
    async (request, reply) => {
      const part2 = await deps.orchestrator.handoffPart2(request.params.id);
      return reply.code(201).send(part2);
    }
  );

  app.post<{ Params: { id: string; proposalId: string } }>(
    '/api/v1/sessions/:id/proposals/:proposalId/resolve',
    async (request) => {
      const body = parseBody(ResolveProposalBodySchema, request.body);
      return deps.orchestrator.resolveProposal(request.params.id, request.params.proposalId, body);
    }
  );

  // ── WebSocket Hub: /ws/sessions/:sessionId ─────────────────────────────────
  app.get<{ Params: { sessionId: string } }>(
    '/ws/sessions/:sessionId',
    { websocket: true },
    (socket, request) => {
      const { sessionId } = request.params;
      const snapshot = deps.orchestrator.getHydratedSession(sessionId);
      if (!snapshot) {
        sendWsFrame(socket, {
          type: 'turn.error',
          code: 'INTERNAL',
          message: `Session '${sessionId}' not found.`,
          recoverable: false,
        });
        socket.close(4404, 'Session not found');
        return;
      }

      deps.orchestrator.registerWsClient(sessionId, socket);
      sendWsFrame(socket, {
        type: 'session.snapshot',
        session: snapshot,
      });

      socket.on('message', (raw: Buffer | ArrayBuffer | Buffer[]) => {
        const text = Array.isArray(raw)
          ? Buffer.concat(raw).toString('utf8')
          : Buffer.isBuffer(raw)
            ? raw.toString('utf8')
            : Buffer.from(raw).toString('utf8');

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(text);
        } catch {
          sendWsFrame(socket, {
            type: 'turn.error',
            code: 'INTERNAL',
            message: 'Invalid JSON WebSocket frame.',
            recoverable: true,
          });
          return;
        }

        const validated = WsClientFrameSchema.safeParse(parsedJson);
        if (!validated.success) {
          sendWsFrame(socket, {
            type: 'turn.error',
            code: 'INTERNAL',
            message: `Invalid WebSocket frame: ${validated.error.issues[0]?.message ?? 'schema mismatch'}`,
            recoverable: true,
          });
          return;
        }

        const frame = validated.data;
        const handleFrame = async (): Promise<void> => {
          switch (frame.type) {
            case 'turn.send':
              await deps.orchestrator.handleClientTurn(sessionId, frame);
              break;
            case 'turn.cancel':
              await deps.orchestrator.cancelTurn(sessionId);
              break;
            case 'timer.heartbeat':
              deps.orchestrator.handleFocusHeartbeat(sessionId, frame.activeInteraction);
              break;
            case 'timer.pause':
              deps.orchestrator.pauseSession(sessionId);
              break;
            case 'timer.resume':
              await deps.orchestrator.resumeSession(sessionId);
              break;
            case 'slide.focus':
              deps.orchestrator.handleSlideFocus(sessionId, frame.assetId, frame.pageNumber);
              break;
            case 'session.transition':
              deps.orchestrator.transitionStage(sessionId, frame.nextStage);
              break;
          }
        };

        void handleFrame().catch((err) => {
          sendWsFrame(socket, {
            type: 'turn.error',
            code: 'INTERNAL',
            message: err instanceof Error ? err.message : String(err),
            recoverable: true,
          });
        });
      });

      socket.on('close', () => {
        deps.orchestrator.unregisterWsClient(sessionId, socket);
      });

      socket.on('error', () => {
        deps.orchestrator.unregisterWsClient(sessionId, socket);
      });
    }
  );

  // ── Test-only ACP Crash Hook ───────────────────────────────────────────────
  if (deps.enableTestHooks) {
    app.post<{ Params: { sessionId: string } }>(
      '/api/v1/__test/sessions/:sessionId/crash-acp',
      async (request) => {
        const session = deps.orchestrator.simulateAcpCrash(request.params.sessionId);
        return { ok: true, session };
      }
    );
  }
}
