import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { ConceptNodeDto } from '@aristotle/shared';
import { AppShell } from '../src/components/AppShell.js';
import {
  apiClient,
  type Course,
  type EnrichedAhaEntry,
  type LearnerProfile,
  type UpdateLearnerProfileRequest,
} from '../src/lib/api-client.js';
import { AhaJournalPage } from '../src/pages/AhaJournalPage.js';
import { LearnerProfilePage } from '../src/pages/LearnerProfilePage.js';

const COURSES: Course[] = [
  {
    id: 'c-2it60',
    quartileId: 'q-2',
    code: '2IT60',
    name: 'Logic and Set Theory',
    ects: 5,
    archetype: 'MathTheory',
    colorHex: '#6366f1',
    targetGrade: 8,
    gradingRules: { components: [], passThresholds: [] },
    defaultCodeLanguage: 'python',
    notificationsMuted: false,
    archived: false,
    createdAt: '2026-11-09T09:00:00.000Z',
    updatedAt: '2026-11-09T09:00:00.000Z',
  },
  {
    id: 'c-2il50',
    quartileId: 'q-2',
    code: '2IL50',
    name: 'Data Structures',
    ects: 5,
    archetype: 'Hybrid',
    colorHex: '#10b981',
    targetGrade: 7.5,
    gradingRules: { components: [], passThresholds: [] },
    defaultCodeLanguage: 'java',
    notificationsMuted: true,
    archived: false,
    createdAt: '2026-11-09T09:00:00.000Z',
    updatedAt: '2026-11-09T09:00:00.000Z',
  },
];

const CONCEPTS_BY_COURSE: Record<string, ConceptNodeDto[]> = {
  'c-2it60': [
    {
      id: 'con-ind',
      courseId: 'c-2it60',
      lectureId: null,
      title: 'Structural Induction',
      summary: 'Induction on recursive trees',
      sourceAssetId: null,
      sourcePageStart: null,
      sourcePageEnd: null,
      masteryState: 'Solid',
      firstSolidAt: '2026-11-15T10:00:00.000Z',
      lastVerifiedAt: '2026-11-15T10:00:00.000Z',
      nextReviewAt: null,
      reviewIntervalDays: 7,
      fsrsStateJson: null,
      examYieldWeight: 1.4,
      sortOrder: 0,
    },
  ],
  'c-2il50': [
    {
      id: 'con-rb',
      courseId: 'c-2il50',
      lectureId: null,
      title: 'Red-Black Tree Rotation',
      summary: 'O(1) height balancing',
      sourceAssetId: null,
      sourcePageStart: null,
      sourcePageEnd: null,
      masteryState: 'Shaky',
      firstSolidAt: null,
      lastVerifiedAt: null,
      nextReviewAt: null,
      reviewIntervalDays: 0,
      fsrsStateJson: null,
      examYieldWeight: 1.6,
      sortOrder: 0,
    },
  ],
};

const SAMPLE_PROFILE: LearnerProfile = {
  id: 1,
  effectivePatterns: ['Small concrete examples before formal definitions'],
  avoidPatterns: ['Dense proofs without geometric intuition'],
  blindSpots: [
    {
      courseCode: '2IT60',
      domain: 'Induction',
      description: 'Skips verifying base cases on empty structures',
      observedAt: '2026-11-19T14:00:00.000Z',
    },
  ],
  pacingProfile: {
    preferredStepMinutes: 8,
    comfortableSessionMinutes: 45,
    warmupConcepts: 2,
  },
  dailyGoalMin: 15,
  idleTimeoutSec: 300,
  quietHours: {
    enabled: true,
    start: '22:30',
    end: '08:30',
  },
  notificationPrefs: {
    enabled: true,
    deadlineLeadHours: 24,
    inactivityDays: 3,
  },
  updatedAt: '2026-11-20T10:00:00.000Z',
};

const SAMPLE_AHAS: EnrichedAhaEntry[] = [
  {
    id: 'aha-1',
    courseId: 'c-2it60',
    courseCode: '2IT60',
    courseName: 'Logic and Set Theory',
    conceptId: 'con-ind',
    conceptTitle: 'Structural Induction',
    sessionId: null,
    studentInsight: 'Base cases correspond to the leaves of the grammar tree.',
    triggerAnalogy: 'Evaluating an AST bottom-up from literals',
    markdownExportRef: '/data/exports/aha/2IT60-aha-journal.md',
    createdAt: '2026-11-18T11:30:00.000Z',
    updatedAt: '2026-11-18T11:30:00.000Z',
  },
  {
    id: 'aha-2',
    courseId: 'c-2il50',
    courseCode: '2IL50',
    courseName: 'Data Structures',
    conceptId: 'con-rb',
    conceptTitle: 'Red-Black Tree Rotation',
    sessionId: null,
    studentInsight: 'Left rotation preserves BST inorder traversal while lowering right subtree depth.',
    triggerAnalogy: 'Swinging a hanging mobile without swapping bead order',
    markdownExportRef: '/data/exports/aha/2IL50-aha-journal.md',
    createdAt: '2026-11-20T15:15:00.000Z',
    updatedAt: '2026-11-20T15:15:00.000Z',
  },
];

describe('AppShell navigation includes Aha! and Profile (Task 3.2)', () => {
  it('renders Aha! (/aha) and Profile (/profile) links alongside existing nav items', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppShell health={{ ready: true, authState: 'authenticated' }}>
          <div>content</div>
        </AppShell>
      </MemoryRouter>
    );

    const nav = screen.getByRole('navigation', { name: /Main navigation/i });
    expect(within(nav).getByRole('link', { name: /Dashboard/i })).toHaveAttribute('href', '/');
    expect(within(nav).getByRole('link', { name: /Courses/i })).toHaveAttribute('href', '/courses');
    expect(within(nav).getByRole('link', { name: /Exams/i })).toHaveAttribute('href', '/exams');
    expect(within(nav).getByRole('link', { name: /Catch-Up/i })).toHaveAttribute('href', '/catchup');
    expect(within(nav).getByRole('link', { name: /Aha!/i })).toHaveAttribute('href', '/aha');
    expect(within(nav).getByRole('link', { name: /Profile/i })).toHaveAttribute('href', '/profile');
  });
});

describe('LearnerProfilePage (Task 3.2)', () => {
  it('displays effective patterns, avoid patterns, blind spots, and lets student add/edit/delete patterns and blind spots', async () => {
    const user = userEvent.setup();
    const onUpdateProfile = vi.fn().mockResolvedValue(undefined);

    render(
      <LearnerProfilePage
        profile={SAMPLE_PROFILE}
        courses={COURSES}
        onUpdateProfile={onUpdateProfile}
      />
    );

    expect(screen.getByText(/Small concrete examples before formal definitions/i)).toBeInTheDocument();
    expect(screen.getByText(/Dense proofs without geometric intuition/i)).toBeInTheDocument();
    expect(screen.getByText(/Skips verifying base cases on empty structures/i)).toBeInTheDocument();

    // Add a new effective pattern
    const addEffInput = screen.getByLabelText(/New effective explanation pattern/i);
    await user.type(addEffInput, 'Draw invariants as state diagrams');
    await user.click(screen.getByRole('button', { name: /Add Effective Pattern/i }));

    expect(onUpdateProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        effectivePatterns: [
          'Small concrete examples before formal definitions',
          'Draw invariants as state diagrams',
        ],
      })
    );

    // Add a new pattern to avoid
    const addAvoidInput = screen.getByLabelText(/New pattern to avoid/i);
    await user.type(addAvoidInput, 'Skipping straight to final answer');
    await user.click(screen.getByRole('button', { name: /Add Pattern to Avoid/i }));

    expect(onUpdateProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        avoidPatterns: [
          'Dense proofs without geometric intuition',
          'Skipping straight to final answer',
        ],
      })
    );

    // Add a blind spot
    await user.type(screen.getByLabelText(/Blind spot domain/i), 'Memory Safety');
    await user.selectOptions(screen.getByLabelText(/Blind spot course/i), '2IL50');
    await user.type(
      screen.getByLabelText(/Blind spot description/i),
      'Forgets null-child guards during tree rotations'
    );
    await user.click(screen.getByRole('button', { name: /Add Blind Spot/i }));

    const lastBlindSpotCall = onUpdateProfile.mock.calls.at(-1)?.[0];
    expect(lastBlindSpotCall.blindSpots).toHaveLength(2);
    expect(lastBlindSpotCall.blindSpots[1]).toMatchObject({
      courseCode: '2IL50',
      domain: 'Memory Safety',
      description: 'Forgets null-child guards during tree rotations',
    });

    // Inline edit effective pattern & delete avoid pattern
    await user.click(
      screen.getByRole('button', {
        name: /Edit effective pattern: Small concrete examples before formal definitions/i,
      })
    );
    const editEffInput = screen.getByLabelText(/Edit effective pattern 1/i);
    await user.clear(editEffInput);
    await user.type(editEffInput, 'Concrete examples before formal proofs');
    await user.click(screen.getByRole('button', { name: /^Save$/i }));
    expect(onUpdateProfile).toHaveBeenLastCalledWith(
      expect.objectContaining({
        effectivePatterns: [
          'Concrete examples before formal proofs',
          'Draw invariants as state diagrams',
        ],
      })
    );

    await user.click(
      screen.getByRole('button', {
        name: /Delete pattern to avoid: Dense proofs without geometric intuition/i,
      })
    );
    expect(onUpdateProfile).toHaveBeenLastCalledWith(
      expect.objectContaining({
        avoidPatterns: ['Skipping straight to final answer'],
      })
    );
  });

  it('surfaces errors cleanly without swallowing rejected updates', async () => {
    const user = userEvent.setup();
    const onUpdateProfile = vi.fn().mockRejectedValue(new Error('SQLite busy'));

    render(
      <LearnerProfilePage
        profile={SAMPLE_PROFILE}
        courses={COURSES}
        onUpdateProfile={onUpdateProfile}
      />
    );

    await user.click(screen.getByRole('button', { name: /Save Preferences/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/SQLite busy/i);
  });

  it('saves pacing, daily goal, idle timeout, quiet hours, notification prefs, and per-course mute toggles', async () => {
    const user = userEvent.setup();
    const onUpdateProfile = vi.fn().mockResolvedValue(undefined);
    const onToggleCourseMute = vi.fn().mockResolvedValue(undefined);

    render(
      <LearnerProfilePage
        profile={SAMPLE_PROFILE}
        courses={COURSES}
        onUpdateProfile={onUpdateProfile}
        onToggleCourseMute={onToggleCourseMute}
      />
    );

    const dailyGoalInput = screen.getByLabelText(/Daily goal \(minutes\)/i);
    await user.clear(dailyGoalInput);
    await user.type(dailyGoalInput, '30');

    const stepInput = screen.getByLabelText(/Preferred step \(minutes\)/i);
    await user.clear(stepInput);
    await user.type(stepInput, '12');

    await user.click(screen.getByRole('button', { name: /Save Preferences/i }));

    expect(onUpdateProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        dailyGoalMin: 30,
        pacingProfile: expect.objectContaining({
          preferredStepMinutes: 12,
          comfortableSessionMinutes: 45,
          warmupConcepts: 2,
        }),
      })
    );

    // Toggle per-course notification mute for 2IT60
    const muteToggle = screen.getByRole('checkbox', { name: /Mute notifications for 2IT60/i });
    await user.click(muteToggle);
    expect(onToggleCourseMute).toHaveBeenCalledWith('c-2it60', true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders a calm error and Retry state without editable forms when initial live profile fetch fails', async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });

    const getProfileSpy = vi
      .spyOn(apiClient, 'getLearnerProfile')
      .mockRejectedValueOnce(new Error('Network down'))
      .mockResolvedValueOnce(SAMPLE_PROFILE);
    vi.spyOn(apiClient, 'listCourses').mockResolvedValue(COURSES);
    const updateProfileSpy = vi.spyOn(apiClient, 'updateLearnerProfile');

    render(
      <QueryClientProvider client={queryClient}>
        <LearnerProfilePage />
      </QueryClientProvider>
    );

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Could not load your Learner Profile/i);
    expect(screen.queryByRole('button', { name: /Save Preferences/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add Effective Pattern/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add Pattern to Avoid/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add Blind Spot/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Daily goal \(minutes\)/i)).not.toBeInTheDocument();

    const retryButton = screen.getByRole('button', { name: /Retry/i });
    await user.click(retryButton);

    expect(getProfileSpy).toHaveBeenCalledTimes(2);
    expect(
      await screen.findByText(/Small concrete examples before formal definitions/i)
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Save Preferences/i })).toBeInTheDocument();
    expect(updateProfileSpy).not.toHaveBeenCalled();
  });

  it('blocks editable forms in controlled mode when profile is undefined and invokes onRetry', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();

    render(
      <LearnerProfilePage
        profile={undefined}
        errorMessage="Local API server unavailable."
        onRetry={onRetry}
      />
    );

    expect(screen.getByRole('alert')).toHaveTextContent(/Local API server unavailable\./i);
    expect(screen.queryByRole('button', { name: /Save Preferences/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add Effective Pattern/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Retry/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('preserves unsaved preference edits across effective pattern and blind-spot mutations', async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });

    let serverProfile: LearnerProfile = structuredClone(SAMPLE_PROFILE);

    vi.spyOn(apiClient, 'getLearnerProfile').mockImplementation(async () =>
      structuredClone(serverProfile)
    );
    vi.spyOn(apiClient, 'listCourses').mockResolvedValue(COURSES);
    vi.spyOn(apiClient, 'updateLearnerProfile').mockImplementation(
      async (patch: UpdateLearnerProfileRequest) => {
        // Simulate JSON response returning fresh root & nested object references
        serverProfile = {
          ...structuredClone(serverProfile),
          ...(patch.effectivePatterns !== undefined
            ? { effectivePatterns: [...patch.effectivePatterns] }
            : {}),
          ...(patch.avoidPatterns !== undefined ? { avoidPatterns: [...patch.avoidPatterns] } : {}),
          ...(patch.blindSpots !== undefined
            ? {
                blindSpots: patch.blindSpots.map((spot) => ({
                  ...spot,
                  observedAt: spot.observedAt ?? '2026-11-21T12:00:00.000Z',
                })),
              }
            : {}),
          updatedAt: new Date().toISOString(),
        };
        return structuredClone(serverProfile);
      }
    );

    render(
      <QueryClientProvider client={queryClient}>
        <LearnerProfilePage />
      </QueryClientProvider>
    );

    // Wait for live profile to load
    const dailyGoalInput = await screen.findByLabelText(/Daily goal \(minutes\)/i);
    const stepInput = screen.getByLabelText(/Preferred step \(minutes\)/i);
    const quietCheckbox = screen.getByRole('checkbox', { name: /Enable quiet hours/i });

    // Edit preferences WITHOUT saving
    await user.clear(dailyGoalInput);
    await user.type(dailyGoalInput, '45');
    await user.clear(stepInput);
    await user.type(stepInput, '12');
    await user.click(quietCheckbox);

    expect(dailyGoalInput).toHaveValue(45);
    expect(stepInput).toHaveValue(12);
    expect(quietCheckbox).not.toBeChecked();

    // 1. Add an Effective Pattern (mutates server profile and updates React Query cache)
    await user.type(
      screen.getByLabelText(/New effective explanation pattern/i),
      'Visualize invariants before writing proofs'
    );
    await user.click(screen.getByRole('button', { name: /Add Effective Pattern/i }));
    expect(await screen.findByRole('status')).toHaveTextContent(/Effective pattern added\./i);

    expect(dailyGoalInput).toHaveValue(45);
    expect(stepInput).toHaveValue(12);
    expect(quietCheckbox).not.toBeChecked();

    // 2. Delete an Effective Pattern
    await user.click(
      screen.getByRole('button', {
        name: /Delete effective pattern: Small concrete examples before formal definitions/i,
      })
    );
    expect(await screen.findByRole('status')).toHaveTextContent(/Effective pattern removed\./i);

    expect(dailyGoalInput).toHaveValue(45);
    expect(stepInput).toHaveValue(12);
    expect(quietCheckbox).not.toBeChecked();

    // 3. Add a Blind Spot
    await user.type(screen.getByLabelText(/Blind spot domain/i), 'Graph Theory');
    await user.type(
      screen.getByLabelText(/Blind spot description/i),
      'Confuses BFS queue invariant with DFS recursion order'
    );
    await user.click(screen.getByRole('button', { name: /Add Blind Spot/i }));
    expect(await screen.findByRole('status')).toHaveTextContent(/Blind spot recorded\./i);

    // All unsaved preference drafts must still survive untouched
    expect(dailyGoalInput).toHaveValue(45);
    expect(stepInput).toHaveValue(12);
    expect(quietCheckbox).not.toBeChecked();
  });

  it('supports Notification Snooze buttons, duplicate pattern short-circuit, dismissible prop error, and archived course blind spot fallback', async () => {
    const user = userEvent.setup();
    const onUpdateProfile = vi.fn().mockResolvedValue(undefined);
    const onSnoozeNotifications = vi.fn().mockResolvedValue(undefined);
    const archivedBlindSpotProfile: LearnerProfile = {
      ...SAMPLE_PROFILE,
      blindSpots: [
        ...SAMPLE_PROFILE.blindSpots,
        {
          courseCode: '2OLD0',
          domain: 'Automata',
          description: 'Forgets epsilon transitions',
          observedAt: '2026-11-18T10:00:00.000Z',
        },
      ],
    };

    render(
      <LearnerProfilePage
        profile={archivedBlindSpotProfile}
        courses={COURSES}
        notificationStatus={{
          enabled: true,
          running: true,
          inQuietHours: false,
          snoozedUntil: '2026-11-22T15:30:00.000Z',
          recentNotifications: [],
        }}
        errorMessage="Transient sync warning"
        onUpdateProfile={onUpdateProfile}
        onSnoozeNotifications={onSnoozeNotifications}
      />
    );

    // Dismissing a prop error hides the alert cleanly
    expect(screen.getByRole('alert')).toHaveTextContent(/Transient sync warning/i);
    await user.click(screen.getByRole('button', { name: /^Dismiss$/i }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // Snooze banner & quick snooze buttons
    expect(screen.getByText(/Notifications snoozed until/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Snooze 4h/i }));
    expect(onSnoozeNotifications).toHaveBeenCalledWith(240);

    // Duplicate effective pattern (case-insensitive) short-circuits without calling onUpdateProfile
    await user.type(
      screen.getByLabelText(/New effective explanation pattern/i),
      'SMALL CONCRETE EXAMPLES BEFORE FORMAL DEFINITIONS'
    );
    await user.click(screen.getByRole('button', { name: /Add Effective Pattern/i }));
    expect(screen.getByText(/That pattern is already listed\./i)).toBeInTheDocument();
    expect(onUpdateProfile).not.toHaveBeenCalled();

    // Editing a blind spot belonging to an archived course preserves its courseCode via fallback <option>
    await user.click(screen.getByRole('button', { name: /Edit blind spot: Automata/i }));
    const editCourseSelect = screen.getByLabelText(/Edit blind spot course/i) as HTMLSelectElement;
    expect(editCourseSelect.value).toBe('2OLD0');
    expect(within(editCourseSelect).getByRole('option', { name: /2OLD0 \(Archived\)/i })).toBeInTheDocument();
  });
});

describe('AhaJournalPage (Task 3.2)', () => {
  it('filters breakthroughs by search query and course filter, and shows Markdown export mirror info', async () => {
    const user = userEvent.setup();
    const onSearchChange = vi.fn();

    render(
      <AhaJournalPage
        entries={SAMPLE_AHAS}
        courses={COURSES}
        conceptsByCourse={CONCEPTS_BY_COURSE}
        onSearchChange={onSearchChange}
      />
    );

    expect(screen.getByText(/Aha! Journal/i)).toBeInTheDocument();
    expect(screen.getByText(/Base cases correspond to the leaves of the grammar tree/i)).toBeInTheDocument();
    expect(screen.getByText(/Left rotation preserves BST inorder traversal/i)).toBeInTheDocument();
    expect(screen.getByText(/2IT60-aha-journal\.md/i)).toBeInTheDocument();

    const searchInput = screen.getByLabelText('Search Aha! Journal');
    await user.type(searchInput, 'mobile');

    expect(screen.queryByText(/Base cases correspond to the leaves/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Left rotation preserves BST inorder traversal/i)).toBeInTheDocument();
    expect(onSearchChange).toHaveBeenLastCalledWith({ q: 'mobile', courseId: '' });

    await user.clear(searchInput);
    const courseFilter = screen.getByLabelText(/Filter by course/i);
    await user.selectOptions(courseFilter, 'c-2it60');

    expect(screen.getByText(/Base cases correspond to the leaves/i)).toBeInTheDocument();
    expect(screen.queryByText(/Left rotation preserves BST inorder traversal/i)).not.toBeInTheDocument();
  });

  it('creates, edits, and deletes Aha! entries through the UI form and card controls', async () => {
    const user = userEvent.setup();
    const onCreateEntry = vi.fn().mockResolvedValue(undefined);
    const onUpdateEntry = vi.fn().mockResolvedValue(undefined);
    const onDeleteEntry = vi.fn().mockResolvedValue(undefined);

    render(
      <AhaJournalPage
        entries={SAMPLE_AHAS}
        courses={COURSES}
        conceptsByCourse={CONCEPTS_BY_COURSE}
        onCreateEntry={onCreateEntry}
        onUpdateEntry={onUpdateEntry}
        onDeleteEntry={onDeleteEntry}
      />
    );

    // Open "Log New Aha!" form and submit
    await user.click(screen.getByRole('button', { name: /Log New Aha!/i }));
    await user.selectOptions(screen.getByLabelText(/^Course$/i), 'c-2it60');
    await user.selectOptions(screen.getByLabelText(/Linked Concept/i), 'con-ind');
    await user.type(
      screen.getByLabelText(/What clicked/i),
      'Inductive hypotheses are contracts guaranteed for every smaller subformula.'
    );
    await user.type(
      screen.getByLabelText(/Analogy \/ trigger/i),
      'Calling a tested helper function on smaller AST children'
    );
    await user.click(screen.getByRole('button', { name: /Save Aha! Moment/i }));

    expect(onCreateEntry).toHaveBeenCalledWith({
      courseId: 'c-2it60',
      conceptId: 'con-ind',
      studentInsight: 'Inductive hypotheses are contracts guaranteed for every smaller subformula.',
      triggerAnalogy: 'Calling a tested helper function on smaller AST children',
    });

    // Edit first card
    const editButtons = screen.getAllByRole('button', { name: /^Edit$/i });
    await user.click(editButtons[0]!);
    const insightField = screen.getByLabelText(/What clicked/i);
    await user.clear(insightField);
    await user.type(insightField, 'Updated structural induction insight in my own words.');
    await user.click(screen.getByRole('button', { name: /Update Aha! Moment/i }));

    expect(onUpdateEntry).toHaveBeenCalledWith('aha-1', {
      conceptId: 'con-ind',
      studentInsight: 'Updated structural induction insight in my own words.',
      triggerAnalogy: 'Evaluating an AST bottom-up from literals',
    });

    // Delete first card
    const deleteButtons = screen.getAllByRole('button', { name: /^Delete$/i });
    await user.click(deleteButtons[0]!);
    expect(onDeleteEntry).toHaveBeenCalledWith('aha-1');
  });

  it('dismisses prop errors cleanly and renders an archived course fallback option when editing an archived-course entry', async () => {
    const user = userEvent.setup();
    const archivedAha: EnrichedAhaEntry = {
      id: 'aha-archived',
      courseId: 'c-archived',
      courseCode: '2OLD0',
      courseName: 'Archived Course',
      conceptId: null,
      conceptTitle: null,
      sessionId: null,
      studentInsight: 'Archived insight that still needs editing cleanly.',
      triggerAnalogy: 'Old textbook analogy',
      markdownExportRef: null,
      createdAt: '2026-10-01T10:00:00.000Z',
      updatedAt: '2026-10-01T10:00:00.000Z',
    };

    render(
      <AhaJournalPage
        entries={[archivedAha]}
        courses={COURSES}
        errorMessage="API warning from parent"
      />
    );

    expect(screen.getByRole('alert')).toHaveTextContent(/API warning from parent/i);
    await user.click(screen.getByRole('button', { name: /^Dismiss$/i }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Edit$/i }));
    const courseSelect = screen.getByLabelText(/^Course$/i) as HTMLSelectElement;
    expect(courseSelect.value).toBe('c-archived');
    expect(
      within(courseSelect).getByRole('option', { name: /2OLD0 — Archived Course \(Archived\)/i })
    ).toBeInTheDocument();
  });
});
