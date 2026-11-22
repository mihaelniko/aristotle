import { z } from 'zod';
import {
  AllowedAidsSchema,
  AssetKindSchema,
  AssessmentCategorySchema,
  CourseArchetypeSchema,
  EnergyLevelSchema,
  ExamKindSchema,
  MasteryCheckMethodSchema,
  MasteryCheckOutcomeSchema,
  MasteryStateSchema,
  ProposalKindSchema,
  ProposalStatusSchema,
  SessionModeSchema,
  SessionStageSchema,
  SessionStatusSchema,
  TriageTierSchema,
  TurnRoleSchema,
} from './enums.js';

export const GradingComponentSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: AssessmentCategorySchema,
  weightPct: z.number().min(0).max(100),
  dropLowestK: z.number().int().min(0).default(0),
});
export type GradingComponent = z.infer<typeof GradingComponentSchema>;

export const GradingPassThresholdSchema = z.object({
  scope: z.enum(['component', 'overall']),
  componentId: z.string().optional(),
  minGrade: z.number().min(1).max(10),
});
export type GradingPassThreshold = z.infer<typeof GradingPassThresholdSchema>;

export const GradingRulesSchema = z.object({
  components: z.array(GradingComponentSchema),
  passThresholds: z.array(GradingPassThresholdSchema),
});
export type GradingRules = z.infer<typeof GradingRulesSchema>;

export const CreateSessionRequestSchema = z.object({
  courseId: z.string().min(1),
  mode: SessionModeSchema,
  energyLevel: EnergyLevelSchema.optional(),
  targetDurationMin: z.number().int().positive().optional(),
  linkedLectureIds: z.array(z.string()).optional(),
  targetConceptIds: z.array(z.string().min(1)).optional(),
  linkedAssignmentId: z.string().nullable().optional(),
  linkedExamId: z.string().nullable().optional(),
  linkedAttemptId: z.string().nullable().optional(),
  activeAssetId: z.string().nullable().optional(),
  activePageNumber: z.number().int().min(1).nullable().optional(),
});
export type CreateSessionRequest = z.infer<typeof CreateSessionRequestSchema>;

export const DossierCourseSummarySchema = z.object({
  id: z.string().min(1),
  code: z.string().min(1),
  name: z.string().min(1),
  archetype: CourseArchetypeSchema,
  passRulesSummary: z.string(),
});
export type DossierCourseSummary = z.infer<typeof DossierCourseSummarySchema>;

export const LearnerProfileSliceSchema = z.object({
  effectivePatterns: z.array(z.string()),
  avoidPatterns: z.array(z.string()),
  relevantBlindSpots: z.array(z.string()),
  preferredStepMinutes: z.number().positive(),
});
export type LearnerProfileSlice = z.infer<typeof LearnerProfileSliceSchema>;

export const MaterialOutlineEntrySchema = z.object({
  pageNumber: z.number().int().min(1),
  title: z.string(),
});
export type MaterialOutlineEntry = z.infer<typeof MaterialOutlineEntrySchema>;

export const DossierMaterialOutlineSchema = z.object({
  assetId: z.string().min(1),
  kind: AssetKindSchema,
  filename: z.string().min(1),
  pageCount: z.number().int().min(0),
  outline: z.array(MaterialOutlineEntrySchema),
});
export type DossierMaterialOutline = z.infer<typeof DossierMaterialOutlineSchema>;

export const DossierTargetConceptSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  masteryState: MasteryStateSchema,
  sourcePages: z.string().nullable(),
});
export type DossierTargetConcept = z.infer<typeof DossierTargetConceptSchema>;

export const DossierPrerequisiteSnapshotSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  masteryState: MasteryStateSchema,
});
export type DossierPrerequisiteSnapshot = z.infer<
  typeof DossierPrerequisiteSnapshotSchema
>;

export const DossierDueColdRecallSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  daysSinceVerified: z.number().min(0),
});
export type DossierDueColdRecall = z.infer<typeof DossierDueColdRecallSchema>;

export const DossierUpcomingDeadlineSchema = z.object({
  kind: z.enum(['Assignment', 'Exam', 'DblMilestone']),
  title: z.string(),
  dueAt: z.string(),
});
export type DossierUpcomingDeadline = z.infer<
  typeof DossierUpcomingDeadlineSchema
>;

export const DossierCatchUpSummarySchema = z.object({
  id: z.string().min(1),
  triageTier: TriageTierSchema,
  description: z.string(),
  estMinutes: z.number().int().positive(),
});
export type DossierCatchUpSummary = z.infer<typeof DossierCatchUpSummarySchema>;

export const DossierOpenCourseContextSchema = z.object({
  upcomingDeadlines14d: z.array(DossierUpcomingDeadlineSchema),
  topCatchUpItems: z.array(DossierCatchUpSummarySchema),
});
export type DossierOpenCourseContext = z.infer<
  typeof DossierOpenCourseContextSchema
>;

export const DossierLinkedAssignmentSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  hintTiers: z.record(z.string(), z.number()),
});
export type DossierLinkedAssignment = z.infer<
  typeof DossierLinkedAssignmentSchema
>;

export const DossierLinkedLectureSchema = z.object({
  id: z.string().min(1),
  weekNumber: z.number().int().min(1),
  title: z.string().min(1),
});
export type DossierLinkedLecture = z.infer<typeof DossierLinkedLectureSchema>;

export const DossierLinkedExamSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  kind: ExamKindSchema,
  allowedAids: AllowedAidsSchema,
});
export type DossierLinkedExam = z.infer<typeof DossierLinkedExamSchema>;

export const DossierExamLockContextSchema = z.object({
  examId: z.string().min(1),
  attemptId: z.string().min(1),
  allowedAids: AllowedAidsSchema,
  formulaSheetAssetId: z.string().nullable(),
  submitted: z.boolean(),
});
export type DossierExamLockContext = z.infer<
  typeof DossierExamLockContextSchema
>;

export const SessionDossierSchema = z.object({
  schemaVersion: z.literal(1),
  sessionId: z.string().min(1),
  mode: SessionModeSchema,
  stage: SessionStageSchema,
  energyLevel: EnergyLevelSchema,
  targetDurationMin: z.number().int().positive(),
  course: DossierCourseSummarySchema,
  modeContractRules: z.array(z.string()),
  learnerProfileSlice: LearnerProfileSliceSchema,
  materialOutlines: z.array(DossierMaterialOutlineSchema),
  targetConcepts: z.array(DossierTargetConceptSchema),
  prerequisiteSnapshots: z.array(DossierPrerequisiteSnapshotSchema),
  dueColdRecalls: z.array(DossierDueColdRecallSchema),
  openCourseContext: DossierOpenCourseContextSchema,
  linkedAssignment: DossierLinkedAssignmentSchema.optional(),
  linkedLectures: z.array(DossierLinkedLectureSchema).optional(),
  linkedExam: DossierLinkedExamSchema.optional(),
  examLockContext: DossierExamLockContextSchema.optional(),
});
export type SessionDossier = z.infer<typeof SessionDossierSchema>;

export const TurnAttachmentKindSchema = z.enum([
  'slide_crop',
  'slide_page',
  'whiteboard',
  'code',
]);
export type TurnAttachmentKind = z.infer<typeof TurnAttachmentKindSchema>;

export const TurnAttachmentInputSchema = z.object({
  kind: TurnAttachmentKindSchema,
  refId: z.string().optional(),
  relPath: z.string().optional(),
  mimeType: z.enum(['image/png', 'image/jpeg', 'text/plain']),
  base64Data: z.string().optional(),
  textContent: z.string().optional(),
  caption: z.string().default(''),
});
export type TurnAttachmentInput = z.infer<typeof TurnAttachmentInputSchema>;

export const TurnCitationDtoSchema = z.object({
  assetId: z.string().optional(),
  pageNumber: z.number().int().min(1),
  label: z.string(),
});
export type TurnCitationDto = z.infer<typeof TurnCitationDtoSchema>;

export const SessionTurnDtoSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  seq: z.number().int().min(1),
  role: TurnRoleSchema,
  contentMd: z.string(),
  attachments: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  citations: z.array(TurnCitationDtoSchema).optional().default([]),
  toolCalls: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  tokenEstimate: z.number().int().min(0).optional().default(0),
  createdAt: z.string(),
});
export type SessionTurnDto = z.infer<typeof SessionTurnDtoSchema>;

export const SessionProposalDtoSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().optional(),
  courseId: z.string().optional(),
  kind: ProposalKindSchema,
  summaryText: z.string(),
  payload: z.record(z.string(), z.unknown()),
  status: ProposalStatusSchema,
  resolvedPayload: z.record(z.string(), z.unknown()).nullable().optional(),
  createdAt: z.string().optional(),
  resolvedAt: z.string().nullable().optional(),
});
export type SessionProposalDto = z.infer<typeof SessionProposalDtoSchema>;

export const ConceptNodeDtoSchema = z.object({
  id: z.string().min(1),
  courseId: z.string().min(1),
  lectureId: z.string().nullable().optional(),
  title: z.string().min(1),
  summary: z.string().default(''),
  sourceAssetId: z.string().nullable().optional(),
  sourcePageStart: z.number().int().nullable().optional(),
  sourcePageEnd: z.number().int().nullable().optional(),
  masteryState: MasteryStateSchema,
  firstSolidAt: z.string().nullable().optional(),
  lastVerifiedAt: z.string().nullable().optional(),
  nextReviewAt: z.string().nullable().optional(),
  reviewIntervalDays: z.number().min(0).optional().default(0),
  fsrsStateJson: z.string().nullable().optional(),
  retrievability: z.number().min(0).max(1).nullable().optional(),
  fsrsStabilityDays: z.number().min(0).nullable().optional(),
  fsrsDifficulty: z.number().min(0).max(10).nullable().optional(),
  needsRefresh: z.boolean().optional(),
  examYieldWeight: z.number().min(0).optional().default(1),
  sortOrder: z.number().int().optional().default(0),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});
export type ConceptNodeDto = z.infer<typeof ConceptNodeDtoSchema>;

export const ConceptEdgeDtoSchema = z.object({
  courseId: z.string().min(1),
  prerequisiteId: z.string().min(1),
  dependentId: z.string().min(1),
  createdAt: z.string().optional(),
});
export type ConceptEdgeDto = z.infer<typeof ConceptEdgeDtoSchema>;

export const MasteryCheckEventDtoSchema = z.object({
  id: z.string().min(1),
  conceptId: z.string().min(1),
  sessionId: z.string().min(1),
  method: MasteryCheckMethodSchema,
  outcome: MasteryCheckOutcomeSchema,
  previousState: MasteryStateSchema,
  newState: MasteryStateSchema,
  evidenceNote: z.string(),
  createdAt: z.string(),
});
export type MasteryCheckEventDto = z.infer<typeof MasteryCheckEventDtoSchema>;

export const AhaEntryDtoSchema = z.object({
  id: z.string().min(1),
  courseId: z.string().min(1),
  conceptId: z.string().nullable().optional(),
  sessionId: z.string().nullable().optional(),
  studentInsight: z.string(),
  triggerAnalogy: z.string(),
  markdownExportRef: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string().optional(),
});
export type AhaEntryDto = z.infer<typeof AhaEntryDtoSchema>;

export const SessionAgendaItemDtoSchema = z.object({
  conceptId: z.string().min(1),
  title: z.string(),
  status: MasteryStateSchema,
});
export type SessionAgendaItemDto = z.infer<typeof SessionAgendaItemDtoSchema>;

export const HydratedSessionDtoSchema = z.object({
  id: z.string().min(1),
  courseId: z.string().min(1),
  mode: SessionModeSchema,
  stage: SessionStageSchema,
  energyLevel: EnergyLevelSchema,
  status: SessionStatusSchema,
  targetDurationMin: z.number().int().positive(),
  activeFocusSec: z.number().int().min(0),
  idleTimeoutSec: z.number().int().min(30).optional(),
  startedAt: z.string(),
  lastActivityAt: z.string().optional(),
  pausedAt: z.string().nullable().optional(),
  endedAt: z.string().nullable().optional(),
  acpSessionId: z.string().nullable().optional(),
  linkedLectureIds: z.array(z.string()).optional().default([]),
  linkedAssignmentId: z.string().nullable().optional(),
  linkedExamId: z.string().nullable().optional(),
  linkedAttemptId: z.string().nullable().optional(),
  activeAssetId: z.string().nullable().optional(),
  activePageNumber: z.number().int().nullable().optional(),
  agenda: z.array(SessionAgendaItemDtoSchema).optional().default([]),
  turns: z.array(SessionTurnDtoSchema).optional().default([]),
  proposals: z.array(SessionProposalDtoSchema).optional().default([]),
  summaryMd: z.string().optional().default(''),
  markdownExportPath: z.string().nullable().optional(),
});
export type HydratedSessionDto = z.infer<typeof HydratedSessionDtoSchema>;

export const HintTierSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
]);
export type HintTier = z.infer<typeof HintTierSchema>;
