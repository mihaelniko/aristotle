import { useContext, useState, type ReactNode } from 'react';
import { QueryClientContext, useQuery } from '@tanstack/react-query';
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
  Moon,
  Sparkles,
  Sun,
  Terminal,
  UserCog,
} from 'lucide-react';
import { NavLink, useInRouterContext } from 'react-router-dom';
import { apiClient, type Quartile, type RuntimeHealthStatus } from '../lib/api-client.js';
import { useThemeStore } from '../lib/theme-store.js';

export interface AppShellProps {
  children: ReactNode;
  health?: RuntimeHealthStatus;
  activeQuartile?: Quartile | null;
}

function computeQuartileWeekLabel(quartile: Quartile | null | undefined): string | null {
  if (!quartile) return null;
  const startMs = Date.parse(quartile.startDate);
  if (Number.isNaN(startMs)) {
    return `Q${quartile.number}`;
  }
  const nowMs = Date.now();
  const diffDays = Math.floor((nowMs - startMs) / (24 * 60 * 60 * 1000));
  const weekNum = Math.max(1, Math.min(10, Math.floor(diffDays / 7) + 1));
  return `Q${quartile.number} · Week ${weekNum}`;
}

// Keep hooks clean: split into LiveAppShell (when inside QueryClientProvider) and AppShellView.
function LiveAppShell({ children, health, activeQuartile }: AppShellProps) {
  const healthQuery = useQuery({
    queryKey: ['health'],
    queryFn: () => apiClient.getHealth(),
    enabled: health === undefined,
    staleTime: 30_000,
    retry: 1,
  });

  const quartilesQuery = useQuery({
    queryKey: ['quartiles'],
    queryFn: () => apiClient.listQuartiles(),
    enabled: activeQuartile === undefined,
    staleTime: 60_000,
  });

  const resolvedHealth: RuntimeHealthStatus | undefined =
    health ??
    healthQuery.data?.runtime ??
    (healthQuery.isError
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
      : (quartilesQuery.data?.find((q) => q.status === 'Active') ?? quartilesQuery.data?.[0] ?? null);

  return (
    <AppShellView health={resolvedHealth} activeQuartile={resolvedQuartile}>
      {children}
    </AppShellView>
  );
}

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', icon: Compass, end: true },
  { to: '/courses', label: 'Courses', icon: BookOpen, end: false },
  { to: '/exams', label: 'Exams', icon: GraduationCap, end: false },
  { to: '/catchup', label: 'Catch-Up', icon: Layers, end: false },
  { to: '/aha', label: 'Aha!', icon: Sparkles, end: false },
  { to: '/archive', label: 'Archive', icon: Archive, end: false },
  { to: '/profile', label: 'Profile', icon: UserCog, end: false },
] as const;

function AppShellView({ children, health, activeQuartile }: AppShellProps) {
  const inRouter = useInRouterContext();
  const { theme, toggleTheme } = useThemeStore();
  const [copied, setCopied] = useState(false);

  const weekPill = computeQuartileWeekLabel(activeQuartile);
  const showPreflightBanner = health !== undefined && !health.ready;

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

  return (
    <div
      className="min-h-screen flex flex-col"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--ink-primary)' }}
    >
      <header
        className="sticky top-0 z-30 border-b backdrop-blur-md"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--bg-pane) 92%, transparent)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            {inRouter ? (
              <NavLink
                to="/"
                className="flex items-center gap-2.5 text-base font-semibold tracking-tight"
                style={{ color: 'var(--ink-primary)' }}
              >
                <span
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-xs font-bold"
                  style={{
                    backgroundColor: 'var(--accent-indigo-soft)',
                    color: 'var(--accent-indigo)',
                    border: '1px solid var(--border-strong)',
                  }}
                >
                  A
                </span>
                <span>Aristotle</span>
              </NavLink>
            ) : (
              <a
                href="/"
                className="flex items-center gap-2.5 text-base font-semibold tracking-tight"
                style={{ color: 'var(--ink-primary)' }}
              >
                <span
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-xs font-bold"
                  style={{
                    backgroundColor: 'var(--accent-indigo-soft)',
                    color: 'var(--accent-indigo)',
                    border: '1px solid var(--border-strong)',
                  }}
                >
                  A
                </span>
                <span>Aristotle</span>
              </a>
            )}

            <nav aria-label="Main navigation" className="flex items-center gap-1">
              {NAV_ITEMS.map(({ to, label, icon: Icon, end }) =>
                inRouter ? (
                  <NavLink
                    key={to}
                    to={to}
                    end={end}
                    className={({ isActive }) =>
                      `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                        isActive ? 'desk-nav-active' : ''
                      }`
                    }
                    style={({ isActive }) => ({
                      backgroundColor: isActive ? 'var(--accent-indigo-soft)' : 'transparent',
                      color: isActive ? 'var(--accent-indigo)' : 'var(--ink-secondary)',
                    })}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                    <span>{label}</span>
                  </NavLink>
                ) : (
                  <a
                    key={to}
                    href={to}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium"
                    style={{ color: 'var(--ink-secondary)' }}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                    <span>{label}</span>
                  </a>
                )
              )}
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            {weekPill && (
              <span
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium"
                style={{
                  backgroundColor: 'var(--bg-pane-elevated)',
                  color: 'var(--ink-secondary)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
                {weekPill}
              </span>
            )}

            {health?.ready && (
              <span
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium"
                style={{
                  backgroundColor: 'var(--accent-emerald-soft)',
                  color: 'var(--accent-emerald)',
                }}
                title={health.version ? `Runtime ${health.runtimeKind ?? 'acp'} ${health.version}` : 'Tutor runtime ready'}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ backgroundColor: 'var(--accent-emerald)' }}
                />
                Tutor Ready
              </span>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light paper theme' : 'Switch to dark slate theme'}
              className="desk-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs cursor-pointer"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Paper</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Slate</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {showPreflightBanner && (
        <div
          role="status"
          aria-live="polite"
          className="border-b"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            borderColor: 'color-mix(in srgb, var(--accent-amber) 35%, transparent)',
          }}
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className="w-4 h-4 mt-0.5 shrink-0"
                style={{ color: 'var(--accent-amber)' }}
                aria-hidden="true"
              />
              <div className="text-sm">
                <p className="font-medium" style={{ color: 'var(--ink-primary)' }}>
                  Antigravity tutor runtime needs setup ({health.authState.replaceAll('_', ' ')})
                </p>
                {health.remediationHint && (
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono-code" style={{ backgroundColor: 'var(--bg-canvas)', border: '1px solid var(--border-strong)', color: 'var(--ink-primary)' }}>
                      <Terminal className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent-amber)' }} aria-hidden="true" />
                      <code>{health.remediationHint}</code>
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyHint()}
                      className="desk-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-xs cursor-pointer"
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

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6">{children}</main>
    </div>
  );
}

export function AppShell(props: AppShellProps) {
  const queryClient = useContext(QueryClientContext);
  if (queryClient && (props.health === undefined || props.activeQuartile === undefined)) {
    return <LiveAppShell {...props} />;
  }
  return <AppShellView {...props} />;
}
