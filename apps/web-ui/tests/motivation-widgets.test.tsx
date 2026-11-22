import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { CatchUpTriageModal } from '../src/components/dashboard/CatchUpTriageModal.js';
import { ExamReadinessCard } from '../src/components/dashboard/ExamReadinessCard.js';
import { StreakFreezeWidget } from '../src/components/dashboard/StreakFreezeWidget.js';
import type { AnalyticsOverviewResponse } from '../src/lib/api-client.js';
import { DashboardPage } from '../src/pages/DashboardPage.js';

function makeOverview(
  overrides: Partial<AnalyticsOverviewResponse> = {}
): AnalyticsOverviewResponse {
  return {
    generatedAt: '2026-11-21T10:00:00.000Z',
    dayDate: '2026-11-21',
    streak: {
      dayDate: '2026-11-21',
      activeStudySec: 600,
      winSessionCompleted: false,
      dailyGoalMet: false,
      freezeTokenUsed: true,
      freezeTokensBalance: 1,
      streakCount: 6,
      xpEarned: 40,
      dailyGoalMin: 15,
      totalXp: 240,
      nextFreezeInDays: 4,
      lastActiveDayDate: '2026-11-19',
      inactiveDays: 2,
      recentDays: [
        {
          dayDate: '2026-11-18',
          activeStudySec: 1200,
          winSessionCompleted: false,
          dailyGoalMet: true,
          freezeTokenUsed: false,
          freezeTokensBalance: 1,
          streakCount: 5,
          xpEarned: 35,
        },
        {
          dayDate: '2026-11-19',
          activeStudySec: 1000,
          winSessionCompleted: true,
          dailyGoalMet: true,
          freezeTokenUsed: false,
          freezeTokensBalance: 2,
          streakCount: 6,
          xpEarned: 45,
        },
      ],
    },
    triage: {
      openCount: 3,
      inactiveDays: 4,
      shouldOfferTriage: true,
      reason: '4 days since your last session and 3 open items waiting.',
      totalEstMinutes: 65,
      items: [
        {
          id: 'cu-1',
          courseId: 'c1',
          courseCode: '2IT60',
          courseName: 'Logic and Set Theory',
          kind: 'MissedLecture',
          refType: 'lecture',
          refId: 'l3',
          description: 'Review Lecture 3 on Structural Induction',
          triageTier: 'Critical',
          estMinutes: 25,
          status: 'Open',
          scheduledFor: null,
          resolvedAt: null,
          createdAt: '2026-11-18T10:00:00.000Z',
          updatedAt: '2026-11-18T10:00:00.000Z',
          examLinked: true,
          prerequisiteCount: 2,
          examYieldWeight: 2.0,
        },
        {
          id: 'cu-2',
          courseId: 'c1',
          courseCode: '2IT60',
          courseName: 'Logic and Set Theory',
          kind: 'DeferredAssignment',
          refType: null,
          refId: null,
          description: 'Finish Homework Set 3 Q2',
          triageTier: 'Important',
          estMinutes: 25,
          status: 'Open',
          scheduledFor: null,
          resolvedAt: null,
          createdAt: '2026-11-19T10:00:00.000Z',
          updatedAt: '2026-11-19T10:00:00.000Z',
          examLinked: false,
          prerequisiteCount: 0,
          examYieldWeight: 1.0,
        },
        {
          id: 'cu-3',
          courseId: 'c1',
          courseCode: '2IT60',
          courseName: 'Logic and Set Theory',
          kind: 'UnfinishedSlides',
          refType: null,
          refId: null,
          description: 'Optional historical note on Russell paradox',
          triageTier: 'Skippable',
          estMinutes: 15,
          status: 'Open',
          scheduledFor: null,
          resolvedAt: null,
          createdAt: '2026-11-20T10:00:00.000Z',
          updatedAt: '2026-11-20T10:00:00.000Z',
          examLinked: false,
          prerequisiteCount: 0,
          examYieldWeight: 0.2,
        },
      ],
      byTier: {
        Critical: [],
        Important: [],
        Skippable: [],
      },
    },
    examReadiness: [
      {
        examId: 'ex-1',
        courseId: 'c1',
        courseCode: '2IT60',
        courseName: 'Logic and Set Theory',
        title: '2IT60 Final Exam',
        kind: 'Final',
        examAt: '2026-11-27T09:00:00.000Z',
        daysRemaining: 6,
        allowedAids: 'ClosedBook',
        passThreshold: 5.0,
        conceptCount: 6,
        readiness: {
          overallReadinessPct: 54,
          weightedMasteryPct: 58,
          practiceAccuracyPct: 46,
          passRiskLevel: 'High',
          passRiskReason: 'High risk: 54% readiness (3 weak concept(s)) with 6 day(s) remaining and min threshold 5.0.',
          weakConceptCount: 3,
          estimatedHoursTo85: 2.5,
          summaryText: '54% Ready — 3 concept(s) still weak (~2.5h estimated to reach 85%).',
        },
        weakConcepts: [
          { id: 'con-1', title: 'Structural Induction', masteryState: 'Shaky', examYieldWeight: 2.0 },
          { id: 'con-2', title: 'Natural Deduction', masteryState: 'Untouched', examYieldWeight: 1.6 },
        ],
        passFloorAlert: {
          hasRisk: true,
          violatedFloors: ['Final Exam (min 5.0)'],
          warning: 'TU/e pass floor alert: Final Exam requires >= 5.0 and current readiness is 54%.',
        },
      },
    ],
    quartileForecast: {
      activeQuartileLabel: 'Q2 (2026-11-09 – 2027-01-24)',
      totalCourses: 2,
      totalConcepts: 10,
      solidOrExamReadyConcepts: 6,
      overallMasteryPct: 60,
      weeklyActiveMinutes: 140,
      quartileActiveMinutes: 620,
      highRiskExamCount: 1,
    },
    recommendedWinTarget: {
      courseId: 'c1',
      courseCode: '2IT60',
      conceptId: 'con-1',
      title: 'Structural Induction',
      reason: 'Refresh weak high-yield concept',
    },
    ...overrides,
  };
}

// Keep byTier synchronized in fixture helper
function syncedOverview(overrides: Partial<AnalyticsOverviewResponse> = {}): AnalyticsOverviewResponse {
  const base = makeOverview(overrides);
  base.triage = {
    ...base.triage,
    byTier: {
      Critical: base.triage.items.filter((i) => i.triageTier === 'Critical'),
      Important: base.triage.items.filter((i) => i.triageTier === 'Important'),
      Skippable: base.triage.items.filter((i) => i.triageTier === 'Skippable'),
    },
  };
  return base;
}

describe('Motivation Widgets: ExamReadinessCard, StreakFreezeWidget, CatchUpTriageModal (Task 3.3)', () => {
  it('renders ExamReadinessCard 3-component transparent breakdown, weak concept chips, and TU/e pass-floor alert', async () => {
    const user = userEvent.setup();
    const overview = syncedOverview();
    const onLaunchExamPrep = vi.fn();

    render(
      <MemoryRouter>
        <ExamReadinessCard
          examReadiness={overview.examReadiness}
          quartileForecast={overview.quartileForecast}
          onLaunchExamPrep={onLaunchExamPrep}
        />
      </MemoryRouter>
    );

    expect(screen.getByText(/60%/)).toBeInTheDocument();
    expect(screen.getByText(/6 \/ 10 concepts solid/i)).toBeInTheDocument();
    expect(screen.getByText(/2IT60 Final Exam/)).toBeInTheDocument();
    expect(screen.getByText(/Weighted Concept Mastery: 58%/i)).toBeInTheDocument();
    expect(screen.getByText(/Practice & Recall Accuracy: 46%/i)).toBeInTheDocument();
    expect(screen.getByText(/Pass-Rule Risk: High/i)).toBeInTheDocument();
    expect(screen.getByText(/54% Ready — 3 concept\(s\) still weak/i)).toBeInTheDocument();
    expect(screen.getByText(/TU\/e pass floor alert/i)).toBeInTheDocument();
    expect(screen.getByText(/Structural Induction/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open Exam Hub/i })).toHaveAttribute('href', '/exams/ex-1');

    await user.click(screen.getByRole('button', { name: /Coach Weak Spots/i }));
    expect(onLaunchExamPrep).toHaveBeenCalledWith(overview.examReadiness[0]);
  });

  it('renders StreakFreezeWidget freeze token balance (0-2), grace shield note, and triggers 15-Min Minimum Viable Win', async () => {
    const user = userEvent.setup();
    const overview = syncedOverview();
    const onLaunchMinWin = vi.fn();

    render(
      <StreakFreezeWidget
        streak={overview.streak}
        recommendedWinTarget={overview.recommendedWinTarget}
        onLaunchMinWin={onLaunchMinWin}
      />
    );

    expect(screen.getByText(/6d streak/i)).toBeInTheDocument();
    expect(screen.getByText(/1 \/ 2/)).toBeInTheDocument();
    expect(screen.getByText(/Grace shield protected your streak/i)).toBeInTheDocument();
    expect(screen.getByText(/10 \/ 15 min/i)).toBeInTheDocument();

    const winBtn = screen.getByTestId('min-viable-win-btn');
    expect(winBtn).toHaveTextContent(/15-Min Minimum Viable Win/i);
    await user.click(winBtn);
    expect(onLaunchMinWin).toHaveBeenCalledWith(overview.recommendedWinTarget);
  });

  it('renders CatchUpTriageModal with 3 calm tiers and supports re-tiering, skipping without guilt, and 15-Min Win', async () => {
    const user = userEvent.setup();
    const overview = syncedOverview();
    const onUpdateItem = vi.fn().mockResolvedValue(undefined);
    const onLaunchMinWin = vi.fn();
    const onLaunchTriageSession = vi.fn();
    const onClose = vi.fn();

    render(
      <CatchUpTriageModal
        open
        triage={overview.triage}
        recommendedWinTarget={overview.recommendedWinTarget}
        onUpdateItem={onUpdateItem}
        onLaunchMinWin={onLaunchMinWin}
        onLaunchTriageSession={onLaunchTriageSession}
        onClose={onClose}
      />
    );

    const dialog = screen.getByRole('dialog', { name: /Catch-Up Triage/i });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByText(/Welcome back — let's clear the fog calmly/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/Review Lecture 3 on Structural Induction/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Finish Homework Set 3 Q2/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Optional historical note on Russell paradox/)).toBeInTheDocument();

    // Re-tier an item
    const tierSelect = within(dialog).getByLabelText(/Triage tier for Finish Homework Set 3 Q2/i);
    await user.selectOptions(tierSelect, 'Critical');
    expect(onUpdateItem).toHaveBeenCalledWith('cu-2', { triageTier: 'Critical' });

    // Skip without guilt
    const skipButtons = within(dialog).getAllByRole('button', { name: /Skip without guilt/i });
    await user.click(skipButtons[0]!);
    expect(onUpdateItem).toHaveBeenCalledWith('cu-1', { status: 'Dismissed' });

    // Launch 15-Min Minimum Viable Win from triage
    await user.click(within(dialog).getByRole('button', { name: /Start 15-Min Minimum Viable Win/i }));
    expect(onLaunchMinWin).toHaveBeenCalledTimes(1);

    // Close for now
    await user.click(within(dialog).getByRole('button', { name: /Close for now/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('auto-offers CatchUpTriageModal on DashboardPage when shouldOfferTriage is true and launches LowEnergyWin on 15-Min Win click', async () => {
    const user = userEvent.setup();
    const overview = syncedOverview();
    const onLaunch = vi.fn();

    render(
      <MemoryRouter>
        <DashboardPage
          queue={{
            todaysLectures: [],
            urgentAssignments: [],
            examPrepBlocks: [],
            dueRecalls: [],
            topCatchUpItem: null,
            weeklyActiveMinutes: 140,
          }}
          analytics={overview}
          onLaunchSession={onLaunch}
        />
      </MemoryRouter>
    );

    // Triage modal should auto-open because shouldOfferTriage === true
    expect(screen.getByRole('dialog', { name: /Catch-Up Triage/i })).toBeInTheDocument();

    // Dismiss modal for now
    await user.click(screen.getByRole('button', { name: /Close for now/i }));
    expect(screen.queryByRole('dialog', { name: /Catch-Up Triage/i })).not.toBeInTheDocument();

    // Click prominent 15-Min Minimum Viable Win button on Dashboard
    await user.click(screen.getByTestId('min-viable-win-btn'));
    expect(onLaunch).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'LowEnergyWin',
        courseId: 'c1',
        courseCode: '2IT60',
        conceptId: 'con-1',
        energyLevel: 'Low',
        targetDurationMin: 15,
      })
    );
  });

  it('auto-offers CatchUpTriageModal on DashboardPage after >= 3 inactive days even with 0 open items and allows reopening via button', async () => {
    const user = userEvent.setup();
    const absenceOverview = syncedOverview({
      triage: {
        openCount: 0,
        inactiveDays: 4,
        shouldOfferTriage: true,
        reason: '4 days since your last study session — let us ease back in calmly.',
        totalEstMinutes: 0,
        items: [],
        byTier: { Critical: [], Important: [], Skippable: [] },
      },
    });

    render(
      <MemoryRouter>
        <DashboardPage
          queue={{
            todaysLectures: [],
            urgentAssignments: [],
            examPrepBlocks: [],
            dueRecalls: [],
            topCatchUpItem: null,
            weeklyActiveMinutes: 0,
          }}
          analytics={absenceOverview}
          onLaunchSession={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getByRole('dialog', { name: /Catch-Up Triage/i })).toBeInTheDocument();
    expect(screen.getByText(/4 days since your last session/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Close for now/i }));
    expect(screen.queryByRole('dialog', { name: /Catch-Up Triage/i })).not.toBeInTheDocument();

    // Can reopen via calm Dashboard button
    await user.click(screen.getByRole('button', { name: /Open Calm Triage Wizard/i }));
    expect(screen.getByRole('dialog', { name: /Catch-Up Triage/i })).toBeInTheDocument();
  });

  it('keeps auto-opened CatchUpTriageModal open when resolving or skipping drops openCount from 3 to 2, closing only on explicit user action', async () => {
    const user = userEvent.setup();
    const initialOverview = syncedOverview({
      triage: {
        ...makeOverview().triage,
        inactiveDays: 0,
        openCount: 3,
        shouldOfferTriage: true,
        reason: '3 open catch-up items (~65 min) have gathered.',
      },
    });

    function StatefulDashboard() {
      const [overview, setOverview] = useState(initialOverview);

      return (
        <DashboardPage
          queue={{
            todaysLectures: [],
            urgentAssignments: [],
            examPrepBlocks: [],
            dueRecalls: [],
            topCatchUpItem: null,
            weeklyActiveMinutes: 140,
          }}
          analytics={overview}
          onLaunchSession={vi.fn()}
          onUpdateCatchUpItem={async (id, patch) => {
            if (patch.status === 'Resolved' || patch.status === 'Dismissed') {
              setOverview((prev) => {
                const remaining = prev.triage.items.filter((item) => item.id !== id);
                const openCount = remaining.length;
                const shouldOfferTriage = openCount >= 3 || prev.triage.inactiveDays >= 3;
                return {
                  ...prev,
                  triage: {
                    ...prev.triage,
                    openCount,
                    shouldOfferTriage,
                    reason: shouldOfferTriage ? prev.triage.reason : null,
                    totalEstMinutes: remaining.reduce((sum, i) => sum + i.estMinutes, 0),
                    items: remaining,
                    byTier: {
                      Critical: remaining.filter((i) => i.triageTier === 'Critical'),
                      Important: remaining.filter((i) => i.triageTier === 'Important'),
                      Skippable: remaining.filter((i) => i.triageTier === 'Skippable'),
                    },
                  },
                };
              });
            }
          }}
        />
      );
    }

    render(
      <MemoryRouter>
        <StatefulDashboard />
      </MemoryRouter>
    );

    const dialog = screen.getByRole('dialog', { name: /Catch-Up Triage/i });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByText(/3 open items/i)).toBeInTheDocument();

    // Skipping the first item drops openCount from 3 -> 2 (shouldOfferTriage -> false)
    const skipButtons = within(dialog).getAllByRole('button', { name: /Skip without guilt/i });
    await user.click(skipButtons[0]!);

    // Modal must stay latched open while user continues triaging the remaining 2 items
    const stillOpenDialog = screen.getByRole('dialog', { name: /Catch-Up Triage/i });
    expect(stillOpenDialog).toBeInTheDocument();
    expect(within(stillOpenDialog).getByText(/2 open items/i)).toBeInTheDocument();
    expect(within(stillOpenDialog).getByText(/Finish Homework Set 3 Q2/)).toBeInTheDocument();
    expect(
      within(stillOpenDialog).getByText(/Optional historical note on Russell paradox/)
    ).toBeInTheDocument();

    // Resolving a second item drops openCount from 2 -> 1; modal still stays open
    const resolveButtons = within(stillOpenDialog).getAllByRole('button', { name: /^Resolve$/i });
    await user.click(resolveButtons[0]!);
    expect(screen.getByRole('dialog', { name: /Catch-Up Triage/i })).toBeInTheDocument();
    expect(within(stillOpenDialog).getByText(/1 open item\b/i)).toBeInTheDocument();

    // Explicit close dismisses the modal
    await user.click(within(stillOpenDialog).getByRole('button', { name: /Close for now/i }));
    expect(screen.queryByRole('dialog', { name: /Catch-Up Triage/i })).not.toBeInTheDocument();

    // Can still reopen anytime via the banner button
    await user.click(screen.getByRole('button', { name: /Open Calm Triage Wizard/i }));
    expect(screen.getByRole('dialog', { name: /Catch-Up Triage/i })).toBeInTheDocument();

    // Escape key closes the modal cleanly
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: /Catch-Up Triage/i })).not.toBeInTheDocument();
  });

  it('shows calm loading state in CatchUpTriageModal while loading and disables 15-Min Win while launchingWin is true', () => {
    const overview = syncedOverview();
    render(
      <>
        <CatchUpTriageModal
          open
          loading
          triage={{
            openCount: 0,
            inactiveDays: 0,
            shouldOfferTriage: false,
            reason: null,
            totalEstMinutes: 0,
            items: [],
            byTier: { Critical: [], Important: [], Skippable: [] },
          }}
          onUpdateItem={vi.fn()}
          onLaunchMinWin={vi.fn()}
          onLaunchTriageSession={vi.fn()}
          onClose={vi.fn()}
        />
        <StreakFreezeWidget
          streak={overview.streak}
          recommendedWinTarget={overview.recommendedWinTarget}
          launchingWin
        />
      </>
    );

    expect(screen.getByText(/Loading ranked triage items/i)).toBeInTheDocument();
    expect(screen.queryByText(/No open backlog items right now/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('min-viable-win-btn')).toBeDisabled();
  });
});
