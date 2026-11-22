import type {
  MasteryCheckMethod,
  MasteryCheckOutcome,
  MasteryState,
} from '@aristotle/shared';
import {
  createEmptyCard,
  fsrs,
  generatorParameters,
  Rating,
  S_MAX,
  S_MIN,
  State,
  type Card,
  type Grade,
} from 'ts-fsrs';

export const FSRS_REQUEST_RETENTION = 0.9;
export const FSRS_MAX_INTERVAL_DAYS = 120;
export const FSRS_REFRESH_THRESHOLD = 0.9;

const DAY_MS = 24 * 60 * 60 * 1000;
const VALID_FSRS_STATES = new Set<number>([
  State.New,
  State.Learning,
  State.Review,
  State.Relearning,
]);

const scheduler = fsrs(
  generatorParameters({
    enable_fuzz: false,
    enable_short_term: true,
    learning_steps: [],
    relearning_steps: [],
    request_retention: FSRS_REQUEST_RETENTION,
    maximum_interval: FSRS_MAX_INTERVAL_DAYS,
  })
);

export interface FsrsRatingInput {
  method: MasteryCheckMethod;
  outcome: MasteryCheckOutcome;
  requestedState: MasteryState;
}

export interface FsrsReviewInput {
  existingFsrsStateJson: string | null;
  method: MasteryCheckMethod;
  outcome: MasteryCheckOutcome;
  requestedState: MasteryState;
  nowIso: string;
  lastVerifiedAt?: string | null;
  currentReviewIntervalDays?: number;
  firstSolidAt?: string | null;
}

export interface FsrsScheduleResult {
  fsrsStateJson: string | null;
  nextReviewAt: string | null;
  reviewIntervalDays: number;
  stabilityDays: number;
  difficulty: number;
  reps: number;
  lapses: number;
  rating: Grade | null;
}

export interface ConceptRetrievabilityInput {
  masteryState: MasteryState;
  fsrsStateJson?: string | null;
  lastVerifiedAt?: string | null;
  nextReviewAt?: string | null;
  reviewIntervalDays?: number;
}

export interface ConceptRetrievability {
  retrievability: number | null;
  stabilityDays: number | null;
  difficulty: number | null;
  reps: number;
  lapses: number;
  isDue: boolean;
  needsRefresh: boolean;
  decayUrgency: number;
}

export interface DueRecallPrioritizable {
  id?: string;
  conceptId?: string;
  title?: string;
  masteryState: MasteryState;
  fsrsStateJson?: string | null;
  lastVerifiedAt?: string | null;
  nextReviewAt?: string | null;
  reviewIntervalDays?: number;
  examYieldWeight?: number;
  retrievability?: number | null;
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function roundMetric(value: number, decimals = 4): number {
  const scale = 10 ** decimals;
  return Math.round(value * scale) / scale;
}

function parseValidDate(raw: unknown): Date | null {
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : new Date(raw.getTime());
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const ms = Date.parse(raw);
    return Number.isNaN(ms) ? null : new Date(ms);
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

export function serializeFsrsCard(card: Card): string {
  const payload: Record<string, unknown> = {
    due: card.due.toISOString(),
    stability: card.stability,
    difficulty: card.difficulty,
    scheduled_days: card.scheduled_days,
    learning_steps: card.learning_steps ?? 0,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state,
  };
  if (card.last_review instanceof Date && !Number.isNaN(card.last_review.getTime())) {
    payload.last_review = card.last_review.toISOString();
  }
  return JSON.stringify(payload);
}

export function deserializeFsrsCard(raw: string | null | undefined): Card | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  const due = parseValidDate(record.due);
  if (!due) {
    return null;
  }

  let lastReview: Date | undefined;
  if (record.last_review !== undefined && record.last_review !== null) {
    const parsedLastReview = parseValidDate(record.last_review);
    if (!parsedLastReview) {
      return null;
    }
    lastReview = parsedLastReview;
  }

  const stability = record.stability;
  const difficulty = record.difficulty;
  const scheduledDays = record.scheduled_days;
  const learningSteps = record.learning_steps ?? 0;
  const reps = record.reps;
  const lapses = record.lapses;
  const state = record.state;

  if (
    typeof stability !== 'number' ||
    !Number.isFinite(stability) ||
    typeof difficulty !== 'number' ||
    !Number.isFinite(difficulty) ||
    typeof scheduledDays !== 'number' ||
    !Number.isFinite(scheduledDays) ||
    scheduledDays < 0 ||
    typeof learningSteps !== 'number' ||
    !Number.isInteger(learningSteps) ||
    learningSteps < 0 ||
    typeof reps !== 'number' ||
    !Number.isInteger(reps) ||
    reps < 0 ||
    typeof lapses !== 'number' ||
    !Number.isInteger(lapses) ||
    lapses < 0 ||
    typeof state !== 'number' ||
    !VALID_FSRS_STATES.has(state)
  ) {
    return null;
  }

  // Validate state-specific FSRS-6 memory bounds so ts-fsrs never throws FSRSValidationError
  if (state === State.New) {
    if (stability !== 0 || difficulty !== 0) {
      return null;
    }
  } else if (
    stability < S_MIN ||
    stability > S_MAX ||
    difficulty < 1 ||
    difficulty > 10
  ) {
    return null;
  }

  return {
    due,
    stability,
    difficulty,
    scheduled_days: scheduledDays,
    learning_steps: learningSteps,
    reps,
    lapses,
    state: state as State,
    ...(lastReview ? { last_review: lastReview } : {}),
  };
}

export function mapMasteryCheckToFsrsRating(input: FsrsRatingInput): Grade {
  if (input.outcome === 'Fail') {
    return Rating.Again;
  }
  if (input.outcome === 'Partial') {
    return Rating.Hard;
  }
  if (input.method === 'ExamQuestion' || input.requestedState === 'ExamReady') {
    return Rating.Easy;
  }
  return Rating.Good;
}

function buildSeedCard(input: FsrsReviewInput, nowMs: number, nowDate: Date): Card {
  const existing = deserializeFsrsCard(input.existingFsrsStateJson);
  if (existing) {
    if (existing.last_review && existing.last_review.getTime() > nowMs) {
      return {
        ...existing,
        last_review: nowDate,
      };
    }
    return existing;
  }

  const lastVerifiedMs = input.lastVerifiedAt ? Date.parse(input.lastVerifiedAt) : Number.NaN;
  const legacyInterval = input.currentReviewIntervalDays ?? 0;
  if (
    !Number.isNaN(lastVerifiedMs) &&
    lastVerifiedMs <= nowMs &&
    Number.isFinite(legacyInterval) &&
    legacyInterval > 0
  ) {
    const lastVerifiedDate = new Date(lastVerifiedMs);
    const stability = Math.max(0.1, legacyInterval);
    const scheduledDays = Math.min(
      FSRS_MAX_INTERVAL_DAYS,
      Math.max(1, Math.round(legacyInterval))
    );
    return {
      due: new Date(lastVerifiedMs + scheduledDays * DAY_MS),
      stability,
      difficulty: 5.0,
      scheduled_days: scheduledDays,
      learning_steps: 0,
      reps: 1,
      lapses: 0,
      state: State.Review,
      last_review: lastVerifiedDate,
    };
  }

  return createEmptyCard(nowDate);
}

export function scheduleConceptFsrsReview(input: FsrsReviewInput): FsrsScheduleResult {
  if (input.requestedState === 'Untouched') {
    return {
      fsrsStateJson: null,
      nextReviewAt: null,
      reviewIntervalDays: 0,
      stabilityDays: 0,
      difficulty: 0,
      reps: 0,
      lapses: 0,
      rating: null,
    };
  }

  const parsedNowMs = Date.parse(input.nowIso);
  const nowMs = Number.isNaN(parsedNowMs) ? Date.now() : parsedNowMs;
  const nowDate = new Date(nowMs);

  const rating = mapMasteryCheckToFsrsRating({
    method: input.method,
    outcome: input.outcome,
    requestedState: input.requestedState,
  });

  const baseCard = buildSeedCard(input, nowMs, nowDate);
  const scheduled = scheduler.next(baseCard, nowDate, rating);

  // When a concept achieves verified mastery (Solid/ExamReady) for the very first time,
  // ensure earlier same-session scaffolding attempts (Fail/Partial) do not pin initial
  // verified stability below FSRS-6's initial stability for that passing rating.
  let effectiveStability = scheduled.card.stability;
  if (
    input.firstSolidAt === null &&
    input.outcome === 'Pass' &&
    (input.requestedState === 'Solid' || input.requestedState === 'ExamReady')
  ) {
    const freshBaseline = scheduler.next(createEmptyCard(nowDate), nowDate, rating).card;
    effectiveStability = Math.max(effectiveStability, freshBaseline.stability);
  }

  const modelInterval = scheduler.model.nextInterval(
    {
      stability: effectiveStability,
      difficulty: scheduled.card.difficulty,
    },
    FSRS_REQUEST_RETENTION
  );
  const reviewIntervalDays = Math.min(
    FSRS_MAX_INTERVAL_DAYS,
    Math.max(1, Math.round(modelInterval))
  );
  const dueDate = new Date(nowMs + reviewIntervalDays * DAY_MS);

  const syncedCard: Card = {
    ...scheduled.card,
    stability: effectiveStability,
    scheduled_days: reviewIntervalDays,
    due: dueDate,
    last_review: nowDate,
  };

  return {
    fsrsStateJson: serializeFsrsCard(syncedCard),
    nextReviewAt: dueDate.toISOString(),
    reviewIntervalDays,
    stabilityDays: roundMetric(syncedCard.stability, 4),
    difficulty: roundMetric(syncedCard.difficulty, 4),
    reps: syncedCard.reps,
    lapses: syncedCard.lapses,
    rating,
  };
}

export function computeConceptRetrievability(
  concept: ConceptRetrievabilityInput,
  nowIsoStr: string
): ConceptRetrievability {
  if (concept.masteryState === 'Untouched') {
    return {
      retrievability: null,
      stabilityDays: null,
      difficulty: null,
      reps: 0,
      lapses: 0,
      isDue: false,
      needsRefresh: false,
      decayUrgency: 0,
    };
  }

  const parsedNowMs = Date.parse(nowIsoStr);
  const nowMs = Number.isNaN(parsedNowMs) ? Date.now() : parsedNowMs;

  const card = deserializeFsrsCard(concept.fsrsStateJson);
  const nextReviewMs = concept.nextReviewAt ? Date.parse(concept.nextReviewAt) : Number.NaN;
  const effectiveDueMs = !Number.isNaN(nextReviewMs)
    ? nextReviewMs
    : card
      ? card.due.getTime()
      : Number.NaN;
  const isDue = !Number.isNaN(effectiveDueMs) && effectiveDueMs <= nowMs;

  let retrievability: number | null = null;
  let stabilityDays: number | null = null;
  let difficulty: number | null = null;
  let reps = 0;
  let lapses = 0;

  if (card && card.stability > 0 && card.last_review) {
    const elapsedDays = Math.max(0, (nowMs - card.last_review.getTime()) / DAY_MS);
    const rawR = scheduler.model.forgettingCurve(
      { stability: card.stability, difficulty: card.difficulty },
      elapsedDays
    );
    retrievability = roundMetric(clampUnit(rawR), 6);
    stabilityDays = roundMetric(card.stability, 4);
    difficulty = roundMetric(card.difficulty, 4);
    reps = card.reps;
    lapses = card.lapses;
  } else if (
    concept.lastVerifiedAt &&
    typeof concept.reviewIntervalDays === 'number' &&
    Number.isFinite(concept.reviewIntervalDays) &&
    concept.reviewIntervalDays > 0
  ) {
    const lastVerifiedMs = Date.parse(concept.lastVerifiedAt);
    if (!Number.isNaN(lastVerifiedMs)) {
      const elapsedDays = Math.max(0, (nowMs - lastVerifiedMs) / DAY_MS);
      const rawR = scheduler.model.forgettingCurve(
        { stability: concept.reviewIntervalDays, difficulty: 5.0 },
        elapsedDays
      );
      retrievability = roundMetric(clampUnit(rawR), 6);
      stabilityDays = roundMetric(concept.reviewIntervalDays, 4);
    }
  }

  const isVerifiedState =
    concept.masteryState === 'Solid' || concept.masteryState === 'ExamReady';
  const belowThreshold =
    isVerifiedState && retrievability !== null && retrievability < FSRS_REFRESH_THRESHOLD;
  const needsRefresh = isDue || belowThreshold;

  const decayUrgency =
    retrievability !== null
      ? roundMetric(clampUnit(1 - retrievability), 6)
      : isDue
        ? 0.25
        : 0;

  return {
    retrievability,
    stabilityDays,
    difficulty,
    reps,
    lapses,
    isDue,
    needsRefresh,
    decayUrgency,
  };
}

export function prioritizeDueColdRecalls<T extends DueRecallPrioritizable>(
  items: readonly T[],
  nowIsoStr: string
): T[] {
  const scored = items.map((item) => {
    const metrics =
      item.retrievability !== undefined
        ? null
        : computeConceptRetrievability(
            {
              masteryState: item.masteryState,
              fsrsStateJson: item.fsrsStateJson ?? null,
              lastVerifiedAt: item.lastVerifiedAt ?? null,
              nextReviewAt: item.nextReviewAt ?? null,
              reviewIntervalDays: item.reviewIntervalDays ?? 0,
            },
            nowIsoStr
          );

    const rawProvidedR =
      typeof item.retrievability === 'number' && Number.isFinite(item.retrievability)
        ? clampUnit(item.retrievability)
        : item.retrievability === null
          ? null
          : undefined;
    const retrievability =
      rawProvidedR !== undefined ? rawProvidedR : (metrics?.retrievability ?? null);
    const rawYield =
      typeof item.examYieldWeight === 'number' && Number.isFinite(item.examYieldWeight)
        ? item.examYieldWeight
        : 1.0;
    const yieldWeight = Math.max(0.1, rawYield);
    const baseDecay =
      retrievability !== null ? clampUnit(1 - retrievability) : (metrics?.decayUrgency ?? 0.25);
    const weightedUrgency = baseDecay * yieldWeight;

    const dueMs = item.nextReviewAt ? Date.parse(item.nextReviewAt) : Number.POSITIVE_INFINITY;
    const effectiveDueMs = Number.isNaN(dueMs) ? Number.POSITIVE_INFINITY : dueMs;

    return {
      item,
      retrievability,
      yieldWeight,
      weightedUrgency,
      effectiveDueMs,
    };
  });

  scored.sort((a, b) => {
    if (Math.abs(b.weightedUrgency - a.weightedUrgency) > 1e-9) {
      return b.weightedUrgency - a.weightedUrgency;
    }

    const rA = a.retrievability ?? 1;
    const rB = b.retrievability ?? 1;
    if (Math.abs(rA - rB) > 1e-9) {
      return rA - rB;
    }

    if (a.effectiveDueMs !== b.effectiveDueMs) {
      return a.effectiveDueMs - b.effectiveDueMs;
    }

    if (b.yieldWeight !== a.yieldWeight) {
      return b.yieldWeight - a.yieldWeight;
    }

    const titleCmp = (a.item.title ?? '').localeCompare(b.item.title ?? '');
    if (titleCmp !== 0) {
      return titleCmp;
    }

    return (a.item.id ?? a.item.conceptId ?? '').localeCompare(
      b.item.id ?? b.item.conceptId ?? ''
    );
  });

  return scored.map((entry) => entry.item);
}
