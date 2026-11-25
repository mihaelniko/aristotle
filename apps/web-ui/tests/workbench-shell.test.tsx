import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../src/components/AppShell.js';
import { CommandPalette } from '../src/components/CommandPalette.js';
import { ModalShell } from '../src/components/ModalShell.js';
import type { Quartile } from '../src/lib/api-client.js';
import { getQuartileWeekInfo } from '../src/lib/quartile-week.js';

const SAMPLE_QUARTILE: Quartile = {
  id: 'q-2',
  academicYearId: 'ay-2026',
  number: 2,
  startDate: '2026-11-09',
  endDate: '2027-01-31',
  examStartDate: '2027-01-18',
  examEndDate: '2027-01-31',
  resitStartDate: null,
  resitEndDate: null,
  status: 'Active',
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z',
};

afterEach(() => {
  window.localStorage.clear();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('Quiet Engineering Workbench shell & primitives', () => {
  it('ModalShell closes on Escape and respects closeOnEscape=false', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <ModalShell open={true} onClose={onClose} title="Test Modal" ariaLabel="Test Modal">
        <p>Modal content</p>
      </ModalShell>
    );

    expect(screen.getByRole('dialog', { name: 'Test Modal' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    onClose.mockClear();
    rerender(
      <ModalShell
        open={true}
        onClose={onClose}
        title="Locked Modal"
        ariaLabel="Locked Modal"
        closeOnEscape={false}
      >
        <p>Locked content</p>
      </ModalShell>
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('CommandPalette filters items and runs selected navigation on Enter', () => {
    const onClose = vi.fn();
    const onNavigate = vi.fn();
    const onToggleTheme = vi.fn();

    render(
      <CommandPalette
        open={true}
        onClose={onClose}
        onNavigate={onNavigate}
        courses={[
          {
            id: 'c-1',
            quartileId: 'q-1',
            code: '2IT60',
            name: 'Logic & Set Theory',
            ects: 5,
            archetype: 'MathTheory',
            targetGrade: 7.5,
            defaultCodeLanguage: 'python',
            colorHex: '#4C8BF5',
            gradingRules: { components: [], passThresholds: [] },
            notificationsMuted: false,
            archived: false,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
          },
        ]}
        activeSessions={[]}
        theme="dark"
        onToggleTheme={onToggleTheme}
      />
    );

    const input = screen.getByLabelText('Jump to page, course, or action');
    fireEvent.change(input, { target: { value: '2IT60' } });

    expect(screen.getByText('2IT60 — Logic & Set Theory')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Enter' });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith('/courses/c-1');
  });

  it('AppShell supports Ctrl+K palette toggle and collapsible rail preserving nav names', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppShell>
          <div>Workbench Body</div>
        </AppShell>
      </MemoryRouter>
    );

    // Open Command Palette via Ctrl+K
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeInTheDocument();

    // Close via Escape
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).not.toBeInTheDocument();

    // Collapse sidebar and verify all navigation links stay accessible by exact name
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(window.localStorage.getItem('aristotle.railCollapsed')).toBe('1');
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();

    for (const label of ['Dashboard', 'Courses', 'Exams', 'Catch-Up', 'Aha!', 'Archive', 'Profile']) {
      expect(screen.getByRole('link', { name: label })).toBeInTheDocument();
    }
  });

  it('AppShell auto-collapses left rail to icon mode on Study Desk routes', () => {
    render(
      <MemoryRouter initialEntries={['/sessions/sess-123']}>
        <AppShell activeQuartile={SAMPLE_QUARTILE}>
          <div>Study Desk Surface</div>
        </AppShell>
      </MemoryRouter>
    );

    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Exams' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Archive' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Current quartile week')).not.toBeInTheDocument();
  });

  it('AppShell displays the current quartile week at the top on workspace routes', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 25, 12, 0, 0)); // 2026-11-25 local -> Week 3 of 12

    render(
      <MemoryRouter initialEntries={['/courses']}>
        <AppShell activeQuartile={SAMPLE_QUARTILE}>
          <div>Courses Body</div>
        </AppShell>
      </MemoryRouter>
    );

    const topBar = screen.getByLabelText('Current quartile week');
    expect(within(topBar).getByText('Q2')).toBeInTheDocument();
    expect(within(topBar).getByText('Week 3 of 12')).toBeInTheDocument();
    expect(within(topBar).getByText('2026-11-09 – 2027-01-31')).toBeInTheDocument();
  });

  it('AppShell flags exam period in the top quartile week bar during exam weeks', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 0, 20, 10, 0, 0)); // 2027-01-20 local -> Week 11 of 12 (Exam period)

    render(
      <MemoryRouter initialEntries={['/']}>
        <AppShell activeQuartile={SAMPLE_QUARTILE}>
          <div>Dashboard Body</div>
        </AppShell>
      </MemoryRouter>
    );

    const topBar = screen.getByLabelText('Current quartile week');
    expect(within(topBar).getByText('Week 11 of 12')).toBeInTheDocument();
    expect(within(topBar).getByText('Exam period')).toBeInTheDocument();
  });

  it('getQuartileWeekInfo computes upcoming, active, exam, and ended phases accurately', () => {
    // Before start (2026-11-05 -> 4 days before 2026-11-09)
    expect(getQuartileWeekInfo(SAMPLE_QUARTILE, new Date(2026, 10, 5, 9, 0))).toMatchObject({
      phase: 'upcoming',
      weekNumber: null,
      totalWeeks: 12,
      daysUntilStart: 4,
      weekLabel: 'Starts in 4 days',
      isExamPeriod: false,
    });

    // Day 1 at 00:15 local time (should still be Week 1, never shifted by UTC offset)
    expect(getQuartileWeekInfo(SAMPLE_QUARTILE, new Date(2026, 10, 9, 0, 15))).toMatchObject({
      phase: 'active',
      weekNumber: 1,
      totalWeeks: 12,
      weekLabel: 'Week 1 of 12',
      isExamPeriod: false,
    });

    // Week 3 (2026-11-25)
    expect(getQuartileWeekInfo(SAMPLE_QUARTILE, new Date(2026, 10, 25, 16, 0))).toMatchObject({
      phase: 'active',
      weekNumber: 3,
      totalWeeks: 12,
      weekLabel: 'Week 3 of 12',
      fullLabel: 'Q2 · Week 3 of 12',
      shortLabel: 'Q2 · W3/12',
    });

    // Exam period (2027-01-18)
    expect(getQuartileWeekInfo(SAMPLE_QUARTILE, new Date(2027, 0, 18, 9, 0))).toMatchObject({
      phase: 'exam',
      weekNumber: 11,
      totalWeeks: 12,
      isExamPeriod: true,
      weekLabel: 'Week 11 of 12',
      fullLabel: 'Q2 · Week 11 of 12 · Exam period',
    });

    // Ended (2027-02-02)
    expect(getQuartileWeekInfo(SAMPLE_QUARTILE, new Date(2027, 1, 2, 9, 0))).toMatchObject({
      phase: 'ended',
      weekLabel: 'Ended',
      progressPct: 100,
    });
  });
});
