import { useContext, useEffect, useState } from 'react';
import { QueryClientContext, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  EnergyLevel,
  HydratedSessionDto,
  MasteryState,
  SessionMode,
  TriageTier,
} from '@aristotle/shared';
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
import { getQuartileWeekInfo } from '../lib/quartile-week.js';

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
  activeSessions?: HydratedSessionDto[];
  onCreateQuartile?: (payload: CreateQuartileRequest) => Promise<void>;
  onCreateCourse?: (payload: CreateCourseRequest) => Promise<void>;
  launchingWin?: boolean;
  isLoading?: boolean;
  errorMessage?: string | null;
}

type QueueTab = 'all' | 'lectures' | 'assignments' | 'exams' | 'recalls';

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
  activeSessions = [],
  onCreateQuartile,
  onCreateCourse,
  launchingWin = false,
  isLoading = false,
  errorMessage = null,
}: DashboardPageProps) {
  const inRouter = useInRouterContext();
  const [queueTab, setQueueTab] = useState<QueueTab>('all');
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
  const activeQuartileWeek = getQuartileWeekInfo(activeQuartile);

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
    topCatchUp?.courseCode ??
    (topCatchUp?.courseId ? courseById.get(topCatchUp.courseId)?.code : undefined);

  const lectures = queue?.todaysLectures ?? [];
  const assignments = queue?.urgentAssignments ?? [];
  const examBlocks = queue?.examPrepBlocks ?? [];
  const recalls = queue?.dueRecalls ?? [];
  const totalQueueCount = lectures.length + assignments.length + examBlocks.length + recalls.length;
  const hasQueueWork = totalQueueCount > 0;

  const resumableSession = activeSessions.find(
    (s) => s.status === 'Active' || s.status === 'Paused'
  );
  const resumableCourse = resumableSession
    ? courseById.get(resumableSession.courseId)
    : undefined;

  const showLectures = queueTab === 'all' || queueTab === 'lectures';
  const showAssignments = queueTab === 'all' || queueTab === 'assignments';
  const showExams = queueTab === 'all' || queueTab === 'exams';
  const showRecalls = queueTab === 'all' || queueTab === 'recalls';

  const queueFilterTabs: Array<{ id: QueueTab; label: string; count: number }> = [
    { id: 'all', label: 'All', count: totalQueueCount },
    { id: 'lectures', label: 'Lectures', count: lectures.length },
    { id: 'assignments', label: 'Assignments', count: assignments.length },
    { id: 'exams', label: 'Exams', count: examBlocks.length },
    { id: 'recalls', label: 'Recalls', count: recalls.length },
  ];

  const todayLabel = new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });

  return (
    <div className="space-y-5">
      {/* Header Row */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight m-0">Today</h1>
          <p className="text-xs mt-1 mb-0" style={{ color: 'var(--ink-muted)' }}>
            {activeQuartile
              ? `${todayLabel} — Quartile Q${activeQuartile.number}${
                  activeQuartileWeek ? ` · ${activeQuartileWeek.weekLabel}` : ''
                }${activeQuartileWeek?.isExamPeriod ? ' (Exam period)' : ''} (${activeQuartile.startDate} to ${activeQuartile.endDate})`
              : `${todayLabel} — Create your active TU/e quartile and courses to build your daily focus queue.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              setQuartileModalOpen(true);
            }}
            className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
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
            className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Add Course
          </button>
        </div>
      </header>

      {/* Unified 4-Metric Tabular KPI Bar */}
      <section
        aria-label="Study metrics summary"
        className="desk-pane grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x overflow-hidden"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="px-4 py-3" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="flex items-center justify-between text-xs" style={{ color: 'var(--ink-muted)' }}>
            <span>Active this week</span>
            <Clock className="w-3.5 h-3.5" style={{ color: 'var(--accent-sky)' }} aria-hidden="true" />
          </div>
          <div className="text-xl font-semibold font-mono-code tracking-tight mt-1">
            {formatDurationMinutes(weeklyMinutes)}
          </div>
          <p className="text-[11px] m-0 mt-0.5" style={{ color: 'var(--ink-muted)' }}>
            Idle time excluded
          </p>
        </div>

        <div className="px-4 py-3" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="text-xs" style={{ color: 'var(--ink-muted)' }}>
            Quartile total
          </div>
          <div className="text-xl font-semibold font-mono-code tracking-tight mt-1">
            {formatDurationMinutes(quartileMinutes)}
          </div>
          <p className="text-[11px] m-0 mt-0.5" style={{ color: 'var(--ink-muted)' }}>
            {activeQuartile ? `Q${activeQuartile.number} logged` : 'No active quartile'}
          </p>
        </div>

        <div className="px-4 py-3" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="flex items-center justify-between text-xs" style={{ color: 'var(--ink-muted)' }}>
            <span>Focus rhythm</span>
            <Flame className="w-3.5 h-3.5" style={{ color: 'var(--accent-amber)' }} aria-hidden="true" />
          </div>
          <div className="text-xl font-semibold font-mono-code tracking-tight mt-1">
            {streak ? `${streak.streakCount}d` : 'Ready'}
          </div>
          <p className="text-[11px] m-0 mt-0.5" style={{ color: 'var(--ink-muted)' }}>
            {streak ? `${streak.freezeTokensBalance}/2 freeze shields` : 'Start today’s block'}
          </p>
        </div>

        <div className="px-4 py-3" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="text-xs" style={{ color: 'var(--ink-muted)' }}>
            Verified mastery
          </div>
          <div className="text-xl font-semibold font-mono-code tracking-tight mt-1">
            {analytics ? `${analytics.quartileForecast.overallMasteryPct}%` : `${courses.length}`}
          </div>
          <p className="text-[11px] m-0 mt-0.5" style={{ color: 'var(--ink-muted)' }}>
            {analytics
              ? `${analytics.quartileForecast.solidOrExamReadyConcepts}/${analytics.quartileForecast.totalConcepts} concepts solid`
              : `${courses.length === 1 ? 'Active course' : 'Active courses'}`}
          </p>
        </div>
      </section>

      {errorMessage && (
        <div
          role="alert"
          className="desk-pane px-4 py-3 text-xs"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            borderColor: 'color-mix(in srgb, var(--accent-amber) 35%, transparent)',
            color: 'var(--ink-primary)',
          }}
        >
          {errorMessage}
        </div>
      )}

      {/* Active Session Resume Bar */}
      {resumableSession && (
        <section
          aria-label="Resume active session"
          className="desk-pane px-4 py-2.5 flex flex-wrap items-center justify-between gap-3"
          style={{ borderLeft: '3px solid var(--accent-emerald)' }}
        >
          <div className="flex items-center gap-2.5 min-w-0 text-xs">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{
                backgroundColor:
                  resumableSession.status === 'Active'
                    ? 'var(--accent-emerald)'
                    : 'var(--accent-amber)',
              }}
            />
            <span className="font-mono-code font-semibold" style={{ color: 'var(--ink-primary)' }}>
              {resumableCourse?.code ?? 'Session'}
            </span>
            <span className="truncate" style={{ color: 'var(--ink-secondary)' }}>
              {resumableSession.mode.replace(/([a-z])([A-Z])/g, '$1 $2')} ({resumableSession.status}) —{' '}
              {formatDurationMinutes(Math.floor((resumableSession.activeFocusSec ?? 0) / 60))} focused
            </span>
          </div>
          {inRouter ? (
            <Link
              to={`/sessions/${resumableSession.id}`}
              className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1 text-xs no-underline shrink-0"
            >
              <Play className="w-3 h-3" aria-hidden="true" />
              Resume Study Desk
            </Link>
          ) : (
            <a
              href={`/sessions/${resumableSession.id}`}
              className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1 text-xs no-underline shrink-0"
            >
              <Play className="w-3 h-3" aria-hidden="true" />
              Resume Study Desk
            </a>
          )}
        </section>
      )}

      {/* Calm Triage Trigger Banner when open items or absence exist */}
      {analytics && (analytics.triage.openCount > 0 || analytics.triage.inactiveDays >= 3) && (
        <section
          aria-label="Calm Triage Banner"
          className="desk-pane px-4 py-2.5 flex flex-wrap items-center justify-between gap-3"
          style={{ borderLeft: '3px solid var(--accent-primary)' }}
        >
          <p className="text-xs m-0" style={{ color: 'var(--ink-primary)' }}>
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

      {/* Main 2-Column Workbench Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Primary Column (8 cols): Focus Queue, Top Catch-Up, Exam Readiness */}
        <div className="xl:col-span-8 space-y-5 min-w-0">
          {/* Unified Today's Study Queue */}
          <section aria-label="Today's Study Queue" className="desk-pane overflow-hidden">
            <div
              className="px-4 py-3 border-b flex flex-wrap items-center justify-between gap-3"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-2">
                <h2 className="wb-section-heading m-0">Today&apos;s Study Queue</h2>
                {isLoading && (
                  <span className="text-xs" style={{ color: 'var(--ink-muted)' }}>
                    Refreshing…
                  </span>
                )}
              </div>

              <div
                className="flex flex-wrap items-center gap-1"
                role="tablist"
                aria-label="Filter study queue"
              >
                {queueFilterTabs.map((tab) => {
                  const active = queueTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setQueueTab(tab.id)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--bg-active)' : 'transparent',
                        color: active ? 'var(--accent-primary)' : 'var(--ink-muted)',
                      }}
                    >
                      <span>{tab.label}</span>
                      <span className="font-mono-code text-[11px] opacity-80">{tab.count}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {!isLoading && !hasQueueWork ? (
              <div className="px-6 py-10 text-center space-y-1.5">
                <Sparkles
                  className="w-5 h-5 mx-auto"
                  style={{ color: 'var(--accent-primary)' }}
                  aria-hidden="true"
                />
                <h3 className="text-sm font-medium m-0">Your queue is clear for today</h3>
                <p className="text-xs max-w-md mx-auto m-0" style={{ color: 'var(--ink-muted)' }}>
                  Open any course to upload lecture slides, add upcoming assignments or exams, or
                  start a guided Lecture Learning session.
                </p>
              </div>
            ) : (
              <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                {/* Lectures Group */}
                {showLectures && (lectures.length > 0 || queueTab === 'lectures') && (
                  <div>
                    <div
                      className="px-4 py-1.5 text-[11px] font-medium flex items-center justify-between"
                      style={{
                        backgroundColor: 'var(--bg-pane-elevated)',
                        color: 'var(--ink-muted)',
                      }}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <BookOpen className="w-3.5 h-3.5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                        Lectures to Study
                      </span>
                      <span className="font-mono-code">{lectures.length}</span>
                    </div>
                    {lectures.length === 0 ? (
                      <p className="px-4 py-4 text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
                        No lectures scheduled for today.
                      </p>
                    ) : (
                      <ul className="divide-y m-0 p-0 list-none" style={{ borderColor: 'var(--border-subtle)' }}>
                        {lectures.map((lecture) => (
                          <li
                            key={lecture.id}
                            className="wb-row px-4 py-3 flex items-center justify-between gap-3"
                            style={{ borderColor: 'var(--border-subtle)' }}
                          >
                            <div className="min-w-0 flex items-center gap-3">
                              <span
                                className="font-mono-code text-xs font-semibold shrink-0 w-14"
                                style={{ color: 'var(--accent-primary)' }}
                              >
                                {lecture.courseCode}
                              </span>
                              <div className="min-w-0">
                                <p className="text-sm font-medium m-0 truncate">{lecture.title}</p>
                                <div className="flex items-center gap-2 text-[11px] mt-0.5" style={{ color: 'var(--ink-muted)' }}>
                                  {lecture.weekNumber !== undefined && (
                                    <span>Week {lecture.weekNumber}</span>
                                  )}
                                  {lecture.hasSlides && (
                                    <span
                                      className="inline-flex items-center gap-1"
                                      style={{ color: 'var(--accent-sky)' }}
                                    >
                                      <FileText className="w-3 h-3" aria-hidden="true" />
                                      Slides ready
                                    </span>
                                  )}
                                </div>
                              </div>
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
                )}

                {/* Assignments Group */}
                {showAssignments && (assignments.length > 0 || queueTab === 'assignments') && (
                  <div style={{ borderColor: 'var(--border-subtle)' }}>
                    <div
                      className="px-4 py-1.5 text-[11px] font-medium flex items-center justify-between"
                      style={{
                        backgroundColor: 'var(--bg-pane-elevated)',
                        color: 'var(--ink-muted)',
                      }}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5" style={{ color: 'var(--accent-amber)' }} aria-hidden="true" />
                        Upcoming Assignments
                      </span>
                      <span className="font-mono-code">{assignments.length}</span>
                    </div>
                    {assignments.length === 0 ? (
                      <p className="px-4 py-4 text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
                        No urgent assignments due in the next 7 days.
                      </p>
                    ) : (
                      <ul className="divide-y m-0 p-0 list-none" style={{ borderColor: 'var(--border-subtle)' }}>
                        {assignments.map((assignment) => (
                          <li
                            key={assignment.id}
                            className="wb-row px-4 py-3 flex items-center justify-between gap-3"
                            style={{ borderColor: 'var(--border-subtle)' }}
                          >
                            <div className="min-w-0 flex items-center gap-3">
                              <span
                                className="font-mono-code text-xs font-semibold shrink-0 w-14"
                                style={{ color: 'var(--accent-amber)' }}
                              >
                                {assignment.courseCode}
                              </span>
                              <div className="min-w-0">
                                <p className="text-sm font-medium m-0 truncate">{assignment.title}</p>
                                <p className="text-[11px] m-0 mt-0.5" style={{ color: 'var(--ink-muted)' }}>
                                  Due {formatShortDate(assignment.dueAt)}
                                  {assignment.weightPct ? ` · ${assignment.weightPct}%` : ''}
                                </p>
                              </div>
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
                )}

                {/* Exam Prep Group */}
                {showExams && (examBlocks.length > 0 || queueTab === 'exams') && (
                  <div style={{ borderColor: 'var(--border-subtle)' }}>
                    <div
                      className="px-4 py-1.5 text-[11px] font-medium flex items-center justify-between"
                      style={{
                        backgroundColor: 'var(--bg-pane-elevated)',
                        color: 'var(--ink-muted)',
                      }}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <GraduationCap
                          className="w-3.5 h-3.5"
                          style={{ color: 'var(--mastery-exam-ready)' }}
                          aria-hidden="true"
                        />
                        Exam Prep Ramp-Up
                      </span>
                      <span className="font-mono-code">{examBlocks.length}</span>
                    </div>
                    {examBlocks.length === 0 ? (
                      <p className="px-4 py-4 text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
                        No exams currently inside their ramp-up window.
                      </p>
                    ) : (
                      <ul className="divide-y m-0 p-0 list-none" style={{ borderColor: 'var(--border-subtle)' }}>
                        {examBlocks.map((block) => (
                          <li
                            key={block.examId}
                            className="wb-row px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                            style={{ borderColor: 'var(--border-subtle)' }}
                          >
                            <div className="min-w-0 flex items-center gap-3">
                              <span
                                className="font-mono-code text-xs font-semibold shrink-0 w-14"
                                style={{ color: 'var(--mastery-exam-ready)' }}
                              >
                                {block.courseCode}
                              </span>
                              <div className="min-w-0">
                                {inRouter ? (
                                  <Link
                                    to={`/exams/${block.examId}`}
                                    className="text-sm font-medium truncate block no-underline hover:underline"
                                    style={{ color: 'var(--ink-primary)' }}
                                  >
                                    {block.title}
                                  </Link>
                                ) : (
                                  <a
                                    href={`/exams/${block.examId}`}
                                    className="text-sm font-medium truncate block no-underline hover:underline"
                                    style={{ color: 'var(--ink-primary)' }}
                                  >
                                    {block.title}
                                  </a>
                                )}
                                <p className="text-[11px] m-0 mt-0.5 font-mono-code" style={{ color: 'var(--ink-muted)' }}>
                                  {block.daysRemaining}d remaining
                                  {block.readiness
                                    ? ` · ${Math.round(block.readiness.overallReadinessPct)}% ready`
                                    : ''}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {inRouter ? (
                                <Link
                                  to={`/exams/${block.examId}`}
                                  className="desk-btn-ghost px-2.5 py-1.5 text-xs no-underline"
                                >
                                  Exam Hub
                                </Link>
                              ) : (
                                <a
                                  href={`/exams/${block.examId}`}
                                  className="desk-btn-ghost px-2.5 py-1.5 text-xs no-underline"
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
                                className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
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
                )}

                {/* Due Cold Recalls Group */}
                {showRecalls && (recalls.length > 0 || queueTab === 'recalls') && (
                  <div style={{ borderColor: 'var(--border-subtle)' }}>
                    <div
                      className="px-4 py-1.5 text-[11px] font-medium flex items-center justify-between"
                      style={{
                        backgroundColor: 'var(--bg-pane-elevated)',
                        color: 'var(--ink-muted)',
                      }}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Brain className="w-3.5 h-3.5" style={{ color: 'var(--mastery-solid)' }} aria-hidden="true" />
                        Due Cold Recalls (FSRS)
                      </span>
                      <span className="font-mono-code">{recalls.length}</span>
                    </div>
                    {recalls.length === 0 ? (
                      <p className="px-4 py-4 text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
                        All verified concepts are fresh — no spaced-repetition reviews due right now.
                      </p>
                    ) : (
                      <ul className="divide-y m-0 p-0 list-none" style={{ borderColor: 'var(--border-subtle)' }}>
                        {recalls.map((recall) => (
                          <li
                            key={recall.conceptId}
                            className="wb-row px-4 py-3 flex items-center justify-between gap-3"
                            style={{
                              borderColor: 'var(--border-subtle)',
                              borderLeft: '2px solid var(--accent-amber)',
                            }}
                          >
                            <div className="min-w-0 flex items-center gap-3">
                              <span className="font-mono-code text-xs font-semibold shrink-0 w-14">
                                {recall.courseCode}
                              </span>
                              <div className="min-w-0">
                                <p className="text-sm font-medium m-0 truncate">{recall.title}</p>
                                <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px]">
                                  <span
                                    className="inline-flex items-center gap-1 font-medium"
                                    style={{ color: MASTERY_COLOR[recall.masteryState] }}
                                  >
                                    <span
                                      className="w-1.5 h-1.5 rounded-full"
                                      style={{ backgroundColor: MASTERY_COLOR[recall.masteryState] }}
                                    />
                                    {recall.masteryState} · Needs Refresh
                                  </span>
                                  {typeof recall.retrievability === 'number' &&
                                    Number.isFinite(recall.retrievability) && (
                                      <span
                                        className="font-mono-code text-[11px] font-medium px-1.5 py-0.5 rounded"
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
                              </div>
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
                )}
              </div>
            )}
          </section>

          {/* Single Top Catch-Up Suggestion (Zero-Guilt Cap: strictly 1 item) */}
          {topCatchUp && (
            <section
              aria-label="Top Catch-Up Suggestion"
              className="desk-pane px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5"
              style={{ borderLeft: '3px solid var(--accent-amber)' }}
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span
                    className="font-semibold px-1.5 py-0.5 rounded text-[11px]"
                    style={{
                      backgroundColor: 'var(--accent-amber-soft)',
                      color: 'var(--accent-amber)',
                    }}
                  >
                    Top Catch-Up · {topCatchUp.triageTier}
                  </span>
                  {topCatchUpCourseCode && (
                    <span className="font-mono-code font-semibold" style={{ color: 'var(--ink-secondary)' }}>
                      {topCatchUpCourseCode}
                    </span>
                  )}
                  <span className="font-mono-code text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                    ~{topCatchUp.estMinutes} min
                  </span>
                </div>
                <p className="text-sm font-medium m-0" style={{ color: 'var(--ink-primary)' }}>
                  {topCatchUp.description}
                </p>
                <p className="text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
                  Showing only the single highest-leverage catch-up step so your desk stays calm.
                </p>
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
                  className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
                >
                  <Play className="w-3 h-3" aria-hidden="true" />
                  Tackle Now
                </button>
                {inRouter ? (
                  <Link to="/catchup" className="desk-btn-secondary px-3 py-1.5 text-xs no-underline">
                    Full Ledger
                  </Link>
                ) : (
                  <a href="/catchup" className="desk-btn-secondary px-3 py-1.5 text-xs no-underline">
                    Full Ledger
                  </a>
                )}
              </div>
            </section>
          )}

          {/* Exam Readiness & Quartile Forecast */}
          {analytics && (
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
          )}
        </div>

        {/* Secondary Rail (4 cols): Consistency & 15-Min Win, Courses Index, Weekly Quests */}
        <div className="xl:col-span-4 space-y-5 min-w-0">
          {analytics && (
            <StreakFreezeWidget
              streak={analytics.streak}
              recommendedWinTarget={analytics.recommendedWinTarget}
              onLaunchMinWin={launchMinWin}
              launchingWin={launchingWin}
            />
          )}

          {/* Active Courses Index */}
          <section aria-label="Your Courses" className="desk-pane overflow-hidden">
            <div
              className="px-4 py-3 border-b flex items-center justify-between gap-2"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <h2 className="wb-section-heading m-0">Your Courses ({courses.length})</h2>
              {inRouter ? (
                <Link
                  to="/courses"
                  className="inline-flex items-center gap-1 text-xs font-medium no-underline"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  Manage all
                  <ArrowRight className="w-3 h-3" aria-hidden="true" />
                </Link>
              ) : (
                <a
                  href="/courses"
                  className="inline-flex items-center gap-1 text-xs font-medium no-underline"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  Manage all
                </a>
              )}
            </div>

            {courses.length === 0 ? (
              <div className="px-4 py-4 text-xs" style={{ color: 'var(--ink-muted)' }}>
                {quartiles.length === 0
                  ? 'Start by clicking "New Quartile", then add your TU/e courses.'
                  : 'No courses added to this quartile yet. Click "Add Course" to add your first course.'}
              </div>
            ) : (
              <ul className="divide-y m-0 p-0 list-none" style={{ borderColor: 'var(--border-subtle)' }}>
                {courses.map((course) => {
                  const rowInner = (
                    <div className="wb-row px-4 py-2.5 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: course.colorHex }}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className="font-mono-code text-xs font-semibold"
                              style={{ color: 'var(--ink-primary)' }}
                            >
                              {course.code}
                            </span>
                            <span className="text-xs truncate" style={{ color: 'var(--ink-secondary)' }}>
                              {course.name}
                            </span>
                          </div>
                          <p className="text-[11px] m-0 mt-0.5" style={{ color: 'var(--ink-muted)' }}>
                            {ARCHETYPE_LABELS[course.archetype]}
                          </p>
                        </div>
                      </div>
                      <span
                        className="font-mono-code text-[11px] shrink-0"
                        style={{ color: 'var(--ink-muted)' }}
                      >
                        {course.ects} ECTS
                      </span>
                    </div>
                  );

                  return (
                    <li key={course.id} style={{ borderColor: 'var(--border-subtle)' }}>
                      {inRouter ? (
                        <Link to={`/courses/${course.id}`} className="block no-underline">
                          {rowInner}
                        </Link>
                      ) : (
                        <a href={`/courses/${course.id}`} className="block no-underline">
                          {rowInner}
                        </a>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Anti-Grind Weekly Quests & Mastery XP */}
          {(gamification || gamificationLoading || gamificationError) && (
            <WeeklyQuestsCard
              gamification={gamification}
              isLoading={gamificationLoading}
              errorMessage={gamificationError}
              onRetry={onRetryGamification}
            />
          )}
        </div>
      </div>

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
              courseCode: targetCourseId
                ? courseById.get(targetCourseId)?.code
                : fallbackCourse?.code,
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

  const sessionsQuery = useQuery({
    queryKey: ['sessions-rail'],
    queryFn: () => apiClient.listSessions(),
    enabled: props.activeSessions === undefined,
    staleTime: 30_000,
    retry: false,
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
      intent.courseId ?? courses.find((c) => c.code === intent.courseCode)?.id;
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
          (a) =>
            a.mimeType === 'application/pdf' ||
            a.originalFilename.toLowerCase().endsWith('.pdf')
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
      activeSessions={props.activeSessions ?? sessionsQuery.data ?? []}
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
