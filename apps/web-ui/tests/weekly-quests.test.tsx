import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { WeeklyQuestsCard } from '../src/components/dashboard/WeeklyQuestsCard.js';
import type { GamificationSummaryResponse } from '../src/lib/api-client.js';
import { DashboardPage } from '../src/pages/DashboardPage.js';

function makeGamificationSummary(
  overrides: Partial<GamificationSummaryResponse> = {}
): GamificationSummaryResponse {
  return {
    totalXp: 245,
    level: 2,
    currentLevelXp: 45,
    nextLevelXp: 200,
    levelProgressPct: 23,
    rankTitle: 'Explorer',
    isoWeek: '2026-W47',
    weeklyQuests: [
      {
        id: 'q1',
        isoWeek: '2026-W47',
        title: 'Turn 3 concepts Solid or Exam-Ready',
        metricKind: 'ConceptsSolidified',
        targetCount: 3,
        currentCount: 2,
        rewardXp: 60,
        completedAt: null,
        createdAt: '2026-11-16T08:00:00.000Z',
      },
      {
        id: 'q2',
        isoWeek: '2026-W47',
        title: 'Complete 1 Graded Exam Attempt or Practice Drill',
        metricKind: 'ExamQuestionsCompleted',
        targetCount: 1,
        currentCount: 1,
        rewardXp: 75,
        completedAt: '2026-11-20T15:00:00.000Z',
        createdAt: '2026-11-16T08:00:00.000Z',
      },
      {
        id: 'q3',
        isoWeek: '2026-W47',
        title: 'Log 3 Aha! self-discovery breakthroughs',
        metricKind: 'AhaLogged',
        targetCount: 3,
        currentCount: 1,
        rewardXp: 45,
        completedAt: null,
        createdAt: '2026-11-16T08:00:00.000Z',
      },
      {
        id: 'q4',
        isoWeek: '2026-W47',
        title: 'Complete 3 focused study sessions',
        metricKind: 'ActiveSessions',
        targetCount: 3,
        currentCount: 2,
        rewardXp: 50,
        completedAt: null,
        createdAt: '2026-11-16T08:00:00.000Z',
      },
    ],
    courseMilestones: [
      {
        courseId: 'c1',
        courseCode: '2IL50',
        courseName: 'Data Structures',
        totalConcepts: 4,
        solidConcepts: 2,
        examReadyConcepts: 0,
        masteryPct: 50,
        milestoneReached: 'Halfway',
      },
    ],
    recentEvents: [
      {
        id: 'ev1',
        kind: 'QuestCompleted',
        refId: 'q2',
        xpDelta: 75,
        createdAt: '2026-11-20T15:00:00.000Z',
      },
    ],
    antiGrindNote:
      'XP is earned only from verified mastery checks, honest focus blocks, Aha! breakthroughs, exam attempts, catch-up resolutions, and weekly quests — never chat spam.',
    ...overrides,
  };
}

describe('WeeklyQuestsCard & Dashboard Gamification Integration (Task 3.4)', () => {
  it('renders level, rank, XP progress bar, ISO week badge, all 4 weekly quests, completion status, milestones, and anti-grind note', () => {
    const summary = makeGamificationSummary();

    render(<WeeklyQuestsCard gamification={summary} />);

    expect(screen.getByTestId('weekly-quests-card')).toBeInTheDocument();
    expect(screen.getByText(/Level 2 · Explorer/i)).toBeInTheDocument();
    expect(screen.getByText(/245 XP/i)).toBeInTheDocument();
    expect(screen.getByText(/45 \/ 200 XP/i)).toBeInTheDocument();
    expect(screen.getByText('2026-W47')).toBeInTheDocument();

    expect(screen.getByText(/Turn 3 concepts Solid or Exam-Ready/i)).toBeInTheDocument();
    expect(screen.getByText(/Complete 1 Graded Exam Attempt or Practice Drill/i)).toBeInTheDocument();
    expect(screen.getByText(/Log 3 Aha! self-discovery breakthroughs/i)).toBeInTheDocument();
    expect(screen.getByText(/Complete 3 focused study sessions/i)).toBeInTheDocument();

    expect(screen.getByText('+75 XP')).toBeInTheDocument();
    expect(screen.getByText('Completed', { exact: true })).toBeInTheDocument();
    expect(screen.getByText(/2IL50/)).toBeInTheDocument();
    expect(screen.getByText(/Halfway/i)).toBeInTheDocument();
    expect(screen.getByText(/never chat spam/i)).toBeInTheDocument();
  });

  it('renders a calm error banner with retry button when gamification fails to load', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();

    render(
      <WeeklyQuestsCard
        errorMessage="Could not load Weekly Quests from the API server."
        onRetry={onRetry}
      />
    );

    expect(screen.getByRole('alert')).toHaveTextContent(
      /Could not load Weekly Quests from the API server/i
    );
    await user.click(screen.getByRole('button', { name: /Retry/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('integrates WeeklyQuestsCard inside DashboardPage when gamification data is supplied', () => {
    const summary = makeGamificationSummary();

    render(
      <MemoryRouter>
        <DashboardPage
          queue={{
            todaysLectures: [],
            urgentAssignments: [],
            examPrepBlocks: [],
            dueRecalls: [],
            topCatchUpItem: null,
            weeklyActiveMinutes: 90,
          }}
          gamification={summary}
        />
      </MemoryRouter>
    );

    expect(screen.getByTestId('weekly-quests-card')).toBeInTheDocument();
    expect(screen.getByText(/Level 2 · Explorer/i)).toBeInTheDocument();
  });
});
