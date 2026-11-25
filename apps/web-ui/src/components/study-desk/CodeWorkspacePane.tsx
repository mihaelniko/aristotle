import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { basicSetup, EditorView } from 'codemirror';
import { Compartment, EditorState, Prec, type Extension } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { cpp } from '@codemirror/lang-cpp';
import { java } from '@codemirror/lang-java';
import { python } from '@codemirror/lang-python';
import { SQLite, sql } from '@codemirror/lang-sql';
import { oneDark } from '@codemirror/theme-one-dark';
import {
  wrapUntrustedMaterial,
  type CodeLanguage,
  type SessionMode,
  type TurnAttachmentInput,
} from '@aristotle/shared';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Loader2,
  Lock,
  Play,
  RotateCcw,
  Share2,
  ShieldAlert,
  Sparkles,
  Terminal,
} from 'lucide-react';
import {
  apiClient,
  type CodeStarterTemplateDto,
  type SandboxRunResultDto,
  type ToolchainAvailabilityDto,
} from '../../lib/api-client.js';
import { useThemeStore, type ThemeMode } from '../../lib/theme-store.js';
import { useStudyTextSizeStore } from '../../lib/study-text-size-store.js';

export interface CodeWorkspacePaneProps {
  sessionId: string;
  sessionMode: SessionMode;
  examLocked?: boolean;
  defaultLanguage?: CodeLanguage;
  onAttachCode: (attachment: TurnAttachmentInput, suggestedPrompt?: string) => void;
  disabled?: boolean;
  visible?: boolean;
}

const LANGUAGE_OPTIONS: ReadonlyArray<{ value: CodeLanguage; label: string; ext: string }> = [
  { value: 'python', label: 'Python 3', ext: '.py' },
  { value: 'c', label: 'C (GCC)', ext: '.c' },
  { value: 'cpp', label: 'C++ (G++ 20)', ext: '.cpp' },
  { value: 'sql', label: 'SQL (SQLite)', ext: '.sql' },
  { value: 'java', label: 'Java (OpenJDK)', ext: '.java' },
];

const FALLBACK_TEMPLATES: Record<CodeLanguage, CodeStarterTemplateDto> = {
  python: {
    language: 'python',
    displayName: 'Python 3',
    filename: 'main.py',
    sourceCode: 'def solve() -> None:\n    print("Hello from Python!")\n\nif __name__ == "__main__":\n    solve()\n',
  },
  c: {
    language: 'c',
    displayName: 'C (GCC)',
    filename: 'main.c',
    sourceCode: '#include <stdio.h>\n\nint main(void) {\n    printf("Hello from C!\\n");\n    return 0;\n}\n',
  },
  cpp: {
    language: 'cpp',
    displayName: 'C++ (G++ 20)',
    filename: 'main.cpp',
    sourceCode: '#include <iostream>\n\nint main() {\n    std::cout << "Hello from C++!\\n";\n    return 0;\n}\n',
  },
  sql: {
    language: 'sql',
    displayName: 'SQL (SQLite)',
    filename: 'query.sql',
    sourceCode: "CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT NOT NULL);\nINSERT INTO items (label) VALUES ('alpha'), ('beta');\nSELECT id, label FROM items ORDER BY id;\n",
  },
  java: {
    language: 'java',
    displayName: 'Java (OpenJDK)',
    filename: 'Main.java',
    sourceCode: 'public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello from Java!");\n    }\n}\n',
  },
};

const baseEditorLayoutTheme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: 'calc(13px * var(--study-text-scale, 1))',
    fontFamily: 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)',
  },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily: 'inherit',
  },
  '.cm-content': {
    padding: '8px 0',
  },
});

const darkEditorWorkbenchOverride = EditorView.theme(
  {
    '&': {
      backgroundColor: 'var(--bg-canvas)',
      color: 'var(--ink-primary)',
    },
    '.cm-gutters': {
      backgroundColor: 'var(--bg-rail)',
      color: 'var(--ink-muted)',
      borderRight: '1px solid var(--border-subtle)',
    },
    '.cm-activeLine': {
      backgroundColor: 'rgba(255, 255, 255, 0.03)',
    },
    '.cm-activeLineGutter': {
      backgroundColor: 'rgba(255, 255, 255, 0.04)',
    },
  },
  { dark: true }
);

const lightEditorTheme = EditorView.theme(
  {
    '&': {
      backgroundColor: 'var(--bg-canvas)',
      color: 'var(--ink-primary)',
    },
    '.cm-gutters': {
      backgroundColor: 'var(--bg-rail)',
      color: 'var(--ink-muted)',
      borderRight: '1px solid var(--border-subtle)',
    },
    '.cm-activeLine': {
      backgroundColor: 'color-mix(in srgb, var(--accent-primary) 6%, transparent)',
    },
    '.cm-activeLineGutter': {
      backgroundColor: 'color-mix(in srgb, var(--accent-primary) 10%, transparent)',
    },
  },
  { dark: false }
);

function getLanguageExtension(lang: CodeLanguage): Extension {
  switch (lang) {
    case 'python':
      return python();
    case 'c':
    case 'cpp':
      return cpp();
    case 'java':
      return java();
    case 'sql':
      return sql({ dialect: SQLite });
  }
}

function getThemeExtension(theme: ThemeMode): Extension {
  return theme === 'dark' ? [oneDark, darkEditorWorkbenchOverride] : lightEditorTheme;
}

function isRunError(result: SandboxRunResultDto | null): boolean {
  if (!result) return false;
  return (
    result.exitCode !== 0 ||
    result.stderr.trim().length > 0 ||
    result.timedOut ||
    result.oomKilled ||
    Boolean(result.compileError)
  );
}

function formatRunStatusLabel(result: SandboxRunResultDto): {
  label: string;
  isError: boolean;
} {
  if (result.toolchainMissing) {
    return { label: 'Toolchain Missing', isError: true };
  }
  if (result.timedOut) {
    return { label: 'Timed Out', isError: true };
  }
  if (result.oomKilled) {
    return { label: 'OOM Killed', isError: true };
  }
  if (result.compileError) {
    return { label: 'Compile Error', isError: true };
  }
  if (result.exitCode === 0) {
    return { label: 'Exit 0', isError: false };
  }
  return { label: `Exit ${result.exitCode ?? 'err'}`, isError: true };
}

function formatExitPhrase(result: SandboxRunResultDto): string {
  if (result.timedOut) return 'timed out';
  if (result.oomKilled) return 'out of memory';
  if (result.compileError) return 'compile error';
  return `exit ${result.exitCode ?? 'error'}`;
}

function buildCodeAttachmentText(params: {
  refId: string;
  filename: string;
  language: CodeLanguage;
  sourceCode: string;
  stdinText: string;
  result: SandboxRunResultDto | null;
}): string {
  const untrustedSections: string[] = [
    `Source (${params.filename}):\n${params.sourceCode.trimEnd()}`,
  ];
  if (params.stdinText.trim().length > 0) {
    untrustedSections.push(`stdin:\n${params.stdinText.trimEnd()}`);
  }
  const headerLines: string[] = [`File: ${params.filename} (${params.language})`];
  if (params.result) {
    const status = formatRunStatusLabel(params.result).label;
    headerLines.push(`Sandbox Result: ${status} (${params.result.durationMs} ms)`);
    if (params.result.stdout.trim().length > 0) {
      untrustedSections.push(`stdout:\n${params.result.stdout.trimEnd()}`);
    }
    if (params.result.stderr.trim().length > 0) {
      untrustedSections.push(`stderr:\n${params.result.stderr.trimEnd()}`);
    }
  }
  const wrappedBundle = wrapUntrustedMaterial(untrustedSections.join('\n\n'), {
    assetId: params.refId,
    label: params.filename,
  });
  return [...headerLines, '', wrappedBundle].join('\n');
}

function swapFilenameExtension(filename: string, nextLang: CodeLanguage): string {
  const option = LANGUAGE_OPTIONS.find((opt) => opt.value === nextLang);
  const nextExt = option?.ext ?? '.txt';
  const trimmed = filename.trim();
  if (!trimmed) {
    return FALLBACK_TEMPLATES[nextLang].filename;
  }
  const dotIdx = trimmed.lastIndexOf('.');
  const stem = dotIdx > 0 ? trimmed.slice(0, dotIdx) : trimmed;
  return `${stem}${nextExt}`;
}

export function CodeWorkspacePane({
  sessionId,
  sessionMode,
  examLocked,
  defaultLanguage = 'python',
  onAttachCode,
  disabled = false,
  visible = true,
}: CodeWorkspacePaneProps) {
  const theme = useThemeStore((s) => s.theme);
  const textScale = useStudyTextSizeStore((s) => s.scale);

  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [language, setLanguage] = useState<CodeLanguage>(defaultLanguage);
  const [filename, setFilename] = useState<string>(FALLBACK_TEMPLATES[defaultLanguage].filename);
  const [sourceCode, setSourceCode] = useState<string>(
    FALLBACK_TEMPLATES[defaultLanguage].sourceCode
  );
  const [stdinText, setStdinText] = useState<string>('');
  const [stdinOpen, setStdinOpen] = useState<boolean>(false);
  const [templates, setTemplates] =
    useState<Record<CodeLanguage, CodeStarterTemplateDto>>(FALLBACK_TEMPLATES);
  const [toolchains, setToolchains] = useState<ToolchainAvailabilityDto | null>(null);
  const [lastRun, setLastRun] = useState<SandboxRunResultDto | null>(null);

  const [loading, setLoading] = useState<boolean>(false);
  const [running, setRunning] = useState<boolean>(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'unsaved'>('idle');
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const editorHostRef = useRef<HTMLDivElement | null>(null);
  const editorViewRef = useRef<EditorView | null>(null);
  const languageCompartmentRef = useRef(new Compartment());
  const themeCompartmentRef = useRef(new Compartment());
  const readOnlyCompartmentRef = useRef(new Compartment());
  const isProgrammaticUpdateRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Latest mutable refs for CodeMirror callbacks without recreating the editor
  const stateRef = useRef({
    sessionId,
    language,
    filename,
    sourceCode,
    stdinText,
    disabled,
    saveState,
  });
  stateRef.current = {
    sessionId,
    language,
    filename,
    sourceCode,
    stdinText,
    disabled,
    saveState,
  };

  const replaceEditorDoc = useCallback((nextText: string) => {
    const view = editorViewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current === nextText) return;
    isProgrammaticUpdateRef.current = true;
    try {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: nextText },
      });
    } finally {
      isProgrammaticUpdateRef.current = false;
    }
  }, []);

  const persistWorkspace = useCallback(
    async (override?: {
      language?: CodeLanguage;
      filename?: string;
      sourceCode?: string;
      stdinText?: string;
    }) => {
      const curr = stateRef.current;
      if (!curr.sessionId || curr.disabled) return;
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }

      const requestSessionId = curr.sessionId;
      const payload = {
        language: override?.language ?? curr.language,
        filename: (override?.filename ?? curr.filename).trim() || FALLBACK_TEMPLATES[override?.language ?? curr.language].filename,
        sourceCode: override?.sourceCode ?? curr.sourceCode,
        stdinText: override?.stdinText ?? curr.stdinText,
      };

      setSaveState('saving');
      try {
        const saved = await apiClient.saveCodeWorkspace(requestSessionId, payload);
        if (stateRef.current.sessionId !== requestSessionId) return;
        setWorkspaceId(saved.id);
        setFilename(saved.filename);
        setSaveState('saved');
      } catch (err: unknown) {
        if (stateRef.current.sessionId !== requestSessionId) return;
        setSaveState('unsaved');
        setErrorMsg(err instanceof Error ? err.message : 'Unable to save code workspace.');
      }
    },
    []
  );

  const scheduleAutoSave = useCallback(() => {
    if (stateRef.current.disabled) return;
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      void persistWorkspace();
    }, 900);
  }, [persistWorkspace]);

  const handleRunCode = useCallback(async () => {
    const curr = stateRef.current;
    if (!curr.sessionId || curr.disabled || running) return;
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    const currentCode = editorViewRef.current
      ? editorViewRef.current.state.doc.toString()
      : curr.sourceCode;
    const effectiveFilename =
      curr.filename.trim() || FALLBACK_TEMPLATES[curr.language].filename;

    const requestSessionId = curr.sessionId;
    setRunning(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const response = await apiClient.runCodeWorkspace(requestSessionId, {
        language: curr.language,
        filename: effectiveFilename,
        sourceCode: currentCode,
        stdinText: curr.stdinText,
      });
      if (stateRef.current.sessionId !== requestSessionId) return;
      setWorkspaceId(response.workspace.id);
      setFilename(response.workspace.filename);
      setLastRun(response.result);
      setSaveState('saved');
    } catch (err: unknown) {
      if (stateRef.current.sessionId !== requestSessionId) return;
      setErrorMsg(err instanceof Error ? err.message : 'Unable to run code in sandbox.');
    } finally {
      if (stateRef.current.sessionId === requestSessionId) {
        setRunning(false);
      }
    }
  }, [running]);

  const runCodeRef = useRef(handleRunCode);
  runCodeRef.current = handleRunCode;

  const persistRef = useRef(persistWorkspace);
  persistRef.current = persistWorkspace;

  const scheduleAutoSaveRef = useRef(scheduleAutoSave);
  scheduleAutoSaveRef.current = scheduleAutoSave;

  // Mount CodeMirror 6 EditorView once
  useEffect(() => {
    const host = editorHostRef.current;
    if (!host) return;

    const initialState = EditorState.create({
      doc: stateRef.current.sourceCode,
      extensions: [
        basicSetup,
        baseEditorLayoutTheme,
        languageCompartmentRef.current.of(getLanguageExtension(stateRef.current.language)),
        themeCompartmentRef.current.of(getThemeExtension(theme)),
        readOnlyCompartmentRef.current.of([
          EditorState.readOnly.of(stateRef.current.disabled),
          EditorView.editable.of(!stateRef.current.disabled),
        ]),
        Prec.highest(
          keymap.of([
            {
              key: 'Mod-Enter',
              run: () => {
                void runCodeRef.current();
                return true;
              },
            },
          ])
        ),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          const nextDoc = update.state.doc.toString();
          stateRef.current.sourceCode = nextDoc;
          if (isProgrammaticUpdateRef.current) return;
          setSourceCode(nextDoc);
          setSaveState('unsaved');
          scheduleAutoSaveRef.current();
        }),
        EditorView.domEventHandlers({
          blur: () => {
            if (stateRef.current.saveState === 'unsaved') {
              void persistRef.current();
            }
          },
        }),
      ],
    });

    const view = new EditorView({
      state: initialState,
      parent: host,
    });
    editorViewRef.current = view;

    return () => {
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      view.destroy();
      editorViewRef.current = null;
    };
    // EditorView mounts once; dynamic changes are dispatched via Compartments below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reconfigure CodeMirror language extension dynamically
  useEffect(() => {
    const view = editorViewRef.current;
    if (!view) return;
    view.dispatch({
      effects: languageCompartmentRef.current.reconfigure(getLanguageExtension(language)),
    });
  }, [language]);

  // Reconfigure CodeMirror dark/light theme dynamically
  useEffect(() => {
    const view = editorViewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompartmentRef.current.reconfigure(getThemeExtension(theme)),
    });
  }, [theme]);

  // Reconfigure CodeMirror read-only state dynamically (also lock editor while sandbox run is in-flight)
  useEffect(() => {
    const view = editorViewRef.current;
    if (!view) return;
    const isReadOnly = disabled || running;
    view.dispatch({
      effects: readOnlyCompartmentRef.current.reconfigure([
        EditorState.readOnly.of(isReadOnly),
        EditorView.editable.of(!isReadOnly),
      ]),
    });
  }, [disabled, running]);

  // Re-measure CodeMirror layout when tab becomes visible or text size changes
  useEffect(() => {
    if (!visible) return;
    const raf =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame(() => {
            editorViewRef.current?.requestMeasure();
          })
        : null;
    return () => {
      if (raf !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(raf);
      }
    };
  }, [visible, textScale]);

  // Hydrate workspace from API on mount or sessionId switch
  useEffect(() => {
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    setWorkspaceId(null);
    setLastRun(null);
    setSaveState('idle');
    setStdinText('');
    setStdinOpen(false);
    setRunning(false);

    if (!sessionId) return;
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    setNoticeMsg(null);

    void apiClient
      .getCodeWorkspace(sessionId)
      .then((data) => {
        if (cancelled) return;
        setWorkspaceId(data.id);
        setLanguage(data.language);
        setFilename(data.filename);
        setSourceCode(data.sourceCode);
        stateRef.current.sourceCode = data.sourceCode;
        setStdinText(data.stdinText ?? '');
        if ((data.stdinText ?? '').trim().length > 0) {
          setStdinOpen(true);
        }
        setLastRun(data.lastRun);
        if (data.templates) {
          setTemplates(data.templates);
        }
        if (data.toolchains) {
          setToolchains(data.toolchains);
        }
        setSaveState(data.persisted ? 'saved' : 'idle');
        replaceEditorDoc(data.sourceCode);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load code workspace.');
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [sessionId, replaceEditorDoc]);

  const handleLanguageChange = (nextLang: CodeLanguage) => {
    const prevTemplate = templates[language] ?? FALLBACK_TEMPLATES[language];
    const nextTemplate = templates[nextLang] ?? FALLBACK_TEMPLATES[nextLang];
    const currentCode = editorViewRef.current
      ? editorViewRef.current.state.doc.toString()
      : sourceCode;
    const isUntouched =
      currentCode.trim().length === 0 ||
      currentCode.trim() === prevTemplate.sourceCode.trim();

    setLanguage(nextLang);
    setErrorMsg(null);

    if (isUntouched) {
      setFilename(nextTemplate.filename);
      setSourceCode(nextTemplate.sourceCode);
      stateRef.current.sourceCode = nextTemplate.sourceCode;
      replaceEditorDoc(nextTemplate.sourceCode);
      setNoticeMsg(null);
      setSaveState('unsaved');
      scheduleAutoSave();
    } else {
      const nextFilename =
        filename === prevTemplate.filename
          ? nextTemplate.filename
          : swapFilenameExtension(filename, nextLang);
      setFilename(nextFilename);
      setNoticeMsg(
        `Switched to ${nextTemplate.displayName ?? nextLang}. Your current code was kept — click "Reset Template" to load the starter file.`
      );
      setSaveState('unsaved');
      scheduleAutoSave();
    }
  };

  const handleResetTemplate = () => {
    const tpl = templates[language] ?? FALLBACK_TEMPLATES[language];
    setFilename(tpl.filename);
    setSourceCode(tpl.sourceCode);
    stateRef.current.sourceCode = tpl.sourceCode;
    replaceEditorDoc(tpl.sourceCode);
    setNoticeMsg(`Loaded starter template for ${tpl.displayName ?? language}.`);
    setSaveState('unsaved');
    void persistWorkspace({
      language,
      filename: tpl.filename,
      sourceCode: tpl.sourceCode,
    });
  };

  const handleAttachToAristotle = (mode: 'error' | 'share') => {
    const currentCode = editorViewRef.current
      ? editorViewRef.current.state.doc.toString()
      : sourceCode;
    const effectiveFilename = filename.trim() || FALLBACK_TEMPLATES[language].filename;
    const exitPhrase = lastRun ? formatExitPhrase(lastRun) : 'not run';

    const attachmentRefId = workspaceId ?? sessionId;
    const attachment: TurnAttachmentInput = {
      kind: 'code',
      refId: attachmentRefId,
      mimeType: 'text/plain',
      textContent: buildCodeAttachmentText({
        refId: attachmentRefId,
        filename: effectiveFilename,
        language,
        sourceCode: currentCode,
        stdinText,
        result: lastRun,
      }),
      caption: `Code: ${effectiveFilename} (${exitPhrase})`,
    };

    let suggestedPrompt: string;
    if (mode === 'error' && lastRun) {
      if (sessionMode === 'AssignmentCoach') {
        suggestedPrompt = `I tried running \`${effectiveFilename}\` and hit this error (${exitPhrase}). Don't write the full solution — help me diagnose what went wrong in my attempt starting from a small hint.`;
      } else {
        suggestedPrompt = `I ran \`${effectiveFilename}\` and got this error (${exitPhrase}). Can you help me trace why this happened?`;
      }
    } else if (sessionMode === 'AssignmentCoach') {
      suggestedPrompt = `Here is my current attempt in \`${effectiveFilename}\` (${exitPhrase}). Don't write the full solution — can you give me a small hint on whether my approach is on the right track?`;
    } else {
      suggestedPrompt = `Can we review my code in \`${effectiveFilename}\` (${exitPhrase}) together?`;
    }

    onAttachCode(attachment, suggestedPrompt);
    setNoticeMsg(`Attached ${effectiveFilename} to tutor chat.`);
  };

  const toolchainWarning = useMemo(() => {
    if (!toolchains) return null;
    const missing: string[] = [];
    if (!toolchains.sandboxPrimitives.bwrap.available) missing.push('bwrap');
    if (!toolchains.sandboxPrimitives.prlimit.available) missing.push('prlimit');
    if (!toolchains.sandboxPrimitives.timeout.available) missing.push('timeout');
    const langStatus = toolchains.languages[language];
    if (langStatus && !langStatus.available) {
      missing.push(...langStatus.missingBinaries);
    }
    if (missing.length === 0) return null;
    return `Missing sandbox/language toolchain binaries: ${missing.join(', ')}. Install them locally to run ${language} code.`;
  }, [toolchains, language]);

  const hasError = isRunError(lastRun);
  const isTimedSim = examLocked ?? sessionMode === 'ExamPrepTimedSimulation';
  const isAssignmentCoach = sessionMode === 'AssignmentCoach';
  const statusMeta = lastRun ? formatRunStatusLabel(lastRun) : null;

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
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <select
            aria-label="Programming language"
            value={language}
            disabled={disabled || running}
            onChange={(e) => handleLanguageChange(e.target.value as CodeLanguage)}
            className="desk-input py-0.5 px-2 text-xs"
          >
            {LANGUAGE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <input
            type="text"
            aria-label="Source filename"
            value={filename}
            maxLength={120}
            disabled={disabled || running}
            onChange={(e) => {
              const nextFilename = e.target.value;
              setFilename(nextFilename);
              stateRef.current.filename = nextFilename;
              setSaveState('unsaved');
              scheduleAutoSave();
            }}
            onBlur={() => {
              if (saveState === 'unsaved') {
                void persistWorkspace();
              }
            }}
            placeholder="main.py"
            className="desk-input py-0.5 px-2 text-xs font-mono-code w-32 sm:w-40"
          />

          <span
            className="px-1.5 py-0.5 rounded text-[11px] font-mono-code shrink-0"
            style={{
              backgroundColor: toolchainWarning
                ? 'var(--accent-amber-soft)'
                : 'var(--accent-emerald-soft)',
              color: toolchainWarning ? 'var(--accent-amber)' : 'var(--accent-emerald)',
            }}
          >
            {toolchainWarning ? 'Toolchain Missing' : 'Sandbox Ready'}
          </span>

          <span
            className="text-[11px] shrink-0"
            style={{ color: 'var(--ink-muted)' }}
            aria-live="polite"
          >
            {loading
              ? 'Loading…'
              : saveState === 'saving'
                ? 'Saving…'
                : saveState === 'saved'
                  ? 'Saved'
                  : saveState === 'unsaved'
                    ? 'Unsaved'
                    : ''}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={disabled || running}
            onClick={handleResetTemplate}
            className="desk-btn-ghost inline-flex items-center gap-1 px-2 py-1 text-xs cursor-pointer"
            title="Reset editor to starter template for selected language"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            Reset Template
          </button>

          <button
            type="button"
            disabled={disabled || running}
            onClick={() => void handleRunCode()}
            className="desk-btn-primary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs cursor-pointer"
            title="Run code in Bubblewrap sandbox (Ctrl/Cmd+Enter)"
          >
            {running ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {running ? 'Running…' : 'Run Code'}
          </button>
        </div>
      </div>

      {/* Toolchain Setup Banner */}
      {toolchainWarning && (
        <div
          role="status"
          className="px-3 py-1.5 border-b flex items-center gap-2 text-xs"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--accent-amber)',
          }}
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{toolchainWarning}</span>
        </div>
      )}

      {/* Assignment Coach Anti-Spoiler Note */}
      {isAssignmentCoach && (
        <div
          className="px-3 py-1.5 border-b flex items-center gap-2 text-[11px]"
          style={{
            backgroundColor: 'var(--accent-indigo-soft)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--ink-secondary)',
          }}
        >
          <ShieldAlert
            className="w-3.5 h-3.5 shrink-0"
            style={{ color: 'var(--accent-indigo)' }}
            aria-hidden="true"
          />
          <span>
            Assignment Coach mode: Aristotle will guide your debugging step-by-step without
            spoiling the solution.
          </span>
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

      {noticeMsg && (
        <div
          role="status"
          className="px-3 py-1.5 text-xs border-b"
          style={{
            backgroundColor: 'var(--accent-emerald-soft)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--accent-emerald)',
          }}
        >
          {noticeMsg}
        </div>
      )}

      {/* CodeMirror 6 Editor Surface */}
      <div
        ref={editorHostRef}
        data-testid="codemirror-editor-host"
        className="flex-1 min-h-[220px] w-full overflow-hidden"
        style={{ backgroundColor: 'var(--bg-canvas)' }}
      />

      {/* Collapsible stdin Input */}
      <div
        className="border-t"
        style={{
          backgroundColor: 'var(--bg-pane-elevated)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <button
          type="button"
          onClick={() => setStdinOpen((v) => !v)}
          className="w-full px-3 py-1.5 flex items-center justify-between text-[11px] font-medium cursor-pointer"
          style={{ color: 'var(--ink-secondary)' }}
        >
          <span className="inline-flex items-center gap-1">
            {stdinOpen ? (
              <ChevronDown className="w-3 h-3" aria-hidden="true" />
            ) : (
              <ChevronRight className="w-3 h-3" aria-hidden="true" />
            )}
            Standard Input (stdin)
            {stdinText.trim().length > 0 && !stdinOpen ? ' · provided' : ''}
          </span>
          <span className="font-mono-code text-[10px]" style={{ color: 'var(--ink-muted)' }}>
            Ctrl/Cmd+Enter to run
          </span>
        </button>

        {stdinOpen && (
          <div className="px-3 pb-2">
            <textarea
              aria-label="Program standard input"
              rows={2}
              value={stdinText}
              disabled={disabled || running}
              onChange={(e) => {
                const nextStdin = e.target.value;
                setStdinText(nextStdin);
                stateRef.current.stdinText = nextStdin;
                setSaveState('unsaved');
                scheduleAutoSave();
              }}
              onBlur={() => {
                if (saveState === 'unsaved') {
                  void persistWorkspace();
                }
              }}
              placeholder="Optional stdin lines passed to your program…"
              className="desk-input study-code-output w-full font-mono-code resize-y"
            />
          </div>
        )}
      </div>

      {/* Execution Output Panel */}
      <div
        className="border-t flex flex-col max-h-[230px]"
        style={{
          backgroundColor: 'var(--bg-pane)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div
          className="px-3 py-1.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{
            backgroundColor: 'var(--bg-pane-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-2">
            <span
              className="inline-flex items-center gap-1.5 text-xs font-medium"
              style={{ color: 'var(--ink-secondary)' }}
            >
              <Terminal className="w-3.5 h-3.5" style={{ color: 'var(--ink-muted)' }} aria-hidden="true" />
              Output
            </span>

            {statusMeta && lastRun && (
              <>
                <span
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono-code font-medium"
                  style={{
                    backgroundColor: statusMeta.isError
                      ? 'var(--accent-amber-soft)'
                      : 'var(--accent-emerald-soft)',
                    color: statusMeta.isError
                      ? 'var(--accent-amber)'
                      : 'var(--accent-emerald)',
                  }}
                >
                  {statusMeta.isError ? (
                    <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                  )}
                  {statusMeta.label}
                </span>

                <span
                  className="inline-flex items-center gap-1 text-[11px] font-mono-code tabular-nums"
                  style={{ color: 'var(--ink-muted)' }}
                >
                  <Clock className="w-3 h-3" aria-hidden="true" />
                  {lastRun.durationMs} ms
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            {lastRun && hasError && !isTimedSim && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => handleAttachToAristotle('error')}
                className="desk-btn-primary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                Ask Aristotle About Error
              </button>
            )}

            {lastRun && !hasError && !isTimedSim && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => handleAttachToAristotle('share')}
                className="desk-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] cursor-pointer"
              >
                <Share2 className="w-3 h-3" aria-hidden="true" />
                Share Code with Aristotle
              </button>
            )}

            {lastRun && isTimedSim && (
              <span
                className="inline-flex items-center gap-1 text-[11px]"
                style={{ color: 'var(--ink-muted)' }}
              >
                <Lock className="w-3 h-3" aria-hidden="true" />
                Timed exam simulation: tutor hints locked
              </span>
            )}
          </div>
        </div>

        <div className="p-3 overflow-y-auto space-y-2 text-xs">
          {!lastRun ? (
            <p className="m-0 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
              Run your code to see sandboxed stdout, stderr, exit code, and timing here.
            </p>
          ) : (
            <>
              {lastRun.stdout.length > 0 && (
                <div>
                  <div
                    className="text-[10px] font-semibold uppercase tracking-wide mb-1"
                    style={{ color: 'var(--ink-muted)' }}
                  >
                    stdout
                  </div>
                  <pre
                    className="study-code-output m-0 p-2 rounded-lg font-mono-code whitespace-pre-wrap break-words"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--ink-primary)',
                    }}
                  >
                    {lastRun.stdout}
                  </pre>
                </div>
              )}

              {lastRun.stderr.length > 0 && (
                <div>
                  <div
                    className="text-[10px] font-semibold uppercase tracking-wide mb-1"
                    style={{ color: 'var(--accent-amber)' }}
                  >
                    stderr
                  </div>
                  <pre
                    className="study-code-output m-0 p-2 rounded-lg font-mono-code whitespace-pre-wrap break-words"
                    style={{
                      backgroundColor: 'var(--accent-amber-soft)',
                      border:
                        '1px solid color-mix(in srgb, var(--accent-amber) 35%, transparent)',
                      color: 'var(--ink-primary)',
                    }}
                  >
                    {lastRun.stderr}
                  </pre>
                </div>
              )}

              {lastRun.stdout.length === 0 && lastRun.stderr.length === 0 && (
                <p className="m-0 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                  (No output produced)
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
