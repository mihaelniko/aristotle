import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  CODE_LANGUAGES,
  CodeLanguageSchema,
  type CodeLanguage,
} from '@aristotle/shared';
import {
  DEFAULT_MEMORY_LIMIT_BYTES,
  JAVA_DEFAULT_MAX_HEAP_MB,
  JAVA_MIN_AS_LIMIT_BYTES,
  LANGUAGE_SPECS,
  resolveJavaEntrypoint,
  sanitizeFilename,
} from './languages.js';

export const DEFAULT_WALL_TIMEOUT_SEC = 5;
export const MIN_WALL_TIMEOUT_SEC = 1;
export const MAX_WALL_TIMEOUT_SEC = 15;
export const DEFAULT_CPU_LIMIT_SEC = 5;
export const DEFAULT_NPROC_LIMIT = 32;
export const DEFAULT_FSIZE_LIMIT_BYTES = 10_485_760; // 10 MiB
export const DEFAULT_MAX_OUTPUT_BYTES = 65_536; // 64 KiB per stream
export const SANDBOX_TMP_PREFIX = 'aristotle-sbx-';

const KILL_AFTER_SEC = 2;
const TMPFS_SIZE_BYTES = 33_554_432; // 32 MiB cap for ephemeral /tmp
const RO_BIND_CANDIDATES = [
  '/usr',
  '/lib',
  '/lib64',
  '/bin',
  '/etc/alternatives',
] as const;

export interface SandboxRunRequest {
  language: CodeLanguage;
  sourceCode: string;
  filename?: string;
  stdinText?: string;
  wallTimeoutSec?: number;
  memoryLimitBytes?: number;
  cpuLimitSec?: number;
  maxOutputBytes?: number;
}

export interface SandboxRunResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  timedOut: boolean;
  oomKilled: boolean;
  ranAt: string;
  compileError?: boolean;
  toolchainMissing?: boolean;
}

export interface BinaryCheckResult {
  available: boolean;
  path: string | null;
}

export interface LanguageToolchainStatus {
  available: boolean;
  missingBinaries: string[];
}

export interface ToolchainAvailability {
  sandboxReady: boolean;
  sandboxPrimitives: {
    bwrap: BinaryCheckResult;
    prlimit: BinaryCheckResult;
    timeout: BinaryCheckResult;
  };
  languages: Record<CodeLanguage, LanguageToolchainStatus>;
}

const OOM_PATTERNS: readonly RegExp[] = [
  /\bMemoryError\b/,
  /\bstd::bad_alloc\b/,
  /\bOutOfMemoryError\b/,
  /Cannot allocate memory/i,
  /out of memory/i,
  /Native memory allocation \(mmap\) failed/i,
  /Could not reserve enough space/i,
  /Failed to allocate|Allocation failed|Unable to allocate/i,
];

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

async function findExecutable(binaryName: string): Promise<string | null> {
  const pathDirs = [
    '/usr/bin',
    '/bin',
    ...(process.env.PATH ? process.env.PATH.split(path.delimiter) : []),
  ];
  const seen = new Set<string>();

  for (const dir of pathDirs) {
    if (!dir || seen.has(dir)) continue;
    seen.add(dir);
    const candidate = path.join(dir, binaryName);
    try {
      await fsPromises.access(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // Keep searching
    }
  }
  return null;
}

/**
 * Checks whether sandbox primitives (`bwrap`, `prlimit`, `timeout`) and
 * each supported language's compiler/interpreter binaries are installed.
 */
export async function checkLanguageToolchains(): Promise<ToolchainAvailability> {
  const [bwrapPath, prlimitPath, timeoutPath] = await Promise.all([
    findExecutable('bwrap'),
    findExecutable('prlimit'),
    findExecutable('timeout'),
  ]);

  const uniqueLangBinaries = new Set<string>();
  for (const lang of CODE_LANGUAGES) {
    for (const bin of LANGUAGE_SPECS[lang].requiredBinaries) {
      uniqueLangBinaries.add(bin);
    }
  }

  const binPathMap = new Map<string, string | null>();
  await Promise.all(
    Array.from(uniqueLangBinaries).map(async (bin) => {
      binPathMap.set(bin, await findExecutable(bin));
    }),
  );

  const languages = {} as Record<CodeLanguage, LanguageToolchainStatus>;
  for (const lang of CODE_LANGUAGES) {
    const missingBinaries = LANGUAGE_SPECS[lang].requiredBinaries.filter(
      (bin) => !binPathMap.get(bin),
    );
    languages[lang] = {
      available: missingBinaries.length === 0,
      missingBinaries,
    };
  }

  return {
    sandboxReady: Boolean(bwrapPath && prlimitPath && timeoutPath),
    sandboxPrimitives: {
      bwrap: { available: Boolean(bwrapPath), path: bwrapPath },
      prlimit: { available: Boolean(prlimitPath), path: prlimitPath },
      timeout: { available: Boolean(timeoutPath), path: timeoutPath },
    },
    languages,
  };
}

interface JailedStepOptions {
  timeoutPath: string;
  bwrapPath: string;
  prlimitPath: string;
  tmpWork: string;
  wallTimeoutSec: number;
  cpuLimitSec: number;
  asLimitBytes: number;
  maxOutputBytes: number;
  commandArgs: readonly string[];
  stdinText?: string;
}

interface JailedStepOutcome {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  oomKilled: boolean;
  durationMs: number;
}

function buildRoBindArgs(): string[] {
  const args: string[] = [];
  for (const dir of RO_BIND_CANDIDATES) {
    if (fs.existsSync(dir)) {
      args.push('--ro-bind', dir, dir);
    }
  }
  return args;
}

function detectOomKilled(
  exitCode: number | null,
  timedOut: boolean,
  stdout: string,
  stderr: string,
): boolean {
  if (timedOut || exitCode === 0) {
    return false;
  }
  // SIGKILL when not wall-timed-out indicates kernel OOM kill.
  if (exitCode === 137) {
    return true;
  }
  const combined = `${stderr}\n${stdout}`;
  for (const pattern of OOM_PATTERNS) {
    if (pattern.test(combined)) {
      return true;
    }
  }
  return false;
}

function executeJailedStep(opts: JailedStepOptions): Promise<JailedStepOutcome> {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const roBindArgs = buildRoBindArgs();

    const args: string[] = [
      `--kill-after=${KILL_AFTER_SEC}s`,
      `${opts.wallTimeoutSec}s`,
      opts.bwrapPath,
      ...roBindArgs,
      '--unshare-net',
      '--unshare-pid',
      '--unshare-ipc',
      '--unshare-uts',
      '--new-session',
      '--die-with-parent',
      '--proc',
      '/proc',
      '--dev',
      '/dev',
      '--size',
      String(TMPFS_SIZE_BYTES),
      '--tmpfs',
      '/tmp',
      '--bind',
      opts.tmpWork,
      '/work',
      '--chdir',
      '/work',
      '--clearenv',
      '--setenv',
      'PATH',
      '/usr/bin:/bin',
      '--setenv',
      'HOME',
      '/tmp',
      '--setenv',
      'TMPDIR',
      '/tmp',
      opts.prlimitPath,
      `--as=${opts.asLimitBytes}`,
      `--cpu=${opts.cpuLimitSec}`,
      `--nproc=${DEFAULT_NPROC_LIMIT}`,
      `--fsize=${DEFAULT_FSIZE_LIMIT_BYTES}`,
      '--',
      ...opts.commandArgs,
    ];

    const child = spawn(opts.timeoutPath, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let stdoutTruncated = false;
    let stderrTruncated = false;
    let settled = false;

    const appendCapped = (
      chunk: Buffer,
      chunks: Buffer[],
      currentBytes: number,
    ): { nextBytes: number; truncated: boolean } => {
      if (currentBytes >= opts.maxOutputBytes) {
        return { nextBytes: currentBytes, truncated: true };
      }
      const remaining = opts.maxOutputBytes - currentBytes;
      if (chunk.length > remaining) {
        chunks.push(chunk.subarray(0, remaining));
        return { nextBytes: opts.maxOutputBytes, truncated: true };
      }
      chunks.push(chunk);
      return { nextBytes: currentBytes + chunk.length, truncated: false };
    };

    child.stdout.on('data', (chunk: Buffer) => {
      const res = appendCapped(chunk, stdoutChunks, stdoutBytes);
      stdoutBytes = res.nextBytes;
      if (res.truncated) stdoutTruncated = true;
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const res = appendCapped(chunk, stderrChunks, stderrBytes);
      stderrBytes = res.nextBytes;
      if (res.truncated) stderrTruncated = true;
    });

    child.stdin.on('error', () => {
      // Ignore EPIPE when child exits before consuming all stdin.
    });

    if (opts.stdinText !== undefined && opts.stdinText.length > 0) {
      child.stdin.end(opts.stdinText, 'utf8');
    } else {
      child.stdin.end();
    }

    const finalize = (exitCode: number | null, spawnErr?: Error): void => {
      if (settled) return;
      settled = true;

      const durationMs = Date.now() - startedAt;
      let stdout = Buffer.concat(stdoutChunks).toString('utf8');
      let stderr = Buffer.concat(stderrChunks).toString('utf8');

      if (stdoutTruncated) {
        stdout += `\n... [stdout truncated at ${opts.maxOutputBytes} bytes]`;
      }
      if (stderrTruncated) {
        stderr += `\n... [stderr truncated at ${opts.maxOutputBytes} bytes]`;
      }
      if (spawnErr) {
        stderr = stderr
          ? `${stderr}\n${spawnErr.message}`
          : spawnErr.message;
      }

      // GNU `timeout` returns 124 on wall timeout, or 137 after `--kill-after` SIGKILL.
      // `prlimit --cpu` sends SIGXCPU (exit code 152 = 128 + 24).
      const wallMs = opts.wallTimeoutSec * 1000;
      const timedOut =
        exitCode === 124 ||
        exitCode === 152 ||
        (exitCode === 137 && durationMs >= wallMs - 250);

      const oomKilled = detectOomKilled(exitCode, timedOut, stdout, stderr);

      resolve({
        stdout,
        stderr,
        exitCode,
        timedOut,
        oomKilled,
        durationMs,
      });
    };

    child.on('error', (err) => {
      finalize(null, err);
    });

    child.on('close', (code, signal) => {
      const effectiveCode =
        code !== null ? code : signal === 'SIGKILL' ? 137 : null;
      finalize(effectiveCode);
    });
  });
}

function buildJvmFlags(maxHeapMb: number, prefix = ''): string[] {
  return [
    `${prefix}-Xmx${maxHeapMb}m`,
    `${prefix}-XX:ActiveProcessorCount=1`,
    `${prefix}-XX:CICompilerCount=2`,
    `${prefix}-XX:CompressedClassSpaceSize=32m`,
    `${prefix}-XX:ReservedCodeCacheSize=32m`,
    `${prefix}-XX:+UseSerialGC`,
  ];
}

/**
 * Executes untrusted code inside an ephemeral `bwrap` + `prlimit` + `timeout` jail.
 * Always cleans up its ephemeral `/work` temp directory in `finally`.
 */
export async function runInSandbox(req: SandboxRunRequest): Promise<SandboxRunResult> {
  const language = CodeLanguageSchema.parse(req.language);
  const ranAt = new Date().toISOString();
  const overallStart = Date.now();

  const wallTimeoutSec = clampInt(
    req.wallTimeoutSec,
    DEFAULT_WALL_TIMEOUT_SEC,
    MIN_WALL_TIMEOUT_SEC,
    MAX_WALL_TIMEOUT_SEC,
  );
  const cpuLimitSec = clampInt(req.cpuLimitSec, DEFAULT_CPU_LIMIT_SEC, 1, 30);
  const requestedMemoryBytes = clampInt(
    req.memoryLimitBytes,
    DEFAULT_MEMORY_LIMIT_BYTES,
    16 * 1024 * 1024,
    2 * 1024 * 1024 * 1024,
  );
  const maxOutputBytes = clampInt(
    req.maxOutputBytes,
    DEFAULT_MAX_OUTPUT_BYTES,
    1024,
    1024 * 1024,
  );

  const availability = await checkLanguageToolchains();
  const missingPrimitives: string[] = [];
  if (!availability.sandboxPrimitives.bwrap.path) missingPrimitives.push('bwrap');
  if (!availability.sandboxPrimitives.prlimit.path) missingPrimitives.push('prlimit');
  if (!availability.sandboxPrimitives.timeout.path) missingPrimitives.push('timeout');

  const langStatus = availability.languages[language];
  if (missingPrimitives.length > 0 || !langStatus.available) {
    const allMissing = [...missingPrimitives, ...langStatus.missingBinaries];
    return {
      stdout: '',
      stderr: `Required sandbox toolchain binaries unavailable: ${allMissing.join(', ')}`,
      exitCode: null,
      durationMs: Date.now() - overallStart,
      timedOut: false,
      oomKilled: false,
      ranAt,
      toolchainMissing: true,
    };
  }

  const bwrapPath = availability.sandboxPrimitives.bwrap.path!;
  const prlimitPath = availability.sandboxPrimitives.prlimit.path!;
  const timeoutPath = availability.sandboxPrimitives.timeout.path!;

  const tmpWork = fs.mkdtempSync(path.join(os.tmpdir(), SANDBOX_TMP_PREFIX));

  try {
    const writeSourceFile = (safeFilename: string, contents: string): string => {
      const hostPath = path.resolve(tmpWork, safeFilename);
      const normalizedRoot = tmpWork.endsWith(path.sep) ? tmpWork : `${tmpWork}${path.sep}`;
      if (!hostPath.startsWith(normalizedRoot)) {
        throw new Error(`Refused to write outside sandbox directory: ${safeFilename}`);
      }
      fs.writeFileSync(hostPath, contents, { encoding: 'utf8', mode: 0o600 });
      return `/work/${safeFilename}`;
    };

    if (language === 'python') {
      const safeName = sanitizeFilename('python', req.filename);
      const guestFile = writeSourceFile(safeName, req.sourceCode);
      const outcome = await executeJailedStep({
        timeoutPath,
        bwrapPath,
        prlimitPath,
        tmpWork,
        wallTimeoutSec,
        cpuLimitSec,
        asLimitBytes: requestedMemoryBytes,
        maxOutputBytes,
        commandArgs: ['python3', '-I', '-B', guestFile],
        stdinText: req.stdinText,
      });
      return {
        ...outcome,
        durationMs: Date.now() - overallStart,
        ranAt,
      };
    }

    if (language === 'sql') {
      const safeName = sanitizeFilename('sql', req.filename);
      writeSourceFile(safeName, req.sourceCode);
      const sqlInput = req.sourceCode.endsWith('\n')
        ? req.sourceCode
        : `${req.sourceCode}\n`;
      const outcome = await executeJailedStep({
        timeoutPath,
        bwrapPath,
        prlimitPath,
        tmpWork,
        wallTimeoutSec,
        cpuLimitSec,
        asLimitBytes: requestedMemoryBytes,
        maxOutputBytes,
        commandArgs: [
          'sqlite3',
          '-safe',
          '-bail',
          '-init',
          '/dev/null',
          '-batch',
          '-header',
          '-column',
          ':memory:',
        ],
        stdinText: sqlInput,
      });
      return {
        ...outcome,
        durationMs: Date.now() - overallStart,
        ranAt,
      };
    }

    if (language === 'c' || language === 'cpp') {
      const safeName = sanitizeFilename(language, req.filename);
      const guestFile = writeSourceFile(safeName, req.sourceCode);
      const compileArgs =
        language === 'c'
          ? ['gcc', '-O0', '-Wall', '-o', '/work/a.out', guestFile, '-lm']
          : ['g++', '-O0', '-std=c++20', '-Wall', '-o', '/work/a.out', guestFile];

      const compileOutcome = await executeJailedStep({
        timeoutPath,
        bwrapPath,
        prlimitPath,
        tmpWork,
        wallTimeoutSec,
        cpuLimitSec,
        asLimitBytes: requestedMemoryBytes,
        maxOutputBytes,
        commandArgs: compileArgs,
      });

      if (compileOutcome.exitCode !== 0 || compileOutcome.timedOut || compileOutcome.oomKilled) {
        return {
          ...compileOutcome,
          durationMs: Date.now() - overallStart,
          ranAt,
          compileError: true,
        };
      }

      const elapsedSec = Math.floor((Date.now() - overallStart) / 1000);
      const remainingWallSec = Math.max(1, wallTimeoutSec - elapsedSec);
      const runOutcome = await executeJailedStep({
        timeoutPath,
        bwrapPath,
        prlimitPath,
        tmpWork,
        wallTimeoutSec: remainingWallSec,
        cpuLimitSec,
        asLimitBytes: requestedMemoryBytes,
        maxOutputBytes,
        commandArgs: ['/work/a.out'],
        stdinText: req.stdinText,
      });

      return {
        ...runOutcome,
        durationMs: Date.now() - overallStart,
        ranAt,
        compileError: false,
      };
    }

    // Java (OpenJDK 25): enforce bounded heap (-Xmx128m) while allowing sufficient
    // virtual address space (1.5 GiB) for JVM code cache, metaspace, and thread stacks.
    const entrypoint = resolveJavaEntrypoint(req.sourceCode, req.filename);
    const guestFile = writeSourceFile(entrypoint.filename, req.sourceCode);
    const javaAsBytes = Math.max(requestedMemoryBytes, JAVA_MIN_AS_LIMIT_BYTES);
    const javaHeapMb = Math.max(
      16,
      Math.min(
        JAVA_DEFAULT_MAX_HEAP_MB,
        Math.floor(requestedMemoryBytes / (2 * 1024 * 1024)),
      ),
    );

    const compileOutcome = await executeJailedStep({
      timeoutPath,
      bwrapPath,
      prlimitPath,
      tmpWork,
      wallTimeoutSec,
      cpuLimitSec,
      asLimitBytes: javaAsBytes,
      maxOutputBytes,
      commandArgs: [
        'javac',
        ...buildJvmFlags(javaHeapMb, '-J'),
        '-d',
        '/work',
        guestFile,
      ],
    });

    if (compileOutcome.exitCode !== 0 || compileOutcome.timedOut || compileOutcome.oomKilled) {
      return {
        ...compileOutcome,
        durationMs: Date.now() - overallStart,
        ranAt,
        compileError: true,
      };
    }

    const elapsedSec = Math.floor((Date.now() - overallStart) / 1000);
    const remainingWallSec = Math.max(1, wallTimeoutSec - elapsedSec);
    const runOutcome = await executeJailedStep({
      timeoutPath,
      bwrapPath,
      prlimitPath,
      tmpWork,
      wallTimeoutSec: remainingWallSec,
      cpuLimitSec,
      asLimitBytes: javaAsBytes,
      maxOutputBytes,
      commandArgs: [
        'java',
        ...buildJvmFlags(javaHeapMb),
        '-cp',
        '/work',
        entrypoint.qualifiedClassName,
      ],
      stdinText: req.stdinText,
    });

    return {
      ...runOutcome,
      durationMs: Date.now() - overallStart,
      ranAt,
      compileError: false,
    };
  } finally {
    fs.rmSync(tmpWork, { recursive: true, force: true });
  }
}
