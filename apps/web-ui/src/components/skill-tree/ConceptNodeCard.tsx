import type { ComponentType } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { ConceptNodeDto, MasteryState } from '@aristotle/shared';
import {
  AlertCircle,
  CheckCircle2,
  Circle,
  CircleDot,
  Sparkles,
} from 'lucide-react';
import { FSRS_CLIENT_REFRESH_THRESHOLD } from './layout.js';

export interface MasteryVisualMeta {
  state: MasteryState;
  label: string;
  colorVar: string;
  borderStyle: 'solid' | 'dashed' | 'double';
  icon: ComponentType<{ className?: string; style?: React.CSSProperties; 'aria-hidden'?: boolean }>;
}

export const MASTERY_VISUAL_META: Record<MasteryState, MasteryVisualMeta> = {
  Untouched: {
    state: 'Untouched',
    label: 'Untouched',
    colorVar: 'var(--mastery-untouched)',
    borderStyle: 'solid',
    icon: Circle,
  },
  Exposed: {
    state: 'Exposed',
    label: 'Exposed',
    colorVar: 'var(--mastery-exposed)',
    borderStyle: 'solid',
    icon: CircleDot,
  },
  Shaky: {
    state: 'Shaky',
    label: 'Shaky',
    colorVar: 'var(--mastery-shaky)',
    borderStyle: 'dashed',
    icon: AlertCircle,
  },
  Solid: {
    state: 'Solid',
    label: 'Solid',
    colorVar: 'var(--mastery-solid)',
    borderStyle: 'solid',
    icon: CheckCircle2,
  },
  ExamReady: {
    state: 'ExamReady',
    label: 'Exam-Ready',
    colorVar: 'var(--mastery-exam-ready)',
    borderStyle: 'double',
    icon: Sparkles,
  },
};

export interface ConceptNodeCardData extends Record<string, unknown> {
  concept: ConceptNodeDto;
  weekNumber: number | null;
  needsRefresh: boolean;
  retrievability?: number | null;
  selected?: boolean;
}

export type ConceptFlowNode = Node<ConceptNodeCardData, 'concept'>;

export function formatSlidePageCitation(
  start?: number | null,
  end?: number | null
): string | null {
  if (start == null) return null;
  if (end != null && end !== start) {
    return `p.${start}–${end}`;
  }
  return `p.${start}`;
}

export function ConceptNodeCard({ data, selected }: NodeProps<ConceptFlowNode>) {
  const { concept, weekNumber, needsRefresh } = data;
  const meta = MASTERY_VISUAL_META[concept.masteryState] ?? MASTERY_VISUAL_META.Untouched;
  const Icon = meta.icon;
  const isSelected = Boolean(selected || data.selected);
  const pageCitation = formatSlidePageCitation(concept.sourcePageStart, concept.sourcePageEnd);
  const highYield = (concept.examYieldWeight ?? 1) >= 1.5;
  const rawRetrievability =
    data.retrievability !== undefined ? data.retrievability : (concept.retrievability ?? null);
  const finiteRetrievability =
    typeof rawRetrievability === 'number' && Number.isFinite(rawRetrievability)
      ? Math.min(1, Math.max(0, rawRetrievability))
      : null;
  const retentionPct =
    finiteRetrievability !== null ? Math.round(finiteRetrievability * 100) : null;
  const isRetentionLow =
    needsRefresh ||
    (finiteRetrievability !== null && finiteRetrievability < FSRS_CLIENT_REFRESH_THRESHOLD);

  return (
    <div
      data-concept-id={concept.id}
      data-mastery-state={concept.masteryState}
      data-needs-refresh={needsRefresh ? 'true' : 'false'}
      className={[
        'w-[236px] rounded-xl px-3.5 py-2.5 text-left transition-shadow cursor-pointer select-none',
        needsRefresh ? 'needs-refresh-ring' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{
        backgroundColor: 'var(--bg-pane)',
        borderWidth: meta.borderStyle === 'double' ? '3px' : '1.5px',
        borderStyle: meta.borderStyle,
        borderColor: isSelected ? 'var(--accent-indigo)' : meta.colorVar,
        color: 'var(--ink-primary)',
      }}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!w-2.5 !h-2.5 !border-2"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: meta.colorVar,
        }}
      />

      <div className="flex items-center justify-between gap-1.5 mb-1.5">
        <span
          className="inline-flex items-center gap-1 text-[11px] font-semibold px-1.5 py-0.5 rounded"
          style={{
            backgroundColor: `color-mix(in srgb, ${meta.colorVar} 16%, transparent)`,
            color: meta.colorVar,
          }}
        >
          <Icon className="w-3 h-3 shrink-0" aria-hidden />
          {meta.label}
        </span>

        <div className="flex items-center gap-1 shrink-0">
          {weekNumber !== null && (
            <span
              className="font-mono-code text-[10px] px-1.5 py-0.5 rounded"
              style={{
                backgroundColor: 'var(--bg-pane-elevated)',
                color: 'var(--ink-muted)',
              }}
            >
              W{weekNumber}
            </span>
          )}
          {pageCitation && (
            <span
              className="font-mono-code text-[10px] px-1.5 py-0.5 rounded"
              style={{
                backgroundColor: 'var(--bg-pane-elevated)',
                color: 'var(--ink-secondary)',
              }}
            >
              {pageCitation}
            </span>
          )}
        </div>
      </div>

      <p
        className="text-xs font-semibold leading-snug line-clamp-2"
        style={{ color: 'var(--ink-primary)' }}
      >
        {concept.title}
      </p>

      {(needsRefresh || highYield || retentionPct !== null) && (
        <div className="flex flex-wrap items-center gap-1.5 mt-2">
          {needsRefresh && (
            <span
              className="inline-flex items-center text-[10px] font-medium px-1.5 py-0.5 rounded"
              style={{
                backgroundColor: 'var(--accent-amber-soft)',
                color: 'var(--accent-amber)',
              }}
            >
              Needs Refresh
            </span>
          )}
          {retentionPct !== null && (
            <span
              className="inline-flex items-center font-mono-code text-[10px] font-medium px-1.5 py-0.5 rounded"
              style={{
                backgroundColor: isRetentionLow
                  ? 'var(--accent-amber-soft)'
                  : 'var(--bg-pane-elevated)',
                color: isRetentionLow ? 'var(--accent-amber)' : 'var(--ink-secondary)',
              }}
            >
              {retentionPct}% retention
            </span>
          )}
          {highYield && (
            <span
              className="inline-flex items-center text-[10px] font-medium px-1.5 py-0.5 rounded"
              style={{
                backgroundColor: 'var(--accent-violet-soft)',
                color: 'var(--accent-violet)',
              }}
            >
              High Yield
            </span>
          )}
        </div>
      )}

      <Handle
        type="source"
        position={Position.Right}
        className="!w-2.5 !h-2.5 !border-2"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: meta.colorVar,
        }}
      />
    </div>
  );
}
