import fs from 'node:fs';
import path from 'node:path';
import type { AllowedAids, ErrorRootCause, ExamFormatTag, ExamKind } from '@aristotle/shared';
import { computeConceptRetrievability } from './calculators/fsrs-scheduler.js';
import type { AristotleDb } from './db.js';
import { newId, nowIso } from './ids.js';
import type { ExamAttemptErrorTag } from './repositories/academic-repo.js';
import { mapConceptRow, type ConceptNode, type ConceptRow } from './repositories/concept-repo.js';
import { resolveExamCoveredConcepts } from './repositories/exam-readiness-helper.js';
import { ExamRepoError } from './repositories/exam-repo.js';
import type { LearnerBlindSpot } from './repositories/queue-repo.js';

export interface ExamCheatSheetStats {
  coveredConceptCount: number;
  solidConceptCount: number;
  examReadyConceptCount: number;
  focusCheckCount: number;
  ahaCount: number;
  postMortemWarningCount: number;
  slideCitationCount: number;
}

export interface GeneratedExamCheatSheet {
  examId: string;
  filePath: string;
  relativePath: string;
  filename: string;
  markdown: string;
  generatedAt: string;
  stats: ExamCheatSheetStats;
}

export interface GenerateExamCheatSheetOptions {
  nowIso?: string;
}

export interface CheatSheetGenerator {
  generateExamCheatSheet(
    examId: string,
    options?: GenerateExamCheatSheetOptions
  ): GeneratedExamCheatSheet;
}

interface ExamExportRow {
  id: string;
  course_id: string;
  kind: ExamKind;
  title: string;
  exam_at: string;
  duration_minutes: number;
  allowed_aids: AllowedAids;
  format_tags_json: string;
  pass_threshold: number | null;
}

interface CourseWithQuartileRow {
  id: string;
  code: string;
  name: string;
  quartile_number: number | null;
  academic_year_label: string | null;
}

interface LectureRow {
  id: string;
  week_number: number;
  title: string;
}

interface AssetFilenameRow {
  id: string;
  original_filename: string;
}

interface AhaQueryRow {
  id: string;
  concept_id: string | null;
  concept_title: string | null;
  student_insight: string;
  trigger_analogy: string;
  created_at: string;
}

interface GradedAttemptRow {
  id: string;
  exam_id: string;
  exam_title: string;
  error_tags_json: string;
  submitted_at: string | null;
  created_at: string;
}

interface BlindSpotRow {
  blind_spots_json: string;
}

interface PostMortemWarningEntry {
  source: 'ExamPostMortem' | 'LearnerProfile';
  category: string;
  questionRef?: string;
  conceptTitle?: string;
  text: string;
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function sanitizeCheatSheetSegment(
  raw: string,
  fallback: string,
  maxLength = 64
): string {
  const cleaned = raw
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLength)
    .replace(/-+$/g, '');
  return cleaned.length > 0 ? cleaned : fallback;
}

function collapseSingleLine(raw: string): string {
  return raw.replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizeIsoTimestamp(raw: string | undefined): string {
  if (raw) {
    const ms = Date.parse(raw);
    if (!Number.isNaN(ms)) {
      return new Date(ms).toISOString();
    }
  }
  return nowIso();
}

function formatSlideCitation(
  concept: ConceptNode,
  assetFilenames: Map<string, string>
): string | null {
  if (!concept.sourceAssetId) {
    return null;
  }
  const filename = assetFilenames.get(concept.sourceAssetId);
  if (!filename) {
    return null;
  }
  if (
    concept.sourcePageStart !== null &&
    concept.sourcePageEnd !== null &&
    concept.sourcePageEnd > concept.sourcePageStart
  ) {
    return `[${filename}, p.${concept.sourcePageStart}–${concept.sourcePageEnd}]`;
  }
  if (concept.sourcePageStart !== null) {
    return `[${filename}, p.${concept.sourcePageStart}]`;
  }
  return `[${filename}]`;
}

function compareConceptsDeterministic(a: ConceptNode, b: ConceptNode): number {
  if (b.examYieldWeight !== a.examYieldWeight) {
    return b.examYieldWeight - a.examYieldWeight;
  }
  if (a.sortOrder !== b.sortOrder) {
    return a.sortOrder - b.sortOrder;
  }
  const titleCmp = a.title.localeCompare(b.title);
  if (titleCmp !== 0) {
    return titleCmp;
  }
  return a.id.localeCompare(b.id);
}

const FOCUS_STATE_PRIORITY: Record<string, number> = {
  Shaky: 0,
  Exposed: 1,
  Untouched: 2,
};

function compareFocusConcepts(a: ConceptNode, b: ConceptNode): number {
  const rankA = FOCUS_STATE_PRIORITY[a.masteryState] ?? 3;
  const rankB = FOCUS_STATE_PRIORITY[b.masteryState] ?? 3;
  if (rankA !== rankB) {
    return rankA - rankB;
  }
  return compareConceptsDeterministic(a, b);
}

function isValidErrorTag(value: unknown): value is ExamAttemptErrorTag {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.questionRef === 'string' &&
    typeof rec.rootCause === 'string' &&
    typeof rec.note === 'string'
  );
}

function formatErrorCauseLabel(cause: ErrorRootCause | string): string {
  switch (cause) {
    case 'ConceptGap':
      return 'Concept Gap';
    case 'CarelessSlip':
      return 'Careless Slip';
    case 'MisreadQuestion':
      return 'Misread Question';
    case 'TimePressure':
      return 'Time Pressure';
    case 'ProofNotationGap':
      return 'Proof / Notation Structure';
    default:
      return cause;
  }
}

export function generateExamCheatSheet(
  db: AristotleDb,
  dataRoot: string,
  examId: string,
  options?: GenerateExamCheatSheetOptions
): GeneratedExamCheatSheet {
  const exam = db.raw
    .prepare(
      `SELECT id, course_id, kind, title, exam_at, duration_minutes,
              allowed_aids, format_tags_json, pass_threshold
       FROM exams
       WHERE id = ?`
    )
    .get(examId) as unknown as ExamExportRow | undefined;

  if (!exam) {
    throw new ExamRepoError('ERR_EXAM_NOT_FOUND', `Exam '${examId}' not found.`);
  }

  const course = db.raw
    .prepare(
      `SELECT c.id, c.code, c.name, q.number AS quartile_number, ay.label AS academic_year_label
       FROM courses c
       LEFT JOIN quartiles q ON q.id = c.quartile_id
       LEFT JOIN academic_years ay ON ay.id = q.academic_year_id
       WHERE c.id = ?`
    )
    .get(exam.course_id) as unknown as CourseWithQuartileRow | undefined;

  if (!course) {
    throw new ExamRepoError('ERR_COURSE_NOT_FOUND', `Course '${exam.course_id}' not found.`);
  }

  const generatedAt = normalizeIsoTimestamp(options?.nowIso);
  const formatTags = parseJson<ExamFormatTag[]>(exam.format_tags_json, []);

  const coveredLectures = db.raw
    .prepare(
      `SELECT l.id, l.week_number, l.title
       FROM lectures l
       INNER JOIN exam_lectures el ON el.lecture_id = l.id
       WHERE el.exam_id = ?
       ORDER BY l.week_number ASC, l.title ASC, l.id ASC`
    )
    .all(exam.id) as unknown as LectureRow[];

  const directConceptRows = db.raw
    .prepare(
      `SELECT cn.* FROM concept_nodes cn
       INNER JOIN exam_concepts ec ON ec.concept_id = cn.id
       WHERE ec.exam_id = ?
       ORDER BY cn.exam_yield_weight DESC, cn.sort_order ASC, cn.created_at ASC`
    )
    .all(exam.id) as unknown as ConceptRow[];

  const hasExplicitScope = coveredLectures.length > 0 || directConceptRows.length > 0;
  let coveredConcepts: ConceptNode[];
  if (hasExplicitScope) {
    const lectureConceptRows = db.raw
      .prepare(
        `SELECT cn.* FROM concept_nodes cn
         INNER JOIN exam_lectures el ON el.lecture_id = cn.lecture_id
         WHERE el.exam_id = ?
         ORDER BY cn.exam_yield_weight DESC, cn.sort_order ASC, cn.created_at ASC`
      )
      .all(exam.id) as unknown as ConceptRow[];
    const scopedById = new Map<string, ConceptNode>();
    for (const row of directConceptRows) {
      if (!scopedById.has(row.id)) scopedById.set(row.id, mapConceptRow(row));
    }
    for (const row of lectureConceptRows) {
      if (!scopedById.has(row.id)) scopedById.set(row.id, mapConceptRow(row));
    }
    coveredConcepts = Array.from(scopedById.values());
  } else {
    coveredConcepts = resolveExamCoveredConcepts(db, exam.id, exam.course_id);
  }
  const coveredConceptIds = new Set(coveredConcepts.map((c) => c.id));
  const conceptTitleById = new Map(coveredConcepts.map((c) => [c.id, c.title]));

  // Map slide/material asset filenames for grounded citations
  const assetRows = db.raw
    .prepare('SELECT id, original_filename FROM material_assets WHERE course_id = ?')
    .all(exam.course_id) as unknown as AssetFilenameRow[];
  const assetFilenames = new Map(assetRows.map((a) => [a.id, a.original_filename]));

  const examReadyConcepts = coveredConcepts
    .filter((c) => c.masteryState === 'ExamReady')
    .sort(compareConceptsDeterministic);
  const solidConcepts = coveredConcepts
    .filter((c) => c.masteryState === 'Solid')
    .sort(compareConceptsDeterministic);
  const verifiedConcepts = [...examReadyConcepts, ...solidConcepts];

  const focusCheckConcepts = coveredConcepts
    .filter(
      (c) =>
        c.masteryState === 'Shaky' ||
        c.masteryState === 'Exposed' ||
        c.masteryState === 'Untouched'
    )
    .sort(compareFocusConcepts);

  // Count and pre-format grounded slide citations across covered concepts
  const citationsByConceptId = new Map<string, string>();
  let slideCitationCount = 0;
  for (const concept of [...verifiedConcepts, ...focusCheckConcepts]) {
    const citation = formatSlideCitation(concept, assetFilenames);
    if (citation) {
      citationsByConceptId.set(concept.id, citation);
      slideCitationCount += 1;
    }
  }

  // Aha! Journal entries linked to covered concepts or course-wide (concept_id IS NULL)
  const rawAhaRows = db.raw
    .prepare(
      `SELECT a.id, a.concept_id, cn.title AS concept_title,
              a.student_insight, a.trigger_analogy, a.created_at
       FROM aha_entries a
       LEFT JOIN concept_nodes cn ON cn.id = a.concept_id
       WHERE a.course_id = ?
       ORDER BY a.created_at ASC, a.id ASC`
    )
    .all(exam.course_id) as unknown as AhaQueryRow[];

  const ahaRows = hasExplicitScope
    ? rawAhaRows.filter(
        (row) => row.concept_id === null || coveredConceptIds.has(row.concept_id)
      )
    : rawAhaRows;

  // Error Post-Mortem warnings from graded attempts (this exam + covered concepts in same course)
  const gradedAttempts = db.raw
    .prepare(
      `SELECT ea.id, ea.exam_id, e.title AS exam_title, ea.error_tags_json,
              ea.submitted_at, ea.created_at
       FROM exam_attempts ea
       INNER JOIN exams e ON e.id = ea.exam_id
       WHERE e.course_id = ? AND ea.status = 'Graded'
       ORDER BY CASE WHEN ea.exam_id = ? THEN 0 ELSE 1 END,
                COALESCE(ea.submitted_at, ea.created_at) ASC,
                ea.id ASC`
    )
    .all(exam.course_id, exam.id) as unknown as GradedAttemptRow[];

  const postMortemWarnings: PostMortemWarningEntry[] = [];
  const seenTagKeys = new Set<string>();
  const seenNormalizedDescriptions = new Set<string>();

  for (const attempt of gradedAttempts) {
    const rawTags = parseJson<unknown[]>(attempt.error_tags_json, []);
    for (const rawTag of rawTags) {
      if (!isValidErrorTag(rawTag)) continue;
      const trimmedNote = rawTag.note.trim();
      if (!trimmedNote) continue;

      // Track the exact observation string written by recordExamPostmortem for ALL attempts in
      // this course so out-of-scope exam tags do not echo back via learner_profile.blind_spots_json.
      const mirroredObservation = `${rawTag.rootCause} on ${rawTag.questionRef}: ${rawTag.note}`
        .trim()
        .toLowerCase();
      seenNormalizedDescriptions.add(mirroredObservation);

      const isThisExam = attempt.exam_id === exam.id;
      const referencesCoveredConcept =
        typeof rawTag.conceptId === 'string' && coveredConceptIds.has(rawTag.conceptId);
      if (!isThisExam && !referencesCoveredConcept) {
        continue;
      }

      const trimmedRef = rawTag.questionRef.trim();
      const dedupeKey = `${rawTag.rootCause.toLowerCase()}|${trimmedRef.toLowerCase()}|${trimmedNote.toLowerCase()}`;
      if (seenTagKeys.has(dedupeKey)) continue;
      seenTagKeys.add(dedupeKey);

      seenNormalizedDescriptions.add(trimmedNote.toLowerCase());

      postMortemWarnings.push({
        source: 'ExamPostMortem',
        category: rawTag.rootCause,
        questionRef: trimmedRef || undefined,
        conceptTitle: rawTag.conceptId ? conceptTitleById.get(rawTag.conceptId) : undefined,
        text: trimmedNote,
      });
    }
  }

  // Relevant blind spots from learner_profile (matching course code or general)
  const profileRow = db.raw
    .prepare('SELECT blind_spots_json FROM learner_profile WHERE id = 1')
    .get() as unknown as BlindSpotRow | undefined;
  const blindSpots = profileRow
    ? parseJson<LearnerBlindSpot[]>(profileRow.blind_spots_json, [])
    : [];
  const courseCodeLower = course.code.trim().toLowerCase();

  for (const spot of blindSpots) {
    if (!spot || typeof spot.description !== 'string') continue;
    const desc = spot.description.trim();
    if (!desc) continue;

    if (spot.courseCode && spot.courseCode.trim().toLowerCase() !== courseCodeLower) {
      continue;
    }

    const normDesc = desc.toLowerCase();
    if (seenNormalizedDescriptions.has(normDesc)) {
      continue;
    }
    seenNormalizedDescriptions.add(normDesc);

    postMortemWarnings.push({
      source: 'LearnerProfile',
      category: (spot.domain || 'General').trim(),
      text: desc,
    });
  }

  const stats: ExamCheatSheetStats = {
    coveredConceptCount: coveredConcepts.length,
    solidConceptCount: solidConcepts.length,
    examReadyConceptCount: examReadyConcepts.length,
    focusCheckCount: focusCheckConcepts.length,
    ahaCount: ahaRows.length,
    postMortemWarningCount: postMortemWarnings.length,
    slideCitationCount,
  };

  // Assemble deterministic printable Markdown with YAML-safe double-quoted frontmatter scalars
  const lines: string[] = [
    '---',
    'type: exam_cheatsheet',
    `exam_id: ${JSON.stringify(exam.id)}`,
    `course_code: ${JSON.stringify(course.code)}`,
    `exam_title: ${JSON.stringify(exam.title)}`,
    `exam_at: ${JSON.stringify(exam.exam_at)}`,
    `generated_at: ${JSON.stringify(generatedAt)}`,
    `allowed_aids: ${JSON.stringify(exam.allowed_aids)}`,
    `solid_concept_count: ${stats.solidConceptCount}`,
    `exam_ready_concept_count: ${stats.examReadyConceptCount}`,
    `aha_count: ${stats.ahaCount}`,
    `postmortem_warning_count: ${stats.postMortemWarningCount}`,
    '---',
    '',
    `# ${collapseSingleLine(course.code)} — ${collapseSingleLine(exam.title)} Pre-Exam Cheat Sheet`,
    '',
    '## Exam Overview',
    '',
    `- **Course:** ${collapseSingleLine(course.code)} — ${collapseSingleLine(course.name)}`,
    ...(course.academic_year_label && course.quartile_number !== null
      ? [`- **Quartile:** ${course.academic_year_label} · Q${course.quartile_number}`]
      : []),
    `- **Kind:** ${exam.kind}`,
    `- **Exam Date:** ${exam.exam_at}`,
    `- **Duration:** ${exam.duration_minutes} min`,
    `- **Allowed Aids:** ${exam.allowed_aids}`,
    `- **Pass Threshold:** ${exam.pass_threshold !== null ? `>= ${exam.pass_threshold.toFixed(1)}` : 'None specified'}`,
    ...(formatTags.length > 0 ? [`- **Format Tags:** ${formatTags.join(', ')}`] : []),
    ...(coveredLectures.length > 0
      ? [
          `- **Covered Lectures:** ${coveredLectures
            .map((l) => `Week ${l.week_number}: ${collapseSingleLine(l.title)}`)
            .join('; ')}`,
        ]
      : []),
    '',
    '## Verified Concepts (Exam-Ready & Solid)',
    '',
  ];

  if (verifiedConcepts.length === 0) {
    lines.push('_No covered concepts have passed mastery verification (Solid or ExamReady) yet._', '');
  } else {
    for (const concept of verifiedConcepts) {
      lines.push(`### ${collapseSingleLine(concept.title)} [${concept.masteryState}]`, '');
      lines.push(concept.summary.trim() || '_No concept summary recorded yet._', '');

      const fsrs = computeConceptRetrievability(concept, generatedAt);
      const fsrsParts: string[] = [];
      if (fsrs.stabilityDays !== null) {
        fsrsParts.push(`Stability ${fsrs.stabilityDays.toFixed(1)}d`);
      }
      if (fsrs.retrievability !== null) {
        fsrsParts.push(`Retention ${Math.round(fsrs.retrievability * 100)}%`);
      }
      if (fsrsParts.length > 0) {
        lines.push(`- **FSRS Memory:** ${fsrsParts.join(' · ')}`);
      }

      const citation = citationsByConceptId.get(concept.id);
      if (citation) {
        lines.push(`- **Slide Citation:** ${citation}`);
      }
      lines.push('');
    }
  }

  lines.push('## Aha! Journal Intuitions & Analogies', '');
  if (ahaRows.length === 0) {
    lines.push('_No Aha! intuitions recorded for these exam topics yet._', '');
  } else {
    for (let i = 0; i < ahaRows.length; i++) {
      const entry = ahaRows[i]!;
      const heading = entry.concept_title
        ? `**${collapseSingleLine(entry.concept_title)}**`
        : '**Course Intuition**';
      lines.push(`- ${heading}: ${collapseSingleLine(entry.student_insight)}`);
      lines.push(`  - _Trigger / Analogy:_ ${collapseSingleLine(entry.trigger_analogy)}`);
    }
    lines.push('');
  }

  lines.push('## Error Post-Mortem Warnings', '');
  if (postMortemWarnings.length === 0) {
    lines.push('_No post-mortem error tags or blind-spot warnings recorded yet._', '');
  } else {
    for (const warning of postMortemWarnings) {
      const causeLabel = formatErrorCauseLabel(warning.category);
      const refPart = warning.questionRef ? ` (${collapseSingleLine(warning.questionRef)})` : '';
      const conceptPart = warning.conceptTitle
        ? ` — ${collapseSingleLine(warning.conceptTitle)}`
        : '';
      lines.push(
        `- **[${collapseSingleLine(causeLabel)}]${refPart}${conceptPart}:** ${collapseSingleLine(warning.text)}`
      );
    }
    lines.push('');
  }

  lines.push('## Last-Minute Focus Checks', '');
  if (focusCheckConcepts.length === 0) {
    lines.push(
      '_All covered exam concepts are currently Solid or ExamReady. Keep calm and trust your cold recall._',
      ''
    );
  } else {
    lines.push(
      '_Calm priority checks for covered topics still building toward Solid mastery:_',
      ''
    );
    for (const concept of focusCheckConcepts) {
      const citation = citationsByConceptId.get(concept.id);
      const citationSuffix = citation ? ` — ${citation}` : '';
      const collapsedSummary = collapseSingleLine(concept.summary);
      const summaryPart = collapsedSummary ? `: ${collapsedSummary}` : '';
      lines.push(
        `- **${collapseSingleLine(concept.title)}** [${concept.masteryState} · ${concept.examYieldWeight}x yield]${summaryPart}${citationSuffix}`
      );
    }
    lines.push('');
  }

  const markdown = `${lines.join('\n').trimEnd()}\n`;

  // Safe filename construction + collision disambiguation + path containment check + atomic rename
  const resolvedDataRoot = path.resolve(dataRoot);
  const cheatsheetsDir = path.resolve(resolvedDataRoot, 'exports', 'cheatsheets');
  fs.mkdirSync(cheatsheetsDir, { recursive: true });

  const safeCourseCode = sanitizeCheatSheetSegment(course.code, 'course', 32);
  const safeExamTitle = sanitizeCheatSheetSegment(exam.title, 'exam', 64);
  const baseSlug = `${safeCourseCode}-${safeExamTitle}`;
  const otherExams = db.raw
    .prepare(
      `SELECT e.id, e.title, c.code
       FROM exams e
       INNER JOIN courses c ON c.id = e.course_id
       WHERE e.id <> ?`
    )
    .all(exam.id) as unknown as Array<{ id: string; title: string; code: string }>;
  const hasSlugCollision = otherExams.some((other) => {
    const otherBase = `${sanitizeCheatSheetSegment(other.code, 'course', 32)}-${sanitizeCheatSheetSegment(other.title, 'exam', 64)}`;
    return otherBase.toLowerCase() === baseSlug.toLowerCase();
  });
  const idSuffix = sanitizeCheatSheetSegment(exam.id.slice(0, 8), 'id', 8);
  const filename = hasSlugCollision
    ? `${baseSlug}-${idSuffix}-cheatsheet.md`
    : `${baseSlug}-cheatsheet.md`;
  const filePath = path.resolve(cheatsheetsDir, filename);

  if (!filePath.startsWith(`${cheatsheetsDir}${path.sep}`)) {
    throw new Error('ERR_INVALID_EXPORT_PATH: Computed cheat-sheet path escaped exports directory.');
  }

  const tmpPath = path.join(cheatsheetsDir, `.${filename}.${process.pid}.${newId()}.tmp`);
  try {
    fs.writeFileSync(tmpPath, markdown, 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // Ignore cleanup error
    }
    throw err;
  }

  const relativePath = path.posix.join('exports', 'cheatsheets', filename);

  return {
    examId: exam.id,
    filePath,
    relativePath,
    filename,
    markdown,
    generatedAt,
    stats,
  };
}

export function createCheatSheetGenerator(
  db: AristotleDb,
  dataRoot: string
): CheatSheetGenerator {
  const resolvedDataRoot = path.resolve(dataRoot);
  return {
    generateExamCheatSheet(
      examId: string,
      options?: GenerateExamCheatSheetOptions
    ): GeneratedExamCheatSheet {
      return generateExamCheatSheet(db, resolvedDataRoot, examId, options);
    },
  };
}
