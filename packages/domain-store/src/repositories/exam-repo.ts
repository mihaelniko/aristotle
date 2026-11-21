import type {
  CourseArchetype,
  ExamAttemptMode,
  ExamAttemptProvenance,
  MasteryState,
  SyntheticExamDifficulty,
} from '@aristotle/shared';
import {
  computeExamReadiness,
  type ExamReadinessBreakdown,
} from '../calculators/readiness.js';
import type { AristotleDb } from '../db.js';
import { newId, nowIso } from '../ids.js';
import type {
  AcademicRepo,
  Exam,
  ExamAttempt,
  ExamAttemptErrorTag,
  ExamQuestionMapping,
  Lecture,
  MaterialAsset,
  SyntheticExamPaper,
  UpsertExamQuestionMappingInput,
} from './academic-repo.js';
import type { ConceptNode, ConceptRepo } from './concept-repo.js';
import type { CatchUpItem, QueueRepo } from './queue-repo.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const PAST_EXAM_ASSET_KINDS = new Set(['PastExam', 'AnswerModel', 'FormulaSheet']);

export class ExamRepoError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = 'ExamRepoError';
    this.code = code;
  }
}

export interface ExamCourseSummary {
  id: string;
  code: string;
  name: string;
  archetype: CourseArchetype;
  targetGrade: number;
}

export interface EnrichedExamQuestionMapping extends ExamQuestionMapping {
  conceptTitle: string;
  masteryState: MasteryState;
  sourceFilename: string | null;
}

export interface ExamTopicFrequencyItem {
  conceptId: string;
  conceptTitle: string;
  masteryState: MasteryState;
  questionCount: number;
  totalPoints: number;
  sharePct: number;
  formats: string[];
  examYieldWeight: number;
}

export interface PriorityDrillItem {
  conceptId: string;
  title: string;
  masteryState: MasteryState;
  examYieldWeight: number;
  mappedPoints: number;
  mappedQuestionCount: number;
  priorityScore: number;
  priorityReason: string;
  recommendedAction: string;
}

export interface SyntheticLectureRef {
  id: string;
  weekNumber: number;
  title: string;
}

export interface EnrichedSyntheticExamPaper extends SyntheticExamPaper {
  sourceLectures: SyntheticLectureRef[];
  provenanceLabel: string;
}

export interface EnrichedExamAttempt extends ExamAttempt {
  sourceLabel: string;
}

export interface ExamBlueprintDetail {
  exam: Exam;
  course: ExamCourseSummary;
  coveredLectures: Lecture[];
  coveredConcepts: ConceptNode[];
  pastExamAssets: MaterialAsset[];
  formulaSheetAsset: MaterialAsset | null;
  questionMappings: EnrichedExamQuestionMapping[];
  topicFrequency: ExamTopicFrequencyItem[];
  priorityDrillQueue: PriorityDrillItem[];
  syntheticPapers: EnrichedSyntheticExamPaper[];
  attempts: EnrichedExamAttempt[];
  daysRemaining: number;
  readiness: ExamReadinessBreakdown;
}

export interface MapQuestionsInput {
  sourceAssetId?: string | null;
  mappings: Array<{
    id?: string;
    sourceAssetId?: string | null;
    questionRef: string;
    conceptId: string;
    points: number;
    questionFormat?: string;
    notes?: string;
  }>;
}

export interface MapQuestionsResult {
  mappings: ExamQuestionMapping[];
  updatedConcepts: ConceptNode[];
  topicFrequency: ExamTopicFrequencyItem[];
  priorityDrillQueue: PriorityDrillItem[];
}

export type SyntheticExamScope = 'FullExam' | 'WeakSpotMiniMock';

export interface SyntheticExamQuestion {
  ref: string;
  prompt_md: string;
  points: number;
  format: string;
  concept_ids: string[];
  source_citations: string[];
  rubric_md: string;
}

export interface GenerateSyntheticExamInput {
  title?: string;
  scope?: SyntheticExamScope;
  difficulty?: SyntheticExamDifficulty;
  durationMinutes?: number;
  questionCount?: number;
  sourceLectureIds?: string[];
  questions?: Array<{
    ref: string;
    prompt_md: string;
    points: number;
    format?: string;
    concept_ids: string[];
    source_citations: string[];
    rubric_md: string;
  }>;
}

export interface StartExamAttemptInput {
  provenance: ExamAttemptProvenance;
  mode: ExamAttemptMode;
  sourceAssetId?: string | null;
  syntheticPaperId?: string | null;
  durationLimitSec?: number;
  sessionId?: string | null;
}

export interface CheckpointExamAttemptInput {
  answers?: Record<string, unknown>;
  timeSpentSec?: number;
}

export interface SubmitExamAttemptInput {
  answers?: Record<string, unknown>;
  timeSpentSec?: number;
  submittedAt?: string;
}

export interface SubmitExamAttemptResult {
  attempt: ExamAttempt;
  alreadySubmitted: boolean;
}

export interface GradedItemInput {
  questionRef: string;
  pointsAwarded: number;
  pointsPossible: number;
  feedbackMd: string;
}

export interface RecordExamPostmortemInput {
  scoreObtained: number;
  scoreMax: number;
  gradedItems: GradedItemInput[];
  errorTags: ExamAttemptErrorTag[];
}

export interface RecordExamPostmortemResult {
  attempt: ExamAttempt;
  downgradedConcepts: ConceptNode[];
  catchUpItems: CatchUpItem[];
}

export interface ExamSummaryItem extends Exam {
  courseCode: string;
  courseName: string;
  courseArchetype: CourseArchetype;
  daysRemaining: number;
  rampUpActive: boolean;
  readiness: ExamReadinessBreakdown;
  attemptCount: number;
  syntheticPaperCount: number;
  questionMappingCount: number;
}

export interface ExamRepoDeps {
  academic: AcademicRepo;
  concepts: ConceptRepo;
  queue: QueueRepo;
}

export interface ExamRepo {
  getExamBlueprintDetail(examId: string, nowIsoStr?: string): ExamBlueprintDetail | null;
  mapQuestionsAndRecomputeYield(examId: string, input: MapQuestionsInput): MapQuestionsResult;
  generateSyntheticExamPaper(
    examId: string,
    input?: GenerateSyntheticExamInput
  ): EnrichedSyntheticExamPaper;
  startExamAttempt(examId: string, input: StartExamAttemptInput): ExamAttempt;
  checkpointExamAttemptAnswers(
    attemptId: string,
    input: CheckpointExamAttemptInput
  ): ExamAttempt;
  submitExamAttempt(
    attemptId: string,
    input?: SubmitExamAttemptInput
  ): SubmitExamAttemptResult;
  recordExamPostmortem(
    attemptId: string,
    input: RecordExamPostmortemInput
  ): RecordExamPostmortemResult;
  listAllExamsWithSummary(courseId?: string, nowIsoStr?: string): ExamSummaryItem[];
  listEnrichedAttempts(examId: string): EnrichedExamAttempt[];
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function computeDaysRemaining(examAt: string, nowMs: number): number {
  const examMs = Date.parse(examAt);
  if (Number.isNaN(examMs)) return 0;
  return Math.ceil((examMs - nowMs) / DAY_MS);
}

function buildSyntheticProvenanceLabel(
  sourceLectures: SyntheticLectureRef[],
  courseCode: string,
  examTitle: string
): string {
  if (sourceLectures.length > 0) {
    const refs = sourceLectures.map((l) => `W${l.weekNumber} ${l.title}`).join(', ');
    return `Synthetic Practice (Grounded in Lectures: ${refs})`;
  }
  return `Synthetic Practice (Grounded in ${courseCode} ${examTitle} Blueprint)`;
}

function defaultFormatCycle(archetype: CourseArchetype, formatTags: string[]): string[] {
  if (formatTags.length > 0) return formatTags;
  switch (archetype) {
    case 'MathTheory':
      return ['FormalProof', 'ShortConceptual'];
    case 'ProgrammingSystems':
      return ['AlgorithmDesign', 'PaperCoding', 'ShortConceptual'];
    case 'Hybrid':
      return ['ShortConceptual', 'AlgorithmDesign', 'FormalProof'];
    case 'DblGroupProject':
      return ['ShortConceptual'];
  }
}

function distributePoints(totalPoints: number, count: number): number[] {
  if (count <= 0) return [];
  const safeTotal = Math.max(count * 5, Math.round(totalPoints));
  const base = Math.floor(safeTotal / count);
  let remainder = safeTotal - base * count;
  const result: number[] = [];
  for (let i = 0; i < count; i++) {
    const extra = remainder > 0 ? 1 : 0;
    if (remainder > 0) remainder -= 1;
    result.push(base + extra);
  }
  return result;
}

export function resolveExamFormulaSheetAssetId(
  storeOrAcademic: { academic: AcademicRepo } | AcademicRepo,
  exam: Exam | null | undefined
): string | null {
  if (!exam) return null;
  const academic = 'academic' in storeOrAcademic ? storeOrAcademic.academic : storeOrAcademic;

  if (exam.formulaSheetAssetId) {
    const linked = academic.getMaterialAsset(exam.formulaSheetAssetId);
    if (linked && linked.courseId === exam.courseId) {
      return linked.id;
    }
  }

  const candidates = academic.listMaterialAssets({
    courseId: exam.courseId,
    examId: exam.id,
    kind: 'FormulaSheet',
  });
  if (candidates.length === 0) {
    return null;
  }
  const sorted = [...candidates].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return sorted[0]?.id ?? null;
}

export function createExamRepo(db: AristotleDb, deps: ExamRepoDeps): ExamRepo {
  const { academic, concepts, queue } = deps;

  function resolveCoveredConcepts(examId: string, courseId: string): ConceptNode[] {
    const linked = academic.listExamConcepts(examId);
    if (linked.length > 0) {
      return linked;
    }

    const coveredLectures = academic.listExamLectures(examId);
    const graph = concepts.getConceptGraph(courseId);
    if (coveredLectures.length > 0) {
      const lectureIdSet = new Set(coveredLectures.map((l) => l.id));
      const fromLectures = graph.nodes.filter(
        (n) => n.lectureId !== null && lectureIdSet.has(n.lectureId)
      );
      if (fromLectures.length > 0) {
        return fromLectures;
      }
    }

    return graph.nodes;
  }

  function computeTopicFrequency(
    mappings: ExamQuestionMapping[],
    conceptMap: Map<string, ConceptNode>
  ): ExamTopicFrequencyItem[] {
    const grouped = new Map<
      string,
      {
        conceptId: string;
        questionCount: number;
        totalPoints: number;
        formats: Set<string>;
      }
    >();

    let grandTotalPoints = 0;
    for (const m of mappings) {
      grandTotalPoints += m.points;
      let bucket = grouped.get(m.conceptId);
      if (!bucket) {
        bucket = {
          conceptId: m.conceptId,
          questionCount: 0,
          totalPoints: 0,
          formats: new Set<string>(),
        };
        grouped.set(m.conceptId, bucket);
      }
      bucket.questionCount += 1;
      bucket.totalPoints = round2(bucket.totalPoints + m.points);
      if (m.questionFormat) {
        bucket.formats.add(m.questionFormat);
      }
    }

    const items: ExamTopicFrequencyItem[] = [];
    for (const entry of grouped.values()) {
      const node = conceptMap.get(entry.conceptId) ?? concepts.getConcept(entry.conceptId);
      items.push({
        conceptId: entry.conceptId,
        conceptTitle: node?.title ?? 'Unknown Concept',
        masteryState: node?.masteryState ?? 'Untouched',
        questionCount: entry.questionCount,
        totalPoints: entry.totalPoints,
        sharePct:
          grandTotalPoints > 0 ? round2((entry.totalPoints / grandTotalPoints) * 100) : 0,
        formats: Array.from(entry.formats),
        examYieldWeight: node?.examYieldWeight ?? 1.0,
      });
    }

    items.sort((a, b) => {
      if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
      if (b.questionCount !== a.questionCount) return b.questionCount - a.questionCount;
      return a.conceptTitle.localeCompare(b.conceptTitle);
    });

    return items;
  }

  function computePriorityDrillQueue(
    coveredConcepts: ConceptNode[],
    mappings: ExamQuestionMapping[],
    nowIsoStr: string
  ): PriorityDrillItem[] {
    const nowMs = Date.parse(nowIsoStr);
    const mappedStats = new Map<string, { points: number; count: number }>();
    for (const m of mappings) {
      const prev = mappedStats.get(m.conceptId) ?? { points: 0, count: 0 };
      mappedStats.set(m.conceptId, {
        points: round2(prev.points + m.points),
        count: prev.count + 1,
      });
    }

    type RankedRow = { tier: number; item: PriorityDrillItem };
    const ranked: RankedRow[] = coveredConcepts.map((concept) => {
      const stats = mappedStats.get(concept.id) ?? { points: 0, count: 0 };
      const effectiveYield = Math.max(0.5, concept.examYieldWeight) + stats.points / 10;
      const isOverdue =
        concept.nextReviewAt !== null &&
        !Number.isNaN(nowMs) &&
        !Number.isNaN(Date.parse(concept.nextReviewAt)) &&
        Date.parse(concept.nextReviewAt) <= nowMs;

      let tier = 0;
      let priorityScore = 0;
      let priorityReason = '';
      let recommendedAction = '';
      const ptsSuffix =
        stats.points > 0 ? `, ${stats.points} pts across ${stats.count} past question(s)` : '';

      if (concept.masteryState === 'Shaky' || concept.masteryState === 'Untouched') {
        tier = 4;
        const shakyTieBreak = concept.masteryState === 'Shaky' ? 0.5 : 0;
        priorityScore = round2(400 + effectiveYield * 15 + shakyTieBreak);
        if (concept.masteryState === 'Shaky') {
          priorityReason = `Shaky mastery on exam topic (${concept.examYieldWeight}x yield${ptsSuffix}).`;
          recommendedAction = 'Run targeted coached drill and repair misconceptions';
        } else {
          priorityReason = `Untouched exam concept (${concept.examYieldWeight}x yield${ptsSuffix}).`;
          recommendedAction = 'Learn core intuition and verify via Teach-Back';
        }
      } else if (concept.masteryState === 'Exposed') {
        tier = 3;
        priorityScore = round2(300 + effectiveYield * 10);
        priorityReason = `Exposed but unverified (${concept.examYieldWeight}x yield${ptsSuffix}).`;
        recommendedAction = 'Verify understanding with Mini-Twist or Spot-the-Flaw check';
      } else if (concept.masteryState === 'Solid' && isOverdue) {
        tier = 2;
        priorityScore = round2(200 + effectiveYield * 10);
        priorityReason = `Solid mastery due for cold recall review (${concept.examYieldWeight}x yield${ptsSuffix}).`;
        recommendedAction = 'Complete cold-recall check to promote to ExamReady';
      } else if (concept.masteryState === 'Solid') {
        tier = 1;
        priorityScore = round2(100 + effectiveYield * 5);
        priorityReason = `Solid mastery (${concept.examYieldWeight}x yield${ptsSuffix}) — ready for timed rehearsal.`;
        recommendedAction = 'Maintain with timed exam practice';
      } else {
        tier = 0;
        priorityScore = round2(effectiveYield * 5);
        priorityReason = `ExamReady (${concept.examYieldWeight}x yield${ptsSuffix}) — low risk.`;
        recommendedAction = 'Quick maintenance recall only';
      }

      return {
        tier,
        item: {
          conceptId: concept.id,
          title: concept.title,
          masteryState: concept.masteryState,
          examYieldWeight: concept.examYieldWeight,
          mappedPoints: stats.points,
          mappedQuestionCount: stats.count,
          priorityScore,
          priorityReason,
          recommendedAction,
        },
      };
    });

    ranked.sort((a, b) => {
      if (b.tier !== a.tier) return b.tier - a.tier;
      if (b.item.priorityScore !== a.item.priorityScore) {
        return b.item.priorityScore - a.item.priorityScore;
      }
      if (b.item.mappedPoints !== a.item.mappedPoints) {
        return b.item.mappedPoints - a.item.mappedPoints;
      }
      if (b.item.examYieldWeight !== a.item.examYieldWeight) {
        return b.item.examYieldWeight - a.item.examYieldWeight;
      }
      return a.item.title.localeCompare(b.item.title);
    });

    return ranked.map((r) => r.item);
  }

  function enrichSyntheticPaper(
    paper: SyntheticExamPaper,
    lectureMap: Map<string, Lecture>,
    courseCode: string,
    examTitle: string
  ): EnrichedSyntheticExamPaper {
    const sourceLectures: SyntheticLectureRef[] = paper.sourceLectureIds
      .map((lid) => lectureMap.get(lid) ?? academic.getLecture(lid))
      .filter((l): l is Lecture => l !== null && l !== undefined)
      .map((l) => ({
        id: l.id,
        weekNumber: l.weekNumber,
        title: l.title,
      }));
    return {
      ...paper,
      provenance: 'Synthetic',
      sourceLectures,
      provenanceLabel: buildSyntheticProvenanceLabel(sourceLectures, courseCode, examTitle),
    };
  }

  function listEnrichedAttempts(examId: string): EnrichedExamAttempt[] {
    const exam = academic.getExam(examId);
    if (!exam) {
      throw new ExamRepoError('ERR_EXAM_NOT_FOUND', `Exam '${examId}' not found.`);
    }
    const course = academic.getCourse(exam.courseId);
    const courseCode = course?.code ?? 'Course';
    const lectureMap = new Map(academic.listLectures(exam.courseId).map((l) => [l.id, l]));
    const assetMap = new Map(
      academic.listMaterialAssets({ courseId: exam.courseId }).map((a) => [a.id, a])
    );
    const paperMap = new Map(
      academic
        .listSyntheticExamPapers(examId)
        .map((p) => [p.id, enrichSyntheticPaper(p, lectureMap, courseCode, exam.title)])
    );

    return academic.listExamAttempts(examId).map((attempt) => {
      let sourceLabel: string;
      if (attempt.provenance === 'PastExam') {
        const asset = attempt.sourceAssetId ? assetMap.get(attempt.sourceAssetId) : undefined;
        sourceLabel = asset
          ? `Past Exam (Source: ${asset.originalFilename})`
          : 'Past Exam (Course Vault)';
      } else {
        const paper = attempt.syntheticPaperId ? paperMap.get(attempt.syntheticPaperId) : undefined;
        sourceLabel =
          paper?.provenanceLabel ??
          `Synthetic Practice (Grounded in ${courseCode} ${exam.title} Blueprint)`;
      }
      return {
        ...attempt,
        sourceLabel,
      };
    });
  }

  function getExamBlueprintDetail(
    examId: string,
    nowIsoStr = nowIso()
  ): ExamBlueprintDetail | null {
    const exam = academic.getExam(examId);
    if (!exam) return null;

    const course = academic.getCourse(exam.courseId);
    if (!course) return null;

    const coveredLectures = academic.listExamLectures(examId);
    const coveredConcepts = resolveCoveredConcepts(examId, exam.courseId);
    const courseLectures = academic.listLectures(exam.courseId);
    const lectureMap = new Map(courseLectures.map((l) => [l.id, l]));

    const allCourseAssets = academic.listMaterialAssets({ courseId: exam.courseId });
    const assetMap = new Map(allCourseAssets.map((a) => [a.id, a]));
    const pastExamAssets = allCourseAssets
      .filter(
        (a) =>
          PAST_EXAM_ASSET_KINDS.has(a.kind) &&
          (a.examId === null || a.examId === exam.id || a.id === exam.formulaSheetAssetId)
      )
      .sort((a, b) => {
        const aLinked = a.examId === exam.id || a.id === exam.formulaSheetAssetId ? 0 : 1;
        const bLinked = b.examId === exam.id || b.id === exam.formulaSheetAssetId ? 0 : 1;
        if (aLinked !== bLinked) return aLinked - bLinked;
        return b.createdAt.localeCompare(a.createdAt);
      });

    const resolvedFormulaSheetId = resolveExamFormulaSheetAssetId(academic, exam);
    const formulaSheetAsset = resolvedFormulaSheetId
      ? (assetMap.get(resolvedFormulaSheetId) ?? academic.getMaterialAsset(resolvedFormulaSheetId))
      : null;

    const rawMappings = academic.listExamQuestionMappings(examId);
    const graph = concepts.getConceptGraph(exam.courseId);
    const conceptMap = new Map(graph.nodes.map((n) => [n.id, n]));

    const questionMappings: EnrichedExamQuestionMapping[] = rawMappings.map((m) => {
      const node = conceptMap.get(m.conceptId);
      const asset = m.sourceAssetId ? assetMap.get(m.sourceAssetId) : undefined;
      return {
        ...m,
        conceptTitle: node?.title ?? 'Unknown Concept',
        masteryState: node?.masteryState ?? 'Untouched',
        sourceFilename: asset?.originalFilename ?? null,
      };
    });

    const topicFrequency = computeTopicFrequency(rawMappings, conceptMap);
    const priorityDrillQueue = computePriorityDrillQueue(
      coveredConcepts,
      rawMappings,
      nowIsoStr
    );

    const syntheticPapers = academic
      .listSyntheticExamPapers(examId)
      .map((p) => enrichSyntheticPaper(p, lectureMap, course.code, exam.title));

    const attempts = listEnrichedAttempts(examId);

    const nowMs = Date.parse(nowIsoStr);
    const daysRemaining = Math.max(0, computeDaysRemaining(exam.examAt, Number.isNaN(nowMs) ? Date.now() : nowMs));
    const gradedAttempts = attempts
      .filter((a) => a.status === 'Graded' && a.scoreObtained !== null && a.scoreMax !== null && a.scoreMax > 0)
      .map((a) => ({ scoreObtained: a.scoreObtained!, scoreMax: a.scoreMax! }));

    const readiness = computeExamReadiness({
      concepts: coveredConcepts.map((c) => ({
        id: c.id,
        title: c.title,
        masteryState: c.masteryState,
        examYieldWeight: c.examYieldWeight,
        nextReviewAt: c.nextReviewAt,
      })),
      practiceAttempts: gradedAttempts,
      daysRemaining,
      passThreshold: exam.passThreshold,
      nowIso: nowIsoStr,
    });

    return {
      exam,
      course: {
        id: course.id,
        code: course.code,
        name: course.name,
        archetype: course.archetype,
        targetGrade: course.targetGrade,
      },
      coveredLectures,
      coveredConcepts,
      pastExamAssets,
      formulaSheetAsset,
      questionMappings,
      topicFrequency,
      priorityDrillQueue,
      syntheticPapers,
      attempts,
      daysRemaining,
      readiness,
    };
  }

  function mapQuestionsAndRecomputeYield(
    examId: string,
    input: MapQuestionsInput
  ): MapQuestionsResult {
    return db.withTransaction(() => {
      const exam = academic.getExam(examId);
      if (!exam) {
        throw new ExamRepoError('ERR_EXAM_NOT_FOUND', `Exam '${examId}' not found.`);
      }

      if (!input.mappings || input.mappings.length === 0) {
        throw new ExamRepoError(
          'ERR_INVALID_MAPPING',
          'At least one question mapping is required.'
        );
      }

      if (input.sourceAssetId) {
        const asset = academic.getMaterialAsset(input.sourceAssetId);
        if (!asset) {
          throw new ExamRepoError(
            'ERR_ASSET_NOT_FOUND',
            `Source asset '${input.sourceAssetId}' not found.`
          );
        }
        if (asset.courseId !== exam.courseId) {
          throw new ExamRepoError(
            'ERR_CROSS_COURSE_DENIED',
            `Source asset '${input.sourceAssetId}' belongs to a different course.`
          );
        }
      }

      const affectedConceptIds = new Set<string>();
      const normalizedInputs: UpsertExamQuestionMappingInput[] = [];

      for (const m of input.mappings) {
        if (!Number.isFinite(m.points) || m.points <= 0) {
          throw new ExamRepoError(
            'ERR_INVALID_MAPPING',
            `Mapping for '${m.questionRef}' must have positive points.`
          );
        }
        const effectiveAssetId =
          m.sourceAssetId !== undefined ? m.sourceAssetId : (input.sourceAssetId ?? null);
        if (effectiveAssetId) {
          const asset = academic.getMaterialAsset(effectiveAssetId);
          if (!asset) {
            throw new ExamRepoError(
              'ERR_ASSET_NOT_FOUND',
              `Source asset '${effectiveAssetId}' not found.`
            );
          }
          if (asset.courseId !== exam.courseId) {
            throw new ExamRepoError(
              'ERR_CROSS_COURSE_DENIED',
              `Source asset '${effectiveAssetId}' belongs to a different course.`
            );
          }
        }

        const concept = concepts.getConcept(m.conceptId);
        if (!concept) {
          throw new ExamRepoError(
            'ERR_CONCEPT_NOT_FOUND',
            `Concept '${m.conceptId}' not found.`
          );
        }
        if (concept.courseId !== exam.courseId) {
          throw new ExamRepoError(
            'ERR_CROSS_COURSE_DENIED',
            `Concept '${m.conceptId}' belongs to a different course.`
          );
        }

        affectedConceptIds.add(concept.id);
        normalizedInputs.push({
          id: m.id,
          sourceAssetId: effectiveAssetId,
          questionRef: m.questionRef,
          conceptId: m.conceptId,
          points: m.points,
          questionFormat: m.questionFormat ?? 'ShortConceptual',
          notes: m.notes ?? '',
        });
      }

      const mappings = academic.upsertExamQuestionMappings(examId, normalizedInputs);
      const conceptIds = Array.from(affectedConceptIds);
      academic.linkExamConcepts(examId, conceptIds, false);

      const sumStmt = db.raw.prepare(
        'SELECT COALESCE(SUM(points), 0) AS total_points FROM exam_question_mappings WHERE concept_id = ?'
      );
      const updateWeightStmt = db.raw.prepare(
        'UPDATE concept_nodes SET exam_yield_weight = ?, updated_at = ? WHERE id = ?'
      );
      const now = nowIso();
      const updatedConcepts: ConceptNode[] = [];

      for (const conceptId of conceptIds) {
        const row = sumStmt.get(conceptId) as { total_points: number } | undefined;
        const totalPoints = Number(row?.total_points ?? 0);
        const nextWeight = Math.min(5, Math.max(1, Number((1 + totalPoints / 20).toFixed(2))));
        updateWeightStmt.run(nextWeight, now, conceptId);
        const refreshed = concepts.getConcept(conceptId);
        if (refreshed) {
          updatedConcepts.push(refreshed);
        }
      }

      const graph = concepts.getConceptGraph(exam.courseId);
      const conceptMap = new Map(graph.nodes.map((n) => [n.id, n]));
      const coveredConcepts = resolveCoveredConcepts(examId, exam.courseId);
      const topicFrequency = computeTopicFrequency(mappings, conceptMap);
      const priorityDrillQueue = computePriorityDrillQueue(coveredConcepts, mappings, now);

      return {
        mappings,
        updatedConcepts,
        topicFrequency,
        priorityDrillQueue,
      };
    });
  }

  function generateSyntheticExamPaper(
    examId: string,
    input: GenerateSyntheticExamInput = {}
  ): EnrichedSyntheticExamPaper {
    const exam = academic.getExam(examId);
    if (!exam) {
      throw new ExamRepoError('ERR_EXAM_NOT_FOUND', `Exam '${examId}' not found.`);
    }
    const course = academic.getCourse(exam.courseId);
    if (!course) {
      throw new ExamRepoError('ERR_COURSE_NOT_FOUND', `Course '${exam.courseId}' not found.`);
    }

    const scope: SyntheticExamScope = input.scope ?? 'FullExam';
    const difficulty: SyntheticExamDifficulty = input.difficulty ?? 'Standard';
    const now = nowIso();

    // Resolve and validate source lectures
    const allCourseLectures = academic.listLectures(exam.courseId);
    const lectureMap = new Map(allCourseLectures.map((l) => [l.id, l]));

    let resolvedSourceLectures: Lecture[];
    if (input.sourceLectureIds && input.sourceLectureIds.length > 0) {
      resolvedSourceLectures = [];
      for (const lid of input.sourceLectureIds) {
        const lecture = academic.getLecture(lid);
        if (!lecture) {
          throw new ExamRepoError('ERR_LECTURE_NOT_FOUND', `Lecture '${lid}' not found.`);
        }
        if (lecture.courseId !== exam.courseId) {
          throw new ExamRepoError(
            'ERR_CROSS_COURSE_DENIED',
            `Lecture '${lid}' belongs to a different course.`
          );
        }
        resolvedSourceLectures.push(lecture);
      }
    } else {
      const linkedLectures = academic.listExamLectures(examId);
      resolvedSourceLectures = linkedLectures.length > 0 ? linkedLectures : allCourseLectures;
    }

    const durationMinutes =
      input.durationMinutes && input.durationMinutes > 0
        ? Math.round(input.durationMinutes)
        : scope === 'WeakSpotMiniMock'
          ? Math.max(15, Math.min(45, Math.round(exam.durationMinutes / 3)))
          : exam.durationMinutes;

    const formats = defaultFormatCycle(course.archetype, exam.formatTags);
    let questions: SyntheticExamQuestion[];

    if (input.questions !== undefined) {
      if (input.questions.length === 0) {
        throw new ExamRepoError(
          'ERR_INVALID_SYNTHETIC_EXAM',
          'Synthetic exam paper must contain at least one question.'
        );
      }

      questions = input.questions.map((q, idx) => {
        const cleanedCitations = (q.source_citations ?? [])
          .map((c) => c.trim())
          .filter((c) => c.length > 0);
        if (cleanedCitations.length === 0) {
          throw new ExamRepoError(
            'ERR_MISSING_SOURCE_CITATIONS',
            `Question '${q.ref}' must include at least one grounded source citation.`
          );
        }

        for (const conceptId of q.concept_ids) {
          const concept = concepts.getConcept(conceptId);
          if (!concept) {
            throw new ExamRepoError(
              'ERR_CONCEPT_NOT_FOUND',
              `Concept '${conceptId}' not found.`
            );
          }
          if (concept.courseId !== exam.courseId) {
            throw new ExamRepoError(
              'ERR_CROSS_COURSE_DENIED',
              `Concept '${conceptId}' belongs to a different course.`
            );
          }
        }

        if (!Number.isFinite(q.points) || q.points <= 0) {
          throw new ExamRepoError(
            'ERR_INVALID_SYNTHETIC_EXAM',
            `Question '${q.ref}' must have positive points.`
          );
        }

        return {
          ref: q.ref.trim() || `Q${idx + 1}`,
          prompt_md: q.prompt_md.trim(),
          points: q.points,
          format: q.format?.trim() || formats[idx % formats.length],
          concept_ids: [...q.concept_ids],
          source_citations: cleanedCitations,
          rubric_md: q.rubric_md.trim(),
        };
      });
    } else {
      // Deterministic blueprint-grounded local generator
      const coveredConcepts = resolveCoveredConcepts(examId, exam.courseId);
      const conceptMap = new Map(coveredConcepts.map((c) => [c.id, c]));
      const mappings = academic.listExamQuestionMappings(examId);
      const drillQueue = computePriorityDrillQueue(coveredConcepts, mappings, now);

      const weakQueue = drillQueue.filter(
        (d) =>
          d.masteryState === 'Untouched' ||
          d.masteryState === 'Shaky' ||
          d.masteryState === 'Exposed'
      );
      const candidatePool =
        scope === 'WeakSpotMiniMock' && weakQueue.length > 0 ? weakQueue : drillQueue;

      const defaultCount =
        scope === 'WeakSpotMiniMock'
          ? Math.min(4, Math.max(2, candidatePool.length || resolvedSourceLectures.length || 2))
          : Math.min(6, Math.max(3, candidatePool.length || resolvedSourceLectures.length || 3));
      const targetCount =
        input.questionCount && input.questionCount > 0
          ? Math.min(12, Math.round(input.questionCount))
          : defaultCount;

      const courseAssets = academic.listMaterialAssets({ courseId: exam.courseId });
      const assetMap = new Map(courseAssets.map((a) => [a.id, a]));
      const pagesByAsset = new Map<string, ReturnType<AcademicRepo['listMaterialPages']>>();
      const getPages = (assetId: string) => {
        let cached = pagesByAsset.get(assetId);
        if (!cached) {
          cached = academic.listMaterialPages(assetId);
          pagesByAsset.set(assetId, cached);
        }
        return cached;
      };

      const totalPointsTarget =
        scope === 'WeakSpotMiniMock' ? 40 : (exam.blueprint.pointTotal || 100);
      const pointAllocations = distributePoints(totalPointsTarget, targetCount);

      const difficultyDirective =
        difficulty === 'Hard'
          ? 'Include a non-trivial edge case or subtle twist requiring complete formal justification.'
          : difficulty === 'WarmUp'
            ? 'Focus on foundational mechanics and clear step-by-step reasoning.'
            : 'Match standard TU/e exam rigor with explicit justification of every step.';

      questions = [];
      for (let i = 0; i < targetCount; i++) {
        const points = pointAllocations[i] ?? 10;
        const format = formats[i % formats.length];
        const drillItem = candidatePool.length > 0 ? candidatePool[i % candidatePool.length] : null;
        const concept = drillItem ? (conceptMap.get(drillItem.conceptId) ?? null) : null;
        const citations: string[] = [];

        let slideExcerpt = '';
        if (concept) {
          if (concept.lectureId) {
            const lec = lectureMap.get(concept.lectureId);
            if (lec) {
              citations.push(`Lecture (Week ${lec.weekNumber}): ${lec.title}`);
            }
          }
          if (concept.sourceAssetId) {
            const asset = assetMap.get(concept.sourceAssetId);
            if (asset) {
              const pageStart = concept.sourcePageStart ?? 1;
              const pageEnd = concept.sourcePageEnd ?? pageStart;
              const pageLabel =
                pageEnd > pageStart ? `p.${pageStart}-${pageEnd}` : `p.${pageStart}`;
              citations.push(`${asset.originalFilename} ${pageLabel}`);
              const pages = getPages(asset.id);
              const matchingPage = pages.find((p) => p.pageNumber === pageStart) ?? pages[0];
              if (matchingPage) {
                const snippet = matchingPage.heading || matchingPage.extractedText.slice(0, 120);
                if (snippet.trim()) {
                  slideExcerpt = snippet.trim();
                }
              }
            }
          }
        }

        if (citations.length === 0 && resolvedSourceLectures.length > 0) {
          const lec = resolvedSourceLectures[i % resolvedSourceLectures.length];
          citations.push(`Lecture (Week ${lec.weekNumber}): ${lec.title}`);
          const lecAsset = courseAssets.find((a) => a.lectureId === lec.id);
          if (lecAsset) {
            const pages = getPages(lecAsset.id);
            const page = pages[i % Math.max(1, pages.length)];
            if (page) {
              citations.push(`${lecAsset.originalFilename} p.${page.pageNumber}`);
              slideExcerpt = (page.heading || page.extractedText.slice(0, 120)).trim();
            } else {
              citations.push(`${lecAsset.originalFilename} p.1`);
            }
          }
        }

        if (citations.length === 0) {
          citations.push(`${course.code} ${exam.title} Blueprint`);
        }

        const topicName =
          concept?.title ??
          (resolvedSourceLectures.length > 0
            ? resolvedSourceLectures[i % resolvedSourceLectures.length].title
            : exam.title);
        const topicSummary =
          concept?.summary ||
          slideExcerpt ||
          `Core concepts covered in ${course.code} (${exam.title}).`;

        const partA = Math.max(1, Math.round(points * 0.4));
        const partB = Math.max(1, points - partA);

        const promptMd = [
          `**[${format} | ${points} pts]** (${difficulty} — ${exam.allowedAids})`,
          `Topic: **${topicName}** — ${topicSummary}`,
          slideExcerpt ? `Reference context: _${slideExcerpt}_` : '',
          `1. (${partA} pts) State the exact definitions, invariants, or assumptions required for **${topicName}**.`,
          `2. (${partB} pts) Solve and justify a complete exam-style problem on **${topicName}**. ${difficultyDirective}`,
        ]
          .filter(Boolean)
          .join('\n\n');

        const rubricMd = [
          `- **${partA} pts**: Accurate setup, notation, and boundary/base conditions for ${topicName}.`,
          `- **${Math.max(1, Math.round(partB * 0.6))} pts**: Core derivation/algorithmic argument without logical gaps.`,
          `- **${Math.max(1, partB - Math.round(partB * 0.6))} pts**: Explicit verification of edge cases and final conclusion.`,
        ].join('\n');

        questions.push({
          ref: `Q${i + 1}`,
          prompt_md: promptMd,
          points,
          format,
          concept_ids: concept ? [concept.id] : [],
          source_citations: citations,
          rubric_md: rubricMd,
        });
      }
    }

    const defaultTitle =
      scope === 'WeakSpotMiniMock'
        ? `${exam.title} — Weak-Spot Mini-Mock (${difficulty})`
        : `${exam.title} — Synthetic Mock (${difficulty})`;

    const title = input.title?.trim() || defaultTitle;
    const sourceLectureIds = resolvedSourceLectures.map((l) => l.id);

    // Server-forced provenance = 'Synthetic' (never accepts caller provenance)
    const created = academic.createSyntheticExamPaper({
      examId: exam.id,
      title,
      sourceLectureIds,
      difficulty,
      durationMinutes,
      paper: {
        provenance: 'Synthetic',
        scope,
        difficulty,
        allowedAids: exam.allowedAids,
        generatedAt: now,
        questions,
      },
    });

    return enrichSyntheticPaper(created, lectureMap, course.code, exam.title);
  }

  function startExamAttempt(examId: string, input: StartExamAttemptInput): ExamAttempt {
    return db.withTransaction(() => {
      const exam = academic.getExam(examId);
      if (!exam) {
        throw new ExamRepoError('ERR_EXAM_NOT_FOUND', `Exam '${examId}' not found.`);
      }

      if (input.sourceAssetId) {
        const asset = academic.getMaterialAsset(input.sourceAssetId);
        if (!asset) {
          throw new ExamRepoError(
            'ERR_ASSET_NOT_FOUND',
            `Source asset '${input.sourceAssetId}' not found.`
          );
        }
        if (asset.courseId !== exam.courseId) {
          throw new ExamRepoError(
            'ERR_CROSS_COURSE_DENIED',
            `Source asset '${input.sourceAssetId}' does not belong to course '${exam.courseId}'.`
          );
        }
        if (input.provenance === 'PastExam' && asset.kind !== 'PastExam') {
          throw new ExamRepoError(
            'ERR_INVALID_ATTEMPT',
            `PastExam attempt requires an asset with kind 'PastExam', got '${asset.kind}'.`
          );
        }
      }

      let syntheticPaper: SyntheticExamPaper | null = null;
      if (input.syntheticPaperId) {
        if (input.provenance === 'PastExam') {
          throw new ExamRepoError(
            'ERR_INVALID_ATTEMPT',
            'PastExam attempt cannot reference a syntheticPaperId.'
          );
        }
        syntheticPaper = academic.getSyntheticExamPaper(input.syntheticPaperId);
        if (!syntheticPaper) {
          throw new ExamRepoError(
            'ERR_SYNTHETIC_PAPER_NOT_FOUND',
            `Synthetic exam paper '${input.syntheticPaperId}' not found.`
          );
        }
        if (syntheticPaper.examId !== exam.id) {
          const paperExam = academic.getExam(syntheticPaper.examId);
          if (paperExam && paperExam.courseId !== exam.courseId) {
            throw new ExamRepoError(
              'ERR_CROSS_COURSE_DENIED',
              `Synthetic paper '${input.syntheticPaperId}' belongs to a different course.`
            );
          }
          throw new ExamRepoError(
            'ERR_EXAM_SCOPE_MISMATCH',
            `Synthetic paper '${input.syntheticPaperId}' does not belong to exam '${exam.id}'.`
          );
        }
      }

      const durationLimitSec =
        input.durationLimitSec !== undefined && input.durationLimitSec > 0
          ? Math.round(input.durationLimitSec)
          : syntheticPaper
            ? syntheticPaper.durationMinutes * 60
            : exam.durationMinutes * 60;

      const attempt = academic.createExamAttempt({
        examId: exam.id,
        sessionId: input.sessionId ?? null,
        provenance: input.provenance,
        sourceAssetId: input.sourceAssetId ?? null,
        syntheticPaperId: input.syntheticPaperId ?? null,
        mode: input.mode,
        status: 'InProgress',
        durationLimitSec,
      });

      if (exam.status === 'Upcoming') {
        academic.updateExam(exam.id, { status: 'InRampUp' });
      }

      return attempt;
    });
  }

  function checkpointExamAttemptAnswers(
    attemptId: string,
    input: CheckpointExamAttemptInput
  ): ExamAttempt {
    return db.withTransaction(() => {
      const attempt = academic.getExamAttempt(attemptId);
      if (!attempt) {
        throw new ExamRepoError('ERR_ATTEMPT_NOT_FOUND', `Exam attempt '${attemptId}' not found.`);
      }
      if (attempt.status !== 'InProgress') {
        throw new ExamRepoError(
          'ERR_ATTEMPT_ALREADY_SUBMITTED',
          `Exam attempt '${attemptId}' is '${attempt.status}' and can no longer be edited.`
        );
      }

      const nextAnswers =
        input.answers !== undefined ? { ...attempt.answers, ...input.answers } : attempt.answers;
      const nextTimeSpentSec =
        input.timeSpentSec !== undefined && Number.isFinite(input.timeSpentSec) && input.timeSpentSec >= 0
          ? Math.floor(input.timeSpentSec)
          : attempt.timeSpentSec;

      return academic.updateExamAttempt(attempt.id, {
        answers: nextAnswers,
        timeSpentSec: nextTimeSpentSec,
      })!;
    });
  }

  function submitExamAttempt(
    attemptId: string,
    input: SubmitExamAttemptInput = {}
  ): SubmitExamAttemptResult {
    return db.withTransaction(() => {
      const attempt = academic.getExamAttempt(attemptId);
      if (!attempt) {
        throw new ExamRepoError('ERR_ATTEMPT_NOT_FOUND', `Exam attempt '${attemptId}' not found.`);
      }

      // Idempotent and never reverts 'Graded' -> 'Submitted'
      if (attempt.status === 'Submitted' || attempt.status === 'Graded') {
        return { attempt, alreadySubmitted: true };
      }

      const now = input.submittedAt ?? nowIso();
      let timeSpentSec: number;
      if (
        input.timeSpentSec !== undefined &&
        Number.isFinite(input.timeSpentSec) &&
        input.timeSpentSec >= 0
      ) {
        timeSpentSec = Math.floor(input.timeSpentSec);
      } else {
        const startedMs = Date.parse(attempt.startedAt);
        const nowMs = Date.parse(now);
        const elapsed =
          !Number.isNaN(startedMs) && !Number.isNaN(nowMs)
            ? Math.max(0, Math.round((nowMs - startedMs) / 1000))
            : 0;
        timeSpentSec = Math.max(attempt.timeSpentSec, elapsed);
      }

      const nextAnswers =
        input.answers !== undefined ? { ...attempt.answers, ...input.answers } : attempt.answers;

      const updated = academic.updateExamAttempt(attempt.id, {
        status: 'Submitted',
        submittedAt: now,
        timeSpentSec,
        answers: nextAnswers,
      })!;

      return { attempt: updated, alreadySubmitted: false };
    });
  }

  function recordExamPostmortem(
    attemptId: string,
    input: RecordExamPostmortemInput
  ): RecordExamPostmortemResult {
    return db.withTransaction(() => {
      const attempt = academic.getExamAttempt(attemptId);
      if (!attempt) {
        throw new ExamRepoError('ERR_ATTEMPT_NOT_FOUND', `Exam attempt '${attemptId}' not found.`);
      }

      const exam = academic.getExam(attempt.examId);
      if (!exam) {
        throw new ExamRepoError('ERR_EXAM_NOT_FOUND', `Exam '${attempt.examId}' not found.`);
      }

      if (attempt.mode === 'TimedSimulation' && attempt.status === 'InProgress') {
        throw new ExamRepoError(
          'ERR_EXAM_NOT_SUBMITTED',
          'Cannot record exam post-mortem while TimedSimulation attempt status is InProgress.'
        );
      }

      for (const tag of input.errorTags) {
        if (tag.conceptId) {
          const concept = concepts.getConcept(tag.conceptId);
          if (!concept) {
            throw new ExamRepoError(
              'ERR_CONCEPT_NOT_FOUND',
              `Concept '${tag.conceptId}' not found.`
            );
          }
          if (concept.courseId !== exam.courseId) {
            throw new ExamRepoError(
              'ERR_CROSS_COURSE_DENIED',
              `Concept '${tag.conceptId}' belongs to a different course.`
            );
          }
        }
      }

      const course = academic.getCourse(exam.courseId);
      const now = nowIso();
      const nextReviewIso = new Date(Date.parse(now) + DAY_MS).toISOString();

      const updatedAttempt = academic.updateExamAttempt(attempt.id, {
        status: 'Graded',
        submittedAt: attempt.submittedAt ?? now,
        scoreObtained: input.scoreObtained,
        scoreMax: input.scoreMax,
        gradedItems: input.gradedItems.map((item) => ({
          questionRef: item.questionRef,
          pointsAwarded: item.pointsAwarded,
          pointsPossible: item.pointsPossible,
          feedbackMd: item.feedbackMd,
        })),
        errorTags: input.errorTags.map((tag) => ({
          questionRef: tag.questionRef,
          ...(tag.conceptId ? { conceptId: tag.conceptId } : {}),
          rootCause: tag.rootCause,
          note: tag.note,
        })),
      })!;

      const downgradedConcepts: ConceptNode[] = [];
      const catchUpItems: CatchUpItem[] = [];
      const downgradedSet = new Set<string>();

      const downgradeStmt = db.raw.prepare(
        `UPDATE concept_nodes SET
          mastery_state = 'Shaky',
          review_interval_days = 1,
          next_review_at = ?,
          updated_at = ?
        WHERE id = ?`
      );
      const findExistingCatchUpStmt = db.raw.prepare(
        `SELECT id FROM catchup_items
         WHERE course_id = ?
           AND kind = 'UnreviewedExamMistake'
           AND ref_id IS ?
           AND description = ?
           AND status = 'Open'
         LIMIT 1`
      );

      for (const tag of input.errorTags) {
        if (
          tag.rootCause === 'ConceptGap' &&
          tag.conceptId &&
          !downgradedSet.has(tag.conceptId)
        ) {
          downgradeStmt.run(nextReviewIso, now, tag.conceptId);
          downgradedSet.add(tag.conceptId);
          const refreshed = concepts.getConcept(tag.conceptId);
          if (refreshed) {
            downgradedConcepts.push(refreshed);
          }
        }

        queue.appendLearnerObservation(
          'BlindSpot',
          `${tag.rootCause} on ${tag.questionRef}: ${tag.note}`,
          tag.rootCause,
          course?.code
        );

        const refId = tag.conceptId ?? attempt.id;
        const description = `Exam post-mortem [${tag.questionRef}] (${tag.rootCause}): ${tag.note}`;
        const existingCatchUp = findExistingCatchUpStmt.get(exam.courseId, refId, description) as
          | { id: string }
          | undefined;
        if (!existingCatchUp) {
          const catchUp = queue.addCatchUpItem({
            courseId: exam.courseId,
            kind: 'UnreviewedExamMistake',
            refType: tag.conceptId ? 'concept' : 'exam_attempt',
            refId,
            description,
            triageTier: tag.rootCause === 'ConceptGap' ? 'Critical' : 'Important',
            estMinutes: 20,
          });
          catchUpItems.push(catchUp);
        }
      }

      db.raw
        .prepare(
          `INSERT OR IGNORE INTO gamification_events (id, kind, ref_id, xp_delta, created_at)
           VALUES (?, 'ExamAttemptCompleted', ?, 60, ?)`
        )
        .run(newId(), attempt.id, now);

      return {
        attempt: updatedAttempt,
        downgradedConcepts,
        catchUpItems,
      };
    });
  }

  function listAllExamsWithSummary(
    courseId?: string,
    nowIsoStr = nowIso()
  ): ExamSummaryItem[] {
    const parsedNowMs = Date.parse(nowIsoStr);
    const nowMs = Number.isNaN(parsedNowMs) ? Date.now() : parsedNowMs;

    const courses = courseId
      ? [academic.getCourse(courseId)].filter((c): c is NonNullable<typeof c> => c !== null)
      : academic.listCourses({ includeArchived: false });
    const courseMap = new Map(courses.map((c) => [c.id, c]));

    const exams = courseId
      ? academic.listExams(courseId)
      : academic.listExams().filter((e) => courseMap.has(e.courseId));

    return exams
      .map((exam): ExamSummaryItem | null => {
        const course = courseMap.get(exam.courseId);
        if (!course) return null;

        const rawDaysRemaining = computeDaysRemaining(exam.examAt, nowMs);
        const rampUpActive =
          (exam.status === 'Upcoming' || exam.status === 'InRampUp') &&
          rawDaysRemaining >= 0 &&
          rawDaysRemaining <= exam.rampUpLeadDays;

        const coveredConcepts = resolveCoveredConcepts(exam.id, exam.courseId);
        const attempts = academic.listExamAttempts(exam.id);
        const gradedAttempts = attempts
          .filter(
            (a) =>
              a.status === 'Graded' &&
              a.scoreObtained !== null &&
              a.scoreMax !== null &&
              a.scoreMax > 0
          )
          .map((a) => ({
            scoreObtained: a.scoreObtained!,
            scoreMax: a.scoreMax!,
          }));

        const readiness = computeExamReadiness({
          concepts: coveredConcepts.map((c) => ({
            id: c.id,
            title: c.title,
            masteryState: c.masteryState,
            examYieldWeight: c.examYieldWeight,
            nextReviewAt: c.nextReviewAt,
          })),
          practiceAttempts: gradedAttempts,
          daysRemaining: Math.max(0, rawDaysRemaining),
          passThreshold: exam.passThreshold,
          nowIso: nowIsoStr,
        });

        const syntheticPaperCount = academic.listSyntheticExamPapers(exam.id).length;
        const questionMappingCount = academic.listExamQuestionMappings(exam.id).length;

        return {
          ...exam,
          courseCode: course.code,
          courseName: course.name,
          courseArchetype: course.archetype,
          daysRemaining: Math.max(0, rawDaysRemaining),
          rampUpActive,
          readiness,
          attemptCount: attempts.length,
          syntheticPaperCount,
          questionMappingCount,
        };
      })
      .filter((item): item is ExamSummaryItem => item !== null);
  }

  return {
    getExamBlueprintDetail,
    mapQuestionsAndRecomputeYield,
    generateSyntheticExamPaper,
    startExamAttempt,
    checkpointExamAttemptAnswers,
    submitExamAttempt,
    recordExamPostmortem,
    listAllExamsWithSummary,
    listEnrichedAttempts,
  };
}
