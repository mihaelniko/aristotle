import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Archive,
  BookOpen,
  Calendar,
  Clock,
  FileText,
  GraduationCap,
  Layers,
  Lock,
  Search,
  Sparkles,
} from 'lucide-react';
import {
  apiClient,
  type ArchiveSearchEntityType,
  type ArchiveSearchHit,
} from '../lib/api-client.js';

const TYPE_FILTERS: ReadonlyArray<{
  value: ArchiveSearchEntityType | 'all';
  label: string;
}> = [
  { value: 'all', label: 'All' },
  { value: 'course', label: 'Courses' },
  { value: 'lecture', label: 'Lectures' },
  { value: 'concept', label: 'Concepts' },
  { value: 'aha', label: 'Aha!' },
  { value: 'exam', label: 'Exams' },
  { value: 'session', label: 'Sessions' },
];

const TYPE_LABEL: Record<ArchiveSearchEntityType, string> = {
  course: 'Course',
  lecture: 'Lecture',
  concept: 'Concept',
  aha: 'Aha!',
  exam: 'Exam',
  session: 'Session',
};

function formatSlideCitationFromMeta(meta: Record<string, unknown>): string | null {
  const filename = typeof meta.sourceFilename === 'string' ? meta.sourceFilename : null;
  if (!filename) return null;
  const start = typeof meta.sourcePageStart === 'number' ? meta.sourcePageStart : null;
  const end = typeof meta.sourcePageEnd === 'number' ? meta.sourcePageEnd : null;
  if (start !== null && end !== null && end > start) {
    return `${filename}, p.${start}–${end}`;
  }
  if (start !== null) {
    return `${filename}, p.${start}`;
  }
  return filename;
}

function HitTypeIcon({ type }: { type: ArchiveSearchEntityType }) {
  switch (type) {
    case 'course':
      return <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />;
    case 'lecture':
      return <FileText className="w-3.5 h-3.5" aria-hidden="true" />;
    case 'concept':
      return <Layers className="w-3.5 h-3.5" aria-hidden="true" />;
    case 'aha':
      return <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />;
    case 'exam':
      return <GraduationCap className="w-3.5 h-3.5" aria-hidden="true" />;
    case 'session':
      return <Clock className="w-3.5 h-3.5" aria-hidden="true" />;
  }
}

function ArchiveHitCard({ hit }: { hit: ArchiveSearchHit }) {
  const slideCitation = formatSlideCitationFromMeta(hit.meta);
  const masteryState = typeof hit.meta.masteryState === 'string' ? hit.meta.masteryState : null;
  const isArchived = hit.archived || hit.quartileStatus === 'Archived';

  return (
    <article className="wb-row px-4 py-3.5 space-y-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium"
            style={{
              backgroundColor: 'var(--accent-primary-soft)',
              color: 'var(--accent-primary)',
            }}
          >
            <HitTypeIcon type={hit.type} />
            {TYPE_LABEL[hit.type]}
          </span>

          <span
            className="font-mono-code text-[11px] font-semibold px-1.5 py-0.5 rounded"
            style={{
              backgroundColor: 'var(--bg-pane-elevated)',
              color: 'var(--ink-primary)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            {hit.courseCode}
          </span>

          <span className="text-[11px] tabular-nums" style={{ color: 'var(--ink-muted)' }}>
            Q{hit.quartileNumber} · {hit.academicYearLabel}
          </span>

          {isArchived && (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium"
              style={{
                backgroundColor: 'var(--bg-pane-elevated)',
                color: 'var(--ink-muted)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <Lock className="w-2.5 h-2.5" aria-hidden="true" />
              Archived
            </span>
          )}

          {masteryState && (
            <span
              className="px-1.5 py-0.5 rounded text-[11px] font-medium"
              style={{
                backgroundColor:
                  masteryState === 'ExamReady' || masteryState === 'Solid'
                    ? 'var(--accent-emerald-soft)'
                    : 'var(--accent-amber-soft)',
                color:
                  masteryState === 'ExamReady' || masteryState === 'Solid'
                    ? 'var(--accent-emerald)'
                    : 'var(--accent-amber)',
              }}
            >
              {masteryState}
            </span>
          )}
        </div>

        <span className="font-mono-code text-[11px] tabular-nums" style={{ color: 'var(--ink-muted)' }}>
          {hit.createdAt.slice(0, 10)}
        </span>
      </div>

      <h3 className="text-sm font-semibold m-0" style={{ color: 'var(--ink-primary)' }}>
        {hit.title}
      </h3>

      {hit.snippet && (
        <p className="text-xs m-0 leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
          {hit.snippet}
        </p>
      )}

      {slideCitation && (
        <p className="text-[11px] font-mono-code m-0" style={{ color: 'var(--ink-muted)' }}>
          Slide source: [{slideCitation}]
        </p>
      )}
    </article>
  );
}

export function ArchiveSearchPage() {
  const [queryText, setQueryText] = useState('');
  const [selectedQuartileId, setSelectedQuartileId] = useState<string>('');
  const [archivedOnly, setArchivedOnly] = useState(false);
  const [selectedType, setSelectedType] = useState<ArchiveSearchEntityType | 'all'>('all');

  const trimmedQuery = queryText.trim();

  const quartilesQuery = useQuery({
    queryKey: ['archive-quartiles'],
    queryFn: () => apiClient.listArchiveQuartiles(),
  });

  const searchQuery = useQuery({
    queryKey: [
      'archive-search',
      {
        q: trimmedQuery,
        quartileId: selectedQuartileId,
        archivedOnly,
        type: selectedType,
      },
    ],
    queryFn: () =>
      apiClient.searchArchive({
        q: trimmedQuery || undefined,
        quartileId: selectedQuartileId || undefined,
        archivedOnly: archivedOnly || undefined,
        types: selectedType === 'all' ? undefined : [selectedType],
      }),
  });

  const quartiles = quartilesQuery.data?.quartiles ?? [];
  const hits = searchQuery.data?.hits ?? [];
  const totalCount = searchQuery.data?.totalCount ?? 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight m-0">
              Multi-Quartile Archive &amp; Search
            </h1>
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium"
              style={{
                backgroundColor: 'var(--bg-pane-elevated)',
                color: 'var(--ink-secondary)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <Lock className="w-3 h-3" aria-hidden="true" />
              Read-Only Archive
            </span>
          </div>
          <p className="text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
            Browse completed Q1–Q4 quartiles and search across all courses, lectures, concepts,
            Aha! breakthroughs, exams, and study sessions without altering historical records.
          </p>
        </div>
      </div>

      {/* Multi-Quartile Q1–Q4 Browser */}
      <section className="desk-pane p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold inline-flex items-center gap-2 m-0">
            <Archive
              className="w-4 h-4"
              style={{ color: 'var(--accent-indigo)' }}
              aria-hidden="true"
            />
            Quartiles Across Academic Years ({quartiles.length})
          </h2>
          {selectedQuartileId && (
            <button
              type="button"
              onClick={() => setSelectedQuartileId('')}
              className="desk-btn-secondary px-2.5 py-1 text-xs cursor-pointer"
            >
              Show All Quartiles
            </button>
          )}
        </div>

        {quartilesQuery.isLoading ? (
          <p className="text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
            Loading quartile archive…
          </p>
        ) : quartilesQuery.isError ? (
          <div
            role="alert"
            className="rounded-lg px-3.5 py-2.5 text-xs"
            style={{ backgroundColor: 'var(--accent-amber-soft)', color: 'var(--accent-amber)' }}
          >
            Could not load quartile summaries.
          </div>
        ) : quartiles.length === 0 ? (
          <p className="text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
            No quartiles recorded yet. Completed and active TU/e quartiles will appear here.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {quartiles.map((q) => {
              const isSelected = selectedQuartileId === q.quartileId;
              return (
                <button
                  key={q.quartileId}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedQuartileId(isSelected ? '' : q.quartileId)}
                  className="desk-pane-subtle p-4 text-left space-y-2.5 cursor-pointer transition-colors"
                  style={{
                    borderColor: isSelected ? 'var(--accent-indigo)' : 'var(--border-subtle)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold inline-flex items-center gap-1.5">
                      <Calendar
                        className="w-3.5 h-3.5"
                        style={{ color: 'var(--accent-indigo)' }}
                        aria-hidden="true"
                      />
                      Q{q.number} · {q.academicYearLabel}
                    </span>
                    <span
                      className="text-[11px] px-2 py-0.5 rounded-full font-medium"
                      style={{
                        backgroundColor:
                          q.status === 'Active'
                            ? 'var(--accent-emerald-soft)'
                            : 'var(--bg-canvas)',
                        color:
                          q.status === 'Active'
                            ? 'var(--accent-emerald)'
                            : 'var(--ink-muted)',
                        border: '1px solid var(--border-subtle)',
                      }}
                    >
                      {q.status}
                    </span>
                  </div>

                  <p className="text-[11px] font-mono-code m-0" style={{ color: 'var(--ink-muted)' }}>
                    {q.startDate} → {q.endDate}
                  </p>

                  <div
                    className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]"
                    style={{ color: 'var(--ink-secondary)' }}
                  >
                    <span>
                      {q.courseCount} course{q.courseCount === 1 ? '' : 's'}
                    </span>
                    <span>
                      {q.verifiedConceptCount}/{q.conceptCount} verified
                    </span>
                    <span>{q.ahaCount} Aha!</span>
                    <span>
                      {q.examCount} exam{q.examCount === 1 ? '' : 's'}
                    </span>
                    <span className="font-mono-code">{q.totalActiveMinutes} min</span>
                  </div>

                  {q.courses.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {q.courses.map((c) => (
                        <span
                          key={c.id}
                          className="text-[11px] font-mono-code px-2 py-0.5 rounded"
                          style={{
                            backgroundColor: 'var(--bg-canvas)',
                            color: 'var(--ink-secondary)',
                            border: '1px solid var(--border-subtle)',
                          }}
                        >
                          {c.code}
                        </span>
                      ))}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Search & Filter Controls */}
      <section className="desk-pane p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center gap-3">
          <div className="relative flex-1">
            <Search
              className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--ink-muted)' }}
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search archive"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="Search concepts, slide filenames, Aha! breakthroughs, lectures, exams, sessions…"
              className="desk-input w-full pl-9 pr-3 py-2 text-sm"
            />
          </div>

          <label
            className="inline-flex items-center gap-2 text-xs cursor-pointer select-none px-3 py-2 rounded-lg"
            style={{
              backgroundColor: 'var(--bg-pane-elevated)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--ink-secondary)',
            }}
          >
            <input
              type="checkbox"
              checked={archivedOnly}
              onChange={(e) => setArchivedOnly(e.target.checked)}
            />
            <span>Archived quartiles only</span>
          </label>
        </div>

        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Entity type filters"
        >
          {TYPE_FILTERS.map((filter) => {
            const active = selectedType === filter.value;
            return (
              <button
                key={filter.value}
                type="button"
                onClick={() => setSelectedType(filter.value)}
                aria-pressed={active}
                className="px-2.5 py-1 rounded text-xs font-medium cursor-pointer transition-colors"
                style={{
                  backgroundColor: active
                    ? 'var(--accent-primary-soft)'
                    : 'var(--bg-pane-elevated)',
                  color: active ? 'var(--accent-primary)' : 'var(--ink-secondary)',
                  border: `1px solid ${active ? 'var(--accent-primary)' : 'var(--border-subtle)'}`,
                }}
              >
                {filter.label}
              </button>
            );
          })}
        </div>

        {/* Search Results */}
        <div className="space-y-3 pt-1">
          <div
            className="flex items-center justify-between text-xs tabular-nums"
            style={{ color: 'var(--ink-muted)' }}
          >
            <span>
              {searchQuery.isLoading
                ? 'Searching archive…'
                : hits.length < totalCount
                  ? `Showing ${hits.length} of ${totalCount} matching records`
                  : `${totalCount} matching record${totalCount === 1 ? '' : 's'}`}
            </span>
          </div>

          {searchQuery.isError ? (
            <div
              role="alert"
              className="rounded-md px-3.5 py-2.5 text-xs"
              style={{ backgroundColor: 'var(--accent-amber-soft)', color: 'var(--accent-amber)' }}
            >
              Could not search the archive right now.
            </div>
          ) : !searchQuery.isLoading && hits.length === 0 ? (
            <div className="desk-pane-subtle p-6 text-center space-y-1">
              <p className="text-sm font-medium m-0">No matching archive records</p>
              <p className="text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
                Try broadening your search terms, clearing a quartile filter, or toggling
                archived-only mode.
              </p>
            </div>
          ) : (
            <div
              className="border rounded-md divide-y overflow-hidden"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {hits.map((hit) => (
                <ArchiveHitCard key={`${hit.type}-${hit.id}`} hit={hit} />
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
