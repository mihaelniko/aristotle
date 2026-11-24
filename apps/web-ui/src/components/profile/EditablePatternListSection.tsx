import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';

export type PatternMutationAction = 'added' | 'updated' | 'removed';

export interface EditablePatternListSectionProps {
  title: string;
  description: string;
  icon: ReactNode;
  badgeBackground: string;
  badgeColor: string;
  emptyMessage: string;
  itemLabel: string;
  addInputLabel: string;
  addPlaceholder: string;
  addButtonLabel: string;
  patterns: string[];
  saving: boolean;
  onSavePatterns: (nextPatterns: string[], action: PatternMutationAction) => Promise<boolean>;
}

export function EditablePatternListSection({
  title,
  description,
  icon,
  badgeBackground,
  badgeColor,
  emptyMessage,
  itemLabel,
  addInputLabel,
  addPlaceholder,
  addButtonLabel,
  patterns,
  saving,
  onSavePatterns,
}: EditablePatternListSectionProps) {
  const [items, setItems] = useState<string[]>(patterns);
  const [newPattern, setNewPattern] = useState('');
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [editingVal, setEditingVal] = useState('');
  const [duplicateNotice, setDuplicateNotice] = useState<string | null>(null);

  const patternsKey = JSON.stringify(patterns);
  useEffect(() => {
    setItems(JSON.parse(patternsKey) as string[]);
  }, [patternsKey]);

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newPattern.trim();
    if (!trimmed) return;
    const exists = items.some((p) => p.trim().toLowerCase() === trimmed.toLowerCase());
    if (exists) {
      setDuplicateNotice('That pattern is already listed.');
      return;
    }
    setDuplicateNotice(null);
    const next = [...items, trimmed];
    const ok = await onSavePatterns(next, 'added');
    if (ok) {
      setItems(next);
      setNewPattern('');
    }
  };

  const handleSaveEdit = async (idx: number) => {
    const trimmed = editingVal.trim();
    if (!trimmed) return;
    setDuplicateNotice(null);
    const next = items.map((item, i) => (i === idx ? trimmed : item));
    const ok = await onSavePatterns(next, 'updated');
    if (ok) {
      setItems(next);
      setEditingIdx(null);
      setEditingVal('');
    }
  };

  const handleDelete = async (idx: number) => {
    setDuplicateNotice(null);
    const next = items.filter((_, i) => i !== idx);
    const ok = await onSavePatterns(next, 'removed');
    if (ok) {
      setItems(next);
      setEditingIdx((prev) => {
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
            {icon}
            {title}
          </h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--ink-muted)' }}>
            {description}
          </p>
        </div>
        <span
          className="font-mono-code text-xs px-1.5 py-0.5 rounded tabular-nums"
          style={{
            backgroundColor: badgeBackground,
            color: badgeColor,
          }}
        >
          {items.length}
        </span>
      </div>

      {items.length === 0 ? (
        <p className="text-xs py-2 m-0" style={{ color: 'var(--ink-muted)' }}>
          {emptyMessage}
        </p>
      ) : (
        <ul
          className="border rounded-md divide-y list-none p-0 m-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {items.map((pattern, idx) => (
            <li
              key={`${idx}-${pattern}`}
              className="wb-row px-3 py-2.5 flex items-start justify-between gap-2"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {editingIdx === idx ? (
                <div className="flex-1 flex flex-col sm:flex-row gap-2">
                  <input
                    aria-label={`Edit ${itemLabel} ${idx + 1}`}
                    type="text"
                    value={editingVal}
                    onChange={(e) => setEditingVal(e.target.value)}
                    className="desk-input flex-1 text-xs"
                  />
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={saving || !editingVal.trim()}
                      onClick={() => void handleSaveEdit(idx)}
                      className="desk-btn-primary inline-flex items-center gap-1 px-2.5 py-1 text-xs cursor-pointer"
                    >
                      <Check className="w-3 h-3" aria-hidden="true" />
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingIdx(null)}
                      className="desk-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-xs cursor-pointer"
                    >
                      <X className="w-3 h-3" aria-hidden="true" />
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <span className="text-sm leading-snug">{pattern}</span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      aria-label={`Edit ${itemLabel}: ${pattern}`}
                      onClick={() => {
                        setEditingIdx(idx);
                        setEditingVal(pattern);
                      }}
                      className="desk-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-xs cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" aria-hidden="true" />
                      Edit
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${itemLabel}: ${pattern}`}
                      disabled={saving}
                      onClick={() => void handleDelete(idx)}
                      className="desk-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-xs cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                      Delete
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={(e) => void handleAdd(e)} className="flex gap-2">
        <input
          aria-label={addInputLabel}
          type="text"
          value={newPattern}
          onChange={(e) => {
            setNewPattern(e.target.value);
            if (duplicateNotice) setDuplicateNotice(null);
          }}
          placeholder={addPlaceholder}
          className="desk-input flex-1 text-xs"
        />
        <button
          type="submit"
          disabled={saving || !newPattern.trim()}
          className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-2 text-xs cursor-pointer shrink-0"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          {addButtonLabel}
        </button>
      </form>

      {duplicateNotice && (
        <p role="status" className="text-xs" style={{ color: 'var(--ink-muted)' }}>
          {duplicateNotice}
        </p>
      )}
    </section>
  );
}
