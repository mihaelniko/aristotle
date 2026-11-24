import { Flame, Shield, Sparkles, Zap } from 'lucide-react';
import type {
  AnalyticsStreakSummary,
  RecommendedWinTarget,
} from '../../lib/api-client.js';

export interface StreakFreezeWidgetProps {
  streak: AnalyticsStreakSummary;
  recommendedWinTarget: RecommendedWinTarget | null;
  onLaunchMinWin?: (target: RecommendedWinTarget | null) => void;
  launchingWin?: boolean;
}

const MAX_FREEZE_TOKENS = 2;

export function StreakFreezeWidget({
  streak,
  recommendedWinTarget,
  onLaunchMinWin,
  launchingWin = false,
}: StreakFreezeWidgetProps) {
  const activeMinutes = Math.round(streak.activeStudySec / 60);
  const dailyGoalMin = Math.max(5, streak.dailyGoalMin);
  const goalPct = streak.dailyGoalMet
    ? 100
    : Math.min(100, Math.round((activeMinutes / dailyGoalMin) * 100));
  const freezeBalance = Math.min(MAX_FREEZE_TOKENS, Math.max(0, streak.freezeTokensBalance));
  const recentSeven = streak.recentDays.slice(-7);

  return (
    <section
      aria-label="Consistency Streak & 15-Min Minimum Viable Win"
      className="desk-pane p-4 space-y-4"
    >
      {/* Top Row: Streak + Freeze Shields */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="wb-section-heading m-0">Consistency</h2>
          <div className="mt-1 space-y-0.5">
            <span className="inline-flex items-center gap-1.5 text-lg font-semibold tracking-tight font-mono-code whitespace-nowrap">
              <Flame className="w-4 h-4 shrink-0" style={{ color: 'var(--accent-amber)' }} aria-hidden="true" />
              {streak.streakCount}d streak
            </span>
            {streak.nextFreezeInDays > 0 && (
              <p className="text-[11px] m-0" style={{ color: 'var(--ink-muted)' }}>
                +1 shield in {streak.nextFreezeInDays}d
              </p>
            )}
          </div>
        </div>

        {/* Freeze Token Balance (0-2) */}
        <div className="text-right shrink-0">
          <div className="inline-flex items-center gap-1">
            {Array.from({ length: MAX_FREEZE_TOKENS }).map((_, idx) => {
              const filled = idx < freezeBalance;
              return (
                <span
                  key={idx}
                  className="w-6 h-6 rounded-md flex items-center justify-center"
                  style={{
                    backgroundColor: filled ? 'var(--accent-sky-soft)' : 'var(--bg-canvas)',
                    border: `1px solid ${filled ? 'color-mix(in srgb, var(--accent-sky) 50%, transparent)' : 'var(--border-subtle)'}`,
                    color: filled ? 'var(--accent-sky)' : 'var(--ink-muted)',
                  }}
                  title={filled ? 'Stored grace freeze shield' : 'Empty freeze shield slot'}
                >
                  <Shield className="w-3 h-3" aria-hidden="true" />
                </span>
              );
            })}
          </div>
          <p className="text-[11px] font-mono-code m-0 mt-1 whitespace-nowrap" style={{ color: 'var(--ink-muted)' }}>
            {freezeBalance} / {MAX_FREEZE_TOKENS} shields
          </p>
        </div>
      </div>

      {/* Daily Goal Progress Bar */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span style={{ color: 'var(--ink-secondary)' }}>Today&apos;s calm minimum</span>
          <span className="font-mono-code font-medium">
            {streak.winSessionCompleted
              ? 'Goal met via 15-Min Win'
              : `${activeMinutes} / ${dailyGoalMin} min`}
          </span>
        </div>
        <div
          className="h-1.5 rounded-full overflow-hidden"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
          role="progressbar"
          aria-label="Daily study goal progress"
          aria-valuenow={goalPct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className="h-full rounded-full transition-all"
            style={{
              width: `${goalPct}%`,
              backgroundColor: streak.dailyGoalMet
                ? 'var(--accent-emerald)'
                : 'var(--accent-primary)',
            }}
          />
        </div>
      </div>

      {/* Grace Shield Protection Note */}
      {streak.freezeTokenUsed && (
        <div
          className="rounded-md px-3 py-2 text-xs flex items-center gap-2"
          style={{
            backgroundColor: 'var(--accent-sky-soft)',
            color: 'var(--accent-sky)',
          }}
        >
          <Shield className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Grace shield protected your streak on a missed day — zero penalty.</span>
        </div>
      )}

      {/* Compact 7-day Rhythm Strip */}
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span style={{ color: 'var(--ink-muted)' }}>Recent 7 days</span>
        <div className="flex items-center gap-1.5" aria-label="Recent 7-day study rhythm">
          {recentSeven.length === 0 ? (
            <span style={{ color: 'var(--ink-muted)' }}>Start today&apos;s first win</span>
          ) : (
            recentSeven.map((day) => {
              const bg = day.dailyGoalMet
                ? 'var(--accent-emerald)'
                : day.freezeTokenUsed
                  ? 'var(--accent-sky)'
                  : 'var(--border-strong)';
              return (
                <span
                  key={day.dayDate}
                  className="w-2.5 h-2.5 rounded-full inline-block"
                  style={{ backgroundColor: bg }}
                  title={`${day.dayDate}: ${
                    day.dailyGoalMet
                      ? 'Goal met'
                      : day.freezeTokenUsed
                        ? 'Protected by grace shield'
                        : 'Rest day'
                  }`}
                />
              );
            })
          )}
        </div>
      </div>

      {/* Prominent One-Click 15-Min Minimum Viable Win Launcher */}
      <button
        type="button"
        data-testid="min-viable-win-btn"
        disabled={launchingWin}
        onClick={() => onLaunchMinWin?.(recommendedWinTarget)}
        className="w-full text-left rounded-md p-3 transition-colors cursor-pointer flex items-center justify-between gap-3"
        style={{
          backgroundColor: 'var(--accent-primary-soft)',
          border: '1px solid color-mix(in srgb, var(--accent-primary) 38%, transparent)',
        }}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
            <span className="text-xs font-semibold" style={{ color: 'var(--ink-primary)' }}>
              15-Min Minimum Viable Win
            </span>
          </div>
          <p className="text-[11px] m-0 mt-0.5 truncate" style={{ color: 'var(--ink-secondary)' }}>
            {recommendedWinTarget
              ? `${recommendedWinTarget.courseCode} · ${recommendedWinTarget.title}`
              : 'Jump straight into CoreWork — no heavy warm-up'}
          </p>
        </div>

        <span
          className="desk-btn-primary px-2.5 py-1 text-xs shrink-0 inline-flex items-center gap-1 whitespace-nowrap"
          aria-hidden="true"
        >
          <Sparkles className="w-3 h-3 shrink-0" />
          {launchingWin ? 'Starting…' : 'Start'}
        </span>
      </button>

      <p className="text-[11px] leading-relaxed m-0" style={{ color: 'var(--ink-muted)' }}>
        Earn 1 freeze token every 5 active days (max 2). Missing a rough day auto-uses a token so
        your streak stays intact.
      </p>
    </section>
  );
}
