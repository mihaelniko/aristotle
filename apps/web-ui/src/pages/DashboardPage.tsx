import { useContext, useEffect, useState } from 'react';
import { QueryClientContext, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { EnergyLevel, MasteryState, SessionMode, TriageTier } from '@aristotle/shared';
import {
  ArrowRight,
  BookOpen,
  Brain,
  CalendarPlus,
  Clock,
  FileText,
  Flame,
  GraduationCap,
  Layers,
  Play,
  Plus,
  Sparkles,
} from 'lucide-react';
import { Link, useInRouterContext, useNavigate } from 'react-router-dom';
import {
  ARCHETYPE_LABELS,
  CourseFormModal,
  QuartileFormModal,
} from '../components/QuartileCourseModals.js';
import { CatchUpTriageModal } from '../components/dashboard/CatchUpTriageModal.js';
import { ExamReadinessCard } from '../components/dashboard/ExamReadinessCard.js';
import { StreakFreezeWidget } from '../components/dashboard/StreakFreezeWidget.js';
import { WeeklyQuestsCard } from '../components/dashboard/WeeklyQuestsCard.js';
import {
  apiClient,
  type AnalyticsOverviewResponse,
  type Course,
  type CreateCourseRequest,
  type CreateQuartileRequest,
  type GamificationSummaryResponse,
  type Quartile,
  type RecommendedWinTarget,
  type StreakSummary,
  type UpdateCatchUpRequest,
} from '../lib/api-client.js';

export interface DashboardLaunchIntent {
  mode: SessionMode;
  courseId?: string;
  courseCode?: string;
  lectureId?: string;
  assignmentId?: string;
  examId?: string;
  catchUpId?: string;
  conceptId?: string;
  energyLevel?: EnergyLevel;
  targetDurationMin?: number;
}

export interface DashboardQueueInput {
  todaysLectures: Array<{
    id: string;
    courseId?: string;
    courseCode: string;
    courseName?: string;
    weekNumber?: number;
    title: string;
    scheduledAt?: string | null;
    status?: string;
    hasSlides?: boolean;
  }>;
  urgentAssignments: Array<{
    id: string;
    courseId?: string;
    courseCode: string;
    title: string;
    dueAt: string;
    weightPct?: number;
    platform?: string;
    status?: string;
  }>;
  urgentDblMilestones?: Array<{
    id: string;
    courseId?: string;
    courseCode: string;
    title: string;
    dueAt: string;
    status?: string;
  }>;
  examPrepBlocks: Array<{
    examId: string;
    courseId?: string;
    courseCode: string;
    title: string;
    kind?: string;
    examAt: string;
    daysRemaining: number;
    readiness?: {
      overallReadinessPct: number;
      passRiskLevel: string;
      summaryText?: string;
    };
  }>;
  dueRecalls: Array<{
    conceptId: string;
    courseId?: string;
    courseCode: string;
    title: string;
    masteryState: MasteryState;
    nextReviewAt?: string;
    retrievability?: number | null;
    stabilityDays?: number | null;
    needsRefresh?: boolean;
  }>;
  topCatchUpItem: {
    id: string;
    courseId?: string;
    courseCode?: string;
    triageTier: TriageTier;
    description: string;
    estMinutes: number;
  } | null;
  weeklyActiveMinutes: number;
  quartileActiveMinutes?: number;
  streak?: StreakSummary;
}

export interface DashboardPageProps {
  queue?: DashboardQueueInput;
  analytics?: AnalyticsOverviewResponse;
  gamification?: GamificationSummaryResponse;
  gamificationLoading?: boolean;
  gamificationError?: string | null;
  onRetryGamification?: () => void;
  onLaunchSession?: (intent: DashboardLaunchIntent) => void;
  onUpdateCatchUpItem?: (id: string, patch: UpdateCatchUpRequest) => Promise<void>;
  quartiles?: Quartile[];
  courses?: Course[];
  onCreateQuartile?: (payload: CreateQuartileRequest) => Promise<void>;
  onCreateCourse?: (payload: CreateCourseRequest) => Promise<void>;
  launchingWin?: boolean;
  isLoading?: boolean;
  errorMessage?: string | null;
}

function formatDurationMinutes(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const hrs = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hrs === 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return 'Flexible';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const MASTERY_COLOR: Record<MasteryState, string> = {
  Untouched: 'var(--mastery-untouched)',
  Exposed: 'var(--mastery-exposed)',
  Shaky: 'var(--mastery-shaky)',
  Solid: 'var(--mastery-solid)',
  ExamReady: 'var(--mastery-exam-ready)',
};

function DashboardView({
  queue,
  analytics,
  gamification,
  gamificationLoading = false,
  gamificationError = null,
  onRetryGamification,
  onLaunchSession,
  onUpdateCatchUpItem,
  quartiles = [],
  courses = [],
  onCreateQuartile,
  onCreateCourse,
  launchingWin = false,
  isLoading = false,
  errorMessage = null,
}: DashboardPageProps) {
  const inRouter = useInRouterContext();
  const [quartileModalOpen, setQuartileModalOpen] = useState(false);
  const [courseModalOpen, setCourseModalOpen] = useState(false);
  const [triageModalOpen, setTriageModalOpen] = useState(() =>
    Boolean(analytics?.triage.shouldOfferTriage)
  );
  const [hasAutoOfferedTriage, setHasAutoOfferedTriage] = useState(() =>
    Boolean(analytics?.triage.shouldOfferTriage)
  );
  const [modalError, setModalError] = useState<string | null>(null);
  const [submittingModal, setSubmittingModal] = useState(false);

  useEffect(() => {
    if (!hasAutoOfferedTriage && analytics?.triage.shouldOfferTriage) {
      setTriageModalOpen(true);
      setHasAutoOfferedTriage(true);
    }
  }, [hasAutoOfferedTriage, analytics?.triage.shouldOfferTriage]);

  const activeQuartile =
    quartiles.find((q) => q.status === 'Active') ?? quartiles[0] ?? null;

  const courseById = new Map(courses.map((c) => [c.id, c]));

  const launch = (intent: DashboardLaunchIntent) => {
    onLaunchSession?.(intent);
  };

  const launchMinWin = (target: RecommendedWinTarget | null) => {
    const fallbackCourse = courses[0];
    launch({
      mode: 'LowEnergyWin',
      courseId: target?.courseId ?? fallbackCourse?.id,
      courseCode: target?.courseCode ?? fallbackCourse?.code,
      conceptId: target?.conceptId,
      energyLevel: 'Low',
      targetDurationMin: 15,
    });
  };

  const handleSaveQuartile = async (payload: CreateQuartileRequest) => {
    if (!onCreateQuartile) return;
    setModalError(null);
    setSubmittingModal(true);
    try {
      await onCreateQuartile(payload);
      setQuartileModalOpen(false);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to create quartile.');
    } finally {
      setSubmittingModal(false);
    }
  };

  const handleSaveCourse = async (payload: CreateCourseRequest) => {
    if (!onCreateCourse) return;
    setModalError(null);
    setSubmittingModal(true);
    try {
      await onCreateCourse(payload);
      setCourseModalOpen(false);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to create course.');
    } finally {
      setSubmittingModal(false);
    }
  };

  const weeklyMinutes = queue?.weeklyActiveMinutes ?? 0;
  const quartileMinutes = queue?.quartileActiveMinutes ?? 0;
  const streak = queue?.streak;
  const topCatchUp = queue?.topCatchUpItem ?? null;
  const topCatchUpCourseCode =
    topCatchUp?.courseCode ?? (topCatchUp?.courseId ? courseById.get(topCatchUp.courseId)?.code : undefined);

  const hasQueueWork =
    (queue?.todaysLectures.length ?? 0) > 0 ||
    (queue?.urgentAssignments.length ?? 0) > 0 ||
    (queue?.examPrepBlocks.length ?? 0) > 0 ||
    (queue?.dueRecalls.length ?? 0) > 0;

  return (
    <div className="space-y-6">
      {/* Header & Honest Active Study Hours Row */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="desk-pane p-5 lg:col-span-2 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider" style={{ color: 'var(--accent-indigo)' }}>
                Today&apos;s Study Desk
              </p>
              <h1 className="text-2xl font-semibold tracking-tight mt-1">
                Calm focus, one clear step at a time
              </h1>
              <p className="text-sm mt-1" style={{ color: 'var(--ink-muted)' }}>
                {activeQuartile
                  ? `Active Quartile Q${activeQuartile.number} (${activeQuartile.startDate} to ${activeQuartile.endDate})`
                  : 'Create your active TU/e quartile and courses below to build your daily study queue.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setModalError(null);
                  setQuartileModalOpen(true);
                }}
                className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs cursor-pointer"
              >
                <CalendarPlus className="w-3.5 h-3.5" aria-hidden="true" />
                New Quartile
              </button>
              <button
                type="button"
                onClick={() => {
                  setModalError(null);
                  setCourseModalOpen(true);
                }}
                disabled={quartiles.length === 0 && Boolean(onCreateCourse)}
                className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-2 text-xs cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Add Course
              </button>
            </div>
          </div>

          {/* Courses Quick Strip */}
          <div>
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--ink-muted)' }}>
                Your Courses ({courses.length})
              </span>
              {inRouter ? (
                <Link
                  to="/courses"
                  className="inline-flex items-center gap-1 text-xs font-medium"
                  style={{ color: 'var(--accent-indigo)' }}
                >
                  Manage all
                  <ArrowRight className="w-3 h-3" />
                </Link>
              ) : (
                <a
                  href="/courses"
                  className="inline-flex items-center gap-1 text-xs font-medium"
                  style={{ color: 'var(--accent-indigo)' }}
                >
                  Manage all
                </a>
              )}
            </div>

            {courses.length === 0 ? (
              <div className="desk-pane-subtle px-4 py-3 text-xs" style={{ color: 'var(--ink-muted)' }}>
                {quartiles.length === 0
                  ? 'Start by clicking "New Quartile", then add your TU/e courses.'
                  : 'No courses added to this quartile yet. Click "Add Course" to add your first course.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                {courses.map((course) => {
                  const cardContent = (
                    <div
                      className="desk-pane-subtle p-3 h-full flex flex-col justify-between gap-2 transition-colors hover:border-indigo-400/60"
                      style={{ borderLeft: `3px solid ${course.colorHex}` }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-code text-xs font-semibold" style={{ color: 'var(--ink-primary)' }}>
                          {course.code}
                        </span>
                        <span className="text-[11px] px-1.5 py-0.5 rounded" style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--ink-muted)' }}>
                          {course.ects} ECTS
                        </span>
                      </div>
                      <div>
                        <p className="text-sm font-medium leading-snug line-clamp-1">{course.name}</p>
                        <p className="text-[11px] mt-0.5" style={{ color: 'var(--ink-muted)' }}>
                          {ARCHETYPE_LABELS[course.archetype]}
                        </p>
                      </div>
                    </div>
                  );

                  return inRouter ? (
                    <Link key={course.id} to={`/courses/${course.id}`} className="block no-underline">
                      {cardContent}
                    </Link>
                  ) : (
                    <a key={course.id} href={`/courses/${course.id}`} className="block no-underline">
                      {cardContent}
                    </a>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Honest Active Study Hours Widget */}
        <div className="desk-pane p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--ink-muted)' }}>
              Active Study Time
            </span>
            <Clock className="w-4 h-4" style={{ color: 'var(--accent-sky)' }} aria-hidden="true" />
          </div>

          <div>
            <div className="text-3xl font-semibold tracking-tight font-mono-code">
              {formatDurationMinutes(weeklyMinutes)}
            </div>
            <p className="text-xs mt-1" style={{ color: 'var(--ink-muted)' }}>
              Verified active focus this week (idle time excluded)
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <div>
              <p className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                Quartile Total
              </p>
              <p className="text-sm font-semibold font-mono-code mt-0.5">
                {formatDurationMinutes(quartileMinutes)}
              </p>
            </div>
            <div>
              <p className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                Focus Rhythm
              </p>
              <p className="text-sm font-semibold inline-flex items-center gap-1 mt-0.5">
                <Flame className="w-3.5 h-3.5" style={{ color: 'var(--accent-amber)' }} aria-hidden="true" />
                {streak ? `${streak.streakCount}d` : 'Ready'}
              </p>
            </div>
          </div>
        </div>
      </section>

      {errorMessage && (
        <div
          role="alert"
          className="desk-pane px-4 py-3 text-sm"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            borderColor: 'color-mix(in srgb, var(--accent-amber) 35%, transparent)',
          }}
        >
          {errorMessage}
        </div>
      )}

      {/* Calm Triage Trigger Banner when open items or absence exist */}
      {analytics && (analytics.triage.openCount > 0 || analytics.triage.inactiveDays >= 3) && (
        <section
          aria-label="Calm Triage Banner"
          className="desk-pane px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          style={{
            backgroundColor: 'var(--accent-indigo-soft)',
            borderColor: 'color-mix(in srgb, var(--accent-indigo) 30%, transparent)',
          }}
        >
          <p className="text-xs sm:text-sm" style={{ color: 'var(--ink-primary)' }}>
            {analytics.triage.reason ??
              `${analytics.triage.openCount} open catch-up item${analytics.triage.openCount === 1 ? '' : 's'} (~${analytics.triage.totalEstMinutes} min) ready for calm triage.`}
          </p>
          <button
            type="button"
            onClick={() => setTriageModalOpen(true)}
            className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer shrink-0"
          >
            <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            Open Calm Triage Wizard
          </button>
        </section>
      )}

      {/* Motivation & Forecasting Row: Streak/Freeze + 15-Min Win and Exam-Readiness Meter */}
      {analytics && (
        <section className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <div className="xl:col-span-1">
            <StreakFreezeWidget
              streak={analytics.streak}
              recommendedWinTarget={analytics.recommendedWinTarget}
              onLaunchMinWin={launchMinWin}
              launchingWin={launchingWin}
            />
          </div>
          <div className="xl:col-span-2">
            <ExamReadinessCard
              examReadiness={analytics.examReadiness}
              quartileForecast={analytics.quartileForecast}
              onLaunchExamPrep={(exam) =>
                launch({
                  mode: 'ExamPrepCoached',
                  courseId: exam.courseId,
                  courseCode: exam.courseCode,
                  examId: exam.examId,
                  conceptId: exam.weakConcepts[0]?.id,
                })
              }
            />
          </div>
        </section>
      )}

      {/* Anti-Grind Weekly Quests & Mastery XP Card */}
      {(gamification || gamificationLoading || gamificationError) && (
        <WeeklyQuestsCard
          gamification={gamification}
          isLoading={gamificationLoading}
          errorMessage={gamificationError}
          onRetry={onRetryGamification}
        />
      )}

      {/* Single Top Catch-Up Item Card (Zero-Guilt Cap: strictly 1 item shown on Dashboard) */}
      {topCatchUp && (
        <section
          aria-label="Top Catch-Up Suggestion"
          className="desk-pane p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            borderColor: 'color-mix(in srgb, var(--accent-amber) 35%, transparent)',
          }}
        >
          <div className="flex items-start gap-3">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
              style={{ backgroundColor: 'var(--bg-pane)', color: 'var(--accent-amber)' }}
            >
              <Layers className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full"
                  style={{ backgroundColor: 'var(--bg-pane)', color: 'var(--accent-amber)' }}
                >
                  Top Catch-Up · {topCatchUp.triageTier}
                </span>
                {topCatchUpCourseCode && (
                  <span className="font-mono-code text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>
                    {topCatchUpCourseCode}
                  </span>
                )}
                <span className="text-xs" style={{ color: 'var(--ink-muted)' }}>
                  ~{topCatchUp.estMinutes} min
                </span>
              </div>
              <p className="text-sm font-medium mt-1" style={{ color: 'var(--ink-primary)' }}>
                {topCatchUp.description}
              </p>
              <p className="text-xs mt-0.5" style={{ color: 'var(--ink-muted)' }}>
                Only showing the single highest-leverage catch-up step so your desk stays calm.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                launch({
                  mode: 'CatchUpTriage',
                  courseId: topCatchUp.courseId,
                  courseCode: topCatchUpCourseCode,
                  catchUpId: topCatchUp.id,
                })
              }
              className="desk-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              Tackle Now
            </button>
            {inRouter ? (
              <Link to="/catchup" className="desk-btn-secondary px-3 py-2 text-xs no-underline">
                Full Ledger
              </Link>
            ) : (
              <a href="/catchup" className="desk-btn-secondary px-3 py-2 text-xs no-underline">
                Full Ledger
              </a>
            )}
          </div>
        </section>
      )}

      {/* Today's Study Queue Grid */}
      <section aria-label="Today's Study Queue" className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Today&apos;s Study Queue</h2>
          {isLoading && (
            <span className="text-xs" style={{ color: 'var(--ink-muted)' }}>
              Refreshing queue...
            </span>
          )}
        </div>

        {!isLoading && !hasQueueWork ? (
          <div className="desk-pane p-8 text-center space-y-2">
            <Sparkles className="w-6 h-6 mx-auto" style={{ color: 'var(--accent-indigo)' }} />
            <h3 className="text-sm font-semibold">Your queue is clear for today</h3>
            <p className="text-xs max-w-md mx-auto" style={{ color: 'var(--ink-muted)' }}>
              Open any course to upload lecture slides, add upcoming assignments or exams, or start a guided Lecture Learning session.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Today's Lectures */}
            <div className="desk-pane p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold inline-flex items-center gap-2">
                  <BookOpen className="w-4 h-4" style={{ color: 'var(--accent-indigo)' }} aria-hidden="true" />
                  Lectures to Study
                </h3>
                <span className="text-xs font-mono-code" style={{ color: 'var(--ink-muted)' }}>
                  {queue?.todaysLectures.length ?? 0}
                </span>
              </div>

              {(queue?.todaysLectures.length ?? 0) === 0 ? (
                <p className="text-xs py-2" style={{ color: 'var(--ink-muted)' }}>
                  No lectures scheduled for today.
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {queue?.todaysLectures.map((lecture) => (
                    <li
                      key={lecture.id}
                      className="desk-pane-subtle p-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono-code text-xs font-semibold" style={{ color: 'var(--accent-indigo)' }}>
                            {lecture.courseCode}
                          </span>
                          {lecture.weekNumber !== undefined && (
                            <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                              Week {lecture.weekNumber}
                            </span>
                          )}
                          {lecture.hasSlides && (
                            <span
                              className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded"
                              style={{ backgroundColor: 'var(--accent-sky-soft)', color: 'var(--accent-sky)' }}
                            >
                              <FileText className="w-3 h-3" aria-hidden="true" />
                              Slides
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-medium mt-0.5 truncate">{lecture.title}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          launch({
                            mode: 'LectureLearning',
                            courseId: lecture.courseId,
                            courseCode: lecture.courseCode,
                            lectureId: lecture.id,
                          })
                        }
                        className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs shrink-0 cursor-pointer"
                      >
                        <Play className="w-3 h-3" aria-hidden="true" />
                        Launch Session
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Urgent Assignments */}
            <div className="desk-pane p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold inline-flex items-center gap-2">
                  <FileText className="w-4 h-4" style={{ color: 'var(--accent-amber)' }} aria-hidden="true" />
                  Upcoming Assignments
                </h3>
                <span className="text-xs font-mono-code" style={{ color: 'var(--ink-muted)' }}>
                  {queue?.urgentAssignments.length ?? 0}
                </span>
              </div>

              {(queue?.urgentAssignments.length ?? 0) === 0 ? (
                <p className="text-xs py-2" style={{ color: 'var(--ink-muted)' }}>
                  No urgent assignments due in the next 7 days.
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {queue?.urgentAssignments.map((assignment) => (
                    <li
                      key={assignment.id}
                      className="desk-pane-subtle p-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono-code text-xs font-semibold" style={{ color: 'var(--accent-amber)' }}>
                            {assignment.courseCode}
                          </span>
                          <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                            Due {formatShortDate(assignment.dueAt)}
                          </span>
                          {assignment.weightPct ? (
                            <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                              {assignment.weightPct}%
                            </span>
                          ) : null}
                        </div>
                        <p className="text-sm font-medium mt-0.5 truncate">{assignment.title}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          launch({
                            mode: 'AssignmentCoach',
                            courseId: assignment.courseId,
                            courseCode: assignment.courseCode,
                            assignmentId: assignment.id,
                          })
                        }
                        className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs shrink-0 cursor-pointer"
                      >
                        <Play className="w-3 h-3" aria-hidden="true" />
                        Coach Me
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Exam Prep Blocks */}
            <div className="desk-pane p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold inline-flex items-center gap-2">
                  <GraduationCap className="w-4 h-4" style={{ color: 'var(--mastery-exam-ready)' }} aria-hidden="true" />
                  Exam Prep Ramp-Up
                </h3>
                <span className="text-xs font-mono-code" style={{ color: 'var(--ink-muted)' }}>
                  {queue?.examPrepBlocks.length ?? 0}
                </span>
              </div>

              {(queue?.examPrepBlocks.length ?? 0) === 0 ? (
                <p className="text-xs py-2" style={{ color: 'var(--ink-muted)' }}>
                  No exams currently inside their ramp-up window.
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {queue?.examPrepBlocks.map((block) => (
                    <li
                      key={block.examId}
                      className="desk-pane-subtle p-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono-code text-xs font-semibold" style={{ color: 'var(--accent-indigo)' }}>
                            {block.courseCode}
                          </span>
                          <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                            {block.daysRemaining}d remaining
                          </span>
                          {block.readiness && (
                            <span
                              className="text-[11px] px-1.5 py-0.5 rounded font-mono-code"
                              style={{
                                backgroundColor: 'var(--accent-indigo-soft)',
                                color: 'var(--accent-indigo)',
                              }}
                            >
                              {Math.round(block.readiness.overallReadinessPct)}% ready
                            </span>
                          )}
                        </div>
                        {inRouter ? (
                          <Link
                            to={`/exams/${block.examId}`}
                            className="text-sm font-medium mt-0.5 truncate block no-underline hover:underline"
                            style={{ color: 'var(--ink-primary)' }}
                          >
                            {block.title}
                          </Link>
                        ) : (
                          <a
                            href={`/exams/${block.examId}`}
                            className="text-sm font-medium mt-0.5 truncate block no-underline hover:underline"
                            style={{ color: 'var(--ink-primary)' }}
                          >
                            {block.title}
                          </a>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {inRouter ? (
                          <Link
                            to={`/exams/${block.examId}`}
                            className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs no-underline"
                          >
                            Exam Hub
                          </Link>
                        ) : (
                          <a
                            href={`/exams/${block.examId}`}
                            className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs no-underline"
                          >
                            Exam Hub
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            launch({
                              mode: 'ExamPrepCoached',
                              courseId: block.courseId,
                              courseCode: block.courseCode,
                              examId: block.examId,
                            })
                          }
                          className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs shrink-0 cursor-pointer"
                        >
                          <Play className="w-3 h-3" aria-hidden="true" />
                          Exam Prep
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Due Cold Recalls */}
            <div className="desk-pane p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold inline-flex items-center gap-2">
                  <Brain className="w-4 h-4" style={{ color: 'var(--mastery-solid)' }} aria-hidden="true" />
                  Due Cold Recalls
                </h3>
                <span className="text-xs font-mono-code" style={{ color: 'var(--ink-muted)' }}>
                  {queue?.dueRecalls.length ?? 0}
                </span>
              </div>

              {(queue?.dueRecalls.length ?? 0) === 0 ? (
                <p className="text-xs py-2" style={{ color: 'var(--ink-muted)' }}>
                  All verified concepts are fresh — no spaced-repetition reviews due right now.
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {queue?.dueRecalls.map((recall) => (
                    <li
                      key={recall.conceptId}
                      className="desk-pane-subtle needs-refresh-ring p-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-code text-xs font-semibold">
                            {recall.courseCode}
                          </span>
                          <span
                            className="inline-flex items-center gap-1 text-[11px] font-medium"
                            style={{ color: MASTERY_COLOR[recall.masteryState] }}
                          >
                            <span
                              className="w-2 h-2 rounded-full"
                              style={{ backgroundColor: MASTERY_COLOR[recall.masteryState] }}
                            />
                            {recall.masteryState} · Needs Refresh
                          </span>
                          {typeof recall.retrievability === 'number' &&
                            Number.isFinite(recall.retrievability) && (
                              <span
                                className="font-mono-code text-[10px] font-medium px-1.5 py-0.5 rounded"
                                style={{
                                  backgroundColor: 'var(--accent-amber-soft)',
                                  color: 'var(--accent-amber)',
                                }}
                              >
                                {Math.round(
                                  Math.min(1, Math.max(0, recall.retrievability)) * 100
                                )}
                                % retention
                              </span>
                            )}
                        </div>
                        <p className="text-sm font-medium mt-0.5 truncate">{recall.title}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          launch({
                            mode: 'LowEnergyWin',
                            courseId: recall.courseId,
                            courseCode: recall.courseCode,
                            conceptId: recall.conceptId,
                            energyLevel: 'Low',
                            targetDurationMin: 15,
                          })
                        }
                        className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs shrink-0 cursor-pointer"
                      >
                        <Play className="w-3 h-3" aria-hidden="true" />
                        Recall
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </section>

      <QuartileFormModal
        open={quartileModalOpen}
        onClose={() => setQuartileModalOpen(false)}
        onSubmit={handleSaveQuartile}
        submitting={submittingModal}
        errorMessage={modalError}
      />

      <CourseFormModal
        open={courseModalOpen}
        quartiles={quartiles}
        defaultQuartileId={activeQuartile?.id}
        onClose={() => setCourseModalOpen(false)}
        onSubmit={handleSaveCourse}
        submitting={submittingModal}
        errorMessage={modalError}
      />

      {analytics && (
        <CatchUpTriageModal
          open={triageModalOpen}
          triage={analytics.triage}
          recommendedWinTarget={analytics.recommendedWinTarget}
          onUpdateItem={async (id, patch) => {
            if (onUpdateCatchUpItem) {
              await onUpdateCatchUpItem(id, patch);
            }
          }}
          onLaunchMinWin={() => {
            setTriageModalOpen(false);
            launchMinWin(analytics.recommendedWinTarget);
          }}
          onLaunchTriageSession={(targetCourseId) => {
            setTriageModalOpen(false);
            const fallbackCourse = courses[0];
            launch({
              mode: 'CatchUpTriage',
              courseId: targetCourseId ?? fallbackCourse?.id,
              courseCode: targetCourseId ? courseById.get(targetCourseId)?.code : fallbackCourse?.code,
            });
          }}
          onClose={() => setTriageModalOpen(false)}
        />
      )}
    </div>
  );
}

function LiveDashboardPage(props: DashboardPageProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [launchingWin, setLaunchingWin] = useState(false);

  const todayQuery = useQuery({
    queryKey: ['dashboard-today'],
    queryFn: () => apiClient.getTodayQueue(),
    enabled: props.queue === undefined,
  });

  const analyticsQuery = useQuery({
    queryKey: ['analytics-overview'],
    queryFn: () => apiClient.getAnalyticsOverview(),
    enabled: props.analytics === undefined,
  });

  const gamificationQuery = useQuery({
    queryKey: ['gamification'],
    queryFn: () => apiClient.getGamification(),
    enabled: props.gamification === undefined,
  });

  const quartilesQuery = useQuery({
    queryKey: ['quartiles'],
    queryFn: () => apiClient.listQuartiles(),
    enabled: props.quartiles === undefined,
  });

  const coursesQuery = useQuery({
    queryKey: ['courses'],
    queryFn: () => apiClient.listCourses({ includeArchived: false }),
    enabled: props.courses === undefined,
  });

  const createQuartileMutation = useMutation({
    mutationFn: (payload: CreateQuartileRequest) => apiClient.createQuartile(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['quartiles'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['gamification'] });
    },
  });

  const createCourseMutation = useMutation({
    mutationFn: (payload: CreateCourseRequest) => apiClient.createCourse(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['courses'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['gamification'] });
    },
  });

  const updateCatchUpMutation = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateCatchUpRequest }) =>
      apiClient.updateCatchUp(id, patch),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
      void queryClient.invalidateQueries({ queryKey: ['catchup'] });
      void queryClient.invalidateQueries({ queryKey: ['gamification'] });
    },
  });

  const handleLiveLaunch = async (intent: DashboardLaunchIntent) => {
    if (props.onLaunchSession) {
      props.onLaunchSession(intent);
      return;
    }
    const isWinLaunch = intent.mode === 'LowEnergyWin';
    if (isWinLaunch && launchingWin) {
      return;
    }
    const courses = props.courses ?? coursesQuery.data ?? [];
    const courseId =
      intent.courseId ??
      courses.find((c) => c.code === intent.courseCode)?.id;
    if (!courseId) {
      setLaunchError('Select or create a course before launching a study session.');
      return;
    }
    setLaunchError(null);
    if (isWinLaunch) {
      setLaunchingWin(true);
    }
    try {
      const assets = await apiClient.listAssets(courseId);
      const newestPdf = [...assets]
        .filter(
          (a) => a.mimeType === 'application/pdf' || a.originalFilename.toLowerCase().endsWith('.pdf')
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      const session = await apiClient.createSession({
        courseId,
        mode: intent.mode,
        energyLevel: intent.energyLevel ?? (intent.mode === 'LowEnergyWin' ? 'Low' : undefined),
        targetDurationMin:
          intent.targetDurationMin ?? (intent.mode === 'LowEnergyWin' ? 15 : undefined),
        linkedLectureIds: intent.lectureId ? [intent.lectureId] : undefined,
        targetConceptIds: intent.conceptId ? [intent.conceptId] : undefined,
        linkedAssignmentId: intent.assignmentId ?? null,
        linkedExamId: intent.examId ?? null,
        activeAssetId: newestPdf?.id ?? null,
      });
      navigate(`/sessions/${session.id}`);
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : 'Unable to launch study session.');
    } finally {
      if (isWinLaunch) {
        setLaunchingWin(false);
      }
    }
  };

  const combinedError =
    launchError ??
    (todayQuery.isError
      ? 'Could not load Today Study Queue from the API server.'
      : analyticsQuery.isError
        ? 'Could not load Exam-Readiness & Streak Analytics from the API server.'
        : null);

  return (
    <DashboardView
      queue={props.queue ?? todayQuery.data}
      analytics={props.analytics ?? analyticsQuery.data}
      gamification={props.gamification ?? gamificationQuery.data}
      gamificationLoading={
        props.gamificationLoading ??
        (props.gamification === undefined && gamificationQuery.isLoading)
      }
      gamificationError={
        props.gamificationError ??
        (gamificationQuery.isError
          ? 'Could not load Weekly Quests & Mastery XP from the API server.'
          : null)
      }
      onRetryGamification={
        props.onRetryGamification ??
        (() => {
          void gamificationQuery.refetch();
        })
      }
      quartiles={props.quartiles ?? quartilesQuery.data ?? []}
      courses={props.courses ?? coursesQuery.data ?? []}
      onLaunchSession={(intent) => void handleLiveLaunch(intent)}
      onUpdateCatchUpItem={async (id, patch) => {
        if (props.onUpdateCatchUpItem) {
          await props.onUpdateCatchUpItem(id, patch);
        } else {
          await updateCatchUpMutation.mutateAsync({ id, patch });
        }
      }}
      onCreateQuartile={async (payload) => {
        if (props.onCreateQuartile) {
          await props.onCreateQuartile(payload);
        } else {
          await createQuartileMutation.mutateAsync(payload);
        }
      }}
      onCreateCourse={async (payload) => {
        if (props.onCreateCourse) {
          await props.onCreateCourse(payload);
        } else {
          await createCourseMutation.mutateAsync(payload);
        }
      }}
      launchingWin={props.launchingWin ?? launchingWin}
      isLoading={
        todayQuery.isLoading ||
        analyticsQuery.isLoading ||
        quartilesQuery.isLoading ||
        coursesQuery.isLoading
      }
      errorMessage={combinedError}
    />
  );
}

export function DashboardPage(props: DashboardPageProps) {
  const queryClient = useContext(QueryClientContext);
  if (queryClient && props.queue === undefined) {
    return <LiveDashboardPage {...props} />;
  }
  return <DashboardView {...props} />;
}
