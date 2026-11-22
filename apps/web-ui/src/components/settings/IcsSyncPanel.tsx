import { useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { IcsSubscriptionKind } from '@aristotle/shared';
import type {
  ApplyIcsSyncRequest,
  Course,
  CreateIcsSubscriptionRequest,
  IcsApplyResponse,
  IcsPreviewResponse,
  IcsSubscriptionDto,
  ParsedIcsEventDto,
  PreviewIcsSyncRequest,
} from '../../lib/api-client.js';

export interface IcsSyncPanelProps {
  subscriptions: IcsSubscriptionDto[];
  courses: Course[];
  isLoading?: boolean;
  loadError?: string | null;
  onAddSubscription: (input: CreateIcsSubscriptionRequest) => Promise<IcsSubscriptionDto | void>;
  onDeleteSubscription: (id: string) => Promise<void>;
  onPreviewSync: (id: string, opts?: PreviewIcsSyncRequest) => Promise<IcsPreviewResponse>;
  onApplySync: (id: string, input: ApplyIcsSyncRequest) => Promise<IcsApplyResponse>;
}

function formatEventTimestamp(event: ParsedIcsEventDto): string {
  if (event.entityType === 'lecture') {
    return `Week ${event.weekNumber} · ${event.scheduledAt}`;
  }
  if (event.entityType === 'assignment') {
    return `Due ${event.dueAt}`;
  }
  return `${event.examKind} · ${event.examAt} (${event.durationMinutes}m)`;
}

function formatTimestampShort(iso: string | null): string {
  if (!iso) return 'Never synced';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function IcsSyncPanel({
  subscriptions,
  courses,
  isLoading = false,
  loadError = null,
  onAddSubscription,
  onDeleteSubscription,
  onPreviewSync,
  onApplySync,
}: IcsSyncPanelProps) {
  const [kind, setKind] = useState<IcsSubscriptionKind>('CanvasCalendar');
  const [label, setLabel] = useState('');
  const [feedUrl, setFeedUrl] = useState('');
  const [mappingHint, setMappingHint] = useState('');
  const [mappingCourseId, setMappingCourseId] = useState('');
  const [courseMapping, setCourseMapping] = useState<Record<string, string>>({});

  const [submitting, setSubmitting] = useState(false);
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);

  const [activePreview, setActivePreview] = useState<IcsPreviewResponse | null>(null);
  const [applyRemovals, setApplyRemovals] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [panelNotice, setPanelNotice] = useState<string | null>(null);
  const previewSeqRef = useRef(0);

  const courseNameById = new Map(courses.map((c) => [c.id, `${c.code} — ${c.name}`]));

  const hasActionableChanges = Boolean(
    activePreview &&
      !activePreview.notModified &&
      (activePreview.diff.added.length > 0 ||
        activePreview.diff.updated.length > 0 ||
        (applyRemovals && activePreview.diff.removed.length > 0))
  );

  const handleAddMapping = () => {
    const trimmedHint = mappingHint.trim();
    if (!trimmedHint || !mappingCourseId) {
      setPanelError('Enter a course code hint and choose a course to add a mapping.');
      return;
    }
    setPanelError(null);
    setCourseMapping((prev) => ({ ...prev, [trimmedHint]: mappingCourseId }));
    setMappingHint('');
    setMappingCourseId('');
  };

  const handleRemoveMapping = (hintKey: string) => {
    setCourseMapping((prev) => {
      const next = { ...prev };
      delete next[hintKey];
      return next;
    });
  };

  const handleCreateSubscription = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedLabel = label.trim();
    const trimmedUrl = feedUrl.trim();
    if (!trimmedLabel || !trimmedUrl) {
      setPanelError('Please enter both a feed label and a read-only HTTPS .ics URL.');
      return;
    }

    setSubmitting(true);
    setPanelError(null);
    setPanelNotice(null);
    try {
      const payload: CreateIcsSubscriptionRequest = {
        kind,
        label: trimmedLabel,
        feedUrl: trimmedUrl,
        ...(Object.keys(courseMapping).length > 0 ? { courseMapping } : {}),
      };
      await onAddSubscription(payload);
      setLabel('');
      setFeedUrl('');
      setCourseMapping({});
      setPanelNotice(
        `Added ${kind === 'CanvasCalendar' ? 'Canvas Calendar' : 'MyTimetable'} feed "${trimmedLabel}".`
      );
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Unable to add .ics feed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePreview = async (subscriptionId: string, opts?: PreviewIcsSyncRequest) => {
    const seq = ++previewSeqRef.current;
    setPreviewingId(subscriptionId);
    setPanelError(null);
    setPanelNotice(null);
    try {
      const preview = await onPreviewSync(subscriptionId, opts);
      if (seq !== previewSeqRef.current) return;
      setApplyRemovals(false);
      setActivePreview(preview);
    } catch (err) {
      if (seq !== previewSeqRef.current) return;
      setPanelError(err instanceof Error ? err.message : 'Unable to preview .ics sync.');
    } finally {
      if (seq === previewSeqRef.current) {
        setPreviewingId(null);
      }
    }
  };

  const handleApply = async () => {
    if (!activePreview || !hasActionableChanges) return;
    setApplying(true);
    setPanelError(null);
    setPanelNotice(null);
    try {
      const res = await onApplySync(activePreview.subscription.id, {
        confirmed: true,
        previewHash: activePreview.previewHash,
        applyRemovals,
      });
      setActivePreview(null);
      setApplyRemovals(false);
      setPanelNotice(
        `Applied sync: ${res.applied.added} added, ${res.applied.updated} updated, ${res.applied.removed} removed (${res.applied.skippedManualOverrides} manual overrides protected).`
      );
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Unable to apply .ics sync changes.');
    } finally {
      setApplying(false);
    }
  };

  const handleDelete = async (subscriptionId: string) => {
    setDeletingId(subscriptionId);
    setPanelError(null);
    setPanelNotice(null);
    try {
      await onDeleteSubscription(subscriptionId);
      if (activePreview?.subscription.id === subscriptionId) {
        setActivePreview(null);
      }
      setPanelNotice(
        'Removed .ics subscription (existing lectures, assignments, and exams were kept).'
      );
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Unable to remove .ics subscription.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className="desk-pane p-5 space-y-5" aria-label="TU/e Calendar Sync">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold inline-flex items-center gap-2">
            <Calendar
              className="w-4 h-4"
              style={{ color: 'var(--accent-sky)' }}
              aria-hidden="true"
            />
            TU/e Calendar Sync (.ics)
          </h2>
          <p className="text-xs mt-1 max-w-2xl" style={{ color: 'var(--ink-muted)' }}>
            Read-only HTTPS .ics sync for Canvas Calendar and MyTimetable — zero Canvas PATs and no
            TU/e passwords required. Every sync runs a diff preview first, and your manual edits and
            study notes are always preserved.
          </p>
        </div>

        <span
          className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full"
          style={{
            backgroundColor: 'var(--accent-emerald-soft)',
            color: 'var(--accent-emerald)',
          }}
        >
          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
          Read-Only &amp; Conflict-Safe
        </span>
      </div>

      {(panelError || loadError) && (
        <div
          role="alert"
          className="desk-pane-subtle p-3 text-xs flex items-center justify-between gap-3"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            borderColor: 'color-mix(in srgb, var(--accent-amber) 40%, transparent)',
            color: 'var(--ink-primary)',
          }}
        >
          <span className="inline-flex items-center gap-2">
            <AlertTriangle
              className="w-4 h-4 shrink-0"
              style={{ color: 'var(--accent-amber)' }}
              aria-hidden="true"
            />
            {panelError ?? loadError}
          </span>
          {panelError && (
            <button
              type="button"
              onClick={() => setPanelError(null)}
              className="desk-btn-secondary px-2 py-0.5 text-[11px] cursor-pointer"
            >
              Close
            </button>
          )}
        </div>
      )}

      {panelNotice && (
        <div
          role="status"
          aria-live="polite"
          className="desk-pane-subtle px-3 py-2 text-xs flex items-center gap-2"
          style={{
            backgroundColor: 'var(--accent-emerald-soft)',
            borderColor: 'color-mix(in srgb, var(--accent-emerald) 35%, transparent)',
            color: 'var(--accent-emerald)',
          }}
        >
          <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{panelNotice}</span>
        </div>
      )}

      {/* Add .ics Subscription Form */}
      <form
        onSubmit={(e) => void handleCreateSubscription(e)}
        noValidate
        className="desk-pane-subtle p-4 space-y-3"
      >
        <h3
          className="text-xs font-semibold uppercase tracking-wider"
          style={{ color: 'var(--ink-secondary)' }}
        >
          Add Read-Only .ics Subscription
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <label className="space-y-1 text-xs">
            <span style={{ color: 'var(--ink-secondary)' }}>Feed type</span>
            <select
              aria-label="Feed type"
              value={kind}
              onChange={(e) => setKind(e.target.value as IcsSubscriptionKind)}
              className="desk-input w-full"
            >
              <option value="CanvasCalendar">Canvas Calendar (.ics)</option>
              <option value="MyTimetable">MyTimetable / TimeEdit (.ics)</option>
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span style={{ color: 'var(--ink-secondary)' }}>Feed label</span>
            <input
              aria-label="Feed label"
              type="text"
              placeholder="e.g. Q2 Canvas Deadlines"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="desk-input w-full"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span style={{ color: 'var(--ink-secondary)' }}>HTTPS .ics feed URL</span>
            <input
              aria-label="ICS feed URL"
              type="url"
              placeholder="https://canvas.tue.nl/feeds/calendars/..."
              value={feedUrl}
              onChange={(e) => setFeedUrl(e.target.value)}
              className="desk-input w-full font-mono-code"
            />
          </label>
        </div>

        {/* Optional Course Code Mapping */}
        <div className="pt-2 border-t space-y-2" style={{ borderColor: 'var(--border-subtle)' }}>
          <p className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
            Optional course code mapping (standard TU/e codes like{' '}
            <span className="font-mono-code">2IT60</span> match automatically):
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="space-y-1 text-xs flex-1 min-w-[160px]">
              <span style={{ color: 'var(--ink-secondary)' }}>Course code hint</span>
              <input
                aria-label="Course code hint"
                type="text"
                placeholder="e.g. PROG-Q2"
                value={mappingHint}
                onChange={(e) => setMappingHint(e.target.value)}
                className="desk-input w-full font-mono-code"
              />
            </label>

            <label className="space-y-1 text-xs flex-1 min-w-[180px]">
              <span style={{ color: 'var(--ink-secondary)' }}>Mapped course</span>
              <select
                aria-label="Mapped course"
                value={mappingCourseId}
                onChange={(e) => setMappingCourseId(e.target.value)}
                className="desk-input w-full"
              >
                <option value="">Select course…</option>
                {courses.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.code} — {course.name}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              onClick={handleAddMapping}
              className="desk-btn-secondary inline-flex items-center gap-1 px-3 py-2 text-xs cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Add Mapping
            </button>
          </div>

          {Object.keys(courseMapping).length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {Object.entries(courseMapping).map(([hintKey, targetCourseId]) => (
                <span
                  key={hintKey}
                  className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full"
                  style={{
                    backgroundColor: 'var(--accent-indigo-soft)',
                    color: 'var(--accent-indigo)',
                  }}
                >
                  <span className="font-mono-code">{hintKey}</span>
                  <span>→</span>
                  <span>{courseNameById.get(targetCourseId) ?? targetCourseId}</span>
                  <button
                    type="button"
                    aria-label={`Remove mapping ${hintKey}`}
                    onClick={() => handleRemoveMapping(hintKey)}
                    className="cursor-pointer opacity-80 hover:opacity-100"
                  >
                    <X className="w-3 h-3" aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={submitting}
            className="desk-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            {submitting ? 'Adding…' : 'Add .ics Feed'}
          </button>
        </div>
      </form>

      {/* Subscription List */}
      <div className="space-y-2.5">
        <h3
          className="text-xs font-semibold uppercase tracking-wider"
          style={{ color: 'var(--ink-secondary)' }}
        >
          Connected Feeds ({subscriptions.length})
        </h3>

        {isLoading ? (
          <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
            Loading .ics subscriptions…
          </p>
        ) : subscriptions.length === 0 ? (
          <div className="desk-pane-subtle p-4 text-xs" style={{ color: 'var(--ink-muted)' }}>
            No .ics feeds connected yet. Paste your private read-only Canvas Calendar or MyTimetable
            HTTPS link above to preview schedule updates safely.
          </div>
        ) : (
          <div className="space-y-2">
            {subscriptions.map((sub) => (
              <div
                key={sub.id}
                className="desk-pane-subtle p-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold">{sub.label}</span>
                    <span
                      className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                      style={{
                        backgroundColor:
                          sub.kind === 'CanvasCalendar'
                            ? 'var(--accent-indigo-soft)'
                            : 'var(--accent-sky-soft)',
                        color:
                          sub.kind === 'CanvasCalendar'
                            ? 'var(--accent-indigo)'
                            : 'var(--accent-sky)',
                      }}
                    >
                      {sub.kind === 'CanvasCalendar' ? 'Canvas Calendar' : 'MyTimetable'}
                    </span>
                    <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                      Last synced: {formatTimestampShort(sub.lastSyncedAt)}
                    </span>
                  </div>
                  <p
                    className="text-[11px] font-mono-code truncate max-w-xl"
                    style={{ color: 'var(--ink-muted)' }}
                  >
                    {sub.feedUrl}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={previewingId === sub.id || applying}
                    onClick={() => void handlePreview(sub.id)}
                    className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${previewingId === sub.id ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    {previewingId === sub.id ? 'Previewing…' : 'Preview Sync'}
                  </button>
                  <button
                    type="button"
                    disabled={deletingId === sub.id || applying}
                    onClick={() => void handleDelete(sub.id)}
                    className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Interactive Diff Preview */}
      {activePreview && (
        <div
          role="region"
          className="desk-pane-subtle p-4 space-y-4 border"
          style={{ borderColor: 'var(--accent-indigo)' }}
          aria-label="ICS Sync Diff Preview"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-xs font-semibold">
                Diff Preview — {activePreview.subscription.label}
              </h3>
              <p className="text-[11px] mt-0.5" style={{ color: 'var(--ink-muted)' }}>
                Window {activePreview.windowStart.slice(0, 10)} →{' '}
                {activePreview.windowEnd.slice(0, 10)} · Nothing has been written yet. Review and
                confirm below.
              </p>
            </div>
            <button
              type="button"
              disabled={applying}
              onClick={() => setActivePreview(null)}
              className="desk-btn-secondary px-2.5 py-1 text-xs cursor-pointer"
            >
              Close Preview
            </button>
          </div>

          {/* Summary Badges */}
          <div className="flex flex-wrap gap-2 text-[11px] font-medium">
            <span
              className="px-2.5 py-1 rounded-full"
              style={{
                backgroundColor: 'var(--accent-emerald-soft)',
                color: 'var(--accent-emerald)',
              }}
            >
              Added: {activePreview.diff.added.length}
            </span>
            <span
              className="px-2.5 py-1 rounded-full"
              style={{
                backgroundColor: 'var(--accent-sky-soft)',
                color: 'var(--accent-sky)',
              }}
            >
              Updated: {activePreview.diff.updated.length}
            </span>
            <span
              className="px-2.5 py-1 rounded-full"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                color: 'var(--ink-secondary)',
              }}
            >
              Removed: {activePreview.diff.removed.length}
            </span>
            <span
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full"
              style={{
                backgroundColor: 'var(--accent-amber-soft)',
                color: 'var(--accent-amber)',
              }}
            >
              <Lock className="w-3 h-3" aria-hidden="true" />
              Protected Overrides: {activePreview.diff.skippedManualOverrides.length}
            </span>
            <span
              className="px-2.5 py-1 rounded-full"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                color: 'var(--ink-muted)',
              }}
            >
              Unchanged: {activePreview.diff.unchangedCount}
            </span>
            {activePreview.diff.unmatchedEvents.length > 0 && (
              <span
                className="px-2.5 py-1 rounded-full"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--ink-muted)',
                }}
              >
                Unmatched: {activePreview.diff.unmatchedEvents.length}
              </span>
            )}
          </div>

          {activePreview.notModified && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <p style={{ color: 'var(--ink-muted)' }}>
                Feed ETag unchanged (304 Not Modified) — schedule is already up to date.
              </p>
              <button
                type="button"
                disabled={previewingId === activePreview.subscription.id || applying}
                onClick={() =>
                  void handlePreview(activePreview.subscription.id, { forceRefresh: true })
                }
                className="desk-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
                Force Refresh
              </button>
            </div>
          )}

          {/* Added Items */}
          {activePreview.diff.added.length > 0 && (
            <div className="space-y-1.5">
              <h4
                className="text-[11px] font-semibold uppercase tracking-wider"
                style={{ color: 'var(--accent-emerald)' }}
              >
                Added ({activePreview.diff.added.length})
              </h4>
              <ul className="space-y-1.5 text-xs">
                {activePreview.diff.added.map((item) => (
                  <li
                    key={item.externalUid}
                    className="desk-pane px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <span className="font-mono-code font-semibold mr-2">{item.courseCode}</span>
                      <span>{item.title}</span>
                    </div>
                    <span
                      className="font-mono-code text-[11px]"
                      style={{ color: 'var(--ink-muted)' }}
                    >
                      {item.entityType} · {formatEventTimestamp(item.event)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Updated Items */}
          {activePreview.diff.updated.length > 0 && (
            <div className="space-y-1.5">
              <h4
                className="text-[11px] font-semibold uppercase tracking-wider"
                style={{ color: 'var(--accent-sky)' }}
              >
                Updated ({activePreview.diff.updated.length}) — schedule fields only, notes
                preserved
              </h4>
              <ul className="space-y-1.5 text-xs">
                {activePreview.diff.updated.map((item) => (
                  <li key={item.externalUid} className="desk-pane px-3 py-2 space-y-1">
                    <div>
                      <span className="font-mono-code font-semibold mr-2">{item.courseCode}</span>
                      <span className="font-medium">{item.title}</span>
                    </div>
                    <div className="space-y-0.5">
                      {item.changes.map((chg) => (
                        <div
                          key={`${item.externalUid}-${chg.field}`}
                          className="text-[11px] font-mono-code flex flex-wrap items-center gap-1.5"
                          style={{ color: 'var(--ink-secondary)' }}
                        >
                          <span style={{ color: 'var(--ink-muted)' }}>{chg.field}:</span>
                          <span className="line-through opacity-75">
                            {String(chg.before ?? '—')}
                          </span>
                          <span>→</span>
                          <span style={{ color: 'var(--accent-sky)' }}>
                            {String(chg.after ?? '—')}
                          </span>
                        </div>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Removed Items */}
          {activePreview.diff.removed.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4
                  className="text-[11px] font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  Removed from Feed ({activePreview.diff.removed.length})
                </h4>
                <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    aria-label="Apply removals"
                    type="checkbox"
                    checked={applyRemovals}
                    onChange={(e) => setApplyRemovals(e.target.checked)}
                  />
                  <span>Also remove disappeared items on apply</span>
                </label>
              </div>
              <ul className="space-y-1 text-xs">
                {activePreview.diff.removed.map((item) => (
                  <li
                    key={item.externalUid}
                    className="desk-pane px-3 py-2 flex items-center justify-between gap-2"
                    style={{ color: 'var(--ink-secondary)' }}
                  >
                    <span>{item.title}</span>
                    <span
                      className="font-mono-code text-[11px]"
                      style={{ color: 'var(--ink-muted)' }}
                    >
                      {item.entityType}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Skipped Manual Overrides */}
          {activePreview.diff.skippedManualOverrides.length > 0 && (
            <div
              className="rounded-xl p-3 space-y-1.5 border"
              style={{
                backgroundColor: 'var(--accent-amber-soft)',
                borderColor: 'color-mix(in srgb, var(--accent-amber) 35%, transparent)',
              }}
            >
              <h4
                className="text-[11px] font-semibold uppercase tracking-wider inline-flex items-center gap-1.5"
                style={{ color: 'var(--accent-amber)' }}
              >
                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                Protected Manual Overrides ({activePreview.diff.skippedManualOverrides.length}) —
                skipped automatically
              </h4>
              <ul className="space-y-1 text-xs">
                {activePreview.diff.skippedManualOverrides.map((item) => (
                  <li
                    key={item.externalUid}
                    className="flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className="font-medium">{item.title}</span>
                    <span className="text-[11px]" style={{ color: 'var(--ink-secondary)' }}>
                      {item.reason === 'manual_override_removal'
                        ? 'Removed in feed, kept due to manual edit'
                        : 'Changed in feed, manual schedule edit preserved'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Unmatched Events */}
          {activePreview.diff.unmatchedEvents.length > 0 && (
            <div className="space-y-1.5">
              <h4
                className="text-[11px] font-semibold uppercase tracking-wider"
                style={{ color: 'var(--ink-muted)' }}
              >
                Unmatched Events ({activePreview.diff.unmatchedEvents.length}) — add a course
                mapping to import
              </h4>
              <ul className="space-y-1 text-xs">
                {activePreview.diff.unmatchedEvents.map((ev) => (
                  <li
                    key={ev.externalUid}
                    className="desk-pane px-3 py-1.5 flex flex-wrap items-center justify-between gap-2"
                    style={{ color: 'var(--ink-muted)' }}
                  >
                    <span>{ev.title}</span>
                    <span className="font-mono-code text-[11px]">
                      {ev.extractedCourseHints.length > 0
                        ? `Hints: ${ev.extractedCourseHints.join(', ')}`
                        : 'No course code detected'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Explicit Confirmation Action Bar */}
          <div
            className="pt-3 border-t flex flex-wrap items-center justify-between gap-3"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <p className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
              Confirming writes schedule changes transactionally while keeping manual overrides and
              notes untouched.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={applying}
                onClick={() => setActivePreview(null)}
                className="desk-btn-secondary px-3 py-1.5 text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={applying || !hasActionableChanges}
                onClick={() => void handleApply()}
                className="desk-btn-primary inline-flex items-center gap-1.5 px-4 py-1.5 text-xs cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                {applying ? 'Applying…' : 'Confirm & Apply Sync'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
