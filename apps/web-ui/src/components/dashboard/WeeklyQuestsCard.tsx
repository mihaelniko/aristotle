import { CheckCircle2, Circle, RefreshCw, ShieldCheck, Trophy } from 'lucide-react';
import type { CourseMilestoneTier, GamificationSummaryResponse } from '../../lib/api-client.js';

export interface WeeklyQuestsCardProps {
  gamification?: GamificationSummaryResponse;
  isLoading?: boolean;
  errorMessage?: string | null;
  onRetry?: () => void;
}

const MILESTONE_COLOR: Record<CourseMilestoneTier, string> = {
  Started: 'var(--ink-muted)',
  Quarter: 'var(--accent-sky)',
  Halfway: 'var(--accent-primary)',
  ExamReady: 'var(--accent-emerald)',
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
        className="desk-pane p-4 text-xs"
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
        className="desk-pane p-4"
      >
        <div
          role="alert"
          className="rounded-md p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            borderLeft: '2.5px solid var(--accent-amber)',
            color: 'var(--ink-primary)',
          }}
        >
          <span>{errorMessage}</span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs cursor-pointer"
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
      className="desk-pane overflow-hidden"
    >
      {/* Header: Level, Rank, XP Progress */}
      <div className="p-4 space-y-2.5 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex items-center justify-between gap-2">
          <span className="wb-section-heading inline-flex items-center gap-1.5">
            <Trophy className="w-3.5 h-3.5" style={{ color: 'var(--accent-amber)' }} aria-hidden="true" />
            Weekly Quests &amp; Mastery XP
          </span>
          <span className="font-mono-code text-[11px]" style={{ color: 'var(--ink-muted)' }}>
            {gamification.isoWeek}
          </span>
        </div>

        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold m-0">
            Level {gamification.level} · {gamification.rankTitle}
          </h2>
          <span className="font-mono-code text-xs font-semibold" style={{ color: 'var(--accent-emerald)' }}>
            {gamification.totalXp} XP
          </span>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--ink-muted)' }}>
            <span>
              {completedCount}/{gamification.weeklyQuests.length} quests completed
            </span>
            <span className="font-mono-code">
              {gamification.currentLevelXp} / {gamification.nextLevelXp} XP
            </span>
          </div>
          <div
            className="h-1 rounded-full overflow-hidden"
            style={{ backgroundColor: 'var(--bg-subtle)' }}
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
                backgroundColor: 'var(--accent-primary)',
              }}
            />
          </div>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="rounded-md px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs"
            style={{
              backgroundColor: 'var(--accent-amber-soft)',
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
      </div>

      {/* Hairline Quest List */}
      <ul className="divide-y m-0 p-0 list-none" style={{ borderColor: 'var(--border-subtle)' }}>
        {gamification.weeklyQuests.map((quest) => {
          const isComplete = quest.completedAt !== null;
          const pct = Math.min(
            100,
            Math.round((quest.currentCount / Math.max(1, quest.targetCount)) * 100)
          );

          return (
            <li
              key={quest.id}
              className="px-4 py-2.5 space-y-1.5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  {isComplete ? (
                    <CheckCircle2
                      className="w-3.5 h-3.5 shrink-0 mt-0.5"
                      style={{ color: 'var(--accent-emerald)' }}
                      aria-hidden="true"
                    />
                  ) : (
                    <Circle
                      className="w-3.5 h-3.5 shrink-0 mt-0.5"
                      style={{ color: 'var(--border-strong)' }}
                      aria-hidden="true"
                    />
                  )}
                  <p className="text-xs font-medium leading-snug m-0">{quest.title}</p>
                </div>

                <span
                  className="font-mono-code text-[11px] font-medium shrink-0"
                  style={{ color: isComplete ? 'var(--accent-emerald)' : 'var(--accent-amber)' }}
                >
                  +{quest.rewardXp} XP
                </span>
              </div>

              <div className="pl-5 space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span style={{ color: isComplete ? 'var(--accent-emerald)' : 'var(--ink-muted)' }}>
                    {isComplete ? 'Completed' : 'In progress'}
                  </span>
                  <span className="font-mono-code" style={{ color: 'var(--ink-secondary)' }}>
                    {quest.currentCount} / {quest.targetCount}
                  </span>
                </div>
                <div
                  className="h-1 rounded-full overflow-hidden"
                  style={{ backgroundColor: 'var(--bg-subtle)' }}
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
                        : 'var(--accent-primary)',
                    }}
                  />
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      {/* Course Milestones */}
      {gamification.courseMilestones.length > 0 && (
        <div
          className="px-4 py-3 border-t space-y-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="text-[11px] font-medium" style={{ color: 'var(--ink-muted)' }}>
            Course milestones
          </div>
          <div className="flex flex-wrap gap-1.5">
            {gamification.courseMilestones.map((m) => {
              const color = MILESTONE_COLOR[m.milestoneReached] ?? 'var(--ink-muted)';
              return (
                <span
                  key={m.courseId}
                  className="inline-flex items-center gap-1.5 text-[11px] px-2 py-0.5 rounded"
                  style={{
                    backgroundColor: 'var(--bg-pane-elevated)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--ink-secondary)',
                  }}
                >
                  <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: color }} />
                  <span className="font-mono-code font-semibold" style={{ color: 'var(--ink-primary)' }}>
                    {m.courseCode}
                  </span>
                  <span className="font-mono-code">{m.masteryPct}%</span>
                  <span style={{ color }}>({m.milestoneReached})</span>
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* Anti-Grind Verification Note */}
      <div
        className="px-4 py-2.5 border-t flex items-start gap-2 text-[11px] leading-relaxed"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--bg-pane-elevated)',
          color: 'var(--ink-muted)',
        }}
      >
        <ShieldCheck
          className="w-3.5 h-3.5 shrink-0 mt-0.5"
          style={{ color: 'var(--accent-emerald)' }}
          aria-hidden="true"
        />
        <span>{gamification.antiGrindNote}</span>
      </div>
    </section>
  );
}
