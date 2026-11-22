import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Calendar,
  CalendarPlus,
  CheckCircle2,
  Pencil,
  Plus,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  ARCHETYPE_LABELS,
  CourseFormModal,
  QuartileFormModal,
} from '../components/QuartileCourseModals.js';
import {
  apiClient,
  type Course,
  type CreateCourseRequest,
  type CreateQuartileRequest,
} from '../lib/api-client.js';

function CoursePassRiskBadge({ courseId }: { courseId: string }) {
  const passRiskQuery = useQuery({
    queryKey: ['course-pass-risk', courseId],
    queryFn: () => apiClient.getCoursePassRisk(courseId),
    staleTime: 60_000,
  });

  if (passRiskQuery.isLoading || !passRiskQuery.data) {
    return (
      <span
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px]"
        style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--ink-muted)' }}
      >
        Checking pass rules...
      </span>
    );
  }

  const { evaluation, verifiedExamMasteryPct } = passRiskQuery.data;

  if (evaluation.passRiskWarning) {
    return (
      <span
        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium"
        style={{ backgroundColor: 'var(--accent-amber-soft)', color: 'var(--accent-amber)' }}
        title={evaluation.passRiskWarning}
      >
        <ShieldAlert className="w-3 h-3 shrink-0" aria-hidden="true" />
        Pass-Risk Watch ({verifiedExamMasteryPct}% mastery)
      </span>
    );
  }

  return (
    <span
      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium"
      style={{ backgroundColor: 'var(--accent-emerald-soft)', color: 'var(--accent-emerald)' }}
    >
      <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
      On Track ({verifiedExamMasteryPct}% mastery)
    </span>
  );
}

export function CoursesPage() {
  const queryClient = useQueryClient();
  const [selectedQuartileId, setSelectedQuartileId] = useState<string>('all');
  const [quartileModalOpen, setQuartileModalOpen] = useState(false);
  const [courseModalOpen, setCourseModalOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState<Course | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  const quartilesQuery = useQuery({
    queryKey: ['quartiles'],
    queryFn: () => apiClient.listQuartiles(),
  });

  const coursesQuery = useQuery({
    queryKey: ['courses', selectedQuartileId],
    queryFn: () =>
      apiClient.listCourses({
        quartileId: selectedQuartileId === 'all' ? undefined : selectedQuartileId,
        includeArchived: false,
      }),
  });

  const createQuartileMutation = useMutation({
    mutationFn: (payload: CreateQuartileRequest) => apiClient.createQuartile(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['quartiles'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['gamification'] });
      setQuartileModalOpen(false);
    },
  });

  const [quartileActionError, setQuartileActionError] = useState<string | null>(null);

  const invalidateQuartileDependentQueries = () => {
    void queryClient.invalidateQueries({ queryKey: ['quartiles'] });
    void queryClient.invalidateQueries({ queryKey: ['courses'] });
    void queryClient.invalidateQueries({ queryKey: ['exams'] });
    void queryClient.invalidateQueries({ queryKey: ['catchup'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
    void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
    void queryClient.invalidateQueries({ queryKey: ['gamification'] });
    void queryClient.invalidateQueries({ queryKey: ['archive-quartiles'] });
    void queryClient.invalidateQueries({ queryKey: ['archive-search'] });
  };

  const archiveQuartileMutation = useMutation({
    mutationFn: (id: string) => apiClient.archiveQuartile(id),
    onSuccess: () => {
      setQuartileActionError(null);
      invalidateQuartileDependentQueries();
    },
    onError: (err) => {
      setQuartileActionError(
        err instanceof Error ? err.message : 'Unable to archive quartile right now.'
      );
    },
  });

  const activateQuartileMutation = useMutation({
    mutationFn: (id: string) => apiClient.updateQuartile(id, { status: 'Active' }),
    onSuccess: () => {
      setQuartileActionError(null);
      invalidateQuartileDependentQueries();
    },
    onError: (err) => {
      setQuartileActionError(
        err instanceof Error ? err.message : 'Unable to activate quartile right now.'
      );
    },
  });

  const quartileMutationPending =
    archiveQuartileMutation.isPending || activateQuartileMutation.isPending;

  const createCourseMutation = useMutation({
    mutationFn: (payload: CreateCourseRequest) => apiClient.createCourse(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['courses'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['gamification'] });
      setCourseModalOpen(false);
    },
  });

  const updateCourseMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: CreateCourseRequest }) =>
      apiClient.updateCourse(id, payload),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['courses'] });
      void queryClient.invalidateQueries({ queryKey: ['course-pass-risk', vars.id] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['gamification'] });
      setEditingCourse(null);
      setCourseModalOpen(false);
    },
  });

  const deleteCourseMutation = useMutation({
    mutationFn: (id: string) => apiClient.deleteCourse(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['courses'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['gamification'] });
    },
  });

  const quartiles = quartilesQuery.data ?? [];
  const courses = coursesQuery.data ?? [];
  const nonArchivedQuartiles = quartiles.filter((q) => q.status !== 'Archived');
  const activeQuartile =
    nonArchivedQuartiles.find((q) => q.status === 'Active') ?? nonArchivedQuartiles[0];
  const modalQuartiles = editingCourse
    ? quartiles.filter((q) => q.status !== 'Archived' || q.id === editingCourse.quartileId)
    : nonArchivedQuartiles;
  const selectedNonArchivedQuartileId =
    selectedQuartileId !== 'all' &&
    nonArchivedQuartiles.some((q) => q.id === selectedQuartileId)
      ? selectedQuartileId
      : activeQuartile?.id;

  const handleQuartileSubmit = async (payload: CreateQuartileRequest) => {
    setModalError(null);
    try {
      await createQuartileMutation.mutateAsync(payload);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to save quartile.');
    }
  };

  const handleCourseSubmit = async (payload: CreateCourseRequest) => {
    setModalError(null);
    try {
      if (editingCourse) {
        await updateCourseMutation.mutateAsync({ id: editingCourse.id, payload });
      } else {
        await createCourseMutation.mutateAsync(payload);
      }
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to save course.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Quartiles &amp; Courses</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--ink-muted)' }}>
            Manage TU/e quartiles, course archetypes, grading weights, and hard pass thresholds.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              setQuartileModalOpen(true);
            }}
            className="desk-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs cursor-pointer"
          >
            <CalendarPlus className="w-3.5 h-3.5" aria-hidden="true" />
            New Quartile
          </button>
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              setEditingCourse(null);
              setCourseModalOpen(true);
            }}
            disabled={nonArchivedQuartiles.length === 0}
            className="desk-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Add Course
          </button>
        </div>
      </div>

      {/* Quartiles Strip */}
      <section className="desk-pane p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold inline-flex items-center gap-2">
            <Calendar className="w-4 h-4" style={{ color: 'var(--accent-indigo)' }} aria-hidden="true" />
            Quartiles
          </h2>
          <div className="flex items-center gap-2 text-xs">
            <Link
              to="/archive"
              className="desk-btn-secondary px-2.5 py-1 text-xs no-underline"
            >
              Browse Archive
            </Link>
            <button
              type="button"
              onClick={() => setSelectedQuartileId('all')}
              className="px-2.5 py-1 rounded-lg cursor-pointer"
              style={{
                backgroundColor:
                  selectedQuartileId === 'all' ? 'var(--accent-indigo-soft)' : 'transparent',
                color:
                  selectedQuartileId === 'all' ? 'var(--accent-indigo)' : 'var(--ink-muted)',
              }}
            >
              All ({quartiles.length})
            </button>
          </div>
        </div>

        {quartileActionError && (
          <div
            role="alert"
            className="rounded-lg px-3.5 py-2.5 text-xs"
            style={{
              backgroundColor: 'var(--accent-amber-soft)',
              color: 'var(--accent-amber)',
            }}
          >
            {quartileActionError}
          </div>
        )}

        {quartiles.length === 0 ? (
          <p className="text-xs py-2" style={{ color: 'var(--ink-muted)' }}>
            No quartiles yet. Click &ldquo;New Quartile&rdquo; to set up your current TU/e quartile.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {quartiles.map((q) => {
              const isSelected = selectedQuartileId === q.id;
              return (
                <div
                  key={q.id}
                  className="desk-pane-subtle p-3.5 flex flex-col justify-between gap-2.5"
                  style={{
                    borderColor: isSelected ? 'var(--accent-indigo)' : 'var(--border-subtle)',
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedQuartileId(isSelected ? 'all' : q.id)
                      }
                      className="text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold">Quartile {q.number}</span>
                        <span
                          className="text-[11px] px-2 py-0.5 rounded-full font-medium"
                          style={{
                            backgroundColor:
                              q.status === 'Active'
                                ? 'var(--accent-emerald-soft)'
                                : 'var(--bg-canvas)',
                            color:
                              q.status === 'Active'
                                ? 'var(--accent-emerald)'
                                : 'var(--ink-muted)',
                          }}
                        >
                          {q.status}
                        </span>
                      </div>
                      <p className="text-xs mt-1 font-mono-code" style={{ color: 'var(--ink-muted)' }}>
                        {q.startDate} → {q.endDate}
                      </p>
                      <p className="text-[11px] mt-0.5" style={{ color: 'var(--ink-muted)' }}>
                        Exams: {q.examStartDate} to {q.examEndDate}
                      </p>
                    </button>

                    <div className="flex items-center gap-1">
                      {q.status !== 'Active' && (
                        <button
                          type="button"
                          disabled={quartileMutationPending}
                          onClick={() => activateQuartileMutation.mutate(q.id)}
                          className="desk-btn-secondary px-2 py-1 text-[11px] cursor-pointer"
                        >
                          Activate
                        </button>
                      )}
                      {q.status !== 'Archived' && (
                        <button
                          type="button"
                          disabled={quartileMutationPending}
                          onClick={() => archiveQuartileMutation.mutate(q.id)}
                          aria-label={`Archive quartile ${q.number}`}
                          className="desk-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] cursor-pointer"
                          title="Archive quartile and move courses to read-only archive"
                        >
                          <Archive className="w-3 h-3" aria-hidden="true" />
                          Archive Quartile
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Courses Grid */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold">
          Courses ({courses.length})
        </h2>

        {coursesQuery.isLoading ? (
          <div className="desk-pane p-6 text-sm" style={{ color: 'var(--ink-muted)' }}>
            Loading courses...
          </div>
        ) : courses.length === 0 ? (
          <div className="desk-pane p-8 text-center space-y-2">
            <AlertTriangle className="w-5 h-5 mx-auto" style={{ color: 'var(--accent-amber)' }} />
            <p className="text-sm font-medium">No courses in this view</p>
            <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
              Add your TU/e courses with grading rules so Aristotle can track pass floors and exam readiness.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {courses.map((course) => (
              <article
                key={course.id}
                className="desk-pane p-5 flex flex-col justify-between gap-4"
                style={{ borderTop: `3px solid ${course.colorHex}` }}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono-code text-sm font-semibold">
                          {course.code}
                        </span>
                        <span
                          className="text-[11px] px-2 py-0.5 rounded-full"
                          style={{ backgroundColor: 'var(--bg-pane-elevated)', color: 'var(--ink-secondary)' }}
                        >
                          {ARCHETYPE_LABELS[course.archetype]}
                        </span>
                        <span className="text-xs" style={{ color: 'var(--ink-muted)' }}>
                          {course.ects} ECTS · Target {course.targetGrade}
                        </span>
                      </div>
                      <h3 className="text-base font-semibold mt-1">{course.name}</h3>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setModalError(null);
                          setEditingCourse(course);
                          setCourseModalOpen(true);
                        }}
                        aria-label={`Edit ${course.code}`}
                        className="p-1.5 rounded-lg cursor-pointer"
                        style={{ color: 'var(--ink-muted)' }}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteCourseMutation.mutate(course.id)}
                        aria-label={`Delete ${course.code}`}
                        className="p-1.5 rounded-lg cursor-pointer"
                        style={{ color: 'var(--ink-muted)' }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div>
                    <CoursePassRiskBadge courseId={course.id} />
                  </div>

                  {/* Grading Rules Summary */}
                  {course.gradingRules.components.length > 0 && (
                    <div className="desk-pane-subtle p-3 space-y-1.5 text-xs">
                      <div className="flex flex-wrap gap-2">
                        {course.gradingRules.components.map((comp) => (
                          <span
                            key={comp.id}
                            className="px-2 py-0.5 rounded"
                            style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--ink-secondary)' }}
                          >
                            {comp.name}: {comp.weightPct}%
                            {comp.dropLowestK > 0 ? ` (drop ${comp.dropLowestK})` : ''}
                          </span>
                        ))}
                      </div>
                      {course.gradingRules.passThresholds.length > 0 && (
                        <p className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                          Hard floors:{' '}
                          {course.gradingRules.passThresholds
                            .map((t) => {
                              const compName = t.componentId
                                ? course.gradingRules.components.find((c) => c.id === t.componentId)
                                    ?.name ?? t.componentId
                                : 'Overall';
                              return `${compName} ≥ ${t.minGrade.toFixed(1)}`;
                            })
                            .join(' · ')}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-end pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                  <Link
                    to={`/courses/${course.id}`}
                    className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs no-underline"
                  >
                    Open Course Desk
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <QuartileFormModal
        open={quartileModalOpen}
        onClose={() => setQuartileModalOpen(false)}
        onSubmit={handleQuartileSubmit}
        submitting={createQuartileMutation.isPending}
        errorMessage={modalError}
      />

      <CourseFormModal
        open={courseModalOpen}
        quartiles={modalQuartiles}
        defaultQuartileId={selectedNonArchivedQuartileId}
        initialCourse={editingCourse}
        onClose={() => {
          setCourseModalOpen(false);
          setEditingCourse(null);
        }}
        onSubmit={handleCourseSubmit}
        submitting={createCourseMutation.isPending || updateCourseMutation.isPending}
        errorMessage={modalError}
      />
    </div>
  );
}
