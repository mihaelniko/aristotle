import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CATCH_UP_KINDS,
  TRIAGE_TIERS,
  type CatchUpKind,
  type TriageTier,
} from '@aristotle/shared';
import { Check, Clock, Layers, Play, Plus, Sparkles, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { apiClient } from '../lib/api-client.js';

type TierFilter = 'All' | TriageTier;

const TIER_STYLES: Record<TriageTier, { bg: string; fg: string; label: string }> = {
  Critical: {
    bg: 'var(--accent-amber-soft)',
    fg: 'var(--accent-amber)',
    label: 'Critical',
  },
  Important: {
    bg: 'var(--accent-indigo-soft)',
    fg: 'var(--accent-indigo)',
    label: 'Important',
  },
  Skippable: {
    bg: 'var(--bg-canvas)',
    fg: 'var(--ink-muted)',
    label: 'Skippable',
  },
};

export function CatchUpPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [tierFilter, setTierFilter] = useState<TierFilter>('All');
  const [showClosed, setShowClosed] = useState(false);

  const [courseId, setCourseId] = useState('');
  const [kind, setKind] = useState<CatchUpKind>('MissedLecture');
  const [triageTier, setTriageTier] = useState<TriageTier>('Important');
  const [estMinutes, setEstMinutes] = useState(25);
  const [description, setDescription] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const coursesQuery = useQuery({
    queryKey: ['courses'],
    queryFn: () => apiClient.listCourses({ includeArchived: false }),
  });

  const catchUpQuery = useQuery({
    queryKey: ['catchup', tierFilter],
    queryFn: () =>
      apiClient.listCatchUp({
        triageTier: tierFilter === 'All' ? undefined : tierFilter,
      }),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiClient.createCatchUp({
        courseId: courseId || coursesQuery.data?.[0]?.id || '',
        kind,
        triageTier,
        estMinutes,
        description: description.trim(),
      }),
    onSuccess: () => {
      setDescription('');
      setErrorMsg(null);
      void queryClient.invalidateQueries({ queryKey: ['catchup'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add catch-up item.');
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'Resolved' | 'Dismissed' | 'Open' }) =>
      apiClient.updateCatchUp(id, {
        status,
        resolvedAt: status === 'Resolved' ? new Date().toISOString() : null,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['catchup'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
    },
  });

  const launchTriageMutation = useMutation({
    mutationFn: (targetCourseId: string) =>
      apiClient.createSession({
        courseId: targetCourseId,
        mode: 'CatchUpTriage',
      }),
    onSuccess: (session) => {
      navigate(`/sessions/${session.id}`);
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to launch triage session.');
    },
  });

  const courses = coursesQuery.data ?? [];
  const courseMap = new Map(courses.map((c) => [c.id, c]));
  const allItems = catchUpQuery.data ?? [];
  const visibleItems = showClosed
    ? allItems
    : allItems.filter((item) => item.status === 'Open' || item.status === 'Scheduled');

  const openMinutes = visibleItems
    .filter((i) => i.status === 'Open' || i.status === 'Scheduled')
    .reduce((sum, i) => sum + i.estMinutes, 0);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const targetCourse = courseId || courses[0]?.id;
    if (!targetCourse || !description.trim()) return;
    createMutation.mutate();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider" style={{ color: 'var(--accent-indigo)' }}>
            Calm Backlog Triage
          </p>
          <h1 className="text-2xl font-semibold tracking-tight mt-0.5">Catch-Up Ledger</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--ink-muted)' }}>
            Missed a lecture or paused halfway? No guilt — triage what unlocks upcoming exams and let low-yield extras go.
          </p>
        </div>

        <div className="desk-pane px-4 py-2.5 flex items-center gap-3 text-xs">
          <Clock className="w-4 h-4" style={{ color: 'var(--accent-amber)' }} aria-hidden="true" />
          <div>
            <p className="font-mono-code font-semibold text-sm">{openMinutes} min</p>
            <p style={{ color: 'var(--ink-muted)' }}>Estimated open triage</p>
          </div>
        </div>
      </div>

      {/* Add Catch-Up Item */}
      <section className="desk-pane p-5 space-y-3">
        <h2 className="text-sm font-semibold inline-flex items-center gap-2">
          <Plus className="w-4 h-4" style={{ color: 'var(--accent-indigo)' }} aria-hidden="true" />
          Log a Catch-Up Item
        </h2>
        <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <select
            aria-label="Catch-up course"
            value={courseId || courses[0]?.id || ''}
            onChange={(e) => setCourseId(e.target.value)}
            className="desk-input sm:col-span-2"
            disabled={courses.length === 0}
          >
            {courses.length === 0 ? (
              <option value="">No courses</option>
            ) : (
              courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code}
                </option>
              ))
            )}
          </select>

          <select
            aria-label="Catch-up kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as CatchUpKind)}
            className="desk-input sm:col-span-2"
          >
            {CATCH_UP_KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>

          <select
            aria-label="Triage tier"
            value={triageTier}
            onChange={(e) => setTriageTier(e.target.value as TriageTier)}
            className="desk-input sm:col-span-2"
          >
            {TRIAGE_TIERS.map((tier) => (
              <option key={tier} value={tier}>
                {tier}
              </option>
            ))}
          </select>

          <input
            aria-label="Estimated minutes"
            type="number"
            min={5}
            max={240}
            value={estMinutes}
            onChange={(e) => setEstMinutes(Number.parseInt(e.target.value, 10) || 25)}
            className="desk-input sm:col-span-1"
            title="Estimated minutes"
          />

          <input
            aria-label="Catch-up description"
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="e.g. Review Lecture 3 slides 12-24 on quantifiers"
            className="desk-input sm:col-span-3"
          />

          <button
            type="submit"
            disabled={createMutation.isPending || courses.length === 0 || !description.trim()}
            className="desk-btn-primary sm:col-span-2 px-3 py-2 text-xs cursor-pointer"
          >
            Add Item
          </button>
        </form>

        {errorMsg && (
          <p role="alert" className="text-xs" style={{ color: 'var(--accent-amber)' }}>
            {errorMsg}
          </p>
        )}
      </section>

      {/* Filter Bar & Ledger */}
      <section className="desk-pane p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Triage tier filter">
            {(['All', ...TRIAGE_TIERS] as TierFilter[]).map((tier) => (
              <button
                key={tier}
                type="button"
                onClick={() => setTierFilter(tier)}
                className="px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor:
                    tierFilter === tier ? 'var(--accent-indigo-soft)' : 'var(--bg-pane-elevated)',
                  color: tierFilter === tier ? 'var(--accent-indigo)' : 'var(--ink-secondary)',
                }}
              >
                {tier}
              </button>
            ))}
          </div>

          <label className="inline-flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--ink-muted)' }}>
            <input
              type="checkbox"
              checked={showClosed}
              onChange={(e) => setShowClosed(e.target.checked)}
            />
            Show resolved &amp; skipped
          </label>
        </div>

        {catchUpQuery.isLoading ? (
          <p className="text-xs py-4" style={{ color: 'var(--ink-muted)' }}>
            Loading ledger...
          </p>
        ) : visibleItems.length === 0 ? (
          <div className="py-8 text-center space-y-2">
            <Sparkles className="w-6 h-6 mx-auto" style={{ color: 'var(--accent-emerald)' }} />
            <p className="text-sm font-medium">Nothing waiting in this filter</p>
            <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
              You&apos;re caught up here. Keep your energy for today&apos;s focus block.
            </p>
          </div>
        ) : (
          <ul className="space-y-2.5">
            {visibleItems.map((item) => {
              const course = courseMap.get(item.courseId);
              const style = TIER_STYLES[item.triageTier];
              const isOpen = item.status === 'Open' || item.status === 'Scheduled';
              return (
                <li
                  key={item.id}
                  className="desk-pane-subtle p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full"
                        style={{ backgroundColor: style.bg, color: style.fg }}
                      >
                        <Layers className="w-3 h-3" aria-hidden="true" />
                        {style.label}
                      </span>
                      {course && (
                        <span className="font-mono-code text-xs font-medium">
                          {course.code}
                        </span>
                      )}
                      <span className="text-xs" style={{ color: 'var(--ink-muted)' }}>
                        {item.kind} · ~{item.estMinutes} min · {item.status}
                      </span>
                    </div>
                    <p className="text-sm font-medium">{item.description}</p>
                  </div>

                  {isOpen ? (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => launchTriageMutation.mutate(item.courseId)}
                        className="desk-btn-primary inline-flex items-center gap-1 px-3 py-1.5 text-xs cursor-pointer"
                      >
                        <Play className="w-3 h-3" />
                        Triage Session
                      </button>
                      <button
                        type="button"
                        onClick={() => updateMutation.mutate({ id: item.id, status: 'Resolved' })}
                        className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs cursor-pointer"
                      >
                        <Check className="w-3 h-3" />
                        Resolve
                      </button>
                      <button
                        type="button"
                        onClick={() => updateMutation.mutate({ id: item.id, status: 'Dismissed' })}
                        className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs cursor-pointer"
                        title="Skip without guilt"
                      >
                        <X className="w-3 h-3" />
                        Skip
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => updateMutation.mutate({ id: item.id, status: 'Open' })}
                      className="desk-btn-secondary px-2.5 py-1.5 text-xs cursor-pointer shrink-0"
                    >
                      Reopen
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
