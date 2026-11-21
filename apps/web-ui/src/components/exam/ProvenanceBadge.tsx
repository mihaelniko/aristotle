import type { ExamAttemptProvenance } from '@aristotle/shared';
import { FileCheck2, FlaskConical } from 'lucide-react';

export interface ProvenanceLectureRef {
  weekNumber: number;
  title: string;
}

export interface ProvenanceBadgeProps {
  provenance: ExamAttemptProvenance;
  sourceFilename?: string | null;
  sourceLectures?: ProvenanceLectureRef[];
  sourceSummary?: string | null;
  compact?: boolean;
  className?: string;
}

export function formatProvenanceText(props: {
  provenance: ExamAttemptProvenance;
  sourceFilename?: string | null;
  sourceLectures?: ProvenanceLectureRef[];
  sourceSummary?: string | null;
  compact?: boolean;
}): { label: string; fullTitle: string } {
  if (props.provenance === 'PastExam') {
    const fullTitle = props.sourceFilename
      ? `Past Exam (Source: ${props.sourceFilename})`
      : 'Past Exam';
    return {
      label: props.compact ? 'Past Exam' : fullTitle,
      fullTitle,
    };
  }

  let fullTitle = 'Synthetic Practice';
  if (props.sourceLectures && props.sourceLectures.length > 0) {
    const refs = props.sourceLectures
      .map((l) => `W${l.weekNumber} ${l.title}`)
      .join(', ');
    fullTitle = `Synthetic Practice (Grounded in Lectures ${refs})`;
  } else if (props.sourceSummary && props.sourceSummary.trim().length > 0) {
    const summary = props.sourceSummary.trim();
    fullTitle = summary.startsWith('Synthetic Practice')
      ? summary
      : `Synthetic Practice (Grounded in ${summary})`;
  }

  return {
    label: props.compact ? 'Synthetic Practice' : fullTitle,
    fullTitle,
  };
}

export function ProvenanceBadge({
  provenance,
  sourceFilename,
  sourceLectures,
  sourceSummary,
  compact = false,
  className = '',
}: ProvenanceBadgeProps) {
  const { label, fullTitle } = formatProvenanceText({
    provenance,
    sourceFilename,
    sourceLectures,
    sourceSummary,
    compact,
  });

  if (provenance === 'PastExam') {
    return (
      <span
        data-provenance="PastExam"
        title={fullTitle}
        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold leading-tight max-w-full ${className}`}
        style={{
          backgroundColor: 'var(--accent-emerald-soft)',
          color: 'var(--accent-emerald)',
          border: '1px solid color-mix(in srgb, var(--accent-emerald) 45%, transparent)',
        }}
      >
        <FileCheck2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{label}</span>
      </span>
    );
  }

  return (
    <span
      data-provenance="Synthetic"
      title={fullTitle}
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold leading-tight max-w-full ${className}`}
      style={{
        backgroundColor: 'var(--accent-violet-soft)',
        color: 'var(--accent-violet)',
        border: '1px dashed color-mix(in srgb, var(--accent-violet) 55%, transparent)',
      }}
    >
      <FlaskConical className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{label}</span>
    </span>
  );
}
