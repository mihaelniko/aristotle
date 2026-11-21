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
    return { bg: 'var(--accent-indigo-soft)', fg: 'var(--accent-indigo)' };
  }
  return { bg: 'var(--accent-emerald-soft)', fg: 'var(--accent-emerald)' };
}

function getReadinessBarColor(pct: number): string {
  if (pct >= 80) return 'var(--accent-emerald)';
  if (pct >= 55) return 'var(--accent-indigo)';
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
      className="desk-pane p-5 space-y-4"
    >
      {/* Quartile Forecast Header Strip */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p
            className="text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-1.5"
            style={{ color: 'var(--accent-indigo)' }}
          >
            <GraduationCap className="w-3.5 h-3.5" aria-hidden="true" />
            Exam-Readiness Meter &amp; Quartile Forecast
          </p>
          <p className="text-xs mt-1" style={{ color: 'var(--ink-muted)' }}>
            {quartileForecast.activeQuartileLabel ?? 'Active quartile overview'} · Transparent
            readiness built from verified concept mastery, practice accuracy, and TU/e pass rules.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="desk-pane-subtle px-3 py-1.5 text-xs">
            <span className="font-mono-code font-semibold">
              {quartileForecast.overallMasteryPct}%
            </span>{' '}
            <span style={{ color: 'var(--ink-muted)' }}>
              ({quartileForecast.solidOrExamReadyConcepts} / {quartileForecast.totalConcepts}{' '}
              concepts solid)
            </span>
          </div>
          <div
            className="px-2.5 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1"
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
                <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                {quartileForecast.highRiskExamCount} exam
                {quartileForecast.highRiskExamCount === 1 ? '' : 's'} need focus
              </>
            ) : (
              <>
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                Pass floors on track
              </>
            )}
          </div>
        </div>
      </div>

      {/* Exam Breakdown Cards */}
      {examReadiness.length === 0 ? (
        <div className="desk-pane-subtle p-5 text-center space-y-1">
          <p className="text-sm font-medium">No upcoming exams scheduled yet</p>
          <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
            Add an upcoming midterm or final inside any course to track transparent exam readiness
            and TU/e pass floors.
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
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
                className="desk-pane-subtle p-4 space-y-3"
                data-testid={`exam-readiness-item-${exam.examId}`}
              >
                {/* Title & metadata row */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="font-mono-code text-xs font-semibold px-2 py-0.5 rounded"
                        style={{
                          backgroundColor: 'var(--accent-indigo-soft)',
                          color: 'var(--accent-indigo)',
                        }}
                      >
                        {exam.courseCode}
                      </span>
                      <span className="text-xs" style={{ color: 'var(--ink-muted)' }}>
                        {exam.kind} · {exam.daysRemaining}d remaining · {exam.allowedAids}
                      </span>
                      {exam.passThreshold !== null && (
                        <span
                          className="text-[11px] font-mono-code px-2 py-0.5 rounded"
                          style={{
                            backgroundColor: 'var(--bg-canvas)',
                            color: 'var(--ink-secondary)',
                          }}
                        >
                          Min {exam.passThreshold.toFixed(1)}
                        </span>
                      )}
                    </div>
                    <h3 className="text-sm font-semibold">{exam.title}</h3>
                  </div>

                  <div className="text-right shrink-0">
                    <span className="text-xl font-semibold font-mono-code">{overallPct}%</span>
                    <p className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                      Exam Ready
                    </p>
                  </div>
                </div>

                {/* Readiness Progress Bar */}
                <div
                  className="h-2 rounded-full overflow-hidden"
                  style={{ backgroundColor: 'var(--bg-canvas)' }}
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

                {/* Transparent 3-Component Breakdown */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
                  <div className="rounded-lg p-2.5" style={{ backgroundColor: 'var(--bg-canvas)' }}>
                    <p style={{ color: 'var(--ink-muted)' }}>1. Concept Mastery</p>
                    <p className="font-medium mt-0.5">
                      Weighted Concept Mastery: {masteryPct}%
                    </p>
                  </div>
                  <div className="rounded-lg p-2.5" style={{ backgroundColor: 'var(--bg-canvas)' }}>
                    <p style={{ color: 'var(--ink-muted)' }}>2. Practice &amp; Cold Recall</p>
                    <p className="font-medium mt-0.5">
                      {practicePct !== null
                        ? `Practice & Recall Accuracy: ${practicePct}%`
                        : 'Practice & Recall Accuracy: No attempts yet'}
                    </p>
                  </div>
                  <div className="rounded-lg p-2.5" style={{ backgroundColor: 'var(--bg-canvas)' }}>
                    <div className="flex items-center justify-between gap-1">
                      <p style={{ color: 'var(--ink-muted)' }}>3. Pass-Rule Risk</p>
                      <span
                        className="px-1.5 py-0.5 rounded text-[11px] font-semibold"
                        style={{ backgroundColor: riskStyle.bg, color: riskStyle.fg }}
                      >
                        Pass-Rule Risk: {exam.readiness.passRiskLevel}
                      </span>
                    </div>
                    <p className="text-[11px] mt-1" style={{ color: 'var(--ink-secondary)' }}>
                      {exam.readiness.passRiskReason}
                    </p>
                  </div>
                </div>

                {/* Actionable Summary */}
                <p className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>
                  {exam.readiness.summaryText}
                </p>

                {/* Calm Amber TU/e Pass-Floor Alert */}
                {showPassFloorAlert && (
                  <div
                    className="rounded-xl px-3 py-2.5 text-xs flex items-start gap-2"
                    style={{
                      backgroundColor: 'var(--accent-amber-soft)',
                      border: '1px solid color-mix(in srgb, var(--accent-amber) 35%, transparent)',
                    }}
                  >
                    <AlertTriangle
                      className="w-4 h-4 shrink-0 mt-0.5"
                      style={{ color: 'var(--accent-amber)' }}
                      aria-hidden="true"
                    />
                    <div className="space-y-0.5">
                      <p className="font-semibold" style={{ color: 'var(--accent-amber)' }}>
                        TU/e Pass-Floor Check
                      </p>
                      <p style={{ color: 'var(--ink-primary)' }}>
                        {exam.passFloorAlert.warning ?? exam.readiness.passRiskReason}
                      </p>
                    </div>
                  </div>
                )}

                {/* Weak High-Yield Concept Chips & Actions */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {exam.weakConcepts.slice(0, 4).map((concept) => (
                      <span
                        key={concept.id}
                        className="text-[11px] px-2 py-0.5 rounded-full"
                        style={{
                          backgroundColor: 'var(--bg-canvas)',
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
                        className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs no-underline"
                      >
                        Open Exam Hub
                        <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                      </Link>
                    ) : (
                      <a
                        href={`/exams/${exam.examId}`}
                        className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs no-underline"
                      >
                        Open Exam Hub
                        <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={() => onLaunchExamPrep?.(exam)}
                      className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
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
