import { AlertTriangle, Pause, Square } from 'lucide-react';
import { ModalShell } from '../ModalShell.js';

export interface EndSessionConfirmModalProps {
  open: boolean;
  isPaused: boolean;
  endingSession?: boolean;
  pausingSession?: boolean;
  onCancel: () => void;
  onPauseInstead: () => void;
  onConfirmEnd: () => void;
}

export function EndSessionConfirmModal({
  open,
  isPaused,
  endingSession = false,
  pausingSession = false,
  onCancel,
  onPauseInstead,
  onConfirmEnd,
}: EndSessionConfirmModalProps) {
  const busy = endingSession || pausingSession;

  return (
    <ModalShell
      open={open}
      onClose={busy ? undefined : onCancel}
      title="End & Wrap Up Session?"
      titleId="end-session-confirm-title"
      closeLabel="Cancel ending session"
      maxWidthClass="max-w-md"
      closeOnEscape={!busy}
      closeOnBackdrop={!busy}
      showCloseButton={!busy}
      headerExtra={
        <div
          className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded mb-1.5"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            color: 'var(--accent-amber)',
          }}
        >
          <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Cannot Be Reopened</span>
        </div>
      }
      footer={
        <>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="desk-btn-ghost px-3 py-1.5 text-xs cursor-pointer"
          >
            Cancel
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onPauseInstead}
              className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
              style={{
                borderColor: 'color-mix(in srgb, var(--accent-primary) 50%, var(--border-strong))',
                color: 'var(--accent-primary)',
              }}
            >
              <Pause className="w-3.5 h-3.5" aria-hidden="true" />
              {pausingSession ? 'Pausing…' : isPaused ? 'Keep Paused' : 'Pause Instead'}
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={onConfirmEnd}
              className="desk-btn-danger inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
            >
              <Square className="w-3 h-3" aria-hidden="true" />
              {endingSession ? 'Wrapping Up…' : 'Confirm End & Wrap Up'}
            </button>
          </div>
        </>
      }
    >
      <div className="space-y-3.5">
        <div
          className="rounded-md px-3.5 py-3 text-xs flex items-start gap-2.5 leading-relaxed"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            border: '1px solid color-mix(in srgb, var(--accent-amber) 35%, transparent)',
            color: 'var(--ink-primary)',
          }}
        >
          <AlertTriangle
            className="w-4 h-4 shrink-0 mt-0.5"
            style={{ color: 'var(--accent-amber)' }}
            aria-hidden="true"
          />
          <div className="space-y-1">
            <p className="font-semibold m-0">
              This session cannot be continued once wrapped up.
            </p>
            <p className="m-0" style={{ color: 'var(--ink-secondary)' }}>
              Ending now permanently marks the session as completed, locks the tutor chat, finalizes
              your focus timer, and exports your Markdown study note.
            </p>
          </div>
        </div>

        <div className="desk-pane-subtle px-3.5 py-3 text-xs flex items-start gap-2.5 leading-relaxed">
          <Pause
            className="w-4 h-4 shrink-0 mt-0.5"
            style={{ color: 'var(--accent-primary)' }}
            aria-hidden="true"
          />
          <div className="space-y-0.5">
            <p className="font-medium m-0" style={{ color: 'var(--ink-primary)' }}>
              {isPaused ? 'This session is currently paused.' : 'Need a break instead?'}
            </p>
            <p className="m-0" style={{ color: 'var(--ink-muted)' }}>
              {isPaused
                ? 'Keep it paused if you want to return and continue this conversation later.'
                : 'Pause the session to stop the focus timer and keep your transcript open so you can resume right where you left off.'}
            </p>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}
