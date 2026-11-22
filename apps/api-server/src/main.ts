import path from 'node:path';
import { buildApiServer } from './app.js';

const DAILY_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const NOTIFIER_INTERVAL_MS = 15 * 60 * 1000;
const MONOREPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');

async function main(): Promise<void> {
  const dataRoot = path.resolve(
    process.env.ARISTOTLE_DATA_DIR ??
      process.env.ARISTOTLE_DATA_ROOT ??
      path.join(MONOREPO_ROOT, 'data')
  );
  const bindHost = process.env.ARISTOTLE_BIND_HOST ?? '127.0.0.1';
  const port = Number.parseInt(process.env.ARISTOTLE_PORT ?? '4317', 10);
  const enableTestHooks = process.env.ARISTOTLE_TEST_MODE === '1';

  const app = await buildApiServer({
    dataRoot,
    bindHost,
    port: Number.isFinite(port) ? port : 4317,
    enableTestHooks,
    logger: true,
    notifier: {
      enabled: true,
      intervalMs: NOTIFIER_INTERVAL_MS,
    },
  });

  const address = await app.listen({
    host: bindHost,
    port: Number.isFinite(port) ? port : 4317,
  });
  app.log.info(`Aristotle API server listening on ${address}`);

  const backupTimer = setInterval(() => {
    try {
      app.aristotleStore.backup();
    } catch (err) {
      app.log.error({ err }, 'Scheduled daily rolling backup failed');
    }
  }, DAILY_BACKUP_INTERVAL_MS);
  backupTimer.unref();

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(backupTimer);
    app.log.info(`Received ${signal}, shutting down Aristotle API server...`);
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'Error during graceful shutdown');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

void main().catch((err) => {
  process.stderr.write(
    `[aristotle-api-server] Fatal startup error: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`
  );
  process.exit(1);
});
