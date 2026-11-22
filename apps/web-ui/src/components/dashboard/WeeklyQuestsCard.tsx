import { Award, CheckCircle2, RefreshCw, ShieldCheck, Sparkles, Trophy } from 'lucide-react';
import type { CourseMilestoneTier, GamificationSummaryResponse } from '../../lib/api-client.js';

export interface WeeklyQuestsCardProps {
  gamification?: GamificationSummaryResponse;
  isLoading?: boolean;
  errorMessage?: string | null;
  onRetry?: () => void;
}

const MILESTONE_STYLE: Record<CourseMilestoneTier, { bg: string; color: string }> = {
  Started: { bg: 'var(--bg-canvas)', color: 'var(--ink-muted)' },
  Quarter: { bg: 'var(--accent-sky-soft)', color: 'var(--accent-sky)' },
  Halfway: { bg: 'var(--accent-indigo-soft)', color: 'var(--accent-indigo)' },
  ExamReady: { bg: 'var(--accent-emerald-soft)', color: 'var(--accent-emerald)' },
};

export function WeeklyQuestsCard({
  gamification,
  isLoading = false,
  errorMessage = null,
  onRetry,
}: WeeklyQuestsCardProps) {
  if (isLoading && !gamification) {
    return (
      <section
        data-testid="weekly-quests-card"
        aria-label="Weekly Quests & Mastery XP"
        className="desk-pane p-5 text-xs"
        style={{ color: 'var(--ink-muted)' }}
      >
        Loading weekly quests and verified mastery XP…
      </section>
    );
  }

  if (errorMessage && !gamification) {
    return (
      <section
        data-testid="weekly-quests-card"
        aria-label="Weekly Quests & Mastery XP"
        className="desk-pane p-5"
      >
        <div
          role="alert"
          className="rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            border: '1px solid color-mix(in srgb, var(--accent-amber) 35%, transparent)',
            color: 'var(--ink-primary)',
          }}
        >
          <span>{errorMessage}</span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="desk-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" aria-hidden="true" />
              Retry
            </button>
          )}
        </div>
      </section>
    );
  }

  if (!gamification) {
    return null;
  }

  const completedCount = gamification.weeklyQuests.filter((q) => q.completedAt !== null).length;

  return (
    <section
      data-testid="weekly-quests-card"
      aria-label="Weekly Quests & Mastery XP"
      className="desk-pane p-5 space-y-4"
    >
      {/* Header Row: Level, Rank, Total XP, ISO Week */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-1.5"
              style={{ color: 'var(--ink-muted)' }}
            >
              <Trophy className="w-3.5 h-3.5" style={{ color: 'var(--accent-amber)' }} aria-hidden="true" />
              Weekly Quests &amp; Mastery XP
            </span>
            <span
              className="font-mono-code text-[11px] px-2 py-0.5 rounded-full"
              style={{
                backgroundColor: 'var(--accent-indigo-soft)',
                color: 'var(--accent-indigo)',
              }}
            >
              {gamification.isoWeek}
            </span>
          </div>

          <div className="flex flex-wrap items-baseline gap-2.5">
            <h2 className="text-lg font-semibold tracking-tight">
              Level {gamification.level} · {gamification.rankTitle}
            </h2>
            <span
              className="font-mono-code text-xs font-semibold"
              style={{ color: 'var(--accent-emerald)' }}
            >
              {gamification.totalXp} XP
            </span>
          </div>
        </div>

        <div className="text-right space-y-1 min-w-[160px]">
          <div className="flex items-center justify-between gap-3 text-[11px]">
            <span style={{ color: 'var(--ink-muted)' }}>Next level</span>
            <span className="font-mono-code font-medium" style={{ color: 'var(--ink-secondary)' }}>
              {gamification.currentLevelXp} / {gamification.nextLevelXp} XP
            </span>
          </div>
          <div
            className="h-2 rounded-full overflow-hidden"
            style={{ backgroundColor: 'var(--bg-canvas)' }}
            role="progressbar"
            aria-label="Level XP progress"
            aria-valuenow={gamification.levelProgressPct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className="h-full rounded-full transition-all"
              style={{
                width: `${Math.min(100, Math.max(0, gamification.levelProgressPct))}%`,
                backgroundColor: 'var(--accent-indigo)',
              }}
            />
          </div>
          <p className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
            {completedCount} / {gamification.weeklyQuests.length} weekly quests completed
          </p>
        </div>
      </div>

      {/* Inline non-blocking error banner if refresh failed */}
      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            border: '1px solid color-mix(in srgb, var(--accent-amber) 35%, transparent)',
            color: 'var(--ink-primary)',
          }}
        >
          <span>{errorMessage}</span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="desk-btn-secondary px-2 py-0.5 text-[11px] cursor-pointer"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* 4 Weekly Quests Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {gamification.weeklyQuests.map((quest) => {
          const isComplete = quest.completedAt !== null;
          const pct = Math.min(
            100,
            Math.round((quest.currentCount / Math.max(1, quest.targetCount)) * 100)
          );

          return (
            <div
              key={quest.id}
              className="desk-pane-subtle p-3.5 space-y-2"
              style={{
                borderColor: isComplete
                  ? 'color-mix(in srgb, var(--accent-emerald) 45%, transparent)'
                  : undefined,
              }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  {isComplete ? (
                    <CheckCircle2
                      className="w-4 h-4 shrink-0 mt-0.5"
                      style={{ color: 'var(--accent-emerald)' }}
                      aria-hidden="true"
                    />
                  ) : (
                    <Sparkles
                      className="w-4 h-4 shrink-0 mt-0.5"
                      style={{ color: 'var(--accent-indigo)' }}
                      aria-hidden="true"
                    />
                  )}
                  <p className="text-xs font-medium leading-snug">{quest.title}</p>
                </div>

                <span
                  className="font-mono-code text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0"
                  style={{
                    backgroundColor: isComplete
                      ? 'var(--accent-emerald-soft)'
                      : 'var(--accent-amber-soft)',
                    color: isComplete ? 'var(--accent-emerald)' : 'var(--accent-amber)',
                  }}
                >
                  +{quest.rewardXp} XP
                </span>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span style={{ color: isComplete ? 'var(--accent-emerald)' : 'var(--ink-muted)' }}>
                    {isComplete ? 'Completed' : 'In progress'}
                  </span>
                  <span className="font-mono-code font-medium" style={{ color: 'var(--ink-secondary)' }}>
                    {quest.currentCount} / {quest.targetCount}
                  </span>
                </div>
                <div
                  className="h-1.5 rounded-full overflow-hidden"
                  style={{ backgroundColor: 'var(--bg-canvas)' }}
                  role="progressbar"
                  aria-label={quest.title}
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: isComplete
                        ? 'var(--accent-emerald)'
                        : 'var(--accent-indigo)',
                    }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Course Milestones Pills */}
      {gamification.courseMilestones.length > 0 && (
        <div className="space-y-2 pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--ink-muted)' }}>
            <Award className="w-3.5 h-3.5" style={{ color: 'var(--accent-sky)' }} aria-hidden="true" />
            Course Mastery Milestones
          </div>
          <div className="flex flex-wrap gap-2">
            {gamification.courseMilestones.map((m) => {
              const style = MILESTONE_STYLE[m.milestoneReached] ?? MILESTONE_STYLE.Started;
              return (
                <span
                  key={m.courseId}
                  className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-lg"
                  style={{
                    backgroundColor: style.bg,
                    color: style.color,
                  }}
                >
                  <span className="font-mono-code font-semibold">{m.courseCode}</span>
                  <span>·</span>
                  <span>{m.masteryPct}%</span>
                  <span className="text-[11px] opacity-85">({m.milestoneReached})</span>
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* Anti-Grind Verification Note */}
      <div
        className="flex items-start gap-2 text-[11px] leading-relaxed pt-1 border-t"
        style={{ borderColor: 'var(--border-subtle)', color: 'var(--ink-muted)' }}
      >
        <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-0.5" style={{ color: 'var(--accent-emerald)' }} aria-hidden="true" />
        <span>{gamification.antiGrindNote}</span>
      </div>
    </section>
  );
}
