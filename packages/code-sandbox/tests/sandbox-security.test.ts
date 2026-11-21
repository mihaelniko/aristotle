import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CODE_LANGUAGES } from '@aristotle/shared';
import {
  LANGUAGE_SPECS,
  checkLanguageToolchains,
  getStarterTemplate,
  runInSandbox,
  sanitizeFilename,
} from '../src/index.js';

function listSandboxTempDirs(): string[] {
  return fs
    .readdirSync(os.tmpdir())
    .filter((entry) => entry.startsWith('aristotle-sbx-'));
}

describe('@aristotle/code-sandbox', () => {
  describe('toolchain checks & language metadata', () => {
    it('reports bwrap, prlimit, timeout, and all 5 languages accurately', async () => {
      const availability = await checkLanguageToolchains();

      expect(availability.sandboxReady).toBe(true);
      expect(availability.sandboxPrimitives.bwrap.available).toBe(true);
      expect(availability.sandboxPrimitives.bwrap.path).toBeTruthy();
      expect(availability.sandboxPrimitives.prlimit.available).toBe(true);
      expect(availability.sandboxPrimitives.timeout.available).toBe(true);

      for (const lang of CODE_LANGUAGES) {
        expect(availability.languages[lang]).toBeDefined();
        expect(availability.languages[lang].available).toBe(true);
        expect(availability.languages[lang].missingBinaries).toEqual([]);
      }
    });

    it('provides starter templates and sanitizes unsafe filenames against traversal', () => {
      for (const lang of CODE_LANGUAGES) {
        const spec = LANGUAGE_SPECS[lang];
        const starter = getStarterTemplate(lang);
        expect(starter.language).toBe(lang);
        expect(starter.filename).toBe(spec.defaultFilename);
        expect(starter.sourceCode.length).toBeGreaterThan(0);
      }

      expect(sanitizeFilename('python', '../../etc/passwd')).toBe('passwd.py');
      expect(sanitizeFilename('python', '..')).toBe('main.py');
      expect(sanitizeFilename('python', '/abs/path/script.py')).toBe('script.py');
      expect(sanitizeFilename('python', 'bad;rm -rf /.py')).not.toMatch(/[;/\s]/);
      expect(sanitizeFilename('c', '.hidden')).toBe('main.c');
    });
  });

  describe('functional execution for all 5 languages', () => {
    it('runs Python with stdinText and captures stdout cleanly', async () => {
      const res = await runInSandbox({
        language: 'python',
        sourceCode: [
          'import sys',
          'name = sys.stdin.read().strip()',
          'print(f"Hello, {name}! 6*7={6*7}")',
        ].join('\n'),
        stdinText: 'Aristotle\n',
      });

      expect(res.exitCode).toBe(0);
      expect(res.timedOut).toBe(false);
      expect(res.oomKilled).toBe(false);
      expect(res.stderr).toBe('');
      expect(res.stdout.trim()).toBe('Hello, Aristotle! 6*7=42');
      expect(res.durationMs).toBeGreaterThanOrEqual(0);
      expect(Number.isNaN(Date.parse(res.ranAt))).toBe(false);
    });

    it('compiles and runs C with stdinText inside bwrap', async () => {
      const res = await runInSandbox({
        language: 'c',
        sourceCode: [
          '#include <stdio.h>',
          'int main(void) {',
          '  int a = 0, b = 0;',
          '  if (scanf("%d %d", &a, &b) == 2) {',
          '    printf("sum=%d\\n", a + b);',
          '  }',
          '  return 0;',
          '}',
        ].join('\n'),
        stdinText: '17 25\n',
      });

      expect(res.exitCode).toBe(0);
      expect(res.timedOut).toBe(false);
      expect(res.oomKilled).toBe(false);
      expect(res.compileError).toBeFalsy();
      expect(res.stdout.trim()).toBe('sum=42');
    });

    it('compiles and runs C++ inside bwrap', async () => {
      const res = await runInSandbox({
        language: 'cpp',
        sourceCode: [
          '#include <algorithm>',
          '#include <iostream>',
          '#include <vector>',
          'int main() {',
          '  std::vector<int> nums = {9, 2, 7, 1};',
          '  std::sort(nums.begin(), nums.end());',
          '  for (size_t i = 0; i < nums.size(); ++i) {',
          '    if (i > 0) std::cout << ",";',
          '    std::cout << nums[i];',
          '  }',
          '  std::cout << "\\n";',
          '  return 0;',
          '}',
        ].join('\n'),
      });

      expect(res.exitCode).toBe(0);
      expect(res.timedOut).toBe(false);
      expect(res.oomKilled).toBe(false);
      expect(res.compileError).toBeFalsy();
      expect(res.stdout.trim()).toBe('1,2,7,9');
    });

    it('runs SQL in sqlite3 safe mode and captures formatted query output', async () => {
      const res = await runInSandbox({
        language: 'sql',
        sourceCode: [
          'CREATE TABLE courses (code TEXT, ects INT);',
          "INSERT INTO courses VALUES ('2IPC0', 5), ('2IC60', 5);",
          'SELECT code, ects FROM courses ORDER BY code;',
        ].join('\n'),
      });

      expect(res.exitCode).toBe(0);
      expect(res.timedOut).toBe(false);
      expect(res.oomKilled).toBe(false);
      expect(res.stderr).toBe('');
      expect(res.stdout).toContain('code');
      expect(res.stdout).toContain('2IC60');
      expect(res.stdout).toContain('2IPC0');
    });

    it('compiles and runs Java inside bwrap (detecting public class name)', async () => {
      const res = await runInSandbox({
        language: 'java',
        sourceCode: [
          'import java.util.Scanner;',
          'public class Greeter {',
          '  public static void main(String[] args) {',
          '    Scanner sc = new Scanner(System.in);',
          '    String word = sc.hasNextLine() ? sc.nextLine().trim() : "none";',
          '    System.out.println("Java:" + word);',
          '  }',
          '}',
        ].join('\n'),
        stdinText: 'SandboxOK\n',
      });

      expect(res.exitCode).toBe(0);
      expect(res.timedOut).toBe(false);
      expect(res.oomKilled).toBe(false);
      expect(res.compileError).toBeFalsy();
      expect(res.stdout.trim()).toBe('Java:SandboxOK');
    }, 15_000);

    it('reports compileError when C/C++/Java fails to compile', async () => {
      const res = await runInSandbox({
        language: 'c',
        sourceCode: 'int main(void) { return missing_symbol; }\n',
      });

      expect(res.exitCode).not.toBe(0);
      expect(res.compileError).toBe(true);
      expect(res.timedOut).toBe(false);
      expect(res.stderr.length).toBeGreaterThan(0);
    });
  });

  describe('escape & resource-limit security enforcement', () => {
    it('kills an infinite loop within wallTimeoutSec and marks timedOut', async () => {
      const started = Date.now();
      const res = await runInSandbox({
        language: 'python',
        sourceCode: 'while True:\n    pass\n',
        wallTimeoutSec: 1,
        cpuLimitSec: 5,
      });
      const elapsed = Date.now() - started;

      expect(res.timedOut).toBe(true);
      expect(res.exitCode).not.toBe(0);
      expect(elapsed).toBeLessThan(6_000);
    }, 10_000);

    it('kills a Python 512 MiB memory bomb and marks oomKilled', async () => {
      const res = await runInSandbox({
        language: 'python',
        sourceCode: 'buf = bytearray(512 * 1024 * 1024)\nprint(len(buf))\n',
        wallTimeoutSec: 5,
      });

      expect(res.oomKilled).toBe(true);
      expect(res.timedOut).toBe(false);
      expect(res.exitCode).not.toBe(0);
    });

    it('kills a C 512 MiB malloc bomb and marks oomKilled', async () => {
      const res = await runInSandbox({
        language: 'c',
        sourceCode: [
          '#include <stdio.h>',
          '#include <stdlib.h>',
          '#include <string.h>',
          'int main(void) {',
          '  size_t sz = 512UL * 1024UL * 1024UL;',
          '  char *p = malloc(sz);',
          '  if (!p) { perror("malloc"); return 1; }',
          '  memset(p, 1, sz);',
          '  printf("%d\\n", p[0]);',
          '  return 0;',
          '}',
        ].join('\n'),
        wallTimeoutSec: 5,
      });

      expect(res.oomKilled).toBe(true);
      expect(res.timedOut).toBe(false);
      expect(res.exitCode).not.toBe(0);
    });

    it('blocks outbound network access via --unshare-net', async () => {
      const res = await runInSandbox({
        language: 'python',
        sourceCode: [
          'import socket',
          's = socket.create_connection(("1.1.1.1", 80), timeout=2)',
          's.close()',
        ].join('\n'),
        wallTimeoutSec: 5,
      });

      expect(res.exitCode).not.toBe(0);
      expect(res.timedOut).toBe(false);
      expect(res.stderr).toMatch(/Network is unreachable|ENETUNREACH|OSError|PermissionError/i);
    });

    it('isolates host filesystem reads ($HOME, host temp files) and blocks writes outside /work', async () => {
      const hostSecretFile = path.join(os.tmpdir(), `aristotle-host-secret-${Date.now()}.sqlite`);
      fs.writeFileSync(hostSecretFile, 'TOP_SECRET_HOST_DB');

      try {
        const homeDir = os.homedir();
        const readRes = await runInSandbox({
          language: 'python',
          sourceCode: [
            'import os, sys',
            `targets = [${JSON.stringify(homeDir)}, ${JSON.stringify(hostSecretFile)}]`,
            'for t in targets:',
            '    try:',
            '        if os.path.isdir(t):',
            '            os.listdir(t)',
            '        else:',
            '            open(t, "r").read()',
            '        print("LEAKED:" + t)',
            '        sys.exit(0)',
            '    except OSError as e:',
            '        print(f"BLOCKED:{t}:{type(e).__name__}")',
            'sys.exit(2)',
          ].join('\n'),
        });

        expect(readRes.exitCode).toBe(2);
        expect(readRes.stdout).not.toContain('LEAKED:');
        expect(readRes.stdout).toContain('FileNotFoundError');

        const writeRes = await runInSandbox({
          language: 'python',
          sourceCode: [
            'with open("/usr/aristotle_escape_probe", "w") as f:',
            '    f.write("escape")',
          ].join('\n'),
        });

        expect(writeRes.exitCode).not.toBe(0);
        expect(writeRes.stderr).toMatch(/Read-only file system|PermissionError|EROFS|OSError/i);

        // Also ensure C preprocessor #include cannot read host secret files during compilation
        const cIncludeRes = await runInSandbox({
          language: 'c',
          sourceCode: `#include "${hostSecretFile}"\nint main(void) { return 0; }\n`,
        });
        expect(cIncludeRes.exitCode).not.toBe(0);
        expect(cIncludeRes.compileError).toBe(true);
        expect(cIncludeRes.stderr).not.toContain('TOP_SECRET_HOST_DB');
      } finally {
        fs.rmSync(hostSecretFile, { force: true });
      }
    });

    it('kills a Java 256 MiB heap bomb via -Xmx128m and marks oomKilled', async () => {
      const res = await runInSandbox({
        language: 'java',
        sourceCode: [
          'public class HeapBomb {',
          '  public static void main(String[] args) {',
          '    byte[] b = new byte[256 * 1024 * 1024];',
          '    System.out.println(b.length);',
          '  }',
          '}',
        ].join('\n'),
        wallTimeoutSec: 5,
      });

      expect(res.oomKilled).toBe(true);
      expect(res.timedOut).toBe(false);
      expect(res.exitCode).not.toBe(0);
    }, 15_000);

    it('blocks sqlite3 .shell/.system dot-commands via -safe mode', async () => {
      const res = await runInSandbox({
        language: 'sql',
        sourceCode: '.shell echo ESCAPED\nSELECT 1;\n',
      });

      expect(res.stdout).not.toContain('ESCAPED');
      expect(res.exitCode).not.toBe(0);
    });

    it('strips host environment variables via --clearenv', async () => {
      process.env.ARISTOTLE_SANDBOX_SECRET_TEST = 'DO_NOT_LEAK';
      try {
        const res = await runInSandbox({
          language: 'python',
          sourceCode: [
            'import os',
            'print("SECRET=" + os.environ.get("ARISTOTLE_SANDBOX_SECRET_TEST", "NONE"))',
            'print("USER=" + os.environ.get("USER", "NONE"))',
          ].join('\n'),
        });

        expect(res.exitCode).toBe(0);
        expect(res.stdout).toContain('SECRET=NONE');
        expect(res.stdout).toContain('USER=NONE');
      } finally {
        delete process.env.ARISTOTLE_SANDBOX_SECRET_TEST;
      }
    });

    it('caps runaway infinite stdout output bombs safely without bloating memory', async () => {
      const res = await runInSandbox({
        language: 'python',
        sourceCode: 'while True:\n    print("A" * 10000)\n',
        maxOutputBytes: 4096,
        wallTimeoutSec: 1,
      });

      expect(res.timedOut).toBe(true);
      expect(res.stdout.length).toBeLessThan(4300);
      expect(res.stdout).toContain('truncated');
    }, 10_000);

    it('cleans up ephemeral sandbox temp directories after both normal and timeout/error runs', async () => {
      const before = new Set(listSandboxTempDirs());

      const okRes = await runInSandbox({
        language: 'python',
        sourceCode: 'open("/work/scratch.txt", "w").write("temp")\nprint("done")\n',
      });
      expect(okRes.exitCode).toBe(0);

      const timeoutRes = await runInSandbox({
        language: 'python',
        sourceCode: 'open("/work/scratch.txt", "w").write("temp")\nwhile True:\n    pass\n',
        wallTimeoutSec: 1,
      });
      expect(timeoutRes.timedOut).toBe(true);

      const errRes = await runInSandbox({
        language: 'python',
        sourceCode: 'raise RuntimeError("boom")\n',
      });
      expect(errRes.exitCode).not.toBe(0);

      const after = listSandboxTempDirs().filter((dir) => !before.has(dir));
      expect(after).toEqual([]);
    }, 10_000);
  });
});
