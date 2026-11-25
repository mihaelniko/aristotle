import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AppShell } from '../src/components/AppShell.js';
import { CourseFormModal, QuartileFormModal } from '../src/components/QuartileCourseModals.js';
import { DashboardPage } from '../src/pages/DashboardPage.js';

describe('AppShell preflight banner and Dashboard Today Queue', () => {
  it('renders copy-paste agy install hint when health reports binary_missing', () => {
    render(
      <AppShell
        health={{
          ready: false,
          authState: 'binary_missing',
          remediationHint: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
        }}
      >
        <div>body</div>
      </AppShell>
    );
    expect(screen.getByText(/antigravity\.google\/cli\/install\.sh/)).toBeInTheDocument();
  });

  it('caps dashboard catch-up alert to the single top Critical item', () => {
    const onLaunch = vi.fn();
    render(
      <DashboardPage
        queue={{
          todaysLectures: [{ id: 'l1', courseCode: '2IT60', title: 'Lecture 4', hasSlides: true }],
          urgentAssignments: [],
          examPrepBlocks: [],
          dueRecalls: [],
          topCatchUpItem: {
            id: 'cu1',
            courseCode: '2IT60',
            triageTier: 'Critical',
            description: 'Missed Lecture 3',
            estMinutes: 25,
          },
          weeklyActiveMinutes: 140,
        }}
        onLaunchSession={onLaunch}
      />
    );
    expect(screen.getByText(/Missed Lecture 3/)).toBeInTheDocument();
    expect(screen.getByText(/Lecture 4/)).toBeInTheDocument();
  });

  it('submits New Quartile form with smart prefilled dates and Active status', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <QuartileFormModal
        open
        onClose={() => {}}
        onSubmit={onSubmit}
      />
    );

    const yearInput = screen.getByLabelText(/Academic Year/i);
    await user.clear(yearInput);
    await user.type(yearInput, '2026-2027');
    await user.click(screen.getByRole('button', { name: /Save Quartile/i }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        academicYearLabel: '2026-2027',
        number: 2,
        status: 'Active',
      })
    );
  });

  it('submits Add Course form with TU/e grading components and hard pass threshold', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <CourseFormModal
        open
        quartiles={[
          {
            id: 'q1',
            academicYearId: 'ay1',
            number: 2,
            startDate: '2026-11-09',
            endDate: '2027-01-29',
            examStartDate: '2027-01-18',
            examEndDate: '2027-01-29',
            resitStartDate: null,
            resitEndDate: null,
            status: 'Active',
            createdAt: '2026-11-01T00:00:00.000Z',
            updatedAt: '2026-11-01T00:00:00.000Z',
          },
        ]}
        defaultQuartileId="q1"
        onClose={() => {}}
        onSubmit={onSubmit}
      />
    );

    await user.type(screen.getByLabelText(/Course Code/i), '2IT60');
    await user.type(screen.getByLabelText(/Course Name/i), 'Logic & Set Theory');
    await user.click(screen.getByRole('button', { name: /Create Course/i }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    const payload = onSubmit.mock.calls[0]?.[0];
    expect(payload).toEqual(
      expect.objectContaining({
        quartileId: 'q1',
        code: '2IT60',
        name: 'Logic & Set Theory',
        ects: 5,
        archetype: 'MathTheory',
      })
    );
    expect(payload.gradingRules.components.length).toBeGreaterThanOrEqual(1);
    expect(payload.gradingRules.passThresholds.some((t: { minGrade: number }) => t.minGrade >= 5.0)).toBe(true);
  });

  it('invokes onLaunchSession when clicking Launch Session on a lecture card and toggles dark/light theme', async () => {
    const user = userEvent.setup();
    const onLaunch = vi.fn();

    render(
      <AppShell health={{ ready: true, authState: 'authenticated' }}>
        <DashboardPage
          queue={{
            todaysLectures: [{ id: 'l1', courseId: 'c1', courseCode: '2IT60', title: 'Lecture 4', hasSlides: true }],
            urgentAssignments: [],
            examPrepBlocks: [],
            dueRecalls: [],
            topCatchUpItem: null,
            weeklyActiveMinutes: 95,
          }}
          onLaunchSession={onLaunch}
        />
      </AppShell>
    );

    await user.click(screen.getByRole('button', { name: /Launch Session/i }));
    expect(onLaunch).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'LectureLearning',
        courseId: 'c1',
        courseCode: '2IT60',
        lectureId: 'l1',
      })
    );

    const themeBtn = screen.getByRole('button', { name: /Switch to light paper theme/i });
    await user.click(themeBtn);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(window.localStorage.getItem('aristotle.theme')).toBe('light');
  });

  it('displays FSRS retention percentage badge on due cold-recall rows when present', () => {
    render(
      <DashboardPage
        queue={{
          todaysLectures: [],
          urgentAssignments: [],
          examPrepBlocks: [],
          dueRecalls: [
            {
              conceptId: 'c1',
              courseId: 'course-1',
              courseCode: '2IT60',
              title: 'Structural Induction',
              masteryState: 'Solid',
              nextReviewAt: '2026-11-20T10:00:00.000Z',
              retrievability: 0.78,
              stabilityDays: 5.4,
              needsRefresh: true,
            },
          ],
          topCatchUpItem: null,
          weeklyActiveMinutes: 45,
        }}
      />
    );

    expect(screen.getByText('Structural Induction')).toBeInTheDocument();
    expect(screen.getByText('78% retention')).toBeInTheDocument();
  });

  it('shows the current week of the active quartile in the Dashboard header', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 10, 25, 12, 0, 0)); // 2026-11-25 -> Week 3 of 12
      render(
        <DashboardPage
          quartiles={[
            {
              id: 'q2',
              academicYearId: 'ay1',
              number: 2,
              startDate: '2026-11-09',
              endDate: '2027-01-31',
              examStartDate: '2027-01-18',
              examEndDate: '2027-01-31',
              resitStartDate: null,
              resitEndDate: null,
              status: 'Active',
              createdAt: '2026-11-01T00:00:00.000Z',
              updatedAt: '2026-11-01T00:00:00.000Z',
            },
          ]}
          queue={{
            todaysLectures: [],
            urgentAssignments: [],
            examPrepBlocks: [],
            dueRecalls: [],
            topCatchUpItem: null,
            weeklyActiveMinutes: 0,
          }}
        />
      );

      expect(screen.getByText(/Quartile Q2 · Week 3 of 12/i)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
