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
import { CatchUpTriageModal } from '../components/dashboard/CatchUpTriageModal.js';
import {
  apiClient,
  type AnalyticsTriageSummary,
  type UpdateCatchUpRequest,
} from '../lib/api-client.js';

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
  const [triageModalOpen, setTriageModalOpen] = useState(false);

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

  const analyticsQuery = useQuery({
    queryKey: ['analytics-overview'],
    queryFn: () => apiClient.getAnalyticsOverview(),
  });

  const unfilteredCatchUpQuery = useQuery({
    queryKey: ['catchup', 'All'],
    queryFn: () => apiClient.listCatchUp({}),
    enabled: triageModalOpen && !analyticsQuery.data && !analyticsQuery.isLoading,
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
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['gamification'] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add catch-up item.');
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateCatchUpRequest }) =>
      apiClient.updateCatchUp(id, patch),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['catchup'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['gamification'] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update catch-up item.');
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

  const launchMinWinMutation = useMutation({
    mutationFn: () => {
      const target = analyticsQuery.data?.recommendedWinTarget;
      const targetCourseId = target?.courseId ?? coursesQuery.data?.[0]?.id ?? '';
      return apiClient.createSession({
        courseId: targetCourseId,
        mode: 'LowEnergyWin',
        energyLevel: 'Low',
        targetDurationMin: 15,
        targetConceptIds: target?.conceptId ? [target.conceptId] : undefined,
      });
    },
    onSuccess: (session) => {
      navigate(`/sessions/${session.id}`);
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to launch 15-Min Win session.');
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
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight m-0">Catch-Up Ledger</h1>
          <p className="text-xs mt-1 mb-0" style={{ color: 'var(--ink-muted)' }}>
            Missed a lecture or paused halfway? No guilt — triage what unlocks upcoming exams and let low-yield extras go.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div
            className="px-3 py-1.5 rounded-md border flex items-center gap-2 text-xs tabular-nums"
            style={{
              backgroundColor: 'var(--bg-pane)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <Clock className="w-3.5 h-3.5" style={{ color: 'var(--accent-amber)' }} aria-hidden="true" />
            <span className="font-mono-code font-semibold">{openMinutes} min</span>
            <span style={{ color: 'var(--ink-muted)' }}>open triage</span>
          </div>

          <button
            type="button"
            onClick={() => setTriageModalOpen(true)}
            className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            Calm Triage Wizard
          </button>
        </div>
      </div>

      {/* Add Catch-Up Item */}
      <section className="desk-pane p-4 sm:p-5 space-y-3">
        <h2 className="wb-section-heading inline-flex items-center gap-2 m-0">
          <Plus className="w-4 h-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
          Log a Catch-Up Item
        </h2>
        <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
          <div className="sm:col-span-2">
            <label htmlFor="cu-course" className="wb-field-label">Course</label>
            <select
              id="cu-course"
              aria-label="Catch-up course"
              value={courseId || courses[0]?.id || ''}
              onChange={(e) => setCourseId(e.target.value)}
              className="desk-input w-full"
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
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="cu-kind" className="wb-field-label">Kind</label>
            <select
              id="cu-kind"
              aria-label="Catch-up kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as CatchUpKind)}
              className="desk-input w-full"
            >
              {CATCH_UP_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="cu-tier" className="wb-field-label">Tier</label>
            <select
              id="cu-tier"
              aria-label="Triage tier"
              value={triageTier}
              onChange={(e) => setTriageTier(e.target.value as TriageTier)}
              className="desk-input w-full"
            >
              {TRIAGE_TIERS.map((tier) => (
                <option key={tier} value={tier}>
                  {tier}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-1">
            <label htmlFor="cu-min" className="wb-field-label">Est. min</label>
            <input
              id="cu-min"
              aria-label="Estimated minutes"
              type="number"
              min={5}
              max={240}
              value={estMinutes}
              onChange={(e) => setEstMinutes(Number.parseInt(e.target.value, 10) || 25)}
              className="desk-input w-full font-mono-code tabular-nums"
              title="Estimated minutes"
            />
          </div>

          <div className="sm:col-span-3">
            <label htmlFor="cu-desc" className="wb-field-label">Description</label>
            <input
              id="cu-desc"
              aria-label="Catch-up description"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Review Lecture 3 slides 12-24"
              className="desk-input w-full"
            />
          </div>

          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={createMutation.isPending || courses.length === 0 || !description.trim()}
              className="desk-btn-primary w-full px-3 py-2 text-xs cursor-pointer"
            >
              Add Item
            </button>
          </div>
        </form>

        {(errorMsg || catchUpQuery.isError || analyticsQuery.isError) && (
          <p role="alert" className="text-xs m-0" style={{ color: 'var(--accent-amber)' }}>
            {errorMsg ??
              (catchUpQuery.isError
                ? 'Could not load catch-up items from the API server.'
                : 'Could not load ranked triage analytics from the API server.')}
          </p>
        )}
      </section>

      {/* Filter Bar & Hairline Ledger */}
      <section className="desk-pane overflow-hidden">
        <div
          className="px-4 py-3 border-b flex flex-wrap items-center justify-between gap-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Triage tier filter">
            {(['All', ...TRIAGE_TIERS] as TierFilter[]).map((tier) => (
              <button
                key={tier}
                type="button"
                onClick={() => setTierFilter(tier)}
                className="px-2.5 py-1 rounded text-xs font-medium cursor-pointer transition-colors"
                style={{
                  backgroundColor:
                    tierFilter === tier ? 'var(--accent-primary-soft)' : 'transparent',
                  color: tierFilter === tier ? 'var(--accent-primary)' : 'var(--ink-secondary)',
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
          <p className="text-xs px-4 py-6 m-0" style={{ color: 'var(--ink-muted)' }}>
            Loading ledger...
          </p>
        ) : visibleItems.length === 0 ? (
          <div className="py-10 px-6 text-center space-y-2">
            <Sparkles className="w-5 h-5 mx-auto" style={{ color: 'var(--accent-emerald)' }} />
            <p className="text-sm font-medium m-0">Nothing waiting in this filter</p>
            <p className="text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
              You&apos;re caught up here. Keep your energy for today&apos;s focus block.
            </p>
          </div>
        ) : (
          <ul
            className="divide-y list-none p-0 m-0"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {visibleItems.map((item) => {
              const course = courseMap.get(item.courseId);
              const style = TIER_STYLES[item.triageTier];
              const isOpen = item.status === 'Open' || item.status === 'Scheduled';
              return (
                <li
                  key={item.id}
                  className="wb-row px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="inline-flex items-center gap-1 text-[11px] font-medium px-1.5 py-0.5 rounded"
                        style={{ backgroundColor: style.bg, color: style.fg }}
                      >
                        <Layers className="w-3 h-3" aria-hidden="true" />
                        {style.label}
                      </span>
                      {course && (
                        <span className="font-mono-code text-xs font-semibold">
                          {course.code}
                        </span>
                      )}
                      <span className="text-xs tabular-nums" style={{ color: 'var(--ink-muted)' }}>
                        {item.kind} · ~{item.estMinutes} min · {item.status}
                      </span>
                    </div>
                    <p className="text-sm font-medium m-0">{item.description}</p>
                  </div>

                  {isOpen ? (
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => launchTriageMutation.mutate(item.courseId)}
                        className="desk-btn-primary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs cursor-pointer"
                      >
                        <Play className="w-3 h-3" aria-hidden="true" />
                        Triage Session
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateMutation.mutate({
                            id: item.id,
                            patch: { status: 'Resolved', resolvedAt: new Date().toISOString() },
                          })
                        }
                        className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs cursor-pointer"
                      >
                        <Check className="w-3 h-3" aria-hidden="true" />
                        Resolve
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateMutation.mutate({
                            id: item.id,
                            patch: { status: 'Dismissed', resolvedAt: null },
                          })
                        }
                        className="desk-btn-ghost inline-flex items-center gap-1 px-2 py-1.5 text-xs cursor-pointer"
                        title="Skip without guilt"
                      >
                        <X className="w-3 h-3" aria-hidden="true" />
                        Skip
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        updateMutation.mutate({
                          id: item.id,
                          patch: { status: 'Open', resolvedAt: null },
                        })
                      }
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

      <CatchUpTriageModal
        open={triageModalOpen}
        loading={!analyticsQuery.data && (analyticsQuery.isLoading || unfilteredCatchUpQuery.isLoading)}
        triage={
          analyticsQuery.data?.triage ??
          (() => {
            if (analyticsQuery.isLoading || unfilteredCatchUpQuery.isLoading) {
              const empty: AnalyticsTriageSummary = {
                openCount: 0,
                inactiveDays: 0,
                shouldOfferTriage: false,
                reason: null,
                totalEstMinutes: 0,
                items: [],
                byTier: { Critical: [], Important: [], Skippable: [] },
              };
              return empty;
            }
            const sourceItems = unfilteredCatchUpQuery.data ?? [];
            const openItems = sourceItems
              .filter((i) => i.status === 'Open' && courseMap.has(i.courseId))
              .map((i) => ({
                ...i,
                examLinked: false,
                prerequisiteCount: 0,
                examYieldWeight: 0,
                courseCode: courseMap.get(i.courseId)?.code ?? '',
                courseName: courseMap.get(i.courseId)?.name ?? '',
              }));
            const fallback: AnalyticsTriageSummary = {
              openCount: openItems.length,
              inactiveDays: 0,
              shouldOfferTriage: openItems.length >= 3,
              reason: null,
              totalEstMinutes: openItems.reduce((sum, i) => sum + i.estMinutes, 0),
              items: openItems,
              byTier: {
                Critical: openItems.filter((i) => i.triageTier === 'Critical'),
                Important: openItems.filter((i) => i.triageTier === 'Important'),
                Skippable: openItems.filter((i) => i.triageTier === 'Skippable'),
              },
            };
            return fallback;
          })()
        }
        recommendedWinTarget={analyticsQuery.data?.recommendedWinTarget}
        onUpdateItem={async (id, patch) => {
          await updateMutation.mutateAsync({ id, patch });
        }}
        onLaunchMinWin={() => {
          setTriageModalOpen(false);
          if (analyticsQuery.data?.recommendedWinTarget?.courseId || courses[0]?.id) {
            launchMinWinMutation.mutate();
          }
        }}
        onLaunchTriageSession={(targetCourseId) => {
          setTriageModalOpen(false);
          const resolvedCourseId = targetCourseId ?? courses[0]?.id;
          if (resolvedCourseId) {
            launchTriageMutation.mutate(resolvedCourseId);
          }
        }}
        onClose={() => setTriageModalOpen(false)}
      />
    </div>
  );
}
