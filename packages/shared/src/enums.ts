import { z } from 'zod';

export const QUARTILE_STATUSES = ['Active', 'Upcoming', 'Archived'] as const;
export const QuartileStatusSchema = z.enum(QUARTILE_STATUSES);
export type QuartileStatus = z.infer<typeof QuartileStatusSchema>;

export const COURSE_ARCHETYPES = [
  'MathTheory',
  'ProgrammingSystems',
  'Hybrid',
  'DblGroupProject',
] as const;
export const CourseArchetypeSchema = z.enum(COURSE_ARCHETYPES);
export type CourseArchetype = z.infer<typeof CourseArchetypeSchema>;

export const CODE_LANGUAGES = ['python', 'java', 'c', 'cpp', 'sql'] as const;
export const CodeLanguageSchema = z.enum(CODE_LANGUAGES);
export type CodeLanguage = z.infer<typeof CodeLanguageSchema>;

export const LECTURE_STATUSES = [
  'Planned',
  'Attended',
  'Missed',
  'Studied',
  'PartiallyStudied',
] as const;
export const LectureStatusSchema = z.enum(LECTURE_STATUSES);
export type LectureStatus = z.infer<typeof LectureStatusSchema>;

export const ASSET_KINDS = [
  'Slides',
  'Notes',
  'Tutorial',
  'PastExam',
  'AnswerModel',
  'FormulaSheet',
  'CodeStarter',
  'Syllabus',
  'Screenshot',
] as const;
export const AssetKindSchema = z.enum(ASSET_KINDS);
export type AssetKind = z.infer<typeof AssetKindSchema>;

export const TEXT_INDEX_STATUSES = [
  'Pending',
  'Indexed',
  'Failed',
  'NotApplicable',
] as const;
export const TextIndexStatusSchema = z.enum(TEXT_INDEX_STATUSES);
export type TextIndexStatus = z.infer<typeof TextIndexStatusSchema>;

export const MASTERY_STATES = [
  'Untouched',
  'Exposed',
  'Shaky',
  'Solid',
  'ExamReady',
] as const;
export const MasteryStateSchema = z.enum(MASTERY_STATES);
export type MasteryState = z.infer<typeof MasteryStateSchema>;

export const ASSIGNMENT_PLATFORMS = [
  'Canvas',
  'Ans',
  'CodeGrade',
  'Momotor',
  'GitLab',
  'Other',
] as const;
export const AssignmentPlatformSchema = z.enum(ASSIGNMENT_PLATFORMS);
export type AssignmentPlatform = z.infer<typeof AssignmentPlatformSchema>;

export const ASSIGNMENT_STATUSES = [
  'NotStarted',
  'InProgress',
  'Blocked',
  'Submitted',
  'Missed',
] as const;
export const AssignmentStatusSchema = z.enum(ASSIGNMENT_STATUSES);
export type AssignmentStatus = z.infer<typeof AssignmentStatusSchema>;

export const EXAM_KINDS = ['Midterm', 'Final', 'Resit', 'Quiz'] as const;
export const ExamKindSchema = z.enum(EXAM_KINDS);
export type ExamKind = z.infer<typeof ExamKindSchema>;

export const ALLOWED_AIDS = [
  'ClosedBook',
  'FormulaSheet',
  'OpenBook',
  'Laptop',
] as const;
export const AllowedAidsSchema = z.enum(ALLOWED_AIDS);
export type AllowedAids = z.infer<typeof AllowedAidsSchema>;

export const EXAM_STATUSES = [
  'Upcoming',
  'InRampUp',
  'Completed',
  'ResitNeeded',
] as const;
export const ExamStatusSchema = z.enum(EXAM_STATUSES);
export type ExamStatus = z.infer<typeof ExamStatusSchema>;

export const EXAM_FORMAT_TAGS = [
  'FormalProof',
  'MCQ',
  'AlgorithmDesign',
  'PaperCoding',
  'ShortConceptual',
] as const;
export const ExamFormatTagSchema = z.enum(EXAM_FORMAT_TAGS);
export type ExamFormatTag = z.infer<typeof ExamFormatTagSchema>;

export const DBL_STATUSES = ['Planned', 'InProgress', 'Blocked', 'Done'] as const;
export const DblStatusSchema = z.enum(DBL_STATUSES);
export type DblStatus = z.infer<typeof DblStatusSchema>;

export const SESSION_MODES = [
  'LectureLearning',
  'AssignmentCoach',
  'ExamPrepCoached',
  'ExamPrepTimedSimulation',
  'LowEnergyWin',
  'CatchUpTriage',
] as const;
export const SessionModeSchema = z.enum(SESSION_MODES);
export type SessionMode = z.infer<typeof SessionModeSchema>;

export const SESSION_STAGES = [
  'Setup',
  'WarmUp',
  'CoreWork',
  'MasteryGate',
  'NewsIntake',
  'WrapUp',
] as const;
export const SessionStageSchema = z.enum(SESSION_STAGES);
export type SessionStage = z.infer<typeof SessionStageSchema>;

/**
 * Valid stage edges per Step 0 §5.2:
 * Setup -> WarmUp | CoreWork | NewsIntake
 * WarmUp -> CoreWork | NewsIntake
 * CoreWork <-> MasteryGate
 * CoreWork -> NewsIntake
 * MasteryGate -> NewsIntake
 * NewsIntake -> WrapUp
 */
export const ALLOWED_STAGE_TRANSITIONS: Record<SessionStage, readonly SessionStage[]> = {
  Setup: ['WarmUp', 'CoreWork', 'NewsIntake'],
  WarmUp: ['CoreWork', 'NewsIntake'],
  CoreWork: ['MasteryGate', 'NewsIntake'],
  MasteryGate: ['CoreWork', 'NewsIntake'],
  NewsIntake: ['WrapUp'],
  WrapUp: [],
};

export function isValidStageTransition(from: SessionStage, to: SessionStage): boolean {
  if (from === to) {
    return true;
  }
  return ALLOWED_STAGE_TRANSITIONS[from].includes(to);
}

export const ENERGY_LEVELS = ['Low', 'Normal', 'High'] as const;
export const EnergyLevelSchema = z.enum(ENERGY_LEVELS);
export type EnergyLevel = z.infer<typeof EnergyLevelSchema>;

export const SESSION_STATUSES = [
  'Active',
  'Paused',
  'Completed',
  'Abandoned',
] as const;
export const SessionStatusSchema = z.enum(SESSION_STATUSES);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

export const TURN_ROLES = ['student', 'tutor', 'system'] as const;
export const TurnRoleSchema = z.enum(TURN_ROLES);
export type TurnRole = z.infer<typeof TurnRoleSchema>;

export const PROPOSAL_KINDS = [
  'Exam',
  'Assignment',
  'LectureUpdate',
  'DblMilestone',
  'SyllabusRule',
] as const;
export const ProposalKindSchema = z.enum(PROPOSAL_KINDS);
export type ProposalKind = z.infer<typeof ProposalKindSchema>;

export const PROPOSAL_STATUSES = [
  'Pending',
  'Confirmed',
  'Edited',
  'Dismissed',
] as const;
export const ProposalStatusSchema = z.enum(PROPOSAL_STATUSES);
export type ProposalStatus = z.infer<typeof ProposalStatusSchema>;

export const PROPOSAL_RESOLUTION_ACTIONS = [
  'Confirm',
  'Edit',
  'Dismiss',
] as const;
export const ProposalResolutionActionSchema = z.enum(PROPOSAL_RESOLUTION_ACTIONS);
export type ProposalResolutionAction = z.infer<typeof ProposalResolutionActionSchema>;

export const ACTIVITY_TYPES = [
  'Lecture',
  'Assignment',
  'ExamPrep',
  'CatchUp',
  'DblPrep',
] as const;
export const ActivityTypeSchema = z.enum(ACTIVITY_TYPES);
export type ActivityType = z.infer<typeof ActivityTypeSchema>;

export const MASTERY_CHECK_METHODS = [
  'TeachBack',
  'MiniTwist',
  'SpotFlaw',
  'ColdRecall',
  'ExamQuestion',
] as const;
export const MasteryCheckMethodSchema = z.enum(MASTERY_CHECK_METHODS);
export type MasteryCheckMethod = z.infer<typeof MasteryCheckMethodSchema>;

export const MASTERY_CHECK_OUTCOMES = ['Pass', 'Partial', 'Fail'] as const;
export const MasteryCheckOutcomeSchema = z.enum(MASTERY_CHECK_OUTCOMES);
export type MasteryCheckOutcome = z.infer<typeof MasteryCheckOutcomeSchema>;

export const CATCH_UP_KINDS = [
  'MissedLecture',
  'UnfinishedSlides',
  'DeferredAssignment',
  'FailedCheck',
  'UnreviewedExamMistake',
] as const;
export const CatchUpKindSchema = z.enum(CATCH_UP_KINDS);
export type CatchUpKind = z.infer<typeof CatchUpKindSchema>;

export const TRIAGE_TIERS = ['Critical', 'Important', 'Skippable'] as const;
export const TriageTierSchema = z.enum(TRIAGE_TIERS);
export type TriageTier = z.infer<typeof TriageTierSchema>;

export const CATCH_UP_STATUSES = [
  'Open',
  'Scheduled',
  'Resolved',
  'Dismissed',
] as const;
export const CatchUpStatusSchema = z.enum(CATCH_UP_STATUSES);
export type CatchUpStatus = z.infer<typeof CatchUpStatusSchema>;

export const ERROR_ROOT_CAUSES = [
  'ConceptGap',
  'CarelessSlip',
  'MisreadQuestion',
  'TimePressure',
  'ProofNotationGap',
] as const;
export const ErrorRootCauseSchema = z.enum(ERROR_ROOT_CAUSES);
export type ErrorRootCause = z.infer<typeof ErrorRootCauseSchema>;

export const ASSESSMENT_CATEGORIES = [
  'WeeklyQuiz',
  'Homework',
  'Lab',
  'Midterm',
  'FinalExam',
  'DblDeliverable',
] as const;
export const AssessmentCategorySchema = z.enum(ASSESSMENT_CATEGORIES);
export type AssessmentCategory = z.infer<typeof AssessmentCategorySchema>;

export const EXAM_ATTEMPT_PROVENANCES = ['PastExam', 'Synthetic'] as const;
export const ExamAttemptProvenanceSchema = z.enum(EXAM_ATTEMPT_PROVENANCES);
export type ExamAttemptProvenance = z.infer<typeof ExamAttemptProvenanceSchema>;

export const EXAM_ATTEMPT_MODES = [
  'TimedSimulation',
  'CoachedWalkthrough',
] as const;
export const ExamAttemptModeSchema = z.enum(EXAM_ATTEMPT_MODES);
export type ExamAttemptMode = z.infer<typeof ExamAttemptModeSchema>;

export const EXAM_ATTEMPT_STATUSES = [
  'InProgress',
  'Submitted',
  'Graded',
] as const;
export const ExamAttemptStatusSchema = z.enum(EXAM_ATTEMPT_STATUSES);
export type ExamAttemptStatus = z.infer<typeof ExamAttemptStatusSchema>;

export const SYNTHETIC_EXAM_DIFFICULTIES = [
  'WarmUp',
  'Standard',
  'Hard',
] as const;
export const SyntheticExamDifficultySchema = z.enum(SYNTHETIC_EXAM_DIFFICULTIES);
export type SyntheticExamDifficulty = z.infer<typeof SyntheticExamDifficultySchema>;

export const GAMIFICATION_EVENT_KINDS = [
  'MasterySolid',
  'MasteryExamReady',
  'SessionFocusBlock',
  'AhaEntry',
  'ExamAttemptCompleted',
  'QuestCompleted',
  'CatchUpResolved',
] as const;
export const GamificationEventKindSchema = z.enum(GAMIFICATION_EVENT_KINDS);
export type GamificationEventKind = z.infer<typeof GamificationEventKindSchema>;

export const WEEKLY_QUEST_METRIC_KINDS = [
  'ConceptsSolidified',
  'ExamQuestionsCompleted',
  'AhaLogged',
  'ActiveSessions',
] as const;
export const WeeklyQuestMetricKindSchema = z.enum(WEEKLY_QUEST_METRIC_KINDS);
export type WeeklyQuestMetricKind = z.infer<typeof WeeklyQuestMetricKindSchema>;

export const ICS_SUBSCRIPTION_KINDS = ['CanvasCalendar', 'MyTimetable'] as const;
export const IcsSubscriptionKindSchema = z.enum(ICS_SUBSCRIPTION_KINDS);
export type IcsSubscriptionKind = z.infer<typeof IcsSubscriptionKindSchema>;

export const ICS_SYNCED_ENTITY_TYPES = ['lecture', 'assignment', 'exam'] as const;
export const IcsSyncedEntityTypeSchema = z.enum(ICS_SYNCED_ENTITY_TYPES);
export type IcsSyncedEntityType = z.infer<typeof IcsSyncedEntityTypeSchema>;

export const LEARNER_PROFILE_ADDITION_TYPES = [
  'EffectivePattern',
  'AvoidPattern',
  'BlindSpot',
] as const;
export const LearnerProfileAdditionTypeSchema = z.enum(
  LEARNER_PROFILE_ADDITION_TYPES
);
export type LearnerProfileAdditionType = z.infer<
  typeof LearnerProfileAdditionTypeSchema
>;

export const ARISTOTLE_TOOL_NAMES = [
  'get_session_dossier',
  'get_slide_outline',
  'read_slide_page',
  'get_whiteboard_snapshot',
  'get_code_workspace',
  'get_concept_graph',
  'get_exam_blueprint',
  'upsert_lecture_concepts',
  'record_mastery_check',
  'log_aha_moment',
  'advance_hint_tier',
  'propose_academic_update',
  'add_catchup_item',
  'map_exam_questions',
  'save_synthetic_exam',
  'record_exam_postmortem',
  'update_learner_profile',
  'transition_session_stage',
  'finalize_session_wrapup',
] as const;
export const AristotleToolNameSchema = z.enum(ARISTOTLE_TOOL_NAMES);
export type AristotleToolName = z.infer<typeof AristotleToolNameSchema>;
