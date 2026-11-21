import type { MasteryState } from '@aristotle/shared';

export interface ReadinessConceptInput {
  id: string;
  title?: string;
  masteryState: MasteryState;
  examYieldWeight?: number;
  nextReviewAt?: string | null;
}

export interface ReadinessAttemptInput {
  scoreObtained: number;
  scoreMax: number;
  weight?: number;
}

export interface ReadinessInput {
  concepts: ReadinessConceptInput[];
  practiceAttempts?: ReadinessAttemptInput[];
  coldRecallPassRatePct?: number | null;
  daysRemaining: number;
  passThreshold?: number | null;
  nowIso: string;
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

const MASTERY_STATE_SCORES: Record<MasteryState, number> = {
  Untouched: 0,
  Exposed: 0.25,
  Shaky: 0.45,
  Solid: 0.85,
  ExamReady: 1.0,
};

const OVERDUE_DECAY_FACTOR = 0.85;

function clampPct(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value * 100) / 100));
}

export function computeExamReadiness(
  input: ReadinessInput
): ExamReadinessBreakdown {
  const nowMs = Date.parse(input.nowIso);

  let weightedScoreSum = 0;
  let totalYieldWeight = 0;
  let weakConceptCount = 0;
  let weakHighYieldWeight = 0;
  let totalHighYieldWeight = 0;
  let rawHoursTo85 = 0;

  for (const concept of input.concepts) {
    const yieldWeight = Math.max(0, concept.examYieldWeight ?? 1.0);
    const baseScore = MASTERY_STATE_SCORES[concept.masteryState] ?? 0;

    let isOverdue = false;
    if (
      concept.nextReviewAt &&
      !Number.isNaN(nowMs) &&
      baseScore > 0
    ) {
      const reviewMs = Date.parse(concept.nextReviewAt);
      if (!Number.isNaN(reviewMs) && reviewMs <= nowMs) {
        isOverdue = true;
      }
    }

    const effectiveScore = isOverdue
      ? baseScore * OVERDUE_DECAY_FACTOR
      : baseScore;

    weightedScoreSum += effectiveScore * yieldWeight;
    totalYieldWeight += yieldWeight;

    const isWeak =
      concept.masteryState === 'Untouched' ||
      concept.masteryState === 'Exposed' ||
      concept.masteryState === 'Shaky';

    if (isWeak) {
      weakConceptCount += 1;
    }

    if (yieldWeight >= 1.0) {
      totalHighYieldWeight += yieldWeight;
      if (isWeak) {
        weakHighYieldWeight += yieldWeight;
      }
    }

    if (effectiveScore < 0.85) {
      const deficit = 0.85 - effectiveScore;
      const effortMultiplier = Math.max(0.5, Math.min(2.0, yieldWeight));
      rawHoursTo85 += deficit * 0.75 * effortMultiplier;
    }
  }

  const weightedMasteryPct =
    totalYieldWeight > 0
      ? clampPct((weightedScoreSum / totalYieldWeight) * 100)
      : 0;

  const validAttempts = (input.practiceAttempts ?? []).filter(
    (attempt) =>
      Number.isFinite(attempt.scoreObtained) &&
      Number.isFinite(attempt.scoreMax) &&
      attempt.scoreMax > 0
  );

  let practiceAccuracyPct: number | null = null;
  if (validAttempts.length > 0) {
    let attemptWeightedSum = 0;
    let attemptWeightTotal = 0;
    for (const attempt of validAttempts) {
      const w = Math.max(0.1, attempt.weight ?? 1.0);
      const pct = Math.min(
        100,
        Math.max(0, (attempt.scoreObtained / attempt.scoreMax) * 100)
      );
      attemptWeightedSum += pct * w;
      attemptWeightTotal += w;
    }
    const attemptsAvg =
      attemptWeightTotal > 0 ? attemptWeightedSum / attemptWeightTotal : 0;

    if (
      input.coldRecallPassRatePct !== undefined &&
      input.coldRecallPassRatePct !== null
    ) {
      practiceAccuracyPct = clampPct(
        attemptsAvg * 0.7 + clampPct(input.coldRecallPassRatePct) * 0.3
      );
    } else {
      practiceAccuracyPct = clampPct(attemptsAvg);
    }
  } else if (
    input.coldRecallPassRatePct !== undefined &&
    input.coldRecallPassRatePct !== null
  ) {
    practiceAccuracyPct = clampPct(input.coldRecallPassRatePct);
  }

  const overallReadinessPct =
    practiceAccuracyPct !== null
      ? clampPct(weightedMasteryPct * 0.65 + practiceAccuracyPct * 0.35)
      : weightedMasteryPct;

  const estimatedHoursTo85 =
    overallReadinessPct >= 85 || input.concepts.length === 0
      ? 0
      : Math.max(0.25, Math.round(rawHoursTo85 * 100) / 100);

  const effectivePassThreshold = input.passThreshold ?? 5.0;
  const requiredReadinessTarget = Math.min(85, effectivePassThreshold * 12);
  const weakHighYieldRatio =
    totalHighYieldWeight > 0
      ? weakHighYieldWeight / totalHighYieldWeight
      : input.concepts.length > 0
        ? weakConceptCount / input.concepts.length
        : 0;
  const daysRemaining = Math.max(0, input.daysRemaining);

  let passRiskLevel: PassRiskLevel = 'Low';
  let passRiskReason = `Low risk: ${Math.round(overallReadinessPct)}% readiness with ${daysRemaining} day(s) remaining against min threshold ${effectivePassThreshold.toFixed(1)}.`;

  if (
    (overallReadinessPct < requiredReadinessTarget &&
      (daysRemaining <= 7 || weakHighYieldRatio >= 0.5)) ||
    (daysRemaining <= 3 && overallReadinessPct < 75) ||
    (practiceAccuracyPct !== null &&
      practiceAccuracyPct < effectivePassThreshold * 10)
  ) {
    passRiskLevel = 'High';
    passRiskReason = `High risk: ${Math.round(overallReadinessPct)}% readiness (${weakConceptCount} weak concept(s)) with ${daysRemaining} day(s) remaining and min threshold ${effectivePassThreshold.toFixed(1)}.`;
  } else if (
    overallReadinessPct < 75 ||
    (weakConceptCount > 0 && daysRemaining <= 14) ||
    weakHighYieldRatio >= 0.25
  ) {
    passRiskLevel = 'Medium';
    passRiskReason = `Medium risk: ${Math.round(overallReadinessPct)}% readiness with ${weakConceptCount} concept(s) still below Solid (${daysRemaining} day(s) remaining).`;
  }

  const summaryText =
    estimatedHoursTo85 > 0
      ? `${Math.round(overallReadinessPct)}% Ready — ${weakConceptCount} concept(s) still weak (~${estimatedHoursTo85}h estimated to reach 85%).`
      : `${Math.round(overallReadinessPct)}% Ready — all concepts on track for the exam.`;

  return {
    overallReadinessPct,
    weightedMasteryPct,
    practiceAccuracyPct,
    passRiskLevel,
    passRiskReason,
    weakConceptCount,
    estimatedHoursTo85,
    summaryText,
  };
}
