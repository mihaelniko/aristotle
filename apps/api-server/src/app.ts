import path from 'node:path';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  AcpAntigravityAdapter,
  MockRuntimeAdapter,
  type AgentRuntimeAdapter,
} from '@aristotle/agent-runtime';
import { createDomainStore, type DomainStore } from '@aristotle/domain-store';
import type { IcsFetcher } from '@aristotle/tue-connectors';
import { mapErrorToHttp } from './http-utils.js';
import { registerAcademicRoutes } from './routes/academic.js';
import { registerAnalyticsRoutes } from './routes/analytics.js';
import { registerArchiveRoutes } from './routes/archive.js';
import { registerCodeWorkspaceRoutes } from './routes/code-workspace.js';
import { registerConnectorRoutes } from './routes/connectors.js';
import { registerDashboardRoutes } from './routes/dashboard.js';
import { registerExamRoutes } from './routes/exams.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerInternalRoutes } from './routes/internal.js';
import { registerLearnerAndAhaRoutes } from './routes/learner-and-aha.js';
import { registerSessionRoutes } from './routes/sessions.js';
import { registerWhiteboardRoutes } from './routes/whiteboard.js';
import {
  NotifierService,
  type NotificationRunner,
} from './services/notifier-service.js';
import { PdfService } from './services/pdf-service.js';
import { MAX_VAULT_FILE_BYTES, VaultService } from './services/vault-service.js';
import { SessionOrchestrator } from './session-orchestrator.js';

declare module 'fastify' {
  interface FastifyInstance {
    aristotleStore: DomainStore;
    aristotleOrchestrator: SessionOrchestrator;
    aristotleNotifier: NotifierService;
  }
}

export interface ApiServerConfig {
  dataRoot: string;
  dbPath?: string;
  runtimeAdapter?: AgentRuntimeAdapter;
  bindHost?: string;
  port?: number;
  enableTestHooks?: boolean;
  logger?: boolean;
  icsFetcher?: IcsFetcher;
  notifier?: {
    enabled?: boolean;
    intervalMs?: number;
    runner?: NotificationRunner;
  };
}

function isLoopbackOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return (
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '::1' ||
      parsed.hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

export async function buildApiServer(config: ApiServerConfig): Promise<FastifyInstance> {
  const resolvedDataRoot = path.resolve(config.dataRoot);
  const resolvedDbPath = config.dbPath
    ? path.resolve(config.dbPath)
    : path.join(resolvedDataRoot, 'aristotle.sqlite');
  const bindHost = config.bindHost ?? '127.0.0.1';
  const port = config.port ?? 4317;
  const enableTestHooks = config.enableTestHooks ?? process.env.ARISTOTLE_TEST_MODE === '1';

  const runtimeAdapter: AgentRuntimeAdapter =
    config.runtimeAdapter ??
    (process.env.ARISTOTLE_RUNTIME === 'mock'
      ? new MockRuntimeAdapter()
      : new AcpAntigravityAdapter({
          dataRoot: resolvedDataRoot,
          onUnexpectedCrash: (sessionId, ev) => {
            orchestrator.handleUnexpectedCrash(sessionId, ev.code, ev.message);
          },
        }));

  const store = createDomainStore(resolvedDbPath, resolvedDataRoot);
  const vaultService = new VaultService({ dataRoot: resolvedDataRoot });
  const pdfService = new PdfService({
    cacheDir: path.join(resolvedDataRoot, 'cache', 'pdf-pages'),
  });

  const app = Fastify({
    logger: config.logger ?? false,
  });

  const getApiBaseUrl = (): string => {
    const addresses = app.addresses();
    for (const addr of addresses) {
      if (typeof addr === 'string') continue;
      const rawHost = addr.address === '0.0.0.0' || addr.address === '::' ? '127.0.0.1' : addr.address;
      const host = rawHost.includes(':') ? `[${rawHost}]` : rawHost;
      return `http://${host}:${addr.port}`;
    }
    return `http://${bindHost}:${port}`;
  };

  const orchestrator = new SessionOrchestrator({
    store,
    runtimeAdapter,
    pdfService,
    vaultService,
    dataRoot: resolvedDataRoot,
    dbPath: resolvedDbPath,
    getApiBaseUrl,
  });

  const notifier = new NotifierService({
    store,
    enabled: config.notifier?.enabled ?? false,
    intervalMs: config.notifier?.intervalMs,
    runner: config.notifier?.runner,
    onError: (err) => {
      app.log.warn({ err }, 'Notifier background check failed');
    },
  });
  if (config.notifier?.enabled) {
    notifier.start();
  }

  app.decorate('aristotleStore', store);
  app.decorate('aristotleOrchestrator', orchestrator);
  app.decorate('aristotleNotifier', notifier);

  app.setErrorHandler((err, _request, reply) => {
    const mapped = mapErrorToHttp(err);
    return reply.code(mapped.statusCode).send({
      error: mapped.code,
      message: mapped.message,
      ...(mapped.details !== undefined ? { details: mapped.details } : {}),
    });
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (isLoopbackOrigin(origin)) {
        cb(null, true);
        return;
      }
      cb(null, false);
    },
    credentials: true,
  });

  await app.register(multipart, {
    limits: {
      fileSize: MAX_VAULT_FILE_BYTES,
      files: 10,
    },
  });

  await app.register(websocket);

  await registerHealthRoutes(app, {
    store,
    runtimeAdapter,
    pdfService,
    dataRoot: resolvedDataRoot,
  });

  await registerAcademicRoutes(app, {
    store,
    pdfService,
    vaultService,
  });

  await registerArchiveRoutes(app, {
    store,
  });

  await registerSessionRoutes(app, {
    store,
    orchestrator,
    enableTestHooks,
  });

  await registerWhiteboardRoutes(app, {
    store,
    vaultService,
  });

  await registerCodeWorkspaceRoutes(app, {
    store,
  });

  await registerDashboardRoutes(app, {
    store,
  });

  await registerAnalyticsRoutes(app, {
    store,
    notifier,
    enableTestHooks,
  });

  await registerExamRoutes(app, {
    store,
    orchestrator,
  });

  await registerLearnerAndAhaRoutes(app, {
    store,
  });

  await registerConnectorRoutes(app, {
    store,
    icsFetcher: config.icsFetcher,
    enableTestHooks,
  });

  await registerInternalRoutes(app, {
    store,
    orchestrator,
    pdfService,
    vaultService,
  });

  app.addHook('onClose', async () => {
    notifier.stop();
    await orchestrator.closeAll();
    store.close();
  });

  return app;
}
