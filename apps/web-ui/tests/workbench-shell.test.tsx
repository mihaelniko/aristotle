import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../src/components/AppShell.js';
import { CommandPalette } from '../src/components/CommandPalette.js';
import { ModalShell } from '../src/components/ModalShell.js';

afterEach(() => {
  window.localStorage.clear();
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
        <AppShell>
          <div>Study Desk Surface</div>
        </AppShell>
      </MemoryRouter>
    );

    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Exams' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Archive' })).toBeInTheDocument();
  });
});
