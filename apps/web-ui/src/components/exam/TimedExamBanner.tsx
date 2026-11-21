import { useEffect, useRef, useState } from 'react';
import type { AllowedAids } from '@aristotle/shared';
import {
  CheckCircle2,
  ClipboardCheck,
  Clock,
  ExternalLink,
  Lock,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { Link, useInRouterContext } from 'react-router-dom';
import type { Exam, ExamAttempt } from '../../lib/api-client.js';
import { ProvenanceBadge, type ProvenanceLectureRef } from './ProvenanceBadge.js';

export interface TimedExamBannerProps {
  exam: Pick<Exam, 'id' | 'title' | 'allowedAids' | 'durationMinutes' | 'passThreshold'>;
  attempt: ExamAttempt;
  sourceFilename?: string | null;
  sourceLectures?: ProvenanceLectureRef[];
  sourceSummary?: string | null;
  submitting?: boolean;
  onSubmitExam: (elapsedSec: number) => void;
  onOpenPostMortem?: () => void;
}

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function computeInitialElapsedSec(attempt: ExamAttempt): number {
  const startedMs = Date.parse(attempt.startedAt);
  const wallElapsed = Number.isNaN(startedMs)
    ? 0
    : Math.max(0, Math.floor((Date.now() - startedMs) / 1000));
  return Math.max(attempt.timeSpentSec ?? 0, wallElapsed);
}

function getAllowedAidsNotice(allowedAids: AllowedAids): { pill: string; notice: string } {
  switch (allowedAids) {
    case 'ClosedBook':
      return {
        pill: 'Closed Book',
        notice: 'Closed Book — Slides & hints locked until submission',
      };
    case 'FormulaSheet':
      return {
        pill: 'Formula Sheet',
        notice: 'Formula Sheet Only — Course slides & hints locked until submission',
      };
    case 'OpenBook':
    case 'Laptop':
      return {
        pill: allowedAids === 'OpenBook' ? 'Open Book' : 'Laptop',
        notice: 'Open Book / Laptop — Hints locked until submission',
      };
  }
}

export function TimedExamBanner({
  exam,
  attempt,
  sourceFilename,
  sourceLectures,
  sourceSummary,
  submitting = false,
  onSubmitExam,
  onOpenPostMortem,
}: TimedExamBannerProps) {
  const inRouter = useInRouterContext();
  const isInProgress = attempt.status === 'InProgress';
  const [elapsedSec, setElapsedSec] = useState<number>(() => computeInitialElapsedSec(attempt));

  const hasAutoSubmittedRef = useRef(false);
  const onSubmitRef = useRef(onSubmitExam);
  onSubmitRef.current = onSubmitExam;

  useEffect(() => {
    hasAutoSubmittedRef.current = false;
    setElapsedSec(computeInitialElapsedSec(attempt));
  }, [attempt.id, attempt.status, attempt.startedAt, attempt.timeSpentSec]);

  useEffect(() => {
    if (!isInProgress) return;
    const id = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [isInProgress]);

  const remainingSec = Math.max(0, attempt.durationLimitSec - elapsedSec);

  useEffect(() => {
    if (
      isInProgress &&
      remainingSec === 0 &&
      !submitting &&
      !hasAutoSubmittedRef.current
    ) {
      hasAutoSubmittedRef.current = true;
      onSubmitRef.current(attempt.durationLimitSec);
    }
  }, [isInProgress, remainingSec, submitting, attempt.durationLimitSec]);

  const aidsMeta = getAllowedAidsNotice(exam.allowedAids);
  const isLowTime = isInProgress && remainingSec > 0 && remainingSec <= 300;

  if (!isInProgress) {
    const scorePct =
      attempt.scoreObtained !== null && attempt.scoreMax !== null && attempt.scoreMax > 0
        ? Math.round((attempt.scoreObtained / attempt.scoreMax) * 100)
        : null;

    return (
      <section
        aria-label="Exam submission confirmation"
        data-testid="timed-exam-banner"
        className="desk-pane px-4 py-3 flex flex-wrap items-center justify-between gap-3"
        style={{
          backgroundColor: 'var(--accent-emerald-soft)',
          borderColor: 'color-mix(in srgb, var(--accent-emerald) 40%, transparent)',
        }}
      >
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <CheckCircle2
            className="w-4 h-4 shrink-0"
            style={{ color: 'var(--accent-emerald)' }}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold" style={{ color: 'var(--ink-primary)' }}>
                Exam Submitted — Grading &amp; Error Post-Mortem Unlocked
              </span>
              <ProvenanceBadge
                provenance={attempt.provenance}
                sourceFilename={sourceFilename}
                sourceLectures={sourceLectures}
                sourceSummary={sourceSummary}
                compact
              />
            </div>
            <div
              className="flex flex-wrap items-center gap-2 text-[11px] mt-0.5"
              style={{ color: 'var(--ink-secondary)' }}
            >
              <span>{exam.title}</span>
              <span>· Time spent {formatCountdown(attempt.timeSpentSec)}</span>
              {attempt.scoreObtained !== null && attempt.scoreMax !== null && (
                <span className="font-mono-code font-semibold" style={{ color: 'var(--accent-emerald)' }}>
                  · Score {attempt.scoreObtained} / {attempt.scoreMax}
                  {scorePct !== null ? ` (${scorePct}%)` : ''}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenPostMortem && (
            <button
              type="button"
              onClick={onOpenPostMortem}
              className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
            >
              <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
              {attempt.status === 'Graded' ? 'View Error Post-Mortem' : 'Open Error Post-Mortem'}
            </button>
          )}
          {inRouter ? (
            <Link
              to={`/exams/${exam.id}`}
              className="desk-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 text-xs no-underline"
            >
              Exam Hub
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </Link>
          ) : (
            <a
              href={`/exams/${exam.id}`}
              className="desk-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 text-xs no-underline"
            >
              Exam Hub
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </a>
          )}
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Timed exam proctor banner"
      data-testid="timed-exam-banner"
      className="desk-pane px-4 py-3 flex flex-wrap items-center justify-between gap-3"
      style={{
        backgroundColor: isLowTime ? 'var(--accent-amber-soft)' : 'var(--bg-pane-elevated)',
        borderColor: isLowTime
          ? 'color-mix(in srgb, var(--accent-amber) 50%, transparent)'
          : 'color-mix(in srgb, var(--accent-indigo) 45%, var(--border-strong))',
      }}
    >
      <div className="flex flex-wrap items-center gap-3 min-w-0">
        {/* Live Countdown Clock */}
        <div
          aria-label="Exam countdown timer"
          data-testid="timed-exam-countdown"
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg font-mono-code text-sm font-bold shrink-0"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            border: isLowTime
              ? '1px solid var(--accent-amber)'
              : '1px solid color-mix(in srgb, var(--accent-indigo) 45%, var(--border-strong))',
            color: isLowTime ? 'var(--accent-amber)' : 'var(--ink-primary)',
          }}
        >
          <Clock
            className="w-4 h-4"
            style={{ color: isLowTime ? 'var(--accent-amber)' : 'var(--accent-indigo)' }}
            aria-hidden="true"
          />
          <span>{formatCountdown(remainingSec)}</span>
        </div>

        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold" style={{ color: 'var(--ink-primary)' }}>
              {exam.title}
            </span>
            <ProvenanceBadge
              provenance={attempt.provenance}
              sourceFilename={sourceFilename}
              sourceLectures={sourceLectures}
              sourceSummary={sourceSummary}
            />
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium"
              style={{
                backgroundColor: 'var(--accent-amber-soft)',
                color: 'var(--accent-amber)',
              }}
            >
              <Lock className="w-3 h-3" aria-hidden="true" />
              {aidsMeta.pill}
            </span>
          </div>

          <p
            className="text-xs m-0 inline-flex items-center gap-1.5"
            style={{ color: 'var(--ink-secondary)' }}
          >
            <ShieldAlert
              className="w-3.5 h-3.5 shrink-0"
              style={{ color: 'var(--accent-amber)' }}
              aria-hidden="true"
            />
            <span>{aidsMeta.notice}</span>
          </p>
        </div>
      </div>

      <button
        type="button"
        disabled={submitting}
        onClick={() => onSubmitExam(Math.min(attempt.durationLimitSec, elapsedSec))}
        className="desk-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs cursor-pointer shrink-0"
      >
        <Send className="w-3.5 h-3.5" aria-hidden="true" />
        {submitting ? 'Submitting Exam…' : 'Submit Exam & Unlock Grading'}
      </button>
    </section>
  );
}
