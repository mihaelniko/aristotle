import {
  WsServerFrameSchema,
  type ActivityType,
  type AhaEntryDto,
  type AllowedAids,
  type AssetKind,
  type AssignmentPlatform,
  type AssignmentStatus,
  type CatchUpKind,
  type CatchUpStatus,
  type CodeLanguage,
  type ConceptEdgeDto,
  type ConceptNodeDto,
  type CourseArchetype,
  type CreateSessionRequest,
  type DblStatus,
  type EnergyLevel,
  type ErrorRootCause,
  type ExamAttemptMode,
  type ExamAttemptProvenance,
  type ExamAttemptStatus,
  type ExamFormatTag,
  type ExamKind,
  type ExamStatus,
  type GamificationEventKind,
  type GradingRules,
  type HintTier,
  type HydratedSessionDto,
  type IcsSubscriptionKind,
  type IcsSyncedEntityType,
  type LectureStatus,
  type MasteryCheckEventDto,
  type MasteryState,
  type ProposalResolutionAction,
  type QuartileStatus,
  type SessionProposalDto,
  type SyntheticExamDifficulty,
  type TextIndexStatus,
  type TriageTier,
  type WeeklyQuestMetricKind,
  type WsClientFrame,
  type WsServerFrame,
} from '@aristotle/shared';

// ── Health & Backups ──────────────────────────────────────────────────────────

export interface RuntimeHealthStatus {
  ready: boolean;
  runtimeKind?: 'acp' | 'mock' | 'sdk';
  binaryPath?: string | null;
  version?: string | null;
  supportsProcessPerSession?: boolean;
  supportsImageInput?: boolean;
  authState: 'authenticated' | 'auth_required' | 'binary_missing' | 'error' | string;
  remediationHint?: string;
}

export interface HealthResponse {
  ok: boolean;
  db: {
    journalMode: string;
    walEnabled: boolean;
  };
  runtime: RuntimeHealthStatus;
  tools: {
    poppler: boolean;
    bwrap: boolean;
    javac: boolean;
    sandboxReady?: boolean;
    sandboxPrimitives?: ToolchainAvailabilityDto['sandboxPrimitives'];
    languages?: ToolchainAvailabilityDto['languages'];
  };
  cache: Record<string, unknown>;
}

export interface BackupRunResponse {
  backupPath: string;
  retainedCount: number;
  prunedFiles: string[];
  backups: Array<{
    filename: string;
    path: string;
    byteSize: number;
    createdAt: string;
  }>;
}

// ── Academic Entities ─────────────────────────────────────────────────────────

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

export interface CreateQuartileRequest {
  academicYearId?: string;
  academicYearLabel?: string;
  number: number;
  startDate: string;
  endDate: string;
  examStartDate: string;
  examEndDate: string;
  resitStartDate?: string | null;
  resitEndDate?: string | null;
  status?: QuartileStatus;
}

export interface UpdateQuartileRequest {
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

export interface CreateCourseRequest {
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

export interface UpdateCourseRequest {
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

export interface GradingEvaluation {
  componentAverages: Record<string, number>;
  overallWeightedGrade: number;
  passed: boolean;
  violatedFloors: string[];
  passRiskWarning: string | null;
}

export interface CoursePassRiskResponse {
  courseId: string;
  gradingRules: GradingRules;
  verifiedExamMasteryPct: number;
  evaluation: GradingEvaluation;
}

export interface ConceptGraphResponse {
  nodes: ConceptNodeDto[];
  edges: ConceptEdgeDto[];
}

export interface CreateConceptRequest {
  lectureId?: string | null;
  title: string;
  summary?: string;
  sourceAssetId?: string | null;
  sourcePageStart?: number | null;
  sourcePageEnd?: number | null;
  examYieldWeight?: number;
  sortOrder?: number;
  prerequisiteIds?: string[];
}

export interface UpdateConceptRequest {
  lectureId?: string | null;
  title?: string;
  summary?: string;
  sourceAssetId?: string | null;
  sourcePageStart?: number | null;
  sourcePageEnd?: number | null;
  examYieldWeight?: number;
  sortOrder?: number;
}

export interface ConceptDetailResponse {
  concept: ConceptNodeDto;
  lecture: Lecture | null;
  sourceAsset: MaterialAsset | null;
  masteryChecks: MasteryCheckEventDto[];
  ahaEntries: AhaEntryDto[];
  prerequisites: ConceptNodeDto[];
  dependents: ConceptNodeDto[];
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

export interface CreateLectureRequest {
  weekNumber: number;
  title: string;
  scheduledAt?: string | null;
  status?: LectureStatus;
  slideStartPage?: number | null;
  slideEndPage?: number | null;
  notes?: string;
}

export interface UpdateLectureRequest {
  weekNumber?: number;
  title?: string;
  scheduledAt?: string | null;
  status?: LectureStatus;
  slideStartPage?: number | null;
  slideEndPage?: number | null;
  notes?: string;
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

export interface CreateAssignmentRequest {
  title: string;
  dueAt?: string | null;
  weightPct?: number;
  platform?: AssignmentPlatform;
  status?: AssignmentStatus;
  notes?: string;
  conceptIds?: string[];
}

export interface UpdateAssignmentRequest {
  title?: string;
  dueAt?: string | null;
  weightPct?: number;
  platform?: AssignmentPlatform;
  status?: AssignmentStatus;
  notes?: string;
  conceptIds?: string[];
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

export interface CreateDblMilestoneRequest {
  title: string;
  dueAt?: string | null;
  ownedDeliverables?: string[];
  teamBlockers?: string[];
  status?: DblStatus;
  meetingPrepNotes?: string;
}

export interface UpdateDblMilestoneRequest {
  title?: string;
  dueAt?: string | null;
  ownedDeliverables?: string[];
  teamBlockers?: string[];
  status?: DblStatus;
  meetingPrepNotes?: string;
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

export interface CreateExamRequest {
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
  lectureIds?: string[];
  conceptIds?: string[];
}

export interface UpdateExamRequest {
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
  lectureIds?: string[];
  conceptIds?: string[];
}

export type PassRiskLevel = 'Low' | 'Medium' | 'High';

export interface ExamReadinessBreakdown {
  overallReadinessPct: number;
  weightedMasteryPct: number;
  practiceAccuracyPct: number | null;
  passRiskLevel: PassRiskLevel;
  passRiskReason: string;
  weakConceptCount: number;
  estimatedHoursTo85: number;
  summaryText: string;
}

export interface ExamReadinessResponse extends ExamReadinessBreakdown {
  examId: string;
  daysRemaining: number;
  conceptCount: number;
}

export interface ExamCourseSummary {
  id: string;
  code: string;
  name: string;
  archetype: CourseArchetype;
  targetGrade: number;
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

export interface SyntheticExamQuestion {
  ref: string;
  prompt_md: string;
  points: number;
  format?: string;
  concept_ids: string[];
  source_citations: string[];
  rubric_md: string;
}

export interface SyntheticExamPaper {
  id: string;
  examId: string;
  title: string;
  provenance: 'Synthetic';
  sourceLectureIds: string[];
  difficulty: SyntheticExamDifficulty;
  durationMinutes: number;
  paper: {
    provenance?: 'Synthetic';
    scope?: SyntheticExamScope;
    difficulty?: SyntheticExamDifficulty;
    allowedAids?: AllowedAids;
    generatedAt?: string;
    questions?: SyntheticExamQuestion[];
    [key: string]: unknown;
  };
  createdAt: string;
}

export interface EnrichedSyntheticExamPaper extends SyntheticExamPaper {
  sourceLectures: SyntheticLectureRef[];
  provenanceLabel: string;
}

export interface ExamAttemptErrorTag {
  questionRef: string;
  conceptId?: string;
  rootCause: ErrorRootCause;
  note: string;
}

export interface ExamAttemptGradedItem {
  questionRef: string;
  pointsAwarded: number;
  pointsPossible: number;
  feedbackMd: string;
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
  gradedItems: ExamAttemptGradedItem[];
  errorTags: ExamAttemptErrorTag[];
  createdAt: string;
  updatedAt: string;
}

export interface EnrichedExamAttempt extends ExamAttempt {
  sourceLabel: string;
}

export interface ExamBlueprintDetail {
  exam: Exam;
  course: ExamCourseSummary;
  coveredLectures: Lecture[];
  coveredConcepts: ConceptNodeDto[];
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

export interface MapExamQuestionsRequest {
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

export interface MapExamQuestionsResponse {
  mappings: ExamQuestionMapping[];
  updatedConcepts: ConceptNodeDto[];
  topicFrequency: ExamTopicFrequencyItem[];
  priorityDrillQueue: PriorityDrillItem[];
}

export type SyntheticExamScope = 'FullExam' | 'WeakSpotMiniMock';

export interface GenerateSyntheticExamRequest {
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

export interface StartExamAttemptRequest {
  provenance: ExamAttemptProvenance;
  mode: ExamAttemptMode;
  sourceAssetId?: string | null;
  syntheticPaperId?: string | null;
  durationLimitSec?: number;
  launchSession?: boolean;
  energyLevel?: EnergyLevel;
}

export interface StartExamAttemptResponse {
  attempt: ExamAttempt;
  session: HydratedSessionDto | null;
}

export interface ExamAttemptDetailResponse {
  attempt: ExamAttempt;
  exam: Exam | null;
  syntheticPaper: (SyntheticExamPaper & { sourceLectures?: SyntheticLectureRef[] }) | null;
  sourceAsset: MaterialAsset | null;
}

export interface CheckpointExamAttemptAnswersRequest {
  answers?: Record<string, unknown>;
  timeSpentSec?: number;
}

export interface SubmitExamAttemptRequest {
  answers?: Record<string, unknown>;
  timeSpentSec?: number;
}

export interface SubmitExamAttemptResponse {
  attempt: ExamAttempt;
  unlockedGrading: boolean;
  alreadySubmitted: boolean;
}

export interface RecordExamPostmortemRequest {
  scoreObtained: number;
  scoreMax: number;
  gradedItems: ExamAttemptGradedItem[];
  errorTags: ExamAttemptErrorTag[];
}

export interface RecordExamPostmortemResponse {
  attempt: ExamAttempt;
  downgradedConcepts: ConceptNodeDto[];
  catchUpItems: CatchUpItem[];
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

export interface UploadAssetsResponse {
  assets: MaterialAsset[];
  id?: string;
  originalFilename?: string;
  pageCount?: number;
}

export interface AssetOutlineResponse {
  assetId: string;
  filename: string;
  pageCount: number;
  textIndexStatus: TextIndexStatus;
  outline: MaterialOutlineItem[];
}

// ── Dashboard, Time Logs, Catch-Up ────────────────────────────────────────────

export interface CatchUpItem {
  id: string;
  courseId: string;
  kind: CatchUpKind;
  refType: string | null;
  refId: string | null;
  description: string;
  triageTier: TriageTier;
  estMinutes: number;
  status: CatchUpStatus;
  scheduledFor: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RankedCatchUpItem extends CatchUpItem {
  examLinked: boolean;
  prerequisiteCount: number;
  examYieldWeight: number;
}

export interface TodayQueueLecture {
  id: string;
  courseId: string;
  courseCode: string;
  courseName: string;
  weekNumber: number;
  title: string;
  scheduledAt: string | null;
  status: LectureStatus;
}

export interface TodayQueueAssignment {
  id: string;
  courseId: string;
  courseCode: string;
  title: string;
  dueAt: string;
  weightPct: number;
  platform: AssignmentPlatform;
  status: AssignmentStatus;
}

export interface TodayQueueDblMilestone {
  id: string;
  courseId: string;
  courseCode: string;
  title: string;
  dueAt: string;
  status: DblStatus;
}

export interface TodayQueueExamPrepBlock {
  examId: string;
  courseId: string;
  courseCode: string;
  title: string;
  kind: ExamKind;
  examAt: string;
  allowedAids: AllowedAids;
  status: ExamStatus;
  daysRemaining: number;
  readiness: ExamReadinessBreakdown;
}

export interface TodayQueueDueRecall {
  conceptId: string;
  courseId: string;
  courseCode: string;
  title: string;
  masteryState: MasteryState;
  nextReviewAt: string;
  examYieldWeight: number;
  retrievability?: number | null;
  stabilityDays?: number | null;
  needsRefresh?: boolean;
}

export interface StreakDayRow {
  dayDate: string;
  activeStudySec: number;
  winSessionCompleted: boolean;
  dailyGoalMet: boolean;
  freezeTokenUsed: boolean;
  freezeTokensBalance: number;
  streakCount: number;
  xpEarned: number;
}

export interface StreakSummary extends StreakDayRow {
  dailyGoalMin: number;
  totalXp: number;
}

export interface AnalyticsStreakSummary extends StreakSummary {
  nextFreezeInDays: number;
  lastActiveDayDate: string | null;
  inactiveDays: number;
  recentDays: StreakDayRow[];
}

export interface AnalyticsTriageItem extends RankedCatchUpItem {
  courseCode: string;
  courseName: string;
}

export interface AnalyticsTriageSummary {
  openCount: number;
  inactiveDays: number;
  shouldOfferTriage: boolean;
  reason: string | null;
  totalEstMinutes: number;
  items: AnalyticsTriageItem[];
  byTier: {
    Critical: AnalyticsTriageItem[];
    Important: AnalyticsTriageItem[];
    Skippable: AnalyticsTriageItem[];
  };
}

export interface AnalyticsExamReadinessItem {
  examId: string;
  courseId: string;
  courseCode: string;
  courseName: string;
  title: string;
  kind: ExamKind;
  examAt: string;
  daysRemaining: number;
  allowedAids: AllowedAids;
  passThreshold: number | null;
  conceptCount: number;
  readiness: ExamReadinessBreakdown;
  weakConcepts: Array<{
    id: string;
    title: string;
    masteryState: MasteryState;
    examYieldWeight: number;
  }>;
  passFloorAlert: {
    hasRisk: boolean;
    violatedFloors: string[];
    warning: string | null;
  };
}

export interface AnalyticsQuartileForecast {
  activeQuartileLabel: string | null;
  totalCourses: number;
  totalConcepts: number;
  solidOrExamReadyConcepts: number;
  overallMasteryPct: number;
  weeklyActiveMinutes: number;
  quartileActiveMinutes: number;
  highRiskExamCount: number;
}

export interface RecommendedWinTarget {
  courseId: string;
  courseCode: string;
  conceptId?: string;
  title: string;
  reason: string;
}

export interface AnalyticsOverviewResponse {
  generatedAt: string;
  dayDate: string;
  streak: AnalyticsStreakSummary;
  triage: AnalyticsTriageSummary;
  examReadiness: AnalyticsExamReadinessItem[];
  quartileForecast: AnalyticsQuartileForecast;
  recommendedWinTarget: RecommendedWinTarget | null;
}

export interface GamificationEventDto {
  id: string;
  kind: GamificationEventKind;
  refId: string;
  xpDelta: number;
  createdAt: string;
}

export interface WeeklyQuestDto {
  id: string;
  isoWeek: string;
  title: string;
  metricKind: WeeklyQuestMetricKind;
  targetCount: number;
  currentCount: number;
  rewardXp: number;
  completedAt: string | null;
  createdAt: string;
}

export type CourseMilestoneTier = 'Started' | 'Quarter' | 'Halfway' | 'ExamReady';

export interface CourseMilestoneProgressDto {
  courseId: string;
  courseCode: string;
  courseName: string;
  totalConcepts: number;
  solidConcepts: number;
  examReadyConcepts: number;
  masteryPct: number;
  milestoneReached: CourseMilestoneTier;
}

export interface GamificationSummaryResponse {
  totalXp: number;
  level: number;
  currentLevelXp: number;
  nextLevelXp: number;
  levelProgressPct: number;
  rankTitle: string;
  isoWeek: string;
  weeklyQuests: WeeklyQuestDto[];
  courseMilestones: CourseMilestoneProgressDto[];
  recentEvents: GamificationEventDto[];
  antiGrindNote: string;
}

export interface NotificationLogEntryDto {
  id: string;
  dedupeKey: string;
  title: string;
  body: string;
  sentAt: string;
}

export interface NotificationStatusResponse {
  enabled: boolean;
  running: boolean;
  inQuietHours: boolean;
  snoozedUntil: string | null;
  recentNotifications: NotificationLogEntryDto[];
}

export interface NotifierCheckResultResponse {
  checkedAt: string;
  skippedReason: 'disabled' | 'snoozed' | 'quiet_hours' | null;
  sent: Array<{
    dedupeKey: string;
    kind: string;
    title: string;
    body: string;
  }>;
  suppressed: Array<{
    dedupeKey: string;
    kind: string;
    reason: 'deduped' | 'delivery_failed';
    error?: string;
  }>;
}

export interface TodayStudyQueue {
  generatedAt: string;
  dayDate: string;
  todaysLectures: TodayQueueLecture[];
  urgentAssignments: TodayQueueAssignment[];
  urgentDblMilestones: TodayQueueDblMilestone[];
  examPrepBlocks: TodayQueueExamPrepBlock[];
  dueRecalls: TodayQueueDueRecall[];
  topCatchUpItem: RankedCatchUpItem | null;
  weeklyActiveMinutes: number;
  quartileActiveMinutes: number;
  streak: StreakSummary;
}

export interface TimeLogSlice {
  id: string;
  sessionId: string | null;
  courseId: string;
  activityType: ActivityType;
  startedAt: string;
  endedAt: string;
  activeSec: number;
  isManual: boolean;
  note: string;
  createdAt: string;
}

export interface TimeLogsResponse {
  logs: TimeLogSlice[];
  totalActiveSec: number;
  trackedActiveSec: number;
  manualActiveSec: number;
}

export interface ManualTimeLogRequest {
  courseId: string;
  sessionId?: string | null;
  activityType: ActivityType;
  startedAt: string;
  endedAt: string;
  activeSec: number;
  note?: string;
}

export interface CreateCatchUpRequest {
  courseId: string;
  kind: CatchUpKind;
  refType?: string | null;
  refId?: string | null;
  description: string;
  triageTier?: TriageTier;
  estMinutes?: number;
  status?: CatchUpStatus;
  scheduledFor?: string | null;
}

export interface UpdateCatchUpRequest {
  description?: string;
  triageTier?: TriageTier;
  estMinutes?: number;
  status?: CatchUpStatus;
  scheduledFor?: string | null;
  resolvedAt?: string | null;
}

export interface CatchUpTriageResponse {
  items: RankedCatchUpItem[];
  totalEstMinutes: number;
  byTier: {
    Critical: RankedCatchUpItem[];
    Important: RankedCatchUpItem[];
    Skippable: RankedCatchUpItem[];
  };
}

// ── Personal Learner Model & Aha! Journal ─────────────────────────────────────

export interface LearnerBlindSpot {
  courseCode?: string;
  domain: string;
  description: string;
  observedAt: string;
}

export interface LearnerPacingProfile {
  preferredStepMinutes: number;
  comfortableSessionMinutes: number;
  warmupConcepts: number;
}

export interface LearnerQuietHours {
  enabled: boolean;
  start: string;
  end: string;
}

export interface LearnerNotificationPrefs {
  enabled: boolean;
  deadlineLeadHours: number;
  inactivityDays: number;
}

export interface LearnerProfile {
  id: 1;
  effectivePatterns: string[];
  avoidPatterns: string[];
  blindSpots: LearnerBlindSpot[];
  pacingProfile: LearnerPacingProfile;
  dailyGoalMin: number;
  idleTimeoutSec: number;
  quietHours: LearnerQuietHours;
  notificationPrefs: LearnerNotificationPrefs;
  updatedAt: string;
}

export interface UpdateLearnerProfileRequest {
  effectivePatterns?: string[];
  avoidPatterns?: string[];
  blindSpots?: Array<{
    courseCode?: string;
    domain: string;
    description: string;
    observedAt?: string;
  }>;
  pacingProfile?: Partial<LearnerPacingProfile>;
  dailyGoalMin?: number;
  idleTimeoutSec?: number;
  quietHours?: Partial<LearnerQuietHours>;
  notificationPrefs?: Partial<LearnerNotificationPrefs>;
}

export interface EnrichedAhaEntry extends AhaEntryDto {
  courseCode: string;
  courseName: string;
  conceptTitle: string | null;
}

export interface AhaListResponse {
  entries: EnrichedAhaEntry[];
  totalCount: number;
}

export interface CreateAhaEntryRequest {
  courseId: string;
  conceptId?: string | null;
  sessionId?: string | null;
  studentInsight: string;
  triggerAnalogy: string;
}

export interface UpdateAhaEntryRequest {
  conceptId?: string | null;
  studentInsight?: string;
  triggerAnalogy?: string;
}

export interface AhaMutationResponse extends EnrichedAhaEntry {
  exportPath: string;
}

export interface DeleteAhaEntryResponse {
  deleted: boolean;
  exportPath: string;
}

export interface ExportAhaResponse {
  exportedPaths: string[];
}

// ── Sessions ──────────────────────────────────────────────────────────────────

export interface EndSessionRequest {
  summaryMd?: string;
  completedConceptIds?: string[];
  unfinishedItems?: Array<{
    kind: CatchUpKind;
    refType?: string | null;
    refId?: string | null;
    description: string;
    triageTier?: TriageTier;
    estMinutes?: number;
  }>;
  nextRecommendedSession?: Record<string, unknown> | null;
}

export interface ResolveProposalRequest {
  action: ProposalResolutionAction;
  editedPayload?: Record<string, unknown>;
}

export interface ResolveProposalResponse {
  proposal: SessionProposalDto;
  committedEntityId: string | null;
}

// ── Whiteboard Snapshots ──────────────────────────────────────────────────────

export interface ExcalidrawSceneData {
  elements: unknown[];
  appState?: Record<string, unknown>;
  files?: Record<string, unknown>;
}

export interface WhiteboardSnapshotDto {
  id: string;
  sessionId: string;
  courseId: string;
  title: string;
  sceneRelPath: string;
  pngRelPath: string;
  pngUrl: string;
  createdAt: string;
}

export interface WhiteboardSnapshotWithScene extends WhiteboardSnapshotDto {
  scene: ExcalidrawSceneData;
  pngBase64?: string;
}

export interface SessionWhiteboardSnapshotsResponse {
  snapshots: WhiteboardSnapshotDto[];
  latest: WhiteboardSnapshotWithScene | null;
}

export interface SaveWhiteboardSnapshotRequest {
  title?: string;
  scene: ExcalidrawSceneData;
  pngBase64: string;
}

// ── Code Workspaces & Sandbox Execution ───────────────────────────────────────

export interface SandboxBinaryCheckDto {
  available: boolean;
  path: string | null;
}

export interface LanguageToolchainStatusDto {
  available: boolean;
  missingBinaries: string[];
}

export interface ToolchainAvailabilityDto {
  sandboxReady: boolean;
  sandboxPrimitives: {
    bwrap: SandboxBinaryCheckDto;
    prlimit: SandboxBinaryCheckDto;
    timeout: SandboxBinaryCheckDto;
  };
  languages: Record<CodeLanguage, LanguageToolchainStatusDto>;
}

export interface CodeStarterTemplateDto {
  language: CodeLanguage;
  displayName?: string;
  filename: string;
  sourceCode: string;
}

export interface SandboxRunResultDto {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  timedOut: boolean;
  oomKilled: boolean;
  ranAt: string;
  compileError?: boolean;
  toolchainMissing?: boolean;
}

export interface CodeWorkspaceDto {
  id: string;
  sessionId: string;
  courseId: string;
  assignmentId: string | null;
  language: CodeLanguage;
  filename: string;
  sourceCode: string;
  stdinText: string;
  lastRun: SandboxRunResultDto | null;
  updatedAt: string;
}

export interface GetCodeWorkspaceResponse {
  id: string | null;
  sessionId: string;
  courseId: string;
  assignmentId: string | null;
  language: CodeLanguage;
  filename: string;
  sourceCode: string;
  stdinText: string;
  lastRun: SandboxRunResultDto | null;
  updatedAt: string | null;
  persisted: boolean;
  templates: Record<CodeLanguage, CodeStarterTemplateDto>;
  toolchains: ToolchainAvailabilityDto;
}

export interface SaveCodeWorkspaceRequest {
  language: CodeLanguage;
  filename: string;
  sourceCode: string;
  stdinText?: string;
  assignmentId?: string | null;
}

export interface RunCodeWorkspaceRequest {
  language?: CodeLanguage;
  filename?: string;
  sourceCode?: string;
  stdinText?: string;
  wallTimeoutSec?: number;
  assignmentId?: string | null;
}

export interface RunCodeWorkspaceResponse {
  workspace: CodeWorkspaceDto;
  result: SandboxRunResultDto;
}

// ── TU/e .ics Connectors ──────────────────────────────────────────────────────

export interface IcsSubscriptionDto {
  id: string;
  kind: IcsSubscriptionKind;
  label: string;
  feedUrl: string;
  courseMapping: Record<string, string>;
  lastEtag: string | null;
  lastSyncedAt: string | null;
  enabled: boolean;
  createdAt: string;
}

export interface CreateIcsSubscriptionRequest {
  kind: IcsSubscriptionKind;
  label: string;
  feedUrl: string;
  courseMapping?: Record<string, string>;
  enabled?: boolean;
}

export interface UpdateIcsSubscriptionRequest {
  label?: string;
  feedUrl?: string;
  courseMapping?: Record<string, string>;
  enabled?: boolean;
}

export interface IcsFieldChangeDto {
  field: 'title' | 'scheduledAt' | 'weekNumber' | 'dueAt' | 'examAt' | 'durationMinutes';
  before: string | number | null;
  after: string | number | null;
}

export interface ParsedIcsEventBaseDto {
  externalUid: string;
  rawUid: string;
  entityType: IcsSyncedEntityType;
  courseId: string;
  courseCode: string;
  title: string;
  contentHash: string;
  isRecurringInstance: boolean;
  isOverride: boolean;
  location: string | null;
}

export type ParsedIcsEventDto =
  | (ParsedIcsEventBaseDto & {
      entityType: 'lecture';
      scheduledAt: string;
      weekNumber: number;
    })
  | (ParsedIcsEventBaseDto & {
      entityType: 'assignment';
      dueAt: string;
      platform: 'Canvas';
    })
  | (ParsedIcsEventBaseDto & {
      entityType: 'exam';
      examAt: string;
      examKind: ExamKind;
      durationMinutes: number;
    });

export interface IcsDiffAddedItemDto {
  externalUid: string;
  entityType: IcsSyncedEntityType;
  courseId: string;
  courseCode: string;
  title: string;
  contentHash: string;
  event: ParsedIcsEventDto;
}

export interface IcsDiffUpdatedItemDto {
  externalUid: string;
  entityType: IcsSyncedEntityType;
  entityId: string;
  courseId: string;
  courseCode: string;
  title: string;
  contentHash: string;
  changes: IcsFieldChangeDto[];
  event: ParsedIcsEventDto;
}

export interface IcsDiffRemovedItemDto {
  externalUid: string;
  entityType: IcsSyncedEntityType;
  entityId: string;
  courseId: string;
  title: string;
}

export interface IcsDiffSkippedManualOverrideDto {
  externalUid: string;
  entityType: IcsSyncedEntityType;
  entityId: string;
  courseId: string;
  title: string;
  reason: 'manual_override_update' | 'manual_override_removal';
  incomingTitle?: string;
  pendingChanges?: IcsFieldChangeDto[];
}

export interface UnmatchedIcsEventDto {
  externalUid: string;
  rawUid: string;
  entityType: IcsSyncedEntityType;
  title: string;
  startAt: string;
  extractedCourseHints: string[];
  reason: 'no_course_match';
}

export interface IcsDiffResultDto {
  added: IcsDiffAddedItemDto[];
  updated: IcsDiffUpdatedItemDto[];
  removed: IcsDiffRemovedItemDto[];
  skippedManualOverrides: IcsDiffSkippedManualOverrideDto[];
  unchangedCount: number;
  unmatchedEvents: UnmatchedIcsEventDto[];
}

export interface PreviewIcsSyncRequest {
  quartileId?: string;
  forceRefresh?: boolean;
}

export interface IcsPreviewResponse {
  subscription: IcsSubscriptionDto;
  windowStart: string;
  windowEnd: string;
  etag: string | null;
  notModified: boolean;
  previewHash: string;
  diff: IcsDiffResultDto;
}

export interface ApplyIcsSyncRequest {
  confirmed: boolean;
  previewHash: string;
  quartileId?: string;
  applyRemovals?: boolean;
  selectedExternalUids?: string[];
}

export interface IcsApplyResponse {
  applied: {
    added: number;
    updated: number;
    removed: number;
    skippedManualOverrides: number;
  };
  subscription: IcsSubscriptionDto;
}

// ── Pre-Exam Cheat Sheet & Multi-Quartile Archive ─────────────────────────────

export interface ExamCheatSheetStats {
  coveredConceptCount: number;
  solidConceptCount: number;
  examReadyConceptCount: number;
  focusCheckCount: number;
  ahaCount: number;
  postMortemWarningCount: number;
  slideCitationCount: number;
}

export interface ExamCheatSheetResponse {
  examId: string;
  filePath: string;
  relativePath: string;
  filename: string;
  markdown: string;
  generatedAt: string;
  stats: ExamCheatSheetStats;
}

export type ArchiveSearchEntityType =
  | 'course'
  | 'lecture'
  | 'concept'
  | 'aha'
  | 'exam'
  | 'session';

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

export interface ArchiveQuartilesResponse {
  quartiles: ArchiveQuartileSummary[];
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

export interface ArchiveSearchResponse {
  query: string;
  totalCount: number;
  hits: ArchiveSearchHit[];
}

export interface ArchiveSearchParams {
  q?: string;
  quartileId?: string;
  academicYearId?: string;
  courseId?: string;
  archivedOnly?: boolean;
  types?: ArchiveSearchEntityType[];
  limit?: number;
}

// ── Optional LAN / Tailscale Tablet Access Guard ──────────────────────────────

export type LocalAccessAuthMode = 'none' | 'pin' | 'token' | 'pin_or_token';

export interface LocalAccessAuthStatus {
  authRequired: boolean;
  authenticated: boolean;
  bindHost: string;
  authMode: LocalAccessAuthMode;
}

export interface UnlockAccessRequest {
  pin?: string;
  token?: string;
}

export interface UnlockAccessResponse {
  authenticated: boolean;
  expiresAt: string;
}

export interface LogoutAccessResponse {
  authenticated: boolean;
}

export interface CreateWsTicketResponse {
  ticket: string;
  expiresAt: string;
}

// ── HTTP Client Helpers ───────────────────────────────────────────────────────

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function buildQuery(params: Record<string, string | number | boolean | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      sp.set(k, String(v));
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  const isFormData = typeof FormData !== 'undefined' && init?.body instanceof FormData;
  if (!isFormData && init?.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(url, {
    ...init,
    credentials: init?.credentials ?? 'include',
    headers,
  });

  if (!response.ok) {
    let code = `HTTP_${response.status}`;
    let message = response.statusText || 'Request failed';
    let details: unknown;
    try {
      const payload = (await response.json()) as {
        error?: string;
        message?: string;
        details?: unknown;
      };
      if (payload.error) code = payload.error;
      if (payload.message) message = payload.message;
      details = payload.details;
    } catch {
      // Non-JSON error body
    }
    if (
      response.status === 401 &&
      code === 'ERR_AUTH_REQUIRED' &&
      typeof window !== 'undefined'
    ) {
      window.dispatchEvent(new CustomEvent('aristotle:auth-required'));
    }
    throw new ApiError(response.status, code, message, details);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export const apiClient = {
  // Local / Tablet Access Auth
  getAuthStatus: () => requestJson<LocalAccessAuthStatus>('/api/v1/auth/status'),
  unlockAccess: (input: UnlockAccessRequest) =>
    requestJson<UnlockAccessResponse>('/api/v1/auth/unlock', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  logoutAccess: () =>
    requestJson<LogoutAccessResponse>('/api/v1/auth/logout', {
      method: 'POST',
    }),
  createWsTicket: () =>
    requestJson<CreateWsTicketResponse>('/api/v1/auth/ws-ticket', {
      method: 'POST',
    }),

  // Health & Backups
  getHealth: () => requestJson<HealthResponse>('/api/v1/health'),
  runBackup: () => requestJson<BackupRunResponse>('/api/v1/backups/run', { method: 'POST' }),

  // Quartiles
  listQuartiles: (academicYearId?: string) =>
    requestJson<Quartile[]>(`/api/v1/quartiles${buildQuery({ academicYearId })}`),
  createQuartile: (input: CreateQuartileRequest) =>
    requestJson<Quartile>('/api/v1/quartiles', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateQuartile: (id: string, patch: UpdateQuartileRequest) =>
    requestJson<Quartile>(`/api/v1/quartiles/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  archiveQuartile: (id: string) =>
    requestJson<Quartile>(`/api/v1/quartiles/${encodeURIComponent(id)}/archive`, {
      method: 'POST',
    }),

  // Courses
  listCourses: (params?: { quartileId?: string; includeArchived?: boolean }) =>
    requestJson<Course[]>(
      `/api/v1/courses${buildQuery({
        quartileId: params?.quartileId,
        includeArchived: params?.includeArchived,
      })}`
    ),
  createCourse: (input: CreateCourseRequest) =>
    requestJson<Course>('/api/v1/courses', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  getCourse: (id: string) => requestJson<Course>(`/api/v1/courses/${encodeURIComponent(id)}`),
  updateCourse: (id: string, patch: UpdateCourseRequest) =>
    requestJson<Course>(`/api/v1/courses/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteCourse: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/v1/courses/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  getCoursePassRisk: (id: string) =>
    requestJson<CoursePassRiskResponse>(`/api/v1/courses/${encodeURIComponent(id)}/pass-risk`),
  getCourseConcepts: (courseId: string, nowIso?: string) =>
    requestJson<ConceptGraphResponse>(
      `/api/v1/courses/${encodeURIComponent(courseId)}/concepts${buildQuery({ nowIso })}`
    ),
  getConceptGraph: (courseId: string, nowIso?: string) =>
    requestJson<ConceptGraphResponse>(
      `/api/v1/courses/${encodeURIComponent(courseId)}/concepts${buildQuery({ nowIso })}`
    ),
  createConcept: (courseId: string, input: CreateConceptRequest) =>
    requestJson<ConceptNodeDto>(`/api/v1/courses/${encodeURIComponent(courseId)}/concepts`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateConcept: (id: string, patch: UpdateConceptRequest) =>
    requestJson<ConceptNodeDto>(`/api/v1/concepts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteConcept: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/v1/concepts/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  getConceptDetails: (id: string, nowIso?: string) =>
    requestJson<ConceptDetailResponse>(
      `/api/v1/concepts/${encodeURIComponent(id)}${buildQuery({ nowIso })}`
    ),
  addConceptEdge: (
    courseId: string,
    input: { prerequisiteId: string; dependentId: string }
  ) =>
    requestJson<ConceptEdgeDto>(
      `/api/v1/courses/${encodeURIComponent(courseId)}/concept-edges`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),
  removeConceptEdge: (
    courseId: string,
    input: { prerequisiteId: string; dependentId: string }
  ) =>
    requestJson<{ deleted: boolean }>(
      `/api/v1/courses/${encodeURIComponent(courseId)}/concept-edges${buildQuery({
        prerequisiteId: input.prerequisiteId,
        dependentId: input.dependentId,
      })}`,
      {
        method: 'DELETE',
      }
    ),

  // Lectures
  listLectures: (courseId: string) =>
    requestJson<Lecture[]>(`/api/v1/courses/${encodeURIComponent(courseId)}/lectures`),
  createLecture: (courseId: string, input: CreateLectureRequest) =>
    requestJson<Lecture>(`/api/v1/courses/${encodeURIComponent(courseId)}/lectures`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateLecture: (id: string, patch: UpdateLectureRequest) =>
    requestJson<Lecture>(`/api/v1/lectures/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteLecture: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/v1/lectures/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Assignments
  listAssignments: (courseId: string) =>
    requestJson<Assignment[]>(`/api/v1/courses/${encodeURIComponent(courseId)}/assignments`),
  createAssignment: (courseId: string, input: CreateAssignmentRequest) =>
    requestJson<Assignment>(`/api/v1/courses/${encodeURIComponent(courseId)}/assignments`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateAssignment: (id: string, patch: UpdateAssignmentRequest) =>
    requestJson<Assignment>(`/api/v1/assignments/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteAssignment: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/v1/assignments/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // DBL Milestones
  listDblMilestones: (courseId: string) =>
    requestJson<DblMilestone[]>(`/api/v1/courses/${encodeURIComponent(courseId)}/dbl-milestones`),
  createDblMilestone: (courseId: string, input: CreateDblMilestoneRequest) =>
    requestJson<DblMilestone>(`/api/v1/courses/${encodeURIComponent(courseId)}/dbl-milestones`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateDblMilestone: (id: string, patch: UpdateDblMilestoneRequest) =>
    requestJson<DblMilestone>(`/api/v1/dbl-milestones/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteDblMilestone: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/v1/dbl-milestones/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Exams & Exam Prep Engine
  listExams: (params?: string | { courseId?: string; nowIso?: string }) => {
    const query =
      typeof params === 'string'
        ? buildQuery({ courseId: params })
        : buildQuery({ courseId: params?.courseId, nowIso: params?.nowIso });
    return requestJson<ExamSummaryItem[]>(`/api/v1/exams${query}`);
  },
  listCourseExams: (courseId: string) =>
    requestJson<Exam[]>(`/api/v1/courses/${encodeURIComponent(courseId)}/exams`),
  createExam: (courseId: string, input: CreateExamRequest) =>
    requestJson<Exam>(`/api/v1/courses/${encodeURIComponent(courseId)}/exams`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  getExam: (id: string) => requestJson<Exam>(`/api/v1/exams/${encodeURIComponent(id)}`),
  updateExam: (id: string, patch: UpdateExamRequest) =>
    requestJson<Exam>(`/api/v1/exams/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteExam: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/v1/exams/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  getExamReadiness: (id: string) =>
    requestJson<ExamReadinessResponse>(`/api/v1/exams/${encodeURIComponent(id)}/readiness`),
  getExamBlueprint: (id: string, nowIso?: string) =>
    requestJson<ExamBlueprintDetail>(
      `/api/v1/exams/${encodeURIComponent(id)}/blueprint${buildQuery({ nowIso })}`
    ),
  mapExamQuestions: (examId: string, input: MapExamQuestionsRequest) =>
    requestJson<MapExamQuestionsResponse>(
      `/api/v1/exams/${encodeURIComponent(examId)}/question-mappings`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),
  generateSyntheticExam: (examId: string, input: GenerateSyntheticExamRequest = {}) =>
    requestJson<EnrichedSyntheticExamPaper>(
      `/api/v1/exams/${encodeURIComponent(examId)}/synthetic`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),
  listExamAttempts: (examId: string) =>
    requestJson<EnrichedExamAttempt[]>(
      `/api/v1/exams/${encodeURIComponent(examId)}/attempts`
    ),
  startExamAttempt: (examId: string, input: StartExamAttemptRequest) =>
    requestJson<StartExamAttemptResponse>(
      `/api/v1/exams/${encodeURIComponent(examId)}/attempts`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),
  getExamAttempt: (attemptId: string) =>
    requestJson<ExamAttemptDetailResponse>(
      `/api/v1/exam-attempts/${encodeURIComponent(attemptId)}`
    ),
  checkpointExamAttemptAnswers: (
    attemptId: string,
    input: CheckpointExamAttemptAnswersRequest
  ) =>
    requestJson<{ attempt: ExamAttempt }>(
      `/api/v1/exam-attempts/${encodeURIComponent(attemptId)}/answers`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    ),
  submitExamAttempt: (attemptId: string, input: SubmitExamAttemptRequest = {}) =>
    requestJson<SubmitExamAttemptResponse>(
      `/api/v1/exam-attempts/${encodeURIComponent(attemptId)}/submit`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),
  recordExamPostmortem: (attemptId: string, input: RecordExamPostmortemRequest) =>
    requestJson<RecordExamPostmortemResponse>(
      `/api/v1/exam-attempts/${encodeURIComponent(attemptId)}/postmortem`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),
  generateExamCheatSheet: (examId: string, nowIso?: string) =>
    requestJson<ExamCheatSheetResponse>(
      `/api/v1/exams/${encodeURIComponent(examId)}/cheatsheet`,
      {
        method: 'POST',
        body: JSON.stringify(nowIso ? { nowIso } : {}),
      }
    ),

  // Assets
  listAssets: (
    courseId: string,
    filters?: { lectureId?: string; examId?: string; kind?: AssetKind }
  ) =>
    requestJson<MaterialAsset[]>(
      `/api/v1/courses/${encodeURIComponent(courseId)}/assets${buildQuery({
        lectureId: filters?.lectureId,
        examId: filters?.examId,
        kind: filters?.kind,
      })}`
    ),
  uploadAssets: (
    courseId: string,
    files: File[],
    opts?: { kind?: AssetKind; lectureId?: string; examId?: string }
  ) => {
    const form = new FormData();
    if (opts?.kind) form.append('kind', opts.kind);
    if (opts?.lectureId) form.append('lectureId', opts.lectureId);
    if (opts?.examId) form.append('examId', opts.examId);
    for (const file of files) {
      form.append('file', file, file.name);
    }
    return requestJson<UploadAssetsResponse>(
      `/api/v1/courses/${encodeURIComponent(courseId)}/assets`,
      {
        method: 'POST',
        body: form,
      }
    );
  },
  getAssetOutline: (id: string) =>
    requestJson<AssetOutlineResponse>(`/api/v1/assets/${encodeURIComponent(id)}/outline`),
  getAssetFileUrl: (id: string) => `/api/v1/assets/${encodeURIComponent(id)}/file`,
  getAssetPageUrl: (
    id: string,
    page: number,
    opts?: { dpi?: number; x?: number; y?: number; w?: number; h?: number }
  ) =>
    `/api/v1/assets/${encodeURIComponent(id)}/pages/${page}${buildQuery({
      dpi: opts?.dpi,
      x: opts?.x,
      y: opts?.y,
      w: opts?.w,
      h: opts?.h,
    })}`,

  // Sessions
  createSession: (input: CreateSessionRequest) =>
    requestJson<HydratedSessionDto>('/api/v1/sessions', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  listSessions: (courseId?: string) =>
    requestJson<HydratedSessionDto[]>(`/api/v1/sessions${buildQuery({ courseId })}`),
  getSession: (id: string) =>
    requestJson<HydratedSessionDto>(`/api/v1/sessions/${encodeURIComponent(id)}`),
  pauseSession: (id: string) =>
    requestJson<HydratedSessionDto>(`/api/v1/sessions/${encodeURIComponent(id)}/pause`, {
      method: 'POST',
    }),
  resumeSession: (id: string) =>
    requestJson<HydratedSessionDto>(`/api/v1/sessions/${encodeURIComponent(id)}/resume`, {
      method: 'POST',
    }),
  endSession: (id: string, input: EndSessionRequest = {}) =>
    requestJson<HydratedSessionDto>(`/api/v1/sessions/${encodeURIComponent(id)}/end`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  handoffSessionPart2: (id: string) =>
    requestJson<HydratedSessionDto>(`/api/v1/sessions/${encodeURIComponent(id)}/handoff-part2`, {
      method: 'POST',
    }),
  resolveProposal: (sessionId: string, proposalId: string, input: ResolveProposalRequest) =>
    requestJson<ResolveProposalResponse>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/proposals/${encodeURIComponent(proposalId)}/resolve`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),

  // Whiteboard Snapshots
  listWhiteboardSnapshots: (sessionId: string) =>
    requestJson<SessionWhiteboardSnapshotsResponse>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/whiteboard/snapshots`
    ),
  saveWhiteboardSnapshot: (sessionId: string, input: SaveWhiteboardSnapshotRequest) =>
    requestJson<WhiteboardSnapshotDto>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/whiteboard/snapshots`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),
  getWhiteboardSnapshot: (snapshotId: string, opts?: { includePngBase64?: boolean }) =>
    requestJson<WhiteboardSnapshotWithScene>(
      `/api/v1/whiteboard/snapshots/${encodeURIComponent(snapshotId)}${buildQuery({
        includePngBase64: opts?.includePngBase64 ? '1' : undefined,
      })}`
    ),
  getWhiteboardSnapshotPngUrl: (snapshotId: string) =>
    `/api/v1/whiteboard/snapshots/${encodeURIComponent(snapshotId)}/png`,

  // Code Workspaces
  getCodeWorkspace: (sessionId: string) =>
    requestJson<GetCodeWorkspaceResponse>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/code`
    ),
  saveCodeWorkspace: (sessionId: string, input: SaveCodeWorkspaceRequest) =>
    requestJson<CodeWorkspaceDto>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/code`,
      {
        method: 'PUT',
        body: JSON.stringify(input),
      }
    ),
  runCodeWorkspace: (sessionId: string, input: RunCodeWorkspaceRequest = {}) =>
    requestJson<RunCodeWorkspaceResponse>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/code/run`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),

  // Dashboard, Time Logs, Catch-Up
  getTodayQueue: (nowIso?: string) =>
    requestJson<TodayStudyQueue>(`/api/v1/dashboard/today${buildQuery({ nowIso })}`),
  listTimeLogs: (filters?: {
    courseId?: string;
    sessionId?: string;
    fromIso?: string;
    toIso?: string;
  }) =>
    requestJson<TimeLogsResponse>(
      `/api/v1/time-logs${buildQuery({
        courseId: filters?.courseId,
        sessionId: filters?.sessionId,
        fromIso: filters?.fromIso,
        toIso: filters?.toIso,
      })}`
    ),
  addManualTimeLog: (input: ManualTimeLogRequest) =>
    requestJson<TimeLogSlice>('/api/v1/time-logs/manual', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  listCatchUp: (filters?: {
    courseId?: string;
    status?: CatchUpStatus;
    triageTier?: TriageTier;
  }) =>
    requestJson<CatchUpItem[]>(
      `/api/v1/catchup${buildQuery({
        courseId: filters?.courseId,
        status: filters?.status,
        triageTier: filters?.triageTier,
      })}`
    ),
  createCatchUp: (input: CreateCatchUpRequest) =>
    requestJson<CatchUpItem>('/api/v1/catchup', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateCatchUp: (id: string, patch: UpdateCatchUpRequest) =>
    requestJson<CatchUpItem>(`/api/v1/catchup/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  triageCatchUp: (courseId?: string) =>
    requestJson<CatchUpTriageResponse>('/api/v1/catchup/triage', {
      method: 'POST',
      body: JSON.stringify(courseId ? { courseId } : {}),
    }),
  getAnalyticsOverview: (nowIso?: string) =>
    requestJson<AnalyticsOverviewResponse>(
      `/api/v1/analytics/overview${buildQuery({ nowIso })}`
    ),
  getGamification: (nowIso?: string) =>
    requestJson<GamificationSummaryResponse>(
      `/api/v1/gamification${buildQuery({ nowIso })}`
    ),
  getNotificationStatus: (nowIso?: string) =>
    requestJson<NotificationStatusResponse>(
      `/api/v1/notifications/status${buildQuery({ nowIso })}`
    ),
  snoozeNotifications: (minutes: number) =>
    requestJson<NotificationStatusResponse>('/api/v1/notifications/snooze', {
      method: 'POST',
      body: JSON.stringify({ minutes }),
    }),
  runNotificationCheck: (nowIso?: string) =>
    requestJson<NotifierCheckResultResponse>('/api/v1/notifications/run-check', {
      method: 'POST',
      body: JSON.stringify(nowIso ? { nowIso } : {}),
    }),

  // Personal Learner Model & Aha! Journal
  getLearnerProfile: () => requestJson<LearnerProfile>('/api/v1/learner-profile'),
  updateLearnerProfile: (patch: UpdateLearnerProfileRequest) =>
    requestJson<LearnerProfile>('/api/v1/learner-profile', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  listAhaEntries: (filters?: { courseId?: string; conceptId?: string; q?: string }) =>
    requestJson<AhaListResponse>(
      `/api/v1/aha${buildQuery({
        courseId: filters?.courseId,
        conceptId: filters?.conceptId,
        q: filters?.q,
      })}`
    ),
  createAhaEntry: (input: CreateAhaEntryRequest) =>
    requestJson<AhaMutationResponse>('/api/v1/aha', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateAhaEntry: (id: string, patch: UpdateAhaEntryRequest) =>
    requestJson<AhaMutationResponse>(`/api/v1/aha/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteAhaEntry: (id: string) =>
    requestJson<DeleteAhaEntryResponse>(`/api/v1/aha/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  exportAhaJournals: (courseId?: string) =>
    requestJson<ExportAhaResponse>('/api/v1/aha/export', {
      method: 'POST',
      body: JSON.stringify(courseId ? { courseId } : {}),
    }),

  // TU/e .ics Connectors
  listIcsSubscriptions: () => requestJson<IcsSubscriptionDto[]>('/api/v1/connectors/ics'),
  createIcsSubscription: (input: CreateIcsSubscriptionRequest) =>
    requestJson<IcsSubscriptionDto>('/api/v1/connectors/ics', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateIcsSubscription: (id: string, patch: UpdateIcsSubscriptionRequest) =>
    requestJson<IcsSubscriptionDto>(`/api/v1/connectors/ics/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteIcsSubscription: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/v1/connectors/ics/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  previewIcsSync: (id: string, input: PreviewIcsSyncRequest = {}) =>
    requestJson<IcsPreviewResponse>(`/api/v1/connectors/ics/${encodeURIComponent(id)}/preview`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  applyIcsSync: (id: string, input: ApplyIcsSyncRequest) =>
    requestJson<IcsApplyResponse>(`/api/v1/connectors/ics/${encodeURIComponent(id)}/apply`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  // Multi-Quartile Archive & Cross-Quartile Read-Only Search
  listArchiveQuartiles: () =>
    requestJson<ArchiveQuartilesResponse>('/api/v1/archive/quartiles'),
  searchArchive: (params?: ArchiveSearchParams) =>
    requestJson<ArchiveSearchResponse>(
      `/api/v1/archive/search${buildQuery({
        q: params?.q,
        quartileId: params?.quartileId,
        academicYearId: params?.academicYearId,
        courseId: params?.courseId,
        archivedOnly: params?.archivedOnly ? 'true' : undefined,
        types: params?.types && params.types.length > 0 ? params.types.join(',') : undefined,
        limit: params?.limit,
      })}`
    ),
};

// ── Reusable Typed Session WebSocket Client (auto-reconnect with backoff) ────

export type WsConnectionState = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface SessionWsClientOptions {
  baseWsUrl?: string;
  wsTicket?: string;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
}

export class SessionWsClient {
  private readonly sessionId: string;
  private readonly baseWsUrl?: string;
  private readonly wsTicket?: string;
  private readonly initialBackoffMs: number;
  private readonly maxBackoffMs: number;

  private ws: WebSocket | null = null;
  private state: WsConnectionState = 'idle';
  private closedManually = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private outboundQueue: WsClientFrame[] = [];

  private readonly frameListeners = new Set<(frame: WsServerFrame) => void>();
  private readonly stateListeners = new Set<(state: WsConnectionState) => void>();

  constructor(sessionId: string, options: SessionWsClientOptions = {}) {
    this.sessionId = sessionId;
    this.baseWsUrl = options.baseWsUrl;
    this.wsTicket = options.wsTicket;
    this.initialBackoffMs = options.initialBackoffMs ?? 500;
    this.maxBackoffMs = options.maxBackoffMs ?? 15_000;
  }

  getConnectionState(): WsConnectionState {
    return this.state;
  }

  connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.closedManually = false;
    this.openSocket();
  }

  close(): void {
    this.closedManually = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close(1000, 'Client closed');
      this.ws = null;
    }
    this.setState('closed');
  }

  send(frame: WsClientFrame): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(frame));
      return true;
    }
    this.outboundQueue.push(frame);
    return false;
  }

  subscribe(listener: (frame: WsServerFrame) => void): () => void {
    this.frameListeners.add(listener);
    return () => {
      this.frameListeners.delete(listener);
    };
  }

  subscribeState(listener: (state: WsConnectionState) => void): () => void {
    this.stateListeners.add(listener);
    listener(this.state);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  private buildUrl(): string {
    const query = this.wsTicket ? `?wsTicket=${encodeURIComponent(this.wsTicket)}` : '';
    const path = `/ws/sessions/${encodeURIComponent(this.sessionId)}${query}`;
    if (this.baseWsUrl) {
      return `${this.baseWsUrl.replace(/\/$/, '')}${path}`;
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}${path}`;
  }

  private setState(next: WsConnectionState): void {
    if (this.state === next) return;
    this.state = next;
    for (const listener of this.stateListeners) {
      listener(next);
    }
  }

  private openSocket(): void {
    this.setState(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting');
    const ws = new WebSocket(this.buildUrl());
    this.ws = ws;

    ws.addEventListener('open', () => {
      this.reconnectAttempt = 0;
      this.setState('open');
      while (this.outboundQueue.length > 0 && ws.readyState === WebSocket.OPEN) {
        const queued = this.outboundQueue.shift();
        if (queued) {
          ws.send(JSON.stringify(queued));
        }
      }
    });

    ws.addEventListener('message', (event) => {
      if (typeof event.data !== 'string') return;
      let json: unknown;
      try {
        json = JSON.parse(event.data);
      } catch {
        return;
      }
      const parsed = WsServerFrameSchema.safeParse(json);
      if (!parsed.success) return;
      for (const listener of this.frameListeners) {
        listener(parsed.data);
      }
    });

    ws.addEventListener('close', (event) => {
      this.ws = null;
      if (this.closedManually || event.code === 4404) {
        this.setState('closed');
        return;
      }
      this.scheduleReconnect();
    });

    ws.addEventListener('error', () => {
      // Browser fires close right after error; close handler schedules reconnect.
    });
  }

  private scheduleReconnect(): void {
    this.setState('reconnecting');
    const exponential = this.initialBackoffMs * Math.pow(2, this.reconnectAttempt);
    const delay = Math.min(this.maxBackoffMs, exponential);
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closedManually) {
        this.openSocket();
      }
    }, delay);
  }
}
