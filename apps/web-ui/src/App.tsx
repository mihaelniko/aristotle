import { Suspense, lazy } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell.js';
import { AhaJournalPage } from './pages/AhaJournalPage.js';
import { ArchiveSearchPage } from './pages/ArchiveSearchPage.js';
import { CatchUpPage } from './pages/CatchUpPage.js';
import { CourseDetailPage } from './pages/CourseDetailPage.js';
import { CoursesPage } from './pages/CoursesPage.js';
import { DashboardPage } from './pages/DashboardPage.js';
import { ExamDetailPage } from './pages/ExamDetailPage.js';
import { ExamsPage } from './pages/ExamsPage.js';
import { LearnerProfilePage } from './pages/LearnerProfilePage.js';

const StudyDeskPage = lazy(() =>
  import('./pages/StudyDeskPage.js').then((mod) => ({ default: mod.StudyDeskPage }))
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppShell>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/courses" element={<CoursesPage />} />
            <Route path="/courses/:courseId" element={<CourseDetailPage />} />
            <Route path="/exams" element={<ExamsPage />} />
            <Route path="/exams/:examId" element={<ExamDetailPage />} />
            <Route path="/catchup" element={<CatchUpPage />} />
            <Route path="/aha" element={<AhaJournalPage />} />
            <Route path="/archive" element={<ArchiveSearchPage />} />
            <Route path="/profile" element={<LearnerProfilePage />} />
            <Route
              path="/sessions/:sessionId"
              element={
                <Suspense
                  fallback={
                    <div
                      className="flex-1 flex items-center justify-center p-8 text-xs"
                      style={{ color: 'var(--ink-muted)' }}
                    >
                      Opening Study Desk session…
                    </div>
                  }
                >
                  <StudyDeskPage />
                </Suspense>
              }
            />
          </Routes>
        </AppShell>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;
