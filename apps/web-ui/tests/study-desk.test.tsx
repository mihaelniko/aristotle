import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import mermaid from 'mermaid';
import { RichTutorMessage } from '../src/components/study-desk/RichTutorMessage.js';
import { AcademicProposalCard } from '../src/components/study-desk/AcademicProposalCard.js';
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
  vi.clearAllMocks();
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
});
