import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_PDF_CACHE_MAX_BYTES = 250 * 1024 * 1024; // 250 MiB
export const DEFAULT_RENDER_DPI = 150;
export const MIN_RENDER_DPI = 72;
export const MAX_RENDER_DPI = 300;
const MAX_HEADING_LENGTH = 120;
const EXEC_MAX_BUFFER_BYTES = 64 * 1024 * 1024;
const EXEC_TIMEOUT_MS = 30_000;

export type PdfErrorCode =
  | 'ERR_PDF_NOT_FOUND'
  | 'ERR_PDF_INDEX_FAILED'
  | 'ERR_PDF_RENDER_FAILED'
  | 'ERR_INVALID_PAGE_NUMBER'
  | 'ERR_INVALID_DPI'
  | 'ERR_INVALID_CROP'
  | 'ERR_INVALID_ASSET_ID';

export class PdfServiceError extends Error {
  readonly code: PdfErrorCode;

  constructor(code: PdfErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'PdfServiceError';
    this.code = code;
  }
}

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface IndexedPdfPage {
  pageNumber: number;
  heading: string;
  extractedText: string;
}

export interface IndexedPdfResult {
  pageCount: number;
  pages: IndexedPdfPage[];
}

export interface RenderPagePngParams {
  assetId: string;
  pdfAbsPath: string;
  pageNumber: number;
  dpi?: number;
  crop?: CropRect;
}

export interface RenderPagePngResult {
  pngPath: string;
  buffer: Buffer;
}

export interface CacheEvictionResult {
  evictedCount: number;
  remainingBytes: number;
}

export interface PdfCacheStats {
  fileCount: number;
  totalBytes: number;
}

export interface PdfServiceOptions {
  cacheDir: string;
  maxCacheBytes?: number;
}

function runExecFile(
  command: string,
  args: string[]
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        encoding: 'utf8',
        maxBuffer: EXEC_MAX_BUFFER_BYTES,
        timeout: EXEC_TIMEOUT_MS,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(error);
          return;
        }
        resolve({ stdout, stderr });
      }
    );
  });
}

function derivePageHeading(extractedText: string, pageNumber: number): string {
  const lines = extractedText.split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim().replace(/\s+/g, ' ');
    if (trimmed.length > 0) {
      return trimmed.slice(0, MAX_HEADING_LENGTH);
    }
  }
  return `Page ${pageNumber}`;
}

function sanitizeAssetId(assetId: string): string {
  if (!assetId || typeof assetId !== 'string' || assetId.trim().length === 0) {
    throw new PdfServiceError('ERR_INVALID_ASSET_ID', 'assetId must be a non-empty string.');
  }
  const safe = assetId.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
  if (!safe) {
    throw new PdfServiceError('ERR_INVALID_ASSET_ID', `Invalid assetId '${assetId}'.`);
  }
  return safe;
}

function validatePageNumber(pageNumber: number): number {
  if (typeof pageNumber !== 'number' || !Number.isInteger(pageNumber) || pageNumber < 1) {
    throw new PdfServiceError(
      'ERR_INVALID_PAGE_NUMBER',
      `Invalid pageNumber '${String(pageNumber)}': must be a positive integer >= 1.`
    );
  }
  return pageNumber;
}

function validateDpi(dpi: number | undefined): number {
  const resolved = dpi ?? DEFAULT_RENDER_DPI;
  if (
    typeof resolved !== 'number' ||
    !Number.isFinite(resolved) ||
    !Number.isInteger(resolved) ||
    resolved < MIN_RENDER_DPI ||
    resolved > MAX_RENDER_DPI
  ) {
    throw new PdfServiceError(
      'ERR_INVALID_DPI',
      `Invalid dpi '${String(resolved)}': must be an integer between ${MIN_RENDER_DPI} and ${MAX_RENDER_DPI}.`
    );
  }
  return resolved;
}

function validateCrop(crop: CropRect | undefined): CropRect | undefined {
  if (!crop) {
    return undefined;
  }
  const { x, y, w, h } = crop;
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof w !== 'number' ||
    typeof h !== 'number' ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    !Number.isInteger(w) ||
    !Number.isInteger(h) ||
    x < 0 ||
    y < 0 ||
    w <= 0 ||
    h <= 0
  ) {
    throw new PdfServiceError(
      'ERR_INVALID_CROP',
      `Invalid crop rectangle (${JSON.stringify(crop)}): requires integer x >= 0, y >= 0, w > 0, h > 0.`
    );
  }
  return {
    x: Math.round(x),
    y: Math.round(y),
    w: Math.round(w),
    h: Math.round(h),
  };
}

export class PdfService {
  readonly cacheDir: string;
  readonly maxCacheBytes: number;

  constructor(cacheDirOrOpts: string | PdfServiceOptions) {
    if (typeof cacheDirOrOpts === 'string') {
      this.cacheDir = path.resolve(cacheDirOrOpts);
      this.maxCacheBytes = DEFAULT_PDF_CACHE_MAX_BYTES;
    } else {
      this.cacheDir = path.resolve(cacheDirOrOpts.cacheDir);
      this.maxCacheBytes = cacheDirOrOpts.maxCacheBytes ?? DEFAULT_PDF_CACHE_MAX_BYTES;
    }
  }

  async checkPopplerAvailable(): Promise<boolean> {
    for (const binary of ['pdfinfo', 'pdftotext', 'pdftoppm']) {
      try {
        await runExecFile(binary, ['-v']);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') {
          return false;
        }
      }
    }
    return true;
  }

  async indexPdf(pdfAbsPath: string): Promise<IndexedPdfResult> {
    const resolvedPdfPath = path.resolve(pdfAbsPath);
    if (!fs.existsSync(resolvedPdfPath)) {
      throw new PdfServiceError('ERR_PDF_NOT_FOUND', `PDF file not found at '${resolvedPdfPath}'.`);
    }

    let infoStdout: string;
    try {
      const res = await runExecFile('pdfinfo', [resolvedPdfPath]);
      infoStdout = res.stdout;
    } catch (err) {
      throw new PdfServiceError(
        'ERR_PDF_INDEX_FAILED',
        `pdfinfo failed for '${resolvedPdfPath}': ${err instanceof Error ? err.message : String(err)}`
      );
    }

    const pagesMatch = infoStdout.match(/^Pages:\s+(\d+)/m);
    const pageCount = pagesMatch ? Number.parseInt(pagesMatch[1], 10) : Number.NaN;
    if (!Number.isInteger(pageCount) || pageCount < 1) {
      throw new PdfServiceError(
        'ERR_PDF_INDEX_FAILED',
        `Unable to determine valid page count from pdfinfo output for '${resolvedPdfPath}'.`
      );
    }

    let fullTextStdout = '';
    try {
      const res = await runExecFile('pdftotext', [resolvedPdfPath, '-']);
      fullTextStdout = res.stdout;
    } catch (err) {
      throw new PdfServiceError(
        'ERR_PDF_INDEX_FAILED',
        `pdftotext failed for '${resolvedPdfPath}': ${err instanceof Error ? err.message : String(err)}`
      );
    }

    // Poppler separates pages with form-feed (\f) and appends a trailing \f after the final page.
    const splitPages = fullTextStdout.split('\f');
    const pages: IndexedPdfPage[] = [];

    for (let i = 0; i < pageCount; i++) {
      const pageNumber = i + 1;
      let rawPageText = splitPages[i];

      if (rawPageText === undefined) {
        const singleRes = await runExecFile('pdftotext', [
          '-f',
          String(pageNumber),
          '-l',
          String(pageNumber),
          resolvedPdfPath,
          '-',
        ]);
        rawPageText = singleRes.stdout.replace(/\f/g, '');
      }

      const extractedText = rawPageText.replace(/\r\n/g, '\n').trim();
      const heading = derivePageHeading(extractedText, pageNumber);

      pages.push({
        pageNumber,
        heading,
        extractedText,
      });
    }

    return {
      pageCount,
      pages,
    };
  }

  private buildCacheFilename(
    safeAssetId: string,
    pageNumber: number,
    dpi: number,
    crop?: CropRect
  ): string {
    if (!crop) {
      return `${safeAssetId}_p${pageNumber}_dpi${dpi}_full.png`;
    }
    return `${safeAssetId}_p${pageNumber}_dpi${dpi}_crop_${crop.x}_${crop.y}_${crop.w}_${crop.h}.png`;
  }

  async renderPagePng(params: RenderPagePngParams): Promise<RenderPagePngResult> {
    const safeAssetId = sanitizeAssetId(params.assetId);
    const pageNumber = validatePageNumber(params.pageNumber);
    const dpi = validateDpi(params.dpi);
    const crop = validateCrop(params.crop);

    const resolvedPdfPath = path.resolve(params.pdfAbsPath);
    if (!fs.existsSync(resolvedPdfPath)) {
      throw new PdfServiceError('ERR_PDF_NOT_FOUND', `PDF file not found at '${resolvedPdfPath}'.`);
    }

    await fs.promises.mkdir(this.cacheDir, { recursive: true });

    const cacheFilename = this.buildCacheFilename(safeAssetId, pageNumber, dpi, crop);
    const pngPath = path.resolve(this.cacheDir, cacheFilename);
    if (!pngPath.startsWith(`${this.cacheDir}${path.sep}`)) {
      throw new PdfServiceError('ERR_PDF_RENDER_FAILED', 'Cache path escaped cache directory.');
    }

    // Cache hit: touch atime/mtime for LRU ordering and return buffer
    if (fs.existsSync(pngPath)) {
      const now = new Date();
      try {
        fs.utimesSync(pngPath, now, now);
      } catch {
        // Ignore utimes race if file was concurrently evicted
      }
      if (fs.existsSync(pngPath)) {
        const buffer = await fs.promises.readFile(pngPath);
        return { pngPath, buffer };
      }
    }

    const cropFlags: string[] = crop
      ? ['-x', String(crop.x), '-y', String(crop.y), '-W', String(crop.w), '-H', String(crop.h)]
      : [];

    const outPrefix = path.join(this.cacheDir, `.tmp-${safeAssetId}-${crypto.randomUUID()}`);
    const tempPngPath = `${outPrefix}.png`;

    try {
      await runExecFile('pdftoppm', [
        '-png',
        '-r',
        String(dpi),
        '-f',
        String(pageNumber),
        '-l',
        String(pageNumber),
        '-singlefile',
        ...cropFlags,
        resolvedPdfPath,
        outPrefix,
      ]);

      if (!fs.existsSync(tempPngPath)) {
        throw new Error(`pdftoppm completed without producing '${tempPngPath}'.`);
      }

      await fs.promises.rename(tempPngPath, pngPath);
    } catch (err) {
      if (fs.existsSync(tempPngPath)) {
        fs.rmSync(tempPngPath, { force: true });
      }
      throw new PdfServiceError(
        'ERR_PDF_RENDER_FAILED',
        `pdftoppm failed for '${resolvedPdfPath}' page ${pageNumber}: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }

    const buffer = await fs.promises.readFile(pngPath);
    this.evictCacheIfNeeded(this.maxCacheBytes);

    return { pngPath, buffer };
  }

  getCacheStats(): PdfCacheStats {
    if (!fs.existsSync(this.cacheDir)) {
      return { fileCount: 0, totalBytes: 0 };
    }

    const entries = fs.readdirSync(this.cacheDir, { withFileTypes: true });
    let fileCount = 0;
    let totalBytes = 0;

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.png') || entry.name.startsWith('.tmp-')) {
        continue;
      }
      const fullPath = path.join(this.cacheDir, entry.name);
      try {
        const stat = fs.statSync(fullPath);
        fileCount += 1;
        totalBytes += stat.size;
      } catch {
        // Ignore file removed concurrently
      }
    }

    return { fileCount, totalBytes };
  }

  evictCacheIfNeeded(maxBytes: number = this.maxCacheBytes): CacheEvictionResult {
    if (!fs.existsSync(this.cacheDir)) {
      return { evictedCount: 0, remainingBytes: 0 };
    }

    const entries = fs.readdirSync(this.cacheDir, { withFileTypes: true });
    const files: Array<{ name: string; fullPath: string; size: number; mtimeMs: number }> = [];
    let totalBytes = 0;

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.png') || entry.name.startsWith('.tmp-')) {
        continue;
      }
      const fullPath = path.join(this.cacheDir, entry.name);
      try {
        const stat = fs.statSync(fullPath);
        files.push({
          name: entry.name,
          fullPath,
          size: stat.size,
          mtimeMs: stat.mtimeMs,
        });
        totalBytes += stat.size;
      } catch {
        // Ignore file removed concurrently
      }
    }

    if (totalBytes <= maxBytes) {
      return { evictedCount: 0, remainingBytes: totalBytes };
    }

    // Sort oldest mtimeMs first (ascending)
    files.sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name));

    let evictedCount = 0;
    for (const file of files) {
      if (totalBytes <= maxBytes) {
        break;
      }
      try {
        fs.unlinkSync(file.fullPath);
        totalBytes = Math.max(0, totalBytes - file.size);
        evictedCount += 1;
      } catch {
        // Ignore unlink race
      }
    }

    return {
      evictedCount,
      remainingBytes: totalBytes,
    };
  }
}
