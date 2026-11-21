import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HydratedSessionDto } from '@aristotle/shared';
import {
  apiClient,
  type SessionWhiteboardSnapshotsResponse,
  type WhiteboardSnapshotDto,
  type WhiteboardSnapshotWithScene,
} from '../src/lib/api-client.js';
import { useThemeStore } from '../src/lib/theme-store.js';
import { WhiteboardPane } from '../src/components/study-desk/WhiteboardPane.js';
import { StudyDeskPage } from '../src/pages/StudyDeskPage.js';

const MOCK_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

const mockUpdateScene = vi.fn();
const mockAddFiles = vi.fn();
const mockExportToBlob = vi.fn();
let mockCurrentElements: Array<Record<string, unknown>> = [
  { id: 'stroke-1', type: 'freedraw', x: 10, y: 15, isDeleted: false },
];
let mockCurrentAppState: Record<string, unknown> = {
  viewBackgroundColor: '#ffffff',
  collaborators: new Map(),
};
let mockCurrentFiles: Record<string, unknown> = {};
let lastRenderedTheme: string | undefined;

vi.mock('@excalidraw/excalidraw/index.css', () => ({}));

vi.mock('@excalidraw/excalidraw', () => ({
  Excalidraw: ({
    excalidrawAPI,
    theme,
  }: {
    excalidrawAPI?: (api: unknown) => void;
    theme?: string;
  }) => {
    lastRenderedTheme = theme;
    if (excalidrawAPI) {
      queueMicrotask(() => {
        excalidrawAPI({
          getSceneElements: () => mockCurrentElements,
          getAppState: () => mockCurrentAppState,
          getFiles: () => mockCurrentFiles,
          updateScene: mockUpdateScene,
          addFiles: mockAddFiles,
        });
      });
    }
    return (
      <div data-testid="mock-excalidraw" data-theme={theme}>
        Mock Excalidraw Canvas ({theme})
      </div>
    );
  },
  exportToBlob: (...args: unknown[]) => mockExportToBlob(...args),
}));

beforeEach(() => {
  mockCurrentElements = [
    { id: 'stroke-1', type: 'freedraw', x: 10, y: 15, isDeleted: false },
  ];
  mockCurrentAppState = {
    viewBackgroundColor: '#ffffff',
    collaborators: new Map(),
  };
  mockCurrentFiles = {};
  lastRenderedTheme = undefined;
  mockExportToBlob.mockResolvedValue(new Blob([MOCK_PNG_BYTES], { type: 'image/png' }));
  useThemeStore.getState().setTheme('dark');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('WhiteboardPane & Study Desk Whiteboard tab', () => {
  it('loads latest snapshot on mount, saves & attaches on "Show Aristotle My Sketch", and restores history items', async () => {
    const snap1: WhiteboardSnapshotDto = {
      id: 'snap-1',
      sessionId: 'sess-1',
      courseId: 'course-1',
      title: 'Initial Tree',
      sceneRelPath: 'vault/2026-2027/Q2/2IT60/snap-1.excalidraw.json',
      pngRelPath: 'vault/2026-2027/Q2/2IT60/snap-1.png',
      pngUrl: '/api/v1/whiteboard/snapshots/snap-1/png',
      createdAt: '2026-11-21T10:00:00.000Z',
    };
    const snap2: WhiteboardSnapshotDto = {
      id: 'snap-2',
      sessionId: 'sess-1',
      courseId: 'course-1',
      title: 'Proof Sketch v2',
      sceneRelPath: 'vault/2026-2027/Q2/2IT60/snap-2.excalidraw.json',
      pngRelPath: 'vault/2026-2027/Q2/2IT60/snap-2.png',
      pngUrl: '/api/v1/whiteboard/snapshots/snap-2/png',
      createdAt: '2026-11-21T10:05:00.000Z',
    };
    const initialList: SessionWhiteboardSnapshotsResponse = {
      snapshots: [snap1],
      latest: {
        ...snap1,
        scene: {
          elements: [{ id: 'hydrated-el', type: 'rectangle', x: 5, y: 5 }],
          appState: { viewBackgroundColor: '#fafafa' },
        },
      },
    };
    const loadedSnap1: WhiteboardSnapshotWithScene = {
      ...snap1,
      scene: {
        elements: [{ id: 'restored-el', type: 'ellipse', x: 40, y: 40 }],
        appState: { viewBackgroundColor: '#ffffff' },
      },
    };

    const listSpy = vi
      .spyOn(apiClient, 'listWhiteboardSnapshots')
      .mockResolvedValue(initialList);
    const saveSpy = vi
      .spyOn(apiClient, 'saveWhiteboardSnapshot')
      .mockResolvedValue(snap2);
    const getSpy = vi
      .spyOn(apiClient, 'getWhiteboardSnapshot')
      .mockResolvedValue(loadedSnap1);

    const onAttachImage = vi.fn();

    render(<WhiteboardPane sessionId="sess-1" onAttachImage={onAttachImage} />);

    // 1. Fetches session snapshots on mount and hydrates latest scene
    await waitFor(() => {
      expect(listSpy).toHaveBeenCalledWith('sess-1');
      expect(mockUpdateScene).toHaveBeenCalledWith(
        expect.objectContaining({
          elements: [{ id: 'hydrated-el', type: 'rectangle', x: 5, y: 5 }],
        })
      );
    });

    // Title input reflects loaded snapshot title & theme matches store
    const titleInput = screen.getByLabelText(/Sketch title/i) as HTMLInputElement;
    expect(titleInput.value).toBe('Initial Tree');
    expect(lastRenderedTheme).toBe('dark');

    // 2. Rename sketch and click "Show Aristotle My Sketch"
    fireEvent.change(titleInput, { target: { value: 'Proof Sketch v2' } });
    fireEvent.click(screen.getByRole('button', { name: /Show Aristotle My Sketch/i }));

    await waitFor(() => {
      expect(mockExportToBlob).toHaveBeenCalledTimes(1);
      expect(saveSpy).toHaveBeenCalledWith(
        'sess-1',
        expect.objectContaining({
          title: 'Proof Sketch v2',
          scene: expect.objectContaining({
            elements: mockCurrentElements,
          }),
          pngBase64: expect.any(String),
        })
      );
      expect(onAttachImage).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'whiteboard',
          refId: 'snap-2',
          relPath: snap2.pngRelPath,
          mimeType: 'image/png',
          base64Data: expect.any(String),
          caption: 'Whiteboard: Proof Sketch v2',
        })
      );
    });

    // Ensure collaborators Map was not sent in serialized appState
    const savedPayload = saveSpy.mock.calls[0]?.[1];
    expect(savedPayload?.scene.appState).not.toHaveProperty('collaborators');

    // 3. Click previous snapshot in history strip to restore scene
    const historyBtn = await screen.findByRole('button', { name: /Initial Tree/i });
    fireEvent.click(historyBtn);

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('snap-1');
      expect(mockUpdateScene).toHaveBeenLastCalledWith(
        expect.objectContaining({
          elements: [{ id: 'restored-el', type: 'ellipse', x: 40, y: 40 }],
        })
      );
    });

    // 4. Syncs Excalidraw theme dynamically when Aristotle theme store toggles
    act(() => {
      useThemeStore.getState().setTheme('light');
    });
    expect(screen.getByTestId('mock-excalidraw')).toHaveAttribute('data-theme', 'light');
  });

  it('enables the Whiteboard tab in StudyDeskPage without disturbing PDF Slides or disabled Code P2 tab', async () => {
    const fakeSession: HydratedSessionDto = {
      id: 'sess-wb-ui',
      courseId: 'course-1',
      mode: 'LectureLearning',
      stage: 'CoreWork',
      energyLevel: 'Normal',
      status: 'Active',
      targetDurationMin: 45,
      activeFocusSec: 120,
      idleTimeoutSec: 180,
      startedAt: '2026-11-21T10:00:00.000Z',
      lastActivityAt: '2026-11-21T10:02:00.000Z',
      pausedAt: null,
      endedAt: null,
      acpSessionId: 'acp-1',
      linkedLectureIds: [],
      linkedAssignmentId: null,
      linkedExamId: null,
      linkedAttemptId: null,
      activeAssetId: null,
      activePageNumber: null,
      agenda: [],
      turns: [],
      proposals: [],
      summaryMd: '',
      markdownExportPath: null,
    };

    vi.spyOn(apiClient, 'getSession').mockResolvedValue(fakeSession);
    vi.spyOn(apiClient, 'getCourse').mockResolvedValue({
      id: 'course-1',
      quartileId: 'q-1',
      code: '2IT60',
      name: 'Logic',
      ects: 5,
      archetype: 'MathTheory',
      colorHex: '#6366f1',
      targetGrade: 7.5,
      gradingRules: { components: [], passThresholds: [] },
      defaultCodeLanguage: 'python',
      notificationsMuted: false,
      archived: false,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    });
    vi.spyOn(apiClient, 'listAssets').mockResolvedValue([]);
    vi.spyOn(apiClient, 'getCourseConcepts').mockResolvedValue({ nodes: [], edges: [] });
    vi.spyOn(apiClient, 'listWhiteboardSnapshots').mockResolvedValue({
      snapshots: [],
      latest: null,
    });

    // Stub global WebSocket so StudyDeskPage doesn't open real sockets in jsdom
    const wsSentPayloads: string[] = [];
    class StubWebSocket {
      static OPEN = 1;
      static CONNECTING = 0;
      readyState = 1;
      addEventListener = vi.fn();
      send = vi.fn((payload: string) => {
        wsSentPayloads.push(payload);
      });
      close = vi.fn();
    }
    vi.stubGlobal('WebSocket', StubWebSocket);

    vi.spyOn(apiClient, 'saveWhiteboardSnapshot').mockResolvedValue({
      id: 'snap-study-1',
      sessionId: 'sess-wb-ui',
      courseId: 'course-1',
      title: 'Sketch',
      sceneRelPath: 'vault/2026-2027/Q2/2IT60/snap-study-1.excalidraw.json',
      pngRelPath: 'vault/2026-2027/Q2/2IT60/snap-study-1.png',
      pngUrl: '/api/v1/whiteboard/snapshots/snap-study-1/png',
      createdAt: '2026-11-21T10:10:00.000Z',
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/sessions/sess-wb-ui']}>
          <Routes>
            <Route path="/sessions/:sessionId" element={<StudyDeskPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const whiteboardTab = await screen.findByRole('tab', { name: /^Whiteboard$/i });
    expect(whiteboardTab).not.toBeDisabled();

    const codeTab = screen.getByRole('button', { name: /Code/i });
    expect(codeTab).toBeDisabled();

    fireEvent.click(whiteboardTab);

    expect(await screen.findByTestId('mock-excalidraw')).toBeInTheDocument();
    const attachBtn = screen.getByRole('button', { name: /Show Aristotle My Sketch/i });
    fireEvent.click(attachBtn);

    // Attachment chip appears above composer
    expect(await screen.findByText('Whiteboard: Sketch')).toBeInTheDocument();

    // Sending with empty text uses the whiteboard-specific prompt
    fireEvent.click(screen.getByRole('button', { name: /^Send$/i }));
    const turnFrame = wsSentPayloads
      .map((raw) => JSON.parse(raw) as { type: string; text?: string; attachments?: Array<{ kind: string }> })
      .find((f) => f.type === 'turn.send');
    expect(turnFrame?.text).toBe('Please critique my attached whiteboard sketch.');
    expect(turnFrame?.attachments?.[0]?.kind).toBe('whiteboard');
  });
});
