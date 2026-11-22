import { useState, type FormEvent } from 'react';
import type { ConceptNodeDto } from '@aristotle/shared';
import {
  ArrowRight,
  BookOpen,
  ExternalLink,
  FileText,
  Lightbulb,
  Link2,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiClient, type ConceptDetailResponse } from '../../lib/api-client.js';
import { formatSlidePageCitation, MASTERY_VISUAL_META } from './ConceptNodeCard.js';
import { FSRS_CLIENT_REFRESH_THRESHOLD, getConceptFsrsDisplayMetrics } from './layout.js';

export interface ConceptInspectorDrawerProps {
  detail: ConceptDetailResponse | null;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  needsRefresh: boolean;
  nowMs?: number;
  allConcepts: ConceptNodeDto[];
  studyPending?: boolean;
  onClose: () => void;
  onSelectConcept: (conceptId: string) => void;
  onStudyConcept: (concept: ConceptNodeDto) => void;
  onAddEdge?: (prerequisiteId: string, dependentId: string) => Promise<void> | void;
  onRemoveEdge?: (prerequisiteId: string, dependentId: string) => Promise<void> | void;
}

function formatDate(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function ConceptInspectorDrawer({
  detail,
  loading = false,
  error = null,
  onRetry,
  needsRefresh,
  nowMs,
  allConcepts,
  studyPending = false,
  onClose,
  onSelectConcept,
  onStudyConcept,
  onAddEdge,
  onRemoveEdge,
}: ConceptInspectorDrawerProps) {
  const [selectedPrereqId, setSelectedPrereqId] = useState('');
  const [edgePending, setEdgePending] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  if (loading && !detail) {
    return (
      <aside
        aria-label="Concept Inspector"
        className="desk-pane-subtle p-4 space-y-3"
      >
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium" style={{ color: 'var(--ink-muted)' }}>
            Loading concept details...
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close concept inspector"
            className="desk-btn-secondary p-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </aside>
    );
  }

  if (error && !detail) {
    return (
      <aside
        aria-label="Concept Inspector"
        className="desk-pane-subtle p-4 space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold" style={{ color: 'var(--ink-primary)' }}>
            Concept Details
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close concept inspector"
            className="desk-btn-secondary p-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        <div
          role="alert"
          className="rounded-lg p-3 space-y-2 text-xs"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            color: 'var(--accent-amber)',
            border: '1px solid color-mix(in srgb, var(--accent-amber) 35%, transparent)',
          }}
        >
          <p className="font-medium" style={{ color: 'var(--ink-primary)' }}>
            Could not load concept details.
          </p>
          <p>{error}</p>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" aria-hidden />
              Retry
            </button>
          )}
        </div>
      </aside>
    );
  }

  if (!detail) {
    return null;
  }

  const { concept, lecture, sourceAsset, masteryChecks, ahaEntries, prerequisites, dependents } =
    detail;
  const meta = MASTERY_VISUAL_META[concept.masteryState] ?? MASTERY_VISUAL_META.Untouched;
  const StateIcon = meta.icon;
  const pageCitation = formatSlidePageCitation(concept.sourcePageStart, concept.sourcePageEnd);
  const fsrsMetrics = getConceptFsrsDisplayMetrics(concept, nowMs);
  const finiteRetrievability =
    fsrsMetrics.retrievability !== null
      ? Math.min(1, Math.max(0, fsrsMetrics.retrievability))
      : null;
  const retentionPct =
    finiteRetrievability !== null ? Math.round(finiteRetrievability * 100) : null;
  const isRetentionLow =
    needsRefresh ||
    (finiteRetrievability !== null && finiteRetrievability < FSRS_CLIENT_REFRESH_THRESHOLD);
  const stabilityDays = fsrsMetrics.stabilityDays;

  const existingPrereqIds = new Set(prerequisites.map((p) => p.id));
  const candidatePrereqs = allConcepts.filter(
    (c) => c.id !== concept.id && !existingPrereqIds.has(c.id)
  );

  const handleAddPrereq = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedPrereqId || !onAddEdge) return;
    setLocalError(null);
    setEdgePending(true);
    try {
      await onAddEdge(selectedPrereqId, concept.id);
      setSelectedPrereqId('');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not link prerequisite.');
    } finally {
      setEdgePending(false);
    }
  };

  const handleRemovePrereq = async (prereqId: string) => {
    if (!onRemoveEdge) return;
    setLocalError(null);
    setEdgePending(true);
    try {
      await onRemoveEdge(prereqId, concept.id);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not remove prerequisite.');
    } finally {
      setEdgePending(false);
    }
  };

  return (
    <aside
      aria-label="Concept Inspector"
      className="desk-pane-subtle p-4 space-y-4 overflow-y-auto max-h-[620px]"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded"
              style={{
                backgroundColor: `color-mix(in srgb, ${meta.colorVar} 16%, transparent)`,
                color: meta.colorVar,
              }}
            >
              <StateIcon className="w-3 h-3" aria-hidden />
              {meta.label}
            </span>
            {needsRefresh && (
              <span
                className="inline-flex items-center text-[11px] font-medium px-2 py-0.5 rounded"
                style={{
                  backgroundColor: 'var(--accent-amber-soft)',
                  color: 'var(--accent-amber)',
                }}
              >
                Needs Refresh
              </span>
            )}
            {retentionPct !== null && (
              <span
                className="inline-flex items-center font-mono-code text-[11px] font-medium px-2 py-0.5 rounded"
                style={{
                  backgroundColor: isRetentionLow
                    ? 'var(--accent-amber-soft)'
                    : 'var(--bg-pane-elevated)',
                  color: isRetentionLow ? 'var(--accent-amber)' : 'var(--ink-secondary)',
                }}
              >
                {retentionPct}% retention
              </span>
            )}
          </div>
          <h3 className="text-base font-semibold leading-snug">{concept.title}</h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close concept inspector"
          className="desk-btn-secondary p-1.5 shrink-0 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Background Refetch Error */}
      {error && (
        <div
          role="alert"
          className="rounded-lg px-2.5 py-2 flex items-center justify-between gap-2 text-xs"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            color: 'var(--accent-amber)',
            border: '1px solid color-mix(in srgb, var(--accent-amber) 35%, transparent)',
          }}
        >
          <span>{error}</span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="desk-btn-secondary inline-flex items-center gap-1 px-2 py-0.5 text-[11px] shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" aria-hidden />
              Retry
            </button>
          )}
        </div>
      )}

      {/* Summary & Metadata */}
      <div className="space-y-2 text-xs">
        {concept.summary ? (
          <p className="leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
            {concept.summary}
          </p>
        ) : (
          <p style={{ color: 'var(--ink-muted)' }}>No summary added yet.</p>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-0.5" style={{ color: 'var(--ink-muted)' }}>
          {lecture && (
            <span className="inline-flex items-center gap-1">
              <BookOpen className="w-3 h-3" aria-hidden />
              Week {lecture.weekNumber} · {lecture.title}
            </span>
          )}
          <span className="font-mono-code">
            Exam yield {(concept.examYieldWeight ?? 1).toFixed(1)}×
          </span>
          {stabilityDays !== null && stabilityDays > 0 && (
            <span className="font-mono-code">
              Stability: {stabilityDays.toFixed(1)}d
            </span>
          )}
        </div>
      </div>

      {/* Primary CTA */}
      <button
        type="button"
        data-testid="study-refresh-node-btn"
        disabled={studyPending}
        onClick={() => onStudyConcept(concept)}
        className="desk-btn-primary w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs cursor-pointer"
      >
        <Play className="w-3.5 h-3.5" aria-hidden />
        {studyPending ? 'Launching Session...' : 'Study / Refresh This Node'}
      </button>

      {/* Slide Citations */}
      <section className="space-y-2 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
        <h4 className="text-xs font-semibold inline-flex items-center gap-1.5">
          <FileText className="w-3.5 h-3.5" style={{ color: 'var(--accent-sky)' }} aria-hidden />
          Slide Citations
        </h4>

        {sourceAsset || pageCitation ? (
          <div
            className="rounded-lg p-2.5 flex items-center justify-between gap-2 text-xs"
            style={{
              backgroundColor: 'var(--bg-pane)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div className="min-w-0">
              <p className="font-medium truncate">
                {sourceAsset ? sourceAsset.originalFilename : 'Linked slide range'}
              </p>
              {pageCitation && (
                <p className="font-mono-code text-[11px] mt-0.5" style={{ color: 'var(--ink-muted)' }}>
                  Pages {pageCitation}
                </p>
              )}
            </div>
            {sourceAsset && (
              <a
                href={apiClient.getAssetFileUrl(sourceAsset.id)}
                target="_blank"
                rel="noreferrer"
                className="desk-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] shrink-0 no-underline"
              >
                <ExternalLink className="w-3 h-3" aria-hidden />
                Open Slide PDF
              </a>
            )}
          </div>
        ) : (
          <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
            No slide citation linked yet
          </p>
        )}
      </section>

      {/* Prerequisites & Dependents */}
      <section className="space-y-2.5 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
        <h4 className="text-xs font-semibold inline-flex items-center gap-1.5">
          <Link2 className="w-3.5 h-3.5" style={{ color: 'var(--accent-indigo)' }} aria-hidden />
          Prerequisites &amp; Dependents
        </h4>

        {localError && (
          <div
            role="alert"
            className="rounded-lg px-2.5 py-2 text-xs"
            style={{
              backgroundColor: 'var(--accent-amber-soft)',
              color: 'var(--accent-amber)',
              border: '1px solid color-mix(in srgb, var(--accent-amber) 35%, transparent)',
            }}
          >
            {localError}
          </div>
        )}

        <div className="space-y-1.5">
          <p className="text-[11px] font-medium" style={{ color: 'var(--ink-muted)' }}>
            Prerequisites ({prerequisites.length})
          </p>
          {prerequisites.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
              Foundational concept (no prerequisites).
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {prerequisites.map((prereq) => {
                const pMeta = MASTERY_VISUAL_META[prereq.masteryState] ?? MASTERY_VISUAL_META.Untouched;
                return (
                  <span
                    key={prereq.id}
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px]"
                    style={{
                      backgroundColor: 'var(--bg-pane)',
                      border: `1px solid ${pMeta.colorVar}`,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectConcept(prereq.id)}
                      className="cursor-pointer hover:underline text-left"
                      style={{ color: 'var(--ink-primary)' }}
                    >
                      {prereq.title}
                    </button>
                    {onRemoveEdge && (
                      <button
                        type="button"
                        disabled={edgePending}
                        onClick={() => void handleRemovePrereq(prereq.id)}
                        aria-label={`Remove prerequisite ${prereq.title}`}
                        className="cursor-pointer opacity-70 hover:opacity-100"
                        style={{ color: 'var(--ink-muted)' }}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                );
              })}
            </div>
          )}
        </div>

        {onAddEdge && candidatePrereqs.length > 0 && (
          <form onSubmit={handleAddPrereq} className="flex items-center gap-1.5 pt-1">
            <select
              aria-label="Add prerequisite"
              value={selectedPrereqId}
              onChange={(e) => {
                setSelectedPrereqId(e.target.value);
                setLocalError(null);
              }}
              className="desk-input text-xs py-1 flex-1 min-w-0"
            >
              <option value="">Select prerequisite...</option>
              {candidatePrereqs.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.title}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={edgePending || !selectedPrereqId}
              className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs shrink-0 cursor-pointer"
            >
              <Plus className="w-3 h-3" aria-hidden />
              Add Prerequisite
            </button>
          </form>
        )}

        <div className="space-y-1.5 pt-1">
          <p className="text-[11px] font-medium" style={{ color: 'var(--ink-muted)' }}>
            Unlocks / Dependents ({dependents.length})
          </p>
          {dependents.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
              No dependent concepts linked yet.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {dependents.map((dep) => {
                const dMeta = MASTERY_VISUAL_META[dep.masteryState] ?? MASTERY_VISUAL_META.Untouched;
                return (
                  <button
                    key={dep.id}
                    type="button"
                    onClick={() => onSelectConcept(dep.id)}
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] cursor-pointer hover:underline"
                    style={{
                      backgroundColor: 'var(--bg-pane)',
                      border: `1px solid ${dMeta.colorVar}`,
                      color: 'var(--ink-primary)',
                    }}
                  >
                    {dep.title}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Past Mastery Checks */}
      <section className="space-y-2 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
        <h4 className="text-xs font-semibold inline-flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5" style={{ color: 'var(--accent-emerald)' }} aria-hidden />
          Past Mastery Checks ({masteryChecks.length})
        </h4>

        {masteryChecks.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
            No verified mastery checks recorded yet. Complete an active check in a study session to advance mastery.
          </p>
        ) : (
          <ul className="space-y-2">
            {masteryChecks.map((check) => {
              const outcomeColor =
                check.outcome === 'Pass'
                  ? 'var(--accent-emerald)'
                  : check.outcome === 'Partial'
                    ? 'var(--accent-amber)'
                    : 'var(--ink-secondary)';
              return (
                <li
                  key={check.id}
                  className="rounded-lg p-2.5 text-xs space-y-1"
                  style={{
                    backgroundColor: 'var(--bg-pane)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="font-mono-code text-[10px] px-1.5 py-0.5 rounded"
                        style={{
                          backgroundColor: 'var(--bg-pane-elevated)',
                          color: 'var(--ink-secondary)',
                        }}
                      >
                        {check.method}
                      </span>
                      <span className="font-semibold text-[11px]" style={{ color: outcomeColor }}>
                        {check.outcome}
                      </span>
                    </div>
                    <span className="text-[10px]" style={{ color: 'var(--ink-muted)' }}>
                      {formatDate(check.createdAt)}
                    </span>
                  </div>
                  <div className="inline-flex items-center gap-1 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                    <span>{MASTERY_VISUAL_META[check.previousState]?.label ?? check.previousState}</span>
                    <ArrowRight className="w-3 h-3" aria-hidden />
                    <span style={{ color: 'var(--ink-primary)' }}>
                      {MASTERY_VISUAL_META[check.newState]?.label ?? check.newState}
                    </span>
                  </div>
                  {check.evidenceNote && (
                    <p className="leading-snug" style={{ color: 'var(--ink-secondary)' }}>
                      {check.evidenceNote}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Aha! Breakthroughs */}
      <section className="space-y-2 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
        <h4 className="text-xs font-semibold inline-flex items-center gap-1.5">
          <Lightbulb className="w-3.5 h-3.5" style={{ color: 'var(--accent-amber)' }} aria-hidden />
          Aha! Breakthroughs ({ahaEntries.length})
        </h4>

        {ahaEntries.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
            No Aha! entries logged for this concept yet.
          </p>
        ) : (
          <ul className="space-y-2">
            {ahaEntries.map((entry) => (
              <li
                key={entry.id}
                className="rounded-lg p-2.5 text-xs space-y-1"
                style={{
                  backgroundColor: 'var(--bg-pane)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <p className="font-medium leading-snug" style={{ color: 'var(--ink-primary)' }}>
                  {entry.studentInsight}
                </p>
                {entry.triggerAnalogy && (
                  <p style={{ color: 'var(--ink-secondary)' }}>
                    Analogy: {entry.triggerAnalogy}
                  </p>
                )}
                <p className="text-[10px]" style={{ color: 'var(--ink-muted)' }}>
                  {formatDate(entry.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </aside>
  );
}
