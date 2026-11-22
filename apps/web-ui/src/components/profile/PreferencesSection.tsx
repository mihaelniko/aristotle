import { useEffect, useState, type FormEvent } from 'react';
import { Bell, BellOff, Clock, Compass, Moon, Save, Sparkles } from 'lucide-react';
import type {
  Course,
  LearnerProfile,
  NotificationStatusResponse,
  UpdateLearnerProfileRequest,
} from '../../lib/api-client.js';

export interface PreferencesSectionProps {
  pacingProfile: LearnerProfile['pacingProfile'];
  dailyGoalMin: number;
  idleTimeoutSec: number;
  quietHours: LearnerProfile['quietHours'];
  notificationPrefs: LearnerProfile['notificationPrefs'];
  notificationStatus?: NotificationStatusResponse | null;
  courses: Course[];
  saving: boolean;
  snoozing?: boolean;
  onSavePreferences: (patch: UpdateLearnerProfileRequest) => Promise<boolean>;
  onValidationError: (message: string) => void;
  onToggleCourseMute: (course: Course, nextMuted: boolean) => Promise<boolean>;
  onSnoozeNotifications?: (minutes: number) => Promise<void> | void;
}

function formatSnoozedUntil(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function PreferencesSection({
  pacingProfile,
  dailyGoalMin,
  idleTimeoutSec,
  quietHours,
  notificationPrefs,
  notificationStatus = null,
  courses,
  saving,
  snoozing = false,
  onSavePreferences,
  onValidationError,
  onToggleCourseMute,
  onSnoozeNotifications,
}: PreferencesSectionProps) {
  const { preferredStepMinutes, comfortableSessionMinutes, warmupConcepts } = pacingProfile;
  const { enabled: quietHoursEnabled, start: quietHoursStart, end: quietHoursEnd } = quietHours;
  const {
    enabled: notificationsEnabled,
    deadlineLeadHours,
    inactivityDays,
  } = notificationPrefs;

  // String drafts for numeric inputs so clearing/editing feels natural
  const [preferredStepInput, setPreferredStepInput] = useState(String(preferredStepMinutes));
  const [comfortableSessionInput, setComfortableSessionInput] = useState(
    String(comfortableSessionMinutes)
  );
  const [warmupConceptsInput, setWarmupConceptsInput] = useState(String(warmupConcepts));
  const [dailyGoalInput, setDailyGoalInput] = useState(String(dailyGoalMin));
  const [idleTimeoutInput, setIdleTimeoutInput] = useState(String(idleTimeoutSec));
  const [quietEnabled, setQuietEnabled] = useState(quietHoursEnabled);
  const [quietStart, setQuietStart] = useState(quietHoursStart);
  const [quietEnd, setQuietEnd] = useState(quietHoursEnd);
  const [notifEnabled, setNotifEnabled] = useState(notificationsEnabled);
  const [deadlineLeadInput, setDeadlineLeadInput] = useState(String(deadlineLeadHours));
  const [inactivityDaysInput, setInactivityDaysInput] = useState(String(inactivityDays));

  const [mutedMap, setMutedMap] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(courses.map((c) => [c.id, c.notificationsMuted]))
  );

  // Depend ONLY on primitive preference values so mutations to patterns/blind spots
  // (which produce a new root LearnerProfile object) never clobber unsaved edits here.
  useEffect(() => {
    setPreferredStepInput(String(preferredStepMinutes));
    setComfortableSessionInput(String(comfortableSessionMinutes));
    setWarmupConceptsInput(String(warmupConcepts));
    setDailyGoalInput(String(dailyGoalMin));
    setIdleTimeoutInput(String(idleTimeoutSec));
    setQuietEnabled(quietHoursEnabled);
    setQuietStart(quietHoursStart);
    setQuietEnd(quietHoursEnd);
    setNotifEnabled(notificationsEnabled);
    setDeadlineLeadInput(String(deadlineLeadHours));
    setInactivityDaysInput(String(inactivityDays));
  }, [
    preferredStepMinutes,
    comfortableSessionMinutes,
    warmupConcepts,
    dailyGoalMin,
    idleTimeoutSec,
    quietHoursEnabled,
    quietHoursStart,
    quietHoursEnd,
    notificationsEnabled,
    deadlineLeadHours,
    inactivityDays,
  ]);

  const coursesMuteKey = JSON.stringify(
    courses.map((c) => [c.id, c.notificationsMuted] as const)
  );
  useEffect(() => {
    const entries = JSON.parse(coursesMuteKey) as Array<readonly [string, boolean]>;
    setMutedMap(Object.fromEntries(entries));
  }, [coursesMuteKey]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const parsedStep = Number.parseInt(preferredStepInput, 10);
    const parsedSession = Number.parseInt(comfortableSessionInput, 10);
    const parsedWarmup = Number.parseInt(warmupConceptsInput, 10);
    const parsedGoal = Number.parseInt(dailyGoalInput, 10);
    const parsedIdle = Number.parseInt(idleTimeoutInput, 10);
    const parsedLead = Number.parseInt(deadlineLeadInput, 10);
    const parsedInactivity = Number.parseInt(inactivityDaysInput, 10);

    if (Number.isNaN(parsedStep) || parsedStep < 2 || parsedStep > 30) {
      onValidationError('Preferred step must be between 2 and 30 minutes.');
      return;
    }
    if (Number.isNaN(parsedSession) || parsedSession < 15 || parsedSession > 180) {
      onValidationError('Comfortable session must be between 15 and 180 minutes.');
      return;
    }
    if (Number.isNaN(parsedWarmup) || parsedWarmup < 0 || parsedWarmup > 5) {
      onValidationError('Warm-up concepts must be between 0 and 5.');
      return;
    }
    if (Number.isNaN(parsedGoal) || parsedGoal < 5 || parsedGoal > 360) {
      onValidationError('Daily goal must be between 5 and 360 minutes.');
      return;
    }
    if (Number.isNaN(parsedIdle) || parsedIdle < 60 || parsedIdle > 1800) {
      onValidationError('Idle timeout must be between 60 and 1800 seconds.');
      return;
    }
    if (Number.isNaN(parsedLead) || parsedLead < 1 || parsedLead > 168) {
      onValidationError('Deadline lead time must be between 1 and 168 hours.');
      return;
    }
    if (Number.isNaN(parsedInactivity) || parsedInactivity < 1 || parsedInactivity > 30) {
      onValidationError('Inactivity nudge must be between 1 and 30 days.');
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
    await onSavePreferences(patch);
  };

  const handleCourseMuteToggle = async (course: Course) => {
    const nextMuted = !(mutedMap[course.id] ?? course.notificationsMuted);
    const ok = await onToggleCourseMute(course, nextMuted);
    if (ok) {
      setMutedMap((prev) => ({ ...prev, [course.id]: nextMuted }));
    }
  };

  const numericIdle = Number.parseInt(idleTimeoutInput, 10);
  const safeIdle = Number.isNaN(numericIdle) ? idleTimeoutSec : numericIdle;
  const idleMinutesDisplay = (safeIdle / 60).toFixed(safeIdle % 60 === 0 ? 0 : 1);

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      noValidate
      className="desk-pane p-5 space-y-6"
    >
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
          <h3
            className="text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-1.5"
            style={{ color: 'var(--ink-secondary)' }}
          >
            <Clock
              className="w-3.5 h-3.5"
              style={{ color: 'var(--accent-sky)' }}
              aria-hidden="true"
            />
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
          <h3
            className="text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-1.5"
            style={{ color: 'var(--ink-secondary)' }}
          >
            <Sparkles
              className="w-3.5 h-3.5"
              style={{ color: 'var(--accent-emerald)' }}
              aria-hidden="true"
            />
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
            <h3
              className="text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-1.5"
              style={{ color: 'var(--ink-secondary)' }}
            >
              <Moon
                className="w-3.5 h-3.5"
                style={{ color: 'var(--accent-indigo)' }}
                aria-hidden="true"
              />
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
            <h3
              className="text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-1.5"
              style={{ color: 'var(--ink-secondary)' }}
            >
              <Bell
                className="w-3.5 h-3.5"
                style={{ color: 'var(--accent-amber)' }}
                aria-hidden="true"
              />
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

          {(onSnoozeNotifications || notificationStatus?.snoozedUntil) && (
            <div
              className="pt-2.5 border-t space-y-2"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span style={{ color: 'var(--ink-secondary)' }}>Quick Snooze</span>
                {notificationStatus?.snoozedUntil ? (
                  <span
                    className="font-mono-code text-[11px] px-2 py-0.5 rounded-full"
                    style={{
                      backgroundColor: 'var(--accent-amber-soft)',
                      color: 'var(--accent-amber)',
                    }}
                  >
                    Notifications snoozed until {formatSnoozedUntil(notificationStatus.snoozedUntil)}
                  </span>
                ) : (
                  <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                    {notificationStatus?.inQuietHours ? 'Quiet hours active' : 'Not snoozed'}
                  </span>
                )}
              </div>

              {onSnoozeNotifications && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { label: 'Snooze 1h', minutes: 60 },
                      { label: 'Snooze 4h', minutes: 240 },
                      { label: 'Snooze 24h', minutes: 1440 },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.minutes}
                      type="button"
                      disabled={snoozing || !notifEnabled}
                      onClick={() => void onSnoozeNotifications(opt.minutes)}
                      className="desk-btn-secondary px-2.5 py-1 text-xs cursor-pointer"
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Per-Course Notification Mute Toggles */}
      {courses.length > 0 && (
        <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
          <h3
            className="text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-1.5"
            style={{ color: 'var(--ink-secondary)' }}
          >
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
  );
}
