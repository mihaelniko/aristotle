import fs from 'node:fs';
import { createRequire } from 'node:module';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HydratedSessionDto } from '@aristotle/shared';
import mermaid from 'mermaid';
import { apiClient } from '../src/lib/api-client.js';
import {
  DEFAULT_STUDY_TEXT_SCALE,
  MAX_STUDY_TEXT_SCALE,
  MIN_STUDY_TEXT_SCALE,
  STUDY_TEXT_SCALE_STORAGE_KEY,
  clampStudyTextScale,
  useStudyTextSizeStore,
} from '../src/lib/study-text-size-store.js';
import { StudyDeskPage } from '../src/pages/StudyDeskPage.js';
import {
  RichTutorMessage,
  preprocessTutorMarkdown,
} from '../src/components/study-desk/RichTutorMessage.js';
import {
  PdfSlideViewer,
  computePdfFitScale,
} from '../src/components/study-desk/PdfSlideViewer.js';
import { AcademicProposalCard } from '../src/components/study-desk/AcademicProposalCard.js';
import { ConceptAgendaDrawer } from '../src/components/study-desk/ConceptAgendaDrawer.js';
import { SessionTopBar } from '../src/components/study-desk/SessionTopBar.js';
import {
  IDLE_HEARTBEAT_INTERVAL_MS,
  createIdleHeartbeatController,
} from '../src/components/study-desk/idle-heartbeat.js';

vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn().mockResolvedValue({
      svg: '<svg data-testid="mermaid-svg"><text>A -&gt; B</text></svg>',
    }),
  },
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  window.localStorage.clear();
  useStudyTextSizeStore.getState().reset();
});

describe('Study Desk v1 interactive components', () => {
  it('jumps PDF viewer when clicking [Lecture 4, p.14] citation', () => {
    const onJump = vi.fn();
    render(
      <RichTutorMessage
        markdown="Check the base case in [Lecture 4, p.14] and $P(0)$."
        onJumpToSlide={onJump}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Lecture 4, p\.14/i }));
    expect(onJump).toHaveBeenCalledWith(14);
  });

  it('invokes proposal resolution callbacks for Confirm and Dismiss', () => {
    const onResolve = vi.fn();
    render(
      <AcademicProposalCard
        proposal={{
          id: 'p1',
          kind: 'Exam',
          summaryText: 'Add Midterm 1 (Closed Book)',
          status: 'Pending',
          payload: {},
        }}
        onResolve={onResolve}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onResolve).toHaveBeenCalledWith('p1', { action: 'Confirm' });
  });

  it('displays Assignment Coach hint tier badge and auto-paused state in SessionTopBar', () => {
    render(
      <SessionTopBar
        courseCode="2IT60"
        mode="AssignmentCoach"
        hintTier={2}
        stage="CoreWork"
        activeFocusSec={1122}
        status="Paused"
        autoPausedIdle={true}
        onTogglePause={vi.fn()}
        onEndSession={vi.fn()}
      />
    );
    expect(screen.getByText(/Hint Tier 2\/4/)).toBeInTheDocument();
    expect(screen.getByText(/Paused \(Idle\)/i)).toBeInTheDocument();
    expect(screen.getByText('18:42')).toBeInTheDocument();
  });

  it('renders KaTeX math expressions and skips citations inside fenced code blocks', () => {
    const onJump = vi.fn();
    const md = [
      'Consider inline $P(0)$ and display:',
      '',
      '$$\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}$$',
      '',
      'Also see [p.1] and [Slide 2, p.3].',
      '',
      '```ts',
      'const ignoreCitation = "[Lecture 9, p.99]";',
      '```',
    ].join('\n');

    const { container } = render(<RichTutorMessage markdown={md} onJumpToSlide={onJump} />);

    expect(container.querySelectorAll('.katex').length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole('button', { name: /p\.1/i }));
    expect(onJump).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByRole('button', { name: /Slide 2, p\.3/i }));
    expect(onJump).toHaveBeenCalledWith(3);

    expect(screen.queryByRole('button', { name: /Lecture 9, p\.99/i })).not.toBeInTheDocument();
  });

  it('renders mermaid diagrams using strict securityLevel', async () => {
    const md = ['```mermaid', 'graph TD', '  A[Base Case] --> B[Inductive Step]', '```'].join('\n');

    render(<RichTutorMessage markdown={md} />);

    await waitFor(() => {
      expect(mermaid.initialize).toHaveBeenCalledWith(
        expect.objectContaining({
          startOnLoad: false,
          securityLevel: 'strict',
        })
      );
      expect(mermaid.render).toHaveBeenCalledTimes(1);
    });

    expect(await screen.findByTestId('mermaid-svg')).toBeInTheDocument();
  });

  it('supports Dismiss and inline Edit -> Save & Confirm on AcademicProposalCard', () => {
    const onResolve = vi.fn();
    render(
      <AcademicProposalCard
        proposal={{
          id: 'p2',
          kind: 'Assignment',
          summaryText: 'Homework 3 due Friday',
          status: 'Pending',
          payload: { title: 'Homework 3', weightPct: 10 },
        }}
        onResolve={onResolve}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const editor = screen.getByLabelText(/Edit proposal payload/i);
    fireEvent.change(editor, {
      target: { value: JSON.stringify({ title: 'Homework 3 (Extended)', weightPct: 15 }, null, 2) },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save & Confirm/i }));

    expect(onResolve).toHaveBeenCalledWith('p2', {
      action: 'Edit',
      editedPayload: { title: 'Homework 3 (Extended)', weightPct: 15 },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onResolve).toHaveBeenCalledWith('p2', { action: 'Dismiss' });
  });

  it('sends activeInteraction true/false on 15s idle heartbeat ticks', () => {
    vi.useFakeTimers();
    const onHeartbeat = vi.fn();
    const controller = createIdleHeartbeatController({
      intervalMs: IDLE_HEARTBEAT_INTERVAL_MS,
      onHeartbeat,
    });

    controller.start();

    // User interacts before first 15s tick
    controller.recordInteraction();
    act(() => {
      vi.advanceTimersByTime(15_000);
    });
    expect(onHeartbeat).toHaveBeenNthCalledWith(1, true);

    // No interaction during next 15s window -> idle heartbeat
    act(() => {
      vi.advanceTimersByTime(15_000);
    });
    expect(onHeartbeat).toHaveBeenNthCalledWith(2, false);

    // DOM pointer event marks interaction active again
    window.dispatchEvent(new Event('pointermove'));
    act(() => {
      vi.advanceTimersByTime(15_000);
    });
    expect(onHeartbeat).toHaveBeenNthCalledWith(3, true);

    controller.stop();
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(onHeartbeat).toHaveBeenCalledTimes(3);
  });

  it('keeps rehype-katex HTML classes aligned with imported katex.min.css (overline, sizing, accents, roots)', () => {
    const md =
      'Complement $\\overline{L} = \\Sigma^* \\setminus L$, states $q_0, q_1$, accent $\\bar{L}$, underline $\\underline{x}$, root $\\sqrt[3]{x}$.';
    const { container } = render(<RichTutorMessage markdown={md} />);

    expect(container.querySelector('.katex-error')).toBeNull();
    expect(container.querySelector('.katex .overline .overline-line')).not.toBeNull();
    expect(container.querySelector('.katex .sizing')).not.toBeNull();
    expect(container.querySelector('.katex .underline .underline-line')).not.toBeNull();
    expect(container.querySelector('.katex .accent')).not.toBeNull();
    expect(container.querySelector('.katex .root')).not.toBeNull();

    const req = createRequire(import.meta.url);
    const cssPath = req.resolve('katex/dist/katex.min.css');
    const css = fs.readFileSync(cssPath, 'utf8');
    expect(css).toContain('.overline .overline-line');
    expect(css).toContain('.sizing.');
    expect(css).toContain('.underline .underline-line');
    expect(css).toContain('.accent>');
    expect(css).toContain('.root{');
  });

  it('normalizes \\(...\\), \\[...\\], and combining overline inside math without touching code', () => {
    const md = [
      'Inline \\( \\overline{L} \\) and combining $(L\u0305) = \\Sigma^* \\setminus L$.',
      '',
      '\\[ D\' = (Q, \\Sigma, \\delta, q_0, Q \\setminus F) \\]',
      '',
      'Inline code `\\(not math\\)` stays literal.',
      '',
      '```tex',
      '\\[not rendered\\]',
      '```',
    ].join('\n');

    const processed = preprocessTutorMarkdown(md);
    expect(processed).toContain('$\\overline{L}$');
    expect(processed).toContain('$(\\overline{L}) = \\Sigma^* \\setminus L$');
    expect(processed).toContain("$$\nD' = (Q, \\Sigma, \\delta, q_0, Q \\setminus F)\n$$");
    expect(processed).toContain('`\\(not math\\)`');
    expect(processed).toContain('\\[not rendered\\]');

    const { container } = render(<RichTutorMessage markdown={md} />);
    expect(container.querySelector('.katex-error')).toBeNull();
    expect(container.querySelectorAll('.katex').length).toBe(3);
    expect(container.querySelector('.katex-display')).not.toBeNull();
    expect(screen.getByText('\\(not math\\)')).toBeInTheDocument();
  });

  it('renders page-range and backtick-wrapped slide citations as non-wrapping jump buttons', () => {
    const onJump = vi.fn();
    const md =
      'See `[p.16]`, proof (`[p.24-25]`), range [Lecture 2, pp. 4–6], and code `≥ 2 b\'s`.';

    render(<RichTutorMessage markdown={md} onJumpToSlide={onJump} />);

    const p16Btn = screen.getByRole('button', { name: /p\.16/i });
    const p24Btn = screen.getByRole('button', { name: /p\.24-25/i });
    const lecBtn = screen.getByRole('button', { name: /Lecture 2, pp\. 4–6/i });

    expect(p16Btn.className).toContain('whitespace-nowrap');
    expect(p24Btn.className).toContain('whitespace-nowrap');

    fireEvent.click(p16Btn);
    fireEvent.click(p24Btn);
    fireEvent.click(lecBtn);

    expect(onJump).toHaveBeenNthCalledWith(1, 16);
    expect(onJump).toHaveBeenNthCalledWith(2, 24);
    expect(onJump).toHaveBeenNthCalledWith(3, 4);
    expect(screen.getByText("≥ 2 b's").tagName).toBe('CODE');
  });

  it('computes responsive container-fit PDF scale for Beamer slides and portrait documents', () => {
    // 16:9 Beamer slide (453.54 x 255.12 pt) inside 1109 x 787 px pane
    const beamerScale = computePdfFitScale({
      pageWidth: 453.54,
      pageHeight: 255.12,
      containerWidth: 1109,
      containerHeight: 787,
      fitMode: 'auto',
    });
    expect(beamerScale).toBeCloseTo((1109 - 26) / 453.54, 3);
    expect(beamerScale * 453.54).toBeGreaterThan(1050);

    // 4:3 Beamer slide inside short wide pane fits height without vertical clipping
    const shortPaneScale = computePdfFitScale({
      pageWidth: 362.83,
      pageHeight: 272.13,
      containerWidth: 1000,
      containerHeight: 500,
      fitMode: 'auto',
    });
    expect(shortPaneScale * 272.13).toBeLessThanOrEqual(500 - 26 + 0.01);

    // A4 portrait exam paper fits width by default ('auto') and height in 'page' mode
    const a4Auto = computePdfFitScale({
      pageWidth: 595.28,
      pageHeight: 841.89,
      containerWidth: 720,
      containerHeight: 780,
      fitMode: 'auto',
    });
    expect(a4Auto).toBeCloseTo((720 - 26) / 595.28, 3);

    const a4Page = computePdfFitScale({
      pageWidth: 595.28,
      pageHeight: 841.89,
      containerWidth: 720,
      containerHeight: 780,
      fitMode: 'page',
    });
    expect(a4Page).toBeCloseTo((780 - 26) / 841.89, 3);

    // Unmeasured container falls back cleanly
    expect(
      computePdfFitScale({
        pageWidth: 453.54,
        pageHeight: 255.12,
        containerWidth: 0,
        containerHeight: 0,
        fitMode: 'auto',
      })
    ).toBe(1.25);
  });

  it('renders unobstructed PdfSlideViewer page input, fit toggle, and zoom reset controls', () => {
    const onPageChange = vi.fn();
    render(
      <PdfSlideViewer
        assets={[
          {
            id: 'asset-1',
            courseId: 'c1',
            lectureId: null,
            examId: null,
            kind: 'Slides',
            originalFilename: 'handout1.pdf',
            vaultRelPath: 'courses/c1/handout1.pdf',
            mimeType: 'application/pdf',
            byteSize: 1024,
            pageCount: 31,
            sha256: 'deadbeef',
            outline: [],
            textIndexStatus: 'Indexed',
            createdAt: '2026-11-24T00:00:00Z',
          },
        ]}
        activeAssetId="asset-1"
        pageNumber={24}
        onPageChange={onPageChange}
      />
    );

    const pageInput = screen.getByLabelText('Slide page number') as HTMLInputElement;
    expect(pageInput.value).toBe('24');
    expect(pageInput.className).toContain('no-spinner');
    expect(pageInput.className).toContain('w-12');
    expect(screen.getByText('/ 31')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(onPageChange).toHaveBeenCalledWith(25);

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByRole('button', { name: 'Reset zoom to fit' })).toHaveTextContent('125%');

    fireEvent.click(screen.getByRole('button', { name: 'Reset zoom to fit' }));
    expect(screen.getByRole('button', { name: 'Reset zoom to fit' })).toHaveTextContent('100%');

    const fitToggle = screen.getByRole('button', { name: /Fit page to width/i });
    fireEvent.click(fitToggle);
    expect(screen.getByRole('button', { name: /Fit entire page/i })).toBeInTheDocument();
  });

  it('displays live agenda progress pill in SessionTopBar and renders interactive ConceptAgendaDrawer items', () => {
    const onToggleAgenda = vi.fn();
    const onStageChange = vi.fn();
    const onJumpToPage = vi.fn();

    render(
      <>
        <SessionTopBar
          courseCode="2IRR90"
          mode="LectureLearning"
          stage="CoreWork"
          activeFocusSec={320}
          status="Active"
          onTogglePause={vi.fn()}
          onEndSession={vi.fn()}
          onStageChange={onStageChange}
          onToggleAgenda={onToggleAgenda}
          agendaOpen={true}
          agendaCount={2}
          agendaSolidCount={1}
        />
        <ConceptAgendaDrawer
          open={true}
          onToggle={onToggleAgenda}
          onJumpToPage={onJumpToPage}
          concepts={[
            {
              id: 'c1',
              title: 'Alphabets & Words',
              masteryState: 'Solid',
              sourcePageStart: 2,
              sourcePageEnd: 5,
              sourceAssetId: 'asset-handout1',
            },
            {
              id: 'c2',
              title: 'Product Construction for DFAs',
              masteryState: 'Exposed',
              sourcePageStart: 27,
              sourcePageEnd: 30,
              sourceAssetId: 'asset-handout1',
            },
          ]}
        />
      </>
    );

    expect(screen.getByRole('button', { name: /Agenda 1\/2/i })).toBeInTheDocument();
    expect(screen.getByText('1/2 Solid+')).toBeInTheDocument();
    expect(screen.getByText('Alphabets & Words')).toBeInTheDocument();
    expect(screen.getByText('Product Construction for DFAs')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /p\.2-5/i }));
    expect(onJumpToPage).toHaveBeenCalledWith(2, 'asset-handout1');

    fireEvent.change(screen.getByLabelText('Session stage'), {
      target: { value: 'MasteryGate' },
    });
    expect(onStageChange).toHaveBeenCalledWith('MasteryGate');
  });

  it('clamps and persists study text size in useStudyTextSizeStore', () => {
    expect(clampStudyTextScale(Number.NaN)).toBe(DEFAULT_STUDY_TEXT_SCALE);
    expect(clampStudyTextScale(0.2)).toBe(MIN_STUDY_TEXT_SCALE);
    expect(clampStudyTextScale(2.5)).toBe(MAX_STUDY_TEXT_SCALE);

    const store = useStudyTextSizeStore.getState();
    store.reset();
    expect(useStudyTextSizeStore.getState().scale).toBe(1.0);

    store.increase();
    expect(useStudyTextSizeStore.getState().scale).toBe(1.1);
    expect(window.localStorage.getItem(STUDY_TEXT_SCALE_STORAGE_KEY)).toBe('1.1');

    store.decrease();
    store.decrease();
    expect(useStudyTextSizeStore.getState().scale).toBe(0.9);
    expect(window.localStorage.getItem(STUDY_TEXT_SCALE_STORAGE_KEY)).toBe('0.9');

    store.setScale(5);
    expect(useStudyTextSizeStore.getState().scale).toBe(MAX_STUDY_TEXT_SCALE);
    store.increase();
    expect(useStudyTextSizeStore.getState().scale).toBe(MAX_STUDY_TEXT_SCALE);

    store.setScale(0.1);
    expect(useStudyTextSizeStore.getState().scale).toBe(MIN_STUDY_TEXT_SCALE);
    store.decrease();
    expect(useStudyTextSizeStore.getState().scale).toBe(MIN_STUDY_TEXT_SCALE);
  });

  it('renders text size controls in SessionTopBar with boundary disabled states', () => {
    const onDecrease = vi.fn();
    const onIncrease = vi.fn();
    const onReset = vi.fn();

    const { rerender } = render(
      <SessionTopBar
        courseCode="2IT60"
        mode="LectureLearning"
        stage="CoreWork"
        activeFocusSec={60}
        status="Active"
        onTogglePause={vi.fn()}
        onEndSession={vi.fn()}
        textScale={1.0}
        minTextScale={0.8}
        maxTextScale={1.6}
        onDecreaseTextSize={onDecrease}
        onIncreaseTextSize={onIncrease}
        onResetTextSize={onReset}
      />
    );

    const decreaseBtn = screen.getByRole('button', { name: 'Decrease text size' });
    const resetBtn = screen.getByRole('button', { name: 'Reset text size' });
    const increaseBtn = screen.getByRole('button', { name: 'Increase text size' });

    expect(resetBtn).toHaveTextContent('100%');
    expect(decreaseBtn).not.toBeDisabled();
    expect(increaseBtn).not.toBeDisabled();

    fireEvent.click(increaseBtn);
    fireEvent.click(decreaseBtn);
    fireEvent.click(resetBtn);
    expect(onIncrease).toHaveBeenCalledTimes(1);
    expect(onDecrease).toHaveBeenCalledTimes(1);
    expect(onReset).toHaveBeenCalledTimes(1);

    rerender(
      <SessionTopBar
        courseCode="2IT60"
        mode="LectureLearning"
        stage="CoreWork"
        activeFocusSec={60}
        status="Active"
        onTogglePause={vi.fn()}
        onEndSession={vi.fn()}
        textScale={0.8}
        minTextScale={0.8}
        maxTextScale={1.6}
        onDecreaseTextSize={onDecrease}
        onIncreaseTextSize={onIncrease}
        onResetTextSize={onReset}
      />
    );
    expect(screen.getByRole('button', { name: 'Decrease text size' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reset text size' })).toHaveTextContent('80%');

    rerender(
      <SessionTopBar
        courseCode="2IT60"
        mode="LectureLearning"
        stage="CoreWork"
        activeFocusSec={60}
        status="Active"
        onTogglePause={vi.fn()}
        onEndSession={vi.fn()}
        textScale={1.6}
        minTextScale={0.8}
        maxTextScale={1.6}
        onDecreaseTextSize={onDecrease}
        onIncreaseTextSize={onIncrease}
        onResetTextSize={onReset}
      />
    );
    expect(screen.getByRole('button', { name: 'Increase text size' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reset text size' })).toHaveTextContent('160%');
  });

  it('updates StudyDeskPage text scale CSS variable and persists preference via SessionTopBar controls', async () => {
    const fakeSession: HydratedSessionDto = {
      id: 'sess-text-size',
      courseId: 'course-1',
      mode: 'LectureLearning',
      stage: 'CoreWork',
      energyLevel: 'Normal',
      status: 'Active',
      targetDurationMin: 45,
      activeFocusSec: 120,
      idleTimeoutSec: 180,
      startedAt: '2026-11-25T10:00:00.000Z',
      lastActivityAt: '2026-11-25T10:02:00.000Z',
      pausedAt: null,
      endedAt: null,
      acpSessionId: 'acp-text-size',
      linkedLectureIds: [],
      linkedAssignmentId: null,
      linkedExamId: null,
      linkedAttemptId: null,
      activeAssetId: null,
      activePageNumber: null,
      agenda: [],
      turns: [],
      proposals: [],
      summaryMd: '',
      markdownExportPath: null,
    };

    const spies = [
      vi.spyOn(apiClient, 'getSession').mockResolvedValue(fakeSession),
      vi.spyOn(apiClient, 'getCourse').mockResolvedValue({
        id: 'course-1',
        quartileId: 'q-1',
        code: '2IT60',
        name: 'Logic & Set Theory',
        ects: 5,
        archetype: 'MathTheory',
        colorHex: '#4C8BF5',
        targetGrade: 7.5,
        gradingRules: { components: [], passThresholds: [] },
        defaultCodeLanguage: 'python',
        notificationsMuted: false,
        archived: false,
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z',
      }),
      vi.spyOn(apiClient, 'listAssets').mockResolvedValue([]),
      vi.spyOn(apiClient, 'getCourseConcepts').mockResolvedValue({ nodes: [], edges: [] }),
    ];

    class StubWebSocket {
      static OPEN = 1;
      static CONNECTING = 0;
      readyState = 1;
      addEventListener = vi.fn();
      send = vi.fn();
      close = vi.fn();
    }
    vi.stubGlobal('WebSocket', StubWebSocket);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    try {
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/sessions/sess-text-size']}>
            <Routes>
              <Route path="/sessions/:sessionId" element={<StudyDeskPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      );

      const workspace = await screen.findByTestId('study-desk-workspace');
      expect(workspace).toHaveAttribute('data-text-scale', '1.0');
      expect(workspace.style.getPropertyValue('--study-text-scale')).toBe('1');

      fireEvent.click(screen.getByRole('button', { name: 'Increase text size' }));
      fireEvent.click(screen.getByRole('button', { name: 'Increase text size' }));
      expect(workspace).toHaveAttribute('data-text-scale', '1.2');
      expect(workspace.style.getPropertyValue('--study-text-scale')).toBe('1.2');
      expect(screen.getByRole('button', { name: 'Reset text size' })).toHaveTextContent('120%');
      expect(window.localStorage.getItem(STUDY_TEXT_SCALE_STORAGE_KEY)).toBe('1.2');

      fireEvent.click(screen.getByRole('button', { name: 'Decrease text size' }));
      expect(workspace).toHaveAttribute('data-text-scale', '1.1');
      expect(screen.getByRole('button', { name: 'Reset text size' })).toHaveTextContent('110%');

      fireEvent.click(screen.getByRole('button', { name: 'Reset text size' }));
      expect(workspace).toHaveAttribute('data-text-scale', '1.0');
      expect(screen.getByRole('button', { name: 'Reset text size' })).toHaveTextContent('100%');
      expect(window.localStorage.getItem(STUDY_TEXT_SCALE_STORAGE_KEY)).toBe('1.0');
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it('requires confirmation before manually ending a session and offers pausing instead', async () => {
    const baseSession: HydratedSessionDto = {
      id: 'sess-end-confirm',
      courseId: 'course-1',
      mode: 'LectureLearning',
      stage: 'CoreWork',
      energyLevel: 'Normal',
      status: 'Active',
      targetDurationMin: 45,
      activeFocusSec: 240,
      idleTimeoutSec: 180,
      startedAt: '2026-11-25T10:00:00.000Z',
      lastActivityAt: '2026-11-25T10:04:00.000Z',
      pausedAt: null,
      endedAt: null,
      acpSessionId: 'acp-end-confirm',
      linkedLectureIds: [],
      linkedAssignmentId: null,
      linkedExamId: null,
      linkedAttemptId: null,
      activeAssetId: null,
      activePageNumber: null,
      agenda: [],
      turns: [],
      proposals: [],
      summaryMd: '',
      markdownExportPath: null,
    };

    const pausedSession: HydratedSessionDto = {
      ...baseSession,
      status: 'Paused',
      pausedAt: '2026-11-25T10:04:05.000Z',
    };

    const completedSession: HydratedSessionDto = {
      ...baseSession,
      status: 'Completed',
      stage: 'WrapUp',
      endedAt: '2026-11-25T10:05:00.000Z',
      summaryMd: '## Session Wrap-Up (2IT60 — Logic & Set Theory)',
    };

    const pauseSpy = vi.spyOn(apiClient, 'pauseSession').mockResolvedValue(pausedSession);
    const resumeSpy = vi.spyOn(apiClient, 'resumeSession').mockResolvedValue(baseSession);
    const endSpy = vi.spyOn(apiClient, 'endSession').mockResolvedValue(completedSession);
    const spies = [
      vi.spyOn(apiClient, 'getSession').mockResolvedValue(baseSession),
      vi.spyOn(apiClient, 'getCourse').mockResolvedValue({
        id: 'course-1',
        quartileId: 'q-1',
        code: '2IT60',
        name: 'Logic & Set Theory',
        ects: 5,
        archetype: 'MathTheory',
        colorHex: '#4C8BF5',
        targetGrade: 7.5,
        gradingRules: { components: [], passThresholds: [] },
        defaultCodeLanguage: 'python',
        notificationsMuted: false,
        archived: false,
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z',
      }),
      vi.spyOn(apiClient, 'listAssets').mockResolvedValue([]),
      vi.spyOn(apiClient, 'getCourseConcepts').mockResolvedValue({ nodes: [], edges: [] }),
      pauseSpy,
      resumeSpy,
      endSpy,
    ];

    class StubWebSocket {
      static OPEN = 1;
      static CONNECTING = 0;
      readyState = 1;
      addEventListener = vi.fn();
      send = vi.fn();
      close = vi.fn();
    }
    vi.stubGlobal('WebSocket', StubWebSocket);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    try {
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/sessions/sess-end-confirm']}>
            <Routes>
              <Route path="/sessions/:sessionId" element={<StudyDeskPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      );

      await screen.findByTestId('study-desk-workspace');

      // 1. Clicking End & Wrap Up opens warning dialog without immediately ending the session
      fireEvent.click(screen.getByRole('button', { name: 'End & Wrap Up' }));
      const dialog = screen.getByRole('dialog', { name: /End & Wrap Up Session\?/i });
      expect(dialog).toBeInTheDocument();
      expect(
        within(dialog).getByText(/This session cannot be continued once wrapped up\./i)
      ).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: /Pause Instead/i })).toBeInTheDocument();
      expect(endSpy).not.toHaveBeenCalled();

      // 2. Canceling dismisses the dialog without pausing or ending
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog', { name: /End & Wrap Up Session\?/i })).not.toBeInTheDocument();
      expect(pauseSpy).not.toHaveBeenCalled();
      expect(endSpy).not.toHaveBeenCalled();

      // 3. Choosing Pause Instead pauses the active session and closes the dialog
      fireEvent.click(screen.getByRole('button', { name: 'End & Wrap Up' }));
      const pauseDialog = screen.getByRole('dialog', { name: /End & Wrap Up Session\?/i });
      fireEvent.click(within(pauseDialog).getByRole('button', { name: /Pause Instead/i }));

      await waitFor(() => {
        expect(pauseSpy).toHaveBeenCalledWith('sess-end-confirm');
      });
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: /End & Wrap Up Session\?/i })).not.toBeInTheDocument();
      });
      expect(endSpy).not.toHaveBeenCalled();

      // 4. When already paused, dialog offers Keep Paused without resuming or calling pause again
      fireEvent.click(screen.getByRole('button', { name: 'End & Wrap Up' }));
      const pausedDialog = screen.getByRole('dialog', { name: /End & Wrap Up Session\?/i });
      fireEvent.click(within(pausedDialog).getByRole('button', { name: /Keep Paused/i }));
      expect(screen.queryByRole('dialog', { name: /End & Wrap Up Session\?/i })).not.toBeInTheDocument();
      expect(pauseSpy).toHaveBeenCalledTimes(1);
      expect(resumeSpy).not.toHaveBeenCalled();
      expect(endSpy).not.toHaveBeenCalled();

      // 5. Confirming End & Wrap Up finalizes the session
      fireEvent.click(screen.getByRole('button', { name: 'End & Wrap Up' }));
      const confirmDialog = screen.getByRole('dialog', { name: /End & Wrap Up Session\?/i });
      fireEvent.click(within(confirmDialog).getByRole('button', { name: /Confirm End & Wrap Up/i }));

      await waitFor(() => {
        expect(endSpy).toHaveBeenCalledWith(
          'sess-end-confirm',
          expect.objectContaining({ completedConceptIds: [] })
        );
      });
      expect(await screen.findByText('Session Wrap-Up Completed')).toBeInTheDocument();
      expect(screen.queryByRole('dialog', { name: /End & Wrap Up Session\?/i })).not.toBeInTheDocument();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
