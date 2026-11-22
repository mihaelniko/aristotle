import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ConceptEdgeDto, ConceptNodeDto } from '@aristotle/shared';
import {
  apiClient,
  type ConceptDetailResponse,
  type Lecture,
  type MaterialAsset,
} from '../src/lib/api-client.js';
import {
  computeSkillTreeLayout,
  isConceptDueForRefresh,
} from '../src/components/skill-tree/layout.js';
import { CourseSkillTree } from '../src/components/skill-tree/CourseSkillTree.js';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

beforeAll(() => {
  // jsdom lacks ResizeObserver & DOMMatrixReadOnly geometry required by @xyflow/react
  if (typeof globalThis.ResizeObserver === 'undefined') {
    class ResizeObserverMock {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = ResizeObserverMock as unknown as typeof ResizeObserver;
  }
  if (typeof globalThis.DOMMatrixReadOnly === 'undefined') {
    class DOMMatrixReadOnlyMock {
      m22 = 1;
      m41 = 0;
      m42 = 0;
    }
    globalThis.DOMMatrixReadOnly = DOMMatrixReadOnlyMock as unknown as typeof DOMMatrixReadOnly;
  }
});

const NOW_ISO = '2026-11-21T12:00:00.000Z';

const LECTURES: Lecture[] = [
  {
    id: 'lec-1',
    courseId: 'course-1',
    weekNumber: 1,
    scheduledAt: null,
    title: 'Week 1: Propositional Logic',
    status: 'Studied',
    slideStartPage: 1,
    slideEndPage: 20,
    notes: '',
    externalUid: null,
    manualOverride: false,
    createdAt: '2026-11-10T09:00:00.000Z',
    updatedAt: '2026-11-10T09:00:00.000Z',
  },
  {
    id: 'lec-2',
    courseId: 'course-1',
    weekNumber: 2,
    scheduledAt: null,
    title: 'Week 2: Natural Deduction',
    status: 'PartiallyStudied',
    slideStartPage: 21,
    slideEndPage: 45,
    notes: '',
    externalUid: null,
    manualOverride: false,
    createdAt: '2026-11-17T09:00:00.000Z',
    updatedAt: '2026-11-17T09:00:00.000Z',
  },
  {
    id: 'lec-3',
    courseId: 'course-1',
    weekNumber: 3,
    scheduledAt: null,
    title: 'Week 3: Predicate Logic',
    status: 'Planned',
    slideStartPage: 46,
    slideEndPage: 70,
    notes: '',
    externalUid: null,
    manualOverride: false,
    createdAt: '2026-11-20T09:00:00.000Z',
    updatedAt: '2026-11-20T09:00:00.000Z',
  },
];

const ASSETS: MaterialAsset[] = [
  {
    id: 'asset-slides-1',
    courseId: 'course-1',
    lectureId: 'lec-2',
    examId: null,
    kind: 'Slides',
    originalFilename: '2IT60-week2-deduction.pdf',
    vaultRelPath: '2IT60/slides/2IT60-week2-deduction.pdf',
    mimeType: 'application/pdf',
    byteSize: 240_000,
    pageCount: 45,
    sha256: 'abc123',
    outline: [],
    textIndexStatus: 'Indexed',
    createdAt: '2026-11-17T08:00:00.000Z',
  },
];

const CONCEPTS: ConceptNodeDto[] = [
  {
    id: 'c-untouched',
    courseId: 'course-1',
    lectureId: 'lec-3',
    title: 'Skolem Normal Form',
    summary: 'Eliminating existential quantifiers via Skolem functions',
    sourceAssetId: null,
    sourcePageStart: null,
    sourcePageEnd: null,
    masteryState: 'Untouched',
    firstSolidAt: null,
    lastVerifiedAt: null,
    nextReviewAt: null,
    reviewIntervalDays: 0,
    fsrsStateJson: null,
    examYieldWeight: 1.0,
    sortOrder: 0,
  },
  {
    id: 'c-exposed',
    courseId: 'course-1',
    lectureId: 'lec-2',
    title: 'Negation Elimination',
    summary: 'Deriving falsum from P and not-P',
    sourceAssetId: 'asset-slides-1',
    sourcePageStart: 24,
    sourcePageEnd: 26,
    masteryState: 'Exposed',
    firstSolidAt: null,
    lastVerifiedAt: null,
    nextReviewAt: null,
    reviewIntervalDays: 0,
    fsrsStateJson: null,
    examYieldWeight: 1.2,
    sortOrder: 1,
  },
  {
    id: 'c-shaky',
    courseId: 'course-1',
    lectureId: 'lec-2',
    title: 'Implication Introduction',
    summary: 'Opening and discharging assumption boxes',
    sourceAssetId: 'asset-slides-1',
    sourcePageStart: 28,
    sourcePageEnd: 31,
    masteryState: 'Shaky',
    firstSolidAt: null,
    lastVerifiedAt: '2026-11-18T10:00:00.000Z',
    nextReviewAt: '2026-11-20T10:00:00.000Z', // Due for refresh!
    reviewIntervalDays: 1,
    fsrsStateJson: null,
    examYieldWeight: 1.8,
    sortOrder: 2,
  },
  {
    id: 'c-solid',
    courseId: 'course-1',
    lectureId: 'lec-1',
    title: 'Truth Tables',
    summary: 'Exhaustive semantic evaluation of connectives',
    sourceAssetId: 'asset-slides-1',
    sourcePageStart: 12,
    sourcePageEnd: 12,
    masteryState: 'Solid',
    firstSolidAt: '2026-11-12T10:00:00.000Z',
    lastVerifiedAt: '2026-11-14T10:00:00.000Z',
    nextReviewAt: '2026-11-21T08:00:00.000Z', // Due for refresh!
    reviewIntervalDays: 7,
    fsrsStateJson: null,
    examYieldWeight: 1.5,
    sortOrder: 0,
  },
  {
    id: 'c-exam-ready',
    courseId: 'course-1',
    lectureId: 'lec-1',
    title: 'De Morgan Equivalences',
    summary: 'Distributing negation over conjunction and disjunction',
    sourceAssetId: 'asset-slides-1',
    sourcePageStart: 15,
    sourcePageEnd: 16,
    masteryState: 'ExamReady',
    firstSolidAt: '2026-11-10T10:00:00.000Z',
    lastVerifiedAt: '2026-11-19T10:00:00.000Z',
    nextReviewAt: '2026-12-01T10:00:00.000Z', // Future -> NOT due
    reviewIntervalDays: 12,
    fsrsStateJson: null,
    examYieldWeight: 1.6,
    sortOrder: 1,
  },
];

const EDGES: ConceptEdgeDto[] = [
  { courseId: 'course-1', prerequisiteId: 'c-solid', dependentId: 'c-shaky' },
  { courseId: 'course-1', prerequisiteId: 'c-shaky', dependentId: 'c-untouched' },
];

const DETAILS_BY_ID: Record<string, ConceptDetailResponse> = {
  'c-shaky': {
    concept: CONCEPTS[2],
    lecture: LECTURES[1],
    sourceAsset: ASSETS[0],
    masteryChecks: [
      {
        id: 'mc-1',
        conceptId: 'c-shaky',
        sessionId: 'sess-1',
        method: 'MiniTwist',
        outcome: 'Partial',
        previousState: 'Exposed',
        newState: 'Shaky',
        evidenceNote: 'Forgot to close nested assumption box before applying ->I.',
        createdAt: '2026-11-18T10:00:00.000Z',
      },
    ],
    ahaEntries: [
      {
        id: 'aha-1',
        courseId: 'course-1',
        conceptId: 'c-shaky',
        sessionId: 'sess-1',
        studentInsight: 'Each assumption box behaves like a scoped block that only yields P -> Q.',
        triggerAnalogy: 'Lexical block scoping in Java/C',
        markdownExportRef: null,
        createdAt: '2026-11-18T10:05:00.000Z',
      },
    ],
    prerequisites: [CONCEPTS[3]],
    dependents: [CONCEPTS[0]],
  },
};

describe('Skill Tree layout & refresh helpers', () => {
  it('computes deterministic left-to-right Dagre coordinates honoring week order and prerequisite edges', () => {
    const weekById = { 'lec-1': 1, 'lec-2': 2, 'lec-3': 3 };
    const layout1 = computeSkillTreeLayout(CONCEPTS, EDGES, weekById);
    const layout2 = computeSkillTreeLayout(CONCEPTS, EDGES, weekById);

    expect(layout1.positions).toEqual(layout2.positions);
    // Prerequisite must appear strictly to the left of its dependent
    expect(layout1.positions['c-solid'].x).toBeLessThan(layout1.positions['c-shaky'].x);
    expect(layout1.positions['c-shaky'].x).toBeLessThan(layout1.positions['c-untouched'].x);
    // Week 1 concept appears left of Week 2 and Week 3 concepts
    expect(layout1.positions['c-exam-ready'].x).toBeLessThan(layout1.positions['c-exposed'].x);
  });

  it('detects concepts due for refresh strictly when nextReviewAt <= now', () => {
    const nowMs = Date.parse(NOW_ISO);
    expect(isConceptDueForRefresh(CONCEPTS[2], nowMs)).toBe(true);
    expect(isConceptDueForRefresh(CONCEPTS[3], nowMs)).toBe(true);
    expect(isConceptDueForRefresh(CONCEPTS[4], nowMs)).toBe(false);
    expect(isConceptDueForRefresh(CONCEPTS[0], nowMs)).toBe(false);
  });

  it('flags Solid/ExamReady concepts for refresh when FSRS retrievability drops below 90% even before nextReviewAt', () => {
    const nowMs = Date.parse(NOW_ISO);

    expect(
      isConceptDueForRefresh(
        {
          masteryState: 'Solid',
          nextReviewAt: '2026-12-01T10:00:00.000Z',
          retrievability: 0.84,
        },
        nowMs
      )
    ).toBe(true);

    expect(
      isConceptDueForRefresh(
        {
          masteryState: 'ExamReady',
          nextReviewAt: '2026-12-01T10:00:00.000Z',
          retrievability: 0.95,
          needsRefresh: false,
        },
        nowMs
      )
    ).toBe(false);

    const decayedFsrsJson = JSON.stringify({
      due: '2026-12-01T10:00:00.000Z',
      stability: 2.3,
      difficulty: 4.5,
      scheduled_days: 2,
      learning_steps: 0,
      reps: 1,
      lapses: 0,
      state: 2,
      last_review: '2026-11-15T12:00:00.000Z',
    });
    expect(
      isConceptDueForRefresh(
        {
          masteryState: 'Solid',
          nextReviewAt: '2026-12-01T10:00:00.000Z',
          fsrsStateJson: decayedFsrsJson,
        },
        nowMs
      )
    ).toBe(true);
  });
});

describe('CourseSkillTree UI & ConceptInspectorDrawer', () => {
  it('renders all 5 colorblind-safe mastery states, decay halos, and launches Study/Refresh from the inspector', async () => {
    const user = userEvent.setup();
    const onStudyConcept = vi.fn();

    render(
      <CourseSkillTree
        courseId="course-1"
        nodes={CONCEPTS}
        edges={EDGES}
        lectures={LECTURES}
        assets={ASSETS}
        conceptDetailsById={DETAILS_BY_ID}
        nowIso={NOW_ISO}
        onStudyConcept={onStudyConcept}
      />
    );

    // All 5 mastery states present with distinct data attributes and text labels
    const states = ['Untouched', 'Exposed', 'Shaky', 'Solid', 'ExamReady'] as const;
    for (const st of states) {
      const nodeEl = document.querySelector(`[data-mastery-state="${st}"]`);
      expect(nodeEl).not.toBeNull();
    }

    // Check decay halo on due concept (c-shaky) and absence on future concept (c-exam-ready)
    const shakyCard = document.querySelector('[data-concept-id="c-shaky"]') as HTMLElement;
    expect(shakyCard).toHaveAttribute('data-needs-refresh', 'true');
    expect(shakyCard.className).toContain('needs-refresh-ring');
    expect(within(shakyCard).getByText('Needs Refresh')).toBeInTheDocument();
    expect(within(shakyCard).getByText('High Yield')).toBeInTheDocument();
    expect(within(shakyCard).getByText('p.28–31')).toBeInTheDocument();

    const examReadyCard = document.querySelector('[data-concept-id="c-exam-ready"]') as HTMLElement;
    expect(examReadyCard).toHaveAttribute('data-needs-refresh', 'false');
    expect(examReadyCard.className).not.toContain('needs-refresh-ring');
    expect(within(examReadyCard).getByText('Exam-Ready')).toBeInTheDocument();

    // Click c-shaky node to open ConceptInspectorDrawer (fireEvent avoids jsdom's null MouseEvent.view in d3-zoom)
    fireEvent.click(shakyCard);

    const inspector = screen.getByRole('complementary', { name: 'Concept Inspector' });
    expect(within(inspector).getByText('Implication Introduction')).toBeInTheDocument();
    expect(within(inspector).getByText(/2IT60-week2-deduction\.pdf/)).toBeInTheDocument();
    expect(within(inspector).getByRole('link', { name: /Open Slide PDF/i })).toHaveAttribute(
      'href',
      '/api/v1/assets/asset-slides-1/file'
    );
    expect(within(inspector).getByText(/Forgot to close nested assumption box/)).toBeInTheDocument();
    expect(within(inspector).getByText(/Lexical block scoping in Java\/C/)).toBeInTheDocument();
    expect(within(inspector).getByText('Truth Tables')).toBeInTheDocument();
    expect(within(inspector).getByText('Skolem Normal Form')).toBeInTheDocument();

    // Click one-click "Study / Refresh This Node" CTA
    await user.click(within(inspector).getByTestId('study-refresh-node-btn'));
    expect(onStudyConcept).toHaveBeenCalledTimes(1);
    expect(onStudyConcept).toHaveBeenCalledWith(expect.objectContaining({ id: 'c-shaky' }));
  });

  it('filters concepts by mastery state and Needs Refresh, and shows calm amber error on cycle rejection', async () => {
    const user = userEvent.setup();
    const onAddEdge = vi
      .fn()
      .mockRejectedValue(new Error('Adding edge would introduce a cycle in the prerequisite graph.'));

    render(
      <CourseSkillTree
        courseId="course-1"
        nodes={CONCEPTS}
        edges={EDGES}
        lectures={LECTURES}
        assets={ASSETS}
        conceptDetailsById={DETAILS_BY_ID}
        nowIso={NOW_ISO}
        onStudyConcept={vi.fn()}
        onAddEdge={onAddEdge}
      />
    );

    // Filter to Needs Refresh -> only 2 due nodes remain rendered
    await user.click(screen.getByRole('button', { name: /^Needs Refresh/i }));
    expect(document.querySelectorAll('[data-concept-id]')).toHaveLength(2);

    // Reset to All -> 5 nodes rendered
    await user.click(screen.getByRole('button', { name: /^All/i }));
    expect(document.querySelectorAll('[data-concept-id]')).toHaveLength(5);

    // Open inspector for c-shaky and try to add c-untouched as a prerequisite (cycle!)
    fireEvent.click(document.querySelector('[data-concept-id="c-shaky"]') as HTMLElement);
    const inspector = screen.getByRole('complementary', { name: 'Concept Inspector' });
    await user.selectOptions(within(inspector).getByLabelText(/Add prerequisite/i), 'c-untouched');
    await user.click(within(inspector).getByRole('button', { name: /Add Prerequisite/i }));

    expect(onAddEdge).toHaveBeenCalledWith('c-untouched', 'c-shaky');
    expect(await screen.findByText(/introduce a cycle/i)).toBeInTheDocument();
  });

  it('submits the inline Add Concept form with lecture, slide page range, and prerequisite', async () => {
    const user = userEvent.setup();
    const onCreateConcept = vi.fn().mockResolvedValue(undefined);

    render(
      <CourseSkillTree
        courseId="course-1"
        nodes={CONCEPTS}
        edges={EDGES}
        lectures={LECTURES}
        assets={ASSETS}
        nowIso={NOW_ISO}
        onStudyConcept={vi.fn()}
        onCreateConcept={onCreateConcept}
      />
    );

    await user.click(screen.getByRole('button', { name: /Add Concept/i }));
    await user.type(screen.getByLabelText(/Concept title/i), 'Soundness Theorem');
    await user.selectOptions(screen.getByLabelText(/Concept lecture/i), 'lec-2');
    await user.selectOptions(screen.getByLabelText(/Initial prerequisite/i), 'c-solid');
    await user.selectOptions(screen.getByLabelText(/Slide asset/i), 'asset-slides-1');
    await user.type(screen.getByLabelText(/Slide start page/i), '32');
    await user.type(screen.getByLabelText(/Slide end page/i), '35');
    await user.click(screen.getByRole('button', { name: /Save Concept/i }));

    expect(onCreateConcept).toHaveBeenCalledTimes(1);
    expect(onCreateConcept).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Soundness Theorem',
        lectureId: 'lec-2',
        sourceAssetId: 'asset-slides-1',
        sourcePageStart: 32,
        sourcePageEnd: 35,
        prerequisiteIds: ['c-solid'],
      })
    );
  });

  it('renders calm empty state when a course has no mapped concepts yet', () => {
    render(
      <CourseSkillTree
        courseId="course-1"
        nodes={[]}
        edges={[]}
        lectures={LECTURES}
        assets={ASSETS}
        nowIso={NOW_ISO}
        onStudyConcept={vi.fn()}
      />
    );

    expect(screen.getByText(/No concepts mapped for this course yet/i)).toBeInTheDocument();
  });

  it('switches cleanly between live mode (nodes=undefined) and controlled mode without hook-order violations', async () => {
    vi.spyOn(apiClient, 'getConceptGraph').mockResolvedValue({
      nodes: [CONCEPTS[3]],
      edges: [],
    });

    const queryClient = makeQueryClient();
    const onStudyConcept = vi.fn();

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <CourseSkillTree
          courseId="course-1"
          lectures={LECTURES}
          assets={ASSETS}
          nowIso={NOW_ISO}
          onStudyConcept={onStudyConcept}
        />
      </QueryClientProvider>
    );

    expect(await screen.findByText('Truth Tables')).toBeInTheDocument();

    // Switch from live mode (nodes=undefined) to controlled mode (nodes=CONCEPTS)
    rerender(
      <QueryClientProvider client={queryClient}>
        <CourseSkillTree
          courseId="course-1"
          nodes={CONCEPTS}
          edges={EDGES}
          lectures={LECTURES}
          assets={ASSETS}
          nowIso={NOW_ISO}
          onStudyConcept={onStudyConcept}
        />
      </QueryClientProvider>
    );

    expect(screen.getByText('Skolem Normal Form')).toBeInTheDocument();

    // Switch back from controlled mode to live mode
    rerender(
      <QueryClientProvider client={queryClient}>
        <CourseSkillTree
          courseId="course-1"
          lectures={LECTURES}
          assets={ASSETS}
          nowIso={NOW_ISO}
          onStudyConcept={onStudyConcept}
        />
      </QueryClientProvider>
    );

    expect(await screen.findByText('Truth Tables')).toBeInTheDocument();
  });

  it('surfaces calm amber error states with Retry when live graph or concept detail queries fail', async () => {
    const user = userEvent.setup();
    const graphSpy = vi
      .spyOn(apiClient, 'getConceptGraph')
      .mockRejectedValueOnce(new Error('Network offline while fetching skill tree'))
      .mockResolvedValue({
        nodes: CONCEPTS,
        edges: EDGES,
      });

    const detailSpy = vi
      .spyOn(apiClient, 'getConceptDetails')
      .mockRejectedValueOnce(new Error('Concept detail endpoint returned 500'))
      .mockResolvedValue(DETAILS_BY_ID['c-shaky']);

    const queryClient = makeQueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <CourseSkillTree
          courseId="course-1"
          lectures={LECTURES}
          assets={ASSETS}
          nowIso={NOW_ISO}
          onStudyConcept={vi.fn()}
        />
      </QueryClientProvider>
    );

    // Failed graph query shows calm amber alert with Retry instead of empty state
    const graphAlert = await screen.findByRole('alert');
    expect(graphAlert).toHaveTextContent(/Network offline while fetching skill tree/i);
    expect(screen.queryByText(/No concepts mapped for this course yet/i)).not.toBeInTheDocument();

    // Clicking Retry recovers and renders the concept graph
    await user.click(within(graphAlert).getByRole('button', { name: /Retry/i }));
    expect(await screen.findByText('Implication Introduction')).toBeInTheDocument();
    expect(graphSpy).toHaveBeenCalledTimes(2);

    // Selecting a node when detail query fails renders error state in the inspector (not null)
    fireEvent.click(document.querySelector('[data-concept-id="c-shaky"]') as HTMLElement);
    const inspector = await screen.findByRole('complementary', { name: 'Concept Inspector' });
    const detailAlert = await within(inspector).findByRole('alert');
    expect(detailAlert).toHaveTextContent(/Concept detail endpoint returned 500/i);

    // Clicking Retry inside the inspector loads the hydrated detail
    await user.click(within(detailAlert).getByRole('button', { name: /Retry/i }));
    expect(await within(inspector).findByText(/Forgot to close nested assumption box/i)).toBeInTheDocument();
    expect(detailSpy).toHaveBeenCalledTimes(2);
  });

  it('isolates Add Concept errors from inspector edge errors and clears stale errors cleanly', async () => {
    const user = userEvent.setup();
    const onCreateConcept = vi
      .fn()
      .mockRejectedValue(new Error('Slide end page must be >= start page'));
    const onAddEdge = vi
      .fn()
      .mockRejectedValueOnce(new Error('Cycle rejected in inspector'))
      .mockResolvedValue(undefined);

    render(
      <CourseSkillTree
        courseId="course-1"
        nodes={CONCEPTS}
        edges={EDGES}
        lectures={LECTURES}
        assets={ASSETS}
        conceptDetailsById={DETAILS_BY_ID}
        nowIso={NOW_ISO}
        onStudyConcept={vi.fn()}
        onCreateConcept={onCreateConcept}
        onAddEdge={onAddEdge}
      />
    );

    // Open inspector for c-shaky
    fireEvent.click(document.querySelector('[data-concept-id="c-shaky"]') as HTMLElement);
    const inspector = screen.getByRole('complementary', { name: 'Concept Inspector' });

    // Trigger Add Concept error while inspector is open
    await user.click(screen.getByRole('button', { name: /Add Concept/i }));
    await user.type(screen.getByLabelText(/Concept title/i), 'Broken Page Range Concept');
    await user.click(screen.getByRole('button', { name: /Save Concept/i }));

    // Error renders ONCE in the Add Concept form and NEVER leaks into ConceptInspectorDrawer
    const addAlerts = await screen.findAllByRole('alert');
    expect(addAlerts).toHaveLength(1);
    expect(addAlerts[0]).toHaveTextContent(/Slide end page must be >= start page/i);
    expect(within(inspector).queryByRole('alert')).not.toBeInTheDocument();

    // Closing the Add Concept form clears the add-concept error
    await user.click(screen.getByRole('button', { name: /Cancel/i }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // Trigger inspector edge error -> renders ONCE inside inspector (not duplicated in top banner)
    await user.selectOptions(within(inspector).getByLabelText(/Add prerequisite/i), 'c-untouched');
    await user.click(within(inspector).getByRole('button', { name: /Add Prerequisite/i }));

    const edgeAlerts = await screen.findAllByRole('alert');
    expect(edgeAlerts).toHaveLength(1);
    expect(within(inspector).getByRole('alert')).toHaveTextContent(/Cycle rejected in inspector/i);

    // Switching nodes clears the inspector error
    fireEvent.click(document.querySelector('[data-concept-id="c-solid"]') as HTMLElement);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('renders FSRS retention percentage on concept cards and stability telemetry in the inspector drawer', () => {
    const fsrsConcept: ConceptNodeDto = {
      ...CONCEPTS[3],
      id: 'c-fsrs-solid',
      title: 'Structural Induction',
      nextReviewAt: '2026-12-01T10:00:00.000Z',
      retrievability: 0.84,
      fsrsStabilityDays: 14.2,
      fsrsDifficulty: 4.3,
      needsRefresh: true,
    };

    const detail: ConceptDetailResponse = {
      concept: fsrsConcept,
      lecture: LECTURES[0],
      sourceAsset: ASSETS[0],
      masteryChecks: [],
      ahaEntries: [],
      prerequisites: [],
      dependents: [],
    };

    render(
      <CourseSkillTree
        courseId="course-1"
        nodes={[fsrsConcept]}
        edges={[]}
        lectures={LECTURES}
        assets={ASSETS}
        conceptDetailsById={{ 'c-fsrs-solid': detail }}
        nowIso={NOW_ISO}
        onStudyConcept={vi.fn()}
      />
    );

    const card = document.querySelector('[data-concept-id="c-fsrs-solid"]') as HTMLElement;
    expect(card).toHaveAttribute('data-needs-refresh', 'true');
    expect(card.className).toContain('needs-refresh-ring');
    expect(within(card).getByText('84% retention')).toBeInTheDocument();
    expect(within(card).getByText('Needs Refresh')).toBeInTheDocument();

    fireEvent.click(card);
    const inspector = screen.getByRole('complementary', { name: 'Concept Inspector' });
    expect(within(inspector).getByText('84% retention')).toBeInTheDocument();
    expect(within(inspector).getByText(/Stability:\s*14\.2d/)).toBeInTheDocument();
  });

  it('forwards nowIso to live concept API queries and falls back to fsrsStateJson.due when nextReviewAt is null', async () => {
    const graphSpy = vi.spyOn(apiClient, 'getConceptGraph').mockResolvedValue({
      nodes: [CONCEPTS[3]],
      edges: [],
    });
    const detailSpy = vi.spyOn(apiClient, 'getConceptDetails').mockResolvedValue(
      DETAILS_BY_ID['c-solid'] ?? {
        concept: CONCEPTS[3],
        lecture: LECTURES[0],
        sourceAsset: ASSETS[0],
        masteryChecks: [],
        ahaEntries: [],
        prerequisites: [],
        dependents: [],
      }
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <CourseSkillTree
          courseId="course-1"
          lectures={LECTURES}
          assets={ASSETS}
          nowIso={NOW_ISO}
          onStudyConcept={vi.fn()}
        />
      </QueryClientProvider>
    );

    await screen.findByText(CONCEPTS[3].title);
    expect(graphSpy).toHaveBeenCalledWith('course-1', NOW_ISO);

    fireEvent.click(document.querySelector(`[data-concept-id="${CONCEPTS[3].id}"]`) as HTMLElement);
    await screen.findByRole('complementary', { name: 'Concept Inspector' });
    expect(detailSpy).toHaveBeenCalledWith(CONCEPTS[3].id, NOW_ISO);

    // Client fallback: null nextReviewAt still triggers Needs Refresh when fsrsStateJson.due <= nowMs
    expect(
      isConceptDueForRefresh(
        {
          nextReviewAt: null,
          masteryState: 'Solid',
          fsrsStateJson: JSON.stringify({
            due: '2026-11-18T10:00:00.000Z',
            stability: 5,
            difficulty: 4,
            last_review: '2026-11-15T10:00:00.000Z',
          }),
        },
        Date.parse(NOW_ISO)
      )
    ).toBe(true);
  });
});
