import { useState } from 'react';
import { TRIAGE_TIERS, type TriageTier } from '@aristotle/shared';
import { Check, Play, Sparkles, X, Zap } from 'lucide-react';
import type {
  AnalyticsTriageItem,
  AnalyticsTriageSummary,
  RecommendedWinTarget,
  UpdateCatchUpRequest,
} from '../../lib/api-client.js';
import { ModalShell } from '../ModalShell.js';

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

const TIER_META: Record<TriageTier, { label: string; subtitle: string; dot: string }> = {
  Critical: {
    label: 'Critical',
    subtitle: 'Prerequisites for upcoming lectures or high-yield exam topics.',
    dot: 'var(--accent-amber)',
  },
  Important: {
    label: 'Important',
    subtitle: 'Standard exercises and secondary lecture topics.',
    dot: 'var(--accent-primary)',
  },
  Skippable: {
    label: 'Skippable / Low-Yield',
    subtitle: 'Optional depth or low-exam-probability items safe to drop under time pressure.',
    dot: 'var(--ink-muted)',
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
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: 'var(--ink-primary)' }}>
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: meta.dot }} />
              {meta.label}
            </span>
            <span style={{ color: 'var(--ink-muted)' }}>{meta.subtitle}</span>
          </div>
          <span className="text-xs font-mono-code" style={{ color: 'var(--ink-muted)' }}>
            {items.length}
          </span>
        </div>

        {items.length === 0 ? (
          <div
            className="rounded-md px-3.5 py-2.5 text-xs"
            style={{
              backgroundColor: 'var(--bg-pane-elevated)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--ink-muted)',
            }}
          >
            No open items in {meta.label}.
          </div>
        ) : (
          <ul
            className="rounded-md border divide-y m-0 p-0 list-none overflow-hidden"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-pane-elevated)',
            }}
          >
            {items.map((item) => {
              const isBusy = busyItemId === item.id;
              return (
                <li
                  key={item.id}
                  className="px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {item.courseCode && (
                        <span
                          className="font-mono-code font-semibold"
                          style={{ color: 'var(--accent-primary)' }}
                        >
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
                    <p className="text-sm font-medium m-0">{item.description}</p>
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
                      className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs cursor-pointer"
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
                      className="desk-btn-ghost inline-flex items-center gap-1 px-2.5 py-1 text-xs cursor-pointer"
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
    <ModalShell
      open={open}
      onClose={onClose}
      ariaLabel="Catch-Up Triage"
      closeLabel="Close Catch-Up Triage"
      title="Welcome back — let's clear the fog calmly."
      subtitle={
        triage.reason
          ? `${contextParts.join(' · ')} — ${triage.reason}`
          : contextParts.join(' · ')
      }
      maxWidthClass="max-w-3xl"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="desk-btn-secondary px-3.5 py-1.5 text-xs cursor-pointer"
          >
            Close for now
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onLaunchMinWin}
              className="desk-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs cursor-pointer"
              style={{
                borderColor: 'color-mix(in srgb, var(--accent-primary) 50%, var(--border-strong))',
                color: 'var(--accent-primary)',
              }}
            >
              <Zap className="w-3.5 h-3.5" aria-hidden="true" />
              Start 15-Min Minimum Viable Win
            </button>

            <button
              type="button"
              onClick={() => onLaunchTriageSession(primaryCourseId)}
              disabled={!primaryCourseId}
              className="desk-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              Launch Catch-Up Triage Session
            </button>
          </div>
        </>
      }
    >
      <div className="space-y-5">
        {actionError && (
          <div
            role="alert"
            className="rounded-md px-3.5 py-2.5 text-xs"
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
            <Sparkles className="w-5 h-5 mx-auto" style={{ color: 'var(--accent-emerald)' }} aria-hidden="true" />
            <p className="text-sm font-medium m-0">No open backlog items right now</p>
            <p className="text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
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
    </ModalShell>
  );
}
