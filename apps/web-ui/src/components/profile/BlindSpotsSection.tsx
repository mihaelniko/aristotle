import { useEffect, useState, type FormEvent } from 'react';
import { Eye, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Course, LearnerBlindSpot } from '../../lib/api-client.js';
import { formatDateShort } from './formatDate.js';

export type BlindSpotMutationAction = 'added' | 'updated' | 'removed';

export interface BlindSpotsSectionProps {
  blindSpots: LearnerBlindSpot[];
  courses: Course[];
  saving: boolean;
  onSaveBlindSpots: (
    nextBlindSpots: LearnerBlindSpot[],
    action: BlindSpotMutationAction
  ) => Promise<boolean>;
}

export function BlindSpotsSection({
  blindSpots,
  courses,
  saving,
  onSaveBlindSpots,
}: BlindSpotsSectionProps) {
  const [spots, setSpots] = useState<LearnerBlindSpot[]>(blindSpots);
  const [newSpotDomain, setNewSpotDomain] = useState('');
  const [newSpotCourse, setNewSpotCourse] = useState('');
  const [newSpotDesc, setNewSpotDesc] = useState('');
  const [editingSpotIdx, setEditingSpotIdx] = useState<number | null>(null);
  const [editingSpotDomain, setEditingSpotDomain] = useState('');
  const [editingSpotCourse, setEditingSpotCourse] = useState('');
  const [editingSpotDesc, setEditingSpotDesc] = useState('');

  const blindSpotsKey = JSON.stringify(blindSpots);
  useEffect(() => {
    setSpots(JSON.parse(blindSpotsKey) as LearnerBlindSpot[]);
  }, [blindSpotsKey]);

  const handleAddBlindSpot = async (e: FormEvent) => {
    e.preventDefault();
    const domain = newSpotDomain.trim();
    const description = newSpotDesc.trim();
    if (!domain || !description) return;
    const entry: LearnerBlindSpot = {
      ...(newSpotCourse ? { courseCode: newSpotCourse } : {}),
      domain,
      description,
      observedAt: new Date().toISOString(),
    };
    const next = [...spots, entry];
    const ok = await onSaveBlindSpots(next, 'added');
    if (ok) {
      setSpots(next);
      setNewSpotDomain('');
      setNewSpotCourse('');
      setNewSpotDesc('');
    }
  };

  const startEditBlindSpot = (idx: number) => {
    const target = spots[idx];
    if (!target) return;
    setEditingSpotIdx(idx);
    setEditingSpotDomain(target.domain);
    setEditingSpotCourse(target.courseCode ?? '');
    setEditingSpotDesc(target.description);
  };

  const handleSaveEditBlindSpot = async (idx: number) => {
    const domain = editingSpotDomain.trim();
    const description = editingSpotDesc.trim();
    const existing = spots[idx];
    if (!existing || !domain || !description) return;
    const updatedSpot: LearnerBlindSpot = {
      ...(editingSpotCourse ? { courseCode: editingSpotCourse } : {}),
      domain,
      description,
      observedAt: existing.observedAt,
    };
    const next = spots.map((spot, i) => (i === idx ? updatedSpot : spot));
    const ok = await onSaveBlindSpots(next, 'updated');
    if (ok) {
      setSpots(next);
      setEditingSpotIdx(null);
    }
  };

  const handleDeleteBlindSpot = async (idx: number) => {
    const next = spots.filter((_, i) => i !== idx);
    const ok = await onSaveBlindSpots(next, 'removed');
    if (ok) {
      setSpots(next);
      setEditingSpotIdx((prev) => {
        if (prev === null) return null;
        if (prev === idx) return null;
        return idx < prev ? prev - 1 : prev;
      });
    }
  };

  return (
    <section className="desk-pane p-5 space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold inline-flex items-center gap-2">
            <Eye
              className="w-4 h-4"
              style={{ color: 'var(--accent-violet)' }}
              aria-hidden="true"
            />
            Recurring Blind Spots
          </h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--ink-muted)' }}>
            Subtle pitfalls observed in coaching or exam post-mortems so Aristotle checks them with
            you proactively.
          </p>
        </div>
        <span
          className="font-mono-code text-xs px-1.5 py-0.5 rounded tabular-nums"
          style={{
            backgroundColor: 'var(--accent-violet-soft)',
            color: 'var(--accent-violet)',
          }}
        >
          {spots.length}
        </span>
      </div>

      {spots.length === 0 ? (
        <p className="text-xs py-2 m-0" style={{ color: 'var(--ink-muted)' }}>
          No recurring blind spots tracked yet. Add any habit you want Aristotle to watch out for.
        </p>
      ) : (
        <ul
          className="border rounded-md divide-y list-none p-0 m-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {spots.map((spot, idx) => (
            <li
              key={`${idx}-${spot.domain}-${spot.observedAt}`}
              className="wb-row px-3.5 py-3 space-y-2"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {editingSpotIdx === idx ? (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <input
                    aria-label="Edit blind spot domain"
                    type="text"
                    value={editingSpotDomain}
                    onChange={(e) => setEditingSpotDomain(e.target.value)}
                    placeholder="Domain"
                    className="desk-input sm:col-span-3 text-xs"
                  />
                  <select
                    aria-label="Edit blind spot course"
                    value={editingSpotCourse}
                    onChange={(e) => setEditingSpotCourse(e.target.value)}
                    className="desk-input sm:col-span-2 text-xs"
                  >
                    <option value="">General</option>
                    {editingSpotCourse && !courses.some((c) => c.code === editingSpotCourse) && (
                      <option value={editingSpotCourse}>{editingSpotCourse} (Archived)</option>
                    )}
                    {courses.map((c) => (
                      <option key={c.id} value={c.code}>
                        {c.code}
                      </option>
                    ))}
                  </select>
                  <input
                    aria-label="Edit blind spot description"
                    type="text"
                    value={editingSpotDesc}
                    onChange={(e) => setEditingSpotDesc(e.target.value)}
                    placeholder="Description"
                    className="desk-input sm:col-span-5 text-xs"
                  />
                  <div className="sm:col-span-2 flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={saving || !editingSpotDomain.trim() || !editingSpotDesc.trim()}
                      onClick={() => void handleSaveEditBlindSpot(idx)}
                      className="desk-btn-primary px-2.5 py-1.5 text-xs cursor-pointer"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingSpotIdx(null)}
                      className="desk-btn-secondary px-2 py-1.5 text-xs cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {spot.courseCode && (
                        <span
                          className="font-mono-code text-[11px] font-semibold px-2 py-0.5 rounded-full"
                          style={{
                            backgroundColor: 'var(--accent-indigo-soft)',
                            color: 'var(--accent-indigo)',
                          }}
                        >
                          {spot.courseCode}
                        </span>
                      )}
                      <span
                        className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                        style={{
                          backgroundColor: 'var(--accent-violet-soft)',
                          color: 'var(--accent-violet)',
                        }}
                      >
                        {spot.domain}
                      </span>
                      <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                        Observed {formatDateShort(spot.observedAt)}
                      </span>
                    </div>
                    <p className="text-sm">{spot.description}</p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      aria-label={`Edit blind spot: ${spot.domain}`}
                      onClick={() => startEditBlindSpot(idx)}
                      className="desk-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-xs cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" aria-hidden="true" />
                      Edit
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete blind spot: ${spot.domain}`}
                      disabled={saving}
                      onClick={() => void handleDeleteBlindSpot(idx)}
                      className="desk-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-xs cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                      Delete
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <form
        onSubmit={(e) => void handleAddBlindSpot(e)}
        className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-1 items-end"
      >
        <div className="sm:col-span-3">
          <label htmlFor="bs-domain" className="wb-field-label">Domain</label>
          <input
            id="bs-domain"
            aria-label="Blind spot domain"
            type="text"
            value={newSpotDomain}
            onChange={(e) => setNewSpotDomain(e.target.value)}
            placeholder="e.g. Induction, Memory Safety"
            className="desk-input w-full text-xs"
          />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="bs-course" className="wb-field-label">Course</label>
          <select
            id="bs-course"
            aria-label="Blind spot course"
            value={newSpotCourse}
            onChange={(e) => setNewSpotCourse(e.target.value)}
            className="desk-input w-full text-xs"
          >
            <option value="">General (all courses)</option>
            {courses.map((c) => (
              <option key={c.id} value={c.code}>
                {c.code}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-5">
          <label htmlFor="bs-desc" className="wb-field-label">Description</label>
          <input
            id="bs-desc"
            aria-label="Blind spot description"
            type="text"
            value={newSpotDesc}
            onChange={(e) => setNewSpotDesc(e.target.value)}
            placeholder="Describe the recurring mistake to watch for..."
            className="desk-input w-full text-xs"
          />
        </div>
        <div className="sm:col-span-2">
          <button
            type="submit"
            disabled={saving || !newSpotDomain.trim() || !newSpotDesc.trim()}
            className="desk-btn-primary w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Add Blind Spot
          </button>
        </div>
      </form>
    </section>
  );
}
