import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import type { TurnAttachmentInput } from '@aristotle/shared';
import {
  Bookmark,
  BookmarkCheck,
  ChevronLeft,
  ChevronRight,
  Crop,
  FileImage,
  FileText,
  Link2,
  Link2Off,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { apiClient, type MaterialAsset } from '../../lib/api-client.js';

export interface PdfSlideViewerProps {
  assets: MaterialAsset[];
  activeAssetId: string | null;
  pageNumber: number;
  onSelectAsset?: (assetId: string) => void;
  onPageChange: (pageNumber: number) => void;
  onAttachImage?: (attachment: TurnAttachmentInput) => void;
  syncWithAristotle?: boolean;
  onToggleSync?: (enabled: boolean) => void;
}

interface MarqueeRect {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

const MIN_ZOOM = 0.75;
const MAX_ZOOM = 2.0;
const ZOOM_STEP = 0.25;

let pdfJsPromise: Promise<typeof import('pdfjs-dist')> | null = null;

async function loadPdfJs(): Promise<typeof import('pdfjs-dist')> {
  if (!pdfJsPromise) {
    pdfJsPromise = import('pdfjs-dist').then((lib) => {
      if (typeof window !== 'undefined' && lib.GlobalWorkerOptions) {
        lib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
      }
      return lib;
    });
  }
  return pdfJsPromise;
}

function readBookmarks(assetId: string): number[] {
  if (typeof window === 'undefined' || !assetId) return [];
  try {
    const raw = window.localStorage.getItem(`aristotle.slideBookmarks.${assetId}`);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1)
      .sort((a, b) => a - b);
  } catch {
    return [];
  }
}

function writeBookmarks(assetId: string, pages: number[]): void {
  if (typeof window === 'undefined' || !assetId) return;
  try {
    window.localStorage.setItem(`aristotle.slideBookmarks.${assetId}`, JSON.stringify(pages));
  } catch {
    // Ignore storage failures
  }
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

export function PdfSlideViewer({
  assets,
  activeAssetId,
  pageNumber,
  onSelectAsset,
  onPageChange,
  onAttachImage,
  syncWithAristotle = true,
  onToggleSync,
}: PdfSlideViewerProps) {
  const pdfAssets = useMemo(
    () =>
      assets.filter(
        (asset) =>
          asset.mimeType === 'application/pdf' ||
          asset.originalFilename.toLowerCase().endsWith('.pdf')
      ),
    [assets]
  );

  const activeAsset = useMemo(
    () =>
      pdfAssets.find((a) => a.id === activeAssetId) ??
      assets.find((a) => a.id === activeAssetId) ??
      pdfAssets[0] ??
      null,
    [pdfAssets, assets, activeAssetId]
  );

  const effectiveAssetId = activeAsset?.id ?? activeAssetId;
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState<number>(activeAsset?.pageCount || 1);
  const [zoom, setZoom] = useState<number>(1.0);
  const [pageInput, setPageInput] = useState<string>(String(pageNumber));
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [cropMode, setCropMode] = useState(false);
  const [marquee, setMarquee] = useState<MarqueeRect | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [bookmarks, setBookmarks] = useState<number[]>(() =>
    effectiveAssetId ? readBookmarks(effectiveAssetId) : []
  );
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);

  useEffect(() => {
    setPageInput(String(pageNumber));
  }, [pageNumber]);

  useEffect(() => {
    if (effectiveAssetId) {
      setBookmarks(readBookmarks(effectiveAssetId));
    } else {
      setBookmarks([]);
    }
  }, [effectiveAssetId]);

  useEffect(() => {
    if (!effectiveAssetId) {
      setPdfDoc(null);
      setNumPages(1);
      setRenderError(null);
      return;
    }

    let cancelled = false;
    let activeLoadingTask: { destroy(): Promise<void> } | null = null;
    setLoadingDoc(true);
    setRenderError(null);

    const isJsdom =
      typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent ?? '');
    if (isJsdom) {
      setLoadingDoc(false);
      setNumPages(Math.max(1, activeAsset?.pageCount ?? 1));
      return;
    }

    void loadPdfJs()
      .then(async (pdfjsLib) => {
        const loadingTask = pdfjsLib.getDocument({
          url: apiClient.getAssetFileUrl(effectiveAssetId),
        });
        activeLoadingTask = loadingTask;
        const doc = await loadingTask.promise;
        if (cancelled) {
          await loadingTask.destroy();
          return;
        }
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setLoadingDoc(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setPdfDoc(null);
        setNumPages(Math.max(1, activeAsset?.pageCount ?? 1));
        setLoadingDoc(false);
        setRenderError(err instanceof Error ? err.message : 'Unable to load PDF document.');
      });

    return () => {
      cancelled = true;
      if (activeLoadingTask) {
        void activeLoadingTask.destroy();
      }
    };
  }, [effectiveAssetId, activeAsset?.pageCount]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;

    let cancelled = false;
    const clampedPage = Math.max(1, Math.min(pageNumber, pdfDoc.numPages));

    if (renderTaskRef.current) {
      renderTaskRef.current.cancel();
      renderTaskRef.current = null;
    }

    void pdfDoc
      .getPage(clampedPage)
      .then((page) => {
        if (cancelled || !canvasRef.current) return;
        const canvas = canvasRef.current;
        const outputScale = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
        const viewport = page.getViewport({ scale: zoom * 1.25 });

        canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
        canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const renderParams =
          outputScale !== 1
            ? {
                canvas,
                viewport,
                transform: [outputScale, 0, 0, outputScale, 0, 0],
              }
            : {
                canvas,
                viewport,
              };

        const task = page.render(renderParams);
        renderTaskRef.current = task;
        return task.promise;
      })
      .then(() => {
        if (!cancelled) {
          setRenderError(null);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const name = err && typeof err === 'object' && 'name' in err ? String(err.name) : '';
        if (name === 'RenderingCancelledException') return;
        setRenderError(err instanceof Error ? err.message : 'Failed to render slide page.');
      });

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }
    };
  }, [pdfDoc, pageNumber, zoom]);

  const showTransientFeedback = useCallback((msg: string) => {
    setFeedbackMsg(msg);
    setTimeout(() => {
      setFeedbackMsg((curr) => (curr === msg ? null : curr));
    }, 2400);
  }, []);

  const goToPage = useCallback(
    (next: number) => {
      const clamped = Math.max(1, Math.min(numPages, Math.floor(next)));
      if (clamped !== pageNumber) {
        onPageChange(clamped);
      }
      setPageInput(String(clamped));
    },
    [numPages, pageNumber, onPageChange]
  );

  const toggleBookmark = () => {
    if (!effectiveAssetId) return;
    setBookmarks((prev) => {
      const exists = prev.includes(pageNumber);
      const next = exists
        ? prev.filter((p) => p !== pageNumber)
        : [...prev, pageNumber].sort((a, b) => a - b);
      writeBookmarks(effectiveAssetId, next);
      return next;
    });
  };

  useEffect(() => {
    if (!onAttachImage && cropMode) {
      setCropMode(false);
      setMarquee(null);
    }
  }, [onAttachImage, cropMode]);

  const handleAskAboutThisPage = async () => {
    if (!effectiveAssetId || capturing || !onAttachImage) return;
    setCapturing(true);
    try {
      let base64Data: string | undefined;
      const canvas = canvasRef.current;

      if (canvas && canvas.width > 1 && canvas.height > 1 && pdfDoc) {
        try {
          const dataUrl = canvas.toDataURL('image/png');
          base64Data = dataUrl.replace(/^data:image\/png;base64,/, '');
        } catch {
          base64Data = undefined;
        }
      }

      if (!base64Data) {
        const res = await fetch(apiClient.getAssetPageUrl(effectiveAssetId, pageNumber, { dpi: 150 }));
        if (res.ok) {
          const buf = await res.arrayBuffer();
          base64Data = await arrayBufferToBase64(buf);
        }
      }

      const filename = activeAsset?.originalFilename ?? 'Slide';
      onAttachImage({
        kind: 'slide_page',
        refId: `${effectiveAssetId}:${pageNumber}`,
        mimeType: 'image/png',
        ...(base64Data ? { base64Data } : {}),
        caption: `${filename} (p.${pageNumber})`,
      });
      showTransientFeedback(`Attached page ${pageNumber} to next tutor message.`);
    } finally {
      setCapturing(false);
    }
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!cropMode || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setMarquee({ startX: x, startY: y, currentX: x, currentY: y });
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!cropMode || !marquee || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    setMarquee((prev) => (prev ? { ...prev, currentX: x, currentY: y } : null));
  };

  const handlePointerUp = () => {
    if (!cropMode || !marquee || !canvasRef.current || !effectiveAssetId || !onAttachImage) {
      setMarquee(null);
      return;
    }

    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const left = Math.min(marquee.startX, marquee.currentX);
    const top = Math.min(marquee.startY, marquee.currentY);
    const width = Math.abs(marquee.currentX - marquee.startX);
    const height = Math.abs(marquee.currentY - marquee.startY);

    setMarquee(null);

    if (width < 8 || height < 8 || rect.width <= 0 || rect.height <= 0) {
      return;
    }

    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const sx = Math.max(0, Math.floor(left * scaleX));
    const sy = Math.max(0, Math.floor(top * scaleY));
    const sw = Math.max(1, Math.min(canvas.width - sx, Math.floor(width * scaleX)));
    const sh = Math.max(1, Math.min(canvas.height - sy, Math.floor(height * scaleY)));

    const offscreen = document.createElement('canvas');
    offscreen.width = sw;
    offscreen.height = sh;
    const ctx = offscreen.getContext('2d');
    if (ctx) {
      ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
      const dataUrl = offscreen.toDataURL('image/png');
      const base64Data = dataUrl.replace(/^data:image\/png;base64,/, '');
      const filename = activeAsset?.originalFilename ?? 'Slide';
      onAttachImage({
        kind: 'slide_crop',
        refId: `${effectiveAssetId}:${pageNumber}:${sx},${sy},${sw},${sh}`,
        mimeType: 'image/png',
        base64Data,
        caption: `Crop from ${filename} (p.${pageNumber})`,
      });
      setCropMode(false);
      showTransientFeedback(`Cropped region from p.${pageNumber} attached to tutor chat.`);
    }
  };

  const isBookmarked = bookmarks.includes(pageNumber);

  const marqueeStyle = marquee
    ? {
        left: `${Math.min(marquee.startX, marquee.currentX)}px`,
        top: `${Math.min(marquee.startY, marquee.currentY)}px`,
        width: `${Math.abs(marquee.currentX - marquee.startX)}px`,
        height: `${Math.abs(marquee.currentY - marquee.startY)}px`,
      }
    : null;

  if (!effectiveAssetId) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
        <FileText className="w-7 h-7" style={{ color: 'var(--ink-muted)' }} aria-hidden="true" />
        <p className="text-sm font-medium m-0" style={{ color: 'var(--ink-primary)' }}>
          No PDF slides linked to this session yet
        </p>
        <p className="text-xs max-w-xs m-0" style={{ color: 'var(--ink-muted)' }}>
          Upload lecture slides on the course page to view pages side-by-side and crop equations
          directly into Aristotle.
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Slim Primary Toolbar */}
      <div
        className="px-3 py-1.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs shrink-0"
        style={{
          backgroundColor: 'var(--bg-pane)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {pdfAssets.length > 1 && onSelectAsset ? (
            <select
              aria-label="Select course PDF"
              value={effectiveAssetId}
              onChange={(e) => onSelectAsset(e.target.value)}
              className="desk-input py-0.5 px-2 text-xs max-w-[180px]"
            >
              {pdfAssets.map((asset) => (
                <option key={asset.id} value={asset.id}>
                  {asset.originalFilename}
                </option>
              ))}
            </select>
          ) : (
            <span
              className="font-medium truncate max-w-[180px]"
              style={{ color: 'var(--ink-primary)' }}
              title={activeAsset?.originalFilename}
            >
              {activeAsset?.originalFilename ?? 'Course Slides.pdf'}
            </span>
          )}

          {/* Page navigation */}
          <div className="inline-flex items-center gap-1 ml-1">
            <button
              type="button"
              onClick={() => goToPage(pageNumber - 1)}
              disabled={pageNumber <= 1}
              aria-label="Previous page"
              className="desk-btn-ghost p-1 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
            </button>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const parsed = Number.parseInt(pageInput, 10);
                if (Number.isInteger(parsed)) {
                  goToPage(parsed);
                }
              }}
              className="inline-flex items-center gap-1"
            >
              <input
                type="number"
                aria-label="Slide page number"
                min={1}
                max={numPages}
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                onBlur={() => {
                  const parsed = Number.parseInt(pageInput, 10);
                  if (Number.isInteger(parsed)) {
                    goToPage(parsed);
                  } else {
                    setPageInput(String(pageNumber));
                  }
                }}
                className="desk-input w-11 py-0.5 px-1 text-center font-mono-code text-xs tabular-nums"
              />
              <span className="font-mono-code text-[11px] tabular-nums" style={{ color: 'var(--ink-muted)' }}>
                / {numPages}
              </span>
            </form>

            <button
              type="button"
              onClick={() => goToPage(pageNumber + 1)}
              disabled={pageNumber >= numPages}
              aria-label="Next page"
              className="desk-btn-ghost p-1 cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Zoom, Bookmark, Sync */}
        <div className="flex items-center gap-1">
          <div className="inline-flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(MIN_ZOOM, Number((z - ZOOM_STEP).toFixed(2))))}
              disabled={zoom <= MIN_ZOOM}
              aria-label="Zoom out"
              className="desk-btn-ghost p-1 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <span
              className="font-mono-code text-[11px] w-9 text-center tabular-nums"
              style={{ color: 'var(--ink-secondary)' }}
            >
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(MAX_ZOOM, Number((z + ZOOM_STEP).toFixed(2))))}
              disabled={zoom >= MAX_ZOOM}
              aria-label="Zoom in"
              className="desk-btn-ghost p-1 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            onClick={toggleBookmark}
            aria-label={isBookmarked ? 'Remove slide bookmark' : 'Bookmark slide'}
            className="desk-btn-ghost p-1 cursor-pointer"
            style={
              isBookmarked
                ? { color: 'var(--accent-amber)', backgroundColor: 'var(--accent-amber-soft)' }
                : undefined
            }
            title={isBookmarked ? 'Remove bookmark' : 'Bookmark this slide'}
          >
            {isBookmarked ? (
              <BookmarkCheck className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Bookmark className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>

          {onToggleSync && (
            <button
              type="button"
              onClick={() => onToggleSync(!syncWithAristotle)}
              aria-pressed={syncWithAristotle}
              className="desk-btn-secondary inline-flex items-center gap-1 px-2 py-0.5 text-[11px] cursor-pointer"
              style={
                syncWithAristotle
                  ? {
                      color: 'var(--accent-emerald)',
                      borderColor: 'color-mix(in srgb, var(--accent-emerald) 40%, transparent)',
                      backgroundColor: 'var(--accent-emerald-soft)',
                    }
                  : { color: 'var(--ink-muted)' }
              }
              title="Keep Aristotle synchronized with your current slide page"
            >
              {syncWithAristotle ? (
                <Link2 className="w-3 h-3" aria-hidden="true" />
              ) : (
                <Link2Off className="w-3 h-3" aria-hidden="true" />
              )}
              Sync
            </button>
          )}
        </div>
      </div>

      {/* Action Bar: Ask About This Page, Crop Region & Bookmarks */}
      {(onAttachImage || bookmarks.length > 0) && (
        <div
          className="px-3 py-1.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs shrink-0"
          style={{
            backgroundColor: 'var(--bg-pane-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          {onAttachImage && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={capturing}
                onClick={() => void handleAskAboutThisPage()}
                className="desk-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs cursor-pointer"
              >
                <FileImage className="w-3.5 h-3.5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                Ask About This Page
              </button>

              <button
                type="button"
                onClick={() => {
                  setCropMode((prev) => !prev);
                  setMarquee(null);
                }}
                aria-pressed={cropMode}
                className={
                  cropMode
                    ? 'desk-btn-primary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs cursor-pointer'
                    : 'desk-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs cursor-pointer'
                }
              >
                <Crop className="w-3.5 h-3.5" aria-hidden="true" />
                {cropMode ? 'Cancel Crop' : 'Crop Region → Send to Tutor'}
              </button>
            </div>
          )}

          {bookmarks.length > 0 && (
            <div className="flex items-center gap-1 overflow-x-auto">
              <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                Bookmarks:
              </span>
              {bookmarks.map((bPage) => (
                <button
                  key={bPage}
                  type="button"
                  onClick={() => goToPage(bPage)}
                  className="px-1.5 py-0.5 rounded text-[11px] font-mono-code cursor-pointer tabular-nums"
                  style={{
                    backgroundColor:
                      bPage === pageNumber ? 'var(--accent-amber-soft)' : 'var(--bg-pane)',
                    color: bPage === pageNumber ? 'var(--accent-amber)' : 'var(--ink-secondary)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  p.{bPage}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {cropMode && (
        <div
          className="px-3 py-1.5 text-xs border-b shrink-0"
          style={{
            backgroundColor: 'var(--accent-primary-soft)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--accent-primary)',
          }}
        >
          Drag across any equation, proof step, or diagram on the slide to crop and attach it to
          your next question.
        </div>
      )}

      {feedbackMsg && (
        <div
          role="status"
          className="px-3 py-1.5 text-xs border-b shrink-0"
          style={{
            backgroundColor: 'var(--accent-emerald-soft)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--accent-emerald)',
          }}
        >
          {feedbackMsg}
        </div>
      )}

      {/* Slide Canvas Surface */}
      <div
        className="flex-1 overflow-auto p-4 sm:p-5 flex items-start justify-center"
        style={{ backgroundColor: 'var(--bg-canvas)' }}
      >
        {loadingDoc ? (
          <div className="py-12 text-xs" style={{ color: 'var(--ink-muted)' }}>
            Loading slide deck…
          </div>
        ) : renderError && !pdfDoc ? (
          <div className="max-w-full flex flex-col items-center gap-3">
            <img
              src={apiClient.getAssetPageUrl(effectiveAssetId, pageNumber, { dpi: 150 })}
              alt={`Slide page ${pageNumber}`}
              className="max-w-full rounded shadow-sm"
              style={{ border: '1px solid var(--border-subtle)' }}
            />
            <p className="text-[11px] m-0" style={{ color: 'var(--ink-muted)' }}>
              Showing rendered slide preview ({renderError})
            </p>
          </div>
        ) : (
          <div
            className={`relative inline-block select-none ${cropMode ? 'cursor-crosshair' : ''}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
          >
            <canvas
              ref={canvasRef}
              aria-label={`Slide page ${pageNumber}`}
              className="block rounded shadow-sm"
              style={{
                backgroundColor: '#ffffff',
                border: '1px solid var(--border-subtle)',
              }}
            />

            {marqueeStyle && (
              <div
                aria-hidden="true"
                className="absolute pointer-events-none rounded-sm"
                style={{
                  ...marqueeStyle,
                  border: '2px solid var(--accent-primary)',
                  backgroundColor: 'color-mix(in srgb, var(--accent-primary) 18%, transparent)',
                }}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
