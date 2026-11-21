import type { GradingComponent, GradingRules } from '@aristotle/shared';

export interface RecordedGrade {
  componentId: string;
  scores: number[];
}

export interface GradingMasteryContext {
  verifiedExamMasteryPct: number;
}

export interface GradingEvaluation {
  componentAverages: Record<string, number>;
  overallWeightedGrade: number;
  passed: boolean;
  violatedFloors: string[];
  passRiskWarning: string | null;
}

const HOMEWORK_OR_QUIZ_CATEGORIES = new Set([
  'WeeklyQuiz',
  'Homework',
  'Lab',
  'DblDeliverable',
]);

function computeComponentAverage(
  component: GradingComponent,
  rawScores: number[]
): number {
  const validScores = rawScores.filter((score) => Number.isFinite(score));
  if (validScores.length === 0) {
    return 0;
  }

  const sorted = [...validScores].sort((a, b) => a - b);
  const dropCount =
    component.dropLowestK > 0 && sorted.length > component.dropLowestK
      ? component.dropLowestK
      : 0;
  const kept = sorted.slice(dropCount);

  if (kept.length === 0) {
    return 0;
  }

  const sum = kept.reduce((acc, val) => acc + val, 0);
  return sum / kept.length;
}

export function evaluateTueGrading(
  rules: GradingRules,
  grades: RecordedGrade[],
  masteryCtx?: GradingMasteryContext
): GradingEvaluation {
  const scoresByComponent = new Map<string, number[]>();
  for (const entry of grades) {
    const existing = scoresByComponent.get(entry.componentId) ?? [];
    scoresByComponent.set(entry.componentId, [...existing, ...entry.scores]);
  }

  const componentAverages: Record<string, number> = {};
  const componentsById = new Map<string, GradingComponent>();

  let weightedSum = 0;
  let totalWeightPct = 0;

  let courseworkWeightedSum = 0;
  let courseworkWeightPct = 0;

  for (const component of rules.components) {
    componentsById.set(component.id, component);
    const rawScores = scoresByComponent.get(component.id) ?? [];
    const avg = computeComponentAverage(component, rawScores);
    componentAverages[component.id] = avg;

    weightedSum += avg * component.weightPct;
    totalWeightPct += component.weightPct;

    if (
      HOMEWORK_OR_QUIZ_CATEGORIES.has(component.category) &&
      rawScores.length > 0
    ) {
      courseworkWeightedSum += avg * Math.max(1, component.weightPct);
      courseworkWeightPct += Math.max(1, component.weightPct);
    }
  }

  const overallWeightedGrade =
    totalWeightPct > 0 ? weightedSum / totalWeightPct : 0;

  const violatedFloors: string[] = [];
  let hasComponentFloor = false;

  for (const threshold of rules.passThresholds) {
    if (threshold.scope === 'component' && threshold.componentId) {
      hasComponentFloor = true;
      const component = componentsById.get(threshold.componentId);
      const componentName = component?.name ?? threshold.componentId;
      const avg = componentAverages[threshold.componentId] ?? 0;
      if (avg < threshold.minGrade) {
        violatedFloors.push(
          `${componentName} (${avg.toFixed(2)} < min ${threshold.minGrade.toFixed(1)})`
        );
      }
    } else if (threshold.scope === 'overall') {
      if (overallWeightedGrade < threshold.minGrade) {
        violatedFloors.push(
          `Overall Grade (${overallWeightedGrade.toFixed(2)} < min ${threshold.minGrade.toFixed(1)})`
        );
      }
    }
  }

  const passed =
    rules.passThresholds.length > 0
      ? violatedFloors.length === 0
      : overallWeightedGrade >= 5.5;

  const courseworkAvg =
    courseworkWeightPct > 0 ? courseworkWeightedSum / courseworkWeightPct : 0;
  const hasHighCourseworkLowExamMastery =
    hasComponentFloor &&
    courseworkAvg >= 7.0 &&
    masteryCtx !== undefined &&
    masteryCtx.verifiedExamMasteryPct < 60;

  let passRiskWarning: string | null = null;
  if (violatedFloors.length > 0 && hasHighCourseworkLowExamMastery) {
    passRiskWarning = `Hard floor violated (${violatedFloors.join('; ')}) while homework/quiz average is ${courseworkAvg.toFixed(2)} and verified exam mastery is ${masteryCtx.verifiedExamMasteryPct}% (< 60%).`;
  } else if (violatedFloors.length > 0) {
    passRiskWarning = `Pass floor violated: ${violatedFloors.join('; ')}.`;
  } else if (hasHighCourseworkLowExamMastery) {
    passRiskWarning = `Illusion-of-competence risk: Homework/quiz average is ${courseworkAvg.toFixed(2)}, but verified exam mastery is ${masteryCtx.verifiedExamMasteryPct}% (< 60%) on a course with a hard exam floor.`;
  }

  return {
    componentAverages,
    overallWeightedGrade,
    passed,
    violatedFloors,
    passRiskWarning,
  };
}
