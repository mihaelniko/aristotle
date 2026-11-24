import {
  AlertCircle,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Eye,
  FileText,
} from 'lucide-react';
import type { MasteryState } from '@aristotle/shared';

export interface AgendaConceptItem {
  id: string;
  title: string;
  masteryState: MasteryState;
  sourcePageStart?: number | null;
  sourcePageEnd?: number | null;
  sourceAssetId?: string | null;
}

export interface ConceptAgendaDrawerProps {
  concepts: AgendaConceptItem[];
  open: boolean;
  onToggle: () => void;
  onJumpToPage?: (pageNumber: number, assetId?: string | null) => void;
}

const MASTERY_META: Record<
  MasteryState,
  { label: string; colorVar: string; Icon: typeof Circle }
> = {
  Untouched: {
    label: 'Untouched',
    colorVar: 'var(--mastery-untouched)',
    Icon: Circle,
  },
  Exposed: {
    label: 'Exposed',
    colorVar: 'var(--mastery-exposed)',
    Icon: Eye,
  },
  Shaky: {
    label: 'Shaky',
    colorVar: 'var(--mastery-shaky)',
    Icon: AlertCircle,
  },
  Solid: {
    label: 'Solid',
    colorVar: 'var(--mastery-solid)',
    Icon: CheckCircle2,
  },
  ExamReady: {
    label: 'ExamReady',
    colorVar: 'var(--mastery-exam-ready)',
    Icon: Award,
  },
};

export function ConceptAgendaDrawer({
  concepts,
  open,
  onToggle,
  onJumpToPage,
}: ConceptAgendaDrawerProps) {
  const solidCount = concepts.filter(
    (c) => c.masteryState === 'Solid' || c.masteryState === 'ExamReady'
  ).length;

  return (
    <section
      aria-label="Session concept agenda"
      className="border-b shrink-0"
      style={{ borderColor: 'var(--border-subtle)' }}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full px-4 py-2 flex items-center justify-between text-xs font-medium cursor-pointer transition-colors"
        style={{ backgroundColor: 'var(--bg-rail)', color: 'var(--ink-primary)' }}
      >
        <span className="inline-flex items-center gap-1.5">
          {open ? (
            <ChevronDown className="w-3.5 h-3.5" style={{ color: 'var(--ink-muted)' }} aria-hidden="true" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5" style={{ color: 'var(--ink-muted)' }} aria-hidden="true" />
          )}
          Session Agenda &amp; Atomic Concepts
        </span>
        <span className="font-mono-code text-[11px] tabular-nums" style={{ color: 'var(--ink-muted)' }}>
          {solidCount}/{concepts.length} Solid+
        </span>
      </button>

      {open && (
        <div
          className="max-h-52 overflow-y-auto border-t"
          style={{
            backgroundColor: 'var(--bg-pane)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          {concepts.length === 0 ? (
            <p className="px-4 py-3 text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
              No atomic concepts queued yet. Ask Aristotle to decompose this lecture&apos;s slides
              as you go.
            </p>
          ) : (
            <ul
              className="divide-y m-0 p-0 list-none"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {concepts.map((concept) => {
                const meta = MASTERY_META[concept.masteryState] ?? MASTERY_META.Untouched;
                const Icon = meta.Icon;
                const pageLabel =
                  concept.sourcePageStart != null
                    ? concept.sourcePageEnd && concept.sourcePageEnd !== concept.sourcePageStart
                      ? `p.${concept.sourcePageStart}-${concept.sourcePageEnd}`
                      : `p.${concept.sourcePageStart}`
                    : null;

                return (
                  <li
                    key={concept.id}
                    className="wb-row flex items-center justify-between gap-2 px-4 py-2 text-xs"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <span className="truncate font-medium" style={{ color: 'var(--ink-primary)' }}>
                      {concept.title}
                    </span>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {pageLabel && concept.sourcePageStart != null && onJumpToPage && (
                        <button
                          type="button"
                          onClick={() =>
                            onJumpToPage(concept.sourcePageStart!, concept.sourceAssetId)
                          }
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono-code cursor-pointer tabular-nums"
                          style={{
                            backgroundColor: 'var(--bg-pane-elevated)',
                            color: 'var(--ink-secondary)',
                            border: '1px solid var(--border-subtle)',
                          }}
                          title={`Jump to ${pageLabel}`}
                        >
                          <FileText className="w-3 h-3" aria-hidden="true" />
                          {pageLabel}
                        </button>
                      )}

                      <span
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium"
                        style={{
                          color: meta.colorVar,
                          backgroundColor: `color-mix(in srgb, ${meta.colorVar} 12%, transparent)`,
                          border: `1px solid color-mix(in srgb, ${meta.colorVar} 28%, transparent)`,
                        }}
                      >
                        <Icon className="w-3 h-3" aria-hidden="true" />
                        {meta.label}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
