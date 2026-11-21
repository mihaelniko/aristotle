import {
  CheckCircle2,
  Clock,
  ListChecks,
  Pause,
  Play,
  Square,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { SessionMode, SessionStage, SessionStatus } from '@aristotle/shared';
import type { WsConnectionState } from '../../lib/api-client.js';

export interface SessionTopBarProps {
  courseCode: string;
  courseName?: string;
  mode: SessionMode | string;
  hintTier?: number;
  stage: SessionStage | string;
  activeFocusSec: number;
  status: SessionStatus | string;
  autoPausedIdle?: boolean;
  onTogglePause: () => void;
  onEndSession: () => void;
  onStageChange?: (nextStage: SessionStage) => void;
  onToggleAgenda?: () => void;
  agendaOpen?: boolean;
  connectionState?: WsConnectionState;
  endingSession?: boolean;
}

const MODE_LABELS: Record<string, string> = {
  LectureLearning: 'Lecture Learning',
  AssignmentCoach: 'Assignment Coach',
  ExamPrepCoached: 'Exam Prep (Coached)',
  ExamPrepTimedSimulation: 'Exam Timed Simulation',
  LowEnergyWin: 'Low-Energy Win',
  CatchUpTriage: 'Catch-Up Triage',
};

const STAGE_LABELS: Record<string, string> = {
  Setup: 'Setup',
  WarmUp: 'Warm-Up',
  CoreWork: 'Core Work',
  MasteryGate: 'Mastery Gate',
  NewsIntake: 'News Intake',
  WrapUp: 'Wrap-Up',
};

const NEXT_STAGE_MAP: Partial<Record<SessionStage, SessionStage[]>> = {
  Setup: ['WarmUp', 'CoreWork', 'NewsIntake'],
  WarmUp: ['CoreWork', 'NewsIntake'],
  CoreWork: ['MasteryGate', 'NewsIntake'],
  MasteryGate: ['CoreWork', 'NewsIntake'],
  NewsIntake: ['WrapUp'],
};

export function formatFocusDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function SessionTopBar({
  courseCode,
  courseName,
  mode,
  hintTier = 0,
  stage,
  activeFocusSec,
  status,
  autoPausedIdle = false,
  onTogglePause,
  onEndSession,
  onStageChange,
  onToggleAgenda,
  agendaOpen = false,
  connectionState,
  endingSession = false,
}: SessionTopBarProps) {
  const isPaused = status === 'Paused';
  const isCompleted = status === 'Completed' || status === 'Abandoned';
  const isAssignmentCoach = mode === 'AssignmentCoach';
  const modeDisplay = isAssignmentCoach
    ? `Assignment Coach • Hint Tier ${hintTier}/4`
    : (MODE_LABELS[mode] ?? mode);
  const stageDisplay = STAGE_LABELS[stage] ?? stage;
  const availableNextStages = NEXT_STAGE_MAP[stage as SessionStage] ?? [];

  return (
    <div
      className="desk-pane px-4 py-2.5 flex flex-wrap items-center justify-between gap-3"
      aria-label="Study session top bar"
    >
      {/* Left: Course, Mode/Hint Tier, Stage */}
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <span
          className="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-mono-code font-semibold tracking-wide"
          style={{
            backgroundColor: 'var(--accent-indigo-soft)',
            color: 'var(--accent-indigo)',
            border: '1px solid color-mix(in srgb, var(--accent-indigo) 35%, transparent)',
          }}
          title={courseName}
        >
          {courseCode}
        </span>

        <span
          className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium"
          style={{
            backgroundColor: isAssignmentCoach ? 'var(--accent-sky-soft)' : 'var(--bg-pane-elevated)',
            color: isAssignmentCoach ? 'var(--accent-sky)' : 'var(--ink-secondary)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          {modeDisplay}
        </span>

        {onStageChange && !isCompleted && availableNextStages.length > 0 ? (
          <label className="inline-flex items-center gap-1.5 text-xs" style={{ color: 'var(--ink-muted)' }}>
            <span className="sr-only">Session stage</span>
            <select
              aria-label="Session stage"
              value={stage}
              onChange={(e) => onStageChange(e.target.value as SessionStage)}
              className="desk-input py-1 px-2 text-xs font-medium"
            >
              <option value={stage}>{stageDisplay}</option>
              {availableNextStages.map((next) => (
                <option key={next} value={next}>
                  → {STAGE_LABELS[next] ?? next}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span
            className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium"
            style={{
              backgroundColor: 'var(--bg-pane-elevated)',
              color: 'var(--ink-muted)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            Stage: {stageDisplay}
          </span>
        )}

        {connectionState && connectionState !== 'idle' && (
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium"
            style={{
              backgroundColor:
                connectionState === 'open' ? 'var(--accent-emerald-soft)' : 'var(--accent-amber-soft)',
              color: connectionState === 'open' ? 'var(--accent-emerald)' : 'var(--accent-amber)',
            }}
          >
            {connectionState === 'open' ? (
              <Wifi className="w-3 h-3" aria-hidden="true" />
            ) : (
              <WifiOff className="w-3 h-3" aria-hidden="true" />
            )}
            {connectionState === 'open' ? 'Live' : connectionState}
          </span>
        )}
      </div>

      {/* Right: Focus timer, idle status, pause/resume, agenda, end */}
      <div className="flex flex-wrap items-center gap-2">
        <div
          className="inline-flex items-center gap-2 px-3 py-1 rounded-lg font-mono-code text-xs font-semibold"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            border: '1px solid var(--border-subtle)',
            color: 'var(--ink-primary)',
          }}
          aria-label="Active focus timer"
        >
          <Clock
            className="w-3.5 h-3.5"
            style={{
              color: isPaused ? 'var(--accent-amber)' : 'var(--accent-emerald)',
            }}
            aria-hidden="true"
          />
          <span>{formatFocusDuration(activeFocusSec)}</span>
        </div>

        {isPaused && autoPausedIdle && (
          <span
            className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium"
            style={{
              backgroundColor: 'var(--accent-amber-soft)',
              color: 'var(--accent-amber)',
            }}
          >
            Paused (Idle)
          </span>
        )}

        {isPaused && !autoPausedIdle && (
          <span
            className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium"
            style={{
              backgroundColor: 'var(--bg-pane-elevated)',
              color: 'var(--ink-muted)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            Paused
          </span>
        )}

        {isCompleted && (
          <span
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium"
            style={{
              backgroundColor: 'var(--accent-emerald-soft)',
              color: 'var(--accent-emerald)',
            }}
          >
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
            Completed
          </span>
        )}

        {!isCompleted && (
          <button
            type="button"
            onClick={onTogglePause}
            className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
          >
            {isPaused ? (
              <>
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                Resume Session
              </>
            ) : (
              <>
                <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                Pause
              </>
            )}
          </button>
        )}

        {onToggleAgenda && (
          <button
            type="button"
            onClick={onToggleAgenda}
            aria-expanded={agendaOpen}
            className="desk-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs cursor-pointer"
            style={
              agendaOpen
                ? {
                    borderColor: 'var(--accent-indigo)',
                    color: 'var(--accent-indigo)',
                  }
                : undefined
            }
          >
            <ListChecks className="w-3.5 h-3.5" aria-hidden="true" />
            Agenda
          </button>
        )}

        <button
          type="button"
          disabled={isCompleted || endingSession}
          onClick={onEndSession}
          className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
        >
          <Square className="w-3 h-3" aria-hidden="true" />
          {endingSession ? 'Wrapping Up…' : 'End & Wrap Up'}
        </button>
      </div>
    </div>
  );
}
