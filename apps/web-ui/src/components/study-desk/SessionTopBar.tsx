import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  ListChecks,
  Pause,
  Play,
  Square,
} from 'lucide-react';
import { Link, useInRouterContext } from 'react-router-dom';
import {
  ALLOWED_STAGE_TRANSITIONS,
  type SessionMode,
  type SessionStage,
  type SessionStatus,
} from '@aristotle/shared';
import type { WsConnectionState } from '../../lib/api-client.js';

export interface SessionTopBarProps {
  courseId?: string;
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
  agendaCount?: number;
  agendaSolidCount?: number;
  textScale?: number;
  minTextScale?: number;
  maxTextScale?: number;
  onDecreaseTextSize?: () => void;
  onIncreaseTextSize?: () => void;
  onResetTextSize?: () => void;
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

export function formatFocusDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function SessionTopBar({
  courseId,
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
  agendaCount = 0,
  agendaSolidCount = 0,
  textScale = 1,
  minTextScale = 0.8,
  maxTextScale = 1.6,
  onDecreaseTextSize,
  onIncreaseTextSize,
  onResetTextSize,
  connectionState,
  endingSession = false,
}: SessionTopBarProps) {
  const inRouter = useInRouterContext();
  const isPaused = status === 'Paused';
  const isCompleted = status === 'Completed' || status === 'Abandoned';
  const isAssignmentCoach = mode === 'AssignmentCoach';
  const isCustomTextScale = Math.abs(textScale - 1) >= 0.001;
  const modeDisplay = isAssignmentCoach
    ? `Assignment Coach • Hint Tier ${hintTier}/4`
    : (MODE_LABELS[mode] ?? mode);
  const stageDisplay = STAGE_LABELS[stage] ?? stage;
  const availableNextStages = ALLOWED_STAGE_TRANSITIONS[stage as SessionStage] ?? [];

  return (
    <div
      className="min-h-11 px-3 sm:px-4 py-1.5 border-b flex flex-wrap items-center justify-between gap-2.5 shrink-0"
      style={{
        backgroundColor: 'var(--bg-pane)',
        borderColor: 'var(--border-subtle)',
      }}
      aria-label="Study session top bar"
    >
      {/* Left: Back, Course, Mode/Hint Tier, Stage, Connection */}
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        {courseId && inRouter && (
          <Link
            to={`/courses/${courseId}`}
            aria-label="Back to course"
            title={courseName ? `Back to ${courseName}` : 'Back to course'}
            className="desk-btn-ghost p-1 no-underline inline-flex items-center justify-center"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        )}

        <span
          className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono-code font-semibold"
          style={{
            backgroundColor: 'var(--accent-primary-soft)',
            color: 'var(--accent-primary)',
            border: '1px solid color-mix(in srgb, var(--accent-primary) 28%, transparent)',
          }}
          title={courseName}
        >
          {courseCode}
        </span>

        <span
          className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium"
          style={{
            backgroundColor: isAssignmentCoach ? 'var(--accent-sky-soft)' : 'var(--bg-pane-elevated)',
            color: isAssignmentCoach ? 'var(--accent-sky)' : 'var(--ink-secondary)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          {modeDisplay}
        </span>

        {onStageChange && !isCompleted && availableNextStages.length > 0 ? (
          <label className="inline-flex items-center text-xs" style={{ color: 'var(--ink-muted)' }}>
            <span className="sr-only">Session stage</span>
            <select
              aria-label="Session stage"
              value={stage}
              onChange={(e) => onStageChange(e.target.value as SessionStage)}
              className="desk-input py-0.5 px-2 text-xs font-medium"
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
            className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium"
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
            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium"
            style={{
              backgroundColor:
                connectionState === 'open' ? 'var(--accent-emerald-soft)' : 'var(--accent-amber-soft)',
              color: connectionState === 'open' ? 'var(--accent-emerald)' : 'var(--accent-amber)',
            }}
          >
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{
                backgroundColor:
                  connectionState === 'open' ? 'var(--accent-emerald)' : 'var(--accent-amber)',
              }}
              aria-hidden="true"
            />
            {connectionState === 'open' ? 'Live' : connectionState}
          </span>
        )}
      </div>

      {/* Right: Focus timer, idle status, pause/resume, agenda, end */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded font-mono-code text-xs font-medium tabular-nums"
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
            className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium"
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
            className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium"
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
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium"
            style={{
              backgroundColor: 'var(--accent-emerald-soft)',
              color: 'var(--accent-emerald)',
            }}
          >
            <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
            Completed
          </span>
        )}

        {!isCompleted && (
          <button
            type="button"
            onClick={onTogglePause}
            className="desk-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs cursor-pointer"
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

        {onDecreaseTextSize && onIncreaseTextSize && (
          <div
            role="group"
            aria-label="Study session text size"
            className="inline-flex items-center rounded border px-0.5 py-0.5"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <button
              type="button"
              onClick={onDecreaseTextSize}
              disabled={textScale <= minTextScale + 0.001}
              aria-label="Decrease text size"
              title="Decrease text size"
              className="desk-btn-ghost inline-flex items-center justify-center h-6 px-1.5 text-[11px] font-medium leading-none cursor-pointer"
            >
              A−
            </button>
            <button
              type="button"
              onClick={onResetTextSize}
              disabled={!onResetTextSize}
              aria-label="Reset text size"
              title={
                isCustomTextScale
                  ? `Text size: ${Math.round(textScale * 100)}% — click to reset to 100%`
                  : 'Text size: 100% (Default)'
              }
              className="desk-btn-ghost font-mono-code text-[11px] min-w-[2.65rem] h-6 px-1 text-center leading-none tabular-nums cursor-pointer"
              style={{
                color: isCustomTextScale ? 'var(--accent-primary)' : 'var(--ink-secondary)',
              }}
            >
              {Math.round(textScale * 100)}%
            </button>
            <button
              type="button"
              onClick={onIncreaseTextSize}
              disabled={textScale >= maxTextScale - 0.001}
              aria-label="Increase text size"
              title="Increase text size"
              className="desk-btn-ghost inline-flex items-center justify-center h-6 px-1.5 text-[11px] font-medium leading-none cursor-pointer"
            >
              A+
            </button>
          </div>
        )}

        {onToggleAgenda && (
          <button
            type="button"
            onClick={onToggleAgenda}
            aria-expanded={agendaOpen}
            className="desk-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs cursor-pointer"
            style={
              agendaOpen
                ? {
                    borderColor: 'var(--accent-primary)',
                    backgroundColor: 'var(--accent-primary-soft)',
                    color: 'var(--accent-primary)',
                  }
                : undefined
            }
          >
            <ListChecks className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Agenda</span>
            {agendaCount > 0 && (
              <span
                className="font-mono-code text-[10px] tabular-nums px-1 py-0.2 rounded"
                style={{
                  backgroundColor: agendaOpen
                    ? 'color-mix(in srgb, var(--accent-primary) 18%, transparent)'
                    : 'var(--bg-canvas)',
                  color: agendaOpen ? 'var(--accent-primary)' : 'var(--ink-secondary)',
                }}
              >
                {agendaSolidCount}/{agendaCount}
              </span>
            )}
          </button>
        )}

        <button
          type="button"
          disabled={isCompleted || endingSession}
          onClick={onEndSession}
          className="desk-btn-primary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs cursor-pointer"
        >
          <Square className="w-3 h-3" aria-hidden="true" />
          {endingSession ? 'Wrapping Up…' : 'End & Wrap Up'}
        </button>
      </div>
    </div>
  );
}
