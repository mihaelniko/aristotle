import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ERROR_ROOT_CAUSES,
  type ConceptNodeDto,
  type ErrorRootCause,
} from '@aristotle/shared';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Lock,
  Plus,
  Trash2,
} from 'lucide-react';
import { Link, useInRouterContext } from 'react-router-dom';
import {
  apiClient,
  type ExamAttempt,
  type ExamAttemptGradedItem,
  type RecordExamPostmortemResponse,
  type SyntheticExamPaper,
  type SyntheticExamQuestion,
} from '../../lib/api-client.js';
import { ProvenanceBadge, type ProvenanceLectureRef } from './ProvenanceBadge.js';

export interface PostMortemPanelProps {
  attempt: ExamAttempt;
  examTitle?: string;
  courseId?: string;
  concepts: ConceptNodeDto[];
  syntheticPaper?: SyntheticExamPaper | null;
  sourceFilename?: string | null;
  sourceLectures?: ProvenanceLectureRef[];
  sourceSummary?: string | null;
  onSaved?: (result: RecordExamPostmortemResponse) => void;
}

interface EditableErrorTagRow {
  id: string;
  questionRef: string;
  rootCause: ErrorRootCause;
  conceptId: string;
  note: string;
}

const ROOT_CAUSE_META: Record<
  ErrorRootCause,
  { label: string; bg: string; color: string }
> = {
  ConceptGap: {
    label: 'ConceptGap',
    bg: 'var(--accent-amber-soft)',
    color: 'var(--accent-amber)',
  },
  ProofNotationGap: {
    label: 'ProofNotationGap',
    bg: 'var(--accent-violet-soft)',
    color: 'var(--accent-violet)',
  },
  CarelessSlip: {
    label: 'CarelessSlip',
    bg: 'var(--accent-sky-soft)',
    color: 'var(--accent-sky)',
  },
  MisreadQuestion: {
    label: 'MisreadQuestion',
    bg: 'var(--accent-primary-soft)',
    color: 'var(--accent-primary)',
  },
  TimePressure: {
    label: 'TimePressure',
    bg: 'var(--bg-subtle)',
    color: 'var(--ink-secondary)',
  },
};

function buildInitialGradedItems(
  attempt: ExamAttempt,
  syntheticPaper?: SyntheticExamPaper | null
): ExamAttemptGradedItem[] {
  if (attempt.gradedItems && attempt.gradedItems.length > 0) {
    return attempt.gradedItems.map((item) => ({
      questionRef: String(item.questionRef ?? 'Q1'),
      pointsAwarded: Number(item.pointsAwarded ?? 0),
      pointsPossible: Math.max(1, Number(item.pointsPossible ?? 10)),
      feedbackMd: String(item.feedbackMd ?? ''),
    }));
  }

  const questions: SyntheticExamQuestion[] = Array.isArray(syntheticPaper?.paper?.questions)
    ? syntheticPaper.paper.questions
    : [];

  if (questions.length > 0) {
    return questions.map((q) => ({
      questionRef: q.ref,
      pointsAwarded: 0,
      pointsPossible: Math.max(1, Number(q.points) || 10),
      feedbackMd: '',
    }));
  }

  return [
    {
      questionRef: 'Q1',
      pointsAwarded: 0,
      pointsPossible: 20,
      feedbackMd: '',
    },
  ];
}

function sumGradedItems(items: ExamAttemptGradedItem[]): { obtained: number; max: number } {
  const obtained = items.reduce((acc, it) => acc + (Number.isFinite(it.pointsAwarded) ? it.pointsAwarded : 0), 0);
  const max = items.reduce((acc, it) => acc + (Number.isFinite(it.pointsPossible) ? it.pointsPossible : 0), 0);
  return {
    obtained: Math.max(0, Math.round(obtained * 100) / 100),
    max: Math.max(1, Math.round(max * 100) / 100),
  };
}

let tagSeq = 1;
function nextTagId(): string {
  tagSeq += 1;
  return `pm-tag-${tagSeq}`;
}

export function PostMortemPanel({
  attempt,
  examTitle,
  courseId,
  concepts,
  syntheticPaper,
  sourceFilename,
  sourceLectures,
  sourceSummary,
  onSaved,
}: PostMortemPanelProps) {
  const inRouter = useInRouterContext();
  const [gradedItems, setGradedItems] = useState<ExamAttemptGradedItem[]>(() =>
    buildInitialGradedItems(attempt, syntheticPaper)
  );
  const initialSums = sumGradedItems(buildInitialGradedItems(attempt, syntheticPaper));
  const [scoreObtained, setScoreObtained] = useState<number>(
    attempt.scoreObtained ?? initialSums.obtained
  );
  const [scoreMax, setScoreMax] = useState<number>(attempt.scoreMax ?? initialSums.max);

  const [errorTagRows, setErrorTagRows] = useState<EditableErrorTagRow[]>(() => [
    {
      id: nextTagId(),
      questionRef: buildInitialGradedItems(attempt, syntheticPaper)[0]?.questionRef ?? 'Q1',
      rootCause: 'ConceptGap',
      conceptId: '',
      note: '',
    },
  ]);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedSummary, setSavedSummary] = useState<RecordExamPostmortemResponse | null>(null);
  const prevAttemptIdRef = useRef<string>(attempt.id);

  useEffect(() => {
    const items = buildInitialGradedItems(attempt, syntheticPaper);
    const sums = sumGradedItems(items);
    setGradedItems(items);
    setScoreObtained(attempt.scoreObtained ?? sums.obtained);
    setScoreMax(attempt.scoreMax ?? sums.max);
    setErrorMsg(null);
    if (prevAttemptIdRef.current !== attempt.id) {
      prevAttemptIdRef.current = attempt.id;
      setSavedSummary(null);
      setErrorTagRows([
        {
          id: nextTagId(),
          questionRef: items[0]?.questionRef ?? 'Q1',
          rootCause: 'ConceptGap',
          conceptId: '',
          note: '',
        },
      ]);
    }
  }, [attempt.id, attempt.status, syntheticPaper]);

  const conceptMap = new Map(concepts.map((c) => [c.id, c]));

  if (attempt.mode === 'TimedSimulation' && attempt.status === 'InProgress') {
    return (
      <div
        data-testid="postmortem-locked"
        className="desk-pane-subtle p-4 flex items-center gap-2.5 text-xs"
        style={{ color: 'var(--ink-muted)' }}
      >
        <Lock className="w-4 h-4 shrink-0" style={{ color: 'var(--accent-amber)' }} aria-hidden="true" />
        <span>
          Error Post-Mortem is locked while this exam attempt is in progress. Submit your exam to
          unlock grading and root-cause analysis.
        </span>
      </div>
    );
  }

  const syncScoresFromItems = (nextItems: ExamAttemptGradedItem[]) => {
    const sums = sumGradedItems(nextItems);
    setScoreObtained(sums.obtained);
    setScoreMax(sums.max);
  };

  const handleUpdateGradedItem = (
    idx: number,
    patch: Partial<ExamAttemptGradedItem>
  ) => {
    setGradedItems((prev) => {
      const next = prev.map((it, i) => (i === idx ? { ...it, ...patch } : it));
      syncScoresFromItems(next);
      return next;
    });
  };

  const handleAddGradedItem = () => {
    setGradedItems((prev) => {
      const next = [
        ...prev,
        {
          questionRef: `Q${prev.length + 1}`,
          pointsAwarded: 0,
          pointsPossible: 10,
          feedbackMd: '',
        },
      ];
      syncScoresFromItems(next);
      return next;
    });
  };

  const handleRemoveGradedItem = (idx: number) => {
    setGradedItems((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((_, i) => i !== idx);
      syncScoresFromItems(next);
      return next;
    });
  };

  const handleAddErrorTag = () => {
    setErrorTagRows((prev) => [
      ...prev,
      {
        id: nextTagId(),
        questionRef: gradedItems[0]?.questionRef ?? 'Q1',
        rootCause: 'ConceptGap',
        conceptId: '',
        note: '',
      },
    ]);
  };

  const handleUpdateErrorTag = (id: string, patch: Partial<EditableErrorTagRow>) => {
    setErrorTagRows((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  const handleRemoveErrorTag = (id: string) => {
    setErrorTagRows((prev) => prev.filter((row) => row.id !== id));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);
    setSubmitting(true);

    try {
      const cleanedItems = gradedItems
        .filter((it) => it.questionRef.trim().length > 0)
        .map((it) => ({
          questionRef: it.questionRef.trim(),
          pointsAwarded: Math.max(0, Number(it.pointsAwarded) || 0),
          pointsPossible: Math.max(1, Number(it.pointsPossible) || 1),
          feedbackMd: it.feedbackMd.trim(),
        }));

      const cleanedTags = errorTagRows
        .filter((row) => row.note.trim().length > 0 || row.conceptId.trim().length > 0)
        .map((row) => ({
          questionRef: row.questionRef.trim() || 'Q1',
          ...(row.conceptId.trim() ? { conceptId: row.conceptId.trim() } : {}),
          rootCause: row.rootCause,
          note: row.note.trim() || `${row.rootCause} recorded during exam post-mortem`,
        }));

      const result = await apiClient.recordExamPostmortem(attempt.id, {
        scoreObtained: Math.max(0, Number(scoreObtained) || 0),
        scoreMax: Math.max(1, Number(scoreMax) || 1),
        gradedItems: cleanedItems,
        errorTags: cleanedTags,
      });

      setSavedSummary(result);
      onSaved?.(result);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save Error Post-Mortem.');
    } finally {
      setSubmitting(false);
    }
  };

  // Graded / Saved View
  const effectiveAttempt = savedSummary?.attempt ?? attempt;
  if (effectiveAttempt.status === 'Graded') {
    const obtained = effectiveAttempt.scoreObtained ?? 0;
    const max = effectiveAttempt.scoreMax ?? 100;
    const pct = max > 0 ? Math.round((obtained / max) * 100) : 0;
    const downgradedFromSave = savedSummary?.downgradedConcepts ?? [];
    const conceptGapConceptIds = new Set(
      effectiveAttempt.errorTags
        .filter((t) => t.rootCause === 'ConceptGap' && t.conceptId)
        .map((t) => t.conceptId!)
    );

    return (
      <section
        aria-label="Graded exam post-mortem"
        data-testid="postmortem-panel"
        className="desk-pane p-4 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <CheckCircle2
                className="w-4 h-4 shrink-0"
                style={{ color: 'var(--accent-emerald)' }}
                aria-hidden="true"
              />
              <h3 className="text-sm font-semibold m-0">
                Error Post-Mortem{examTitle ? ` · ${examTitle}` : ''}
              </h3>
              <ProvenanceBadge
                provenance={effectiveAttempt.provenance}
                sourceFilename={sourceFilename}
                sourceLectures={sourceLectures}
                sourceSummary={sourceSummary}
                compact
              />
            </div>
            <p className="text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
              Every mistake tagged here fuels your priority drill queue and spaced review.
            </p>
          </div>

          <div
            className="px-2.5 py-1 rounded font-mono-code text-sm font-semibold tabular-nums"
            style={{
              backgroundColor: 'var(--accent-primary-soft)',
              color: 'var(--accent-primary)',
            }}
          >
            {obtained} / {max} ({pct}%)
          </div>
        </div>

        {(downgradedFromSave.length > 0 || conceptGapConceptIds.size > 0) && (
          <div
            role="status"
            className="rounded-md p-3 space-y-1.5 text-xs"
            style={{
              backgroundColor: 'var(--accent-amber-soft)',
              border: '1px solid color-mix(in srgb, var(--accent-amber) 35%, transparent)',
            }}
          >
            <div className="flex items-center gap-1.5 font-medium" style={{ color: 'var(--ink-primary)' }}>
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent-amber)' }} />
              <span>Concepts downgraded to Shaky for targeted review</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(downgradedFromSave.length > 0
                ? downgradedFromSave.map((c) => ({ id: c.id, title: c.title }))
                : Array.from(conceptGapConceptIds).map((cid) => ({
                    id: cid,
                    title: conceptMap.get(cid)?.title ?? cid,
                  }))
              ).map((item) => (
                <span
                  key={item.id}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium"
                  style={{
                    backgroundColor: 'var(--bg-pane)',
                    color: 'var(--mastery-shaky)',
                    border: '1px solid color-mix(in srgb, var(--mastery-shaky) 35%, transparent)',
                  }}
                >
                  {item.title} · Shaky
                </span>
              ))}
            </div>
          </div>
        )}

        {effectiveAttempt.gradedItems.length > 0 && (
          <div className="space-y-1.5">
            <h4 className="text-xs font-medium m-0" style={{ color: 'var(--ink-secondary)' }}>
              Question Breakdown
            </h4>
            <ul
              className="divide-y rounded-md border list-none p-0 m-0"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            >
              {effectiveAttempt.gradedItems.map((item, idx) => (
                <li
                  key={`${item.questionRef}-${idx}`}
                  className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="min-w-0">
                    <span className="font-mono-code font-semibold">{item.questionRef}</span>
                    {item.feedbackMd && (
                      <span className="ml-2" style={{ color: 'var(--ink-secondary)' }}>
                        — {item.feedbackMd}
                      </span>
                    )}
                  </div>
                  <span className="font-mono-code font-medium shrink-0 tabular-nums" style={{ color: 'var(--ink-primary)' }}>
                    {item.pointsAwarded} / {item.pointsPossible} pts
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {effectiveAttempt.errorTags.length > 0 && (
          <div className="space-y-1.5">
            <h4 className="text-xs font-medium m-0" style={{ color: 'var(--ink-secondary)' }}>
              Error Root-Cause Tags ({effectiveAttempt.errorTags.length})
            </h4>
            <ul
              className="divide-y rounded-md border list-none p-0 m-0"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            >
              {effectiveAttempt.errorTags.map((tag, idx) => {
                const meta = ROOT_CAUSE_META[tag.rootCause];
                const concept = tag.conceptId ? conceptMap.get(tag.conceptId) : undefined;
                return (
                  <li
                    key={`${tag.questionRef}-${tag.rootCause}-${idx}`}
                    className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="font-mono-code font-semibold">{tag.questionRef}</span>
                      <span
                        className="px-1.5 py-0.5 rounded text-[11px] font-medium"
                        style={{ backgroundColor: meta.bg, color: meta.color }}
                      >
                        {meta.label}
                      </span>
                      {concept && (
                        <span
                          className="text-[11px] font-medium"
                          style={{ color: 'var(--ink-secondary)' }}
                        >
                          {concept.title} ({concept.masteryState})
                        </span>
                      )}
                      {tag.note && (
                        <span style={{ color: 'var(--ink-muted)' }}>· {tag.note}</span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          {courseId && (
            inRouter ? (
              <Link
                to={`/courses/${courseId}`}
                className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs no-underline"
              >
                Study Weak Concepts
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            ) : (
              <a
                href={`/courses/${courseId}`}
                className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs no-underline"
              >
                Study Weak Concepts
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            )
          )}
        </div>
      </section>
    );
  }

  // Interactive Post-Mortem Form (status === 'Submitted')
  return (
    <section
      aria-label="Record error post-mortem"
      data-testid="postmortem-panel"
      className="desk-pane p-4 space-y-4"
    >
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <ClipboardCheck
            className="w-4 h-4 shrink-0"
            style={{ color: 'var(--accent-primary)' }}
            aria-hidden="true"
          />
          <h3 className="text-sm font-semibold m-0">
            Structured Error Post-Mortem{examTitle ? ` · ${examTitle}` : ''}
          </h3>
          <ProvenanceBadge
            provenance={attempt.provenance}
            sourceFilename={sourceFilename}
            sourceLectures={sourceLectures}
            sourceSummary={sourceSummary}
            compact
          />
        </div>
        <p className="text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
          Score your attempt and tag root causes. Tagging a <strong>ConceptGap</strong> downgrades
          the linked concept to <strong>Shaky</strong> and schedules targeted review.
        </p>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-md px-3 py-2 text-xs"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            color: 'var(--accent-amber)',
          }}
        >
          {errorMsg}
        </div>
      )}

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {/* Overall Score Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block">
            <span className="wb-field-label">Score Obtained</span>
            <input
              aria-label="Score Obtained"
              type="number"
              min={0}
              step="0.5"
              value={scoreObtained}
              onChange={(e) => setScoreObtained(Number.parseFloat(e.target.value) || 0)}
              className="desk-input w-full font-mono-code tabular-nums"
            />
          </label>
          <label className="block">
            <span className="wb-field-label">Score Max</span>
            <input
              aria-label="Score Max"
              type="number"
              min={1}
              step="0.5"
              value={scoreMax}
              onChange={(e) => setScoreMax(Math.max(1, Number.parseFloat(e.target.value) || 1))}
              className="desk-input w-full font-mono-code tabular-nums"
            />
          </label>
        </div>

        {/* Per-question graded items */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>
              Per-Question Grading
            </span>
            <button
              type="button"
              onClick={handleAddGradedItem}
              className="desk-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] cursor-pointer"
            >
              <Plus className="w-3 h-3" aria-hidden="true" />
              Add Question
            </button>
          </div>

          <div
            className="hidden sm:grid sm:grid-cols-12 gap-2 px-2.5 text-[11px] font-medium"
            style={{ color: 'var(--ink-muted)' }}
          >
            <span className="sm:col-span-2">Question</span>
            <span className="sm:col-span-2">Awarded</span>
            <span className="sm:col-span-2">Possible</span>
            <span className="sm:col-span-5">Grading notes</span>
            <span className="sm:col-span-1" />
          </div>

          <div className="space-y-1.5">
            {gradedItems.map((item, idx) => (
              <div
                key={`grade-row-${idx}`}
                className="desk-pane-subtle p-2 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
              >
                <input
                  aria-label={`Question ref ${idx + 1}`}
                  type="text"
                  value={item.questionRef}
                  onChange={(e) => handleUpdateGradedItem(idx, { questionRef: e.target.value })}
                  placeholder="Q1"
                  className="desk-input sm:col-span-2 text-xs font-mono-code py-1"
                />
                <input
                  aria-label={`Points awarded for ${item.questionRef}`}
                  type="number"
                  min={0}
                  step="0.5"
                  value={item.pointsAwarded}
                  onChange={(e) =>
                    handleUpdateGradedItem(idx, {
                      pointsAwarded: Number.parseFloat(e.target.value) || 0,
                    })
                  }
                  className="desk-input sm:col-span-2 text-xs font-mono-code py-1 tabular-nums"
                  title="Points awarded"
                />
                <input
                  aria-label={`Points possible for ${item.questionRef}`}
                  type="number"
                  min={1}
                  step="0.5"
                  value={item.pointsPossible}
                  onChange={(e) =>
                    handleUpdateGradedItem(idx, {
                      pointsPossible: Math.max(1, Number.parseFloat(e.target.value) || 1),
                    })
                  }
                  className="desk-input sm:col-span-2 text-xs font-mono-code py-1 tabular-nums"
                  title="Points possible"
                />
                <input
                  aria-label={`Feedback for ${item.questionRef}`}
                  type="text"
                  value={item.feedbackMd}
                  onChange={(e) => handleUpdateGradedItem(idx, { feedbackMd: e.target.value })}
                  placeholder="Grading notes / rubric feedback"
                  className="desk-input sm:col-span-5 text-xs py-1"
                />
                <div className="sm:col-span-1 flex justify-end">
                  <button
                    type="button"
                    disabled={gradedItems.length <= 1}
                    onClick={() => handleRemoveGradedItem(idx)}
                    aria-label={`Remove question ${item.questionRef}`}
                    className="desk-btn-ghost p-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Structured Error Root-Cause Tags */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>
              Error Root-Cause Tags
            </span>
            <button
              type="button"
              onClick={handleAddErrorTag}
              className="desk-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] cursor-pointer"
            >
              <Plus className="w-3 h-3" aria-hidden="true" />
              Add Error Tag
            </button>
          </div>

          <div
            className="hidden sm:grid sm:grid-cols-12 gap-2 px-2.5 text-[11px] font-medium"
            style={{ color: 'var(--ink-muted)' }}
          >
            <span className="sm:col-span-2">Question</span>
            <span className="sm:col-span-3">Root cause</span>
            <span className="sm:col-span-3">Linked concept</span>
            <span className="sm:col-span-3">What happened</span>
            <span className="sm:col-span-1" />
          </div>

          <div className="space-y-2">
            {errorTagRows.map((row, idx) => {
              const isConceptGap = row.rootCause === 'ConceptGap';
              return (
                <div
                  key={row.id}
                  className="desk-pane-subtle p-2.5 space-y-2"
                  style={
                    isConceptGap
                      ? {
                          borderColor:
                            'color-mix(in srgb, var(--accent-amber) 40%, var(--border-subtle))',
                        }
                      : undefined
                  }
                >
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                    <input
                      aria-label={`Error tag question ref ${idx + 1}`}
                      type="text"
                      value={row.questionRef}
                      onChange={(e) =>
                        handleUpdateErrorTag(row.id, { questionRef: e.target.value })
                      }
                      placeholder="Q1"
                      className="desk-input sm:col-span-2 text-xs font-mono-code py-1"
                    />

                    <select
                      aria-label={`Root cause ${idx + 1}`}
                      value={row.rootCause}
                      onChange={(e) =>
                        handleUpdateErrorTag(row.id, {
                          rootCause: e.target.value as ErrorRootCause,
                        })
                      }
                      className="desk-input sm:col-span-3 text-xs py-1"
                    >
                      {ERROR_ROOT_CAUSES.map((cause) => (
                        <option key={cause} value={cause}>
                          {cause}
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label={`Linked concept ${idx + 1}`}
                      value={row.conceptId}
                      onChange={(e) =>
                        handleUpdateErrorTag(row.id, { conceptId: e.target.value })
                      }
                      className="desk-input sm:col-span-3 text-xs py-1"
                    >
                      <option value="">No linked concept</option>
                      {concepts.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.title} ({c.masteryState})
                        </option>
                      ))}
                    </select>

                    <input
                      aria-label={`What happened ${idx + 1}`}
                      type="text"
                      value={row.note}
                      onChange={(e) => handleUpdateErrorTag(row.id, { note: e.target.value })}
                      placeholder="What happened? (e.g. missed base case)"
                      className="desk-input sm:col-span-3 text-xs py-1"
                    />

                    <div className="sm:col-span-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => handleRemoveErrorTag(row.id)}
                        aria-label={`Remove error tag ${idx + 1}`}
                        className="desk-btn-ghost p-1.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {isConceptGap && (
                    <p
                      className="text-[11px] m-0 flex items-center gap-1.5"
                      style={{ color: 'var(--accent-amber)' }}
                    >
                      <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>
                        Downgrades linked concept to Shaky and queues targeted review
                      </span>
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={submitting}
            className="desk-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs cursor-pointer"
          >
            <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
            {submitting ? 'Saving Post-Mortem…' : 'Save Error Post-Mortem'}
          </button>
        </div>
      </form>
    </section>
  );
}
