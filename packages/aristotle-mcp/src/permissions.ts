import { resolveExamFormulaSheetAssetId, type DomainStore } from '@aristotle/domain-store';
import type { AllowedAids, AristotleToolName, SessionMode } from '@aristotle/shared';

export interface SessionPermissionContext {
  mode: SessionMode;
  courseId: string;
  attemptSubmitted?: boolean;
  allowedAids?: AllowedAids;
  formulaSheetAssetId?: string | null;
}

export type PermissionDecision =
  | { allowed: true }
  | { allowed: false; code: string; message: string };

type TimedPreRule = 'allow' | 'deny' | 'aid' | 'locked';

interface ModeToolRules {
  LectureLearning: boolean;
  AssignmentCoach: boolean;
  ExamPrepCoached: boolean;
  TimedSimPre: TimedPreRule;
  TimedSimPost: boolean;
  LowEnergyWin: boolean;
  CatchUpTriage: boolean;
}

/**
 * Exact 18 x 7 Mode-Gated Permission Matrix from Architecture Spec §3.5.
 */
const PERMISSION_MATRIX: Record<AristotleToolName, ModeToolRules> = {
  get_session_dossier: {
    LectureLearning: true,
    AssignmentCoach: true,
    ExamPrepCoached: true,
    TimedSimPre: 'allow',
    TimedSimPost: true,
    LowEnergyWin: true,
    CatchUpTriage: true,
  },
  get_slide_outline: {
    LectureLearning: true,
    AssignmentCoach: true,
    ExamPrepCoached: true,
    TimedSimPre: 'aid',
    TimedSimPost: true,
    LowEnergyWin: true,
    CatchUpTriage: true,
  },
  read_slide_page: {
    LectureLearning: true,
    AssignmentCoach: true,
    ExamPrepCoached: true,
    TimedSimPre: 'aid',
    TimedSimPost: true,
    LowEnergyWin: true,
    CatchUpTriage: true,
  },
  get_whiteboard_snapshot: {
    LectureLearning: true,
    AssignmentCoach: true,
    ExamPrepCoached: true,
    TimedSimPre: 'allow',
    TimedSimPost: true,
    LowEnergyWin: true,
    CatchUpTriage: true,
  },
  get_code_workspace: {
    LectureLearning: true,
    AssignmentCoach: true,
    ExamPrepCoached: true,
    TimedSimPre: 'allow',
    TimedSimPost: true,
    LowEnergyWin: true,
    CatchUpTriage: false,
  },
  get_concept_graph: {
    LectureLearning: true,
    AssignmentCoach: true,
    ExamPrepCoached: true,
    TimedSimPre: 'deny',
    TimedSimPost: true,
    LowEnergyWin: true,
    CatchUpTriage: true,
  },
  get_exam_blueprint: {
    LectureLearning: true,
    AssignmentCoach: true,
    ExamPrepCoached: true,
    TimedSimPre: 'allow',
    TimedSimPost: true,
    LowEnergyWin: true,
    CatchUpTriage: true,
  },
  upsert_lecture_concepts: {
    LectureLearning: true,
    AssignmentCoach: false,
    ExamPrepCoached: true,
    TimedSimPre: 'deny',
    TimedSimPost: false,
    LowEnergyWin: true,
    CatchUpTriage: false,
  },
  record_mastery_check: {
    LectureLearning: true,
    AssignmentCoach: true,
    ExamPrepCoached: true,
    TimedSimPre: 'deny',
    TimedSimPost: true,
    LowEnergyWin: true,
    CatchUpTriage: false,
  },
  log_aha_moment: {
    LectureLearning: true,
    AssignmentCoach: true,
    ExamPrepCoached: true,
    TimedSimPre: 'deny',
    TimedSimPost: true,
    LowEnergyWin: true,
    CatchUpTriage: false,
  },
  advance_hint_tier: {
    LectureLearning: false,
    AssignmentCoach: true,
    ExamPrepCoached: false,
    TimedSimPre: 'deny',
    TimedSimPost: false,
    LowEnergyWin: false,
    CatchUpTriage: false,
  },
  propose_academic_update: {
    LectureLearning: true,
    AssignmentCoach: true,
    ExamPrepCoached: true,
    TimedSimPre: 'deny',
    TimedSimPost: true,
    LowEnergyWin: true,
    CatchUpTriage: true,
  },
  add_catchup_item: {
    LectureLearning: true,
    AssignmentCoach: true,
    ExamPrepCoached: true,
    TimedSimPre: 'deny',
    TimedSimPost: true,
    LowEnergyWin: true,
    CatchUpTriage: true,
  },
  map_exam_questions: {
    LectureLearning: false,
    AssignmentCoach: false,
    ExamPrepCoached: true,
    TimedSimPre: 'deny',
    TimedSimPost: true,
    LowEnergyWin: false,
    CatchUpTriage: false,
  },
  save_synthetic_exam: {
    LectureLearning: false,
    AssignmentCoach: false,
    ExamPrepCoached: true,
    TimedSimPre: 'deny',
    TimedSimPost: true,
    LowEnergyWin: false,
    CatchUpTriage: false,
  },
  record_exam_postmortem: {
    LectureLearning: false,
    AssignmentCoach: false,
    ExamPrepCoached: true,
    TimedSimPre: 'locked',
    TimedSimPost: true,
    LowEnergyWin: false,
    CatchUpTriage: false,
  },
  update_learner_profile: {
    LectureLearning: true,
    AssignmentCoach: true,
    ExamPrepCoached: true,
    TimedSimPre: 'deny',
    TimedSimPost: true,
    LowEnergyWin: true,
    CatchUpTriage: true,
  },
  transition_session_stage: {
    LectureLearning: true,
    AssignmentCoach: true,
    ExamPrepCoached: true,
    TimedSimPre: 'deny',
    TimedSimPost: true,
    LowEnergyWin: true,
    CatchUpTriage: true,
  },
  finalize_session_wrapup: {
    LectureLearning: true,
    AssignmentCoach: true,
    ExamPrepCoached: true,
    TimedSimPre: 'deny',
    TimedSimPost: true,
    LowEnergyWin: true,
    CatchUpTriage: true,
  },
};

export function checkToolPermission(
  ctx: SessionPermissionContext,
  toolName: AristotleToolName,
  args?: Record<string, unknown>
): PermissionDecision {
  const rules = PERMISSION_MATRIX[toolName];

  if (ctx.mode === 'ExamPrepTimedSimulation') {
    if (ctx.attemptSubmitted) {
      if (rules.TimedSimPost) {
        return { allowed: true };
      }
      return {
        allowed: false,
        code: 'ERR_TOOL_DISALLOWED_IN_MODE',
        message: `Tool '${toolName}' is not permitted in ExamPrepTimedSimulation (post-submit).`,
      };
    }

    switch (rules.TimedSimPre) {
      case 'allow':
        return { allowed: true };

      case 'locked':
        return {
          allowed: false,
          code: 'ERR_EXAM_NOT_SUBMITTED',
          message: `Tool '${toolName}' is locked while the timed exam attempt is still in progress.`,
        };

      case 'deny':
        return {
          allowed: false,
          code: 'ERR_TOOL_DISALLOWED_IN_MODE',
          message: `Tool '${toolName}' is disallowed during ExamPrepTimedSimulation before submission.`,
        };

      case 'aid': {
        const allowedAids = ctx.allowedAids ?? 'ClosedBook';
        if (allowedAids === 'ClosedBook') {
          return {
            allowed: false,
            code: 'ERR_ALLOWED_AIDS_DENIED',
            message: `Material access via '${toolName}' is denied under ClosedBook exam rules.`,
          };
        }
        if (allowedAids === 'FormulaSheet') {
          const requestedAssetId =
            args && typeof args.asset_id === 'string' ? args.asset_id : null;
          if (
            ctx.formulaSheetAssetId &&
            requestedAssetId !== null &&
            requestedAssetId === ctx.formulaSheetAssetId
          ) {
            return { allowed: true };
          }
          return {
            allowed: false,
            code: 'ERR_ALLOWED_AIDS_DENIED',
            message: `Under FormulaSheet exam rules, '${toolName}' may only access the designated formula sheet asset.`,
          };
        }
        // OpenBook or Laptop: course-scoped assets are allowed (cross-course isolation still checked later)
        return { allowed: true };
      }
    }
  }

  const allowed = rules[ctx.mode];
  if (allowed) {
    return { allowed: true };
  }

  return {
    allowed: false,
    code: 'ERR_TOOL_DISALLOWED_IN_MODE',
    message: `Tool '${toolName}' is not permitted in session mode '${ctx.mode}'.`,
  };
}

export interface LiveSessionState {
  permissionContext: SessionPermissionContext;
  examId: string | null;
  attemptId: string | null;
}

/**
 * Re-reads live study_sessions, exams, and exam_attempts status directly from SQLite
 * so mid-session state flips (e.g. submitting a timed exam) take effect immediately.
 */
export function resolveLivePermissionContext(
  store: DomainStore,
  sessionId: string
): LiveSessionState | null {
  const session = store.sessions.getSession(sessionId);
  if (!session) {
    return null;
  }

  let exam = session.linkedExamId ? store.academic.getExam(session.linkedExamId) : null;
  let attempt = session.linkedAttemptId
    ? store.academic.getExamAttempt(session.linkedAttemptId)
    : null;

  if (!attempt && exam) {
    const attempts = store.academic.listExamAttempts(exam.id);
    attempt = attempts.find((a) => a.sessionId === session.id) ?? null;
  }

  if (!exam && attempt) {
    exam = store.academic.getExam(attempt.examId);
  }

  const attemptSubmitted =
    attempt !== null && (attempt.status === 'Submitted' || attempt.status === 'Graded');

  return {
    permissionContext: {
      mode: session.mode,
      courseId: session.courseId,
      attemptSubmitted,
      allowedAids: exam?.allowedAids ?? 'ClosedBook',
      formulaSheetAssetId: resolveExamFormulaSheetAssetId(store, exam),
    },
    examId: exam?.id ?? session.linkedExamId ?? null,
    attemptId: attempt?.id ?? session.linkedAttemptId ?? null,
  };
}
