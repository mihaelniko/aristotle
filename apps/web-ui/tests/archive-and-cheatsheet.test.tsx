import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../src/components/AppShell.js';
import {
  apiClient,
  type ArchiveQuartileSummary,
  type ArchiveSearchResponse,
  type Course,
  type ExamBlueprintDetail,
  type ExamCheatSheetResponse,
  type Quartile,
} from '../src/lib/api-client.js';
import { ArchiveSearchPage } from '../src/pages/ArchiveSearchPage.js';
import { CoursesPage } from '../src/pages/CoursesPage.js';
import { ExamDetailPage } from '../src/pages/ExamDetailPage.js';

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

const SAMPLE_QUARTILE_SUMMARIES: ArchiveQuartileSummary[] = [
  {
    quartileId: 'q-1',
    academicYearId: 'ay-2026',
    academicYearLabel: '2026-2027',
    number: 1,
    status: 'Archived',
    startDate: '2026-09-01',
    endDate: '2026-11-06',
    examStartDate: '2026-10-26',
    examEndDate: '2026-11-06',
    courseCount: 1,
    conceptCount: 8,
    verifiedConceptCount: 7,
    ahaCount: 3,
    examCount: 1,
    sessionCount: 6,
    totalActiveMinutes: 240,
    courses: [
      {
        id: 'c-2ip90',
        code: '2IP90',
        name: 'Programming',
        ects: 5,
        archived: true,
        conceptCount: 8,
        verifiedConceptCount: 7,
      },
    ],
  },
  {
    quartileId: 'q-2',
    academicYearId: 'ay-2026',
    academicYearLabel: '2026-2027',
    number: 2,
    status: 'Active',
    startDate: '2026-11-09',
    endDate: '2027-01-24',
    examStartDate: '2027-01-11',
    examEndDate: '2027-01-24',
    courseCount: 1,
    conceptCount: 5,
    verifiedConceptCount: 3,
    ahaCount: 2,
    examCount: 1,
    sessionCount: 4,
    totalActiveMinutes: 135,
    courses: [
      {
        id: 'c-2it60',
        code: '2IT60',
        name: 'Logic and Set Theory',
        ects: 5,
        archived: false,
        conceptCount: 5,
        verifiedConceptCount: 3,
      },
    ],
  },
];

const SAMPLE_ARCHIVE_SEARCH: ArchiveSearchResponse = {
  query: '',
  totalCount: 2,
  hits: [
    {
      type: 'concept',
      id: 'con-q1-inv',
      title: 'Loop Invariant Maintenance',
      snippet: 'Initialization, maintenance, and termination preserve correctness.',
      quartileId: 'q-1',
      quartileNumber: 1,
      academicYearId: 'ay-2026',
      academicYearLabel: '2026-2027',
      quartileStatus: 'Archived',
      courseId: 'c-2ip90',
      courseCode: '2IP90',
      courseName: 'Programming',
      archived: true,
      meta: {
        masteryState: 'ExamReady',
        sourceFilename: '2IP90-invariants-deck.pdf',
        sourcePageStart: 7,
        sourcePageEnd: 11,
      },
      createdAt: '2026-09-20T10:00:00.000Z',
    },
    {
      type: 'aha',
      id: 'aha-q2-nd',
      title: 'Aha! — Natural Deduction',
      snippet: 'Assumption boxes act like local variable scopes (Analogy: Lexical function scope)',
      quartileId: 'q-2',
      quartileNumber: 2,
      academicYearId: 'ay-2026',
      academicYearLabel: '2026-2027',
      quartileStatus: 'Active',
      courseId: 'c-2it60',
      courseCode: '2IT60',
      courseName: 'Logic and Set Theory',
      archived: false,
      meta: {
        conceptId: 'con-nd',
        conceptTitle: 'Natural Deduction',
      },
      createdAt: '2026-11-18T11:30:00.000Z',
    },
  ],
};

const SAMPLE_BLUEPRINT: ExamBlueprintDetail = {
  exam: {
    id: 'exam-2it60-mid',
    courseId: 'c-2it60',
    kind: 'Midterm',
    title: 'Logic Midterm',
    examAt: '2026-11-26T13:30:00.000Z',
    durationMinutes: 90,
    allowedAids: 'ClosedBook',
    formatTags: ['FormalProof'],
    passThreshold: 5.0,
    rampUpLeadDays: 7,
    formulaSheetAssetId: null,
    blueprint: { sections: [], pointTotal: 100, notes: '' },
    status: 'InRampUp',
    recordedGrade: null,
    externalUid: null,
    manualOverride: false,
    createdAt: '2026-11-09T09:00:00.000Z',
    updatedAt: '2026-11-09T09:00:00.000Z',
  },
  course: {
    id: 'c-2it60',
    code: '2IT60',
    name: 'Logic and Set Theory',
    archetype: 'MathTheory',
    targetGrade: 8.0,
  },
  coveredLectures: [],
  coveredConcepts: [],
  pastExamAssets: [],
  formulaSheetAsset: null,
  questionMappings: [],
  topicFrequency: [],
  priorityDrillQueue: [],
  syntheticPapers: [],
  attempts: [],
  daysRemaining: 6,
  readiness: {
    overallReadinessPct: 72,
    weightedMasteryPct: 75,
    practiceAccuracyPct: 68,
    passRiskLevel: 'Medium',
    passRiskReason: '1 high-yield concept still Shaky',
    weakConceptCount: 1,
    estimatedHoursTo85: 1.5,
    summaryText: '72% Ready — 1 high-yield concept Shaky',
  },
};

const SAMPLE_CHEATSHEET: ExamCheatSheetResponse = {
  examId: 'exam-2it60-mid',
  filePath: '/tmp/aristotle/exports/cheatsheets/2IT60-Logic-Midterm-cheatsheet.md',
  relativePath: 'exports/cheatsheets/2IT60-Logic-Midterm-cheatsheet.md',
  filename: '2IT60-Logic-Midterm-cheatsheet.md',
  generatedAt: '2026-11-20T12:00:00.000Z',
  markdown: [
    '---',
    'type: exam_cheatsheet',
    'exam_id: "exam-2it60-mid"',
    'course_code: "2IT60"',
    '---',
    '',
    '# 2IT60 — Logic Midterm Pre-Exam Cheat Sheet',
    '',
    '## Verified Concepts (Exam-Ready & Solid)',
    '### Natural Deduction [ExamReady]',
    'Source: [2IT60-deduction.pdf, p.2–4]',
  ].join('\n'),
  stats: {
    coveredConceptCount: 3,
    solidConceptCount: 1,
    examReadyConceptCount: 1,
    focusCheckCount: 1,
    ahaCount: 2,
    postMortemWarningCount: 1,
    slideCitationCount: 2,
  },
};

const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

afterEach(() => {
  vi.restoreAllMocks();
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
});

describe('AppShell navigation includes Archive (Task 4.3)', () => {
  it('renders an Archive link pointing to /archive in Main navigation', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppShell health={{ ready: true, authState: 'authenticated' }}>
          <div>body</div>
        </AppShell>
      </MemoryRouter>
    );

    const nav = screen.getByRole('navigation', { name: /Main navigation/i });
    expect(within(nav).getByRole('link', { name: /Archive/i })).toHaveAttribute('href', '/archive');
  });
});

describe('ArchiveSearchPage — Multi-Quartile Read-Only Browser & Search (Task 4.3)', () => {
  it('renders Q1-Q4 quartile cards, supports search/filter controls, displays slide citations, and exposes zero mutation controls', async () => {
    const user = userEvent.setup();
    const queryClient = createTestQueryClient();

    vi.spyOn(apiClient, 'listArchiveQuartiles').mockResolvedValue({
      quartiles: SAMPLE_QUARTILE_SUMMARIES,
    });
    const searchSpy = vi
      .spyOn(apiClient, 'searchArchive')
      .mockImplementation(async (params) => {
        const filtered = SAMPLE_ARCHIVE_SEARCH.hits.filter((hit) => {
          if (params?.archivedOnly && !hit.archived && hit.quartileStatus !== 'Archived') {
            return false;
          }
          if (params?.quartileId && hit.quartileId !== params.quartileId) {
            return false;
          }
          if (params?.types && params.types.length > 0 && !params.types.includes(hit.type)) {
            return false;
          }
          if (params?.q) {
            const needle = params.q.toLowerCase();
            return (
              hit.title.toLowerCase().includes(needle) ||
              hit.snippet.toLowerCase().includes(needle) ||
              hit.courseCode.toLowerCase().includes(needle)
            );
          }
          return true;
        });
        return {
          query: params?.q ?? '',
          totalCount: filtered.length,
          hits: filtered,
        };
      });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/archive']}>
          <ArchiveSearchPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    // Quartile summaries render with stats and read-only indicator
    expect(screen.getByText(/Read-Only Archive/i)).toBeInTheDocument();
    expect(await screen.findByText(/240 min/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Q1 · 2026-2027/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Q2 · 2026-2027/i).length).toBeGreaterThanOrEqual(1);

    // Search results include slide citation metadata
    expect(await screen.findByText('Loop Invariant Maintenance')).toBeInTheDocument();
    expect(screen.getByText(/2IP90-invariants-deck\.pdf, p\.7–11/i)).toBeInTheDocument();
    expect(screen.getByText('Aha! — Natural Deduction')).toBeInTheDocument();

    // Hard read-only invariant: zero mutation buttons anywhere on the archive page
    for (const forbidden of [
      /^Edit$/i,
      /^Delete$/i,
      /Archive Quartile/i,
      /^Activate$/i,
      /^Save$/i,
      /^Create$/i,
    ]) {
      expect(screen.queryByRole('button', { name: forbidden })).not.toBeInTheDocument();
    }

    // Filter to Archived quartiles only
    const archivedToggle = screen.getByLabelText(/Archived quartiles only/i);
    await user.click(archivedToggle);
    await waitFor(() => {
      expect(screen.queryByText('Aha! — Natural Deduction')).not.toBeInTheDocument();
    });
    expect(screen.getByText('Loop Invariant Maintenance')).toBeInTheDocument();

    // Filter by search input & entity type
    const searchInput = screen.getByLabelText(/Search archive/i);
    await user.type(searchInput, 'Invariant');
    await user.click(screen.getByRole('button', { name: /^Concepts$/i }));

    await waitFor(() => {
      expect(searchSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          q: 'Invariant',
          archivedOnly: true,
          types: ['concept'],
        })
      );
    });
  });
});

describe('ExamDetailPage — Pre-Exam Cheat-Sheet Exporter (Task 4.3)', () => {
  it('generates a cheat sheet, displays export path and Markdown preview, downloads .md file, and handles errors calmly', async () => {
    const user = userEvent.setup();
    const queryClient = createTestQueryClient();

    vi.spyOn(apiClient, 'getExamBlueprint').mockResolvedValue(SAMPLE_BLUEPRINT);
    vi.spyOn(apiClient, 'getCourseConcepts').mockResolvedValue({ nodes: [], edges: [] });
    const generateSpy = vi
      .spyOn(apiClient, 'generateExamCheatSheet')
      .mockRejectedValueOnce(new Error('Disk temporarily full'))
      .mockResolvedValueOnce(SAMPLE_CHEATSHEET);

    const createUrlMock = vi.fn(() => 'blob:http://localhost/cheatsheet-1');
    const revokeUrlMock = vi.fn();
    URL.createObjectURL = createUrlMock;
    URL.revokeObjectURL = revokeUrlMock;
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/exams/exam-2it60-mid']}>
          <Routes>
            <Route path="/exams/:examId" element={<ExamDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const genBtn = await screen.findByRole('button', { name: /Generate Pre-Exam Cheat Sheet/i });

    // First click rejects -> calm error alert
    await user.click(genBtn);
    expect(await screen.findByRole('alert')).toHaveTextContent(/Disk temporarily full/i);

    // Second click succeeds -> shows saved export path, stats, Markdown preview, and Download .md
    await user.click(genBtn);
    expect(generateSpy).toHaveBeenCalledWith('exam-2it60-mid');
    expect(
      await screen.findByText(/Saved to:\s*exports\/cheatsheets\/2IT60-Logic-Midterm-cheatsheet\.md/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Natural Deduction \[ExamReady\]/i)).toBeInTheDocument();

    const downloadBtn = screen.getByRole('button', { name: /Download \.md/i });
    await user.click(downloadBtn);
    expect(createUrlMock).toHaveBeenCalledTimes(1);
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    expect(revokeUrlMock).toHaveBeenCalledWith('blob:http://localhost/cheatsheet-1');
  });

  it('clears cheat-sheet preview when navigating to another examId and ignores stale in-flight responses', async () => {
    const user = userEvent.setup();
    const queryClient = createTestQueryClient();

    const examBBlueprint: ExamBlueprintDetail = {
      ...SAMPLE_BLUEPRINT,
      exam: {
        ...SAMPLE_BLUEPRINT.exam,
        id: 'exam-2it60-final',
        title: 'Logic Final',
      },
    };

    vi.spyOn(apiClient, 'getExamBlueprint').mockImplementation(async (id) =>
      id === 'exam-2it60-final' ? examBBlueprint : SAMPLE_BLUEPRINT
    );
    vi.spyOn(apiClient, 'getCourseConcepts').mockResolvedValue({ nodes: [], edges: [] });

    let resolveInFlight!: (value: ExamCheatSheetResponse) => void;
    const inFlightPromise = new Promise<ExamCheatSheetResponse>((resolve) => {
      resolveInFlight = resolve;
    });
    vi.spyOn(apiClient, 'generateExamCheatSheet').mockReturnValueOnce(inFlightPromise);

    function NavHelper() {
      const navigate = useNavigate();
      return (
        <button type="button" onClick={() => navigate('/exams/exam-2it60-final')}>
          Switch To Final
        </button>
      );
    }

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/exams/exam-2it60-mid']}>
          <NavHelper />
          <Routes>
            <Route path="/exams/:examId" element={<ExamDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const genBtn = await screen.findByRole('button', { name: /Generate Pre-Exam Cheat Sheet/i });
    await user.click(genBtn);

    // Navigate to exam-B BEFORE exam-A's cheat-sheet request resolves
    await user.click(screen.getByRole('button', { name: /Switch To Final/i }));
    expect(await screen.findByText('Logic Final')).toBeInTheDocument();

    // Now resolve the stale exam-A promise -> MUST NOT appear on exam-B
    resolveInFlight(SAMPLE_CHEATSHEET);
    await waitFor(() => {
      expect(screen.queryByText(/Saved to:\s*exports\/cheatsheets/i)).not.toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Download \.md/i })).not.toBeInTheDocument();
  });
});

describe('CoursesPage — One-Click Archive Quartile (Task 4.3)', () => {
  it('archives a quartile via POST /api/v1/quartiles/:id/archive and refreshes quartile and course lists', async () => {
    const user = userEvent.setup();
    const queryClient = createTestQueryClient();

    let isArchived = false;
    const baseQuartile: Quartile = {
      id: 'q-1',
      academicYearId: 'ay-2026',
      number: 1,
      startDate: '2026-09-01',
      endDate: '2026-11-06',
      examStartDate: '2026-10-26',
      examEndDate: '2026-11-06',
      resitStartDate: null,
      resitEndDate: null,
      status: 'Active',
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
    };
    const q1Course: Course = {
      id: 'c-2ip90',
      quartileId: 'q-1',
      code: '2IP90',
      name: 'Programming',
      ects: 5,
      archetype: 'ProgrammingSystems',
      colorHex: '#38bdf8',
      targetGrade: 7.5,
      gradingRules: { components: [], passThresholds: [] },
      defaultCodeLanguage: 'java',
      notificationsMuted: false,
      archived: false,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
    };

    const listQuartilesSpy = vi
      .spyOn(apiClient, 'listQuartiles')
      .mockImplementation(async () => [{ ...baseQuartile, status: isArchived ? 'Archived' : 'Active' }]);
    const listCoursesSpy = vi
      .spyOn(apiClient, 'listCourses')
      .mockImplementation(async () => (isArchived ? [] : [q1Course]));
    vi.spyOn(apiClient, 'getCoursePassRisk').mockResolvedValue({
      courseId: 'c-2ip90',
      gradingRules: { components: [], passThresholds: [] },
      verifiedExamMasteryPct: 80,
      evaluation: {
        componentAverages: {},
        overallWeightedGrade: 8,
        passed: true,
        violatedFloors: [],
        passRiskWarning: null,
      },
    });
    const archiveSpy = vi
      .spyOn(apiClient, 'archiveQuartile')
      .mockRejectedValueOnce(new Error('Archive service temporarily unavailable'))
      .mockImplementationOnce(async () => {
        isArchived = true;
        return { ...baseQuartile, status: 'Archived' };
      });
    const activateSpy = vi.spyOn(apiClient, 'updateQuartile').mockImplementation(async () => {
      isArchived = false;
      return { ...baseQuartile, status: 'Active' };
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/courses']}>
          <CoursesPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText('2IP90')).toBeInTheDocument();

    const archiveBtn = screen.getByRole('button', { name: /Archive quartile 1/i });
    expect(archiveBtn).toHaveTextContent(/Archive Quartile/i);

    // First click errors -> calm alert banner shown
    await user.click(archiveBtn);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Archive service temporarily unavailable/i
    );

    // Second click succeeds -> archives quartile and clears alert
    await user.click(archiveBtn);
    expect(archiveSpy).toHaveBeenCalledWith('q-1');
    await waitFor(() => {
      expect(listQuartilesSpy).toHaveBeenCalledTimes(2);
      expect(listCoursesSpy).toHaveBeenCalledTimes(2);
      expect(screen.getByText('Archived')).toBeInTheDocument();
      expect(screen.queryByText('2IP90')).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    // Clicking Activate reactivates quartile and refreshes courses list
    await user.click(screen.getByRole('button', { name: /^Activate$/i }));
    expect(activateSpy).toHaveBeenCalledWith('q-1', { status: 'Active' });
    expect(await screen.findByText('2IP90')).toBeInTheDocument();
  });
});
