import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { ArrowLeft, BookOpen, Clock } from 'lucide-react';
import { BrowserRouter, Link, Route, Routes, useParams } from 'react-router-dom';
import { AppShell } from './components/AppShell.js';
import { apiClient } from './lib/api-client.js';
import { CatchUpPage } from './pages/CatchUpPage.js';
import { CourseDetailPage } from './pages/CourseDetailPage.js';
import { CoursesPage } from './pages/CoursesPage.js';
import { DashboardPage } from './pages/DashboardPage.js';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

function SessionPlaceholderPage() {
  const { sessionId = '' } = useParams<{ sessionId: string }>();
  const sessionQuery = useQuery({
    queryKey: ['session', sessionId],
    queryFn: () => apiClient.getSession(sessionId),
    enabled: Boolean(sessionId),
  });

  if (sessionQuery.isLoading) {
    return (
      <div className="desk-pane p-8 text-sm" style={{ color: 'var(--ink-muted)' }}>
        Opening Study Desk session...
      </div>
    );
  }

  if (sessionQuery.isError || !sessionQuery.data) {
    return (
      <div className="desk-pane p-8 space-y-3">
        <p className="text-sm font-medium">Session not found.</p>
        <Link to="/" className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs no-underline">
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Dashboard
        </Link>
      </div>
    );
  }

  const session = sessionQuery.data;

  return (
    <div className="desk-pane p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span
            className="text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full"
            style={{ backgroundColor: 'var(--accent-indigo-soft)', color: 'var(--accent-indigo)' }}
          >
            {session.mode} · {session.stage}
          </span>
          <h1 className="text-xl font-semibold mt-2">Study Desk Session</h1>
          <p className="text-xs font-mono-code mt-0.5" style={{ color: 'var(--ink-muted)' }}>
            Session ID: {session.id} · Status: {session.status}
          </p>
        </div>

        <Link
          to={`/courses/${session.courseId}`}
          className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs no-underline"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Course
        </Link>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div className="desk-pane-subtle p-3.5">
          <p style={{ color: 'var(--ink-muted)' }}>Active Focus</p>
          <p className="font-mono-code text-base font-semibold mt-1 inline-flex items-center gap-1.5">
            <Clock className="w-4 h-4" style={{ color: 'var(--accent-sky)' }} />
            {Math.floor(session.activeFocusSec / 60)}m {session.activeFocusSec % 60}s
          </p>
        </div>
        <div className="desk-pane-subtle p-3.5">
          <p style={{ color: 'var(--ink-muted)' }}>Active Material Asset</p>
          <p className="font-mono-code text-sm font-semibold mt-1 inline-flex items-center gap-1.5">
            <BookOpen className="w-4 h-4" style={{ color: 'var(--accent-indigo)' }} />
            {session.activeAssetId ?? 'None linked'}
          </p>
        </div>
        <div className="desk-pane-subtle p-3.5">
          <p style={{ color: 'var(--ink-muted)' }}>Turns &amp; Proposals</p>
          <p className="font-mono-code text-base font-semibold mt-1">
            {session.turns.length} turns · {session.proposals.length} proposals
          </p>
        </div>
      </div>
    </div>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppShell>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/courses" element={<CoursesPage />} />
            <Route path="/courses/:courseId" element={<CourseDetailPage />} />
            <Route path="/catchup" element={<CatchUpPage />} />
            <Route path="/sessions/:sessionId" element={<SessionPlaceholderPage />} />
          </Routes>
        </AppShell>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;
