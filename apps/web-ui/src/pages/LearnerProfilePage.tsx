import { useContext, useEffect, useState, type FormEvent } from 'react';
import { QueryClientContext, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  BellOff,
  Check,
  Clock,
  Compass,
  Eye,
  Moon,
  Pencil,
  Plus,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  apiClient,
  type Course,
  type LearnerBlindSpot,
  type LearnerProfile,
  type UpdateLearnerProfileRequest,
} from '../lib/api-client.js';

export interface LearnerProfilePageProps {
  profile?: LearnerProfile;
  courses?: Course[];
  onUpdateProfile?: (patch: UpdateLearnerProfileRequest) => Promise<LearnerProfile | void> | void;
  onToggleCourseMute?: (courseId: string, notificationsMuted: boolean) => Promise<void> | void;
  isLoading?: boolean;
  errorMessage?: string | null;
}

const DEFAULT_PROFILE: LearnerProfile = {
  id: 1,
  effectivePatterns: [],
  avoidPatterns: [],
  blindSpots: [],
  pacingProfile: {
    preferredStepMinutes: 8,
    comfortableSessionMinutes: 45,
    warmupConcepts: 2,
  },
  dailyGoalMin: 15,
  idleTimeoutSec: 300,
  quietHours: {
    enabled: true,
    start: '22:30',
    end: '08:30',
  },
  notificationPrefs: {
    enabled: true,
    deadlineLeadHours: 24,
    inactivityDays: 3,
  },
  updatedAt: '',
};

function formatDateShort(iso: string): string {
  if (!iso) return '';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso.slice(0, 10);
  return new Date(parsed).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function LearnerProfileView({
  profile: incomingProfile,
  courses = [],
  onUpdateProfile,
  onToggleCourseMute,
  isLoading = false,
  errorMessage = null,
}: LearnerProfilePageProps) {
  const profile = incomingProfile ?? DEFAULT_PROFILE;

  // Local mirror for controlled-test responsiveness when parent callback doesn't re-pass new prop
  const [effectivePatterns, setEffectivePatterns] = useState<string[]>(profile.effectivePatterns);
  const [avoidPatterns, setAvoidPatterns] = useState<string[]>(profile.avoidPatterns);
  const [blindSpots, setBlindSpots] = useState<LearnerBlindSpot[]>(profile.blindSpots);

  // Add/edit states for Effective Patterns
  const [newEffective, setNewEffective] = useState('');
  const [editingEffIdx, setEditingEffIdx] = useState<number | null>(null);
  const [editingEffVal, setEditingEffVal] = useState('');

  // Add/edit states for Avoid Patterns
  const [newAvoid, setNewAvoid] = useState('');
  const [editingAvoidIdx, setEditingAvoidIdx] = useState<number | null>(null);
  const [editingAvoidVal, setEditingAvoidVal] = useState('');

  // Add/edit states for Blind Spots
  const [newSpotDomain, setNewSpotDomain] = useState('');
  const [newSpotCourse, setNewSpotCourse] = useState('');
  const [newSpotDesc, setNewSpotDesc] = useState('');
  const [editingSpotIdx, setEditingSpotIdx] = useState<number | null>(null);
  const [editingSpotDomain, setEditingSpotDomain] = useState('');
  const [editingSpotCourse, setEditingSpotCourse] = useState('');
  const [editingSpotDesc, setEditingSpotDesc] = useState('');

  // Pacing, focus, quiet hours & notifications (stored as string drafts so clearing/editing feels natural)
  const [preferredStepInput, setPreferredStepInput] = useState(
    String(profile.pacingProfile.preferredStepMinutes)
  );
  const [comfortableSessionInput, setComfortableSessionInput] = useState(
    String(profile.pacingProfile.comfortableSessionMinutes)
  );
  const [warmupConceptsInput, setWarmupConceptsInput] = useState(
    String(profile.pacingProfile.warmupConcepts)
  );
  const [dailyGoalInput, setDailyGoalInput] = useState(String(profile.dailyGoalMin));
  const [idleTimeoutInput, setIdleTimeoutInput] = useState(String(profile.idleTimeoutSec));
  const [quietEnabled, setQuietEnabled] = useState(profile.quietHours.enabled);
  const [quietStart, setQuietStart] = useState(profile.quietHours.start);
  const [quietEnd, setQuietEnd] = useState(profile.quietHours.end);
  const [notifEnabled, setNotifEnabled] = useState(profile.notificationPrefs.enabled);
  const [deadlineLeadInput, setDeadlineLeadInput] = useState(
    String(profile.notificationPrefs.deadlineLeadHours)
  );
  const [inactivityDaysInput, setInactivityDaysInput] = useState(
    String(profile.notificationPrefs.inactivityDays)
  );

  // Per-course mute local mirror
  const [mutedMap, setMutedMap] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(courses.map((c) => [c.id, c.notificationsMuted]))
  );

  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  useEffect(() => {
    setEffectivePatterns(profile.effectivePatterns);
    setAvoidPatterns(profile.avoidPatterns);
    setBlindSpots(profile.blindSpots);
    setPreferredStepInput(String(profile.pacingProfile.preferredStepMinutes));
    setComfortableSessionInput(String(profile.pacingProfile.comfortableSessionMinutes));
    setWarmupConceptsInput(String(profile.pacingProfile.warmupConcepts));
    setDailyGoalInput(String(profile.dailyGoalMin));
    setIdleTimeoutInput(String(profile.idleTimeoutSec));
    setQuietEnabled(profile.quietHours.enabled);
    setQuietStart(profile.quietHours.start);
    setQuietEnd(profile.quietHours.end);
    setNotifEnabled(profile.notificationPrefs.enabled);
    setDeadlineLeadInput(String(profile.notificationPrefs.deadlineLeadHours));
    setInactivityDaysInput(String(profile.notificationPrefs.inactivityDays));
  }, [profile]);

  useEffect(() => {
    setMutedMap(Object.fromEntries(courses.map((c) => [c.id, c.notificationsMuted])));
  }, [courses]);

  async function commitPatch(patch: UpdateLearnerProfileRequest, notice: string): Promise<boolean> {
    setSaving(true);
    setLocalError(null);
    setSavedBanner(null);
    try {
      await onUpdateProfile?.(patch);
      setSavedBanner(notice);
      return true;
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to save learner profile changes.');
      return false;
    } finally {
      setSaving(false);
    }
  }

  // ── Effective Patterns handlers ───────────────────────────────────────────

  const handleAddEffective = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newEffective.trim();
    if (!trimmed) return;
    const exists = effectivePatterns.some((p) => p.trim().toLowerCase() === trimmed.toLowerCase());
    const next = exists ? effectivePatterns : [...effectivePatterns, trimmed];
    const ok = await commitPatch({ effectivePatterns: next }, 'Effective pattern added.');
    if (ok) {
      setEffectivePatterns(next);
      setNewEffective('');
    }
  };

  const handleSaveEditEffective = async (idx: number) => {
    const trimmed = editingEffVal.trim();
    if (!trimmed) return;
    const next = effectivePatterns.map((item, i) => (i === idx ? trimmed : item));
    const ok = await commitPatch({ effectivePatterns: next }, 'Effective pattern updated.');
    if (ok) {
      setEffectivePatterns(next);
      setEditingEffIdx(null);
      setEditingEffVal('');
    }
  };

  const handleDeleteEffective = async (idx: number) => {
    const next = effectivePatterns.filter((_, i) => i !== idx);
    const ok = await commitPatch({ effectivePatterns: next }, 'Effective pattern removed.');
    if (ok) {
      setEffectivePatterns(next);
      if (editingEffIdx === idx) setEditingEffIdx(null);
    }
  };

  // ── Avoid Patterns handlers ───────────────────────────────────────────────

  const handleAddAvoid = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newAvoid.trim();
    if (!trimmed) return;
    const exists = avoidPatterns.some((p) => p.trim().toLowerCase() === trimmed.toLowerCase());
    const next = exists ? avoidPatterns : [...avoidPatterns, trimmed];
    const ok = await commitPatch({ avoidPatterns: next }, 'Pattern to avoid added.');
    if (ok) {
      setAvoidPatterns(next);
      setNewAvoid('');
    }
  };

  const handleSaveEditAvoid = async (idx: number) => {
    const trimmed = editingAvoidVal.trim();
    if (!trimmed) return;
    const next = avoidPatterns.map((item, i) => (i === idx ? trimmed : item));
    const ok = await commitPatch({ avoidPatterns: next }, 'Pattern to avoid updated.');
    if (ok) {
      setAvoidPatterns(next);
      setEditingAvoidIdx(null);
      setEditingAvoidVal('');
    }
  };

  const handleDeleteAvoid = async (idx: number) => {
    const next = avoidPatterns.filter((_, i) => i !== idx);
    const ok = await commitPatch({ avoidPatterns: next }, 'Pattern to avoid removed.');
    if (ok) {
      setAvoidPatterns(next);
      if (editingAvoidIdx === idx) setEditingAvoidIdx(null);
    }
  };

  // ── Blind Spots handlers ──────────────────────────────────────────────────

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
    const next = [...blindSpots, entry];
    const ok = await commitPatch({ blindSpots: next }, 'Blind spot recorded.');
    if (ok) {
      setBlindSpots(next);
      setNewSpotDomain('');
      setNewSpotCourse('');
      setNewSpotDesc('');
    }
  };

  const startEditBlindSpot = (idx: number) => {
    const target = blindSpots[idx];
    if (!target) return;
    setEditingSpotIdx(idx);
    setEditingSpotDomain(target.domain);
    setEditingSpotCourse(target.courseCode ?? '');
    setEditingSpotDesc(target.description);
  };

  const handleSaveEditBlindSpot = async (idx: number) => {
    const domain = editingSpotDomain.trim();
    const description = editingSpotDesc.trim();
    const existing = blindSpots[idx];
    if (!existing || !domain || !description) return;
    const updatedSpot: LearnerBlindSpot = {
      ...(editingSpotCourse ? { courseCode: editingSpotCourse } : {}),
      domain,
      description,
      observedAt: existing.observedAt,
    };
    const next = blindSpots.map((spot, i) => (i === idx ? updatedSpot : spot));
    const ok = await commitPatch({ blindSpots: next }, 'Blind spot updated.');
    if (ok) {
      setBlindSpots(next);
      setEditingSpotIdx(null);
    }
  };

  const handleDeleteBlindSpot = async (idx: number) => {
    const next = blindSpots.filter((_, i) => i !== idx);
    const ok = await commitPatch({ blindSpots: next }, 'Blind spot removed.');
    if (ok) {
      setBlindSpots(next);
      if (editingSpotIdx === idx) setEditingSpotIdx(null);
    }
  };

  // ── Preferences & Course Mute handlers ────────────────────────────────────

  const handleSavePreferences = async (e: FormEvent) => {
    e.preventDefault();
    const parsedStep = Number.parseInt(preferredStepInput, 10);
    const parsedSession = Number.parseInt(comfortableSessionInput, 10);
    const parsedWarmup = Number.parseInt(warmupConceptsInput, 10);
    const parsedGoal = Number.parseInt(dailyGoalInput, 10);
    const parsedIdle = Number.parseInt(idleTimeoutInput, 10);
    const parsedLead = Number.parseInt(deadlineLeadInput, 10);
    const parsedInactivity = Number.parseInt(inactivityDaysInput, 10);

    if (Number.isNaN(parsedStep) || parsedStep < 2 || parsedStep > 30) {
      setLocalError('Preferred step must be between 2 and 30 minutes.');
      return;
    }
    if (Number.isNaN(parsedSession) || parsedSession < 15 || parsedSession > 180) {
      setLocalError('Comfortable session must be between 15 and 180 minutes.');
      return;
    }
    if (Number.isNaN(parsedWarmup) || parsedWarmup < 0 || parsedWarmup > 5) {
      setLocalError('Warm-up concepts must be between 0 and 5.');
      return;
    }
    if (Number.isNaN(parsedGoal) || parsedGoal < 5 || parsedGoal > 360) {
      setLocalError('Daily goal must be between 5 and 360 minutes.');
      return;
    }
    if (Number.isNaN(parsedIdle) || parsedIdle < 60 || parsedIdle > 1800) {
      setLocalError('Idle timeout must be between 60 and 1800 seconds.');
      return;
    }
    if (Number.isNaN(parsedLead) || parsedLead < 1 || parsedLead > 168) {
      setLocalError('Deadline lead time must be between 1 and 168 hours.');
      return;
    }
    if (Number.isNaN(parsedInactivity) || parsedInactivity < 1 || parsedInactivity > 30) {
      setLocalError('Inactivity nudge must be between 1 and 30 days.');
      return;
    }

    const patch: UpdateLearnerProfileRequest = {
      pacingProfile: {
        preferredStepMinutes: parsedStep,
        comfortableSessionMinutes: parsedSession,
        warmupConcepts: parsedWarmup,
      },
      dailyGoalMin: parsedGoal,
      idleTimeoutSec: parsedIdle,
      quietHours: {
        enabled: quietEnabled,
        start: quietStart,
        end: quietEnd,
      },
      notificationPrefs: {
        enabled: notifEnabled,
        deadlineLeadHours: parsedLead,
        inactivityDays: parsedInactivity,
      },
    };
    await commitPatch(patch, 'Preferences saved.');
  };

  const handleCourseMuteToggle = async (course: Course) => {
    const nextMuted = !(mutedMap[course.id] ?? course.notificationsMuted);
    setLocalError(null);
    setSavedBanner(null);
    try {
      await onToggleCourseMute?.(course.id, nextMuted);
      setMutedMap((prev) => ({ ...prev, [course.id]: nextMuted }));
      setSavedBanner(
        nextMuted
          ? `Muted notifications for ${course.code}.`
          : `Enabled notifications for ${course.code}.`
      );
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : `Could not update notification setting for ${course.code}.`
      );
    }
  };

  const activeError = localError ?? errorMessage;
  const numericIdle = Number.parseInt(idleTimeoutInput, 10);
  const safeIdle = Number.isNaN(numericIdle) ? profile.idleTimeoutSec : numericIdle;
  const idleMinutesDisplay = (safeIdle / 60).toFixed(safeIdle % 60 === 0 ? 0 : 1);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p
            className="text-xs font-medium uppercase tracking-wider"
            style={{ color: 'var(--accent-indigo)' }}
          >
            Inspectable Personal Learner Model
          </p>
          <h1 className="text-2xl font-semibold tracking-tight mt-0.5">Learner Profile</h1>
          <p className="text-sm mt-1 max-w-2xl" style={{ color: 'var(--ink-muted)' }}>
            Aristotle injects this profile into every tutoring session dossier and updates it as you
            study. You own every line — edit, refine, or remove anything anytime.
          </p>
        </div>

        {profile.updatedAt && (
          <div className="desk-pane px-3.5 py-2 text-xs" style={{ color: 'var(--ink-muted)' }}>
            Last updated{' '}
            <span className="font-mono-code" style={{ color: 'var(--ink-primary)' }}>
              {formatDateShort(profile.updatedAt)}
            </span>
          </div>
        )}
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
            onClick={() => setLocalError(null)}
            className="desk-btn-secondary px-2 py-1 text-xs cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {savedBanner && (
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
          <span>{savedBanner}</span>
        </div>
      )}

      {isLoading ? (
        <div className="desk-pane p-8 text-sm" style={{ color: 'var(--ink-muted)' }}>
          Loading personal learner model…
        </div>
      ) : (
        <>
          {/* Explanation Patterns (2-column grid) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Effective Explanation Patterns */}
            <section className="desk-pane p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold inline-flex items-center gap-2">
                    <Sparkles
                      className="w-4 h-4"
                      style={{ color: 'var(--accent-emerald)' }}
                      aria-hidden="true"
                    />
                    Effective Explanation Patterns
                  </h2>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--ink-muted)' }}>
                    Approaches and analogies that consistently make concepts click for you.
                  </p>
                </div>
                <span
                  className="font-mono-code text-xs px-2 py-0.5 rounded-full"
                  style={{
                    backgroundColor: 'var(--accent-emerald-soft)',
                    color: 'var(--accent-emerald)',
                  }}
                >
                  {effectivePatterns.length}
                </span>
              </div>

              {effectivePatterns.length === 0 ? (
                <p className="text-xs py-2" style={{ color: 'var(--ink-muted)' }}>
                  No effective patterns recorded yet. Add one below or let Aristotle observe them
                  during sessions.
                </p>
              ) : (
                <ul className="space-y-2">
                  {effectivePatterns.map((pattern, idx) => (
                    <li
                      key={`${idx}-${pattern}`}
                      className="desk-pane-subtle px-3 py-2.5 flex items-start justify-between gap-2"
                    >
                      {editingEffIdx === idx ? (
                        <div className="flex-1 flex flex-col sm:flex-row gap-2">
                          <input
                            aria-label={`Edit effective pattern ${idx + 1}`}
                            type="text"
                            value={editingEffVal}
                            onChange={(e) => setEditingEffVal(e.target.value)}
                            className="desk-input flex-1 text-xs"
                          />
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={saving || !editingEffVal.trim()}
                              onClick={() => void handleSaveEditEffective(idx)}
                              className="desk-btn-primary inline-flex items-center gap-1 px-2.5 py-1 text-xs cursor-pointer"
                            >
                              <Check className="w-3 h-3" aria-hidden="true" />
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingEffIdx(null)}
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
                              aria-label={`Edit effective pattern: ${pattern}`}
                              onClick={() => {
                                setEditingEffIdx(idx);
                                setEditingEffVal(pattern);
                              }}
                              className="desk-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-xs cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" aria-hidden="true" />
                              Edit
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete effective pattern: ${pattern}`}
                              disabled={saving}
                              onClick={() => void handleDeleteEffective(idx)}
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

              <form onSubmit={(e) => void handleAddEffective(e)} className="flex gap-2">
                <input
                  aria-label="New effective explanation pattern"
                  type="text"
                  value={newEffective}
                  onChange={(e) => setNewEffective(e.target.value)}
                  placeholder="e.g. Trace a 3-node example before proving the general theorem"
                  className="desk-input flex-1 text-xs"
                />
                <button
                  type="submit"
                  disabled={saving || !newEffective.trim()}
                  className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-2 text-xs cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Add Effective Pattern
                </button>
              </form>
            </section>

            {/* Patterns to Avoid */}
            <section className="desk-pane p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold inline-flex items-center gap-2">
                    <ShieldAlert
                      className="w-4 h-4"
                      style={{ color: 'var(--accent-amber)' }}
                      aria-hidden="true"
                    />
                    Patterns to Avoid
                  </h2>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--ink-muted)' }}>
                    Teaching styles or shortcuts that confuse you or break your flow.
                  </p>
                </div>
                <span
                  className="font-mono-code text-xs px-2 py-0.5 rounded-full"
                  style={{
                    backgroundColor: 'var(--accent-amber-soft)',
                    color: 'var(--accent-amber)',
                  }}
                >
                  {avoidPatterns.length}
                </span>
              </div>

              {avoidPatterns.length === 0 ? (
                <p className="text-xs py-2" style={{ color: 'var(--ink-muted)' }}>
                  No ineffective patterns listed yet. Tell Aristotle what to steer clear of.
                </p>
              ) : (
                <ul className="space-y-2">
                  {avoidPatterns.map((pattern, idx) => (
                    <li
                      key={`${idx}-${pattern}`}
                      className="desk-pane-subtle px-3 py-2.5 flex items-start justify-between gap-2"
                    >
                      {editingAvoidIdx === idx ? (
                        <div className="flex-1 flex flex-col sm:flex-row gap-2">
                          <input
                            aria-label={`Edit pattern to avoid ${idx + 1}`}
                            type="text"
                            value={editingAvoidVal}
                            onChange={(e) => setEditingAvoidVal(e.target.value)}
                            className="desk-input flex-1 text-xs"
                          />
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={saving || !editingAvoidVal.trim()}
                              onClick={() => void handleSaveEditAvoid(idx)}
                              className="desk-btn-primary inline-flex items-center gap-1 px-2.5 py-1 text-xs cursor-pointer"
                            >
                              <Check className="w-3 h-3" aria-hidden="true" />
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingAvoidIdx(null)}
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
                              aria-label={`Edit pattern to avoid: ${pattern}`}
                              onClick={() => {
                                setEditingAvoidIdx(idx);
                                setEditingAvoidVal(pattern);
                              }}
                              className="desk-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-xs cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" aria-hidden="true" />
                              Edit
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete pattern to avoid: ${pattern}`}
                              disabled={saving}
                              onClick={() => void handleDeleteAvoid(idx)}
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

              <form onSubmit={(e) => void handleAddAvoid(e)} className="flex gap-2">
                <input
                  aria-label="New pattern to avoid"
                  type="text"
                  value={newAvoid}
                  onChange={(e) => setNewAvoid(e.target.value)}
                  placeholder="e.g. Long unbroken algebraic derivations without checkpoints"
                  className="desk-input flex-1 text-xs"
                />
                <button
                  type="submit"
                  disabled={saving || !newAvoid.trim()}
                  className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-2 text-xs cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Add Pattern to Avoid
                </button>
              </form>
            </section>
          </div>

          {/* Recurring Blind Spots */}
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
                  Subtle pitfalls observed in coaching or exam post-mortems so Aristotle checks them
                  with you proactively.
                </p>
              </div>
              <span
                className="font-mono-code text-xs px-2 py-0.5 rounded-full"
                style={{
                  backgroundColor: 'var(--accent-violet-soft)',
                  color: 'var(--accent-violet)',
                }}
              >
                {blindSpots.length}
              </span>
            </div>

            {blindSpots.length === 0 ? (
              <p className="text-xs py-2" style={{ color: 'var(--ink-muted)' }}>
                No recurring blind spots tracked yet. Add any habit you want Aristotle to watch out
                for.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {blindSpots.map((spot, idx) => (
                  <li
                    key={`${idx}-${spot.domain}-${spot.observedAt}`}
                    className="desk-pane-subtle p-3.5 space-y-2"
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
                            disabled={
                              saving || !editingSpotDomain.trim() || !editingSpotDesc.trim()
                            }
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
              className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-1"
            >
              <input
                aria-label="Blind spot domain"
                type="text"
                value={newSpotDomain}
                onChange={(e) => setNewSpotDomain(e.target.value)}
                placeholder="Domain (e.g. Induction, Memory Safety)"
                className="desk-input sm:col-span-3 text-xs"
              />
              <select
                aria-label="Blind spot course"
                value={newSpotCourse}
                onChange={(e) => setNewSpotCourse(e.target.value)}
                className="desk-input sm:col-span-2 text-xs"
              >
                <option value="">General (all courses)</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.code}>
                    {c.code}
                  </option>
                ))}
              </select>
              <input
                aria-label="Blind spot description"
                type="text"
                value={newSpotDesc}
                onChange={(e) => setNewSpotDesc(e.target.value)}
                placeholder="Describe the recurring mistake to watch for..."
                className="desk-input sm:col-span-5 text-xs"
              />
              <button
                type="submit"
                disabled={saving || !newSpotDomain.trim() || !newSpotDesc.trim()}
                className="desk-btn-primary sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Add Blind Spot
              </button>
            </form>
          </section>

          {/* Pacing, Focus & Notification Preferences */}
          <form onSubmit={(e) => void handleSavePreferences(e)} noValidate className="desk-pane p-5 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold inline-flex items-center gap-2">
                  <Compass
                    className="w-4 h-4"
                    style={{ color: 'var(--accent-indigo)' }}
                    aria-hidden="true"
                  />
                  Pacing, Focus &amp; Notification Preferences
                </h2>
                <p className="text-xs mt-0.5" style={{ color: 'var(--ink-muted)' }}>
                  Calibrate session rhythm, gentle consistency goals, quiet hours, and local Fedora
                  desktop nudges.
                </p>
              </div>
              <button
                type="submit"
                disabled={saving}
                className="desk-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
                {saving ? 'Saving…' : 'Save Preferences'}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Pacing Profile */}
              <div className="desk-pane-subtle p-4 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-1.5" style={{ color: 'var(--ink-secondary)' }}>
                  <Clock className="w-3.5 h-3.5" style={{ color: 'var(--accent-sky)' }} aria-hidden="true" />
                  Pacing &amp; Calibration
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="space-y-1 text-xs">
                    <span style={{ color: 'var(--ink-secondary)' }}>Preferred step (minutes)</span>
                    <input
                      aria-label="Preferred step (minutes)"
                      type="number"
                      min={2}
                      max={30}
                      value={preferredStepInput}
                      onChange={(e) => setPreferredStepInput(e.target.value)}
                      className="desk-input w-full font-mono-code"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span style={{ color: 'var(--ink-secondary)' }}>Comfortable session (min)</span>
                    <input
                      aria-label="Comfortable session (minutes)"
                      type="number"
                      min={15}
                      max={180}
                      value={comfortableSessionInput}
                      onChange={(e) => setComfortableSessionInput(e.target.value)}
                      className="desk-input w-full font-mono-code"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span style={{ color: 'var(--ink-secondary)' }}>Warm-up concepts</span>
                    <input
                      aria-label="Warm-up concepts"
                      type="number"
                      min={0}
                      max={5}
                      value={warmupConceptsInput}
                      onChange={(e) => setWarmupConceptsInput(e.target.value)}
                      className="desk-input w-full font-mono-code"
                    />
                  </label>
                </div>
              </div>

              {/* Focus & Consistency */}
              <div className="desk-pane-subtle p-4 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-1.5" style={{ color: 'var(--ink-secondary)' }}>
                  <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--accent-emerald)' }} aria-hidden="true" />
                  Focus &amp; Consistency
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1 text-xs">
                    <span style={{ color: 'var(--ink-secondary)' }}>Daily goal (minutes)</span>
                    <input
                      aria-label="Daily goal (minutes)"
                      type="number"
                      min={5}
                      max={360}
                      value={dailyGoalInput}
                      onChange={(e) => setDailyGoalInput(e.target.value)}
                      className="desk-input w-full font-mono-code"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span style={{ color: 'var(--ink-secondary)' }}>
                      Idle auto-pause ({idleMinutesDisplay} min)
                    </span>
                    <input
                      aria-label="Idle timeout (seconds)"
                      type="number"
                      min={60}
                      max={1800}
                      step={30}
                      value={idleTimeoutInput}
                      onChange={(e) => setIdleTimeoutInput(e.target.value)}
                      className="desk-input w-full font-mono-code"
                    />
                  </label>
                </div>
              </div>

              {/* Quiet Hours */}
              <div className="desk-pane-subtle p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-1.5" style={{ color: 'var(--ink-secondary)' }}>
                    <Moon className="w-3.5 h-3.5" style={{ color: 'var(--accent-indigo)' }} aria-hidden="true" />
                    Quiet Hours
                  </h3>
                  <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      aria-label="Enable quiet hours"
                      type="checkbox"
                      checked={quietEnabled}
                      onChange={(e) => setQuietEnabled(e.target.checked)}
                    />
                    <span>{quietEnabled ? 'Active' : 'Off'}</span>
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1 text-xs">
                    <span style={{ color: 'var(--ink-secondary)' }}>Start (HH:MM)</span>
                    <input
                      aria-label="Quiet hours start"
                      type="time"
                      value={quietStart}
                      disabled={!quietEnabled}
                      onChange={(e) => setQuietStart(e.target.value)}
                      className="desk-input w-full font-mono-code"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span style={{ color: 'var(--ink-secondary)' }}>End (HH:MM)</span>
                    <input
                      aria-label="Quiet hours end"
                      type="time"
                      value={quietEnd}
                      disabled={!quietEnabled}
                      onChange={(e) => setQuietEnd(e.target.value)}
                      className="desk-input w-full font-mono-code"
                    />
                  </label>
                </div>
              </div>

              {/* Proactive Fedora Notifications */}
              <div className="desk-pane-subtle p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-1.5" style={{ color: 'var(--ink-secondary)' }}>
                    <Bell className="w-3.5 h-3.5" style={{ color: 'var(--accent-amber)' }} aria-hidden="true" />
                    Proactive Fedora Notifications
                  </h3>
                  <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      aria-label="Enable Fedora notifications"
                      type="checkbox"
                      checked={notifEnabled}
                      onChange={(e) => setNotifEnabled(e.target.checked)}
                    />
                    <span>{notifEnabled ? 'Enabled' : 'Paused'}</span>
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1 text-xs">
                    <span style={{ color: 'var(--ink-secondary)' }}>Deadline lead (hours)</span>
                    <input
                      aria-label="Deadline lead (hours)"
                      type="number"
                      min={1}
                      max={168}
                      disabled={!notifEnabled}
                      value={deadlineLeadInput}
                      onChange={(e) => setDeadlineLeadInput(e.target.value)}
                      className="desk-input w-full font-mono-code"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span style={{ color: 'var(--ink-secondary)' }}>Inactivity nudge (days)</span>
                    <input
                      aria-label="Inactivity nudge (days)"
                      type="number"
                      min={1}
                      max={30}
                      disabled={!notifEnabled}
                      value={inactivityDaysInput}
                      onChange={(e) => setInactivityDaysInput(e.target.value)}
                      className="desk-input w-full font-mono-code"
                    />
                  </label>
                </div>
              </div>
            </div>

            {/* Per-Course Notification Mute Toggles */}
            {courses.length > 0 && (
              <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                <h3 className="text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-1.5" style={{ color: 'var(--ink-secondary)' }}>
                  <BellOff className="w-3.5 h-3.5" aria-hidden="true" />
                  Per-Course Notification Controls
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {courses.map((course) => {
                    const isMuted = mutedMap[course.id] ?? course.notificationsMuted;
                    return (
                      <label
                        key={course.id}
                        className="desk-pane-subtle px-3 py-2.5 flex items-center justify-between gap-2 text-xs cursor-pointer"
                      >
                        <div className="min-w-0">
                          <span className="font-mono-code font-semibold">{course.code}</span>
                          <p className="truncate" style={{ color: 'var(--ink-muted)' }}>
                            {course.name}
                          </p>
                        </div>
                        <span className="inline-flex items-center gap-1.5 shrink-0">
                          <input
                            aria-label={`Mute notifications for ${course.code}`}
                            type="checkbox"
                            checked={isMuted}
                            onChange={() => void handleCourseMuteToggle(course)}
                          />
                          <span style={{ color: isMuted ? 'var(--accent-amber)' : 'var(--ink-muted)' }}>
                            {isMuted ? 'Muted' : 'Active'}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </form>
        </>
      )}
    </div>
  );
}

function LiveLearnerProfilePage(props: LearnerProfilePageProps) {
  const queryClient = useQueryClient();

  const profileQuery = useQuery({
    queryKey: ['learner-profile'],
    queryFn: () => apiClient.getLearnerProfile(),
    enabled: props.profile === undefined,
  });

  const coursesQuery = useQuery({
    queryKey: ['courses'],
    queryFn: () => apiClient.listCourses({ includeArchived: false }),
    enabled: props.courses === undefined,
  });

  const updateProfileMutation = useMutation({
    mutationFn: (patch: UpdateLearnerProfileRequest) => apiClient.updateLearnerProfile(patch),
    onSuccess: (updated) => {
      queryClient.setQueryData(['learner-profile'], updated);
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
    },
  });

  const muteCourseMutation = useMutation({
    mutationFn: ({ courseId, notificationsMuted }: { courseId: string; notificationsMuted: boolean }) =>
      apiClient.updateCourse(courseId, { notificationsMuted }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['courses'] });
    },
  });

  return (
    <LearnerProfileView
      profile={props.profile ?? profileQuery.data}
      courses={props.courses ?? coursesQuery.data ?? []}
      onUpdateProfile={async (patch) => {
        if (props.onUpdateProfile) {
          return await props.onUpdateProfile(patch);
        }
        return await updateProfileMutation.mutateAsync(patch);
      }}
      onToggleCourseMute={async (courseId, notificationsMuted) => {
        if (props.onToggleCourseMute) {
          await props.onToggleCourseMute(courseId, notificationsMuted);
          return;
        }
        await muteCourseMutation.mutateAsync({ courseId, notificationsMuted });
      }}
      isLoading={props.profile === undefined && profileQuery.isLoading}
      errorMessage={
        props.errorMessage ??
        (profileQuery.isError
          ? 'Could not load your Learner Profile from the local API server.'
          : null)
      }
    />
  );
}

export function LearnerProfilePage(props: LearnerProfilePageProps) {
  const queryClient = useContext(QueryClientContext);
  if (queryClient && props.profile === undefined) {
    return <LiveLearnerProfilePage {...props} />;
  }
  return <LearnerProfileView {...props} />;
}
