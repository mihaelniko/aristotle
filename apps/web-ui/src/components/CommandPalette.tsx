import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Archive,
  BookOpen,
  Compass,
  CornerDownLeft,
  GraduationCap,
  Layers,
  Moon,
  Play,
  Search,
  Sparkles,
  Sun,
  UserCog,
} from 'lucide-react';
import type { HydratedSessionDto } from '@aristotle/shared';
import type { Course } from '../lib/api-client.js';
import type { ThemeMode } from '../lib/theme-store.js';

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (path: string) => void;
  courses: Course[];
  activeSessions: HydratedSessionDto[];
  theme: ThemeMode;
  onToggleTheme: () => void;
}

interface PaletteItem {
  id: string;
  group: 'Active Sessions' | 'Navigation' | 'Courses' | 'Preferences';
  label: string;
  hint?: string;
  keywords: string;
  icon: ReactNode;
  colorDot?: string;
  run: () => void;
}

export function CommandPalette({
  open,
  onClose,
  onNavigate,
  courses,
  activeSessions,
  theme,
  onToggleTheme,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const courseById = new Map(courses.map((c) => [c.id, c]));
    const list: PaletteItem[] = [];

    for (const sess of activeSessions.slice(0, 3)) {
      const course = courseById.get(sess.courseId);
      const code = course?.code ?? 'Session';
      list.push({
        id: `session-${sess.id}`,
        group: 'Active Sessions',
        label: `Resume ${code} · ${sess.mode}`,
        hint: `${Math.floor((sess.activeFocusSec ?? 0) / 60)}m · ${sess.status}`,
        keywords: `resume session ${code} ${course?.name ?? ''} ${sess.mode}`,
        icon: <Play className="w-3.5 h-3.5" style={{ color: 'var(--accent-emerald)' }} aria-hidden="true" />,
        run: () => onNavigate(`/sessions/${sess.id}`),
      });
    }

    const navEntries: Array<{ path: string; label: string; hint: string; icon: ReactNode; kw: string }> = [
      { path: '/', label: 'Dashboard', hint: 'Today’s focus queue', icon: <Compass className="w-3.5 h-3.5" aria-hidden="true" />, kw: 'home today queue overview' },
      { path: '/courses', label: 'Courses', hint: 'Quartiles & grading rules', icon: <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />, kw: 'quartiles syllabus classes' },
      { path: '/exams', label: 'Exams', hint: 'Blueprints & timed mocks', icon: <GraduationCap className="w-3.5 h-3.5" aria-hidden="true" />, kw: 'midterm final mock test readiness' },
      { path: '/catchup', label: 'Catch-Up', hint: 'Calm backlog triage', icon: <Layers className="w-3.5 h-3.5" aria-hidden="true" />, kw: 'backlog missed lecture triage' },
      { path: '/aha', label: 'Aha! Journal', hint: 'Breakthroughs & analogies', icon: <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />, kw: 'insights breakthroughs notes' },
      { path: '/archive', label: 'Archive', hint: 'Search across Q1–Q4', icon: <Archive className="w-3.5 h-3.5" aria-hidden="true" />, kw: 'history search past quartiles' },
      { path: '/profile', label: 'Learner Profile & Settings', hint: 'Patterns, notifications, .ics sync', icon: <UserCog className="w-3.5 h-3.5" aria-hidden="true" />, kw: 'settings preferences ics canvas calendar notifications' },
    ];

    for (const nav of navEntries) {
      list.push({
        id: `nav-${nav.path}`,
        group: 'Navigation',
        label: nav.label,
        hint: nav.hint,
        keywords: `${nav.label} ${nav.hint} ${nav.kw}`,
        icon: nav.icon,
        run: () => onNavigate(nav.path),
      });
    }

    for (const course of courses) {
      list.push({
        id: `course-${course.id}`,
        group: 'Courses',
        label: `${course.code} — ${course.name}`,
        hint: `${course.ects} ECTS`,
        keywords: `${course.code} ${course.name} ${course.archetype}`,
        colorDot: course.colorHex,
        icon: <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />,
        run: () => onNavigate(`/courses/${course.id}`),
      });
    }

    list.push({
      id: 'pref-theme',
      group: 'Preferences',
      label: theme === 'dark' ? 'Switch to Paper (Light) theme' : 'Switch to Workbench (Dark) theme',
      hint: 'Appearance',
      keywords: 'theme dark light paper slate appearance color',
      icon:
        theme === 'dark' ? (
          <Sun className="w-3.5 h-3.5" aria-hidden="true" />
        ) : (
          <Moon className="w-3.5 h-3.5" aria-hidden="true" />
        ),
      run: onToggleTheme,
    });

    return list;
  }, [courses, activeSessions, theme, onNavigate, onToggleTheme]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    const tokens = q.split(/\s+/).filter(Boolean);
    return items.filter((item) => {
      const hay = `${item.label} ${item.hint ?? ''} ${item.keywords}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [items, query]);

  useEffect(() => {
    setSelectedIndex((prev) => (filtered.length === 0 ? 0 : Math.min(prev, filtered.length - 1)));
  }, [filtered.length]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((i) => (filtered.length === 0 ? 0 : (i + 1) % filtered.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((i) =>
          filtered.length === 0 ? 0 : (i - 1 + filtered.length) % filtered.length
        );
      } else if (e.key === 'Enter' && filtered[selectedIndex]) {
        e.preventDefault();
        const target = filtered[selectedIndex];
        onClose();
        target.run();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, filtered, selectedIndex, onClose]);

  if (!open) return null;

  // Group filtered items preserving order
  const groups: Array<{ name: PaletteItem['group']; entries: Array<{ item: PaletteItem; flatIndex: number }> }> = [];
  filtered.forEach((item, flatIndex) => {
    const last = groups[groups.length - 1];
    if (last && last.name === item.group) {
      last.entries.push({ item, flatIndex });
    } else {
      groups.push({ name: item.group, entries: [{ item, flatIndex }] });
    }
  });

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center pt-[14vh] px-4 backdrop-blur-[3px]"
      style={{
        backgroundColor: 'color-mix(in srgb, var(--bg-canvas) 72%, rgba(0, 0, 0, 0.45))',
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="w-full max-w-lg rounded-lg overflow-hidden flex flex-col max-h-[68vh]"
        style={{
          backgroundColor: 'var(--bg-pane)',
          boxShadow: 'var(--shadow-modal)',
        }}
      >
        <div
          className="flex items-center gap-2.5 px-3.5 py-3 border-b"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--ink-muted)' }} aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            aria-label="Jump to page, course, or action"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder="Jump to page, course, active session, or action…"
            className="flex-1 bg-transparent border-0 outline-none text-sm"
            style={{ color: 'var(--ink-primary)' }}
          />
          <span className="wb-kbd">Esc</span>
        </div>

        <div className="overflow-y-auto py-1.5 flex-1">
          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs" style={{ color: 'var(--ink-muted)' }}>
              No matching pages, courses, or actions.
            </div>
          ) : (
            groups.map((group) => (
              <div key={group.name} className="py-1">
                <div
                  className="px-3.5 py-1 text-[11px] font-medium"
                  style={{ color: 'var(--ink-muted)' }}
                >
                  {group.name}
                </div>
                {group.entries.map(({ item, flatIndex }) => {
                  const isSelected = flatIndex === selectedIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setSelectedIndex(flatIndex)}
                      onClick={() => {
                        onClose();
                        item.run();
                      }}
                      className="w-full px-3.5 py-2 flex items-center justify-between gap-3 text-left text-xs cursor-pointer transition-colors"
                      style={{
                        backgroundColor: isSelected ? 'var(--bg-active)' : 'transparent',
                        color: isSelected ? 'var(--ink-primary)' : 'var(--ink-secondary)',
                      }}
                    >
                      <span className="inline-flex items-center gap-2.5 min-w-0">
                        {item.colorDot ? (
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: item.colorDot }}
                            aria-hidden="true"
                          />
                        ) : (
                          <span style={{ color: isSelected ? 'var(--accent-primary)' : 'var(--ink-muted)' }}>
                            {item.icon}
                          </span>
                        )}
                        <span className="font-medium truncate" style={{ color: 'var(--ink-primary)' }}>
                          {item.label}
                        </span>
                      </span>

                      <span className="inline-flex items-center gap-2 shrink-0">
                        {item.hint && (
                          <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                            {item.hint}
                          </span>
                        )}
                        {isSelected && (
                          <CornerDownLeft
                            className="w-3 h-3"
                            style={{ color: 'var(--accent-primary)' }}
                            aria-hidden="true"
                          />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
