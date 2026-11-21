import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProvenanceBadge } from '../src/components/exam/ProvenanceBadge.js';
import { TimedExamBanner } from '../src/components/exam/TimedExamBanner.js';
import { PostMortemPanel } from '../src/components/exam/PostMortemPanel.js';
import { ExamsPage } from '../src/pages/ExamsPage.js';
import { ExamDetailPage } from '../src/pages/ExamDetailPage.js';
import { StudyDeskPage } from '../src/pages/StudyDeskPage.js';
import { apiClient } from '../src/lib/api-client.js';

// Mock WebSocket for StudyDeskPage tests
class MockWebSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  readyState = MockWebSocket.OPEN;
  private listeners = new Map<string, Array<(ev: unknown) => void>>();

  constructor(public url: string) {
    setTimeout(() => {
      this.emit('open', {});
    }, 0);
  }

  addEventListener(type: string, cb: (ev: unknown) => void) {
    const arr = this.listeners.get(type) ?? [];
    arr.push(cb);
    this.listeners.set(type, arr);
  }

  send = vi.fn();
  close = vi.fn();

  emit(type: string, ev: unknown) {
    for (const cb of this.listeners.get(type) ?? []) {
      cb(ev);
    }
  }
}

const origWebSocket = globalThis.WebSocket;

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
}

beforeEach(() => {
  vi.stubGlobal('WebSocket', MockWebSocket);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.stubGlobal('WebSocket', origWebSocket);
});

describe('ProvenanceBadge', () => {
  it('renders unmistakable Past Exam badge with source filename and data-provenance', () => {
    render(
      <ProvenanceBadge
        provenance="PastExam"
        sourceFilename="2IT60-Midterm-2025.pdf"
      />
    );
    const badge = screen.getByText(/Past Exam \(Source: 2IT60-Midterm-2025\.pdf\)/i);
    expect(badge).toBeInTheDocument();
    expect(badge.closest('[data-provenance]')).toHaveAttribute('data-provenance', 'PastExam');
    expect(screen.queryByText(/Synthetic Practice/i)).not.toBeInTheDocument();
  });

  it('renders unmistakable Synthetic Practice badge grounded in lectures and data-provenance', () => {
    render(
      <ProvenanceBadge
        provenance="Synthetic"
        sourceLectures={[
          { weekNumber: 1, title: 'Propositional Logic' },
          { weekNumber: 2, title: 'Natural Deduction' },
        ]}
      />
    );
    const badge = screen.getByText(/Synthetic Practice \(Grounded in Lectures.*W1 Propositional Logic/i);
    expect(badge).toBeInTheDocument();
    expect(badge.closest('[data-provenance]')).toHaveAttribute('data-provenance', 'Synthetic');
    expect(screen.queryByText(/Past Exam/i)).not.toBeInTheDocument();
  });
});

describe('TimedExamBanner', () => {
  const baseExam = {
    id: 'ex-1',
    title: '2IT60 Midterm Exam',
    allowedAids: 'ClosedBook' as const,
    durationMinutes: 60,
    passThreshold: 5.0,
  };

  const baseAttempt = {
    id: 'att-1',
    examId: 'ex-1',
    sessionId: 'sess-1',
    provenance: 'Synthetic' as const,
    sourceAssetId: null,
    syntheticPaperId: 'syn-1',
    mode: 'TimedSimulation' as const,
    status: 'InProgress' as const,
    startedAt: new Date().toISOString(),
    submittedAt: null,
    durationLimitSec: 120,
    timeSpentSec: 0,
    answers: {},
    scoreObtained: null,
    scoreMax: null,
    gradedItems: [],
    errorTags: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  it('displays live countdown, ClosedBook proctor lock notice, and submits on button click', () => {
    vi.useFakeTimers();
    const now = new Date('2026-11-21T10:00:00.000Z');
    vi.setSystemTime(now);
    const onSubmit = vi.fn();

    const { unmount } = render(
      <TimedExamBanner
        exam={baseExam}
        attempt={{ ...baseAttempt, startedAt: now.toISOString(), durationLimitSec: 125 }}
        sourceSummary="2IT60 Midterm Blueprint"
        onSubmitExam={onSubmit}
      />
    );

    expect(screen.getByTestId('timed-exam-countdown')).toHaveTextContent('02:05');
    expect(screen.getByText(/Closed Book — Slides & hints locked until submission/i)).toBeInTheDocument();
    expect(screen.getByText(/Synthetic Practice/i)).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId('timed-exam-countdown')).toHaveTextContent('02:00');

    fireEvent.click(screen.getByRole('button', { name: /Submit Exam & Unlock Grading/i }));
    expect(onSubmit).toHaveBeenCalledTimes(1);

    // Ensure unmount clears interval cleanly
    unmount();
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
  });

  it('auto-submits when countdown reaches 00:00', () => {
    vi.useFakeTimers();
    const now = new Date('2026-11-21T10:00:00.000Z');
    vi.setSystemTime(now);
    const onSubmit = vi.fn();

    render(
      <TimedExamBanner
        exam={baseExam}
        attempt={{ ...baseAttempt, startedAt: now.toISOString(), durationLimitSec: 3 }}
        onSubmitExam={onSubmit}
      />
    );

    act(() => {
      vi.advanceTimersByTime(3000);
    });

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('timed-exam-countdown')).toHaveTextContent('00:00');
  });

  it('renders unlocked post-submit banner when attempt is Submitted or Graded', () => {
    const onOpenPostMortem = vi.fn();
    render(
      <MemoryRouter>
        <TimedExamBanner
          exam={baseExam}
          attempt={{
            ...baseAttempt,
            status: 'Graded',
            submittedAt: new Date().toISOString(),
            timeSpentSec: 185,
            scoreObtained: 72,
            scoreMax: 100,
          }}
          onSubmitExam={vi.fn()}
          onOpenPostMortem={onOpenPostMortem}
        />
      </MemoryRouter>
    );

    expect(screen.getByText(/Exam Submitted — Grading & Error Post-Mortem Unlocked/i)).toBeInTheDocument();
    expect(screen.getByText(/72 \/ 100/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Post-Mortem/i }));
    expect(onOpenPostMortem).toHaveBeenCalledTimes(1);
  });
});

describe('PostMortemPanel', () => {
  const concepts = [
    {
      id: 'c-ind',
      courseId: 'course-1',
      lectureId: 'lec-1',
      title: 'Structural Induction',
      summary: 'Induction on recursive trees',
      masteryState: 'Solid' as const,
      reviewIntervalDays: 7,
      examYieldWeight: 2.0,
      sortOrder: 0,
    },
  ];

  const submittedAttempt = {
    id: 'att-sub',
    examId: 'ex-1',
    sessionId: 'sess-1',
    provenance: 'Synthetic' as const,
    sourceAssetId: null,
    syntheticPaperId: 'syn-1',
    mode: 'TimedSimulation' as const,
    status: 'Submitted' as const,
    startedAt: '2026-11-21T10:00:00.000Z',
    submittedAt: '2026-11-21T10:30:00.000Z',
    durationLimitSec: 3600,
    timeSpentSec: 1800,
    answers: {},
    scoreObtained: null,
    scoreMax: null,
    gradedItems: [],
    errorTags: [],
    createdAt: '2026-11-21T10:00:00.000Z',
    updatedAt: '2026-11-21T10:30:00.000Z',
  };

  it('submits structured Error Post-Mortem with ConceptGap tag and shows downgraded concept', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();

    vi.spyOn(apiClient, 'recordExamPostmortem').mockResolvedValue({
      attempt: {
        ...submittedAttempt,
        status: 'Graded',
        scoreObtained: 12,
        scoreMax: 20,
        gradedItems: [
          { questionRef: 'Q1', pointsAwarded: 12, pointsPossible: 20, feedbackMd: 'Missing inductive hypothesis' },
        ],
        errorTags: [
          {
            questionRef: 'Q1',
            conceptId: 'c-ind',
            rootCause: 'ConceptGap',
            note: 'Forgot base case for empty tree',
          },
        ],
      },
      downgradedConcepts: [{ ...concepts[0], masteryState: 'Shaky' }],
      catchUpItems: [],
    });

    render(
      <MemoryRouter>
        <PostMortemPanel
          attempt={submittedAttempt}
          courseId="course-1"
          concepts={concepts}
          syntheticPaper={{
            id: 'syn-1',
            examId: 'ex-1',
            title: 'Midterm Synthetic Mock',
            provenance: 'Synthetic',
            sourceLectureIds: ['lec-1'],
            difficulty: 'Standard',
            durationMinutes: 60,
            paper: {
              questions: [
                {
                  ref: 'Q1',
                  prompt_md: 'Prove structural induction.',
                  points: 20,
                  format: 'FormalProof',
                  concept_ids: ['c-ind'],
                  source_citations: ['Lecture 1 p.1'],
                  rubric_md: '- 20 pts',
                },
              ],
            },
            createdAt: '2026-11-21T09:00:00.000Z',
          }}
          onSaved={onSaved}
        />
      </MemoryRouter>
    );

    expect(screen.getByText(/Downgrades linked concept to Shaky/i)).toBeInTheDocument();

    const conceptSelect = screen.getByLabelText(/Linked concept/i);
    await user.selectOptions(conceptSelect, 'c-ind');

    const noteInput = screen.getByLabelText(/What happened/i);
    await user.type(noteInput, 'Forgot base case for empty tree');

    await user.click(screen.getByRole('button', { name: /Save Error Post-Mortem/i }));

    await waitFor(() => {
      expect(apiClient.recordExamPostmortem).toHaveBeenCalledWith(
        'att-sub',
        expect.objectContaining({
          errorTags: expect.arrayContaining([
            expect.objectContaining({
              rootCause: 'ConceptGap',
              conceptId: 'c-ind',
              note: 'Forgot base case for empty tree',
            }),
          ]),
        })
      );
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('renders graded breakdown and root-cause chips when status is Graded', () => {
    render(
      <MemoryRouter>
        <PostMortemPanel
          attempt={{
            ...submittedAttempt,
            status: 'Graded',
            scoreObtained: 65,
            scoreMax: 100,
            gradedItems: [
              { questionRef: 'Q1', pointsAwarded: 15, pointsPossible: 25, feedbackMd: 'Incomplete proof' },
            ],
            errorTags: [
              {
                questionRef: 'Q1',
                conceptId: 'c-ind',
                rootCause: 'ConceptGap',
                note: 'Missed base case',
              },
              {
                questionRef: 'Q2',
                rootCause: 'TimePressure',
                note: 'Ran out of time on last sub-question',
              },
            ],
          }}
          courseId="course-1"
          concepts={[{ ...concepts[0], masteryState: 'Shaky' }]}
        />
      </MemoryRouter>
    );

    expect(screen.getByText(/65 \/ 100/)).toBeInTheDocument();
    expect(screen.getByText(/65%/)).toBeInTheDocument();
    expect(screen.getByText('ConceptGap')).toBeInTheDocument();
    expect(screen.getByText('TimePressure')).toBeInTheDocument();
    expect(screen.getAllByText(/Structural Induction/).length).toBeGreaterThanOrEqual(1);
    // Verify camelCase gradedItem fields (as written by both REST and MCP record_exam_postmortem) render cleanly
    expect(screen.getByText(/15 \/ 25 pts/)).toBeInTheDocument();
    expect(screen.getByText(/Incomplete proof/)).toBeInTheDocument();
  });

  it('resets savedSummary and errorTagRows cleanly when switching to a different attempt.id', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'recordExamPostmortem').mockResolvedValue({
      attempt: {
        ...submittedAttempt,
        status: 'Graded',
        scoreObtained: 18,
        scoreMax: 20,
        gradedItems: [
          { questionRef: 'Q1', pointsAwarded: 18, pointsPossible: 20, feedbackMd: 'Solid.' },
        ],
        errorTags: [],
      },
      downgradedConcepts: [],
      catchUpItems: [],
    });

    const { rerender } = render(
      <MemoryRouter>
        <PostMortemPanel
          attempt={submittedAttempt}
          courseId="course-1"
          concepts={concepts}
        />
      </MemoryRouter>
    );

    await user.type(screen.getByLabelText(/What happened/i), 'Attempt 1 mistake note');
    await user.click(screen.getByRole('button', { name: /Save Error Post-Mortem/i }));
    expect(await screen.findByText(/18 \/ 20 \(90%\)/)).toBeInTheDocument();

    // Switching to a brand-new Submitted attempt must clear savedSummary and show fresh empty form
    rerender(
      <MemoryRouter>
        <PostMortemPanel
          attempt={{ ...submittedAttempt, id: 'att-sub-2', status: 'Submitted' }}
          courseId="course-1"
          concepts={concepts}
        />
      </MemoryRouter>
    );

    expect(screen.getByRole('button', { name: /Save Error Post-Mortem/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/What happened/i)).toHaveValue('');
  });
});

describe('ExamsPage', () => {
  it('renders exam summary cards with Ramp-Up pill, readiness bar, and creates new exam with smart lead days', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'listCourses').mockResolvedValue([
      {
        id: 'course-1',
        quartileId: 'q-1',
        code: '2IT60',
        name: 'Logic & Set Theory',
        ects: 5,
        archetype: 'MathTheory',
        colorHex: '#818CF8',
        targetGrade: 8,
        gradingRules: { components: [], passThresholds: [] },
        defaultCodeLanguage: 'python',
        notificationsMuted: false,
        archived: false,
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z',
      },
    ]);

    vi.spyOn(apiClient, 'listExams').mockResolvedValue([
      {
        id: 'ex-1',
        courseId: 'course-1',
        courseCode: '2IT60',
        courseName: 'Logic & Set Theory',
        courseArchetype: 'MathTheory',
        kind: 'Midterm',
        title: 'Midterm Logic',
        examAt: '2026-11-26T09:00:00.000Z',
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
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z',
        daysRemaining: 5,
        rampUpActive: true,
        readiness: {
          overallReadinessPct: 68,
          weightedMasteryPct: 68,
          practiceAccuracyPct: null,
          passRiskLevel: 'Medium',
          passRiskReason: 'One shaky concept left.',
          weakConceptCount: 1,
          estimatedHoursTo85: 2.5,
          summaryText: '68% ready — focus on Natural Deduction.',
        },
        attemptCount: 1,
        syntheticPaperCount: 2,
        questionMappingCount: 3,
      },
    ]);

    const createExamSpy = vi.spyOn(apiClient, 'createExam').mockResolvedValue({
      id: 'ex-2',
      courseId: 'course-1',
      kind: 'Final',
      title: 'Final Logic Exam',
      examAt: '2026-12-20T09:00:00.000Z',
      durationMinutes: 180,
      allowedAids: 'ClosedBook',
      formatTags: [],
      passThreshold: 5.0,
      rampUpLeadDays: 14,
      formulaSheetAssetId: null,
      blueprint: { sections: [], pointTotal: 100, notes: '' },
      status: 'Upcoming',
      recordedGrade: null,
      externalUid: null,
      manualOverride: false,
      createdAt: '2026-11-21T00:00:00.000Z',
      updatedAt: '2026-11-21T00:00:00.000Z',
    });

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter>
          <ExamsPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText('Midterm Logic')).toBeInTheDocument();
    expect(screen.getByText(/Ramp-Up Track Active/i)).toBeInTheDocument();
    expect(screen.getByText('68%')).toBeInTheDocument();
    expect(screen.getByText(/Min 5\.0/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open Exam Hub/i })).toHaveAttribute('href', '/exams/ex-1');

    await user.click(screen.getByRole('button', { name: /Add Exam/i }));
    const kindSelect = screen.getByLabelText(/Exam Kind/i);
    await user.selectOptions(kindSelect, 'Midterm');
    expect(screen.getByLabelText(/Ramp-Up Lead Days/i)).toHaveValue(7);
    await user.selectOptions(kindSelect, 'Final');
    expect(screen.getByLabelText(/Ramp-Up Lead Days/i)).toHaveValue(14);

    await user.type(screen.getByLabelText(/Exam Title/i), 'Final Logic Exam');
    await user.click(screen.getByRole('button', { name: /Create Exam/i }));

    await waitFor(() => {
      expect(createExamSpy).toHaveBeenCalledWith(
        'course-1',
        expect.objectContaining({
          kind: 'Final',
          title: 'Final Logic Exam',
          rampUpLeadDays: 14,
        })
      );
    });
  });
});

describe('ExamDetailPage', () => {
  it('renders Past Exam & Synthetic provenance badges, generates Synthetic Mock, and starts Timed Simulation', async () => {
    const user = userEvent.setup();
    const blueprint = {
      exam: {
        id: 'ex-1',
        courseId: 'course-1',
        kind: 'Midterm' as const,
        title: '2IT60 Midterm',
        examAt: '2026-11-26T09:00:00.000Z',
        durationMinutes: 90,
        allowedAids: 'ClosedBook' as const,
        formatTags: ['FormalProof' as const],
        passThreshold: 5.0,
        rampUpLeadDays: 7,
        formulaSheetAssetId: null,
        blueprint: { sections: [], pointTotal: 100, notes: '' },
        status: 'InRampUp' as const,
        recordedGrade: null,
        externalUid: null,
        manualOverride: false,
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z',
      },
      course: {
        id: 'course-1',
        code: '2IT60',
        name: 'Logic & Set Theory',
        archetype: 'MathTheory' as const,
        targetGrade: 8,
      },
      coveredLectures: [
        {
          id: 'lec-1',
          courseId: 'course-1',
          weekNumber: 1,
          scheduledAt: null,
          title: 'Propositional Logic',
          status: 'Studied' as const,
          slideStartPage: null,
          slideEndPage: null,
          notes: '',
          externalUid: null,
          manualOverride: false,
          createdAt: '2026-11-01T00:00:00.000Z',
          updatedAt: '2026-11-01T00:00:00.000Z',
        },
      ],
      coveredConcepts: [
        {
          id: 'c-1',
          courseId: 'course-1',
          lectureId: 'lec-1',
          title: 'Natural Deduction',
          summary: 'Rules for implication and negation',
          masteryState: 'Shaky' as const,
          reviewIntervalDays: 1,
          examYieldWeight: 2.5,
          sortOrder: 0,
        },
      ],
      pastExamAssets: [
        {
          id: 'asset-pe-1',
          courseId: 'course-1',
          lectureId: null,
          examId: 'ex-1',
          kind: 'PastExam' as const,
          originalFilename: '2IT60-Midterm-2025.pdf',
          vaultRelPath: 'vault/2IT60-Midterm-2025.pdf',
          mimeType: 'application/pdf',
          byteSize: 1024,
          pageCount: 4,
          sha256: 'abc',
          outline: [],
          textIndexStatus: 'Indexed' as const,
          createdAt: '2026-11-01T00:00:00.000Z',
        },
      ],
      formulaSheetAsset: null,
      questionMappings: [],
      topicFrequency: [],
      priorityDrillQueue: [
        {
          conceptId: 'c-1',
          title: 'Natural Deduction',
          masteryState: 'Shaky' as const,
          examYieldWeight: 2.5,
          mappedPoints: 25,
          mappedQuestionCount: 2,
          priorityScore: 475,
          priorityReason: 'Shaky mastery on high-yield topic.',
          recommendedAction: 'Run targeted coached drill',
        },
      ],
      syntheticPapers: [
        {
          id: 'syn-1',
          examId: 'ex-1',
          title: '2IT60 Midterm — Synthetic Mock (Standard)',
          provenance: 'Synthetic' as const,
          sourceLectureIds: ['lec-1'],
          sourceLectures: [{ id: 'lec-1', weekNumber: 1, title: 'Propositional Logic' }],
          provenanceLabel: 'Synthetic Practice (Grounded in Lectures: W1 Propositional Logic)',
          difficulty: 'Standard' as const,
          durationMinutes: 90,
          paper: {
            questions: [
              {
                ref: 'Q1',
                prompt_md: 'Prove $(P \\to Q) \\lor (Q \\to P)$.',
                points: 25,
                format: 'FormalProof',
                concept_ids: ['c-1'],
                source_citations: ['Lecture (Week 1): Propositional Logic'],
                rubric_md: '- 25 pts',
              },
            ],
          },
          createdAt: '2026-11-20T00:00:00.000Z',
        },
      ],
      attempts: [],
      daysRemaining: 5,
      readiness: {
        overallReadinessPct: 45,
        weightedMasteryPct: 45,
        practiceAccuracyPct: null,
        passRiskLevel: 'High' as const,
        passRiskReason: 'High-yield concept is Shaky.',
        weakConceptCount: 1,
        estimatedHoursTo85: 4,
        summaryText: '45% ready.',
      },
    };

    vi.spyOn(apiClient, 'getExamBlueprint').mockResolvedValue(blueprint);
    vi.spyOn(apiClient, 'getCourseConcepts').mockResolvedValue({
      nodes: blueprint.coveredConcepts,
      edges: [],
    });
    const genSpy = vi.spyOn(apiClient, 'generateSyntheticExam').mockResolvedValue(
      blueprint.syntheticPapers[0]
    );
    const startSpy = vi.spyOn(apiClient, 'startExamAttempt').mockResolvedValue({
      attempt: {
        id: 'att-new',
        examId: 'ex-1',
        sessionId: 'sess-timed-1',
        provenance: 'Synthetic',
        sourceAssetId: null,
        syntheticPaperId: 'syn-1',
        mode: 'TimedSimulation',
        status: 'InProgress',
        startedAt: '2026-11-21T10:00:00.000Z',
        submittedAt: null,
        durationLimitSec: 5400,
        timeSpentSec: 0,
        answers: {},
        scoreObtained: null,
        scoreMax: null,
        gradedItems: [],
        errorTags: [],
        createdAt: '2026-11-21T10:00:00.000Z',
        updatedAt: '2026-11-21T10:00:00.000Z',
      },
      session: {
        id: 'sess-timed-1',
        courseId: 'course-1',
        mode: 'ExamPrepTimedSimulation',
        stage: 'CoreWork',
        energyLevel: 'Normal',
        status: 'Active',
        targetDurationMin: 90,
        activeFocusSec: 0,
        startedAt: '2026-11-21T10:00:00.000Z',
        linkedLectureIds: [],
        linkedExamId: 'ex-1',
        linkedAttemptId: 'att-new',
        agenda: [],
        turns: [],
        proposals: [],
        summaryMd: '',
      },
    });

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/exams/ex-1']}>
          <Routes>
            <Route path="/exams/:examId" element={<ExamDetailPage />} />
            <Route path="/sessions/:sessionId" element={<div>Session Route Loaded</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText('2IT60 Midterm')).toBeInTheDocument();
    expect(screen.getByText(/Past Exam \(Source: 2IT60-Midterm-2025\.pdf\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Synthetic Practice \(Grounded in Lectures.*W1 Propositional Logic/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Generate Synthetic Mock/i }));
    await waitFor(() => {
      expect(genSpy).toHaveBeenCalledWith('ex-1', expect.any(Object));
    });

    const timedButtons = screen.getAllByRole('button', { name: /Start Timed Simulation/i });
    // Second timed button belongs to the Synthetic paper (first is Past Exam)
    await user.click(timedButtons[timedButtons.length - 1]!);

    await waitFor(() => {
      expect(startSpy).toHaveBeenCalledWith(
        'ex-1',
        expect.objectContaining({
          provenance: 'Synthetic',
          mode: 'TimedSimulation',
          syntheticPaperId: 'syn-1',
          launchSession: true,
        })
      );
    });
    expect(await screen.findByText('Session Route Loaded')).toBeInTheDocument();
  });
});

describe('StudyDeskPage ClosedBook proctor lock & post-submit unlock', () => {
  it('locks PDF Slides during ClosedBook TimedSimulation and unlocks + reveals PostMortemPanel on submit', async () => {
    const user = userEvent.setup();
    const baseSession = {
      id: 'sess-exam-1',
      courseId: 'course-1',
      mode: 'ExamPrepTimedSimulation' as const,
      stage: 'CoreWork' as const,
      energyLevel: 'Normal' as const,
      status: 'Active' as const,
      targetDurationMin: 90,
      activeFocusSec: 0,
      startedAt: '2026-11-21T10:00:00.000Z',
      linkedLectureIds: [],
      linkedExamId: 'ex-1',
      linkedAttemptId: 'att-1',
      activeAssetId: null,
      activePageNumber: null,
      agenda: [],
      turns: [],
      proposals: [],
      summaryMd: '',
    };

    const inProgressAttempt = {
      id: 'att-1',
      examId: 'ex-1',
      sessionId: 'sess-exam-1',
      provenance: 'Synthetic' as const,
      sourceAssetId: null,
      syntheticPaperId: 'syn-1',
      mode: 'TimedSimulation' as const,
      status: 'InProgress' as const,
      startedAt: new Date().toISOString(),
      submittedAt: null,
      durationLimitSec: 3600,
      timeSpentSec: 0,
      answers: {},
      scoreObtained: null,
      scoreMax: null,
      gradedItems: [],
      errorTags: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const exam = {
      id: 'ex-1',
      courseId: 'course-1',
      kind: 'Midterm' as const,
      title: '2IT60 ClosedBook Midterm',
      examAt: '2026-11-26T09:00:00.000Z',
      durationMinutes: 90,
      allowedAids: 'ClosedBook' as const,
      formatTags: ['FormalProof' as const],
      passThreshold: 5.0,
      rampUpLeadDays: 7,
      formulaSheetAssetId: null,
      blueprint: { sections: [], pointTotal: 100, notes: '' },
      status: 'InRampUp' as const,
      recordedGrade: null,
      externalUid: null,
      manualOverride: false,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    };

    vi.spyOn(apiClient, 'getSession').mockResolvedValue(baseSession);
    vi.spyOn(apiClient, 'getCourse').mockResolvedValue({
      id: 'course-1',
      quartileId: 'q-1',
      code: '2IT60',
      name: 'Logic & Set Theory',
      ects: 5,
      archetype: 'MathTheory',
      colorHex: '#818CF8',
      targetGrade: 8,
      gradingRules: { components: [], passThresholds: [] },
      defaultCodeLanguage: 'python',
      notificationsMuted: false,
      archived: false,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    });
    vi.spyOn(apiClient, 'listAssets').mockResolvedValue([
      {
        id: 'asset-slides-1',
        courseId: 'course-1',
        lectureId: 'lec-1',
        examId: null,
        kind: 'Slides',
        originalFilename: 'secret-lecture-slides.pdf',
        vaultRelPath: 'vault/secret-lecture-slides.pdf',
        mimeType: 'application/pdf',
        byteSize: 2048,
        pageCount: 10,
        sha256: 'def',
        outline: [],
        textIndexStatus: 'Indexed',
        createdAt: '2026-11-01T00:00:00.000Z',
      },
    ]);
    vi.spyOn(apiClient, 'getCourseConcepts').mockResolvedValue({
      nodes: [
        {
          id: 'c-1',
          courseId: 'course-1',
          lectureId: 'lec-1',
          title: 'Structural Induction',
          summary: '',
          masteryState: 'Solid',
          reviewIntervalDays: 7,
          examYieldWeight: 2,
          sortOrder: 0,
        },
      ],
      edges: [],
    });
    vi.spyOn(apiClient, 'getExamAttempt').mockResolvedValue({
      attempt: inProgressAttempt,
      exam,
      syntheticPaper: {
        id: 'syn-1',
        examId: 'ex-1',
        title: 'Synthetic Midterm Mock',
        provenance: 'Synthetic',
        sourceLectureIds: ['lec-1'],
        difficulty: 'Standard',
        durationMinutes: 90,
        paper: {
          questions: [
            {
              ref: 'Q1',
              prompt_md: 'Prove P -> P.',
              points: 20,
              format: 'FormalProof',
              concept_ids: ['c-1'],
              source_citations: ['Lecture 1 p.1'],
              rubric_md: '- 20 pts',
            },
          ],
        },
        createdAt: '2026-11-20T00:00:00.000Z',
      },
      sourceAsset: null,
    });
    vi.spyOn(apiClient, 'submitExamAttempt').mockResolvedValue({
      attempt: {
        ...inProgressAttempt,
        status: 'Submitted',
        submittedAt: new Date().toISOString(),
        timeSpentSec: 45,
      },
      unlockedGrading: true,
      alreadySubmitted: false,
    });

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/sessions/sess-exam-1']}>
          <Routes>
            <Route path="/sessions/:sessionId" element={<StudyDeskPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    // Pre-submit: ClosedBook lock card is visible immediately (fail-closed) and course slides are NEVER leaked
    expect(await screen.findByTestId('proctor-slides-locked')).toBeInTheDocument();
    expect(screen.getByText(/Slides Locked \(Closed Book\)/i)).toBeInTheDocument();
    expect(screen.queryByText('secret-lecture-slides.pdf')).not.toBeInTheDocument();
    const submitBtn = await screen.findByRole('button', {
      name: /Submit Exam & Unlock Grading/i,
    });
    expect(submitBtn).toBeInTheDocument();

    // Submit exam -> unlocks slides & reveals PostMortemPanel
    await user.click(submitBtn);

    await waitFor(() => {
      expect(screen.queryByTestId('proctor-slides-locked')).not.toBeInTheDocument();
    });
    expect(
      screen.getByText(/Exam Submitted — Grading & Error Post-Mortem Unlocked/i)
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Save Error Post-Mortem/i })).toBeInTheDocument();
  });

  it('shows Past Exam PDF read-only inside Exam Paper tab by default during ClosedBook PastExam TimedSimulation while keeping PDF Slides locked', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'getSession').mockResolvedValue({
      id: 'sess-past-1',
      courseId: 'course-1',
      mode: 'ExamPrepTimedSimulation',
      stage: 'CoreWork',
      energyLevel: 'Normal',
      status: 'Active',
      targetDurationMin: 90,
      activeFocusSec: 0,
      startedAt: '2026-11-21T10:00:00.000Z',
      linkedLectureIds: [],
      linkedExamId: 'ex-1',
      linkedAttemptId: 'att-past-1',
      activeAssetId: null,
      activePageNumber: null,
      agenda: [],
      turns: [],
      proposals: [],
      summaryMd: '',
    });
    vi.spyOn(apiClient, 'getCourse').mockResolvedValue({
      id: 'course-1',
      quartileId: 'q-1',
      code: '2IT60',
      name: 'Logic',
      ects: 5,
      archetype: 'MathTheory',
      colorHex: '#818CF8',
      targetGrade: 8,
      gradingRules: { components: [], passThresholds: [] },
      defaultCodeLanguage: 'python',
      notificationsMuted: false,
      archived: false,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    });
    vi.spyOn(apiClient, 'listAssets').mockResolvedValue([
      {
        id: 'asset-slides-secret',
        courseId: 'course-1',
        lectureId: 'lec-1',
        examId: null,
        kind: 'Slides',
        originalFilename: 'secret-slides.pdf',
        vaultRelPath: 'vault/secret-slides.pdf',
        mimeType: 'application/pdf',
        byteSize: 2048,
        pageCount: 10,
        sha256: 's1',
        outline: [],
        textIndexStatus: 'Indexed',
        createdAt: '2026-11-01T00:00:00.000Z',
      },
    ]);
    vi.spyOn(apiClient, 'getCourseConcepts').mockResolvedValue({ nodes: [], edges: [] });
    vi.spyOn(apiClient, 'getExamAttempt').mockResolvedValue({
      attempt: {
        id: 'att-past-1',
        examId: 'ex-1',
        sessionId: 'sess-past-1',
        provenance: 'PastExam',
        sourceAssetId: 'asset-pe-2025',
        syntheticPaperId: null,
        mode: 'TimedSimulation',
        status: 'InProgress',
        startedAt: new Date().toISOString(),
        submittedAt: null,
        durationLimitSec: 3600,
        timeSpentSec: 0,
        answers: {},
        scoreObtained: null,
        scoreMax: null,
        gradedItems: [],
        errorTags: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      exam: {
        id: 'ex-1',
        courseId: 'course-1',
        kind: 'Midterm',
        title: '2IT60 Past Exam Sim',
        examAt: '2026-11-26T09:00:00.000Z',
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
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z',
      },
      syntheticPaper: null,
      sourceAsset: {
        id: 'asset-pe-2025',
        courseId: 'course-1',
        lectureId: null,
        examId: 'ex-1',
        kind: 'PastExam',
        originalFilename: '2IT60-Midterm-2025.pdf',
        vaultRelPath: 'vault/2IT60-Midterm-2025.pdf',
        mimeType: 'application/pdf',
        byteSize: 4096,
        pageCount: 4,
        sha256: 'pe1',
        outline: [],
        textIndexStatus: 'Indexed',
        createdAt: '2026-11-01T00:00:00.000Z',
      },
    });

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/sessions/sess-past-1']}>
          <Routes>
            <Route path="/sessions/:sessionId" element={<StudyDeskPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    // Defaults to Exam Paper tab showing Past Exam PDF read-only (no Ask/Crop tutor buttons)
    const examPaperTab = await screen.findByRole('tab', { name: /Exam Paper/i });
    await waitFor(() => {
      expect(examPaperTab).toHaveAttribute('aria-selected', 'true');
    });
    expect(screen.getAllByText(/2IT60-Midterm-2025\.pdf/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole('button', { name: /Ask About This Page/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Crop Region/i })).not.toBeInTheDocument();

    // Switching to PDF Slides tab still shows ClosedBook lock and never leaks secret-slides.pdf
    await user.click(screen.getByRole('tab', { name: /PDF Slides/i }));
    expect(screen.getByTestId('proctor-slides-locked')).toBeInTheDocument();
    expect(screen.queryByText('secret-slides.pdf')).not.toBeInTheDocument();
  });

  it('provides UI path to finish & record post-mortem in CoachedWalkthrough mode (StudyDeskPage & ExamDetailPage)', async () => {
    const user = userEvent.setup();
    const coachedAttempt = {
      id: 'att-coached-1',
      examId: 'ex-1',
      sessionId: 'sess-coached-1',
      provenance: 'Synthetic' as const,
      sourceAssetId: null,
      syntheticPaperId: 'syn-1',
      mode: 'CoachedWalkthrough' as const,
      status: 'InProgress' as const,
      startedAt: new Date().toISOString(),
      submittedAt: null,
      durationLimitSec: 3600,
      timeSpentSec: 0,
      answers: {},
      scoreObtained: null,
      scoreMax: null,
      gradedItems: [],
      errorTags: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const exam = {
      id: 'ex-1',
      courseId: 'course-1',
      kind: 'Midterm' as const,
      title: '2IT60 Coached Midterm',
      examAt: '2026-11-26T09:00:00.000Z',
      durationMinutes: 90,
      allowedAids: 'ClosedBook' as const,
      formatTags: ['FormalProof' as const],
      passThreshold: 5.0,
      rampUpLeadDays: 7,
      formulaSheetAssetId: null,
      blueprint: { sections: [], pointTotal: 100, notes: '' },
      status: 'InRampUp' as const,
      recordedGrade: null,
      externalUid: null,
      manualOverride: false,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    };

    vi.spyOn(apiClient, 'getSession').mockResolvedValue({
      id: 'sess-coached-1',
      courseId: 'course-1',
      mode: 'ExamPrepCoached',
      stage: 'CoreWork',
      energyLevel: 'Normal',
      status: 'Active',
      targetDurationMin: 60,
      activeFocusSec: 120,
      startedAt: '2026-11-21T10:00:00.000Z',
      linkedLectureIds: [],
      linkedExamId: 'ex-1',
      linkedAttemptId: 'att-coached-1',
      activeAssetId: null,
      activePageNumber: null,
      agenda: [],
      turns: [],
      proposals: [],
      summaryMd: '',
    });
    vi.spyOn(apiClient, 'getCourse').mockResolvedValue({
      id: 'course-1',
      quartileId: 'q-1',
      code: '2IT60',
      name: 'Logic',
      ects: 5,
      archetype: 'MathTheory',
      colorHex: '#818CF8',
      targetGrade: 8,
      gradingRules: { components: [], passThresholds: [] },
      defaultCodeLanguage: 'python',
      notificationsMuted: false,
      archived: false,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    });
    vi.spyOn(apiClient, 'listAssets').mockResolvedValue([]);
    vi.spyOn(apiClient, 'getCourseConcepts').mockResolvedValue({ nodes: [], edges: [] });
    vi.spyOn(apiClient, 'getExamAttempt').mockResolvedValue({
      attempt: coachedAttempt,
      exam,
      syntheticPaper: {
        id: 'syn-1',
        examId: 'ex-1',
        title: 'Coached Synthetic Mock',
        provenance: 'Synthetic',
        sourceLectureIds: ['lec-1'],
        sourceLectures: [{ id: 'lec-1', weekNumber: 1, title: 'Propositional Logic' }],
        difficulty: 'Standard',
        durationMinutes: 60,
        paper: {
          questions: [
            {
              ref: 'Q1',
              prompt_md: 'Prove P -> P.',
              points: 20,
              concept_ids: [],
              source_citations: ['Lecture 1 p.1'],
              rubric_md: '- 20 pts',
            },
          ],
        },
        createdAt: '2026-11-20T00:00:00.000Z',
      },
      sourceAsset: null,
    });
    const submitSpy = vi.spyOn(apiClient, 'submitExamAttempt').mockResolvedValue({
      attempt: {
        ...coachedAttempt,
        status: 'Submitted',
        submittedAt: new Date().toISOString(),
      },
      unlockedGrading: true,
      alreadySubmitted: false,
    });

    const { unmount } = render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/sessions/sess-coached-1']}>
          <Routes>
            <Route path="/sessions/:sessionId" element={<StudyDeskPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const finishBtn = await screen.findByRole('button', {
      name: /Finish & Record Post-Mortem/i,
    });
    expect(screen.getByTestId('coached-exam-banner')).toBeInTheDocument();
    await user.click(finishBtn);

    await waitFor(() => {
      expect(submitSpy).toHaveBeenCalledWith('att-coached-1', expect.any(Object));
    });
    expect(await screen.findByRole('button', { name: /Save Error Post-Mortem/i })).toBeInTheDocument();
    unmount();

    // Also verify ExamDetailPage allows opening PostMortemPanel directly on an InProgress CoachedWalkthrough attempt
    vi.spyOn(apiClient, 'getExamBlueprint').mockResolvedValue({
      exam,
      course: {
        id: 'course-1',
        code: '2IT60',
        name: 'Logic',
        archetype: 'MathTheory',
        targetGrade: 8,
      },
      coveredLectures: [],
      coveredConcepts: [],
      pastExamAssets: [],
      formulaSheetAsset: null,
      questionMappings: [],
      topicFrequency: [],
      priorityDrillQueue: [],
      syntheticPapers: [],
      attempts: [{ ...coachedAttempt, sourceLabel: 'Synthetic Practice' }],
      daysRemaining: 5,
      readiness: {
        overallReadinessPct: 50,
        weightedMasteryPct: 50,
        practiceAccuracyPct: null,
        passRiskLevel: 'Medium',
        passRiskReason: '',
        weakConceptCount: 0,
        estimatedHoursTo85: 2,
        summaryText: '50% ready.',
      },
    });

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/exams/ex-1']}>
          <Routes>
            <Route path="/exams/:examId" element={<ExamDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const recordPmBtn = await screen.findByRole('button', { name: /Record Post-Mortem/i });
    await user.click(recordPmBtn);
    expect(await screen.findByRole('button', { name: /Save Error Post-Mortem/i })).toBeInTheDocument();
  });
});
