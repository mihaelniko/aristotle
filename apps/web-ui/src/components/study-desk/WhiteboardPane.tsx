import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import '@excalidraw/excalidraw/index.css';
import { Excalidraw, exportToBlob } from '@excalidraw/excalidraw';
import type { TurnAttachmentInput } from '@aristotle/shared';
import { History, Loader2, Save, Sparkles } from 'lucide-react';
import {
  apiClient,
  type ExcalidrawSceneData,
  type WhiteboardSnapshotDto,
} from '../../lib/api-client.js';
import { useThemeStore, type ThemeMode } from '../../lib/theme-store.js';

// Point Excalidraw font/asset loader to our locally bundled /excalidraw-assets/ (zero CDN)
if (typeof window !== 'undefined') {
  const win = window as Window & { EXCALIDRAW_ASSET_PATH?: string };
  if (!win.EXCALIDRAW_ASSET_PATH) {
    win.EXCALIDRAW_ASSET_PATH = '/excalidraw-assets/';
  }
}

type ExcalidrawApi = Parameters<NonNullable<ComponentProps<typeof Excalidraw>['excalidrawAPI']>>[0];

// Valid 1x1 transparent PNG fallback for minimal non-canvas environments
const FALLBACK_BLANK_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

export interface WhiteboardPaneProps {
  sessionId: string;
  onAttachImage: (attachment: TurnAttachmentInput) => void;
  disabled?: boolean;
  visible?: boolean;
}

function countVisibleElements(elements: readonly unknown[]): number {
  let count = 0;
  for (const el of elements) {
    if (el && typeof el === 'object' && !(el as { isDeleted?: boolean }).isDeleted) {
      count += 1;
    }
  }
  return count;
}

function sanitizeAppStateForPersistence(
  appState: Record<string, unknown> | undefined
): Record<string, unknown> {
  if (!appState) return {};
  const next: Record<string, unknown> = {};
  const keepKeys = [
    'viewBackgroundColor',
    'gridSize',
    'gridStep',
    'gridModeEnabled',
    'currentItemStrokeColor',
    'currentItemBackgroundColor',
    'currentItemFillStyle',
    'currentItemStrokeWidth',
    'currentItemStrokeStyle',
    'currentItemRoughness',
    'currentItemOpacity',
    'currentItemFontFamily',
    'currentItemFontSize',
    'currentItemTextAlign',
    'zoom',
    'scrollX',
    'scrollY',
  ];
  for (const key of keepKeys) {
    if (key in appState && appState[key] !== undefined) {
      next[key] = appState[key];
    }
  }
  return next;
}

function sanitizeAppStateForRestore(
  appState: Record<string, unknown> | undefined,
  theme: ThemeMode
): Record<string, unknown> {
  const cleaned = sanitizeAppStateForPersistence(appState);
  return {
    ...cleaned,
    theme,
  };
}

async function arrayBufferToBase64(buffer: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

async function blobToBase64(blob: Blob): Promise<string> {
  if (typeof blob.arrayBuffer === 'function') {
    const buf = await blob.arrayBuffer();
    if (buf.byteLength > 0) {
      return arrayBufferToBase64(buf);
    }
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Unable to read PNG blob.'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      resolve(result.replace(/^data:image\/png;base64,/, ''));
    };
    reader.readAsDataURL(blob);
  });
}

function createBlankCanvasPngBase64(theme: ThemeMode, bgColor?: string): string {
  if (typeof document !== 'undefined') {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 800;
      canvas.height = 480;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = bgColor || (theme === 'dark' ? '#121212' : '#ffffff');
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/png');
        const stripped = dataUrl.replace(/^data:image\/png;base64,/, '');
        if (stripped && stripped.length > 0 && dataUrl.startsWith('data:image/png;base64,')) {
          return stripped;
        }
      }
    } catch {
      // Fallback below for jsdom environments without canvas support
    }
  }
  return FALLBACK_BLANK_PNG_BASE64;
}

function formatSnapshotTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function WhiteboardPane({
  sessionId,
  onAttachImage,
  disabled = false,
  visible = true,
}: WhiteboardPaneProps) {
  const theme = useThemeStore((s) => s.theme);

  const [title, setTitle] = useState('Sketch');
  const [snapshots, setSnapshots] = useState<WhiteboardSnapshotDto[]>([]);
  const [activeSnapshotId, setActiveSnapshotId] = useState<string | null>(null);
  const [elementCount, setElementCount] = useState(0);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [loadingSnapshotId, setLoadingSnapshotId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'save' | 'attach' | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const excalidrawApiRef = useRef<ExcalidrawApi | null>(null);
  const pendingSceneRef = useRef<ExcalidrawSceneData | null>(null);
  const latestSceneRef = useRef<ExcalidrawSceneData>({ elements: [] });
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const themeRef = useRef<ThemeMode>(theme);
  themeRef.current = theme;

  const showTransientFeedback = useCallback((msg: string) => {
    setFeedbackMsg(msg);
    if (feedbackTimerRef.current !== null) {
      clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = setTimeout(() => {
      feedbackTimerRef.current = null;
      setFeedbackMsg((curr) => (curr === msg ? null : curr));
    }, 3000);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        clearTimeout(feedbackTimerRef.current);
        feedbackTimerRef.current = null;
      }
    };
  }, []);

  const applySceneToCanvas = useCallback(
    (api: ExcalidrawApi, scene: ExcalidrawSceneData, currentTheme: ThemeMode) => {
      if (scene.files && typeof api.addFiles === 'function') {
        const fileList = Object.values(scene.files);
        if (fileList.length > 0) {
          api.addFiles(fileList as Parameters<ExcalidrawApi['addFiles']>[0]);
        }
      }
      api.updateScene({
        elements: (scene.elements ?? []) as Parameters<ExcalidrawApi['updateScene']>[0]['elements'],
        appState: sanitizeAppStateForRestore(
          scene.appState,
          currentTheme
        ) as Parameters<ExcalidrawApi['updateScene']>[0]['appState'],
      });
      latestSceneRef.current = scene;
      setElementCount(countVisibleElements(scene.elements ?? []));
    },
    []
  );

  const handleExcalidrawApi = useCallback(
    (api: ExcalidrawApi) => {
      excalidrawApiRef.current = api;
      if (pendingSceneRef.current) {
        const toApply = pendingSceneRef.current;
        pendingSceneRef.current = null;
        applySceneToCanvas(api, toApply, themeRef.current);
      }
    },
    [applySceneToCanvas]
  );

  // Load existing snapshots and hydrate the latest saved scene on mount / session switch
  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    setLoadingHistory(true);
    setErrorMsg(null);
    setSnapshots([]);
    setActiveSnapshotId(null);
    setTitle('Sketch');
    pendingSceneRef.current = null;
    latestSceneRef.current = { elements: [] };
    setElementCount(0);

    void apiClient
      .listWhiteboardSnapshots(sessionId)
      .then((res) => {
        if (cancelled) return;
        setSnapshots(res.snapshots);
        if (res.latest) {
          setActiveSnapshotId(res.latest.id);
          setTitle(res.latest.title || 'Sketch');
          if (excalidrawApiRef.current) {
            applySceneToCanvas(excalidrawApiRef.current, res.latest.scene, themeRef.current);
          } else {
            pendingSceneRef.current = res.latest.scene;
            latestSceneRef.current = res.latest.scene;
            setElementCount(countVisibleElements(res.latest.scene.elements ?? []));
          }
        } else if (excalidrawApiRef.current) {
          applySceneToCanvas(excalidrawApiRef.current, { elements: [] }, themeRef.current);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load whiteboard history.');
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingHistory(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [sessionId, applySceneToCanvas]);

  // Recalculate Excalidraw canvas viewport bounds when tab switches back to visible
  useEffect(() => {
    if (!visible) return;
    const raf =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame(() => {
            excalidrawApiRef.current?.refresh?.();
          })
        : null;
    return () => {
      if (raf !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(raf);
      }
    };
  }, [visible]);

  const handleSceneChange = useCallback(
    (
      elements: readonly unknown[],
      appState: Record<string, unknown>,
      files: Record<string, unknown>
    ) => {
      setElementCount(countVisibleElements(elements));
      latestSceneRef.current = {
        elements: [...elements],
        appState: sanitizeAppStateForPersistence(appState),
        files,
      };
    },
    []
  );

  const exportCurrentSnapshot = useCallback(async (): Promise<{
    scene: ExcalidrawSceneData;
    pngBase64: string;
  }> => {
    const api = excalidrawApiRef.current;
    const rawElements = api ? api.getSceneElements() : latestSceneRef.current.elements;
    const rawAppState = (api ? api.getAppState() : latestSceneRef.current.appState) as
      | Record<string, unknown>
      | undefined;
    const rawFiles = (api ? api.getFiles() : latestSceneRef.current.files) as
      | Record<string, unknown>
      | undefined;

    const elements = [...rawElements];
    const sanitizedAppState = sanitizeAppStateForPersistence(rawAppState);
    const files = rawFiles ?? {};

    const visibleElements = elements.filter(
      (el) => el && typeof el === 'object' && !(el as { isDeleted?: boolean }).isDeleted
    );

    let pngBase64 = '';
    if (visibleElements.length > 0) {
      const blob = await exportToBlob({
        elements: elements as Parameters<typeof exportToBlob>[0]['elements'],
        appState: {
          ...sanitizedAppState,
          exportBackground: true,
          exportWithDarkMode: theme === 'dark',
        } as Parameters<typeof exportToBlob>[0]['appState'],
        files: files as Parameters<typeof exportToBlob>[0]['files'],
        mimeType: 'image/png',
      });
      if (blob && blob.size > 0) {
        pngBase64 = await blobToBase64(blob);
      }
    }

    if (!pngBase64) {
      const bg =
        typeof sanitizedAppState.viewBackgroundColor === 'string'
          ? sanitizedAppState.viewBackgroundColor
          : undefined;
      pngBase64 = createBlankCanvasPngBase64(theme, bg);
    }

    return {
      scene: {
        elements,
        appState: sanitizedAppState,
        files,
      },
      pngBase64,
    };
  }, [theme]);

  const handlePersistSnapshot = async (attachToChat: boolean) => {
    if (!sessionId || busyAction !== null || disabled) return;
    setBusyAction(attachToChat ? 'attach' : 'save');
    setErrorMsg(null);
    try {
      const { scene, pngBase64 } = await exportCurrentSnapshot();
      const trimmedTitle = title.trim() || 'Sketch';
      const saved = await apiClient.saveWhiteboardSnapshot(sessionId, {
        title: trimmedTitle,
        scene,
        pngBase64,
      });

      setSnapshots((prev) => [...prev, saved]);
      setActiveSnapshotId(saved.id);
      setTitle(saved.title);

      if (attachToChat) {
        onAttachImage({
          kind: 'whiteboard',
          refId: saved.id,
          relPath: saved.pngRelPath,
          mimeType: 'image/png',
          base64Data: pngBase64,
          caption: `Whiteboard: ${saved.title}`,
        });
        showTransientFeedback(`Saved & attached "${saved.title}" to tutor chat.`);
      } else {
        showTransientFeedback(`Saved snapshot "${saved.title}".`);
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save whiteboard snapshot.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleLoadSnapshot = async (snap: WhiteboardSnapshotDto) => {
    if (loadingSnapshotId !== null) return;
    setLoadingSnapshotId(snap.id);
    setErrorMsg(null);
    try {
      const loaded = await apiClient.getWhiteboardSnapshot(snap.id);
      setActiveSnapshotId(loaded.id);
      setTitle(loaded.title || 'Sketch');
      if (excalidrawApiRef.current) {
        applySceneToCanvas(excalidrawApiRef.current, loaded.scene, theme);
      } else {
        pendingSceneRef.current = loaded.scene;
        latestSceneRef.current = loaded.scene;
        setElementCount(countVisibleElements(loaded.scene.elements ?? []));
      }
      showTransientFeedback(`Loaded "${loaded.title}".`);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load snapshot.');
    } finally {
      setLoadingSnapshotId(null);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Top Toolbar */}
      <div
        className="px-3 py-1.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs shrink-0"
        style={{
          backgroundColor: 'var(--bg-pane)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <input
            type="text"
            aria-label="Sketch title"
            value={title}
            maxLength={160}
            disabled={disabled}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Sketch title…"
            className="desk-input py-0.5 px-2 text-xs w-40 sm:w-48"
          />
          <span
            className="px-1.5 py-0.5 rounded text-[11px] font-mono-code shrink-0 tabular-nums"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--ink-muted)',
            }}
          >
            {elementCount} {elementCount === 1 ? 'element' : 'elements'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={disabled || busyAction !== null}
            onClick={() => void handlePersistSnapshot(false)}
            className="desk-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs cursor-pointer"
          >
            {busyAction === 'save' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            Save Snapshot
          </button>

          <button
            type="button"
            disabled={disabled || busyAction !== null}
            onClick={() => void handlePersistSnapshot(true)}
            className="desk-btn-primary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs cursor-pointer"
          >
            {busyAction === 'attach' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            Show Aristotle My Sketch
          </button>
        </div>
      </div>

      {/* Snapshot History Strip */}
      {(snapshots.length > 0 || loadingHistory) && (
        <div
          className="px-3 py-1.5 border-b flex items-center gap-1.5 overflow-x-auto text-xs shrink-0"
          style={{
            backgroundColor: 'var(--bg-pane-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <span
            className="inline-flex items-center gap-1 text-[11px] shrink-0"
            style={{ color: 'var(--ink-muted)' }}
          >
            <History className="w-3 h-3" aria-hidden="true" />
            Snapshots:
          </span>

          {loadingHistory ? (
            <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
              Loading saved sketches…
            </span>
          ) : (
            snapshots.map((snap) => {
              const isActive = snap.id === activeSnapshotId;
              const isLoading = snap.id === loadingSnapshotId;
              return (
                <button
                  key={snap.id}
                  type="button"
                  disabled={loadingSnapshotId !== null}
                  onClick={() => void handleLoadSnapshot(snap)}
                  className="inline-flex items-center gap-1.5 pl-1 pr-2 py-0.5 rounded text-[11px] shrink-0 cursor-pointer transition-colors"
                  style={{
                    backgroundColor: isActive
                      ? 'var(--accent-primary-soft)'
                      : 'var(--bg-pane)',
                    border: isActive
                      ? '1px solid var(--accent-primary)'
                      : '1px solid var(--border-subtle)',
                    color: isActive ? 'var(--accent-primary)' : 'var(--ink-secondary)',
                  }}
                  title={`Load "${snap.title}" (${snap.createdAt})`}
                >
                  <img
                    src={snap.pngUrl}
                    alt=""
                    aria-hidden="true"
                    className="w-4 h-4 object-cover rounded-sm shrink-0"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  />
                  <span className="max-w-[120px] truncate font-medium">{snap.title}</span>
                  <span className="font-mono-code text-[10px] tabular-nums" style={{ color: 'var(--ink-muted)' }}>
                    {isLoading ? '…' : formatSnapshotTime(snap.createdAt)}
                  </span>
                </button>
              );
            })
          )}
        </div>
      )}

      {/* Status / Error Banners */}
      {errorMsg && (
        <div
          role="alert"
          className="px-3 py-1.5 text-xs border-b"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--accent-amber)',
          }}
        >
          {errorMsg}
        </div>
      )}

      {feedbackMsg && (
        <div
          role="status"
          className="px-3 py-1.5 text-xs border-b"
          style={{
            backgroundColor: 'var(--accent-emerald-soft)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--accent-emerald)',
          }}
        >
          {feedbackMsg}
        </div>
      )}

      {/* Excalidraw Surface */}
      <div
        className="relative flex-1 min-h-[360px] w-full overflow-hidden"
        style={{ backgroundColor: 'var(--bg-canvas)' }}
      >
        <Excalidraw
          excalidrawAPI={handleExcalidrawApi}
          theme={theme}
          viewModeEnabled={disabled}
          onChange={
            handleSceneChange as unknown as ComponentProps<typeof Excalidraw>['onChange']
          }
          UIOptions={{
            canvasActions: {
              loadScene: false,
              saveToActiveFile: false,
              export: false,
              toggleTheme: false,
            },
          }}
        />
      </div>
    </div>
  );
}
