import type {
  AllowedAids,
  AssetKind,
  AssignmentPlatform,
  AssignmentStatus,
  CodeLanguage,
  CourseArchetype,
  DblStatus,
  ErrorRootCause,
  ExamAttemptMode,
  ExamAttemptProvenance,
  ExamAttemptStatus,
  ExamFormatTag,
  ExamKind,
  ExamStatus,
  GradingRules,
  HintTier,
  LectureStatus,
  QuartileStatus,
  SyntheticExamDifficulty,
  TextIndexStatus,
} from '@aristotle/shared';
import type { AristotleDb } from '../db.js';
import { newId, nowIso } from '../ids.js';
import { mapConceptRow, type ConceptNode, type ConceptRow } from './concept-repo.js';

export interface AcademicYear {
  id: string;
  label: string;
  createdAt: string;
}

export interface Quartile {
  id: string;
  academicYearId: string;
  number: number;
  startDate: string;
  endDate: string;
  examStartDate: string;
  examEndDate: string;
  resitStartDate: string | null;
  resitEndDate: string | null;
  status: QuartileStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CreateQuartileInput {
  academicYearId: string;
  number: number;
  startDate: string;
  endDate: string;
  examStartDate: string;
  examEndDate: string;
  resitStartDate?: string | null;
  resitEndDate?: string | null;
  status?: QuartileStatus;
}

export interface UpdateQuartilePatch {
  number?: number;
  startDate?: string;
  endDate?: string;
  examStartDate?: string;
  examEndDate?: string;
  resitStartDate?: string | null;
  resitEndDate?: string | null;
  status?: QuartileStatus;
}

export interface Course {
  id: string;
  quartileId: string;
  code: string;
  name: string;
  ects: number;
  archetype: CourseArchetype;
  colorHex: string;
  targetGrade: number;
  gradingRules: GradingRules;
  defaultCodeLanguage: CodeLanguage;
  notificationsMuted: boolean;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCourseInput {
  quartileId: string;
  code: string;
  name: string;
  ects?: number;
  archetype: CourseArchetype;
  colorHex?: string;
  targetGrade?: number;
  gradingRules?: GradingRules;
  defaultCodeLanguage?: CodeLanguage;
  notificationsMuted?: boolean;
  archived?: boolean;
}

export interface UpdateCoursePatch {
  quartileId?: string;
  code?: string;
  name?: string;
  ects?: number;
  archetype?: CourseArchetype;
  colorHex?: string;
  targetGrade?: number;
  gradingRules?: GradingRules;
  defaultCodeLanguage?: CodeLanguage;
  notificationsMuted?: boolean;
  archived?: boolean;
}

export interface CourseListFilters {
  quartileId?: string;
  includeArchived?: boolean;
}

export interface Lecture {
  id: string;
  courseId: string;
  weekNumber: number;
  scheduledAt: string | null;
  title: string;
  status: LectureStatus;
  slideStartPage: number | null;
  slideEndPage: number | null;
  notes: string;
  externalUid: string | null;
  manualOverride: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateLectureInput {
  courseId: string;
  weekNumber: number;
  title: string;
  scheduledAt?: string | null;
  status?: LectureStatus;
  slideStartPage?: number | null;
  slideEndPage?: number | null;
  notes?: string;
  externalUid?: string | null;
  manualOverride?: boolean;
}

export interface UpdateLecturePatch {
  weekNumber?: number;
  scheduledAt?: string | null;
  title?: string;
  status?: LectureStatus;
  slideStartPage?: number | null;
  slideEndPage?: number | null;
  notes?: string;
  externalUid?: string | null;
  manualOverride?: boolean;
}

export interface MaterialOutlineItem {
  pageNumber: number;
  title: string;
  excerpt?: string;
}

export interface MaterialAsset {
  id: string;
  courseId: string;
  lectureId: string | null;
  examId: string | null;
  kind: AssetKind;
  originalFilename: string;
  vaultRelPath: string;
  mimeType: string;
  byteSize: number;
  pageCount: number;
  sha256: string;
  outline: MaterialOutlineItem[];
  textIndexStatus: TextIndexStatus;
  createdAt: string;
}

export interface CreateMaterialAssetInput {
  id?: string;
  courseId: string;
  lectureId?: string | null;
  examId?: string | null;
  kind: AssetKind;
  originalFilename: string;
  vaultRelPath: string;
  mimeType: string;
  byteSize: number;
  pageCount?: number;
  sha256: string;
  outline?: MaterialOutlineItem[];
  textIndexStatus?: TextIndexStatus;
}

export interface UpdateMaterialAssetPatch {
  lectureId?: string | null;
  examId?: string | null;
  pageCount?: number;
  outline?: MaterialOutlineItem[];
  textIndexStatus?: TextIndexStatus;
}

export interface MaterialAssetFilters {
  courseId?: string;
  lectureId?: string;
  examId?: string;
  kind?: AssetKind;
}

export interface MaterialPage {
  id: string;
  assetId: string;
  pageNumber: number;
  heading: string;
  extractedText: string;
}

export interface SaveMaterialPageInput {
  pageNumber: number;
  heading?: string;
  extractedText: string;
}

export interface Assignment {
  id: string;
  courseId: string;
  title: string;
  dueAt: string | null;
  weightPct: number;
  platform: AssignmentPlatform;
  status: AssignmentStatus;
  hintTiers: Record<string, HintTier>;
  notes: string;
  externalUid: string | null;
  manualOverride: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAssignmentInput {
  courseId: string;
  title: string;
  dueAt?: string | null;
  weightPct?: number;
  platform?: AssignmentPlatform;
  status?: AssignmentStatus;
  hintTiers?: Record<string, HintTier>;
  notes?: string;
  externalUid?: string | null;
  manualOverride?: boolean;
}

export interface UpdateAssignmentPatch {
  title?: string;
  dueAt?: string | null;
  weightPct?: number;
  platform?: AssignmentPlatform;
  status?: AssignmentStatus;
  hintTiers?: Record<string, HintTier>;
  notes?: string;
  externalUid?: string | null;
  manualOverride?: boolean;
}

export interface ExamBlueprint {
  sections: Array<Record<string, unknown>>;
  pointTotal: number;
  notes: string;
}

export interface Exam {
  id: string;
  courseId: string;
  kind: ExamKind;
  title: string;
  examAt: string;
  durationMinutes: number;
  allowedAids: AllowedAids;
  formatTags: ExamFormatTag[];
  passThreshold: number | null;
  rampUpLeadDays: number;
  formulaSheetAssetId: string | null;
  blueprint: ExamBlueprint;
  status: ExamStatus;
  recordedGrade: number | null;
  externalUid: string | null;
  manualOverride: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateExamInput {
  courseId: string;
  kind: ExamKind;
  title: string;
  examAt: string;
  durationMinutes?: number;
  allowedAids?: AllowedAids;
  formatTags?: ExamFormatTag[];
  passThreshold?: number | null;
  rampUpLeadDays?: number;
  formulaSheetAssetId?: string | null;
  blueprint?: ExamBlueprint;
  status?: ExamStatus;
  recordedGrade?: number | null;
  externalUid?: string | null;
  manualOverride?: boolean;
}

export interface UpdateExamPatch {
  kind?: ExamKind;
  title?: string;
  examAt?: string;
  durationMinutes?: number;
  allowedAids?: AllowedAids;
  formatTags?: ExamFormatTag[];
  passThreshold?: number | null;
  rampUpLeadDays?: number;
  formulaSheetAssetId?: string | null;
  blueprint?: ExamBlueprint;
  status?: ExamStatus;
  recordedGrade?: number | null;
  externalUid?: string | null;
  manualOverride?: boolean;
}

export interface ExamQuestionMapping {
  id: string;
  examId: string;
  sourceAssetId: string | null;
  questionRef: string;
  conceptId: string;
  points: number;
  questionFormat: string;
  notes: string;
  createdAt: string;
}

export interface UpsertExamQuestionMappingInput {
  id?: string;
  sourceAssetId?: string | null;
  questionRef: string;
  conceptId: string;
  points?: number;
  questionFormat?: string;
  notes?: string;
}

export interface SyntheticExamPaper {
  id: string;
  examId: string;
  title: string;
  provenance: 'Synthetic';
  sourceLectureIds: string[];
  difficulty: SyntheticExamDifficulty;
  durationMinutes: number;
  paper: Record<string, unknown>;
  createdAt: string;
}

export interface CreateSyntheticExamPaperInput {
  examId: string;
  title: string;
  sourceLectureIds?: string[];
  difficulty?: SyntheticExamDifficulty;
  durationMinutes: number;
  paper: Record<string, unknown>;
}

export interface ExamAttemptErrorTag {
  questionRef: string;
  conceptId?: string;
  rootCause: ErrorRootCause;
  note: string;
}

export interface ExamAttempt {
  id: string;
  examId: string;
  sessionId: string | null;
  provenance: ExamAttemptProvenance;
  sourceAssetId: string | null;
  syntheticPaperId: string | null;
  mode: ExamAttemptMode;
  status: ExamAttemptStatus;
  startedAt: string;
  submittedAt: string | null;
  durationLimitSec: number;
  timeSpentSec: number;
  answers: Record<string, unknown>;
  scoreObtained: number | null;
  scoreMax: number | null;
  gradedItems: Array<Record<string, unknown>>;
  errorTags: ExamAttemptErrorTag[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateExamAttemptInput {
  examId: string;
  sessionId?: string | null;
  provenance: ExamAttemptProvenance;
  sourceAssetId?: string | null;
  syntheticPaperId?: string | null;
  mode: ExamAttemptMode;
  status?: ExamAttemptStatus;
  startedAt?: string;
  durationLimitSec: number;
  answers?: Record<string, unknown>;
}

export interface UpdateExamAttemptPatch {
  sessionId?: string | null;
  status?: ExamAttemptStatus;
  submittedAt?: string | null;
  timeSpentSec?: number;
  answers?: Record<string, unknown>;
  scoreObtained?: number | null;
  scoreMax?: number | null;
  gradedItems?: Array<Record<string, unknown>>;
  errorTags?: ExamAttemptErrorTag[];
}

export interface DblMilestone {
  id: string;
  courseId: string;
  title: string;
  dueAt: string | null;
  ownedDeliverables: string[];
  teamBlockers: string[];
  status: DblStatus;
  meetingPrepNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateDblMilestoneInput {
  courseId: string;
  title: string;
  dueAt?: string | null;
  ownedDeliverables?: string[];
  teamBlockers?: string[];
  status?: DblStatus;
  meetingPrepNotes?: string;
}

export interface UpdateDblMilestonePatch {
  title?: string;
  dueAt?: string | null;
  ownedDeliverables?: string[];
  teamBlockers?: string[];
  status?: DblStatus;
  meetingPrepNotes?: string;
}

interface AcademicYearRow {
  id: string;
  label: string;
  created_at: string;
}

interface QuartileRow {
  id: string;
  academic_year_id: string;
  number: number;
  start_date: string;
  end_date: string;
  exam_start_date: string;
  exam_end_date: string;
  resit_start_date: string | null;
  resit_end_date: string | null;
  status: QuartileStatus;
  created_at: string;
  updated_at: string;
}

interface CourseRow {
  id: string;
  quartile_id: string;
  code: string;
  name: string;
  ects: number;
  archetype: CourseArchetype;
  color_hex: string;
  target_grade: number;
  grading_rules_json: string;
  default_code_language: CodeLanguage;
  notifications_muted: number;
  archived: number;
  created_at: string;
  updated_at: string;
}

interface LectureRow {
  id: string;
  course_id: string;
  week_number: number;
  scheduled_at: string | null;
  title: string;
  status: LectureStatus;
  slide_start_page: number | null;
  slide_end_page: number | null;
  notes: string;
  external_uid: string | null;
  manual_override: number;
  created_at: string;
  updated_at: string;
}

interface MaterialAssetRow {
  id: string;
  course_id: string;
  lecture_id: string | null;
  exam_id: string | null;
  kind: AssetKind;
  original_filename: string;
  vault_rel_path: string;
  mime_type: string;
  byte_size: number;
  page_count: number;
  sha256: string;
  outline_json: string;
  text_index_status: TextIndexStatus;
  created_at: string;
}

interface MaterialPageRow {
  id: string;
  asset_id: string;
  page_number: number;
  heading: string;
  extracted_text: string;
}

interface AssignmentRow {
  id: string;
  course_id: string;
  title: string;
  due_at: string | null;
  weight_pct: number;
  platform: AssignmentPlatform;
  status: AssignmentStatus;
  hint_tiers_json: string;
  notes: string;
  external_uid: string | null;
  manual_override: number;
  created_at: string;
  updated_at: string;
}

interface ExamRow {
  id: string;
  course_id: string;
  kind: ExamKind;
  title: string;
  exam_at: string;
  duration_minutes: number;
  allowed_aids: AllowedAids;
  format_tags_json: string;
  pass_threshold: number | null;
  ramp_up_lead_days: number;
  formula_sheet_asset_id: string | null;
  blueprint_json: string;
  status: ExamStatus;
  recorded_grade: number | null;
  external_uid: string | null;
  manual_override: number;
  created_at: string;
  updated_at: string;
}

interface ExamQuestionMappingRow {
  id: string;
  exam_id: string;
  source_asset_id: string | null;
  question_ref: string;
  concept_id: string;
  points: number;
  question_format: string;
  notes: string;
  created_at: string;
}

interface SyntheticExamPaperRow {
  id: string;
  exam_id: string;
  title: string;
  provenance: 'Synthetic';
  source_lecture_ids_json: string;
  difficulty: SyntheticExamDifficulty;
  duration_minutes: number;
  paper_json: string;
  created_at: string;
}

interface ExamAttemptRow {
  id: string;
  exam_id: string;
  session_id: string | null;
  provenance: ExamAttemptProvenance;
  source_asset_id: string | null;
  synthetic_paper_id: string | null;
  mode: ExamAttemptMode;
  status: ExamAttemptStatus;
  started_at: string;
  submitted_at: string | null;
  duration_limit_sec: number;
  time_spent_sec: number;
  answers_json: string;
  score_obtained: number | null;
  score_max: number | null;
  graded_items_json: string;
  error_tags_json: string;
  created_at: string;
  updated_at: string;
}

interface DblMilestoneRow {
  id: string;
  course_id: string;
  title: string;
  due_at: string | null;
  owned_deliverables_json: string;
  team_blockers_json: string;
  status: DblStatus;
  meeting_prep_notes: string;
  created_at: string;
  updated_at: string;
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const DEFAULT_GRADING_RULES: GradingRules = {
  components: [],
  passThresholds: [],
};

const DEFAULT_EXAM_BLUEPRINT: ExamBlueprint = {
  sections: [],
  pointTotal: 100,
  notes: '',
};

export function defaultRampUpLeadDays(kind: ExamKind): number {
  switch (kind) {
    case 'Midterm':
      return 7;
    case 'Final':
      return 14;
    case 'Resit':
      return 10;
    case 'Quiz':
      return 3;
  }
}

function mapAcademicYear(row: AcademicYearRow): AcademicYear {
  return {
    id: row.id,
    label: row.label,
    createdAt: row.created_at,
  };
}

function mapQuartile(row: QuartileRow): Quartile {
  return {
    id: row.id,
    academicYearId: row.academic_year_id,
    number: row.number,
    startDate: row.start_date,
    endDate: row.end_date,
    examStartDate: row.exam_start_date,
    examEndDate: row.exam_end_date,
    resitStartDate: row.resit_start_date,
    resitEndDate: row.resit_end_date,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapCourse(row: CourseRow): Course {
  return {
    id: row.id,
    quartileId: row.quartile_id,
    code: row.code,
    name: row.name,
    ects: row.ects,
    archetype: row.archetype,
    colorHex: row.color_hex,
    targetGrade: row.target_grade,
    gradingRules: parseJson<GradingRules>(row.grading_rules_json, DEFAULT_GRADING_RULES),
    defaultCodeLanguage: row.default_code_language,
    notificationsMuted: row.notifications_muted === 1,
    archived: row.archived === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapLecture(row: LectureRow): Lecture {
  return {
    id: row.id,
    courseId: row.course_id,
    weekNumber: row.week_number,
    scheduledAt: row.scheduled_at,
    title: row.title,
    status: row.status,
    slideStartPage: row.slide_start_page,
    slideEndPage: row.slide_end_page,
    notes: row.notes,
    externalUid: row.external_uid,
    manualOverride: row.manual_override === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapMaterialAsset(row: MaterialAssetRow): MaterialAsset {
  return {
    id: row.id,
    courseId: row.course_id,
    lectureId: row.lecture_id,
    examId: row.exam_id,
    kind: row.kind,
    originalFilename: row.original_filename,
    vaultRelPath: row.vault_rel_path,
    mimeType: row.mime_type,
    byteSize: row.byte_size,
    pageCount: row.page_count,
    sha256: row.sha256,
    outline: parseJson<MaterialOutlineItem[]>(row.outline_json, []),
    textIndexStatus: row.text_index_status,
    createdAt: row.created_at,
  };
}

function mapMaterialPage(row: MaterialPageRow): MaterialPage {
  return {
    id: row.id,
    assetId: row.asset_id,
    pageNumber: row.page_number,
    heading: row.heading,
    extractedText: row.extracted_text,
  };
}

function mapAssignment(row: AssignmentRow): Assignment {
  return {
    id: row.id,
    courseId: row.course_id,
    title: row.title,
    dueAt: row.due_at,
    weightPct: row.weight_pct,
    platform: row.platform,
    status: row.status,
    hintTiers: parseJson<Record<string, HintTier>>(row.hint_tiers_json, {}),
    notes: row.notes,
    externalUid: row.external_uid,
    manualOverride: row.manual_override === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapExam(row: ExamRow): Exam {
  return {
    id: row.id,
    courseId: row.course_id,
    kind: row.kind,
    title: row.title,
    examAt: row.exam_at,
    durationMinutes: row.duration_minutes,
    allowedAids: row.allowed_aids,
    formatTags: parseJson<ExamFormatTag[]>(row.format_tags_json, []),
    passThreshold: row.pass_threshold,
    rampUpLeadDays: row.ramp_up_lead_days,
    formulaSheetAssetId: row.formula_sheet_asset_id,
    blueprint: parseJson<ExamBlueprint>(row.blueprint_json, DEFAULT_EXAM_BLUEPRINT),
    status: row.status,
    recordedGrade: row.recorded_grade,
    externalUid: row.external_uid,
    manualOverride: row.manual_override === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapExamQuestionMapping(row: ExamQuestionMappingRow): ExamQuestionMapping {
  return {
    id: row.id,
    examId: row.exam_id,
    sourceAssetId: row.source_asset_id,
    questionRef: row.question_ref,
    conceptId: row.concept_id,
    points: row.points,
    questionFormat: row.question_format,
    notes: row.notes,
    createdAt: row.created_at,
  };
}

function mapSyntheticExamPaper(row: SyntheticExamPaperRow): SyntheticExamPaper {
  return {
    id: row.id,
    examId: row.exam_id,
    title: row.title,
    provenance: row.provenance,
    sourceLectureIds: parseJson<string[]>(row.source_lecture_ids_json, []),
    difficulty: row.difficulty,
    durationMinutes: row.duration_minutes,
    paper: parseJson<Record<string, unknown>>(row.paper_json, {}),
    createdAt: row.created_at,
  };
}

function mapExamAttempt(row: ExamAttemptRow): ExamAttempt {
  return {
    id: row.id,
    examId: row.exam_id,
    sessionId: row.session_id,
    provenance: row.provenance,
    sourceAssetId: row.source_asset_id,
    syntheticPaperId: row.synthetic_paper_id,
    mode: row.mode,
    status: row.status,
    startedAt: row.started_at,
    submittedAt: row.submitted_at,
    durationLimitSec: row.duration_limit_sec,
    timeSpentSec: row.time_spent_sec,
    answers: parseJson<Record<string, unknown>>(row.answers_json, {}),
    scoreObtained: row.score_obtained,
    scoreMax: row.score_max,
    gradedItems: parseJson<Array<Record<string, unknown>>>(row.graded_items_json, []),
    errorTags: parseJson<ExamAttemptErrorTag[]>(row.error_tags_json, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapDblMilestone(row: DblMilestoneRow): DblMilestone {
  return {
    id: row.id,
    courseId: row.course_id,
    title: row.title,
    dueAt: row.due_at,
    ownedDeliverables: parseJson<string[]>(row.owned_deliverables_json, []),
    teamBlockers: parseJson<string[]>(row.team_blockers_json, []),
    status: row.status,
    meetingPrepNotes: row.meeting_prep_notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface AcademicRepo {
  createAcademicYear(label: string): AcademicYear;
  getOrCreateAcademicYear(label: string): AcademicYear;
  listAcademicYears(): AcademicYear[];

  createQuartile(input: CreateQuartileInput): Quartile;
  listQuartiles(academicYearId?: string): Quartile[];
  getQuartile(id: string): Quartile | null;
  updateQuartile(id: string, patch: UpdateQuartilePatch): Quartile | null;
  archiveQuartile(id: string): Quartile | null;

  createCourse(input: CreateCourseInput): Course;
  listCourses(filters?: CourseListFilters | string): Course[];
  getCourse(id: string): Course | null;
  updateCourse(id: string, patch: UpdateCoursePatch): Course | null;
  deleteCourse(id: string): boolean;

  createLecture(input: CreateLectureInput): Lecture;
  listLectures(courseId: string): Lecture[];
  getLecture(id: string): Lecture | null;
  updateLecture(id: string, patch: UpdateLecturePatch): Lecture | null;
  deleteLecture(id: string): boolean;

  createMaterialAsset(input: CreateMaterialAssetInput): MaterialAsset;
  listMaterialAssets(filters?: MaterialAssetFilters | string): MaterialAsset[];
  getMaterialAsset(id: string): MaterialAsset | null;
  updateMaterialAsset(id: string, patch: UpdateMaterialAssetPatch): MaterialAsset | null;
  deleteMaterialAsset(id: string): boolean;
  saveMaterialPages(assetId: string, pages: SaveMaterialPageInput[]): MaterialPage[];
  getMaterialPage(assetId: string, pageNumber: number): MaterialPage | null;
  listMaterialPages(assetId: string): MaterialPage[];

  createAssignment(input: CreateAssignmentInput): Assignment;
  listAssignments(courseId?: string): Assignment[];
  getAssignment(id: string): Assignment | null;
  updateAssignment(id: string, patch: UpdateAssignmentPatch): Assignment | null;
  deleteAssignment(id: string): boolean;
  linkAssignmentConcepts(assignmentId: string, conceptIds: string[], replace?: boolean): void;
  listAssignmentConcepts(assignmentId: string): ConceptNode[];
  updateAssignmentHintTier(assignmentId: string, problemRef: string, tier: HintTier): Assignment | null;

  createExam(input: CreateExamInput): Exam;
  listExams(courseId?: string): Exam[];
  getExam(id: string): Exam | null;
  updateExam(id: string, patch: UpdateExamPatch): Exam | null;
  deleteExam(id: string): boolean;
  linkExamLectures(examId: string, lectureIds: string[], replace?: boolean): void;
  linkExamConcepts(examId: string, conceptIds: string[], replace?: boolean): void;
  listExamLectures(examId: string): Lecture[];
  listExamConcepts(examId: string): ConceptNode[];
  listExamQuestionMappings(examId: string): ExamQuestionMapping[];
  upsertExamQuestionMappings(
    examId: string,
    mappings: UpsertExamQuestionMappingInput[]
  ): ExamQuestionMapping[];
  createSyntheticExamPaper(input: CreateSyntheticExamPaperInput): SyntheticExamPaper;
  listSyntheticExamPapers(examId: string): SyntheticExamPaper[];
  getSyntheticExamPaper(id: string): SyntheticExamPaper | null;
  createExamAttempt(input: CreateExamAttemptInput): ExamAttempt;
  getExamAttempt(id: string): ExamAttempt | null;
  updateExamAttempt(id: string, patch: UpdateExamAttemptPatch): ExamAttempt | null;
  deleteExamAttempt(id: string, onlyIfUnlinked?: boolean): boolean;
  listExamAttempts(examId: string): ExamAttempt[];

  createDblMilestone(input: CreateDblMilestoneInput): DblMilestone;
  listDblMilestones(courseId?: string): DblMilestone[];
  getDblMilestone(id: string): DblMilestone | null;
  updateDblMilestone(id: string, patch: UpdateDblMilestonePatch): DblMilestone | null;
  deleteDblMilestone(id: string): boolean;
}

export function createAcademicRepo(db: AristotleDb): AcademicRepo {
  // ── Academic Years ────────────────────────────────────────────────────────
  function createAcademicYear(label: string): AcademicYear {
    const id = newId();
    const createdAt = nowIso();
    db.raw
      .prepare('INSERT INTO academic_years (id, label, created_at) VALUES (?, ?, ?)')
      .run(id, label, createdAt);
    return { id, label, createdAt };
  }

  function getOrCreateAcademicYear(label: string): AcademicYear {
    const existing = db.raw
      .prepare('SELECT id, label, created_at FROM academic_years WHERE label = ?')
      .get(label) as unknown as AcademicYearRow | undefined;
    if (existing) {
      return mapAcademicYear(existing);
    }
    return createAcademicYear(label);
  }

  function listAcademicYears(): AcademicYear[] {
    const rows = db.raw
      .prepare('SELECT id, label, created_at FROM academic_years ORDER BY label DESC, created_at DESC')
      .all() as unknown as AcademicYearRow[];
    return rows.map(mapAcademicYear);
  }

  // ── Quartiles ─────────────────────────────────────────────────────────────
  function createQuartile(input: CreateQuartileInput): Quartile {
    const id = newId();
    const now = nowIso();
    const status: QuartileStatus = input.status ?? 'Active';
    db.raw
      .prepare(
        `INSERT INTO quartiles (
          id, academic_year_id, number, start_date, end_date,
          exam_start_date, exam_end_date, resit_start_date, resit_end_date,
          status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.academicYearId,
        input.number,
        input.startDate,
        input.endDate,
        input.examStartDate,
        input.examEndDate,
        input.resitStartDate ?? null,
        input.resitEndDate ?? null,
        status,
        now,
        now
      );
    return getQuartile(id)!;
  }

  function listQuartiles(academicYearId?: string): Quartile[] {
    const rows = (
      academicYearId
        ? db.raw
            .prepare(
              'SELECT * FROM quartiles WHERE academic_year_id = ? ORDER BY start_date ASC, number ASC'
            )
            .all(academicYearId)
        : db.raw.prepare('SELECT * FROM quartiles ORDER BY start_date DESC, number ASC').all()
    ) as unknown as QuartileRow[];
    return rows.map(mapQuartile);
  }

  function getQuartile(id: string): Quartile | null {
    const row = db.raw
      .prepare('SELECT * FROM quartiles WHERE id = ?')
      .get(id) as unknown as QuartileRow | undefined;
    return row ? mapQuartile(row) : null;
  }

  function updateQuartile(id: string, patch: UpdateQuartilePatch): Quartile | null {
    return db.withTransaction(() => {
      const existing = getQuartile(id);
      if (!existing) return null;
      const now = nowIso();
      const nextStatus = patch.status ?? existing.status;
      db.raw
        .prepare(
          `UPDATE quartiles SET
            number = ?, start_date = ?, end_date = ?,
            exam_start_date = ?, exam_end_date = ?,
            resit_start_date = ?, resit_end_date = ?,
            status = ?, updated_at = ?
          WHERE id = ?`
        )
        .run(
          patch.number ?? existing.number,
          patch.startDate ?? existing.startDate,
          patch.endDate ?? existing.endDate,
          patch.examStartDate ?? existing.examStartDate,
          patch.examEndDate ?? existing.examEndDate,
          patch.resitStartDate !== undefined ? patch.resitStartDate : existing.resitStartDate,
          patch.resitEndDate !== undefined ? patch.resitEndDate : existing.resitEndDate,
          nextStatus,
          now,
          id
        );

      if (patch.status !== undefined && patch.status !== existing.status) {
        if (patch.status === 'Archived') {
          db.raw
            .prepare(`UPDATE courses SET archived = 1, updated_at = ? WHERE quartile_id = ?`)
            .run(now, id);
        } else if (existing.status === 'Archived') {
          db.raw
            .prepare(`UPDATE courses SET archived = 0, updated_at = ? WHERE quartile_id = ?`)
            .run(now, id);
        }
      }

      return getQuartile(id);
    });
  }

  function archiveQuartile(id: string): Quartile | null {
    return db.withTransaction(() => {
      const existing = getQuartile(id);
      if (!existing) return null;
      const now = nowIso();
      db.raw
        .prepare(`UPDATE quartiles SET status = 'Archived', updated_at = ? WHERE id = ?`)
        .run(now, id);
      db.raw
        .prepare(`UPDATE courses SET archived = 1, updated_at = ? WHERE quartile_id = ?`)
        .run(now, id);
      return getQuartile(id);
    });
  }

  // ── Courses ───────────────────────────────────────────────────────────────
  function createCourse(input: CreateCourseInput): Course {
    const id = newId();
    const now = nowIso();
    db.raw
      .prepare(
        `INSERT INTO courses (
          id, quartile_id, code, name, ects, archetype, color_hex,
          target_grade, grading_rules_json, default_code_language,
          notifications_muted, archived, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.quartileId,
        input.code,
        input.name,
        input.ects ?? 5.0,
        input.archetype,
        input.colorHex ?? '#38BDF8',
        input.targetGrade ?? 7.5,
        JSON.stringify(input.gradingRules ?? DEFAULT_GRADING_RULES),
        input.defaultCodeLanguage ?? 'python',
        input.notificationsMuted ? 1 : 0,
        input.archived ? 1 : 0,
        now,
        now
      );
    return getCourse(id)!;
  }

  function listCourses(filters?: CourseListFilters | string): Course[] {
    const normalized: CourseListFilters =
      typeof filters === 'string' ? { quartileId: filters } : (filters ?? {});
    const conditions: string[] = [];
    const params: Array<string | number> = [];

    if (normalized.quartileId) {
      conditions.push('quartile_id = ?');
      params.push(normalized.quartileId);
    }
    if (!normalized.includeArchived) {
      conditions.push('archived = 0');
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db.raw
      .prepare(`SELECT * FROM courses ${whereClause} ORDER BY code ASC, created_at ASC`)
      .all(...params) as unknown as CourseRow[];
    return rows.map(mapCourse);
  }

  function getCourse(id: string): Course | null {
    const row = db.raw
      .prepare('SELECT * FROM courses WHERE id = ?')
      .get(id) as unknown as CourseRow | undefined;
    return row ? mapCourse(row) : null;
  }

  function updateCourse(id: string, patch: UpdateCoursePatch): Course | null {
    const existing = getCourse(id);
    if (!existing) return null;
    const now = nowIso();
    db.raw
      .prepare(
        `UPDATE courses SET
          quartile_id = ?, code = ?, name = ?, ects = ?, archetype = ?,
          color_hex = ?, target_grade = ?, grading_rules_json = ?,
          default_code_language = ?, notifications_muted = ?, archived = ?,
          updated_at = ?
        WHERE id = ?`
      )
      .run(
        patch.quartileId ?? existing.quartileId,
        patch.code ?? existing.code,
        patch.name ?? existing.name,
        patch.ects ?? existing.ects,
        patch.archetype ?? existing.archetype,
        patch.colorHex ?? existing.colorHex,
        patch.targetGrade ?? existing.targetGrade,
        JSON.stringify(patch.gradingRules ?? existing.gradingRules),
        patch.defaultCodeLanguage ?? existing.defaultCodeLanguage,
        (patch.notificationsMuted ?? existing.notificationsMuted) ? 1 : 0,
        (patch.archived ?? existing.archived) ? 1 : 0,
        now,
        id
      );
    return getCourse(id);
  }

  function deleteCourse(id: string): boolean {
    const res = db.raw.prepare('DELETE FROM courses WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  // ── Lectures ──────────────────────────────────────────────────────────────
  function createLecture(input: CreateLectureInput): Lecture {
    const id = newId();
    const now = nowIso();
    db.raw
      .prepare(
        `INSERT INTO lectures (
          id, course_id, week_number, scheduled_at, title, status,
          slide_start_page, slide_end_page, notes, external_uid,
          manual_override, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.courseId,
        input.weekNumber,
        input.scheduledAt ?? null,
        input.title,
        input.status ?? 'Planned',
        input.slideStartPage ?? null,
        input.slideEndPage ?? null,
        input.notes ?? '',
        input.externalUid ?? null,
        input.manualOverride ? 1 : 0,
        now,
        now
      );
    return getLecture(id)!;
  }

  function listLectures(courseId: string): Lecture[] {
    const rows = db.raw
      .prepare(
        'SELECT * FROM lectures WHERE course_id = ? ORDER BY week_number ASC, scheduled_at ASC, created_at ASC'
      )
      .all(courseId) as unknown as LectureRow[];
    return rows.map(mapLecture);
  }

  function getLecture(id: string): Lecture | null {
    const row = db.raw
      .prepare('SELECT * FROM lectures WHERE id = ?')
      .get(id) as unknown as LectureRow | undefined;
    return row ? mapLecture(row) : null;
  }

  function updateLecture(id: string, patch: UpdateLecturePatch): Lecture | null {
    const existing = getLecture(id);
    if (!existing) return null;
    const now = nowIso();
    db.raw
      .prepare(
        `UPDATE lectures SET
          week_number = ?, scheduled_at = ?, title = ?, status = ?,
          slide_start_page = ?, slide_end_page = ?, notes = ?,
          external_uid = ?, manual_override = ?, updated_at = ?
        WHERE id = ?`
      )
      .run(
        patch.weekNumber ?? existing.weekNumber,
        patch.scheduledAt !== undefined ? patch.scheduledAt : existing.scheduledAt,
        patch.title ?? existing.title,
        patch.status ?? existing.status,
        patch.slideStartPage !== undefined ? patch.slideStartPage : existing.slideStartPage,
        patch.slideEndPage !== undefined ? patch.slideEndPage : existing.slideEndPage,
        patch.notes ?? existing.notes,
        patch.externalUid !== undefined ? patch.externalUid : existing.externalUid,
        (patch.manualOverride ?? existing.manualOverride) ? 1 : 0,
        now,
        id
      );
    return getLecture(id);
  }

  function deleteLecture(id: string): boolean {
    const res = db.raw.prepare('DELETE FROM lectures WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  // ── Material Assets & Pages ───────────────────────────────────────────────
  function createMaterialAsset(input: CreateMaterialAssetInput): MaterialAsset {
    const id = input.id ?? newId();
    const now = nowIso();
    db.raw
      .prepare(
        `INSERT INTO material_assets (
          id, course_id, lecture_id, exam_id, kind, original_filename,
          vault_rel_path, mime_type, byte_size, page_count, sha256,
          outline_json, text_index_status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.courseId,
        input.lectureId ?? null,
        input.examId ?? null,
        input.kind,
        input.originalFilename,
        input.vaultRelPath,
        input.mimeType,
        input.byteSize,
        input.pageCount ?? 0,
        input.sha256,
        JSON.stringify(input.outline ?? []),
        input.textIndexStatus ?? 'Pending',
        now
      );
    return getMaterialAsset(id)!;
  }

  function listMaterialAssets(filters?: MaterialAssetFilters | string): MaterialAsset[] {
    const normalized: MaterialAssetFilters =
      typeof filters === 'string' ? { courseId: filters } : (filters ?? {});
    const conditions: string[] = [];
    const params: string[] = [];

    if (normalized.courseId) {
      conditions.push('course_id = ?');
      params.push(normalized.courseId);
    }
    if (normalized.lectureId) {
      conditions.push('lecture_id = ?');
      params.push(normalized.lectureId);
    }
    if (normalized.examId) {
      conditions.push('exam_id = ?');
      params.push(normalized.examId);
    }
    if (normalized.kind) {
      conditions.push('kind = ?');
      params.push(normalized.kind);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db.raw
      .prepare(`SELECT * FROM material_assets ${whereClause} ORDER BY created_at DESC`)
      .all(...params) as unknown as MaterialAssetRow[];
    return rows.map(mapMaterialAsset);
  }

  function getMaterialAsset(id: string): MaterialAsset | null {
    const row = db.raw
      .prepare('SELECT * FROM material_assets WHERE id = ?')
      .get(id) as unknown as MaterialAssetRow | undefined;
    return row ? mapMaterialAsset(row) : null;
  }

  function updateMaterialAsset(id: string, patch: UpdateMaterialAssetPatch): MaterialAsset | null {
    const existing = getMaterialAsset(id);
    if (!existing) return null;
    db.raw
      .prepare(
        `UPDATE material_assets SET
          lecture_id = ?, exam_id = ?, page_count = ?, outline_json = ?, text_index_status = ?
        WHERE id = ?`
      )
      .run(
        patch.lectureId !== undefined ? patch.lectureId : existing.lectureId,
        patch.examId !== undefined ? patch.examId : existing.examId,
        patch.pageCount ?? existing.pageCount,
        JSON.stringify(patch.outline ?? existing.outline),
        patch.textIndexStatus ?? existing.textIndexStatus,
        id
      );
    return getMaterialAsset(id);
  }

  function deleteMaterialAsset(id: string): boolean {
    const res = db.raw.prepare('DELETE FROM material_assets WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  function saveMaterialPages(assetId: string, pages: SaveMaterialPageInput[]): MaterialPage[] {
    return db.withTransaction(() => {
      const stmt = db.raw.prepare(
        `INSERT INTO material_pages (id, asset_id, page_number, heading, extracted_text)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(asset_id, page_number) DO UPDATE SET
           heading = excluded.heading,
           extracted_text = excluded.extracted_text`
      );
      for (const p of pages) {
        stmt.run(newId(), assetId, p.pageNumber, p.heading ?? '', p.extractedText);
      }
      return listMaterialPages(assetId);
    });
  }

  function getMaterialPage(assetId: string, pageNumber: number): MaterialPage | null {
    const row = db.raw
      .prepare('SELECT * FROM material_pages WHERE asset_id = ? AND page_number = ?')
      .get(assetId, pageNumber) as unknown as MaterialPageRow | undefined;
    return row ? mapMaterialPage(row) : null;
  }

  function listMaterialPages(assetId: string): MaterialPage[] {
    const rows = db.raw
      .prepare('SELECT * FROM material_pages WHERE asset_id = ? ORDER BY page_number ASC')
      .all(assetId) as unknown as MaterialPageRow[];
    return rows.map(mapMaterialPage);
  }

  // ── Assignments ───────────────────────────────────────────────────────────
  function createAssignment(input: CreateAssignmentInput): Assignment {
    const id = newId();
    const now = nowIso();
    db.raw
      .prepare(
        `INSERT INTO assignments (
          id, course_id, title, due_at, weight_pct, platform, status,
          hint_tiers_json, notes, external_uid, manual_override, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.courseId,
        input.title,
        input.dueAt ?? null,
        input.weightPct ?? 0,
        input.platform ?? 'Canvas',
        input.status ?? 'NotStarted',
        JSON.stringify(input.hintTiers ?? {}),
        input.notes ?? '',
        input.externalUid ?? null,
        input.manualOverride ? 1 : 0,
        now,
        now
      );
    return getAssignment(id)!;
  }

  function listAssignments(courseId?: string): Assignment[] {
    const rows = (
      courseId
        ? db.raw
            .prepare(
              'SELECT * FROM assignments WHERE course_id = ? ORDER BY CASE WHEN due_at IS NULL THEN 1 ELSE 0 END, due_at ASC, created_at ASC'
            )
            .all(courseId)
        : db.raw
            .prepare(
              'SELECT * FROM assignments ORDER BY CASE WHEN due_at IS NULL THEN 1 ELSE 0 END, due_at ASC, created_at ASC'
            )
            .all()
    ) as unknown as AssignmentRow[];
    return rows.map(mapAssignment);
  }

  function getAssignment(id: string): Assignment | null {
    const row = db.raw
      .prepare('SELECT * FROM assignments WHERE id = ?')
      .get(id) as unknown as AssignmentRow | undefined;
    return row ? mapAssignment(row) : null;
  }

  function updateAssignment(id: string, patch: UpdateAssignmentPatch): Assignment | null {
    const existing = getAssignment(id);
    if (!existing) return null;
    const now = nowIso();
    db.raw
      .prepare(
        `UPDATE assignments SET
          title = ?, due_at = ?, weight_pct = ?, platform = ?, status = ?,
          hint_tiers_json = ?, notes = ?, external_uid = ?, manual_override = ?,
          updated_at = ?
        WHERE id = ?`
      )
      .run(
        patch.title ?? existing.title,
        patch.dueAt !== undefined ? patch.dueAt : existing.dueAt,
        patch.weightPct ?? existing.weightPct,
        patch.platform ?? existing.platform,
        patch.status ?? existing.status,
        JSON.stringify(patch.hintTiers ?? existing.hintTiers),
        patch.notes ?? existing.notes,
        patch.externalUid !== undefined ? patch.externalUid : existing.externalUid,
        (patch.manualOverride ?? existing.manualOverride) ? 1 : 0,
        now,
        id
      );
    return getAssignment(id);
  }

  function deleteAssignment(id: string): boolean {
    const res = db.raw.prepare('DELETE FROM assignments WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  function linkAssignmentConcepts(
    assignmentId: string,
    conceptIds: string[],
    replace = false
  ): void {
    db.withTransaction(() => {
      if (replace) {
        db.raw.prepare('DELETE FROM assignment_concepts WHERE assignment_id = ?').run(assignmentId);
      }
      const stmt = db.raw.prepare(
        'INSERT OR IGNORE INTO assignment_concepts (assignment_id, concept_id) VALUES (?, ?)'
      );
      for (const conceptId of conceptIds) {
        stmt.run(assignmentId, conceptId);
      }
    });
  }

  function listAssignmentConcepts(assignmentId: string): ConceptNode[] {
    const rows = db.raw
      .prepare(
        `SELECT cn.* FROM concept_nodes cn
         INNER JOIN assignment_concepts ac ON ac.concept_id = cn.id
         WHERE ac.assignment_id = ?
         ORDER BY cn.sort_order ASC, cn.created_at ASC`
      )
      .all(assignmentId) as unknown as ConceptRow[];
    return rows.map(mapConceptRow);
  }

  function updateAssignmentHintTier(
    assignmentId: string,
    problemRef: string,
    tier: HintTier
  ): Assignment | null {
    return db.withTransaction(() => {
      const existing = getAssignment(assignmentId);
      if (!existing) return null;
      const updatedTiers: Record<string, HintTier> = {
        ...existing.hintTiers,
        [problemRef]: tier,
      };
      return updateAssignment(assignmentId, { hintTiers: updatedTiers });
    });
  }

  // ── Exams, Mappings, Synthetic Papers & Attempts ──────────────────────────
  function createExam(input: CreateExamInput): Exam {
    const id = newId();
    const now = nowIso();
    db.raw
      .prepare(
        `INSERT INTO exams (
          id, course_id, kind, title, exam_at, duration_minutes, allowed_aids,
          format_tags_json, pass_threshold, ramp_up_lead_days, formula_sheet_asset_id,
          blueprint_json, status, recorded_grade, external_uid, manual_override,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.courseId,
        input.kind,
        input.title,
        input.examAt,
        input.durationMinutes ?? 180,
        input.allowedAids ?? 'ClosedBook',
        JSON.stringify(input.formatTags ?? []),
        input.passThreshold ?? null,
        input.rampUpLeadDays ?? defaultRampUpLeadDays(input.kind),
        input.formulaSheetAssetId ?? null,
        JSON.stringify(input.blueprint ?? DEFAULT_EXAM_BLUEPRINT),
        input.status ?? 'Upcoming',
        input.recordedGrade ?? null,
        input.externalUid ?? null,
        input.manualOverride ? 1 : 0,
        now,
        now
      );
    return getExam(id)!;
  }

  function listExams(courseId?: string): Exam[] {
    const rows = (
      courseId
        ? db.raw
            .prepare('SELECT * FROM exams WHERE course_id = ? ORDER BY exam_at ASC, created_at ASC')
            .all(courseId)
        : db.raw.prepare('SELECT * FROM exams ORDER BY exam_at ASC, created_at ASC').all()
    ) as unknown as ExamRow[];
    return rows.map(mapExam);
  }

  function getExam(id: string): Exam | null {
    const row = db.raw
      .prepare('SELECT * FROM exams WHERE id = ?')
      .get(id) as unknown as ExamRow | undefined;
    return row ? mapExam(row) : null;
  }

  function updateExam(id: string, patch: UpdateExamPatch): Exam | null {
    const existing = getExam(id);
    if (!existing) return null;
    const now = nowIso();
    db.raw
      .prepare(
        `UPDATE exams SET
          kind = ?, title = ?, exam_at = ?, duration_minutes = ?, allowed_aids = ?,
          format_tags_json = ?, pass_threshold = ?, ramp_up_lead_days = ?,
          formula_sheet_asset_id = ?, blueprint_json = ?, status = ?,
          recorded_grade = ?, external_uid = ?, manual_override = ?, updated_at = ?
        WHERE id = ?`
      )
      .run(
        patch.kind ?? existing.kind,
        patch.title ?? existing.title,
        patch.examAt ?? existing.examAt,
        patch.durationMinutes ?? existing.durationMinutes,
        patch.allowedAids ?? existing.allowedAids,
        JSON.stringify(patch.formatTags ?? existing.formatTags),
        patch.passThreshold !== undefined ? patch.passThreshold : existing.passThreshold,
        patch.rampUpLeadDays ?? existing.rampUpLeadDays,
        patch.formulaSheetAssetId !== undefined
          ? patch.formulaSheetAssetId
          : existing.formulaSheetAssetId,
        JSON.stringify(patch.blueprint ?? existing.blueprint),
        patch.status ?? existing.status,
        patch.recordedGrade !== undefined ? patch.recordedGrade : existing.recordedGrade,
        patch.externalUid !== undefined ? patch.externalUid : existing.externalUid,
        (patch.manualOverride ?? existing.manualOverride) ? 1 : 0,
        now,
        id
      );
    return getExam(id);
  }

  function deleteExam(id: string): boolean {
    const res = db.raw.prepare('DELETE FROM exams WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  function linkExamLectures(examId: string, lectureIds: string[], replace = false): void {
    db.withTransaction(() => {
      if (replace) {
        db.raw.prepare('DELETE FROM exam_lectures WHERE exam_id = ?').run(examId);
      }
      const stmt = db.raw.prepare(
        'INSERT OR IGNORE INTO exam_lectures (exam_id, lecture_id) VALUES (?, ?)'
      );
      for (const lectureId of lectureIds) {
        stmt.run(examId, lectureId);
      }
    });
  }

  function linkExamConcepts(examId: string, conceptIds: string[], replace = false): void {
    db.withTransaction(() => {
      if (replace) {
        db.raw.prepare('DELETE FROM exam_concepts WHERE exam_id = ?').run(examId);
      }
      const stmt = db.raw.prepare(
        'INSERT OR IGNORE INTO exam_concepts (exam_id, concept_id) VALUES (?, ?)'
      );
      for (const conceptId of conceptIds) {
        stmt.run(examId, conceptId);
      }
    });
  }

  function listExamLectures(examId: string): Lecture[] {
    const rows = db.raw
      .prepare(
        `SELECT l.* FROM lectures l
         INNER JOIN exam_lectures el ON el.lecture_id = l.id
         WHERE el.exam_id = ?
         ORDER BY l.week_number ASC, l.scheduled_at ASC, l.created_at ASC`
      )
      .all(examId) as unknown as LectureRow[];
    return rows.map(mapLecture);
  }

  function listExamConcepts(examId: string): ConceptNode[] {
    const rows = db.raw
      .prepare(
        `SELECT cn.* FROM concept_nodes cn
         INNER JOIN exam_concepts ec ON ec.concept_id = cn.id
         WHERE ec.exam_id = ?
         ORDER BY cn.exam_yield_weight DESC, cn.sort_order ASC, cn.created_at ASC`
      )
      .all(examId) as unknown as ConceptRow[];
    return rows.map(mapConceptRow);
  }

  function listExamQuestionMappings(examId: string): ExamQuestionMapping[] {
    const rows = db.raw
      .prepare(
        'SELECT * FROM exam_question_mappings WHERE exam_id = ? ORDER BY question_ref ASC, created_at ASC'
      )
      .all(examId) as unknown as ExamQuestionMappingRow[];
    return rows.map(mapExamQuestionMapping);
  }

  function upsertExamQuestionMappings(
    examId: string,
    mappings: UpsertExamQuestionMappingInput[]
  ): ExamQuestionMapping[] {
    return db.withTransaction(() => {
      const findByIdStmt = db.raw.prepare(
        'SELECT id FROM exam_question_mappings WHERE id = ? AND exam_id = ?'
      );
      const findByKeyStmt = db.raw.prepare(
        'SELECT id FROM exam_question_mappings WHERE exam_id = ? AND source_asset_id IS ? AND question_ref = ? AND concept_id = ?'
      );
      const updateStmt = db.raw.prepare(
        `UPDATE exam_question_mappings SET
          source_asset_id = ?, question_ref = ?, concept_id = ?,
          points = ?, question_format = ?, notes = ?
        WHERE id = ?`
      );
      const insertStmt = db.raw.prepare(
        `INSERT INTO exam_question_mappings (
          id, exam_id, source_asset_id, question_ref, concept_id,
          points, question_format, notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const m of mappings) {
        const existingById = m.id
          ? (findByIdStmt.get(m.id, examId) as { id: string } | undefined)
          : undefined;
        const existingByKey =
          existingById ??
          (findByKeyStmt.get(examId, m.sourceAssetId ?? null, m.questionRef, m.conceptId) as
            | { id: string }
            | undefined);

        if (existingByKey) {
          updateStmt.run(
            m.sourceAssetId ?? null,
            m.questionRef,
            m.conceptId,
            m.points ?? 1.0,
            m.questionFormat ?? 'ShortConceptual',
            m.notes ?? '',
            existingByKey.id
          );
        } else {
          insertStmt.run(
            m.id ?? newId(),
            examId,
            m.sourceAssetId ?? null,
            m.questionRef,
            m.conceptId,
            m.points ?? 1.0,
            m.questionFormat ?? 'ShortConceptual',
            m.notes ?? '',
            nowIso()
          );
        }
      }

      return listExamQuestionMappings(examId);
    });
  }

  function createSyntheticExamPaper(input: CreateSyntheticExamPaperInput): SyntheticExamPaper {
    const id = newId();
    const now = nowIso();
    db.raw
      .prepare(
        `INSERT INTO synthetic_exam_papers (
          id, exam_id, title, provenance, source_lecture_ids_json,
          difficulty, duration_minutes, paper_json, created_at
        ) VALUES (?, ?, ?, 'Synthetic', ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.examId,
        input.title,
        JSON.stringify(input.sourceLectureIds ?? []),
        input.difficulty ?? 'Standard',
        input.durationMinutes,
        JSON.stringify(input.paper),
        now
      );
    return getSyntheticExamPaper(id)!;
  }

  function listSyntheticExamPapers(examId: string): SyntheticExamPaper[] {
    const rows = db.raw
      .prepare('SELECT * FROM synthetic_exam_papers WHERE exam_id = ? ORDER BY created_at DESC')
      .all(examId) as unknown as SyntheticExamPaperRow[];
    return rows.map(mapSyntheticExamPaper);
  }

  function getSyntheticExamPaper(id: string): SyntheticExamPaper | null {
    const row = db.raw
      .prepare('SELECT * FROM synthetic_exam_papers WHERE id = ?')
      .get(id) as unknown as SyntheticExamPaperRow | undefined;
    return row ? mapSyntheticExamPaper(row) : null;
  }

  function createExamAttempt(input: CreateExamAttemptInput): ExamAttempt {
    const id = newId();
    const now = nowIso();
    db.raw
      .prepare(
        `INSERT INTO exam_attempts (
          id, exam_id, session_id, provenance, source_asset_id, synthetic_paper_id,
          mode, status, started_at, submitted_at, duration_limit_sec, time_spent_sec,
          answers_json, score_obtained, score_max, graded_items_json, error_tags_json,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0, ?, NULL, NULL, '[]', '[]', ?, ?)`
      )
      .run(
        id,
        input.examId,
        input.sessionId ?? null,
        input.provenance,
        input.sourceAssetId ?? null,
        input.syntheticPaperId ?? null,
        input.mode,
        input.status ?? 'InProgress',
        input.startedAt ?? now,
        input.durationLimitSec,
        JSON.stringify(input.answers ?? {}),
        now,
        now
      );
    return getExamAttempt(id)!;
  }

  function getExamAttempt(id: string): ExamAttempt | null {
    const row = db.raw
      .prepare('SELECT * FROM exam_attempts WHERE id = ?')
      .get(id) as unknown as ExamAttemptRow | undefined;
    return row ? mapExamAttempt(row) : null;
  }

  function updateExamAttempt(id: string, patch: UpdateExamAttemptPatch): ExamAttempt | null {
    const existing = getExamAttempt(id);
    if (!existing) return null;
    const now = nowIso();
    db.raw
      .prepare(
        `UPDATE exam_attempts SET
          session_id = ?, status = ?, submitted_at = ?, time_spent_sec = ?,
          answers_json = ?, score_obtained = ?, score_max = ?,
          graded_items_json = ?, error_tags_json = ?, updated_at = ?
        WHERE id = ?`
      )
      .run(
        patch.sessionId !== undefined ? patch.sessionId : existing.sessionId,
        patch.status ?? existing.status,
        patch.submittedAt !== undefined ? patch.submittedAt : existing.submittedAt,
        patch.timeSpentSec ?? existing.timeSpentSec,
        JSON.stringify(patch.answers ?? existing.answers),
        patch.scoreObtained !== undefined ? patch.scoreObtained : existing.scoreObtained,
        patch.scoreMax !== undefined ? patch.scoreMax : existing.scoreMax,
        JSON.stringify(patch.gradedItems ?? existing.gradedItems),
        JSON.stringify(patch.errorTags ?? existing.errorTags),
        now,
        id
      );
    return getExamAttempt(id);
  }

  function deleteExamAttempt(id: string, onlyIfUnlinked = false): boolean {
    const sql = onlyIfUnlinked
      ? 'DELETE FROM exam_attempts WHERE id = ? AND session_id IS NULL'
      : 'DELETE FROM exam_attempts WHERE id = ?';
    const res = db.raw.prepare(sql).run(id);
    return Number(res.changes) > 0;
  }

  function listExamAttempts(examId: string): ExamAttempt[] {
    const rows = db.raw
      .prepare('SELECT * FROM exam_attempts WHERE exam_id = ? ORDER BY started_at DESC')
      .all(examId) as unknown as ExamAttemptRow[];
    return rows.map(mapExamAttempt);
  }

  // ── DBL Milestones ────────────────────────────────────────────────────────
  function createDblMilestone(input: CreateDblMilestoneInput): DblMilestone {
    const id = newId();
    const now = nowIso();
    db.raw
      .prepare(
        `INSERT INTO dbl_milestones (
          id, course_id, title, due_at, owned_deliverables_json,
          team_blockers_json, status, meeting_prep_notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.courseId,
        input.title,
        input.dueAt ?? null,
        JSON.stringify(input.ownedDeliverables ?? []),
        JSON.stringify(input.teamBlockers ?? []),
        input.status ?? 'Planned',
        input.meetingPrepNotes ?? '',
        now,
        now
      );
    return getDblMilestone(id)!;
  }

  function listDblMilestones(courseId?: string): DblMilestone[] {
    const rows = (
      courseId
        ? db.raw
            .prepare(
              'SELECT * FROM dbl_milestones WHERE course_id = ? ORDER BY CASE WHEN due_at IS NULL THEN 1 ELSE 0 END, due_at ASC, created_at ASC'
            )
            .all(courseId)
        : db.raw
            .prepare(
              'SELECT * FROM dbl_milestones ORDER BY CASE WHEN due_at IS NULL THEN 1 ELSE 0 END, due_at ASC, created_at ASC'
            )
            .all()
    ) as unknown as DblMilestoneRow[];
    return rows.map(mapDblMilestone);
  }

  function getDblMilestone(id: string): DblMilestone | null {
    const row = db.raw
      .prepare('SELECT * FROM dbl_milestones WHERE id = ?')
      .get(id) as unknown as DblMilestoneRow | undefined;
    return row ? mapDblMilestone(row) : null;
  }

  function updateDblMilestone(id: string, patch: UpdateDblMilestonePatch): DblMilestone | null {
    const existing = getDblMilestone(id);
    if (!existing) return null;
    const now = nowIso();
    db.raw
      .prepare(
        `UPDATE dbl_milestones SET
          title = ?, due_at = ?, owned_deliverables_json = ?,
          team_blockers_json = ?, status = ?, meeting_prep_notes = ?, updated_at = ?
        WHERE id = ?`
      )
      .run(
        patch.title ?? existing.title,
        patch.dueAt !== undefined ? patch.dueAt : existing.dueAt,
        JSON.stringify(patch.ownedDeliverables ?? existing.ownedDeliverables),
        JSON.stringify(patch.teamBlockers ?? existing.teamBlockers),
        patch.status ?? existing.status,
        patch.meetingPrepNotes ?? existing.meetingPrepNotes,
        now,
        id
      );
    return getDblMilestone(id);
  }

  function deleteDblMilestone(id: string): boolean {
    const res = db.raw.prepare('DELETE FROM dbl_milestones WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  return {
    createAcademicYear,
    getOrCreateAcademicYear,
    listAcademicYears,
    createQuartile,
    listQuartiles,
    getQuartile,
    updateQuartile,
    archiveQuartile,
    createCourse,
    listCourses,
    getCourse,
    updateCourse,
    deleteCourse,
    createLecture,
    listLectures,
    getLecture,
    updateLecture,
    deleteLecture,
    createMaterialAsset,
    listMaterialAssets,
    getMaterialAsset,
    updateMaterialAsset,
    deleteMaterialAsset,
    saveMaterialPages,
    getMaterialPage,
    listMaterialPages,
    createAssignment,
    listAssignments,
    getAssignment,
    updateAssignment,
    deleteAssignment,
    linkAssignmentConcepts,
    listAssignmentConcepts,
    updateAssignmentHintTier,
    createExam,
    listExams,
    getExam,
    updateExam,
    deleteExam,
    linkExamLectures,
    linkExamConcepts,
    listExamLectures,
    listExamConcepts,
    listExamQuestionMappings,
    upsertExamQuestionMappings,
    createSyntheticExamPaper,
    listSyntheticExamPapers,
    getSyntheticExamPaper,
    createExamAttempt,
    getExamAttempt,
    updateExamAttempt,
    deleteExamAttempt,
    listExamAttempts,
    createDblMilestone,
    listDblMilestones,
    getDblMilestone,
    updateDblMilestone,
    deleteDblMilestone,
  };
}
