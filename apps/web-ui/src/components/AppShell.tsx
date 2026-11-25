import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { QueryClientContext, useQuery, useQueryClient } from '@tanstack/react-query';
import type { HydratedSessionDto } from '@aristotle/shared';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  Calendar,
  Check,
  Compass,
  Copy,
  GraduationCap,
  Layers,
  Lock,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Search,
  Sparkles,
  Sun,
  Terminal,
  UserCog,
  X,
} from 'lucide-react';
import { NavLink, useInRouterContext, useLocation, useNavigate } from 'react-router-dom';
import {
  ApiError,
  apiClient,
  type Course,
  type LocalAccessAuthStatus,
  type Quartile,
  type RuntimeHealthStatus,
} from '../lib/api-client.js';
import { getQuartileWeekInfo } from '../lib/quartile-week.js';
import { useThemeStore } from '../lib/theme-store.js';
import { BrandMark } from './BrandMark.js';
import { CommandPalette } from './CommandPalette.js';
import { PinUnlockModal } from './PinUnlockModal.js';

export interface AppShellProps {
  children: ReactNode;
  health?: RuntimeHealthStatus;
  activeQuartile?: Quartile | null;
  authStatus?: LocalAccessAuthStatus;
  onLockSession?: () => void;
}

interface AppShellInternalProps extends AppShellProps {
  courses?: Course[];
  activeSessions?: HydratedSessionDto[];
}

const RAIL_STORAGE_KEY = 'aristotle.railCollapsed';

function readInitialRailCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(RAIL_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function formatShortMinutes(sec: number): string {
  const mins = Math.max(0, Math.floor(sec / 60));
  return `${mins}m`;
}

const WORKSPACE_NAV = [
  { to: '/', label: 'Dashboard', icon: Compass, end: true },
  { to: '/courses', label: 'Courses', icon: BookOpen, end: false },
  { to: '/exams', label: 'Exams', icon: GraduationCap, end: false },
  { to: '/catchup', label: 'Catch-Up', icon: Layers, end: false },
] as const;

const MEMORY_NAV = [
  { to: '/aha', label: 'Aha!', icon: Sparkles, end: false },
  { to: '/archive', label: 'Archive', icon: Archive, end: false },
  { to: '/profile', label: 'Profile', icon: UserCog, end: false },
] as const;

function LiveAppShell({
  children,
  health,
  activeQuartile,
  authStatus: propAuthStatus,
}: AppShellProps) {
  const queryClient = useQueryClient();
  const [forcedLock, setForcedLock] = useState(false);

  const authStatusQuery = useQuery({
    queryKey: ['auth-status'],
    queryFn: () => apiClient.getAuthStatus(),
    enabled: propAuthStatus === undefined,
    staleTime: 30_000,
    retry: false,
  });
  const { refetch: refetchAuthStatus } = authStatusQuery;

  useEffect(() => {
    const onAuthRequired = () => {
      setForcedLock(true);
      void refetchAuthStatus();
    };
    window.addEventListener('aristotle:auth-required', onAuthRequired);
    return () => {
      window.removeEventListener('aristotle:auth-required', onAuthRequired);
    };
  }, [refetchAuthStatus]);

  const resolvedAuthStatus: LocalAccessAuthStatus =
    propAuthStatus ??
    authStatusQuery.data ?? {
      authRequired: false,
      authenticated: true,
      bindHost: '127.0.0.1',
      authMode: 'none',
    };

  const isLocked =
    resolvedAuthStatus.authRequired && (!resolvedAuthStatus.authenticated || forcedLock);
  const authResolved = propAuthStatus !== undefined || !authStatusQuery.isPending;

  const healthQuery = useQuery({
    queryKey: ['health'],
    queryFn: () => apiClient.getHealth(),
    enabled: health === undefined && authResolved && !isLocked,
    staleTime: 30_000,
    retry: 1,
  });

  const quartilesQuery = useQuery({
    queryKey: ['quartiles'],
    queryFn: () => apiClient.listQuartiles(),
    enabled: activeQuartile === undefined && authResolved && !isLocked,
    staleTime: 60_000,
  });

  const coursesQuery = useQuery({
    queryKey: ['courses'],
    queryFn: () => apiClient.listCourses({ includeArchived: false }),
    enabled: authResolved && !isLocked,
    staleTime: 60_000,
    retry: false,
  });

  const sessionsQuery = useQuery({
    queryKey: ['sessions-rail'],
    queryFn: () => apiClient.listSessions(),
    enabled: authResolved && !isLocked,
    staleTime: 30_000,
    retry: false,
  });

  const isHealthAuthError =
    healthQuery.error instanceof ApiError && healthQuery.error.status === 401;

  const resolvedHealth: RuntimeHealthStatus | undefined =
    health ??
    healthQuery.data?.runtime ??
    (!isLocked && !isHealthAuthError && healthQuery.isError
      ? {
          ready: false,
          authState: 'error',
          remediationHint:
            'Start the Aristotle API server on 127.0.0.1:4317 (`pnpm --filter @aristotle/api-server dev`).',
        }
      : undefined);

  const resolvedQuartile =
    activeQuartile !== undefined
      ? activeQuartile
      : (quartilesQuery.data?.find((q) => q.status === 'Active') ??
        quartilesQuery.data?.[0] ??
        null);

  const activeSessions = useMemo(() => {
    const all = sessionsQuery.data ?? [];
    return all
      .filter((s) => s.status === 'Active' || s.status === 'Paused')
      .slice(0, 2);
  }, [sessionsQuery.data]);

  const handleUnlocked = async () => {
    setForcedLock(false);
    await authStatusQuery.refetch();
    await queryClient.invalidateQueries();
  };

  const handleLockSession = async () => {
    try {
      await apiClient.logoutAccess();
    } finally {
      setForcedLock(true);
      await authStatusQuery.refetch();
    }
  };

  return (
    <>
      <AppShellRouterAdapter
        health={resolvedHealth}
        activeQuartile={resolvedQuartile}
        courses={coursesQuery.data ?? []}
        activeSessions={activeSessions}
        authStatus={{
          ...resolvedAuthStatus,
          authenticated: !isLocked,
        }}
        onLockSession={
          resolvedAuthStatus.authRequired && !isLocked
            ? () => void handleLockSession()
            : undefined
        }
      >
        {children}
      </AppShellRouterAdapter>
      <PinUnlockModal
        open={isLocked}
        bindHost={resolvedAuthStatus.bindHost}
        authMode={resolvedAuthStatus.authMode}
        onUnlocked={() => void handleUnlocked()}
      />
    </>
  );
}

function RouterAwareShellBridge(props: AppShellInternalProps) {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <AppShellFrame
      {...props}
      inRouter={true}
      pathname={location.pathname}
      onNavigate={(path) => navigate(path)}
    />
  );
}

function AppShellRouterAdapter(props: AppShellInternalProps) {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return <RouterAwareShellBridge {...props} />;
  }
  return (
    <AppShellFrame
      {...props}
      inRouter={false}
      pathname="/"
      onNavigate={(path) => {
        if (typeof window !== 'undefined') {
          window.location.assign(path);
        }
      }}
    />
  );
}

interface AppShellFrameProps extends AppShellInternalProps {
  inRouter: boolean;
  pathname: string;
  onNavigate: (path: string) => void;
}

function AppShellFrame({
  children,
  health,
  activeQuartile,
  authStatus,
  onLockSession,
  courses = [],
  activeSessions = [],
  inRouter,
  pathname,
  onNavigate,
}: AppShellFrameProps) {
  const { theme, toggleTheme } = useThemeStore();
  const [userCollapsed, setUserCollapsed] = useState<boolean>(readInitialRailCollapsed);
  const [studyDeskExpanded, setStudyDeskExpanded] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);

  const isStudyDesk = pathname.startsWith('/sessions/');
  const isCollapsed = isStudyDesk ? !studyDeskExpanded : userCollapsed;

  // Close mobile drawer when route changes
  useEffect(() => {
    setMobileMenuOpen(false);
    setStudyDeskExpanded(false);
  }, [pathname]);

  // Global Ctrl+K / Cmd+K shortcut for Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleToggleCollapse = () => {
    if (isStudyDesk) {
      setStudyDeskExpanded((prev) => !prev);
      return;
    }
    setUserCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(RAIL_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage restrictions
      }
      return next;
    });
  };

  const quartileWeek = getQuartileWeekInfo(activeQuartile);
  const weekLabel = quartileWeek?.shortLabel ?? null;
  const showPreflightBanner = health !== undefined && !health.ready;

  const courseById = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);

  const visibleActiveSessions = useMemo(
    () => activeSessions.filter((s) => pathname !== `/sessions/${s.id}`),
    [activeSessions, pathname]
  );

  const handleCopyHint = async () => {
    if (!health?.remediationHint) return;
    try {
      await navigator.clipboard.writeText(health.remediationHint);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in headless/jsdom
    }
  };

  const renderNavLink = (item: {
    to: string;
    label: string;
    icon: typeof Compass;
    end: boolean;
  }) => {
    const Icon = item.icon;
    const baseClasses = `group flex items-center ${
      isCollapsed ? 'justify-center px-0 py-2' : 'gap-2.5 px-2.5 py-1.5'
    } rounded-md text-[13px] font-medium transition-colors no-underline`;

    if (inRouter) {
      return (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          title={isCollapsed ? item.label : undefined}
          className={baseClasses}
          style={({ isActive }) => ({
            backgroundColor: isActive ? 'var(--bg-active)' : 'transparent',
            color: isActive ? 'var(--ink-primary)' : 'var(--ink-secondary)',
          })}
        >
          {({ isActive }) => (
            <>
              <Icon
                className="w-4 h-4 shrink-0"
                style={{ color: isActive ? 'var(--accent-primary)' : 'var(--ink-muted)' }}
                aria-hidden="true"
              />
              <span className={isCollapsed ? 'sr-only' : 'truncate'}>{item.label}</span>
            </>
          )}
        </NavLink>
      );
    }

    return (
      <a
        key={item.to}
        href={item.to}
        title={isCollapsed ? item.label : undefined}
        className={baseClasses}
        style={{ color: 'var(--ink-secondary)' }}
      >
        <Icon className="w-4 h-4 shrink-0" style={{ color: 'var(--ink-muted)' }} aria-hidden="true" />
        <span className={isCollapsed ? 'sr-only' : 'truncate'}>{item.label}</span>
      </a>
    );
  };

  return (
    <div
      className={isStudyDesk ? 'h-screen flex overflow-hidden' : 'min-h-screen flex'}
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--ink-primary)' }}
    >
      {/* Mobile Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 md:hidden backdrop-blur-[2px]"
          style={{ backgroundColor: 'rgba(0, 0, 0, 0.55)' }}
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Collapsible Left Workbench Rail */}
      <aside
        aria-label="Workspace sidebar"
        className={`fixed inset-y-0 left-0 z-50 md:sticky md:top-0 md:h-screen flex flex-col border-r shrink-0 transition-[width,transform] duration-150 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        } ${isCollapsed ? 'w-14' : 'w-[232px]'}`}
        style={{
          backgroundColor: 'var(--bg-rail)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {/* Rail Brand Header */}
        <div
          className={`h-12 border-b flex items-center shrink-0 ${
            isCollapsed ? 'justify-center px-2' : 'justify-between px-3'
          }`}
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {inRouter ? (
            <NavLink
              to="/"
              className="flex items-center gap-2.5 min-w-0 no-underline"
              style={{ color: 'var(--ink-primary)' }}
              title="Aristotle"
            >
              <BrandMark size={24} />
              {!isCollapsed && (
                <span className="text-[14px] font-semibold tracking-tight truncate">
                  Aristotle
                </span>
              )}
            </NavLink>
          ) : (
            <a
              href="/"
              className="flex items-center gap-2.5 min-w-0 no-underline"
              style={{ color: 'var(--ink-primary)' }}
              title="Aristotle"
            >
              <BrandMark size={24} />
              {!isCollapsed && (
                <span className="text-[14px] font-semibold tracking-tight truncate">
                  Aristotle
                </span>
              )}
            </a>
          )}

          {!isCollapsed && (
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={handleToggleCollapse}
                aria-label="Collapse sidebar"
                title="Collapse sidebar"
                className="hidden md:inline-flex desk-btn-ghost p-1.5 cursor-pointer"
              >
                <PanelLeftClose className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation drawer"
                className="md:hidden desk-btn-ghost p-1.5 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {/* Quick Search / Command Palette Trigger */}
        <div className={`${isCollapsed ? 'px-2 pt-2.5 pb-1' : 'px-3 pt-3 pb-1.5'} shrink-0`}>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-label="Open command palette"
            title="Quick jump (Ctrl+K)"
            className={`w-full flex items-center ${
              isCollapsed ? 'justify-center py-2 px-0' : 'justify-between px-2.5 py-1.5'
            } rounded-md text-xs cursor-pointer transition-colors`}
            style={{
              backgroundColor: 'var(--bg-pane)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--ink-muted)',
            }}
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <Search className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              {!isCollapsed && <span className="truncate">Quick jump…</span>}
            </span>
            {!isCollapsed && <span className="wb-kbd">⌘K</span>}
          </button>
        </div>

        {/* Primary Navigation */}
        <div className="flex-1 overflow-y-auto px-2 py-2 space-y-4">
          <nav aria-label="Main navigation" className="space-y-4">
            <div className="space-y-0.5">
              {!isCollapsed && (
                <div
                  className="px-2.5 pb-1 text-[11px] font-medium"
                  style={{ color: 'var(--ink-muted)' }}
                >
                  Workspace
                </div>
              )}
              {WORKSPACE_NAV.map(renderNavLink)}
            </div>

            <div className="space-y-0.5">
              {!isCollapsed && (
                <div
                  className="px-2.5 pb-1 text-[11px] font-medium"
                  style={{ color: 'var(--ink-muted)' }}
                >
                  Memory
                </div>
              )}
              {MEMORY_NAV.map(renderNavLink)}
            </div>
          </nav>

          {/* Active / Paused Sessions Resume Strip */}
          {!isCollapsed && visibleActiveSessions.length > 0 && (
            <div
              className="pt-3 border-t space-y-1"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div
                className="px-2.5 pb-0.5 text-[11px] font-medium"
                style={{ color: 'var(--ink-muted)' }}
              >
                Active Session
              </div>
              {visibleActiveSessions.map((sess) => {
                const course = courseById.get(sess.courseId);
                const label = course?.code ?? 'Session';
                const href = `/sessions/${sess.id}`;
                return (
                  <button
                    key={sess.id}
                    type="button"
                    onClick={() => onNavigate(href)}
                    className="wb-row w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-left cursor-pointer"
                    style={{
                      color: 'var(--ink-primary)',
                      backgroundColor: 'var(--bg-pane)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{
                        backgroundColor:
                          sess.status === 'Active'
                            ? 'var(--accent-emerald)'
                            : 'var(--accent-amber)',
                      }}
                    />
                    <span className="font-mono-code text-xs font-medium truncate flex-1">
                      {label}
                    </span>
                    <span className="font-mono-code text-[11px] tabular-nums" style={{ color: 'var(--ink-muted)' }}>
                      {formatShortMinutes(sess.activeFocusSec ?? 0)}
                    </span>
                    <Play
                      className="w-3 h-3 shrink-0"
                      style={{ color: 'var(--accent-primary)' }}
                      aria-hidden="true"
                    />
                  </button>
                );
              })}
            </div>
          )}

          {/* Active Courses Quick-Jump List */}
          {!isCollapsed && courses.length > 0 && (
            <div
              className="pt-3 border-t space-y-0.5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div
                className="px-2.5 pb-1 text-[11px] font-medium"
                style={{ color: 'var(--ink-muted)' }}
              >
                Courses
              </div>
              {courses.slice(0, 6).map((course) => {
                const href = `/courses/${course.id}`;
                const isActive = pathname === href;
                return (
                  <button
                    key={course.id}
                    type="button"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => onNavigate(href)}
                    className="wb-row w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-left cursor-pointer"
                    style={{
                      backgroundColor: isActive ? 'var(--bg-active)' : 'transparent',
                      color: isActive ? 'var(--ink-primary)' : 'var(--ink-secondary)',
                    }}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: course.colorHex }}
                      aria-hidden="true"
                    />
                    <span className="font-mono-code text-[11px] font-medium shrink-0">
                      {course.code}
                    </span>
                    <span className="text-xs truncate" style={{ color: 'var(--ink-muted)' }}>
                      {course.name}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Rail Footer: Quartile, Tutor Status, Lock, Theme, Expand */}
        <div
          className={`border-t shrink-0 ${isCollapsed ? 'p-2 space-y-1.5' : 'px-3 py-2.5 space-y-2'}`}
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {!isCollapsed && (weekLabel || health?.ready) && (
            <div className="flex items-center justify-between gap-2 text-[11px] px-0.5">
              {weekLabel ? (
                <span className="font-mono-code font-medium" style={{ color: 'var(--ink-secondary)' }}>
                  {weekLabel}
                </span>
              ) : (
                <span />
              )}
              {health?.ready && (
                <span
                  className="inline-flex items-center gap-1.5"
                  style={{ color: 'var(--ink-muted)' }}
                  title={
                    health.version
                      ? `Runtime ${health.runtimeKind ?? 'acp'} ${health.version}`
                      : 'Tutor runtime ready'
                  }
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: 'var(--accent-emerald)' }}
                  />
                  Tutor Ready
                </span>
              )}
            </div>
          )}

          <div
            className={`flex items-center ${
              isCollapsed ? 'flex-col gap-1.5' : 'justify-between gap-1.5'
            }`}
          >
            {isCollapsed && (
              <button
                type="button"
                onClick={handleToggleCollapse}
                aria-label="Expand sidebar"
                title="Expand sidebar"
                className="desk-btn-ghost p-1.5 cursor-pointer"
              >
                <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
              </button>
            )}

            {authStatus?.authRequired && authStatus.authenticated && onLockSession && (
              <button
                type="button"
                onClick={onLockSession}
                aria-label="Lock Session"
                title="Lock Session"
                className={`desk-btn-secondary inline-flex items-center justify-center gap-1.5 text-xs cursor-pointer ${
                  isCollapsed ? 'p-1.5' : 'px-2.5 py-1.5 flex-1'
                }`}
              >
                <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className={isCollapsed ? 'sr-only' : ''}>Lock Session</span>
              </button>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={
                theme === 'dark' ? 'Switch to light paper theme' : 'Switch to dark slate theme'
              }
              title={theme === 'dark' ? 'Switch to Paper (Light)' : 'Switch to Workbench (Dark)'}
              className={`desk-btn-secondary inline-flex items-center justify-center gap-1.5 text-xs cursor-pointer ${
                isCollapsed ? 'p-1.5' : 'px-2.5 py-1.5 flex-1'
              }`}
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className={isCollapsed ? 'sr-only' : ''}>Paper</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className={isCollapsed ? 'sr-only' : ''}>Slate</span>
                </>
              )}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Compact Mobile Top Bar (< md) */}
        <header
          className="md:hidden h-12 px-3 border-b flex items-center justify-between gap-2 shrink-0 sticky top-0 z-30"
          style={{
            backgroundColor: 'var(--bg-rail)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="desk-btn-ghost p-1.5 cursor-pointer"
            >
              <Menu className="w-4 h-4" aria-hidden="true" />
            </button>
            <BrandMark size={22} />
            <span className="text-sm font-semibold tracking-tight">Aristotle</span>
          </div>
          <div className="flex items-center gap-1.5">
            {quartileWeek && (
              <span
                className="font-mono-code text-[11px] font-medium px-2 py-0.5 rounded tabular-nums"
                style={{
                  backgroundColor: quartileWeek.isExamPeriod
                    ? 'var(--accent-amber-soft)'
                    : 'var(--accent-primary-soft)',
                  color: quartileWeek.isExamPeriod
                    ? 'var(--accent-amber)'
                    : 'var(--accent-primary)',
                }}
                title={quartileWeek.fullLabel}
              >
                {quartileWeek.weekNumber !== null && quartileWeek.phase !== 'ended'
                  ? `Q${quartileWeek.quartileNumber} · Week ${quartileWeek.weekNumber}`
                  : quartileWeek.shortLabel}
              </span>
            )}
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Quick search"
              className="desk-btn-ghost p-1.5 cursor-pointer"
            >
              <Search className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Desktop Quartile Week Top Bar (md+, hidden on full-bleed Study Desk) */}
        {!isStudyDesk && quartileWeek && (
          <div
            aria-label="Current quartile week"
            className="hidden md:flex h-12 border-b shrink-0 sticky top-0 z-20 items-center"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="w-full max-w-[1280px] mx-auto px-5 sm:px-8 flex items-center justify-between gap-4 text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <Calendar
                  className="w-3.5 h-3.5 shrink-0"
                  style={{
                    color: quartileWeek.isExamPeriod
                      ? 'var(--accent-amber)'
                      : 'var(--accent-primary)',
                  }}
                  aria-hidden="true"
                />
                <span
                  className="font-mono-code text-[11px] font-semibold px-1.5 py-0.5 rounded"
                  style={{
                    backgroundColor: quartileWeek.isExamPeriod
                      ? 'var(--accent-amber-soft)'
                      : 'var(--accent-primary-soft)',
                    color: quartileWeek.isExamPeriod
                      ? 'var(--accent-amber)'
                      : 'var(--accent-primary)',
                  }}
                >
                  Q{quartileWeek.quartileNumber}
                </span>
                <span
                  className="font-medium tabular-nums truncate"
                  style={{ color: 'var(--ink-primary)' }}
                >
                  {quartileWeek.weekLabel}
                </span>
                {quartileWeek.isExamPeriod && (
                  <span
                    className="text-[11px] font-medium px-1.5 py-0.5 rounded shrink-0"
                    style={{
                      backgroundColor: 'var(--accent-amber-soft)',
                      color: 'var(--accent-amber)',
                    }}
                  >
                    Exam period
                  </span>
                )}
              </div>

              <div className="flex items-center gap-3 shrink-0">
                {quartileWeek.progressPct !== null && (
                  <div
                    className="w-24 h-1.5 rounded-full overflow-hidden"
                    style={{ backgroundColor: 'var(--bg-subtle)' }}
                    aria-hidden="true"
                  >
                    <div
                      className="h-full rounded-full transition-[width] duration-300"
                      style={{
                        width: `${quartileWeek.progressPct}%`,
                        backgroundColor: quartileWeek.isExamPeriod
                          ? 'var(--accent-amber)'
                          : 'var(--accent-primary)',
                      }}
                    />
                  </div>
                )}
                {activeQuartile && (
                  <span
                    className="font-mono-code text-[11px] tabular-nums"
                    style={{ color: 'var(--ink-muted)' }}
                  >
                    {activeQuartile.startDate} – {activeQuartile.endDate}
                  </span>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Runtime Preflight Remediation Banner */}
        {showPreflightBanner && (
          <div
            role="status"
            aria-live="polite"
            className="border-b shrink-0"
            style={{
              backgroundColor: 'var(--accent-amber-soft)',
              borderColor: 'color-mix(in srgb, var(--accent-amber) 32%, transparent)',
            }}
          >
            <div
              className={`${
                isStudyDesk ? 'px-4' : 'max-w-[1280px] mx-auto px-5 sm:px-8'
              } py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle
                  className="w-4 h-4 mt-0.5 shrink-0"
                  style={{ color: 'var(--accent-amber)' }}
                  aria-hidden="true"
                />
                <div className="text-xs space-y-1 min-w-0">
                  <p className="font-medium m-0" style={{ color: 'var(--ink-primary)' }}>
                    Antigravity tutor runtime needs setup ({health.authState.replaceAll('_', ' ')})
                  </p>
                  {health.remediationHint && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-mono-code max-w-full overflow-x-auto"
                        style={{
                          backgroundColor: 'var(--bg-canvas)',
                          border: '1px solid var(--border-strong)',
                          color: 'var(--ink-primary)',
                        }}
                      >
                        <Terminal
                          className="w-3.5 h-3.5 shrink-0"
                          style={{ color: 'var(--accent-amber)' }}
                          aria-hidden="true"
                        />
                        <code>{health.remediationHint}</code>
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyHint()}
                        className="desk-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] cursor-pointer"
                      >
                        {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        {copied ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Primary Workspace Outlet */}
        <main
          className={
            isStudyDesk
              ? 'flex-1 min-h-0 flex flex-col overflow-hidden'
              : 'flex-1 w-full max-w-[1280px] mx-auto px-5 sm:px-8 py-6'
          }
        >
          {authStatus?.authRequired && !authStatus.authenticated ? (
            <div
              className="desk-pane p-8 text-center text-xs m-6"
              style={{ color: 'var(--ink-muted)' }}
            >
              Study Desk is locked. Enter your local access PIN or token to continue.
            </div>
          ) : (
            children
          )}
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={onNavigate}
        courses={courses}
        activeSessions={activeSessions}
        theme={theme}
        onToggleTheme={toggleTheme}
      />
    </div>
  );
}

export function AppShell(props: AppShellProps) {
  const queryClient = useContext(QueryClientContext);
  if (queryClient && (props.health === undefined || props.activeQuartile === undefined)) {
    return <LiveAppShell {...props} />;
  }
  return <AppShellRouterAdapter {...props} />;
}
