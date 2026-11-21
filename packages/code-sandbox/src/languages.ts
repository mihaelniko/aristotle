import { CODE_LANGUAGES, type CodeLanguage } from '@aristotle/shared';

export const DEFAULT_MEMORY_LIMIT_BYTES = 268_435_456; // 256 MiB
export const JAVA_MIN_AS_LIMIT_BYTES = 1_610_612_736; // 1.5 GiB virtual-address ceiling for OpenJDK 25
export const JAVA_DEFAULT_MAX_HEAP_MB = 128;

export interface LanguageSpec {
  readonly language: CodeLanguage;
  readonly displayName: string;
  readonly defaultFilename: string;
  readonly extension: string;
  readonly monacoLanguage: string;
  readonly starterCode: string;
  readonly requiredBinaries: readonly string[];
  readonly compiled: boolean;
  readonly defaultMemoryLimitBytes: number;
}

export interface StarterTemplate {
  readonly language: CodeLanguage;
  readonly filename: string;
  readonly sourceCode: string;
}

export const LANGUAGE_SPECS: Readonly<Record<CodeLanguage, LanguageSpec>> = {
  python: {
    language: 'python',
    displayName: 'Python 3',
    defaultFilename: 'main.py',
    extension: '.py',
    monacoLanguage: 'python',
    starterCode: [
      'def solve() -> None:',
      '    print("Hello from Python!")',
      '',
      'if __name__ == "__main__":',
      '    solve()',
      '',
    ].join('\n'),
    requiredBinaries: ['python3'],
    compiled: false,
    defaultMemoryLimitBytes: DEFAULT_MEMORY_LIMIT_BYTES,
  },
  c: {
    language: 'c',
    displayName: 'C (GCC)',
    defaultFilename: 'main.c',
    extension: '.c',
    monacoLanguage: 'c',
    starterCode: [
      '#include <stdio.h>',
      '',
      'int main(void) {',
      '    printf("Hello from C!\\n");',
      '    return 0;',
      '}',
      '',
    ].join('\n'),
    requiredBinaries: ['gcc'],
    compiled: true,
    defaultMemoryLimitBytes: DEFAULT_MEMORY_LIMIT_BYTES,
  },
  cpp: {
    language: 'cpp',
    displayName: 'C++ (G++ 20)',
    defaultFilename: 'main.cpp',
    extension: '.cpp',
    monacoLanguage: 'cpp',
    starterCode: [
      '#include <iostream>',
      '',
      'int main() {',
      '    std::cout << "Hello from C++!\\n";',
      '    return 0;',
      '}',
      '',
    ].join('\n'),
    requiredBinaries: ['g++'],
    compiled: true,
    defaultMemoryLimitBytes: DEFAULT_MEMORY_LIMIT_BYTES,
  },
  sql: {
    language: 'sql',
    displayName: 'SQL (SQLite)',
    defaultFilename: 'query.sql',
    extension: '.sql',
    monacoLanguage: 'sql',
    starterCode: [
      'CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT NOT NULL);',
      "INSERT INTO items (label) VALUES ('alpha'), ('beta');",
      'SELECT id, label FROM items ORDER BY id;',
      '',
    ].join('\n'),
    requiredBinaries: ['sqlite3'],
    compiled: false,
    defaultMemoryLimitBytes: DEFAULT_MEMORY_LIMIT_BYTES,
  },
  java: {
    language: 'java',
    displayName: 'Java (OpenJDK)',
    defaultFilename: 'Main.java',
    extension: '.java',
    monacoLanguage: 'java',
    starterCode: [
      'public class Main {',
      '    public static void main(String[] args) {',
      '        System.out.println("Hello from Java!");',
      '    }',
      '}',
      '',
    ].join('\n'),
    requiredBinaries: ['javac', 'java'],
    compiled: true,
    defaultMemoryLimitBytes: JAVA_MIN_AS_LIMIT_BYTES,
  },
};

export function getLanguageSpec(language: CodeLanguage): LanguageSpec {
  return LANGUAGE_SPECS[language];
}

export function getStarterTemplate(language: CodeLanguage): StarterTemplate {
  const spec = LANGUAGE_SPECS[language];
  return {
    language: spec.language,
    filename: spec.defaultFilename,
    sourceCode: spec.starterCode,
  };
}

export function getSupportedLanguages(): readonly CodeLanguage[] {
  return CODE_LANGUAGES;
}

const MAX_FILENAME_LENGTH = 64;

/**
 * Sanitizes a caller-provided filename to a safe basename inside `/work`.
 * Strips directory components, rejects traversal (`..`) and hidden dotfiles,
 * removes unsafe characters, avoids leading dashes, and enforces the language extension.
 */
export function sanitizeFilename(language: CodeLanguage, filename?: string): string {
  const spec = LANGUAGE_SPECS[language];
  if (!filename || typeof filename !== 'string') {
    return spec.defaultFilename;
  }

  // Split on both POSIX and Windows separators and take the final non-empty segment.
  const segments = filename
    .replace(/\0/g, '')
    .split(/[/\\]+/)
    .filter((seg) => seg.length > 0);

  const rawBase = segments.at(-1);
  if (!rawBase || rawBase === '.' || rawBase === '..' || rawBase.startsWith('.')) {
    return spec.defaultFilename;
  }

  // Keep only safe portable filename characters and prevent leading dashes/dots.
  let cleaned = rawBase
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/^[.-]+/, '');

  if (!cleaned) {
    return spec.defaultFilename;
  }

  const ext = spec.extension;
  const hasExt =
    language === 'java'
      ? cleaned.endsWith(ext)
      : cleaned.toLowerCase().endsWith(ext.toLowerCase());

  let stem = hasExt ? cleaned.slice(0, -ext.length) : cleaned;
  stem = stem.replace(/\.+$/, '').replace(/^[.-]+/, '');

  if (!stem) {
    return spec.defaultFilename;
  }

  const maxStemLen = MAX_FILENAME_LENGTH - ext.length;
  if (stem.length > maxStemLen) {
    stem = stem.slice(0, maxStemLen);
  }

  return `${stem}${ext}`;
}

export interface JavaEntrypoint {
  readonly className: string;
  readonly qualifiedClassName: string;
  readonly filename: string;
}

const JAVA_IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_$]{0,63}$/;
const JAVA_PACKAGE_RE = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;

function stripJavaComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ');
}

/**
 * Detects the primary Java class name (preferring `public class <Name>`)
 * and optional `package` declaration so `javac -d /work` and `java -cp /work`
 * resolve `/work/<ClassName>.java` cleanly.
 */
export function resolveJavaEntrypoint(
  sourceCode: string,
  filename?: string,
): JavaEntrypoint {
  const stripped = stripJavaComments(sourceCode);

  const packageMatch = stripped.match(
    /\bpackage\s+([A-Za-z_][A-Za-z0-9_.]*)\s*;/,
  );
  const pkg =
    packageMatch?.[1] && JAVA_PACKAGE_RE.test(packageMatch[1])
      ? packageMatch[1]
      : null;

  const qualify = (className: string): JavaEntrypoint => ({
    className,
    qualifiedClassName: pkg ? `${pkg}.${className}` : className,
    filename: `${className}.java`,
  });

  const publicClassMatch = stripped.match(
    /\bpublic\s+(?:(?:final|abstract|sealed|non-sealed)\s+)*class\s+([A-Za-z_][A-Za-z0-9_$]*)\b/,
  );
  if (publicClassMatch?.[1] && JAVA_IDENTIFIER_RE.test(publicClassMatch[1])) {
    return qualify(publicClassMatch[1]);
  }

  const anyClassMatch = stripped.match(/\bclass\s+([A-Za-z_][A-Za-z0-9_$]*)\b/);
  if (anyClassMatch?.[1] && JAVA_IDENTIFIER_RE.test(anyClassMatch[1])) {
    return qualify(anyClassMatch[1]);
  }

  const sanitized = sanitizeFilename('java', filename);
  const stem = sanitized.slice(0, -'.java'.length);
  if (JAVA_IDENTIFIER_RE.test(stem)) {
    return qualify(stem);
  }

  return qualify('Main');
}
