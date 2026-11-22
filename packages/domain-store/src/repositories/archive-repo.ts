import type {
  AllowedAids,
  CourseArchetype,
  ExamKind,
  ExamStatus,
  LectureStatus,
  MasteryState,
  QuartileStatus,
  SessionMode,
  SessionStage,
  SessionStatus,
} from '@aristotle/shared';
import type { AristotleDb } from '../db.js';

export const ARCHIVE_SEARCH_ENTITY_TYPES = [
  'course',
  'lecture',
  'concept',
  'aha',
  'exam',
  'session',
] as const;

export type ArchiveSearchEntityType = (typeof ARCHIVE_SEARCH_ENTITY_TYPES)[number];

export interface ArchiveQuartileCourseSummary {
  id: string;
  code: string;
  name: string;
  ects: number;
  archived: boolean;
  conceptCount: number;
  verifiedConceptCount: number;
}

export interface ArchiveQuartileSummary {
  quartileId: string;
  academicYearId: string;
  academicYearLabel: string;
  number: number;
  status: QuartileStatus;
  startDate: string;
  endDate: string;
  examStartDate: string;
  examEndDate: string;
  courseCount: number;
  conceptCount: number;
  verifiedConceptCount: number;
  ahaCount: number;
  examCount: number;
  sessionCount: number;
  totalActiveMinutes: number;
  courses: ArchiveQuartileCourseSummary[];
}

export interface ArchiveSearchOptions {
  query?: string;
  quartileId?: string;
  academicYearId?: string;
  courseId?: string;
  archivedOnly?: boolean;
  types?: ArchiveSearchEntityType[];
  limit?: number;
}

export interface ArchiveSearchHit {
  type: ArchiveSearchEntityType;
  id: string;
  title: string;
  snippet: string;
  quartileId: string;
  quartileNumber: number;
  academicYearId: string;
  academicYearLabel: string;
  quartileStatus: QuartileStatus;
  courseId: string;
  courseCode: string;
  courseName: string;
  archived: boolean;
  meta: Record<string, unknown>;
  createdAt: string;
}

export interface ArchiveSearchResult {
  query: string;
  totalCount: number;
  hits: ArchiveSearchHit[];
}

export interface ArchiveRepo {
  listQuartileSummaries(): ArchiveQuartileSummary[];
  searchArchive(options?: ArchiveSearchOptions): ArchiveSearchResult;
}

interface QuartileSummaryDbRow {
  quartile_id: string;
  academic_year_id: string;
  academic_year_label: string;
  number: number;
  status: QuartileStatus;
  start_date: string;
  end_date: string;
  exam_start_date: string;
  exam_end_date: string;
  aha_count: number;
  exam_count: number;
  session_count: number;
  time_log_sec: number;
  unlogged_session_sec: number;
}

interface QuartileCourseDbRow {
  id: string;
  quartile_id: string;
  code: string;
  name: string;
  ects: number;
  archived: number;
  concept_count: number;
  verified_concept_count: number;
}

interface SharedContextRow {
  quartile_id: string;
  quartile_number: number;
  academic_year_id: string;
  academic_year_label: string;
  quartile_status: QuartileStatus;
  course_id: string;
  course_code: string;
  course_name: string;
  archived: number;
}

interface CourseSearchRow extends SharedContextRow {
  archetype: CourseArchetype;
  ects: number;
  target_grade: number;
  created_at: string;
}

interface LectureSearchRow extends SharedContextRow {
  id: string;
  week_number: number;
  title: string;
  status: LectureStatus;
  scheduled_at: string | null;
  notes: string;
  created_at: string;
}

interface ConceptSearchRow extends SharedContextRow {
  id: string;
  lecture_id: string | null;
  title: string;
  summary: string;
  mastery_state: MasteryState;
  exam_yield_weight: number;
  source_filename: string | null;
  source_page_start: number | null;
  source_page_end: number | null;
  created_at: string;
}

interface AhaSearchRow extends SharedContextRow {
  id: string;
  concept_id: string | null;
  concept_title: string | null;
  student_insight: string;
  trigger_analogy: string;
  created_at: string;
}

interface ExamSearchRow extends SharedContextRow {
  id: string;
  kind: ExamKind;
  title: string;
  exam_at: string;
  duration_minutes: number;
  allowed_aids: AllowedAids;
  status: ExamStatus;
  recorded_grade: number | null;
  created_at: string;
}

interface SessionSearchRow extends SharedContextRow {
  id: string;
  mode: SessionMode;
  stage: SessionStage;
  status: SessionStatus;
  active_focus_sec: number;
  started_at: string;
  ended_at: string | null;
  summary_md: string;
  created_at: string;
}

function escapeSqlLike(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&');
}

function truncateSnippet(raw: string, maxLen = 220): string {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen - 1).trimEnd()}…`;
}

function buildBaseFilters(
  options: ArchiveSearchOptions,
  conditions: string[],
  params: Array<string | number>
): void {
  if (options.quartileId) {
    conditions.push('q.id = ?');
    params.push(options.quartileId);
  }
  if (options.academicYearId) {
    conditions.push('ay.id = ?');
    params.push(options.academicYearId);
  }
  if (options.courseId) {
    conditions.push('c.id = ?');
    params.push(options.courseId);
  }
  if (options.archivedOnly) {
    conditions.push(`(q.status = 'Archived' OR c.archived = 1)`);
  }
}

function appendTokenConditions(
  tokens: string[],
  expressions: string[],
  conditions: string[],
  params: Array<string | number>
): void {
  for (const token of tokens) {
    const pattern = `%${escapeSqlLike(token.toLowerCase())}%`;
    const orClause = expressions
      .map((expr) => `LOWER(COALESCE(${expr}, '')) LIKE ? ESCAPE '\\'`)
      .join(' OR ');
    conditions.push(`(${orClause})`);
    for (let i = 0; i < expressions.length; i++) {
      params.push(pattern);
    }
  }
}

export function createArchiveRepo(db: AristotleDb): ArchiveRepo {
  function listQuartileSummaries(): ArchiveQuartileSummary[] {
    const quartileRows = db.raw
      .prepare(
        `SELECT
           q.id AS quartile_id,
           q.academic_year_id AS academic_year_id,
           ay.label AS academic_year_label,
           q.number AS number,
           q.status AS status,
           q.start_date AS start_date,
           q.end_date AS end_date,
           q.exam_start_date AS exam_start_date,
           q.exam_end_date AS exam_end_date,
           (
             SELECT COUNT(*) FROM aha_entries a
             INNER JOIN courses c2 ON c2.id = a.course_id
             WHERE c2.quartile_id = q.id
           ) AS aha_count,
           (
             SELECT COUNT(*) FROM exams e
             INNER JOIN courses c2 ON c2.id = e.course_id
             WHERE c2.quartile_id = q.id
           ) AS exam_count,
           (
             SELECT COUNT(*) FROM study_sessions s
             INNER JOIN courses c2 ON c2.id = s.course_id
             WHERE c2.quartile_id = q.id
           ) AS session_count,
           (
             SELECT COALESCE(SUM(t.active_sec), 0) FROM time_log_slices t
             INNER JOIN courses c2 ON c2.id = t.course_id
             WHERE c2.quartile_id = q.id
           ) AS time_log_sec,
           (
             SELECT COALESCE(SUM(s.active_focus_sec), 0) FROM study_sessions s
             INNER JOIN courses c2 ON c2.id = s.course_id
             WHERE c2.quartile_id = q.id
               AND NOT EXISTS (
                 SELECT 1 FROM time_log_slices t2 WHERE t2.session_id = s.id
               )
           ) AS unlogged_session_sec
         FROM quartiles q
         INNER JOIN academic_years ay ON ay.id = q.academic_year_id
         ORDER BY ay.label DESC, q.number ASC, q.created_at ASC`
      )
      .all() as unknown as QuartileSummaryDbRow[];

    const courseRows = db.raw
      .prepare(
        `SELECT
           c.id,
           c.quartile_id,
           c.code,
           c.name,
           c.ects,
           c.archived,
           (SELECT COUNT(*) FROM concept_nodes cn WHERE cn.course_id = c.id) AS concept_count,
           (
             SELECT COUNT(*) FROM concept_nodes cn
             WHERE cn.course_id = c.id AND cn.mastery_state IN ('Solid', 'ExamReady')
           ) AS verified_concept_count
         FROM courses c
         ORDER BY c.code ASC, c.created_at ASC`
      )
      .all() as unknown as QuartileCourseDbRow[];

    const coursesByQuartile = new Map<string, ArchiveQuartileCourseSummary[]>();
    for (const row of courseRows) {
      const list = coursesByQuartile.get(row.quartile_id) ?? [];
      list.push({
        id: row.id,
        code: row.code,
        name: row.name,
        ects: row.ects,
        archived: row.archived === 1,
        conceptCount: Number(row.concept_count),
        verifiedConceptCount: Number(row.verified_concept_count),
      });
      coursesByQuartile.set(row.quartile_id, list);
    }

    return quartileRows.map((row) => {
      const courses = coursesByQuartile.get(row.quartile_id) ?? [];
      const conceptCount = courses.reduce((sum, c) => sum + c.conceptCount, 0);
      const verifiedConceptCount = courses.reduce((sum, c) => sum + c.verifiedConceptCount, 0);
      const totalActiveSec = Number(row.time_log_sec) + Number(row.unlogged_session_sec);

      return {
        quartileId: row.quartile_id,
        academicYearId: row.academic_year_id,
        academicYearLabel: row.academic_year_label,
        number: row.number,
        status: row.status,
        startDate: row.start_date,
        endDate: row.end_date,
        examStartDate: row.exam_start_date,
        examEndDate: row.exam_end_date,
        courseCount: courses.length,
        conceptCount,
        verifiedConceptCount,
        ahaCount: Number(row.aha_count),
        examCount: Number(row.exam_count),
        sessionCount: Number(row.session_count),
        totalActiveMinutes: Math.round(totalActiveSec / 60),
        courses,
      };
    });
  }

  function searchArchive(options: ArchiveSearchOptions = {}): ArchiveSearchResult {
    const trimmedQuery = (options.query ?? '').trim();
    const tokens =
      trimmedQuery.length > 0
        ? Array.from(new Set(trimmedQuery.toLowerCase().split(/\s+/).filter(Boolean))).slice(0, 20)
        : [];
    const requestedTypes =
      options.types && options.types.length > 0
        ? Array.from(new Set(options.types))
        : [...ARCHIVE_SEARCH_ENTITY_TYPES];
    const rawLimit =
      typeof options.limit === 'number' && Number.isFinite(options.limit) ? options.limit : 50;
    const limit = Math.max(1, Math.min(200, Math.floor(rawLimit)));

    const hits: ArchiveSearchHit[] = [];

    const toBaseHit = (row: SharedContextRow) => ({
      quartileId: row.quartile_id,
      quartileNumber: row.quartile_number,
      academicYearId: row.academic_year_id,
      academicYearLabel: row.academic_year_label,
      quartileStatus: row.quartile_status,
      courseId: row.course_id,
      courseCode: row.course_code,
      courseName: row.course_name,
      archived: row.archived === 1,
    });

    if (requestedTypes.includes('course')) {
      const conditions: string[] = [];
      const params: Array<string | number> = [];
      buildBaseFilters(options, conditions, params);
      appendTokenConditions(
        tokens,
        ['c.code', 'c.name', 'c.archetype', 'ay.label'],
        conditions,
        params
      );
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = db.raw
        .prepare(
          `SELECT
             q.id AS quartile_id, q.number AS quartile_number,
             ay.id AS academic_year_id, ay.label AS academic_year_label,
             q.status AS quartile_status,
             c.id AS course_id, c.code AS course_code, c.name AS course_name,
             c.archived AS archived, c.archetype, c.ects, c.target_grade, c.created_at
           FROM courses c
           INNER JOIN quartiles q ON q.id = c.quartile_id
           INNER JOIN academic_years ay ON ay.id = q.academic_year_id
           ${whereClause}`
        )
        .all(...params) as unknown as CourseSearchRow[];

      for (const row of rows) {
        hits.push({
          ...toBaseHit(row),
          type: 'course',
          id: row.course_id,
          title: `${row.course_code} — ${row.course_name}`,
          snippet: `${row.archetype} · ${row.ects} ECTS · Target ${row.target_grade}`,
          meta: {
            archetype: row.archetype,
            ects: row.ects,
            targetGrade: row.target_grade,
          },
          createdAt: row.created_at,
        });
      }
    }

    if (requestedTypes.includes('lecture')) {
      const conditions: string[] = [];
      const params: Array<string | number> = [];
      buildBaseFilters(options, conditions, params);
      appendTokenConditions(tokens, ['l.title', 'l.notes', 'c.code', 'c.name'], conditions, params);
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = db.raw
        .prepare(
          `SELECT
             l.id, l.week_number, l.title, l.status, l.scheduled_at, l.notes, l.created_at,
             q.id AS quartile_id, q.number AS quartile_number,
             ay.id AS academic_year_id, ay.label AS academic_year_label,
             q.status AS quartile_status,
             c.id AS course_id, c.code AS course_code, c.name AS course_name,
             c.archived AS archived
           FROM lectures l
           INNER JOIN courses c ON c.id = l.course_id
           INNER JOIN quartiles q ON q.id = c.quartile_id
           INNER JOIN academic_years ay ON ay.id = q.academic_year_id
           ${whereClause}`
        )
        .all(...params) as unknown as LectureSearchRow[];

      for (const row of rows) {
        hits.push({
          ...toBaseHit(row),
          type: 'lecture',
          id: row.id,
          title: row.title,
          snippet: truncateSnippet(row.notes || `Week ${row.week_number} · ${row.status}`),
          meta: {
            weekNumber: row.week_number,
            status: row.status,
            scheduledAt: row.scheduled_at,
          },
          createdAt: row.created_at,
        });
      }
    }

    if (requestedTypes.includes('concept')) {
      const conditions: string[] = [];
      const params: Array<string | number> = [];
      buildBaseFilters(options, conditions, params);
      appendTokenConditions(
        tokens,
        ['cn.title', 'cn.summary', 'ma.original_filename', 'c.code', 'c.name'],
        conditions,
        params
      );
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = db.raw
        .prepare(
          `SELECT
             cn.id, cn.lecture_id, cn.title, cn.summary, cn.mastery_state,
             cn.exam_yield_weight, cn.source_page_start, cn.source_page_end, cn.created_at,
             ma.original_filename AS source_filename,
             q.id AS quartile_id, q.number AS quartile_number,
             ay.id AS academic_year_id, ay.label AS academic_year_label,
             q.status AS quartile_status,
             c.id AS course_id, c.code AS course_code, c.name AS course_name,
             c.archived AS archived
           FROM concept_nodes cn
           INNER JOIN courses c ON c.id = cn.course_id
           INNER JOIN quartiles q ON q.id = c.quartile_id
           INNER JOIN academic_years ay ON ay.id = q.academic_year_id
           LEFT JOIN material_assets ma ON ma.id = cn.source_asset_id
           ${whereClause}`
        )
        .all(...params) as unknown as ConceptSearchRow[];

      for (const row of rows) {
        hits.push({
          ...toBaseHit(row),
          type: 'concept',
          id: row.id,
          title: row.title,
          snippet: truncateSnippet(row.summary || `${row.mastery_state} concept in ${row.course_code}`),
          meta: {
            masteryState: row.mastery_state,
            examYieldWeight: row.exam_yield_weight,
            lectureId: row.lecture_id,
            sourceFilename: row.source_filename,
            sourcePageStart: row.source_page_start,
            sourcePageEnd: row.source_page_end,
          },
          createdAt: row.created_at,
        });
      }
    }

    if (requestedTypes.includes('aha')) {
      const conditions: string[] = [];
      const params: Array<string | number> = [];
      buildBaseFilters(options, conditions, params);
      appendTokenConditions(
        tokens,
        ['a.student_insight', 'a.trigger_analogy', 'cn.title', 'c.code', 'c.name'],
        conditions,
        params
      );
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = db.raw
        .prepare(
          `SELECT
             a.id, a.concept_id, cn.title AS concept_title,
             a.student_insight, a.trigger_analogy, a.created_at,
             q.id AS quartile_id, q.number AS quartile_number,
             ay.id AS academic_year_id, ay.label AS academic_year_label,
             q.status AS quartile_status,
             c.id AS course_id, c.code AS course_code, c.name AS course_name,
             c.archived AS archived
           FROM aha_entries a
           INNER JOIN courses c ON c.id = a.course_id
           INNER JOIN quartiles q ON q.id = c.quartile_id
           INNER JOIN academic_years ay ON ay.id = q.academic_year_id
           LEFT JOIN concept_nodes cn ON cn.id = a.concept_id
           ${whereClause}`
        )
        .all(...params) as unknown as AhaSearchRow[];

      for (const row of rows) {
        hits.push({
          ...toBaseHit(row),
          type: 'aha',
          id: row.id,
          title: row.concept_title ? `Aha! — ${row.concept_title}` : `Aha! — ${row.course_code}`,
          snippet: truncateSnippet(`${row.student_insight} (Analogy: ${row.trigger_analogy})`),
          meta: {
            conceptId: row.concept_id,
            conceptTitle: row.concept_title,
            studentInsight: row.student_insight,
            triggerAnalogy: row.trigger_analogy,
          },
          createdAt: row.created_at,
        });
      }
    }

    if (requestedTypes.includes('exam')) {
      const conditions: string[] = [];
      const params: Array<string | number> = [];
      buildBaseFilters(options, conditions, params);
      appendTokenConditions(
        tokens,
        ['e.title', 'e.kind', 'e.allowed_aids', 'c.code', 'c.name'],
        conditions,
        params
      );
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = db.raw
        .prepare(
          `SELECT
             e.id, e.kind, e.title, e.exam_at, e.duration_minutes,
             e.allowed_aids, e.status, e.recorded_grade, e.created_at,
             q.id AS quartile_id, q.number AS quartile_number,
             ay.id AS academic_year_id, ay.label AS academic_year_label,
             q.status AS quartile_status,
             c.id AS course_id, c.code AS course_code, c.name AS course_name,
             c.archived AS archived
           FROM exams e
           INNER JOIN courses c ON c.id = e.course_id
           INNER JOIN quartiles q ON q.id = c.quartile_id
           INNER JOIN academic_years ay ON ay.id = q.academic_year_id
           ${whereClause}`
        )
        .all(...params) as unknown as ExamSearchRow[];

      for (const row of rows) {
        hits.push({
          ...toBaseHit(row),
          type: 'exam',
          id: row.id,
          title: row.title,
          snippet: `${row.kind} · ${row.allowed_aids} · ${row.duration_minutes} min · ${row.status}`,
          meta: {
            kind: row.kind,
            examAt: row.exam_at,
            allowedAids: row.allowed_aids,
            status: row.status,
            durationMinutes: row.duration_minutes,
            recordedGrade: row.recorded_grade,
          },
          createdAt: row.created_at,
        });
      }
    }

    if (requestedTypes.includes('session')) {
      const conditions: string[] = [];
      const params: Array<string | number> = [];
      buildBaseFilters(options, conditions, params);
      appendTokenConditions(
        tokens,
        ['s.summary_md', 's.mode', 's.stage', 'c.code', 'c.name'],
        conditions,
        params
      );
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = db.raw
        .prepare(
          `SELECT
             s.id, s.mode, s.stage, s.status, s.active_focus_sec,
             s.started_at, s.ended_at, s.summary_md, s.created_at,
             q.id AS quartile_id, q.number AS quartile_number,
             ay.id AS academic_year_id, ay.label AS academic_year_label,
             q.status AS quartile_status,
             c.id AS course_id, c.code AS course_code, c.name AS course_name,
             c.archived AS archived
           FROM study_sessions s
           INNER JOIN courses c ON c.id = s.course_id
           INNER JOIN quartiles q ON q.id = c.quartile_id
           INNER JOIN academic_years ay ON ay.id = q.academic_year_id
           ${whereClause}`
        )
        .all(...params) as unknown as SessionSearchRow[];

      for (const row of rows) {
        const focusMin = Math.round(row.active_focus_sec / 60);
        hits.push({
          ...toBaseHit(row),
          type: 'session',
          id: row.id,
          title: `${row.course_code} ${row.mode} Session`,
          snippet: truncateSnippet(row.summary_md || `${row.status} · ${focusMin} min focused`),
          meta: {
            mode: row.mode,
            stage: row.stage,
            status: row.status,
            activeFocusSec: row.active_focus_sec,
            startedAt: row.started_at,
            endedAt: row.ended_at,
          },
          createdAt: row.created_at,
        });
      }
    }

    hits.sort((a, b) => {
      const dateCmp = b.createdAt.localeCompare(a.createdAt);
      if (dateCmp !== 0) return dateCmp;
      const typeCmp = a.type.localeCompare(b.type);
      if (typeCmp !== 0) return typeCmp;
      const titleCmp = a.title.localeCompare(b.title);
      if (titleCmp !== 0) return titleCmp;
      return a.id.localeCompare(b.id);
    });

    return {
      query: trimmedQuery,
      totalCount: hits.length,
      hits: hits.slice(0, limit),
    };
  }

  return {
    listQuartileSummaries,
    searchArchive,
  };
}
