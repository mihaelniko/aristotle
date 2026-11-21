import type {
  MasteryCheckMethod,
  MasteryCheckOutcome,
  MasteryState,
} from '@aristotle/shared';

export interface MasteryTransitionInput {
  previousState: MasteryState;
  requestedState: MasteryState;
  method: MasteryCheckMethod;
  outcome: MasteryCheckOutcome;
  evidenceNote: string;
  firstSolidAt: string | null;
  nowIso: string;
  currentReviewIntervalDays?: number;
}

export type MasteryTransitionResult =
  | {
      ok: true;
      nextReviewAt: string;
      reviewIntervalDays: number;
      setFirstSolidAt: boolean;
    }
  | {
      ok: false;
      code: string;
      reason: string;
    };

const DAY_MS = 24 * 60 * 60 * 1000;
const FORTY_EIGHT_HOURS_MS = 48 * 60 * 60 * 1000;

const SELF_REPORT_PHRASE_REGEX =
  /\b(yeah\s+i\s+get\s+it|i\s+get\s+it|makes\s+sense|understood|i\s+understand|got\s+it|move\s+on|all\s+clear|i\s+know\s+this)\b/i;

const DEMONSTRATED_CHECK_VERB_REGEX =
  /\b(explained|solved|derived|proved|identified|traced|wrote|constructed|computed|demonstrated|walked\s+through|spotted|corrected|applied|formulated|recalled|completed|verified)\b/i;

function isSelfReportOnlyEvidence(evidenceNote: string): boolean {
  const trimmed = evidenceNote.trim();
  if (!SELF_REPORT_PHRASE_REGEX.test(trimmed)) {
    return false;
  }

  // If the note contains a self-report phrase, require an explicit demonstrated-check action
  // and at least 20 characters of substantive detail once self-report phrases are stripped.
  if (!DEMONSTRATED_CHECK_VERB_REGEX.test(trimmed)) {
    return true;
  }

  const stripped = trimmed
    .replace(
      /\b(student\s+said|student\s+says|they\s+said|he\s+said|she\s+said|yeah\s+i\s+get\s+it|i\s+get\s+it|makes\s+sense(\s+to\s+me)?|understood|i\s+understand|got\s+it|let\s+us\s+move\s+on|let's\s+move\s+on|move\s+on|all\s+clear|i\s+know\s+this)\b/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();

  return stripped.length < 20;
}

function advanceSpacedIntervalDays(currentDays: number): number {
  if (currentDays < 2) {
    return 2;
  }
  if (currentDays < 5) {
    return 5;
  }
  if (currentDays < 12) {
    return 12;
  }
  return 30;
}

export function validateMasteryTransition(
  input: MasteryTransitionInput
): MasteryTransitionResult {
  const nowMs = Date.parse(input.nowIso);
  if (Number.isNaN(nowMs)) {
    return {
      ok: false,
      code: 'ERR_INVALID_TIMESTAMP',
      reason: 'Invalid nowIso timestamp provided for mastery transition.',
    };
  }

  const trimmedEvidence = input.evidenceNote.trim();
  const requiresVerificationGate =
    input.requestedState === 'Solid' || input.requestedState === 'ExamReady';

  if (requiresVerificationGate) {
    if (input.outcome !== 'Pass') {
      return {
        ok: false,
        code: 'ERR_MASTERY_REQUIRES_PASS',
        reason: `Transition to ${input.requestedState} requires outcome='Pass' (received '${input.outcome}').`,
      };
    }

    if (trimmedEvidence.length < 20) {
      return {
        ok: false,
        code: 'ERR_INSUFFICIENT_EVIDENCE',
        reason:
          'Evidence note must be at least 20 characters describing how mastery was demonstrated.',
      };
    }

    if (isSelfReportOnlyEvidence(trimmedEvidence)) {
      return {
        ok: false,
        code: 'ERR_SELF_REPORT_ONLY',
        reason:
          'Self-report phrases ("I get it", "makes sense", "understood") are not valid mastery evidence without demonstrated verification detail.',
      };
    }
  }

  if (input.requestedState === 'ExamReady') {
    const isExamQuestionPass =
      input.method === 'ExamQuestion' && input.outcome === 'Pass';

    let isDelayedColdRecallPass = false;
    if (
      input.method === 'ColdRecall' &&
      input.outcome === 'Pass' &&
      input.firstSolidAt !== null
    ) {
      const firstSolidMs = Date.parse(input.firstSolidAt);
      if (
        !Number.isNaN(firstSolidMs) &&
        nowMs - firstSolidMs >= FORTY_EIGHT_HOURS_MS
      ) {
        isDelayedColdRecallPass = true;
      }
    }

    if (!isExamQuestionPass && !isDelayedColdRecallPass) {
      return {
        ok: false,
        code: 'ERR_EXAM_READY_GATE',
        reason:
          'ExamReady requires either an unassisted ExamQuestion Pass or a ColdRecall Pass at least 48 hours after first reaching Solid.',
      };
    }
  }

  const currentInterval = Math.max(0, input.currentReviewIntervalDays ?? 0);
  let reviewIntervalDays: number;

  if (input.requestedState === 'ExamReady') {
    reviewIntervalDays = currentInterval >= 12 ? 30 : 12;
  } else if (input.requestedState === 'Solid') {
    if (input.firstSolidAt === null && currentInterval < 2) {
      reviewIntervalDays = 2;
    } else if (input.method === 'ColdRecall') {
      const baseInterval = Math.max(currentInterval, 2);
      reviewIntervalDays = advanceSpacedIntervalDays(baseInterval);
    } else {
      reviewIntervalDays = Math.max(currentInterval, 2);
    }
  } else if (
    input.requestedState === 'Exposed' ||
    input.requestedState === 'Shaky'
  ) {
    reviewIntervalDays = 1;
  } else {
    reviewIntervalDays = 0;
  }

  const nextReviewAt = new Date(
    nowMs + reviewIntervalDays * DAY_MS
  ).toISOString();

  const setFirstSolidAt =
    (input.requestedState === 'Solid' ||
      input.requestedState === 'ExamReady') &&
    input.firstSolidAt === null;

  return {
    ok: true,
    nextReviewAt,
    reviewIntervalDays,
    setFirstSolidAt,
  };
}
