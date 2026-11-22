import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ALLOWED_AIDS,
  EXAM_KINDS,
  type AllowedAids,
  type ExamKind,
} from '@aristotle/shared';
import {
  ArrowRight,
  Calendar,
  Flame,
  GraduationCap,
  Lock,
  Plus,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  apiClient,
  type Course,
  type ExamSummaryItem,
  type PassRiskLevel,
} from '../lib/api-client.js';

function defaultLeadDaysForKind(kind: ExamKind): number {
  switch (kind) {
    case 'Midterm':
      return 7;
    case 'Final':
      return 14;
    case 'Resit':
      return 10;
    case 'Quiz':
      return 3;
  }
}

function defaultDurationForKind(kind: ExamKind): number {
  switch (kind) {
    case 'Midterm':
      return 90;
    case 'Final':
      return 180;
    case 'Resit':
      return 180;
    case 'Quiz':
      return 30;
  }
}

function defaultDatePlusDays(days: number): string {
  const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

function formatExamDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

function riskColors(level: PassRiskLevel): { bg: string; color: string } {
  switch (level) {
    case 'High':
      return { bg: 'var(--accent-amber-soft)', color: 'var(--accent-amber)' };
    case 'Medium':
      return { bg: 'var(--accent-sky-soft)', color: 'var(--accent-sky)' };
    case 'Low':
      return { bg: 'var(--accent-emerald-soft)', color: 'var(--accent-emerald)' };
  }
}

export function ExamsPage() {
  const queryClient = useQueryClient();
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');
  const [modalOpen, setModalOpen] = useState(false);

  // Add Exam modal state
  const [formCourseId, setFormCourseId] = useState<string>('');
  const [formKind, setFormKind] = useState<ExamKind>('Midterm');
  const [formTitle, setFormTitle] = useState('');
  const [formDate, setFormDate] = useState(() => defaultDatePlusDays(5));
  const [formDuration, setFormDuration] = useState<number>(90);
  const [formAllowedAids, setFormAllowedAids] = useState<AllowedAids>('ClosedBook');
  const [formPassThreshold, setFormPassThreshold] = useState<string>('5.0');
  const [formLeadDays, setFormLeadDays] = useState<number>(7);
  const [leadDaysTouched, setLeadDaysTouched] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const coursesQuery = useQuery({
    queryKey: ['courses'],
    queryFn: () => apiClient.listCourses({ includeArchived: false }),
  });

  const examsQuery = useQuery({
    queryKey: ['exams', selectedCourseId],
    queryFn: () =>
      apiClient.listExams(selectedCourseId ? { courseId: selectedCourseId } : undefined),
  });

  const courses: Course[] = coursesQuery.data ?? [];
  const exams: ExamSummaryItem[] = [...(examsQuery.data ?? [])].sort((a, b) =>
    a.examAt.localeCompare(b.examAt)
  );

  const createExamMutation = useMutation({
    mutationFn: () => {
      const targetCourseId = formCourseId || selectedCourseId || courses[0]?.id || '';
      if (!targetCourseId) {
        throw new Error('Create or select a course before adding an exam.');
      }
      const isoExamAt = formDate
        ? new Date(`${formDate}T09:00:00.000Z`).toISOString()
        : new Date(Date.now() + 7 * 86400_000).toISOString();

      return apiClient.createExam(targetCourseId, {
        kind: formKind,
        title: formTitle.trim(),
        examAt: isoExamAt,
        durationMinutes: Math.max(15, Number(formDuration) || 90),
        allowedAids: formAllowedAids,
        passThreshold: formPassThreshold.trim()
          ? Number.parseFloat(formPassThreshold)
          : null,
        rampUpLeadDays: Math.max(1, Number(formLeadDays) || defaultLeadDaysForKind(formKind)),
      });
    },
    onSuccess: () => {
      setModalOpen(false);
      setFormTitle('');
      setFormError(null);
      setLeadDaysTouched(false);
      void queryClient.invalidateQueries({ queryKey: ['exams'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Unable to create exam.');
    },
  });

  const openAddModal = () => {
    setFormError(null);
    setFormCourseId(selectedCourseId || courses[0]?.id || '');
    setFormKind('Midterm');
    setFormTitle('');
    setFormDate(defaultDatePlusDays(5));
    setFormDuration(defaultDurationForKind('Midterm'));
    setFormAllowedAids('ClosedBook');
    setFormPassThreshold('5.0');
    setFormLeadDays(defaultLeadDaysForKind('Midterm'));
    setLeadDaysTouched(false);
    setModalOpen(true);
  };

  const handleKindChange = (nextKind: ExamKind) => {
    setFormKind(nextKind);
    setFormDuration(defaultDurationForKind(nextKind));
    if (!leadDaysTouched) {
      setFormLeadDays(defaultLeadDaysForKind(nextKind));
    }
  };

  const handleSubmitModal = (e: FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim()) {
      setFormError('Please enter an exam title.');
      return;
    }
    createExamMutation.mutate();
  };

  const rampUpCount = exams.filter((e) => e.rampUpActive).length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="desk-pane p-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p
            className="text-xs font-medium uppercase tracking-wider m-0"
            style={{ color: 'var(--accent-indigo)' }}
          >
            Exam Hub
          </p>
          <h1 className="text-2xl font-semibold tracking-tight mt-1 mb-0">
            Calm, Blueprint-Driven Exam Prep
          </h1>
          <p className="text-sm mt-1 mb-0" style={{ color: 'var(--ink-muted)' }}>
            Track upcoming exams, map past-exam point yield, launch timed proctored simulations, and
            turn mistakes into targeted drills.
            {rampUpCount > 0 ? ` (${rampUpCount} in active ramp-up window)` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex items-center gap-1.5 text-xs">
            <span className="sr-only">Filter exams by course</span>
            <select
              aria-label="Filter exams by course"
              value={selectedCourseId}
              onChange={(e) => setSelectedCourseId(e.target.value)}
              className="desk-input text-xs py-2"
            >
              <option value="">All Courses</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} — {c.name}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            disabled={courses.length === 0}
            onClick={openAddModal}
            className="desk-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Add Exam
          </button>
        </div>
      </section>

      {/* Exam Cards */}
      {examsQuery.isLoading ? (
        <div className="desk-pane p-8 text-sm" style={{ color: 'var(--ink-muted)' }}>
          Loading upcoming exams…
        </div>
      ) : examsQuery.isError ? (
        <div
          role="alert"
          className="desk-pane p-5 text-sm"
          style={{ backgroundColor: 'var(--accent-amber-soft)', color: 'var(--accent-amber)' }}
        >
          Unable to load exams from the Aristotle API server.
        </div>
      ) : exams.length === 0 ? (
        <div className="desk-pane p-8 text-center space-y-2.5">
          <GraduationCap
            className="w-7 h-7 mx-auto"
            style={{ color: 'var(--accent-indigo)' }}
            aria-hidden="true"
          />
          <h2 className="text-sm font-semibold m-0">No exams scheduled yet</h2>
          <p className="text-xs max-w-md mx-auto m-0" style={{ color: 'var(--ink-muted)' }}>
            {courses.length === 0
              ? 'Create a course first on the Dashboard or Courses page, then add your midterms and finals here.'
              : 'Click "Add Exam" to set up your exam blueprint, allowed aids, and ramp-up track.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {exams.map((exam) => {
            const pct = Math.max(0, Math.min(100, Math.round(exam.readiness.overallReadinessPct)));
            const riskStyle = riskColors(exam.readiness.passRiskLevel);

            return (
              <article
                key={exam.id}
                className="desk-pane p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  {/* Top Pill Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="font-mono-code text-xs font-semibold px-2 py-0.5 rounded"
                        style={{
                          backgroundColor: 'var(--accent-indigo-soft)',
                          color: 'var(--accent-indigo)',
                        }}
                      >
                        {exam.courseCode}
                      </span>
                      <span
                        className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                        style={{
                          backgroundColor: 'var(--bg-pane-elevated)',
                          color: 'var(--ink-secondary)',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        {exam.kind}
                      </span>
                      {exam.rampUpActive && (
                        <span
                          className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full"
                          style={{
                            backgroundColor: 'var(--accent-amber-soft)',
                            color: 'var(--accent-amber)',
                          }}
                        >
                          <Flame className="w-3 h-3" aria-hidden="true" />
                          Ramp-Up Track Active
                        </span>
                      )}
                    </div>

                    <span
                      className="inline-flex items-center gap-1 text-xs font-mono-code"
                      style={{ color: 'var(--ink-muted)' }}
                    >
                      <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
                      {exam.daysRemaining}d left
                    </span>
                  </div>

                  {/* Title & Date */}
                  <div>
                    <h2 className="text-base font-semibold tracking-tight m-0">{exam.title}</h2>
                    <p className="text-xs mt-0.5 mb-0" style={{ color: 'var(--ink-muted)' }}>
                      {exam.courseName} · {formatExamDate(exam.examAt)} · {exam.durationMinutes} min
                    </p>
                  </div>

                  {/* Allowed Aids & Pass Floor */}
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-medium"
                      style={{
                        backgroundColor: 'var(--bg-pane-elevated)',
                        color: 'var(--ink-secondary)',
                        border: '1px solid var(--border-subtle)',
                      }}
                    >
                      <Lock className="w-3 h-3" aria-hidden="true" />
                      {exam.allowedAids}
                    </span>

                    {exam.passThreshold !== null && (
                      <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono-code font-medium"
                        style={{
                          backgroundColor: 'var(--bg-pane-elevated)',
                          color: 'var(--ink-secondary)',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        Min {exam.passThreshold.toFixed(1)}
                      </span>
                    )}

                    <span
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium"
                      style={{ backgroundColor: riskStyle.bg, color: riskStyle.color }}
                    >
                      <ShieldAlert className="w-3 h-3" aria-hidden="true" />
                      {exam.readiness.passRiskLevel} risk
                    </span>
                  </div>

                  {/* Transparent Readiness Bar */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span style={{ color: 'var(--ink-secondary)' }}>Exam Readiness</span>
                      <span
                        className="font-mono-code font-semibold"
                        style={{ color: 'var(--accent-indigo)' }}
                      >
                        {pct}%
                      </span>
                    </div>
                    <div
                      className="w-full h-2 rounded-full overflow-hidden"
                      style={{ backgroundColor: 'var(--bg-subtle)' }}
                      role="progressbar"
                      aria-valuenow={pct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={`${exam.title} readiness`}
                    >
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${pct}%`,
                          backgroundColor:
                            pct >= 80
                              ? 'var(--accent-emerald)'
                              : pct >= 55
                                ? 'var(--accent-indigo)'
                                : 'var(--accent-amber)',
                        }}
                      />
                    </div>
                    <p className="text-[11px] m-0" style={{ color: 'var(--ink-muted)' }}>
                      {exam.readiness.summaryText}
                    </p>
                  </div>
                </div>

                {/* Footer counts + CTA */}
                <div
                  className="pt-3 border-t flex flex-wrap items-center justify-between gap-2 text-xs"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex flex-wrap items-center gap-3 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                    <span>{exam.attemptCount} attempts</span>
                    <span className="inline-flex items-center gap-1">
                      <Sparkles className="w-3 h-3" style={{ color: 'var(--accent-violet)' }} aria-hidden="true" />
                      {exam.syntheticPaperCount} synthetic
                    </span>
                    <span>{exam.questionMappingCount} mapped</span>
                  </div>

                  <Link
                    to={`/exams/${exam.id}`}
                    className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs no-underline"
                  >
                    Open Exam Hub
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Add Exam Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add Exam"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(0, 0, 0, 0.55)' }}
        >
          <div className="desk-pane w-full max-w-lg p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold m-0">Add Exam</h2>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setModalOpen(false)}
                className="desk-btn-secondary p-1.5 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {formError && (
              <div
                role="alert"
                className="rounded-lg px-3 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--accent-amber-soft)',
                  color: 'var(--accent-amber)',
                }}
              >
                {formError}
              </div>
            )}

            <form onSubmit={handleSubmitModal} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 text-xs">
                  <span className="font-medium block" style={{ color: 'var(--ink-secondary)' }}>
                    Course
                  </span>
                  <select
                    aria-label="Course"
                    value={formCourseId}
                    onChange={(e) => setFormCourseId(e.target.value)}
                    className="desk-input w-full"
                  >
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} — {c.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="font-medium block" style={{ color: 'var(--ink-secondary)' }}>
                    Exam Kind
                  </span>
                  <select
                    aria-label="Exam Kind"
                    value={formKind}
                    onChange={(e) => handleKindChange(e.target.value as ExamKind)}
                    className="desk-input w-full"
                  >
                    {EXAM_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="space-y-1 text-xs block">
                <span className="font-medium block" style={{ color: 'var(--ink-secondary)' }}>
                  Exam Title
                </span>
                <input
                  aria-label="Exam Title"
                  type="text"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="e.g. 2IT60 Midterm Exam"
                  className="desk-input w-full"
                  required
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 text-xs">
                  <span className="font-medium block" style={{ color: 'var(--ink-secondary)' }}>
                    Exam Date
                  </span>
                  <input
                    aria-label="Exam Date"
                    type="date"
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="desk-input w-full"
                    required
                  />
                </label>

                <label className="space-y-1 text-xs">
                  <span className="font-medium block" style={{ color: 'var(--ink-secondary)' }}>
                    Allowed Aids
                  </span>
                  <select
                    aria-label="Allowed Aids"
                    value={formAllowedAids}
                    onChange={(e) => setFormAllowedAids(e.target.value as AllowedAids)}
                    className="desk-input w-full"
                  >
                    {ALLOWED_AIDS.map((aid) => (
                      <option key={aid} value={aid}>
                        {aid}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="space-y-1 text-xs">
                  <span className="font-medium block" style={{ color: 'var(--ink-secondary)' }}>
                    Duration (min)
                  </span>
                  <input
                    aria-label="Duration minutes"
                    type="number"
                    min={15}
                    max={300}
                    value={formDuration}
                    onChange={(e) => setFormDuration(Number.parseInt(e.target.value, 10) || 90)}
                    className="desk-input w-full font-mono-code"
                  />
                </label>

                <label className="space-y-1 text-xs">
                  <span className="font-medium block" style={{ color: 'var(--ink-secondary)' }}>
                    Pass Floor
                  </span>
                  <input
                    aria-label="Pass Floor"
                    type="number"
                    min={1}
                    max={10}
                    step="0.1"
                    value={formPassThreshold}
                    onChange={(e) => setFormPassThreshold(e.target.value)}
                    className="desk-input w-full font-mono-code"
                  />
                </label>

                <label className="space-y-1 text-xs">
                  <span className="font-medium block" style={{ color: 'var(--ink-secondary)' }}>
                    Ramp-Up Lead Days
                  </span>
                  <input
                    aria-label="Ramp-Up Lead Days"
                    type="number"
                    min={1}
                    max={60}
                    value={formLeadDays}
                    onChange={(e) => {
                      setLeadDaysTouched(true);
                      setFormLeadDays(Number.parseInt(e.target.value, 10) || 7);
                    }}
                    className="desk-input w-full font-mono-code"
                  />
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="desk-btn-secondary px-3.5 py-2 text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createExamMutation.isPending || !formTitle.trim()}
                  className="desk-btn-primary px-4 py-2 text-xs cursor-pointer"
                >
                  {createExamMutation.isPending ? 'Creating…' : 'Create Exam'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
