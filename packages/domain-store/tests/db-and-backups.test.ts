import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { openAristotleDb } from '../src/db.js';
import { runRollingBackup } from '../src/backups.js';
import { newId, nowIso } from '../src/ids.js';

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('domain-store DB & backups', () => {
  it('opens WAL DB, applies 0001 migration idempotently, seeds learner_profile, and enforces FKs', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-db-'));
    tmpDirs.push(dir);
    const dbPath = path.join(dir, 'nested', 'dir', 'aristotle.sqlite');

    const db = openAristotleDb(dbPath);
    expect(db.dbPath).toBe(dbPath);

    const mode = db.raw.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    expect(mode.journal_mode.toLowerCase()).toBe('wal');

    const fk = db.raw.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number };
    expect(fk.foreign_keys).toBe(1);

    const timeout = db.raw.prepare('PRAGMA busy_timeout').get() as { timeout: number };
    expect(timeout.timeout).toBe(5000);

    const sync = db.raw.prepare('PRAGMA synchronous').get() as { synchronous: number };
    expect(sync.synchronous).toBe(1); // NORMAL = 1

    const profile = db.raw
      .prepare('SELECT id, daily_goal_min FROM learner_profile WHERE id = 1')
      .get() as { id: number; daily_goal_min: number };
    expect(profile).toEqual({ id: 1, daily_goal_min: 15 });

    // Customize profile to ensure re-opening does not overwrite existing row
    db.raw.prepare('UPDATE learner_profile SET daily_goal_min = 30 WHERE id = 1').run();

    // FK enforcement check
    expect(() =>
      db.raw
        .prepare(
          `INSERT INTO courses (id, quartile_id, code, name, archetype, created_at, updated_at)
        VALUES ('c1','missing-q','2IT60','Logic','MathTheory','2026-11-21T00:00:00Z','2026-11-21T00:00:00Z')`
        )
        .run()
    ).toThrow(/FOREIGN KEY/);

    const migrationsBefore = db.raw
      .prepare('SELECT version, applied_at FROM schema_migrations ORDER BY version')
      .all() as Array<{ version: string; applied_at: string }>;
    expect(migrationsBefore).toHaveLength(1);
    expect(migrationsBefore[0]?.version).toBe('0001_initial_schema.sql');

    db.close();

    // Re-opening must be idempotent and preserve existing learner_profile
    const db2 = openAristotleDb(dbPath);
    const migrationsAfter = db2.raw
      .prepare('SELECT version, applied_at FROM schema_migrations ORDER BY version')
      .all() as Array<{ version: string; applied_at: string }>;
    expect(migrationsAfter).toEqual(migrationsBefore);

    const profileAfter = db2.raw
      .prepare('SELECT id, daily_goal_min FROM learner_profile WHERE id = 1')
      .get() as { id: number; daily_goal_min: number };
    expect(profileAfter).toEqual({ id: 1, daily_goal_min: 30 });
    db2.close();
  });

  it('supports :memory: databases and commits/rolls back withTransaction cleanly (including nested transactions)', () => {
    const db = openAristotleDb(':memory:');
    const ts = nowIso();

    const yearId = db.withTransaction(() => {
      const id = newId();
      db.raw
        .prepare('INSERT INTO academic_years (id, label, created_at) VALUES (?, ?, ?)')
        .run(id, '2026-2027', ts);

      // Nested transaction that succeeds
      db.withTransaction(() => {
        db.raw
          .prepare('INSERT INTO academic_years (id, label, created_at) VALUES (?, ?, ?)')
          .run(newId(), '2027-2028', ts);
      });

      // Nested transaction that fails and rolls back only its inner work
      expect(() =>
        db.withTransaction(() => {
          db.raw
            .prepare('INSERT INTO academic_years (id, label, created_at) VALUES (?, ?, ?)')
            .run(newId(), '2028-2029', ts);
          throw new Error('inner abort');
        })
      ).toThrow('inner abort');

      return id;
    });

    const rowsAfterCommit = db.raw
      .prepare('SELECT label FROM academic_years ORDER BY label')
      .all() as Array<{ label: string }>;
    expect(rowsAfterCommit.map((r) => r.label)).toEqual(['2026-2027', '2027-2028']);
    expect(yearId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );

    // Outer transaction that fails rolls back everything inside it
    expect(() =>
      db.withTransaction(() => {
        db.raw
          .prepare('INSERT INTO academic_years (id, label, created_at) VALUES (?, ?, ?)')
          .run(newId(), '2029-2030', ts);
        throw new Error('outer abort');
      })
    ).toThrow('outer abort');

    const rowsAfterRollback = db.raw
      .prepare('SELECT label FROM academic_years ORDER BY label')
      .all() as Array<{ label: string }>;
    expect(rowsAfterRollback.map((r) => r.label)).toEqual(['2026-2027', '2027-2028']);

    db.close();
  });

  it('creates atomic VACUUM INTO backups with live committed data and prunes beyond retainCount', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-bak-'));
    tmpDirs.push(dir);
    const db = openAristotleDb(path.join(dir, 'aristotle.sqlite'));
    const bakDir = path.join(dir, 'backups');

    db.raw
      .prepare('INSERT INTO academic_years (id, label, created_at) VALUES (?, ?, ?)')
      .run('y1', '2026-2027', '2026-11-21T00:00:00.000Z');

    let lastResult;
    for (let i = 0; i < 4; i++) {
      lastResult = runRollingBackup(db, bakDir, 2, `2026-11-2${i}-000000`);
    }

    const files = fs
      .readdirSync(bakDir)
      .filter((f) => f.endsWith('.sqlite'))
      .sort();
    expect(files).toHaveLength(2);
    expect(files[0]).toContain('2026-11-22');
    expect(files[1]).toContain('2026-11-23');
    expect(lastResult?.retainedCount).toBe(2);
    expect(lastResult?.prunedFiles).toHaveLength(1);
    expect(lastResult?.prunedFiles[0]).toContain('2026-11-21');

    // Verify backup database integrity and committed rows
    const backupDb = new DatabaseSync(path.join(bakDir, files[1]!));
    const backedUpYear = backupDb
      .prepare('SELECT id, label FROM academic_years WHERE id = ?')
      .get('y1') as { id: string; label: string };
    expect(backedUpYear).toEqual({ id: 'y1', label: '2026-2027' });
    backupDb.close();

    db.close();
  });

  it('validates retainCount, timestampLabel characters, duplicate backup paths, and single-quote directory paths', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aristotle-quote'd-"));
    tmpDirs.push(dir);
    const db = openAristotleDb(path.join(dir, 'aristotle.sqlite'));
    const bakDir = path.join(dir, "back'ups");

    expect(() => runRollingBackup(db, bakDir, 0)).toThrow(/retainCount/i);
    expect(() => runRollingBackup(db, bakDir, -1)).toThrow(/retainCount/i);
    expect(() => runRollingBackup(db, bakDir, 14, '../evil')).toThrow(/timestampLabel/i);
    expect(() => runRollingBackup(db, bakDir, 14, 'bad label!')).toThrow(/timestampLabel/i);

    const res = runRollingBackup(db, bakDir, 14, '2026-11-21_120000');
    expect(fs.existsSync(res.backupPath)).toBe(true);
    expect(res.retainedCount).toBe(1);
    expect(res.prunedFiles).toEqual([]);

    // Refuses overwriting an existing backup file with identical label
    expect(() => runRollingBackup(db, bakDir, 14, '2026-11-21_120000')).toThrow(/already exists/i);

    // Default timestampLabel works without explicit label
    const autoRes = runRollingBackup(db, bakDir);
    expect(fs.existsSync(autoRes.backupPath)).toBe(true);
    expect(autoRes.retainedCount).toBe(2);

    db.close();
  });

  it('never prunes unrelated .sqlite files or the live database when backupDir matches db directory', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-bak-safe-'));
    tmpDirs.push(dir);
    // Live DB path itself matches aristotle-*.sqlite inside backupDir!
    const liveDbPath = path.join(dir, 'aristotle-0000-live.sqlite');
    const unrelatedDbPath = path.join(dir, 'other-app.sqlite');
    const plainDbPath = path.join(dir, 'aristotle.sqlite');
    fs.writeFileSync(unrelatedDbPath, 'unrelated');
    fs.writeFileSync(plainDbPath, 'plain');

    const db = openAristotleDb(liveDbPath);
    runRollingBackup(db, dir, 1, '2026-11-21-000001');
    const res = runRollingBackup(db, dir, 1, '2026-11-21-000002');

    expect(res.retainedCount).toBe(1);
    expect(res.prunedFiles).toEqual([path.join(dir, 'aristotle-2026-11-21-000001.sqlite')]);
    expect(fs.existsSync(liveDbPath)).toBe(true);
    expect(fs.existsSync(unrelatedDbPath)).toBe(true);
    expect(fs.existsSync(plainDbPath)).toBe(true);
    expect(fs.existsSync(path.join(dir, 'aristotle-2026-11-21-000002.sqlite'))).toBe(true);

    db.close();
  });

  it('generates RFC 4122 v4 UUIDs and ISO-8601 UTC timestamps in ids.ts', () => {
    const id1 = newId();
    const id2 = newId();
    expect(id1).not.toBe(id2);
    expect(id1).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );

    const iso = nowIso();
    expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });
});
