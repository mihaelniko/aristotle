import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { AgentRuntimeAdapter } from '@aristotle/agent-runtime';
import { checkLanguageToolchains } from '@aristotle/code-sandbox';
import type { DomainStore } from '@aristotle/domain-store';
import type { PdfService } from '../services/pdf-service.js';

export interface HealthRouteDeps {
  store: DomainStore;
  runtimeAdapter: AgentRuntimeAdapter;
  pdfService: PdfService;
  dataRoot: string;
}

function checkBinaryAvailable(command: string, args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 3000, windowsHide: true }, (error) => {
      if (error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
        resolve(false);
        return;
      }
      resolve(true);
    });
  });
}

export async function registerHealthRoutes(
  app: FastifyInstance,
  deps: HealthRouteDeps
): Promise<void> {
  app.get('/api/v1/health', async () => {
    const journalRow = deps.store.db.raw.prepare('PRAGMA journal_mode;').get() as
      | { journal_mode?: string }
      | undefined;
    const journalMode = (journalRow?.journal_mode ?? 'unknown').toLowerCase();

    const [runtime, poppler, bwrap, javac, toolchains] = await Promise.all([
      deps.runtimeAdapter.checkAuth(),
      deps.pdfService.checkPopplerAvailable(),
      checkBinaryAvailable('bwrap', ['--version']),
      checkBinaryAvailable('javac', ['-version']),
      checkLanguageToolchains(),
    ]);

    const cache = deps.pdfService.getCacheStats();

    return {
      ok: true,
      db: {
        journalMode,
        walEnabled: journalMode === 'wal',
      },
      runtime,
      tools: {
        poppler,
        bwrap,
        javac,
        sandboxReady: toolchains.sandboxReady,
        sandboxPrimitives: toolchains.sandboxPrimitives,
        languages: toolchains.languages,
      },
      cache,
    };
  });

  app.post('/api/v1/backups/run', async () => {
    const result = deps.store.backup();
    const backupDir = path.join(path.resolve(deps.dataRoot), 'backups');
    const backups = fs.existsSync(backupDir)
      ? fs
          .readdirSync(backupDir)
          .filter((name) => name.endsWith('.sqlite'))
          .sort()
          .reverse()
          .map((name) => {
            const fullPath = path.join(backupDir, name);
            const stat = fs.statSync(fullPath);
            return {
              filename: name,
              path: fullPath,
              byteSize: stat.size,
              createdAt: stat.mtime.toISOString(),
            };
          })
      : [];

    return {
      ...result,
      backups,
    };
  });
}
