import { useContext, useMemo, useState, type FormEvent } from 'react';
import {
  QueryClientContext,
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { ConceptNodeDto } from '@aristotle/shared';
import {
  BookOpen,
  Check,
  FileText,
  Lightbulb,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  apiClient,
  type AhaMutationResponse,
  type Course,
  type CreateAhaEntryRequest,
  type DeleteAhaEntryResponse,
  type EnrichedAhaEntry,
  type ExportAhaResponse,
  type UpdateAhaEntryRequest,
} from '../lib/api-client.js';

export interface AhaJournalPageProps {
  entries?: EnrichedAhaEntry[];
  courses?: Course[];
  conceptsByCourse?: Record<string, ConceptNodeDto[]>;
  onCreateEntry?: (input: CreateAhaEntryRequest) => Promise<AhaMutationResponse | void> | void;
  onUpdateEntry?: (
    id: string,
    patch: UpdateAhaEntryRequest
  ) => Promise<AhaMutationResponse | void> | void;
  onDeleteEntry?: (id: string) => Promise<DeleteAhaEntryResponse | void> | void;
  onExportJournals?: (courseId?: string) => Promise<ExportAhaResponse | void> | void;
  onSearchChange?: (filters: { q: string; courseId: string }) => void;
  isLoading?: boolean;
  errorMessage?: string | null;
}

interface AhaJournalViewProps extends AhaJournalPageProps {
  searchQuery?: string;
  courseFilter?: string;
  serverFiltered?: boolean;
  onFormCourseChange?: (courseId: string) => void;
}

function getBasename(filePath: string | null | undefined): string | null {
  if (!filePath) return null;
  const normalized = filePath.replace(/\\/g, '/');
  const parts = normalized.split('/');
  return parts[parts.length - 1] || filePath;
}

function formatDateShort(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso.slice(0, 10);
  return new Date(parsed).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function matchesSearchLocally(entry: EnrichedAhaEntry, q: string): boolean {
  const trimmed = q.trim().toLowerCase();
  if (!trimmed) return true;
  const haystack = [
    entry.studentInsight,
    entry.triggerAnalogy,
    entry.conceptTitle ?? '',
    entry.courseCode,
    entry.courseName,
  ]
    .join(' ')
    .toLowerCase();
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  return tokens.every((token) => haystack.includes(token));
}

function AhaJournalView({
  entries = [],
  courses = [],
  conceptsByCourse = {},
  onCreateEntry,
  onUpdateEntry,
  onDeleteEntry,
  onExportJournals,
  onSearchChange,
  onFormCourseChange,
  searchQuery: controlledSearch,
  courseFilter: controlledCourseFilter,
  serverFiltered = false,
  isLoading = false,
  errorMessage = null,
}: AhaJournalViewProps) {
  const [localSearch, setLocalSearch] = useState('');
  const [localCourseFilter, setLocalCourseFilter] = useState('');

  const searchQuery = controlledSearch !== undefined ? controlledSearch : localSearch;
  const courseFilter = controlledCourseFilter !== undefined ? controlledCourseFilter : localCourseFilter;

  // Drawer / inline form state for Create or Edit
  const [formOpen, setFormOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<EnrichedAhaEntry | null>(null);
  const [formCourseId, setFormCourseId] = useState('');
  const [formConceptId, setFormConceptId] = useState('');
  const [studentInsight, setStudentInsight] = useState('');
  const [triggerAnalogy, setTriggerAnalogy] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [syncingExport, setSyncingExport] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [dismissedPropError, setDismissedPropError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const visibleEntries = useMemo(() => {
    if (serverFiltered) {
      return entries;
    }
    return entries.filter((entry) => {
      if (courseFilter && entry.courseId !== courseFilter) return false;
      return matchesSearchLocally(entry, searchQuery);
    });
  }, [entries, courseFilter, searchQuery, serverFiltered]);

  const effectiveFormCourseId = editingEntry
    ? editingEntry.courseId
    : formCourseId || courseFilter || courses[0]?.id || '';

  const availableConcepts = conceptsByCourse[effectiveFormCourseId] ?? [];

  const handleSearchInput = (nextQ: string) => {
    setLocalSearch(nextQ);
    onSearchChange?.({ q: nextQ, courseId: courseFilter });
  };

  const handleCourseFilterSelect = (nextCourseId: string) => {
    setLocalCourseFilter(nextCourseId);
    onSearchChange?.({ q: searchQuery, courseId: nextCourseId });
  };

  const openCreateForm = () => {
    const defaultCourse = courseFilter || courses[0]?.id || '';
    setEditingEntry(null);
    setFormCourseId(defaultCourse);
    setFormConceptId('');
    setStudentInsight('');
    setTriggerAnalogy('');
    setLocalError(null);
    setFormOpen(true);
    if (defaultCourse) {
      onFormCourseChange?.(defaultCourse);
    }
  };

  const openEditForm = (entry: EnrichedAhaEntry) => {
    setEditingEntry(entry);
    setFormCourseId(entry.courseId);
    setFormConceptId(entry.conceptId ?? '');
    setStudentInsight(entry.studentInsight);
    setTriggerAnalogy(entry.triggerAnalogy);
    setLocalError(null);
    setFormOpen(true);
    onFormCourseChange?.(entry.courseId);
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditingEntry(null);
    setLocalError(null);
  };

  const handleCourseFieldChange = (nextCourseId: string) => {
    setFormCourseId(nextCourseId);
    setFormConceptId('');
    onFormCourseChange?.(nextCourseId);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedInsight = studentInsight.trim();
    const trimmedAnalogy = triggerAnalogy.trim();

    if (trimmedInsight.length < 5) {
      setLocalError('Describe what clicked in at least 5 characters.');
      return;
    }
    if (trimmedAnalogy.length < 3) {
      setLocalError('Add a short analogy or trigger (at least 3 characters).');
      return;
    }

    setSubmitting(true);
    setLocalError(null);
    setStatusNotice(null);
    try {
      if (editingEntry) {
        const res = await onUpdateEntry?.(editingEntry.id, {
          conceptId: formConceptId || null,
          studentInsight: trimmedInsight,
          triggerAnalogy: trimmedAnalogy,
        });
        const mirrorName = getBasename(res && 'exportPath' in res ? res.exportPath : editingEntry.markdownExportRef);
        setStatusNotice(
          mirrorName
            ? `Updated breakthrough and mirrored to ${mirrorName}.`
            : 'Updated breakthrough and refreshed Markdown mirror.'
        );
      } else {
        if (!effectiveFormCourseId) {
          setLocalError('Create or select a course before logging an Aha! moment.');
          setSubmitting(false);
          return;
        }
        const res = await onCreateEntry?.({
          courseId: effectiveFormCourseId,
          conceptId: formConceptId || null,
          studentInsight: trimmedInsight,
          triggerAnalogy: trimmedAnalogy,
        });
        const mirrorName = getBasename(res && 'exportPath' in res ? res.exportPath : null);
        setStatusNotice(
          mirrorName
            ? `Saved breakthrough and mirrored to ${mirrorName}.`
            : 'Saved breakthrough and mirrored to local Markdown journal.'
        );
      }
      closeForm();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to save Aha! entry.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (entry: EnrichedAhaEntry) => {
    setLocalError(null);
    setStatusNotice(null);
    try {
      const res = await onDeleteEntry?.(entry.id);
      if (editingEntry?.id === entry.id) {
        closeForm();
      }
      const mirrorName = getBasename(res && 'exportPath' in res ? res.exportPath : entry.markdownExportRef);
      setStatusNotice(
        mirrorName
          ? `Removed breakthrough and updated ${mirrorName}.`
          : 'Removed breakthrough and updated Markdown mirror.'
      );
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to delete Aha! entry.');
    }
  };

  const handleManualExport = async () => {
    if (!onExportJournals) return;
    setSyncingExport(true);
    setLocalError(null);
    try {
      const res = await onExportJournals(courseFilter || undefined);
      const count = res && 'exportedPaths' in res ? res.exportedPaths.length : 0;
      setStatusNotice(
        count > 0
          ? `Exported ${count} Markdown journal ${count === 1 ? 'file' : 'files'} to data/exports/aha/.`
          : 'Markdown mirror check complete.'
      );
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to export Markdown journals.');
    } finally {
      setSyncingExport(false);
    }
  };

  const visiblePropError =
    errorMessage && errorMessage !== dismissedPropError ? errorMessage : null;
  const activeError = localError ?? visiblePropError;
  const activeCourseForMirror = courses.find((c) => c.id === courseFilter);
  const mirrorPatternLabel = activeCourseForMirror
    ? `data/exports/aha/${activeCourseForMirror.code}-aha-journal.md`
    : 'data/exports/aha/<courseCode>-aha-journal.md';
  const editingCourseMissing = Boolean(
    editingEntry && !courses.some((c) => c.id === editingEntry.courseId)
  );
  const filterCourseMissing = Boolean(
    courseFilter && !courses.some((c) => c.id === courseFilter)
  );
  const filterMissingEntry = filterCourseMissing
    ? entries.find((entry) => entry.courseId === courseFilter)
    : undefined;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p
            className="text-xs font-medium uppercase tracking-wider"
            style={{ color: 'var(--accent-indigo)' }}
          >
            Self-Discovery Trophy Shelf
          </p>
          <div className="flex flex-wrap items-center gap-2.5 mt-0.5">
            <h1 className="text-2xl font-semibold tracking-tight">Aha! Journal</h1>
            <span
              className="font-mono-code text-xs px-2.5 py-0.5 rounded-full"
              style={{
                backgroundColor: 'var(--accent-indigo-soft)',
                color: 'var(--accent-indigo)',
              }}
            >
              {visibleEntries.length} {visibleEntries.length === 1 ? 'breakthrough' : 'breakthroughs'}
            </span>
          </div>
          <p className="text-sm mt-1 max-w-2xl" style={{ color: 'var(--ink-muted)' }}>
            Capture the exact moment a tough idea clicked in your own words. Every change is stored
            in SQLite and mirrored immediately to Markdown.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onExportJournals && (
            <button
              type="button"
              disabled={syncingExport}
              onClick={() => void handleManualExport()}
              className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${syncingExport ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Sync Markdown
            </button>
          )}
          <button
            type="button"
            onClick={openCreateForm}
            className="desk-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Log New Aha!
          </button>
        </div>
      </div>

      {/* Markdown Mirror Status Strip */}
      <div
        className="desk-pane-subtle px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
        style={{ color: 'var(--ink-secondary)' }}
      >
        <div className="flex items-center gap-2">
          <FileText className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent-emerald)' }} aria-hidden="true" />
          <span>Markdown mirror active:</span>
          <code className="font-mono-code text-[11px]" style={{ color: 'var(--ink-primary)' }}>
            {mirrorPatternLabel}
          </code>
        </div>
        <span style={{ color: 'var(--ink-muted)' }}>Synced automatically on create, edit &amp; delete</span>
      </div>

      {activeError && (
        <div
          role="alert"
          className="desk-pane p-3.5 text-sm flex items-center justify-between gap-3"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            borderColor: 'color-mix(in srgb, var(--accent-amber) 40%, transparent)',
            color: 'var(--ink-primary)',
          }}
        >
          <span>{activeError}</span>
          <button
            type="button"
            onClick={() => {
              if (localError) {
                setLocalError(null);
              } else if (errorMessage) {
                setDismissedPropError(errorMessage);
              }
            }}
            className="desk-btn-secondary px-2 py-1 text-xs cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {statusNotice && (
        <div
          role="status"
          aria-live="polite"
          className="desk-pane px-3.5 py-2.5 text-xs flex items-center gap-2"
          style={{
            backgroundColor: 'var(--accent-emerald-soft)',
            borderColor: 'color-mix(in srgb, var(--accent-emerald) 35%, transparent)',
            color: 'var(--accent-emerald)',
          }}
        >
          <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{statusNotice}</span>
        </div>
      )}

      {/* Add / Edit Drawer Panel */}
      {formOpen && (
        <section className="desk-pane p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold inline-flex items-center gap-2">
              <Lightbulb className="w-4 h-4" style={{ color: 'var(--accent-amber)' }} aria-hidden="true" />
              {editingEntry ? 'Edit Aha! Moment' : 'Log New Aha! Moment'}
            </h2>
            <button
              type="button"
              aria-label="Close Aha! form"
              onClick={closeForm}
              className="desk-btn-secondary p-1.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 text-xs">
                <span style={{ color: 'var(--ink-secondary)' }}>Course</span>
                <select
                  aria-label="Course"
                  value={effectiveFormCourseId}
                  disabled={Boolean(editingEntry) || courses.length === 0}
                  onChange={(e) => handleCourseFieldChange(e.target.value)}
                  className="desk-input w-full"
                >
                  {courses.length === 0 && !editingCourseMissing ? (
                    <option value="">No courses available</option>
                  ) : (
                    <>
                      {editingCourseMissing && editingEntry && (
                        <option value={editingEntry.courseId}>
                          {editingEntry.courseCode} — {editingEntry.courseName} (Archived)
                        </option>
                      )}
                      {courses.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.code} — {c.name}
                        </option>
                      ))}
                    </>
                  )}
                </select>
              </label>

              <label className="space-y-1 text-xs">
                <span style={{ color: 'var(--ink-secondary)' }}>Linked Concept (optional)</span>
                <select
                  aria-label="Linked Concept"
                  value={formConceptId}
                  onChange={(e) => setFormConceptId(e.target.value)}
                  className="desk-input w-full"
                >
                  <option value="">Course-wide insight</option>
                  {availableConcepts.map((concept) => (
                    <option key={concept.id} value={concept.id}>
                      {concept.title}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="block space-y-1 text-xs">
              <span style={{ color: 'var(--ink-secondary)' }}>What clicked (your own words)</span>
              <textarea
                aria-label="What clicked (your own words)"
                rows={3}
                value={studentInsight}
                onChange={(e) => setStudentInsight(e.target.value)}
                placeholder="Write the insight in your own voice so future-you can recall it immediately..."
                className="desk-input w-full"
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span style={{ color: 'var(--ink-secondary)' }}>
                Analogy / trigger that made it click
              </span>
              <textarea
                aria-label="Analogy / trigger that made it click"
                rows={2}
                value={triggerAnalogy}
                onChange={(e) => setTriggerAnalogy(e.target.value)}
                placeholder="e.g. Evaluating an AST bottom-up from leaf literals..."
                className="desk-input w-full"
              />
            </label>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeForm}
                className="desk-btn-secondary px-3 py-1.5 text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || !studentInsight.trim() || !triggerAnalogy.trim()}
                className="desk-btn-primary inline-flex items-center gap-1.5 px-4 py-1.5 text-xs cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                {editingEntry ? 'Update Aha! Moment' : 'Save Aha! Moment'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Search & Course Filter Bar */}
      <section className="desk-pane p-4">
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-8 relative">
            <Search
              className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--ink-muted)' }}
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search Aha! Journal"
              value={searchQuery}
              onChange={(e) => handleSearchInput(e.target.value)}
              placeholder="Search insights, analogies, concepts..."
              className="desk-input w-full pl-9"
            />
          </div>

          <div className="sm:col-span-4">
            <select
              aria-label="Filter by course"
              value={courseFilter}
              onChange={(e) => handleCourseFilterSelect(e.target.value)}
              className="desk-input w-full"
            >
              <option value="">All Courses</option>
              {filterCourseMissing && (
                <option value={courseFilter}>
                  {filterMissingEntry
                    ? `${filterMissingEntry.courseCode} — ${filterMissingEntry.courseName} (Archived)`
                    : `${courseFilter} (Archived)`}
                </option>
              )}
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} — {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Breakthrough Trophy Cards */}
      {isLoading ? (
        <div className="desk-pane p-8 text-sm" style={{ color: 'var(--ink-muted)' }}>
          Loading breakthroughs…
        </div>
      ) : visibleEntries.length === 0 ? (
        <div className="desk-pane py-12 px-6 text-center space-y-2.5">
          <Sparkles className="w-7 h-7 mx-auto" style={{ color: 'var(--accent-indigo)' }} aria-hidden="true" />
          <h2 className="text-base font-medium">
            {searchQuery.trim() || courseFilter
              ? 'No breakthroughs match this filter'
              : 'Your Aha! Trophy Shelf is ready'}
          </h2>
          <p className="text-xs max-w-md mx-auto" style={{ color: 'var(--ink-muted)' }}>
            {searchQuery.trim() || courseFilter
              ? 'Try clearing your search terms or switching to All Courses.'
              : 'Whenever a proof, invariant, or algorithm suddenly makes sense, log it here or ask Aristotle to save it during a session.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleEntries.map((entry) => {
            const mirrorBasename = getBasename(entry.markdownExportRef);
            return (
              <article
                key={entry.id}
                className="desk-pane p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="font-mono-code text-[11px] font-semibold px-2.5 py-0.5 rounded-full"
                        style={{
                          backgroundColor: 'var(--accent-indigo-soft)',
                          color: 'var(--accent-indigo)',
                        }}
                      >
                        {entry.courseCode}
                      </span>
                      {entry.conceptTitle && (
                        <span
                          className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-0.5 rounded-full"
                          style={{
                            backgroundColor: 'var(--accent-sky-soft)',
                            color: 'var(--accent-sky)',
                          }}
                        >
                          <BookOpen className="w-3 h-3" aria-hidden="true" />
                          {entry.conceptTitle}
                        </span>
                      )}
                    </div>
                    <time
                      dateTime={entry.createdAt}
                      className="text-[11px]"
                      style={{ color: 'var(--ink-muted)' }}
                    >
                      {formatDateShort(entry.createdAt)}
                    </time>
                  </div>

                  <p className="text-base font-medium leading-relaxed" style={{ color: 'var(--ink-primary)' }}>
                    {entry.studentInsight}
                  </p>

                  <div
                    className="desk-pane-subtle px-3.5 py-2.5 text-xs space-y-0.5"
                    style={{
                      borderLeft: '3px solid var(--accent-amber)',
                    }}
                  >
                    <p
                      className="text-[11px] font-semibold uppercase tracking-wide inline-flex items-center gap-1"
                      style={{ color: 'var(--accent-amber)' }}
                    >
                      <Lightbulb className="w-3 h-3" aria-hidden="true" />
                      Trigger / Analogy
                    </p>
                    <p style={{ color: 'var(--ink-secondary)' }}>{entry.triggerAnalogy}</p>
                  </div>
                </div>

                <div
                  className="pt-3 border-t flex flex-wrap items-center justify-between gap-2"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {mirrorBasename ? (
                    <span
                      className="inline-flex items-center gap-1 font-mono-code text-[11px] px-2 py-0.5 rounded-md"
                      style={{
                        backgroundColor: 'var(--accent-emerald-soft)',
                        color: 'var(--accent-emerald)',
                      }}
                      title={entry.markdownExportRef ?? undefined}
                    >
                      <FileText className="w-3 h-3" aria-hidden="true" />
                      {mirrorBasename}
                    </span>
                  ) : (
                    <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                      {entry.courseName}
                    </span>
                  )}

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openEditForm(entry)}
                      className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" aria-hidden="true" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(entry)}
                      className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                      Delete
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

function LiveAhaJournalPage(props: AhaJournalPageProps) {
  const queryClient = useQueryClient();
  const [searchQuery, setSearchQuery] = useState('');
  const [courseFilter, setCourseFilter] = useState('');
  const [selectedFormCourseId, setSelectedFormCourseId] = useState('');

  const coursesQuery = useQuery({
    queryKey: ['courses'],
    queryFn: () => apiClient.listCourses({ includeArchived: false }),
    enabled: props.courses === undefined,
  });

  const courses = props.courses ?? coursesQuery.data ?? [];
  const activeConceptCourseId = selectedFormCourseId || courseFilter || courses[0]?.id || '';

  const ahaQuery = useQuery({
    queryKey: ['aha', courseFilter, searchQuery],
    queryFn: () =>
      apiClient.listAhaEntries({
        courseId: courseFilter || undefined,
        q: searchQuery.trim() || undefined,
      }),
    placeholderData: keepPreviousData,
    enabled: props.entries === undefined,
  });

  const conceptGraphQuery = useQuery({
    queryKey: ['course-concepts', activeConceptCourseId],
    queryFn: () => apiClient.getCourseConcepts(activeConceptCourseId),
    enabled: Boolean(activeConceptCourseId) && props.conceptsByCourse === undefined,
  });

  const conceptsByCourse = useMemo<Record<string, ConceptNodeDto[]>>(() => {
    if (props.conceptsByCourse) return props.conceptsByCourse;
    if (!activeConceptCourseId || !conceptGraphQuery.data) return {};
    return { [activeConceptCourseId]: conceptGraphQuery.data.nodes };
  }, [props.conceptsByCourse, activeConceptCourseId, conceptGraphQuery.data]);

  const invalidateAhaDependents = () => {
    void queryClient.invalidateQueries({ queryKey: ['aha'] });
    void queryClient.invalidateQueries({ queryKey: ['gamification'] });
    void queryClient.invalidateQueries({ queryKey: ['concept-detail'] });
    void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
  };

  const createMutation = useMutation({
    mutationFn: (input: CreateAhaEntryRequest) => apiClient.createAhaEntry(input),
    onSuccess: invalidateAhaDependents,
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateAhaEntryRequest }) =>
      apiClient.updateAhaEntry(id, patch),
    onSuccess: invalidateAhaDependents,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.deleteAhaEntry(id),
    onSuccess: invalidateAhaDependents,
  });

  const exportMutation = useMutation({
    mutationFn: (courseId?: string) => apiClient.exportAhaJournals(courseId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['aha'] });
    },
  });

  return (
    <AhaJournalView
      entries={props.entries ?? ahaQuery.data?.entries ?? []}
      courses={courses}
      conceptsByCourse={conceptsByCourse}
      searchQuery={searchQuery}
      courseFilter={courseFilter}
      serverFiltered={props.entries === undefined}
      onSearchChange={(filters) => {
        setSearchQuery(filters.q);
        setCourseFilter(filters.courseId);
        props.onSearchChange?.(filters);
      }}
      onFormCourseChange={(courseId) => setSelectedFormCourseId(courseId)}
      onCreateEntry={async (input) => {
        if (props.onCreateEntry) return await props.onCreateEntry(input);
        return await createMutation.mutateAsync(input);
      }}
      onUpdateEntry={async (id, patch) => {
        if (props.onUpdateEntry) return await props.onUpdateEntry(id, patch);
        return await updateMutation.mutateAsync({ id, patch });
      }}
      onDeleteEntry={async (id) => {
        if (props.onDeleteEntry) return await props.onDeleteEntry(id);
        return await deleteMutation.mutateAsync(id);
      }}
      onExportJournals={async (courseId) => {
        if (props.onExportJournals) return await props.onExportJournals(courseId);
        return await exportMutation.mutateAsync(courseId);
      }}
      isLoading={props.entries === undefined && ahaQuery.isLoading}
      errorMessage={
        props.errorMessage ??
        (ahaQuery.isError ? 'Could not load Aha! Journal entries from the local API server.' : null)
      }
    />
  );
}

export function AhaJournalPage(props: AhaJournalPageProps) {
  const queryClient = useContext(QueryClientContext);
  if (queryClient && props.entries === undefined) {
    return <LiveAhaJournalPage {...props} />;
  }
  return <AhaJournalView {...props} />;
}
