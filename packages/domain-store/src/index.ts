import path from 'node:path';
import { runRollingBackup, type BackupResult } from './backups.js';
import {
  createCheatSheetGenerator,
  type CheatSheetGenerator,
} from './cheatsheet-generator.js';
import { openAristotleDb, type AristotleDb } from './db.js';
import { createMarkdownExporter, type MarkdownExporter } from './markdown-exporter.js';
import { createAcademicRepo, type AcademicRepo } from './repositories/academic-repo.js';
import { createArchiveRepo, type ArchiveRepo } from './repositories/archive-repo.js';
import { createConceptRepo, type ConceptRepo } from './repositories/concept-repo.js';
import { createConnectorRepo, type ConnectorRepo } from './repositories/connector-repo.js';
import { createExamRepo, type ExamRepo } from './repositories/exam-repo.js';
import {
  createGamificationRepo,
  type GamificationRepo,
} from './repositories/gamification-repo.js';
import { createQueueRepo, type QueueRepo } from './repositories/queue-repo.js';
import { createSessionRepo, type SessionRepo } from './repositories/session-repo.js';

export { openAristotleDb, type AristotleDb } from './db.js';
export { runRollingBackup, type BackupResult } from './backups.js';
export { newId, nowIso } from './ids.js';
export * from './calculators/index.js';
export * from './repositories/academic-repo.js';
export * from './repositories/archive-repo.js';
export * from './repositories/concept-repo.js';
export * from './repositories/connector-repo.js';
export * from './repositories/exam-readiness-helper.js';
export * from './repositories/exam-repo.js';
export * from './repositories/gamification-repo.js';
export * from './repositories/session-repo.js';
export * from './repositories/queue-repo.js';
export * from './markdown-exporter.js';
export * from './cheatsheet-generator.js';

export interface DomainStore {
  readonly db: AristotleDb;
  readonly academic: AcademicRepo;
  readonly archive: ArchiveRepo;
  readonly concepts: ConceptRepo;
  readonly connectors: ConnectorRepo;
  readonly exams: ExamRepo;
  readonly gamification: GamificationRepo;
  readonly sessions: SessionRepo;
  readonly queue: QueueRepo;
  readonly exporter: MarkdownExporter;
  readonly cheatsheets: CheatSheetGenerator;
  backup(retainCount?: number, timestampLabel?: string): BackupResult;
  close(): void;
}

export function createDomainStore(dbPath: string, dataRoot: string): DomainStore {
  const db = openAristotleDb(dbPath);
  const resolvedDataRoot = path.resolve(dataRoot);
  const academic = createAcademicRepo(db);
  const archive = createArchiveRepo(db);
  const concepts = createConceptRepo(db);
  const connectors = createConnectorRepo(db);
  const queue = createQueueRepo(db);
  const gamification = createGamificationRepo(db);
  const exams = createExamRepo(db, { academic, concepts, queue });
  const sessions = createSessionRepo(db, { academic, queue });
  const exporter = createMarkdownExporter(db, resolvedDataRoot);
  const cheatsheets = createCheatSheetGenerator(db, resolvedDataRoot);

  return {
    db,
    academic,
    archive,
    concepts,
    connectors,
    exams,
    gamification,
    sessions,
    queue,
    exporter,
    cheatsheets,
    backup(retainCount?: number, timestampLabel?: string): BackupResult {
      return runRollingBackup(
        db,
        path.join(resolvedDataRoot, 'backups'),
        retainCount,
        timestampLabel
      );
    },
    close(): void {
      db.close();
    },
  };
}
