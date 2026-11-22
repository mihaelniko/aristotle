import { useEffect, useState } from 'react';
import { TRIAGE_TIERS, type TriageTier } from '@aristotle/shared';
import { Check, Layers, Play, Sparkles, X, Zap } from 'lucide-react';
import type {
  AnalyticsTriageItem,
  AnalyticsTriageSummary,
  RecommendedWinTarget,
  UpdateCatchUpRequest,
} from '../../lib/api-client.js';

export interface CatchUpTriageModalProps {
  open: boolean;
  loading?: boolean;
  triage: AnalyticsTriageSummary;
  recommendedWinTarget?: RecommendedWinTarget | null;
  onUpdateItem: (id: string, patch: UpdateCatchUpRequest) => Promise<void>;
  onLaunchMinWin: () => void;
  onLaunchTriageSession: (courseId?: string) => void;
  onClose: () => void;
}

const TIER_META: Record<
  TriageTier,
  { label: string; subtitle: string; bg: string; fg: string }
> = {
  Critical: {
    label: 'Critical',
    subtitle: 'Prerequisites for upcoming lectures or high-yield exam topics.',
    bg: 'var(--accent-amber-soft)',
    fg: 'var(--accent-amber)',
  },
  Important: {
    label: 'Important',
    subtitle: 'Standard exercises and secondary lecture topics.',
    bg: 'var(--accent-indigo-soft)',
    fg: 'var(--accent-indigo)',
  },
  Skippable: {
    label: 'Skippable / Low-Yield',
    subtitle: 'Optional depth or low-exam-probability items safe to drop under time pressure.',
    bg: 'var(--bg-canvas)',
    fg: 'var(--ink-muted)',
  },
};

export function CatchUpTriageModal({
  open,
  loading = false,
  triage,
  recommendedWinTarget,
  onUpdateItem,
  onLaunchMinWin,
  onLaunchTriageSession,
  onClose,
}: CatchUpTriageModalProps) {
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const handleUpdate = async (id: string, patch: UpdateCatchUpRequest) => {
    setBusyItemId(id);
    setActionError(null);
    try {
      await onUpdateItem(id, patch);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update catch-up item.');
    } finally {
      setBusyItemId(null);
    }
  };

  const contextParts: string[] = [];
  if (triage.inactiveDays > 0) {
    contextParts.push(
      `${triage.inactiveDays} day${triage.inactiveDays === 1 ? '' : 's'} since your last session`
    );
  }
  contextParts.push(
    `${triage.openCount} open item${triage.openCount === 1 ? '' : 's'} (~${triage.totalEstMinutes} min total)`
  );

  const primaryCourseId =
    triage.byTier.Critical[0]?.courseId ??
    triage.items[0]?.courseId ??
    recommendedWinTarget?.courseId;

  const renderTierGroup = (tier: TriageTier, items: AnalyticsTriageItem[]) => {
    const meta = TIER_META[tier];
    return (
      <div key={tier} className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full"
              style={{ backgroundColor: meta.bg, color: meta.fg }}
            >
              <Layers className="w-3 h-3" aria-hidden="true" />
              {meta.label}
            </span>
            <span className="text-xs" style={{ color: 'var(--ink-muted)' }}>
              {meta.subtitle}
            </span>
          </div>
          <span className="text-xs font-mono-code" style={{ color: 'var(--ink-muted)' }}>
            {items.length}
          </span>
        </div>

        {items.length === 0 ? (
          <div className="desk-pane-subtle px-3.5 py-2.5 text-xs" style={{ color: 'var(--ink-muted)' }}>
            No open items in {meta.label}.
          </div>
        ) : (
          <ul className="space-y-2">
            {items.map((item) => {
              const isBusy = busyItemId === item.id;
              return (
                <li
                  key={item.id}
                  className="desk-pane-subtle p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {item.courseCode && (
                        <span className="font-mono-code font-semibold" style={{ color: 'var(--accent-indigo)' }}>
                          {item.courseCode}
                        </span>
                      )}
                      <span style={{ color: 'var(--ink-muted)' }}>
                        {item.kind} · ~{item.estMinutes} min
                      </span>
                      {item.examLinked && (
                        <span
                          className="text-[11px] px-1.5 py-0.5 rounded"
                          style={{
                            backgroundColor: 'var(--accent-amber-soft)',
                            color: 'var(--accent-amber)',
                          }}
                        >
                          Exam-linked
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-medium">{item.description}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <select
                      aria-label={`Triage tier for ${item.description}`}
                      value={item.triageTier}
                      disabled={isBusy}
                      onChange={(e) =>
                        void handleUpdate(item.id, {
                          triageTier: e.target.value as TriageTier,
                        })
                      }
                      className="desk-input py-1 px-2 text-xs"
                    >
                      {TRIAGE_TIERS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void handleUpdate(item.id, {
                          status: 'Resolved',
                          resolvedAt: new Date().toISOString(),
                        })
                      }
                      className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs cursor-pointer"
                    >
                      <Check className="w-3 h-3" aria-hidden="true" />
                      Resolve
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void handleUpdate(item.id, {
                          status: 'Dismissed',
                        })
                      }
                      className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs cursor-pointer"
                    >
                      <X className="w-3 h-3" aria-hidden="true" />
                      Skip without guilt
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(10, 12, 18, 0.72)' }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Catch-Up Triage"
        className="desk-pane w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div
          className="px-5 py-4 border-b flex items-start justify-between gap-4"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div>
            <p
              className="text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-1.5"
              style={{ color: 'var(--accent-amber)' }}
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              Calm Catch-Up Triage
            </p>
            <h2 className="text-lg font-semibold mt-0.5">
              Welcome back — let&apos;s clear the fog calmly.
            </h2>
            <p className="text-xs mt-1" style={{ color: 'var(--ink-muted)' }}>
              {contextParts.join(' · ')}
            </p>
            {triage.reason && (
              <p className="text-xs mt-1" style={{ color: 'var(--ink-secondary)' }}>
                {triage.reason}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Catch-Up Triage"
            className="desk-btn-secondary p-1.5 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {actionError && (
            <div
              role="alert"
              className="rounded-xl px-3.5 py-2.5 text-xs"
              style={{
                backgroundColor: 'var(--accent-amber-soft)',
                color: 'var(--accent-amber)',
              }}
            >
              {actionError}
            </div>
          )}

          {loading ? (
            <div className="desk-pane-subtle p-6 text-center text-xs" style={{ color: 'var(--ink-muted)' }}>
              Loading ranked triage items…
            </div>
          ) : triage.items.length === 0 ? (
            <div className="desk-pane-subtle p-6 text-center space-y-2">
              <Sparkles className="w-6 h-6 mx-auto" style={{ color: 'var(--accent-emerald)' }} />
              <p className="text-sm font-medium">No open backlog items right now</p>
              <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
                A quick 15-Min Minimum Viable Win is the easiest way to rebuild momentum today.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {renderTierGroup('Critical', triage.byTier.Critical)}
              {renderTierGroup('Important', triage.byTier.Important)}
              {renderTierGroup('Skippable', triage.byTier.Skippable)}
            </div>
          )}
        </div>

        {/* Footer CTAs */}
        <div
          className="px-5 py-3.5 border-t flex flex-wrap items-center justify-between gap-2.5"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-pane-elevated)',
          }}
        >
          <button
            type="button"
            onClick={onClose}
            className="desk-btn-secondary px-3.5 py-2 text-xs cursor-pointer"
          >
            Close for now
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onLaunchMinWin}
              className="desk-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs cursor-pointer"
              style={{
                borderColor: 'var(--accent-indigo)',
                color: 'var(--accent-indigo)',
              }}
            >
              <Zap className="w-3.5 h-3.5" aria-hidden="true" />
              Start 15-Min Minimum Viable Win
            </button>

            <button
              type="button"
              onClick={() => onLaunchTriageSession(primaryCourseId)}
              disabled={!primaryCourseId}
              className="desk-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              Launch Catch-Up Triage Session
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
