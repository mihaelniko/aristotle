import { useState } from 'react';
import { Check, Edit3, Sparkles, X } from 'lucide-react';

export interface AcademicProposalItem {
  id: string;
  kind: string;
  summaryText: string;
  status: string;
  payload: Record<string, unknown>;
}

export interface AcademicProposalResolutionBody {
  action: 'Confirm' | 'Edit' | 'Dismiss';
  editedPayload?: Record<string, unknown>;
}

export interface AcademicProposalCardProps {
  proposal: AcademicProposalItem;
  onResolve: (proposalId: string, body: AcademicProposalResolutionBody) => void;
  disabled?: boolean;
}

const KIND_LABELS: Record<string, string> = {
  Exam: 'Exam',
  Assignment: 'Assignment',
  LectureUpdate: 'Lecture Update',
  DblMilestone: 'DBL Milestone',
  SyllabusRule: 'Syllabus Rule',
};

function getStatusStyle(status: string): { bg: string; fg: string } {
  switch (status) {
    case 'Confirmed':
      return { bg: 'var(--accent-emerald-soft)', fg: 'var(--accent-emerald)' };
    case 'Edited':
      return { bg: 'var(--accent-sky-soft)', fg: 'var(--accent-sky)' };
    case 'Dismissed':
      return { bg: 'var(--bg-subtle)', fg: 'var(--ink-muted)' };
    default:
      return { bg: 'var(--accent-amber-soft)', fg: 'var(--accent-amber)' };
  }
}

export function AcademicProposalCard({
  proposal,
  onResolve,
  disabled = false,
}: AcademicProposalCardProps) {
  const [editing, setEditing] = useState(false);
  const [draftJson, setDraftJson] = useState(() => JSON.stringify(proposal.payload ?? {}, null, 2));
  const [parseError, setParseError] = useState<string | null>(null);

  const isPending = proposal.status === 'Pending';
  const kindLabel = KIND_LABELS[proposal.kind] ?? proposal.kind;
  const statusStyle = getStatusStyle(proposal.status);

  const payloadEntries = Object.entries(proposal.payload ?? {}).slice(0, 4);

  const handleOpenEdit = () => {
    setDraftJson(JSON.stringify(proposal.payload ?? {}, null, 2));
    setParseError(null);
    setEditing(true);
  };

  const handleSaveEdit = () => {
    try {
      const parsed: unknown = JSON.parse(draftJson);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setParseError('Payload must be a valid JSON object.');
        return;
      }
      setParseError(null);
      setEditing(false);
      onResolve(proposal.id, {
        action: 'Edit',
        editedPayload: parsed as Record<string, unknown>,
      });
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Invalid JSON syntax.');
    }
  };

  return (
    <div
      className="desk-pane-subtle p-3.5 space-y-2.5"
      style={{
        borderColor: isPending
          ? 'color-mix(in srgb, var(--accent-indigo) 45%, var(--border-subtle))'
          : 'var(--border-subtle)',
      }}
      data-testid={`proposal-card-${proposal.id}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold"
            style={{
              backgroundColor: 'var(--accent-indigo-soft)',
              color: 'var(--accent-indigo)',
            }}
          >
            <Sparkles className="w-3 h-3" aria-hidden="true" />
            {kindLabel}
          </span>
          <span
            className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium"
            style={{
              backgroundColor: statusStyle.bg,
              color: statusStyle.fg,
            }}
          >
            {proposal.status}
          </span>
        </div>
      </div>

      <p className="text-sm font-medium leading-snug" style={{ color: 'var(--ink-primary)' }}>
        {proposal.summaryText}
      </p>

      {!editing && payloadEntries.length > 0 && (
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs">
          {payloadEntries.map(([key, value]) => (
            <div key={key} className="flex items-baseline gap-1.5 min-w-0">
              <dt className="font-mono-code shrink-0" style={{ color: 'var(--ink-muted)' }}>
                {key}:
              </dt>
              <dd className="truncate" style={{ color: 'var(--ink-secondary)' }}>
                {typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
                  ? String(value)
                  : JSON.stringify(value)}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {isPending && editing && (
        <div className="space-y-2 pt-1">
          <label
            htmlFor={`proposal-editor-${proposal.id}`}
            className="block text-xs font-medium"
            style={{ color: 'var(--ink-secondary)' }}
          >
            Edit proposal payload (JSON)
          </label>
          <textarea
            id={`proposal-editor-${proposal.id}`}
            aria-label="Edit proposal payload"
            rows={5}
            value={draftJson}
            onChange={(e) => setDraftJson(e.target.value)}
            disabled={disabled}
            className="desk-input w-full font-mono-code text-xs"
          />
          {parseError && (
            <p className="text-xs" style={{ color: 'var(--accent-amber)' }} role="alert">
              {parseError}
            </p>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={disabled}
              onClick={handleSaveEdit}
              className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              Save &amp; Confirm
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                setEditing(false);
                setParseError(null);
              }}
              className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {isPending && !editing && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button
            type="button"
            disabled={disabled}
            onClick={() => onResolve(proposal.id, { action: 'Confirm' })}
            className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" aria-hidden="true" />
            Confirm
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={handleOpenEdit}
            className="desk-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs cursor-pointer"
          >
            <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
            Edit
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onResolve(proposal.id, { action: 'Dismiss' })}
            className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs cursor-pointer"
            style={{ color: 'var(--ink-muted)' }}
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
