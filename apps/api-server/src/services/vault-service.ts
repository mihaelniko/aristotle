import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Unzip, UnzipInflate, UnzipPassThrough } from 'fflate';

export const MAX_VAULT_FILE_BYTES = 100 * 1024 * 1024; // 100 MiB
export const MAX_ZIP_ENTRY_COUNT = 200;

export type VaultErrorCode =
  | 'ERR_FILE_TOO_LARGE'
  | 'ERR_ZIP_SLIP'
  | 'ERR_ZIP_BOMB'
  | 'ERR_INVALID_PATH'
  | 'ERR_INVALID_ZIP'
  | 'ERR_INVALID_INPUT';

export class VaultServiceError extends Error {
  readonly code: VaultErrorCode;

  constructor(code: VaultErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'VaultServiceError';
    this.code = code;
  }
}

export interface StoredFileMeta {
  originalFilename: string;
  storedFilename: string;
  vaultRelPath: string;
  absPath: string;
  byteSize: number;
  sha256: string;
  mimeType: string;
}

export interface StoreUploadParams {
  year?: string;
  academicYear?: string;
  quartile?: string | number;
  courseCode?: string;
  courseId?: string;
  originalFilename?: string;
  filename?: string;
  data?: Buffer | Uint8Array | string;
  buffer?: Buffer | Uint8Array;
  mimeType?: string;
}

export interface ExtractAndStoreZipParams {
  year?: string;
  academicYear?: string;
  quartile?: string | number;
  courseCode?: string;
  courseId?: string;
  zipData?: Buffer | Uint8Array;
  data?: Buffer | Uint8Array;
  buffer?: Buffer | Uint8Array;
  maxEntries?: number;
  maxTotalBytes?: number;
}

export interface VaultServiceOptions {
  dataRoot: string;
  maxFileBytes?: number;
  maxZipEntries?: number;
}

const MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
  '.csv': 'text/csv',
  '.py': 'text/x-python',
  '.java': 'text/x-java-source',
  '.c': 'text/x-c',
  '.cpp': 'text/x-c++',
  '.h': 'text/x-c',
  '.sql': 'application/sql',
  '.ts': 'text/typescript',
  '.js': 'text/javascript',
  '.zip': 'application/zip',
};

function inferMimeType(filename: string): string {
  const ext = path.posix.extname(filename).toLowerCase();
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

function assertSafeRelativeEntryPath(rawPath: string): void {
  if (!rawPath || typeof rawPath !== 'string') {
    throw new VaultServiceError('ERR_INVALID_INPUT', 'Filename or entry path must be a non-empty string.');
  }
  if (rawPath.includes('\0')) {
    throw new VaultServiceError('ERR_ZIP_SLIP', 'Null byte in path is not allowed.');
  }
  if (rawPath.startsWith('/') || rawPath.startsWith('\\') || /^[a-zA-Z]:/.test(rawPath)) {
    throw new VaultServiceError(
      'ERR_ZIP_SLIP',
      `Absolute or drive-prefixed path '${rawPath}' is not allowed.`
    );
  }

  const segments = rawPath.split(/[\\/]+/);
  if (segments.includes('..')) {
    throw new VaultServiceError(
      'ERR_ZIP_SLIP',
      `Path traversal segment '..' detected in '${rawPath}'.`
    );
  }

  const normalized = path.posix.normalize(rawPath.replace(/\\/g, '/'));
  if (normalized === '..' || normalized.startsWith('../') || normalized.startsWith('/')) {
    throw new VaultServiceError(
      'ERR_ZIP_SLIP',
      `Normalized path '${normalized}' escapes vault root.`
    );
  }
}

function sanitizeSegment(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/\0/g, '')
    .replace(/[\\/]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9._\-&()+]/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 120);

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return fallback;
  }
  return cleaned;
}

function isMacOsMetadataEntry(entryName: string): boolean {
  const normalized = entryName.replace(/\\/g, '/');
  const segments = normalized.split('/').filter(Boolean);
  if (segments.includes('__MACOSX')) {
    return true;
  }
  const base = segments[segments.length - 1] ?? '';
  return base === '.DS_Store' || base.startsWith('._');
}

export class VaultService {
  readonly dataRoot: string;
  readonly vaultRoot: string;
  readonly maxFileBytes: number;
  readonly maxZipEntries: number;

  constructor(dataRootOrOpts: string | VaultServiceOptions) {
    if (typeof dataRootOrOpts === 'string') {
      this.dataRoot = path.resolve(dataRootOrOpts);
      this.maxFileBytes = MAX_VAULT_FILE_BYTES;
      this.maxZipEntries = MAX_ZIP_ENTRY_COUNT;
    } else {
      this.dataRoot = path.resolve(dataRootOrOpts.dataRoot);
      this.maxFileBytes = dataRootOrOpts.maxFileBytes ?? MAX_VAULT_FILE_BYTES;
      this.maxZipEntries = dataRootOrOpts.maxZipEntries ?? MAX_ZIP_ENTRY_COUNT;
    }
    this.vaultRoot = path.join(this.dataRoot, 'vault');
  }

  private assertInsideVault(candidateAbsPath: string): string {
    const resolved = path.resolve(candidateAbsPath);
    if (resolved === this.vaultRoot || !resolved.startsWith(`${this.vaultRoot}${path.sep}`)) {
      throw new VaultServiceError(
        'ERR_INVALID_PATH',
        `Resolved path '${resolved}' escapes vault root '${this.vaultRoot}'.`
      );
    }
    return resolved;
  }

  resolveVaultPath(vaultRelPath: string): string {
    if (!vaultRelPath || typeof vaultRelPath !== 'string') {
      throw new VaultServiceError('ERR_INVALID_PATH', 'vaultRelPath must be a non-empty string.');
    }
    if (
      vaultRelPath.includes('\0') ||
      vaultRelPath.startsWith('/') ||
      vaultRelPath.startsWith('\\') ||
      /^[a-zA-Z]:/.test(vaultRelPath)
    ) {
      throw new VaultServiceError(
        'ERR_INVALID_PATH',
        `vaultRelPath '${vaultRelPath}' must be a relative path.`
      );
    }

    const segments = vaultRelPath.split(/[\\/]+/);
    if (segments.includes('..')) {
      throw new VaultServiceError(
        'ERR_INVALID_PATH',
        `Path traversal segment '..' detected in vaultRelPath '${vaultRelPath}'.`
      );
    }

    const normalized = vaultRelPath.replace(/\\/g, '/');
    const candidate = normalized.startsWith('vault/')
      ? path.resolve(this.dataRoot, normalized)
      : path.resolve(this.vaultRoot, normalized);

    return this.assertInsideVault(candidate);
  }

  async storeUpload(params: StoreUploadParams): Promise<StoredFileMeta> {
    const rawFilename = params.originalFilename ?? params.filename ?? '';
    assertSafeRelativeEntryPath(rawFilename);

    const rawData = params.data ?? params.buffer;
    if (rawData === undefined || rawData === null) {
      throw new VaultServiceError('ERR_INVALID_INPUT', 'Missing file data buffer.');
    }

    const buffer =
      typeof rawData === 'string'
        ? Buffer.from(rawData, 'utf8')
        : Buffer.isBuffer(rawData)
          ? rawData
          : Buffer.from(rawData);

    if (buffer.byteLength > this.maxFileBytes) {
      throw new VaultServiceError(
        'ERR_FILE_TOO_LARGE',
        `File '${rawFilename}' (${buffer.byteLength} bytes) exceeds maximum limit of ${this.maxFileBytes} bytes (100 MiB).`
      );
    }

    const rawYear = params.year ?? params.academicYear ?? 'default-year';
    const rawQuartile =
      typeof params.quartile === 'number'
        ? `Q${params.quartile}`
        : (params.quartile ?? 'default-quartile');
    const rawCourse = params.courseCode ?? params.courseId ?? 'general';

    const safeYear = sanitizeSegment(rawYear, 'default-year');
    const safeQuartile = sanitizeSegment(String(rawQuartile), 'default-quartile');
    const safeCourseCode = sanitizeSegment(rawCourse, 'general');

    const baseOriginalName = path.posix.basename(rawFilename.replace(/\\/g, '/'));
    const safeFilename = sanitizeSegment(baseOriginalName, 'upload.bin');
    const storedFilename = `${crypto.randomUUID()}-${safeFilename}`;

    const targetDir = path.join(this.vaultRoot, safeYear, safeQuartile, safeCourseCode);
    const absPath = this.assertInsideVault(path.join(targetDir, storedFilename));

    await fs.promises.mkdir(targetDir, { recursive: true });
    await fs.promises.writeFile(absPath, buffer);

    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const vaultRelPath = path.relative(this.dataRoot, absPath).split(path.sep).join('/');
    const mimeType = params.mimeType ?? inferMimeType(baseOriginalName);

    return {
      originalFilename: baseOriginalName,
      storedFilename,
      vaultRelPath,
      absPath,
      byteSize: buffer.byteLength,
      sha256,
      mimeType,
    };
  }

  async extractAndStoreZip(params: ExtractAndStoreZipParams): Promise<StoredFileMeta[]> {
    const rawZip = params.zipData ?? params.data ?? params.buffer;
    if (!rawZip) {
      throw new VaultServiceError('ERR_INVALID_INPUT', 'Missing ZIP archive data.');
    }

    if (rawZip.byteLength > this.maxFileBytes) {
      throw new VaultServiceError(
        'ERR_FILE_TOO_LARGE',
        `ZIP archive (${rawZip.byteLength} bytes) exceeds maximum limit of ${this.maxFileBytes} bytes.`
      );
    }

    const maxEntries = params.maxEntries ?? this.maxZipEntries;
    const maxTotalBytes = params.maxTotalBytes ?? this.maxFileBytes;

    const u8 =
      rawZip instanceof Uint8Array && !Buffer.isBuffer(rawZip)
        ? rawZip
        : new Uint8Array(rawZip.buffer, rawZip.byteOffset, rawZip.byteLength);

    // Basic ZIP signature check (local file header PK\x03\x04 or empty archive EOCD PK\x05\x06)
    if (
      u8.byteLength < 4 ||
      u8[0] !== 0x50 ||
      u8[1] !== 0x4b ||
      !((u8[2] === 0x03 && u8[3] === 0x04) || (u8[2] === 0x05 && u8[3] === 0x06))
    ) {
      throw new VaultServiceError('ERR_INVALID_ZIP', 'Input is not a valid ZIP archive.');
    }

    const entriesToStore: Array<{ originalFilename: string; bytes: Buffer }> = [];
    let candidateCount = 0;
    let actualTotalBytes = 0;
    let activeEntries = 0;
    let fatalError: VaultServiceError | null = null;

    const fail = (err: VaultServiceError): never => {
      if (!fatalError) {
        fatalError = err;
      }
      throw fatalError;
    };

    const unzipper = new Unzip((file) => {
      if (fatalError) {
        return;
      }

      try {
        assertSafeRelativeEntryPath(file.name);
      } catch (err) {
        fail(
          err instanceof VaultServiceError
            ? err
            : new VaultServiceError('ERR_ZIP_SLIP', String(err))
        );
      }

      if (file.name.endsWith('/') || file.name.endsWith('\\')) {
        return;
      }
      if (isMacOsMetadataEntry(file.name)) {
        return;
      }

      const baseName = path.posix.basename(file.name.replace(/\\/g, '/'));
      if (!baseName || baseName === '.' || baseName === '..') {
        fail(new VaultServiceError('ERR_ZIP_SLIP', `Invalid basename in ZIP entry '${file.name}'.`));
      }

      candidateCount += 1;
      if (candidateCount > maxEntries) {
        fail(
          new VaultServiceError(
            'ERR_ZIP_BOMB',
            `ZIP archive contains more than the maximum allowed ${maxEntries} files.`
          )
        );
      }

      if (typeof file.originalSize === 'number' && file.originalSize > this.maxFileBytes) {
        fail(
          new VaultServiceError(
            'ERR_ZIP_BOMB',
            `ZIP entry '${file.name}' declares ${file.originalSize} bytes, exceeding maximum limit of ${this.maxFileBytes} bytes.`
          )
        );
      }

      activeEntries += 1;
      let entryActualBytes = 0;
      const chunks: Buffer[] = [];

      file.ondata = (err, chunk, final) => {
        if (fatalError) {
          return;
        }
        if (err) {
          chunks.length = 0;
          file.terminate();
          fail(
            new VaultServiceError(
              'ERR_INVALID_ZIP',
              `Failed to decompress ZIP entry '${file.name}': ${err.message}`
            )
          );
        }

        if (chunk && chunk.byteLength > 0) {
          entryActualBytes += chunk.byteLength;
          actualTotalBytes += chunk.byteLength;

          if (entryActualBytes > this.maxFileBytes) {
            chunks.length = 0;
            file.terminate();
            fail(
              new VaultServiceError(
                'ERR_ZIP_BOMB',
                `Decompressed ZIP entry '${file.name}' exceeded maximum limit of ${this.maxFileBytes} bytes.`
              )
            );
          }

          if (actualTotalBytes > maxTotalBytes) {
            chunks.length = 0;
            file.terminate();
            fail(
              new VaultServiceError(
                'ERR_ZIP_BOMB',
                `Total decompressed ZIP size exceeded maximum limit of ${maxTotalBytes} bytes.`
              )
            );
          }

          // Copy inflated slice because streaming inflate may reuse internal buffers
          chunks.push(Buffer.from(chunk));
        }

        if (final) {
          activeEntries -= 1;
          entriesToStore.push({
            originalFilename: baseName,
            bytes: Buffer.concat(chunks),
          });
          chunks.length = 0;
        }
      };

      file.start();
    });

    unzipper.register(UnzipPassThrough);
    unzipper.register(UnzipInflate);

    const CHUNK_SIZE = 64 * 1024;
    try {
      for (let offset = 0; offset < u8.byteLength; offset += CHUNK_SIZE) {
        if (fatalError) {
          break;
        }
        const end = Math.min(u8.byteLength, offset + CHUNK_SIZE);
        const isFinal = end >= u8.byteLength;
        unzipper.push(u8.subarray(offset, end), isFinal);
      }
      if (u8.byteLength === 0) {
        unzipper.push(u8, true);
      }
    } catch (err) {
      if (fatalError) {
        throw fatalError;
      }
      if (err instanceof VaultServiceError) {
        throw err;
      }
      throw new VaultServiceError(
        'ERR_INVALID_ZIP',
        `Failed to parse ZIP archive: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    if (fatalError) {
      throw fatalError;
    }

    if (activeEntries > 0) {
      throw new VaultServiceError('ERR_INVALID_ZIP', 'Truncated or incomplete ZIP archive.');
    }

    const storedFiles: StoredFileMeta[] = [];
    for (const item of entriesToStore) {
      const meta = await this.storeUpload({
        year: params.year ?? params.academicYear,
        quartile: params.quartile,
        courseCode: params.courseCode ?? params.courseId,
        originalFilename: item.originalFilename,
        data: item.bytes,
      });
      storedFiles.push(meta);
    }

    return storedFiles;
  }
}
