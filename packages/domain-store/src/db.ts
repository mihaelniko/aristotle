import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { nowIso } from './ids.js';

export interface AristotleDb {
  readonly raw: DatabaseSync;
  readonly dbPath: string;
  withTransaction<T>(fn: () => T): T;
  close(): void;
}

function resolveMigrationsDir(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidate = path.resolve(currentDir, '..', 'migrations');
  if (fs.existsSync(candidate)) {
    return candidate;
  }
  throw new Error(`Migrations directory not found at ${candidate}`);
}

export function openAristotleDb(dbPath: string): AristotleDb {
  if (dbPath !== ':memory:' && !dbPath.startsWith('file::memory:')) {
    const parentDir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(parentDir, { recursive: true });
  }

  const raw = new DatabaseSync(dbPath);

  raw.exec('PRAGMA journal_mode = WAL;');
  raw.exec('PRAGMA foreign_keys = ON;');
  raw.exec('PRAGMA busy_timeout = 5000;');
  raw.exec('PRAGMA synchronous = NORMAL;');

  let txDepth = 0;
  let savepointCounter = 0;

  function withTransaction<T>(fn: () => T): T {
    if (txDepth === 0) {
      raw.exec('BEGIN;');
      txDepth++;
      try {
        const result = fn();
        raw.exec('COMMIT;');
        return result;
      } catch (error) {
        try {
          raw.exec('ROLLBACK;');
        } catch {
          // Ignore rollback failure if transaction was already aborted by SQLite
        }
        throw error;
      } finally {
        txDepth--;
      }
    }

    const savepointName = `sp_${++savepointCounter}`;
    raw.exec(`SAVEPOINT ${savepointName};`);
    txDepth++;
    try {
      const result = fn();
      raw.exec(`RELEASE SAVEPOINT ${savepointName};`);
      return result;
    } catch (error) {
      try {
        raw.exec(`ROLLBACK TO SAVEPOINT ${savepointName};`);
        raw.exec(`RELEASE SAVEPOINT ${savepointName};`);
      } catch {
        // Ignore savepoint cleanup error if outer transaction aborted
      }
      throw error;
    } finally {
      txDepth--;
    }
  }

  raw.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const migrationsDir = resolveMigrationsDir();
  const migrationFiles = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const appliedRows = raw
    .prepare('SELECT version FROM schema_migrations')
    .all() as Array<{ version: string }>;
  const appliedVersions = new Set(appliedRows.map((row) => row.version));

  for (const file of migrationFiles) {
    if (appliedVersions.has(file)) {
      continue;
    }
    const sqlPath = path.join(migrationsDir, file);
    const sql = fs.readFileSync(sqlPath, 'utf8');
    withTransaction(() => {
      raw.exec(sql);
      raw
        .prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)')
        .run(file, nowIso());
    });
  }

  // Re-assert foreign_keys pragma after migration script execution
  raw.exec('PRAGMA foreign_keys = ON;');

  // Seed singleton learner_profile row id=1 idempotently
  raw
    .prepare('INSERT OR IGNORE INTO learner_profile (id, updated_at) VALUES (1, ?)')
    .run(nowIso());

  return {
    raw,
    dbPath,
    withTransaction,
    close(): void {
      raw.close();
    },
  };
}
