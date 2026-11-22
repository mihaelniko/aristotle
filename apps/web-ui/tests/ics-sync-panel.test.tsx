import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type {
  Course,
  IcsApplyResponse,
  IcsPreviewResponse,
  IcsSubscriptionDto,
} from '../src/lib/api-client.js';
import { IcsSyncPanel } from '../src/components/settings/IcsSyncPanel.js';

const COURSES: Course[] = [
  {
    id: 'course-2it60',
    quartileId: 'q-2',
    code: '2IT60',
    name: 'Logic and Set Theory',
    ects: 5,
    archetype: 'MathTheory',
    colorHex: '#6366f1',
    targetGrade: 8,
    gradingRules: { components: [], passThresholds: [] },
    defaultCodeLanguage: 'python',
    notificationsMuted: false,
    archived: false,
    createdAt: '2026-11-09T09:00:00.000Z',
    updatedAt: '2026-11-09T09:00:00.000Z',
  },
  {
    id: 'course-2il50',
    quartileId: 'q-2',
    code: '2IL50',
    name: 'Data Structures',
    ects: 5,
    archetype: 'Hybrid',
    colorHex: '#10b981',
    targetGrade: 7.5,
    gradingRules: { components: [], passThresholds: [] },
    defaultCodeLanguage: 'java',
    notificationsMuted: false,
    archived: false,
    createdAt: '2026-11-09T09:00:00.000Z',
    updatedAt: '2026-11-09T09:00:00.000Z',
  },
];

const EXISTING_SUB: IcsSubscriptionDto = {
  id: 'sub-1',
  kind: 'CanvasCalendar',
  label: 'Q2 Canvas Calendar',
  feedUrl: 'https://canvas.tue.nl/feeds/calendars/user_abc.ics',
  courseMapping: { 'LOGIC-Q2': 'course-2it60' },
  lastEtag: '"etag-1"',
  lastSyncedAt: '2026-11-20T09:00:00.000Z',
  enabled: true,
  createdAt: '2026-11-10T09:00:00.000Z',
};

const SAMPLE_PREVIEW: IcsPreviewResponse = {
  subscription: EXISTING_SUB,
  windowStart: '2026-11-09T00:00:00.000Z',
  windowEnd: '2027-01-24T23:59:59.999Z',
  etag: '"etag-2"',
  notModified: false,
  previewHash: 'a'.repeat(64),
  diff: {
    added: [
      {
        externalUid: 'hw-new-1',
        entityType: 'assignment',
        courseId: 'course-2it60',
        courseCode: '2IT60',
        title: 'Homework 4: Induction [2IT60]',
        contentHash: 'b'.repeat(64),
        event: {
          externalUid: 'hw-new-1',
          rawUid: 'hw-new-1',
          entityType: 'assignment',
          courseId: 'course-2it60',
          courseCode: '2IT60',
          title: 'Homework 4: Induction [2IT60]',
          contentHash: 'b'.repeat(64),
          isRecurringInstance: false,
          isOverride: false,
          location: null,
          dueAt: '2026-11-28T22:59:00.000Z',
          platform: 'Canvas',
        },
      },
    ],
    updated: [
      {
        externalUid: 'hw-upd-1',
        entityType: 'assignment',
        entityId: 'asg-1',
        courseId: 'course-2il50',
        courseCode: '2IL50',
        title: 'Lab 3: Balanced Trees [2IL50]',
        contentHash: 'c'.repeat(64),
        changes: [
          {
            field: 'dueAt',
            before: '2026-11-25T22:59:00.000Z',
            after: '2026-11-27T22:59:00.000Z',
          },
        ],
        event: {
          externalUid: 'hw-upd-1',
          rawUid: 'hw-upd-1',
          entityType: 'assignment',
          courseId: 'course-2il50',
          courseCode: '2IL50',
          title: 'Lab 3: Balanced Trees [2IL50]',
          contentHash: 'c'.repeat(64),
          isRecurringInstance: false,
          isOverride: false,
          location: null,
          dueAt: '2026-11-27T22:59:00.000Z',
          platform: 'Canvas',
        },
      },
    ],
    removed: [
      {
        externalUid: 'hw-rem-1',
        entityType: 'assignment',
        entityId: 'asg-old',
        courseId: 'course-2it60',
        title: 'Cancelled Practice Quiz',
      },
    ],
    skippedManualOverrides: [
      {
        externalUid: 'hw-manual-1',
        entityType: 'assignment',
        entityId: 'asg-manual',
        courseId: 'course-2it60',
        title: 'My Manually Adjusted Deadline',
        reason: 'manual_override_update',
        incomingTitle: 'Feed Original Deadline',
        pendingChanges: [
          {
            field: 'title',
            before: 'My Manually Adjusted Deadline',
            after: 'Feed Original Deadline',
          },
        ],
      },
    ],
    unchangedCount: 3,
    unmatchedEvents: [
      {
        externalUid: 'unknown-1',
        rawUid: 'unknown-1',
        entityType: 'assignment',
        title: 'General Info Session [0XYZ0]',
        startAt: '2026-11-29T12:00:00.000Z',
        extractedCourseHints: ['0XYZ0'],
        reason: 'no_course_match',
      },
    ],
  },
};

const NOT_MODIFIED_PREVIEW: IcsPreviewResponse = {
  subscription: EXISTING_SUB,
  windowStart: '2026-11-09T00:00:00.000Z',
  windowEnd: '2027-01-24T23:59:59.999Z',
  etag: '"etag-1"',
  notModified: true,
  previewHash: 'd'.repeat(64),
  diff: {
    added: [],
    updated: [],
    removed: [],
    skippedManualOverrides: [],
    unchangedCount: 4,
    unmatchedEvents: [],
  },
};

const SAMPLE_APPLY_RESPONSE: IcsApplyResponse = {
  applied: {
    added: 1,
    updated: 1,
    removed: 1,
    skippedManualOverrides: 1,
  },
  subscription: {
    ...EXISTING_SUB,
    lastEtag: '"etag-2"',
    lastSyncedAt: '2026-11-22T12:30:00.000Z',
  },
};

describe('IcsSyncPanel (Task 4.1)', () => {
  it('explains read-only .ics sync and lets student add a feed with optional course mapping', async () => {
    const user = userEvent.setup();
    const onAddSubscription = vi.fn().mockResolvedValue(EXISTING_SUB);
    const onDeleteSubscription = vi.fn().mockResolvedValue(undefined);
    const onPreviewSync = vi.fn().mockResolvedValue(SAMPLE_PREVIEW);
    const onApplySync = vi.fn().mockResolvedValue(SAMPLE_APPLY_RESPONSE);

    render(
      <IcsSyncPanel
        subscriptions={[]}
        courses={COURSES}
        onAddSubscription={onAddSubscription}
        onDeleteSubscription={onDeleteSubscription}
        onPreviewSync={onPreviewSync}
        onApplySync={onApplySync}
      />
    );

    expect(screen.getByText(/zero Canvas PAT/i)).toBeInTheDocument();
    expect(screen.getByText(/manual edits.*notes.*preserved/i)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/Feed type/i), 'MyTimetable');
    await user.type(screen.getByLabelText(/Feed label/i), 'Q2 MyTimetable Lectures');
    await user.type(
      screen.getByLabelText(/ICS feed URL/i),
      'https://mytimetable.tue.nl/ical/q2.ics'
    );
    await user.type(screen.getByLabelText(/Course code hint/i), 'LOGIC-Q2');
    await user.selectOptions(screen.getByLabelText(/Mapped course/i), 'course-2it60');
    await user.click(screen.getByRole('button', { name: /Add Mapping/i }));

    await user.click(screen.getByRole('button', { name: /Add \.ics Feed/i }));

    expect(onAddSubscription).toHaveBeenCalledWith({
      kind: 'MyTimetable',
      label: 'Q2 MyTimetable Lectures',
      feedUrl: 'https://mytimetable.tue.nl/ical/q2.ics',
      courseMapping: { 'LOGIC-Q2': 'course-2it60' },
    });
  });

  it('previews diff counts, passes previewHash on explicit Confirm & Apply Sync click, and supports Cancel without applying', async () => {
    const user = userEvent.setup();
    const onAddSubscription = vi.fn();
    const onDeleteSubscription = vi.fn().mockResolvedValue(undefined);
    const onPreviewSync = vi.fn().mockResolvedValue(SAMPLE_PREVIEW);
    const onApplySync = vi.fn().mockResolvedValue(SAMPLE_APPLY_RESPONSE);

    render(
      <IcsSyncPanel
        subscriptions={[EXISTING_SUB]}
        courses={COURSES}
        onAddSubscription={onAddSubscription}
        onDeleteSubscription={onDeleteSubscription}
        onPreviewSync={onPreviewSync}
        onApplySync={onApplySync}
      />
    );

    expect(screen.getByText('Q2 Canvas Calendar')).toBeInTheDocument();

    // Preview then Cancel must not call onApplySync
    await user.click(screen.getByRole('button', { name: /Preview Sync/i }));
    expect(onPreviewSync).toHaveBeenCalledWith('sub-1', undefined);
    expect(await screen.findByText(/Homework 4: Induction \[2IT60\]/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Cancel$/i }));
    expect(onApplySync).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('ICS Sync Diff Preview')).not.toBeInTheDocument();

    // Re-preview and explicitly confirm with removals enabled
    await user.click(screen.getByRole('button', { name: /Preview Sync/i }));
    expect(await screen.findByText(/Homework 4: Induction \[2IT60\]/i)).toBeInTheDocument();
    expect(screen.getByText(/Lab 3: Balanced Trees \[2IL50\]/i)).toBeInTheDocument();
    expect(screen.getByText(/Cancelled Practice Quiz/i)).toBeInTheDocument();
    expect(screen.getByText(/My Manually Adjusted Deadline/i)).toBeInTheDocument();
    expect(screen.getByText(/General Info Session \[0XYZ0\]/i)).toBeInTheDocument();
    expect(screen.getByText(/Protected Overrides/i)).toBeInTheDocument();
    expect(screen.getByText(/2026-11-25T22:59:00\.000Z/)).toBeInTheDocument();
    expect(screen.getByText(/2026-11-27T22:59:00\.000Z/)).toBeInTheDocument();

    const removalsCheckbox = screen.getByRole('checkbox', { name: /apply removals/i });
    expect(removalsCheckbox).not.toBeChecked();
    await user.click(removalsCheckbox);
    expect(removalsCheckbox).toBeChecked();

    await user.click(screen.getByRole('button', { name: /Confirm & Apply Sync/i }));
    expect(onApplySync).toHaveBeenCalledWith('sub-1', {
      confirmed: true,
      previewHash: 'a'.repeat(64),
      applyRemovals: true,
    });

    expect(await screen.findByText(/1 added, 1 updated, 1 removed/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Remove/i }));
    expect(onDeleteSubscription).toHaveBeenCalledWith('sub-1');
  });

  it('disables Confirm & Apply on 304 Not Modified preview, offers Force Refresh, and renders errors cleanly', async () => {
    const user = userEvent.setup();
    const onAddSubscription = vi
      .fn()
      .mockRejectedValueOnce(new Error('Only read-only HTTPS .ics URLs are allowed'));
    const onDeleteSubscription = vi.fn().mockResolvedValue(undefined);
    const onPreviewSync = vi
      .fn()
      .mockResolvedValueOnce(NOT_MODIFIED_PREVIEW)
      .mockResolvedValueOnce(SAMPLE_PREVIEW);
    const onApplySync = vi
      .fn()
      .mockRejectedValueOnce(new Error('Feed changed since preview; please re-preview.'));

    render(
      <IcsSyncPanel
        subscriptions={[EXISTING_SUB]}
        courses={COURSES}
        onAddSubscription={onAddSubscription}
        onDeleteSubscription={onDeleteSubscription}
        onPreviewSync={onPreviewSync}
        onApplySync={onApplySync}
      />
    );

    // Trigger add error alert
    await user.type(screen.getByLabelText(/Feed label/i), 'Bad Feed');
    await user.type(screen.getByLabelText(/ICS feed URL/i), 'http://canvas.tue.nl/feed.ics');
    await user.click(screen.getByRole('button', { name: /Add \.ics Feed/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Only read-only HTTPS/i);

    // 304 Not Modified disables Confirm & Apply and exposes Force Refresh
    await user.click(screen.getByRole('button', { name: /Preview Sync/i }));
    expect(await screen.findByText(/304 Not Modified/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Confirm & Apply Sync/i })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: /Force Refresh/i }));
    expect(onPreviewSync).toHaveBeenLastCalledWith('sub-1', { forceRefresh: true });
    expect(await screen.findByText(/Homework 4: Induction \[2IT60\]/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Confirm & Apply Sync/i })).toBeEnabled();

    // Apply error displays alert without dismissing preview
    await user.click(screen.getByRole('button', { name: /Confirm & Apply Sync/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Feed changed since preview/i);
  });
});
