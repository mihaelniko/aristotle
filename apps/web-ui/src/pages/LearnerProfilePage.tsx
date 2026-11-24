import { useContext, useState } from 'react';
import { QueryClientContext, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, RefreshCw, ShieldAlert, Sparkles } from 'lucide-react';
import {
  apiClient,
  type ApplyIcsSyncRequest,
  type Course,
  type CreateIcsSubscriptionRequest,
  type IcsApplyResponse,
  type IcsPreviewResponse,
  type IcsSubscriptionDto,
  type LearnerBlindSpot,
  type LearnerProfile,
  type NotificationStatusResponse,
  type PreviewIcsSyncRequest,
  type UpdateLearnerProfileRequest,
} from '../lib/api-client.js';
import {
  BlindSpotsSection,
  type BlindSpotMutationAction,
} from '../components/profile/BlindSpotsSection.js';
import {
  EditablePatternListSection,
  type PatternMutationAction,
} from '../components/profile/EditablePatternListSection.js';
import { PreferencesSection } from '../components/profile/PreferencesSection.js';
import { formatDateShort } from '../components/profile/formatDate.js';
import { IcsSyncPanel } from '../components/settings/IcsSyncPanel.js';

export interface LearnerProfilePageProps {
  profile?: LearnerProfile;
  courses?: Course[];
  notificationStatus?: NotificationStatusResponse | null;
  onUpdateProfile?: (patch: UpdateLearnerProfileRequest) => Promise<LearnerProfile | void> | void;
  onToggleCourseMute?: (courseId: string, notificationsMuted: boolean) => Promise<void> | void;
  onSnoozeNotifications?: (minutes: number) => Promise<NotificationStatusResponse | void> | void;
  icsSubscriptions?: IcsSubscriptionDto[];
  icsLoading?: boolean;
  icsErrorMessage?: string | null;
  onAddIcsSubscription?: (
    input: CreateIcsSubscriptionRequest
  ) => Promise<IcsSubscriptionDto | void>;
  onDeleteIcsSubscription?: (id: string) => Promise<void>;
  onPreviewIcsSync?: (id: string, opts?: PreviewIcsSyncRequest) => Promise<IcsPreviewResponse>;
  onApplyIcsSync?: (id: string, input: ApplyIcsSyncRequest) => Promise<IcsApplyResponse>;
  onRetry?: () => void;
  isLoading?: boolean;
  isRetrying?: boolean;
  errorMessage?: string | null;
}

const EFFECTIVE_NOTICES: Record<PatternMutationAction, string> = {
  added: 'Effective pattern added.',
  updated: 'Effective pattern updated.',
  removed: 'Effective pattern removed.',
};

const AVOID_NOTICES: Record<PatternMutationAction, string> = {
  added: 'Pattern to avoid added.',
  updated: 'Pattern to avoid updated.',
  removed: 'Pattern to avoid removed.',
};

const BLIND_SPOT_NOTICES: Record<BlindSpotMutationAction, string> = {
  added: 'Blind spot recorded.',
  updated: 'Blind spot updated.',
  removed: 'Blind spot removed.',
};

function LearnerProfileView({
  profile,
  courses = [],
  notificationStatus = null,
  onUpdateProfile,
  onToggleCourseMute,
  onSnoozeNotifications,
  icsSubscriptions = [],
  icsLoading = false,
  icsErrorMessage = null,
  onAddIcsSubscription,
  onDeleteIcsSubscription,
  onPreviewIcsSync,
  onApplyIcsSync,
  onRetry,
  isLoading = false,
  isRetrying = false,
  errorMessage = null,
}: LearnerProfilePageProps) {
  const [saving, setSaving] = useState(false);
  const [snoozing, setSnoozing] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [dismissedPropError, setDismissedPropError] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  async function commitPatch(patch: UpdateLearnerProfileRequest, notice: string): Promise<boolean> {
    if (!profile) {
      return false;
    }
    setSaving(true);
    setLocalError(null);
    setSavedBanner(null);
    try {
      await onUpdateProfile?.(patch);
      setSavedBanner(notice);
      return true;
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Unable to save learner profile changes.'
      );
      return false;
    } finally {
      setSaving(false);
    }
  }

  const handleToggleCourseMute = async (course: Course, nextMuted: boolean): Promise<boolean> => {
    setLocalError(null);
    setSavedBanner(null);
    try {
      await onToggleCourseMute?.(course.id, nextMuted);
      setSavedBanner(
        nextMuted
          ? `Muted notifications for ${course.code}.`
          : `Enabled notifications for ${course.code}.`
      );
      return true;
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : `Could not update notification setting for ${course.code}.`
      );
      return false;
    }
  };

  const handleSnoozeNotifications = async (minutes: number): Promise<void> => {
    if (!onSnoozeNotifications || snoozing) return;
    setSnoozing(true);
    setLocalError(null);
    setSavedBanner(null);
    try {
      await onSnoozeNotifications(minutes);
      const label = minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`;
      setSavedBanner(`Notifications snoozed for ${label}.`);
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Unable to snooze Fedora desktop notifications.'
      );
    } finally {
      setSnoozing(false);
    }
  };

  const visiblePropError =
    errorMessage && errorMessage !== dismissedPropError ? errorMessage : null;
  const activeError = localError ?? visiblePropError;
  const loadErrorText =
    errorMessage ?? 'Could not load your Learner Profile from the local API server.';

  return (
    <div className="space-y-6">
      {/* Header + Sticky Section Jump Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight m-0">Learner Profile</h1>
          <p className="text-xs mt-1 mb-0 max-w-2xl" style={{ color: 'var(--ink-muted)' }}>
            Aristotle injects this inspectable learner model into every session dossier. You own every line — edit or remove anything anytime.
          </p>
        </div>

        {profile?.updatedAt && (
          <div
            className="px-3 py-1.5 rounded-md border text-xs tabular-nums"
            style={{
              backgroundColor: 'var(--bg-pane)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--ink-muted)',
            }}
          >
            Updated{' '}
            <span className="font-mono-code" style={{ color: 'var(--ink-primary)' }}>
              {formatDateShort(profile.updatedAt)}
            </span>
          </div>
        )}
      </div>

      {profile && (
        <div
          aria-label="Profile sections"
          className="sticky top-0 z-10 -mx-1 px-1 py-1.5 backdrop-blur-sm"
          style={{ backgroundColor: 'color-mix(in srgb, var(--bg-canvas) 88%, transparent)' }}
        >
          <div
            className="inline-flex flex-wrap items-center gap-1 p-1 rounded-md border text-xs"
            style={{
              backgroundColor: 'var(--bg-pane)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            {(
              [
                { href: '#patterns', label: 'Explanation Patterns' },
                { href: '#blind-spots', label: 'Blind Spots' },
                { href: '#preferences', label: 'Pacing & Notifications' },
                { href: '#calendar-sync', label: 'Calendar Sync (.ics)' },
              ] as const
            ).map((sec) => (
              <a
                key={sec.href}
                href={sec.href}
                className="desk-btn-ghost px-2.5 py-1 text-xs no-underline"
              >
                {sec.label}
              </a>
            ))}
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="desk-pane p-8 text-sm" style={{ color: 'var(--ink-muted)' }}>
          Loading personal learner model…
        </div>
      ) : !profile ? (
        <div
          role="alert"
          className="desk-pane p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            borderColor: 'color-mix(in srgb, var(--accent-amber) 40%, transparent)',
            color: 'var(--ink-primary)',
          }}
        >
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="w-5 h-5 shrink-0 mt-0.5"
              style={{ color: 'var(--accent-amber)' }}
              aria-hidden="true"
            />
            <div className="space-y-1">
              <p className="text-sm font-medium">{loadErrorText}</p>
              <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                Editing is paused until your saved learner model loads so existing patterns, blind
                spots, and preferences are never overwritten.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isRetrying}
            onClick={() => onRetry?.()}
            className="desk-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs cursor-pointer shrink-0 self-start sm:self-center"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isRetrying ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {isRetrying ? 'Retrying…' : 'Retry'}
          </button>
        </div>
      ) : (
        <>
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

          {/* Explanation Patterns (2-column grid) */}
          <div id="patterns" className="scroll-mt-14 grid grid-cols-1 lg:grid-cols-2 gap-5">
            <EditablePatternListSection
              title="Effective Explanation Patterns"
              description="Approaches and analogies that consistently make concepts click for you."
              icon={
                <Sparkles
                  className="w-4 h-4"
                  style={{ color: 'var(--accent-emerald)' }}
                  aria-hidden="true"
                />
              }
              badgeBackground="var(--accent-emerald-soft)"
              badgeColor="var(--accent-emerald)"
              emptyMessage="No effective patterns recorded yet. Add one below or let Aristotle observe them during sessions."
              itemLabel="effective pattern"
              addInputLabel="New effective explanation pattern"
              addPlaceholder="e.g. Trace a 3-node example before proving the general theorem"
              addButtonLabel="Add Effective Pattern"
              patterns={profile.effectivePatterns}
              saving={saving}
              onSavePatterns={(next, action) =>
                commitPatch({ effectivePatterns: next }, EFFECTIVE_NOTICES[action])
              }
            />

            <EditablePatternListSection
              title="Patterns to Avoid"
              description="Teaching styles or shortcuts that confuse you or break your flow."
              icon={
                <ShieldAlert
                  className="w-4 h-4"
                  style={{ color: 'var(--accent-amber)' }}
                  aria-hidden="true"
                />
              }
              badgeBackground="var(--accent-amber-soft)"
              badgeColor="var(--accent-amber)"
              emptyMessage="No ineffective patterns listed yet. Tell Aristotle what to steer clear of."
              itemLabel="pattern to avoid"
              addInputLabel="New pattern to avoid"
              addPlaceholder="e.g. Long unbroken algebraic derivations without checkpoints"
              addButtonLabel="Add Pattern to Avoid"
              patterns={profile.avoidPatterns}
              saving={saving}
              onSavePatterns={(next, action) =>
                commitPatch({ avoidPatterns: next }, AVOID_NOTICES[action])
              }
            />
          </div>

          <div id="blind-spots" className="scroll-mt-14">
            <BlindSpotsSection
              blindSpots={profile.blindSpots}
              courses={courses}
              saving={saving}
              onSaveBlindSpots={(next: LearnerBlindSpot[], action) =>
                commitPatch({ blindSpots: next }, BLIND_SPOT_NOTICES[action])
              }
            />
          </div>

          <div id="preferences" className="scroll-mt-14">
            <PreferencesSection
              pacingProfile={profile.pacingProfile}
              dailyGoalMin={profile.dailyGoalMin}
              idleTimeoutSec={profile.idleTimeoutSec}
              quietHours={profile.quietHours}
              notificationPrefs={profile.notificationPrefs}
              notificationStatus={notificationStatus}
              courses={courses}
              saving={saving}
              snoozing={snoozing}
              onSavePreferences={(patch) => commitPatch(patch, 'Preferences saved.')}
              onValidationError={(message) => {
                setSavedBanner(null);
                setLocalError(message);
              }}
              onToggleCourseMute={handleToggleCourseMute}
              onSnoozeNotifications={onSnoozeNotifications ? handleSnoozeNotifications : undefined}
            />
          </div>

          <div id="calendar-sync" className="scroll-mt-14">
            <IcsSyncPanel
              subscriptions={icsSubscriptions}
              courses={courses}
              isLoading={icsLoading}
              loadError={icsErrorMessage}
              onAddSubscription={
                onAddIcsSubscription ??
                (async () => {
                  // Controlled view mode without wired ICS handlers
                })
              }
              onDeleteSubscription={
                onDeleteIcsSubscription ??
                (async () => {
                  // Controlled view mode without wired ICS handlers
                })
              }
              onPreviewSync={
                onPreviewIcsSync ??
                (async () => {
                  throw new Error('ICS sync preview handler is not configured.');
                })
              }
              onApplySync={
                onApplyIcsSync ??
                (async () => {
                  throw new Error('ICS sync apply handler is not configured.');
                })
              }
            />
          </div>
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

  const resolvedProfile = props.profile ?? profileQuery.data;

  const notificationStatusQuery = useQuery({
    queryKey: ['notifications-status'],
    queryFn: () => apiClient.getNotificationStatus(),
    enabled: props.notificationStatus === undefined && Boolean(resolvedProfile),
  });

  const updateProfileMutation = useMutation({
    mutationFn: (patch: UpdateLearnerProfileRequest) => apiClient.updateLearnerProfile(patch),
    onSuccess: (updated) => {
      queryClient.setQueryData(['learner-profile'], updated);
      void queryClient.invalidateQueries({ queryKey: ['learner-profile'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications-status'] });
    },
  });

  const muteCourseMutation = useMutation({
    mutationFn: ({
      courseId,
      notificationsMuted,
    }: {
      courseId: string;
      notificationsMuted: boolean;
    }) => apiClient.updateCourse(courseId, { notificationsMuted }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['courses'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications-status'] });
    },
  });

  const snoozeNotificationsMutation = useMutation({
    mutationFn: (minutes: number) => apiClient.snoozeNotifications(minutes),
    onSuccess: (status) => {
      queryClient.setQueryData(['notifications-status'], status);
      void queryClient.invalidateQueries({ queryKey: ['notifications-status'] });
    },
  });

  const icsSubscriptionsQuery = useQuery({
    queryKey: ['ics-subscriptions'],
    queryFn: () => apiClient.listIcsSubscriptions(),
    enabled: props.icsSubscriptions === undefined && Boolean(resolvedProfile),
    retry: false,
  });

  const addIcsMutation = useMutation({
    mutationFn: (input: CreateIcsSubscriptionRequest) => apiClient.createIcsSubscription(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['ics-subscriptions'] });
    },
  });

  const deleteIcsMutation = useMutation({
    mutationFn: (id: string) => apiClient.deleteIcsSubscription(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['ics-subscriptions'] });
    },
  });

  const previewIcsMutation = useMutation({
    mutationFn: ({ id, opts }: { id: string; opts?: PreviewIcsSyncRequest }) =>
      apiClient.previewIcsSync(id, opts),
  });

  const applyIcsMutation = useMutation({
    mutationFn: ({ id, input }: { id: string; input: ApplyIcsSyncRequest }) =>
      apiClient.applyIcsSync(id, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['ics-subscriptions'] });
      void queryClient.invalidateQueries({ queryKey: ['courses'] });
      void queryClient.invalidateQueries({ queryKey: ['course-lectures'] });
      void queryClient.invalidateQueries({ queryKey: ['course-assignments'] });
      void queryClient.invalidateQueries({ queryKey: ['course-exams'] });
      void queryClient.invalidateQueries({ queryKey: ['exams'] });
      void queryClient.invalidateQueries({ queryKey: ['exam-blueprint'] });
      void queryClient.invalidateQueries({ queryKey: ['exam-readiness'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
    },
  });

  return (
    <LearnerProfileView
      profile={resolvedProfile}
      courses={props.courses ?? coursesQuery.data ?? []}
      notificationStatus={props.notificationStatus ?? notificationStatusQuery.data ?? null}
      icsSubscriptions={props.icsSubscriptions ?? icsSubscriptionsQuery.data ?? []}
      icsLoading={
        props.icsLoading ??
        (props.icsSubscriptions === undefined && icsSubscriptionsQuery.isLoading)
      }
      icsErrorMessage={
        props.icsErrorMessage ??
        (props.icsSubscriptions === undefined && icsSubscriptionsQuery.isError
          ? 'Could not load .ics subscriptions from the local API server.'
          : null)
      }
      onAddIcsSubscription={async (input) => {
        if (props.onAddIcsSubscription) {
          return await props.onAddIcsSubscription(input);
        }
        return await addIcsMutation.mutateAsync(input);
      }}
      onDeleteIcsSubscription={async (id) => {
        if (props.onDeleteIcsSubscription) {
          await props.onDeleteIcsSubscription(id);
          return;
        }
        await deleteIcsMutation.mutateAsync(id);
      }}
      onPreviewIcsSync={async (id, opts) => {
        if (props.onPreviewIcsSync) {
          return await props.onPreviewIcsSync(id, opts);
        }
        return await previewIcsMutation.mutateAsync({ id, opts });
      }}
      onApplyIcsSync={async (id, input) => {
        if (props.onApplyIcsSync) {
          return await props.onApplyIcsSync(id, input);
        }
        return await applyIcsMutation.mutateAsync({ id, input });
      }}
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
      onSnoozeNotifications={async (minutes) => {
        if (props.onSnoozeNotifications) {
          return await props.onSnoozeNotifications(minutes);
        }
        return await snoozeNotificationsMutation.mutateAsync(minutes);
      }}
      onRetry={
        props.onRetry ??
        (() => {
          void profileQuery.refetch();
        })
      }
      isLoading={props.isLoading ?? (props.profile === undefined && profileQuery.isLoading)}
      isRetrying={
        props.isRetrying ??
        (props.profile === undefined && profileQuery.isFetching && !profileQuery.isLoading)
      }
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
