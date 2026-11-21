#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDomainStore } from '@aristotle/domain-store';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createAristotleMcpServer } from './server.js';

export interface ParsedCliArgs {
  sessionId: string;
  dbPath: string;
  dataRoot: string;
  apiUrl?: string;
  internalToken?: string;
}

export function parseCliArgs(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env
): ParsedCliArgs {
  let sessionId: string | undefined;
  let dbPath: string | undefined;
  let dataRoot: string | undefined;
  let apiUrl: string | undefined = env.ARISTOTLE_API_URL;
  let internalToken: string | undefined = env.ARISTOTLE_INTERNAL_TOKEN;

  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const next = argv[i + 1];

    if (flag === '--session-id' && next !== undefined) {
      sessionId = next;
      i++;
    } else if (flag.startsWith('--session-id=')) {
      sessionId = flag.slice('--session-id='.length);
    } else if (flag === '--db' && next !== undefined) {
      dbPath = next;
      i++;
    } else if (flag.startsWith('--db=')) {
      dbPath = flag.slice('--db='.length);
    } else if (flag === '--data-root' && next !== undefined) {
      dataRoot = next;
      i++;
    } else if (flag.startsWith('--data-root=')) {
      dataRoot = flag.slice('--data-root='.length);
    } else if (flag === '--api-url' && next !== undefined) {
      apiUrl = next;
      i++;
    } else if (flag.startsWith('--api-url=')) {
      apiUrl = flag.slice('--api-url='.length);
    } else if (flag === '--internal-token' && next !== undefined) {
      internalToken = next;
      i++;
    } else if (flag.startsWith('--internal-token=')) {
      internalToken = flag.slice('--internal-token='.length);
    }
  }

  if (!sessionId) {
    throw new Error('Missing required argument: --session-id <uuid>');
  }
  if (!dbPath) {
    throw new Error('Missing required argument: --db <sqlite-path>');
  }

  const resolvedDbPath = path.resolve(dbPath);
  const resolvedDataRoot = dataRoot
    ? path.resolve(dataRoot)
    : path.dirname(resolvedDbPath);

  return {
    sessionId,
    dbPath: resolvedDbPath,
    dataRoot: resolvedDataRoot,
    ...(apiUrl ? { apiUrl } : {}),
    ...(internalToken ? { internalToken } : {}),
  };
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const store = createDomainStore(args.dbPath, args.dataRoot);

  const { server } = createAristotleMcpServer({
    sessionId: args.sessionId,
    store,
    dataRoot: args.dataRoot,
    apiUrl: args.apiUrl,
    internalToken: args.internalToken,
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);

  const shutdown = () => {
    try {
      store.close();
    } catch {
      // ignore close errors during shutdown
    }
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

function isDirectCliInvocation(): boolean {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return (
      fs.realpathSync(process.argv[1]) ===
      fs.realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return (
      path.resolve(process.argv[1]) ===
      path.resolve(fileURLToPath(import.meta.url))
    );
  }
}

if (isDirectCliInvocation()) {
  main().catch((err) => {
    process.stderr.write(
      `[aristotle-mcp] Fatal startup error: ${err instanceof Error ? err.message : String(err)}\n`
    );
    process.exit(1);
  });
}
