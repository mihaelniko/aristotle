import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AcpAntigravityAdapter, buildSessionDossier } from '../src/index.js';
import { createSeededTestStore } from './fixtures.js';

describe.runIf(process.env.ARISTOTLE_LIVE_ACP === '1')(
  'AcpAntigravityAdapter live smoke test (ARISTOTLE_LIVE_ACP=1)',
  () => {
    it('runs checkAuth(), startSession(), and endSession() against real agy acp cleanly', async () => {
      const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-live-acp-'));
      const agentCwd = path.join(tmpRoot, 'agent-cwd');
      const seeded = createSeededTestStore();
      const adapter = new AcpAntigravityAdapter({ dataRoot: tmpRoot });

      try {
        const auth = await adapter.checkAuth();
        expect(auth.runtimeKind).toBe('acp');
        expect(auth.binaryPath).not.toBeNull();
        expect(auth.ready).toBe(true);
        expect(auth.authState).toBe('authenticated');

        const dossier = buildSessionDossier(seeded.store, seeded.sessionId);
        const mcpCliPath = path.resolve(
          import.meta.dirname,
          '../../aristotle-mcp/dist/cli.js'
        );

        const handle = await adapter.startSession({
          sessionId: seeded.sessionId,
          dossier,
          systemPrompt: 'Aristotle live ACP smoke test.',
          mcpServer: {
            name: 'aristotle',
            transport: 'stdio',
            command: process.execPath,
            args: [
              mcpCliPath,
              '--session-id',
              seeded.sessionId,
              '--db',
              seeded.store.db.dbPath,
              '--data-root',
              path.dirname(seeded.store.db.dbPath),
            ],
            env: {},
          },
          agentCwd,
        });

        expect(handle.sessionId).toBe(seeded.sessionId);
        expect(handle.acpSessionId.length).toBeGreaterThan(0);

        await adapter.endSession(handle);
      } finally {
        seeded.store.close();
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    }, 30_000);
  }
);
