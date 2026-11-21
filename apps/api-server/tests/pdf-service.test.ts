import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { PdfService } from '../src/services/pdf-service.js';
import { VaultService, MAX_VAULT_FILE_BYTES } from '../src/services/vault-service.js';
import { writeMinimalTwoPagePdf } from './pdf-fixture.js';

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('PdfService (Poppler indexing, PNG rendering, crop, and LRU cache)', () => {
  it('indexes 2 pages, renders full and cropped PNGs via pdftoppm, and evicts oldest cache files', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-pdf-'));
    tmpDirs.push(dir);
    const pdfPath = path.join(dir, 'lecture1.pdf');
    writeMinimalTwoPagePdf(pdfPath, ['Page One Intro', 'Page Two Induction']);

    const svc = new PdfService(path.join(dir, 'cache'));
    const indexed = await svc.indexPdf(pdfPath);
    expect(indexed.pageCount).toBe(2);
    expect(indexed.pages[0].pageNumber).toBe(1);
    expect(indexed.pages[0].heading).toBe('Page One Intro');
    expect(indexed.pages[1].pageNumber).toBe(2);
    expect(indexed.pages[1].extractedText).toContain('Induction');

    const full = await svc.renderPagePng({ assetId: 'a1', pdfAbsPath: pdfPath, pageNumber: 1, dpi: 150 });
    expect(full.buffer.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    const cropped = await svc.renderPagePng({
      assetId: 'a1', pdfAbsPath: pdfPath, pageNumber: 1, dpi: 150, crop: { x: 10, y: 10, w: 200, h: 120 },
    });
    expect(cropped.buffer.length).toBeLessThan(full.buffer.length);

    svc.evictCacheIfNeeded(100);
    expect(fs.readdirSync(path.join(dir, 'cache')).length).toBeLessThan(2);
  });

  it('serves cached PNG on hit, updates mtime for true LRU ordering, and reports cache stats', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-pdf-lru-'));
    tmpDirs.push(dir);
    const pdfPath = path.join(dir, 'lecture2.pdf');
    writeMinimalTwoPagePdf(pdfPath, ['Alpha Slide', 'Beta Slide']);

    const cacheDir = path.join(dir, 'cache');
    const svc = new PdfService(cacheDir);
    expect(await svc.checkPopplerAvailable()).toBe(true);

    const p1 = await svc.renderPagePng({ assetId: 'asset-lru', pdfAbsPath: pdfPath, pageNumber: 1, dpi: 100 });
    // Backdate page 1 mtime by 20 seconds so it starts older than page 2
    const oldTime = new Date(Date.now() - 20_000);
    fs.utimesSync(p1.pngPath, oldTime, oldTime);

    const p2 = await svc.renderPagePng({ assetId: 'asset-lru', pdfAbsPath: pdfPath, pageNumber: 2, dpi: 100 });
    const midTime = new Date(Date.now() - 10_000);
    fs.utimesSync(p2.pngPath, midTime, midTime);

    // Hit page 1 from cache -> refreshes p1's mtime to now, making p2 the oldest entry
    const p1Hit = await svc.renderPagePng({ assetId: 'asset-lru', pdfAbsPath: pdfPath, pageNumber: 1, dpi: 100 });
    expect(p1Hit.pngPath).toBe(p1.pngPath);
    expect(p1Hit.buffer.equals(p1.buffer)).toBe(true);

    const p1StatAfterHit = fs.statSync(p1.pngPath);
    const p2Stat = fs.statSync(p2.pngPath);
    expect(p1StatAfterHit.mtimeMs).toBeGreaterThan(p2Stat.mtimeMs);

    const statsBefore = svc.getCacheStats();
    expect(statsBefore.fileCount).toBe(2);
    expect(statsBefore.totalBytes).toBe(p1.buffer.length + p2.buffer.length);

    // Evict down to single-file budget (p1.buffer.length): p2 (older) must be evicted and p1 retained
    const evictResult = svc.evictCacheIfNeeded(p1.buffer.length);
    expect(evictResult.evictedCount).toBe(1);
    expect(fs.existsSync(p1.pngPath)).toBe(true);
    expect(fs.existsSync(p2.pngPath)).toBe(false);
  });

  it('rejects invalid pageNumber, dpi, and crop parameters cleanly', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-pdf-guard-'));
    tmpDirs.push(dir);
    const pdfPath = path.join(dir, 'guard.pdf');
    writeMinimalTwoPagePdf(pdfPath, ['One', 'Two']);

    const svc = new PdfService(path.join(dir, 'cache'));

    await expect(
      svc.renderPagePng({ assetId: 'a1', pdfAbsPath: pdfPath, pageNumber: 0 })
    ).rejects.toThrow(/pageNumber/i);

    await expect(
      svc.renderPagePng({ assetId: 'a1', pdfAbsPath: pdfPath, pageNumber: 1, dpi: 30 })
    ).rejects.toThrow(/dpi/i);

    await expect(
      svc.renderPagePng({
        assetId: 'a1',
        pdfAbsPath: pdfPath,
        pageNumber: 1,
        crop: { x: -5, y: 0, w: 100, h: 100 },
      })
    ).rejects.toThrow(/crop/i);

    await expect(
      svc.renderPagePng({
        assetId: 'a1',
        pdfAbsPath: pdfPath,
        pageNumber: 1,
        crop: { x: 0, y: 0, w: 0, h: 100 },
      })
    ).rejects.toThrow(/crop/i);
  });
});

describe('VaultService (SHA-256 storage, 100 MiB size cap, ZIP extraction & zip-slip protection)', () => {
  it('stores uploaded file inside <dataRoot>/vault/<year>/<quartile>/<courseCode> with SHA-256 and resolves vault paths safely', async () => {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-vault-'));
    tmpDirs.push(dataRoot);

    const vault = new VaultService(dataRoot);
    const payload = Buffer.from('Discrete Mathematics Lecture 1 Content', 'utf8');
    const expectedSha = crypto.createHash('sha256').update(payload).digest('hex');

    const stored = await vault.storeUpload({
      year: '2025-2026',
      quartile: 'Q1',
      courseCode: '2IT90',
      originalFilename: 'Lecture 01 - Logic & Proofs.pdf',
      data: payload,
      mimeType: 'application/pdf',
    });

    expect(stored.sha256).toBe(expectedSha);
    expect(stored.byteSize).toBe(payload.byteLength);
    expect(stored.vaultRelPath).toMatch(/^vault\/2025-2026\/Q1\/2IT90\/[0-9a-f-]+-Lecture_01_-_Logic_&_Proofs\.pdf$/i);
    expect(fs.readFileSync(stored.absPath).equals(payload)).toBe(true);
    expect(vault.resolveVaultPath(stored.vaultRelPath)).toBe(stored.absPath);

    expect(() => vault.resolveVaultPath('../escape.txt')).toThrow(/ERR_INVALID_PATH|ERR_ZIP_SLIP/);
    expect(() => vault.resolveVaultPath('vault/../../escape.txt')).toThrow(/ERR_INVALID_PATH|ERR_ZIP_SLIP/);
  });

  it('rejects files larger than 100 MiB with ERR_FILE_TOO_LARGE', async () => {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-vault-size-'));
    tmpDirs.push(dataRoot);

    const vault = new VaultService(dataRoot);
    const oversized = Buffer.alloc(MAX_VAULT_FILE_BYTES + 1, 0x41);

    await expect(
      vault.storeUpload({
        year: '2025-2026',
        quartile: 'Q1',
        courseCode: '2IT90',
        originalFilename: 'huge.bin',
        data: oversized,
      })
    ).rejects.toThrow(/ERR_FILE_TOO_LARGE/);
  });

  it('extracts valid ZIP archives and skips __MACOSX metadata and directory entries', async () => {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-vault-zip-'));
    tmpDirs.push(dataRoot);

    const vault = new VaultService(dataRoot);
    const zipped = zipSync({
      '__MACOSX/._slides.pdf': new Uint8Array([1, 2, 3]),
      'week1/': new Uint8Array(0),
      'week1/notes.txt': Buffer.from('Induction base case and step', 'utf8'),
      'week1/starter.py': Buffer.from('def solve(n):\n    return n + 1\n', 'utf8'),
    });

    const storedFiles = await vault.extractAndStoreZip({
      year: '2025-2026',
      quartile: 'Q2',
      courseCode: '2IL50',
      zipData: Buffer.from(zipped),
    });

    expect(storedFiles).toHaveLength(2);
    const filenames = storedFiles.map((f) => f.originalFilename).sort();
    expect(filenames).toEqual(['notes.txt', 'starter.py']);
    for (const file of storedFiles) {
      expect(fs.existsSync(file.absPath)).toBe(true);
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('rejects zip-slip entries like ../evil.txt with ERR_ZIP_SLIP before writing any files', async () => {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-vault-zipslip-'));
    tmpDirs.push(dataRoot);

    const vault = new VaultService(dataRoot);
    const maliciousZip = zipSync({
      'legit.txt': Buffer.from('ok', 'utf8'),
      '../evil.txt': Buffer.from('pwned', 'utf8'),
    });

    await expect(
       vault.extractAndStoreZip({
        year: '2025-2026',
        quartile: 'Q1',
        courseCode: '2IT90',
        zipData: Buffer.from(maliciousZip),
      })
    ).rejects.toThrow(/ERR_ZIP_SLIP/);

    expect(fs.existsSync(path.join(dataRoot, 'evil.txt'))).toBe(false);

    await expect(
      vault.storeUpload({
        year: '2025-2026',
        quartile: 'Q1',
        courseCode: '2IT90',
        originalFilename: '../evil.txt',
        data: Buffer.from('pwned', 'utf8'),
      })
    ).rejects.toThrow(/ERR_ZIP_SLIP/);

    const bombZip = zipSync({
      'a.txt': Buffer.from('123456', 'utf8'),
      'b.txt': Buffer.from('123456', 'utf8'),
      'c.txt': Buffer.from('123456', 'utf8'),
    });
    await expect(
      vault.extractAndStoreZip({
        year: '2025-2026',
        quartile: 'Q1',
        courseCode: '2IT90',
        zipData: Buffer.from(bombZip),
        maxEntries: 2,
      })
    ).rejects.toThrow(/ERR_ZIP_BOMB/);
  });

  it('aborts streaming ZIP extraction with ERR_ZIP_BOMB when actual inflated bytes exceed cap despite spoofed header originalSize', async () => {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-vault-zipbomb-'));
    tmpDirs.push(dataRoot);

    // 256 KiB of zeros compresses down to ~300 bytes with DEFLATE
    const hugePayload = Buffer.alloc(256 * 1024, 0x00);
    const rawZip = Buffer.from(zipSync({ 'bomb.txt': hugePayload }, { level: 9 }));

    // Spoof uncompressed size (originalSize) in local file header (offset 22) and central directory header (PK\x01\x02 + 24) to 10 bytes
    expect(rawZip.readUInt32LE(0)).toBe(0x04034b50);
    rawZip.writeUInt32LE(10, 22);
    const cdOffset = rawZip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    expect(cdOffset).toBeGreaterThan(0);
    rawZip.writeUInt32LE(10, cdOffset + 24);

    const vault = new VaultService({ dataRoot, maxFileBytes: 64 * 1024 });
    await expect(
      vault.extractAndStoreZip({
        year: '2025-2026',
        quartile: 'Q1',
        courseCode: '2IT90',
        zipData: rawZip,
      })
    ).rejects.toThrow(/ERR_ZIP_BOMB/);

    // Verify no files were written to vault
    expect(fs.existsSync(path.join(dataRoot, 'vault'))).toBe(false);
  });
});
