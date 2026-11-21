import fs from 'node:fs';
import path from 'node:path';
import type { AristotleDb } from './db.js';
import { nowIso } from './ids.js';

export interface BackupResult {
  backupPath: string;
  createdAt: string;
  prunedFiles: string[];
  retainedCount: number;
}

const SAFE_LABEL_REGEX = /^[A-Za-z0-9_-]+$/;
const BACKUP_FILE_REGEX = /^aristotle-.*\.sqlite$/;

function defaultTimestampLabel(createdAtIso: string): string {
  return createdAtIso.replace(/[:.]/g, '-');
}

export function runRollingBackup(
  db: AristotleDb,
  backupDir: string,
  retainCount = 14,
  timestampLabel?: string
): BackupResult {
  if (!Number.isInteger(retainCount) || retainCount < 1) {
    throw new Error(`Invalid retainCount: expected an integer >= 1, got ${retainCount}`);
  }

  const createdAt = nowIso();
  let label: string;
  if (timestampLabel !== undefined) {
    if (!SAFE_LABEL_REGEX.test(timestampLabel)) {
      throw new Error(
        'Invalid timestampLabel: only alphanumeric, underscore, and hyphen characters [A-Za-z0-9_-] are allowed'
      );
    }
    label = timestampLabel;
  } else {
    label = defaultTimestampLabel(createdAt);
  }

  const resolvedBackupDir = path.resolve(backupDir);
  fs.mkdirSync(resolvedBackupDir, { recursive: true });

  let filename = `aristotle-${label}.sqlite`;
  let backupPath = path.join(resolvedBackupDir, filename);

  if (fs.existsSync(backupPath)) {
    if (timestampLabel !== undefined) {
      throw new Error(`Backup file already exists at ${backupPath}`);
    }
    // Disambiguate auto-generated timestamp labels within the same millisecond
    let suffix = 1;
    while (fs.existsSync(backupPath)) {
      filename = `aristotle-${label}-${suffix}.sqlite`;
      backupPath = path.join(resolvedBackupDir, filename);
      suffix++;
    }
  }

  const escapedBackupPath = backupPath.replace(/'/g, "''");
  db.raw.exec(`VACUUM INTO '${escapedBackupPath}';`);

  const resolvedLiveDbPath = db.dbPath !== ':memory:' ? path.resolve(db.dbPath) : null;

  const allBackups = fs
    .readdirSync(resolvedBackupDir)
    .filter((name) => {
      if (!BACKUP_FILE_REGEX.test(name)) {
        return false;
      }
      if (resolvedLiveDbPath && path.resolve(resolvedBackupDir, name) === resolvedLiveDbPath) {
        return false;
      }
      return true;
    })
    .sort();

  const prunedFiles: string[] = [];
  while (allBackups.length > retainCount) {
    const oldest = allBackups.shift();
    if (!oldest) break;
    const oldestPath = path.join(resolvedBackupDir, oldest);
    fs.rmSync(oldestPath, { force: true });
    prunedFiles.push(oldestPath);
  }

  return {
    backupPath,
    createdAt,
    prunedFiles,
    retainedCount: allBackups.length,
  };
}
