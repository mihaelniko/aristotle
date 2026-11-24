import { AlertTriangle, ArrowUpRight, GraduationCap, Play, ShieldCheck } from 'lucide-react';
import { Link, useInRouterContext } from 'react-router-dom';
import type {
  AnalyticsExamReadinessItem,
  AnalyticsQuartileForecast,
} from '../../lib/api-client.js';

export interface ExamReadinessCardProps {
  examReadiness: AnalyticsExamReadinessItem[];
  quartileForecast: AnalyticsQuartileForecast;
  onLaunchExamPrep?: (exam: AnalyticsExamReadinessItem) => void;
}

function getRiskStyle(level: 'Low' | 'Medium' | 'High'): { bg: string; fg: string } {
  if (level === 'High') {
    return { bg: 'var(--accent-amber-soft)', fg: 'var(--accent-amber)' };
  }
  if (level === 'Medium') {
    return { bg: 'var(--accent-primary-soft)', fg: 'var(--accent-primary)' };
  }
  return { bg: 'var(--accent-emerald-soft)', fg: 'var(--accent-emerald)' };
}

function getReadinessBarColor(pct: number): string {
  if (pct >= 80) return 'var(--accent-emerald)';
  if (pct >= 55) return 'var(--accent-primary)';
  return 'var(--accent-amber)';
}

export function ExamReadinessCard({
  examReadiness,
  quartileForecast,
  onLaunchExamPrep,
}: ExamReadinessCardProps) {
  const inRouter = useInRouterContext();

  return (
    <section
      aria-label="Exam-Readiness Meter & Quartile Forecast"
      className="desk-pane overflow-hidden"
    >
      {/* Header Strip */}
      <div
        className="px-4 py-3 border-b flex flex-wrap items-center justify-between gap-3"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div>
          <h2 className="wb-section-heading m-0 inline-flex items-center gap-2">
            <GraduationCap
              className="w-4 h-4"
              style={{ color: 'var(--accent-primary)' }}
              aria-hidden="true"
            />
            Exam Readiness &amp; Quartile Forecast
          </h2>
          <p className="text-xs m-0 mt-0.5" style={{ color: 'var(--ink-muted)' }}>
            {quartileForecast.activeQuartileLabel ?? 'Active quartile overview'} — verified concept
            mastery, practice accuracy, and TU/e pass rules.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span style={{ color: 'var(--ink-muted)' }}>
            <strong className="font-mono-code font-semibold" style={{ color: 'var(--ink-primary)' }}>
              {quartileForecast.overallMasteryPct}%
            </strong>{' '}
            ({quartileForecast.solidOrExamReadyConcepts} / {quartileForecast.totalConcepts} concepts
            solid)
          </span>
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium"
            style={{
              backgroundColor:
                quartileForecast.highRiskExamCount > 0
                  ? 'var(--accent-amber-soft)'
                  : 'var(--accent-emerald-soft)',
              color:
                quartileForecast.highRiskExamCount > 0
                  ? 'var(--accent-amber)'
                  : 'var(--accent-emerald)',
            }}
          >
            {quartileForecast.highRiskExamCount > 0 ? (
              <>
                <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                {quartileForecast.highRiskExamCount} exam
                {quartileForecast.highRiskExamCount === 1 ? '' : 's'} need focus
              </>
            ) : (
              <>
                <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                Pass floors on track
              </>
            )}
          </span>
        </div>
      </div>

      {/* Exam Rows */}
      {examReadiness.length === 0 ? (
        <div className="px-6 py-8 text-center space-y-1">
          <p className="text-sm font-medium m-0">No upcoming exams scheduled yet</p>
          <p className="text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
            Add an upcoming midterm or final inside any course to track exam readiness and TU/e pass
            floors.
          </p>
        </div>
      ) : (
        <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
          {examReadiness.map((exam) => {
            const overallPct = Math.round(exam.readiness.overallReadinessPct);
            const masteryPct = Math.round(exam.readiness.weightedMasteryPct);
            const practicePct =
              exam.readiness.practiceAccuracyPct !== null
                ? Math.round(exam.readiness.practiceAccuracyPct)
                : null;
            const riskStyle = getRiskStyle(exam.readiness.passRiskLevel);
            const showPassFloorAlert =
              exam.passFloorAlert.hasRisk || exam.readiness.passRiskLevel === 'High';

            return (
              <article
                key={exam.examId}
                className="p-4 space-y-3"
                style={{ borderColor: 'var(--border-subtle)' }}
                data-testid={`exam-readiness-item-${exam.examId}`}
              >
                {/* Title & Percentage Row */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className="font-mono-code font-semibold"
                        style={{ color: 'var(--accent-primary)' }}
                      >
                        {exam.courseCode}
                      </span>
                      <h3 className="text-sm font-semibold m-0">{exam.title}</h3>
                      <span style={{ color: 'var(--ink-muted)' }}>
                        {exam.kind} · {exam.daysRemaining}d left · {exam.allowedAids}
                      </span>
                      {exam.passThreshold !== null && (
                        <span
                          className="font-mono-code text-[11px]"
                          style={{ color: 'var(--ink-secondary)' }}
                        >
                          Min {exam.passThreshold.toFixed(1)}
                        </span>
                      )}
                    </div>
                    <p className="text-xs m-0" style={{ color: 'var(--ink-secondary)' }}>
                      {exam.readiness.summaryText}
                    </p>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <span
                      className="text-lg font-semibold font-mono-code"
                      style={{ color: getReadinessBarColor(overallPct) }}
                    >
                      {overallPct}%
                    </span>
                    <span
                      className="px-2 py-0.5 rounded text-[11px] font-medium"
                      style={{ backgroundColor: riskStyle.bg, color: riskStyle.fg }}
                    >
                      Pass-Rule Risk: {exam.readiness.passRiskLevel}
                    </span>
                  </div>
                </div>

                {/* Slim 4px Readiness Track */}
                <div
                  className="h-1 rounded-full overflow-hidden"
                  style={{ backgroundColor: 'var(--bg-subtle)' }}
                  role="progressbar"
                  aria-label={`${exam.title} readiness`}
                  aria-valuenow={overallPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${Math.min(100, Math.max(0, overallPct))}%`,
                      backgroundColor: getReadinessBarColor(overallPct),
                    }}
                  />
                </div>

                {/* Flat 3-Column Breakdown Strip */}
                <div
                  className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-1 text-xs"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  <div
                    className="px-3 py-2 rounded-md"
                    style={{
                      backgroundColor: 'var(--bg-pane-elevated)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <p className="m-0 font-medium" style={{ color: 'var(--ink-primary)' }}>
                      Weighted Concept Mastery: {masteryPct}%
                    </p>
                  </div>

                  <div
                    className="px-3 py-2 rounded-md"
                    style={{
                      backgroundColor: 'var(--bg-pane-elevated)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <p className="m-0 font-medium" style={{ color: 'var(--ink-primary)' }}>
                      {practicePct !== null
                        ? `Practice & Recall Accuracy: ${practicePct}%`
                        : 'Practice & Recall Accuracy: No attempts yet'}
                    </p>
                  </div>

                  <div
                    className="px-3 py-2 rounded-md"
                    style={{
                      backgroundColor: 'var(--bg-pane-elevated)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <p className="m-0 text-[11px] leading-snug" style={{ color: 'var(--ink-secondary)' }}>
                      {exam.readiness.passRiskReason}
                    </p>
                  </div>
                </div>

                {/* Restrained TU/e Pass-Floor Alert */}
                {showPassFloorAlert && (
                  <div
                    className="rounded-md px-3 py-2 text-xs flex items-start gap-2"
                    style={{
                      backgroundColor: 'var(--accent-amber-soft)',
                      borderLeft: '2.5px solid var(--accent-amber)',
                    }}
                  >
                    <AlertTriangle
                      className="w-3.5 h-3.5 shrink-0 mt-0.5"
                      style={{ color: 'var(--accent-amber)' }}
                      aria-hidden="true"
                    />
                    <span style={{ color: 'var(--ink-primary)' }}>
                      <strong style={{ color: 'var(--accent-amber)' }}>TU/e Pass-Floor Check:</strong>{' '}
                      {exam.passFloorAlert.warning ?? exam.readiness.passRiskReason}
                    </span>
                  </div>
                )}

                {/* Weak High-Yield Concepts & Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {exam.weakConcepts.slice(0, 4).map((concept) => (
                      <span
                        key={concept.id}
                        className="text-[11px] px-2 py-0.5 rounded"
                        style={{
                          backgroundColor: 'var(--bg-pane-elevated)',
                          border: '1px solid var(--border-subtle)',
                          color: 'var(--ink-secondary)',
                        }}
                      >
                        {concept.title} · {concept.masteryState}
                      </span>
                    ))}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {inRouter ? (
                      <Link
                        to={`/exams/${exam.examId}`}
                        className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs no-underline"
                      >
                        Open Exam Hub
                        <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                      </Link>
                    ) : (
                      <a
                        href={`/exams/${exam.examId}`}
                        className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs no-underline"
                      >
                        Open Exam Hub
                        <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={() => onLaunchExamPrep?.(exam)}
                      className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1 text-xs cursor-pointer"
                    >
                      <Play className="w-3 h-3" aria-hidden="true" />
                      Coach Weak Spots
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
