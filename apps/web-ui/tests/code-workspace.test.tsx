import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HydratedSessionDto } from '@aristotle/shared';
import {
  apiClient,
  type GetCodeWorkspaceResponse,
  type RunCodeWorkspaceResponse,
} from '../src/lib/api-client.js';
import { useThemeStore } from '../src/lib/theme-store.js';
import { CodeWorkspacePane } from '../src/components/study-desk/CodeWorkspacePane.js';
import { StudyDeskPage } from '../src/pages/StudyDeskPage.js';

const MOCK_TEMPLATES: GetCodeWorkspaceResponse['templates'] = {
  python: {
    language: 'python',
    displayName: 'Python 3',
    filename: 'main.py',
    sourceCode: 'print("Hello from Python!")\n',
  },
  c: {
    language: 'c',
    displayName: 'C (GCC)',
    filename: 'main.c',
    sourceCode: '#include <stdio.h>\nint main(void) { printf("Hi C\\n"); return 0; }\n',
  },
  cpp: {
    language: 'cpp',
    displayName: 'C++ (G++ 20)',
    filename: 'main.cpp',
    sourceCode: '#include <iostream>\nint main() { std::cout << "Hi C++\\n"; }\n',
  },
  sql: {
    language: 'sql',
    displayName: 'SQL (SQLite)',
    filename: 'query.sql',
    sourceCode: 'SELECT 1 AS ok;\n',
  },
  java: {
    language: 'java',
    displayName: 'Java (OpenJDK)',
    filename: 'Main.java',
    sourceCode: 'public class Main { public static void main(String[] args) {} }\n',
  },
};

const MOCK_TOOLCHAINS: GetCodeWorkspaceResponse['toolchains'] = {
  sandboxReady: true,
  sandboxPrimitives: {
    bwrap: { available: true, path: '/usr/bin/bwrap' },
    prlimit: { available: true, path: '/usr/bin/prlimit' },
    timeout: { available: true, path: '/usr/bin/timeout' },
  },
  languages: {
    python: { available: true, missingBinaries: [] },
    c: { available: true, missingBinaries: [] },
    cpp: { available: true, missingBinaries: [] },
    sql: { available: true, missingBinaries: [] },
    java: { available: true, missingBinaries: [] },
  },
};

function makeInitialWorkspace(
  overrides: Partial<GetCodeWorkspaceResponse> = {}
): GetCodeWorkspaceResponse {
  return {
    id: null,
    sessionId: 'sess-code-1',
    courseId: 'course-1',
    assignmentId: null,
    language: 'python',
    filename: 'main.py',
    sourceCode: MOCK_TEMPLATES.python.sourceCode,
    stdinText: '',
    lastRun: null,
    updatedAt: null,
    persisted: false,
    templates: MOCK_TEMPLATES,
    toolchains: MOCK_TOOLCHAINS,
    ...overrides,
  };
}

beforeEach(() => {
  useThemeStore.getState().setTheme('dark');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('CodeWorkspacePane & Study Desk Code tab', () => {
  it('hydrates initial code, switches language templates cleanly, runs code, and displays stdout + durationMs + exit badge', async () => {
    const getSpy = vi
      .spyOn(apiClient, 'getCodeWorkspace')
      .mockResolvedValue(makeInitialWorkspace());
    const runResult: RunCodeWorkspaceResponse = {
      workspace: {
        id: 'cw-1',
        sessionId: 'sess-code-1',
        courseId: 'course-1',
        assignmentId: null,
        language: 'sql',
        filename: 'query.sql',
        sourceCode: MOCK_TEMPLATES.sql.sourceCode,
        stdinText: '',
        lastRun: {
          stdout: 'query_result=42\n',
          stderr: '',
          exitCode: 0,
          durationMs: 42,
          timedOut: false,
          oomKilled: false,
          ranAt: '2026-11-21T12:00:00.000Z',
        },
        updatedAt: '2026-11-21T12:00:00.000Z',
      },
      result: {
        stdout: 'query_result=42\n',
        stderr: '',
        exitCode: 0,
        durationMs: 42,
        timedOut: false,
        oomKilled: false,
        ranAt: '2026-11-21T12:00:00.000Z',
      },
    };
    const runSpy = vi.spyOn(apiClient, 'runCodeWorkspace').mockResolvedValue(runResult);
    const onAttachCode = vi.fn();

    const { unmount } = render(
      <CodeWorkspacePane
        sessionId="sess-code-1"
        sessionMode="LectureLearning"
        onAttachCode={onAttachCode}
      />
    );

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('sess-code-1');
    });

    // Filename & language hydrated from API
    const filenameInput = screen.getByLabelText(/Source filename/i) as HTMLInputElement;
    expect(filenameInput.value).toBe('main.py');

    // Switch language to SQL while untouched -> auto-loads SQL template & filename
    const langSelect = screen.getByLabelText(/Programming language/i) as HTMLSelectElement;
    fireEvent.change(langSelect, { target: { value: 'sql' } });
    expect(filenameInput.value).toBe('query.sql');

    // Theme toggle updates CodeMirror cleanly
    act(() => {
      useThemeStore.getState().setTheme('light');
    });

    // Click Run Code
    fireEvent.click(screen.getByRole('button', { name: /Run Code/i }));

    await waitFor(() => {
      expect(runSpy).toHaveBeenCalledWith(
        'sess-code-1',
        expect.objectContaining({
          language: 'sql',
          filename: 'query.sql',
          sourceCode: MOCK_TEMPLATES.sql.sourceCode,
        })
      );
    });

    expect(await screen.findByText('Exit 0')).toBeInTheDocument();
    expect(screen.getByText('42 ms')).toBeInTheDocument();
    expect(screen.getByText('query_result=42')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ask Aristotle About Error/i })).not.toBeInTheDocument();

    unmount();
  });

  it('renders "Ask Aristotle About Error" on failing run and invokes onAttachCode with code attachment and Socratic prompt in LectureLearning mode', async () => {
    vi.spyOn(apiClient, 'getCodeWorkspace').mockResolvedValue(makeInitialWorkspace());
    vi.spyOn(apiClient, 'runCodeWorkspace').mockResolvedValue({
      workspace: {
        id: 'cw-err-1',
        sessionId: 'sess-code-1',
        courseId: 'course-1',
        assignmentId: null,
        language: 'python',
        filename: 'main.py',
        sourceCode: 'print(1 / 0)\n',
        stdinText: '',
        lastRun: {
          stdout: '',
          stderr: 'ZeroDivisionError: division by zero',
          exitCode: 1,
          durationMs: 18,
          timedOut: false,
          oomKilled: false,
          ranAt: '2026-11-21T12:01:00.000Z',
        },
        updatedAt: '2026-11-21T12:01:00.000Z',
      },
      result: {
        stdout: '',
        stderr: 'ZeroDivisionError: division by zero',
        exitCode: 1,
        durationMs: 18,
        timedOut: false,
        oomKilled: false,
        ranAt: '2026-11-21T12:01:00.000Z',
      },
    });
    const onAttachCode = vi.fn();

    render(
      <CodeWorkspacePane
        sessionId="sess-code-1"
        sessionMode="LectureLearning"
        onAttachCode={onAttachCode}
      />
    );

    await waitFor(() => {
      expect(screen.getByLabelText(/Source filename/i)).toHaveValue('main.py');
    });

    fireEvent.click(screen.getByRole('button', { name: /Run Code/i }));

    expect(await screen.findByText('Exit 1')).toBeInTheDocument();
    expect(screen.getByText(/ZeroDivisionError: division by zero/)).toBeInTheDocument();

    const askBtn = screen.getByRole('button', { name: /Ask Aristotle About Error/i });
    fireEvent.click(askBtn);

    expect(onAttachCode).toHaveBeenCalledTimes(1);
    const [attachment, prompt] = onAttachCode.mock.calls[0]!;
    expect(attachment).toEqual(
      expect.objectContaining({
        kind: 'code',
        refId: 'cw-err-1',
        mimeType: 'text/plain',
        caption: expect.stringContaining('main.py'),
        textContent: expect.stringContaining('ZeroDivisionError'),
      })
    );
    expect(prompt).toContain('main.py');
    expect(prompt).toContain('exit 1');
  });

  it('shows anti-spoiler coaching indicator and frames error prompt to avoid spoiling solution in AssignmentCoach mode', async () => {
    vi.spyOn(apiClient, 'getCodeWorkspace').mockResolvedValue(
      makeInitialWorkspace({
        id: 'cw-assign-1',
        persisted: true,
        lastRun: {
          stdout: '',
          stderr: 'IndexError: list index out of range',
          exitCode: 1,
          durationMs: 25,
          timedOut: false,
          oomKilled: false,
          ranAt: '2026-11-21T12:02:00.000Z',
        },
      })
    );
    const onAttachCode = vi.fn();

    render(
      <CodeWorkspacePane
        sessionId="sess-code-1"
        sessionMode="AssignmentCoach"
        onAttachCode={onAttachCode}
      />
    );

    expect(
      await screen.findByText(/Assignment Coach mode: Aristotle will guide your debugging step-by-step without spoiling the solution/i)
    ).toBeInTheDocument();

    const askBtn = screen.getByRole('button', { name: /Ask Aristotle About Error/i });
    fireEvent.click(askBtn);

    expect(onAttachCode).toHaveBeenCalledTimes(1);
    const [attachment, prompt] = onAttachCode.mock.calls[0]!;
    expect(attachment.kind).toBe('code');
    expect(attachment.textContent).toContain('IndexError');
    expect(prompt).toMatch(/Don't write the full solution/i);
    expect(prompt).toMatch(/small hint/i);
  });

  it('hides/disables "Ask Aristotle About Error" in ExamPrepTimedSimulation mode', async () => {
    vi.spyOn(apiClient, 'getCodeWorkspace').mockResolvedValue(
      makeInitialWorkspace({
        id: 'cw-sim-1',
        persisted: true,
        lastRun: {
          stdout: '',
          stderr: 'SyntaxError: invalid syntax',
          exitCode: 1,
          durationMs: 12,
          timedOut: false,
          oomKilled: false,
          ranAt: '2026-11-21T12:03:00.000Z',
        },
      })
    );
    const onAttachCode = vi.fn();

    render(
      <CodeWorkspacePane
        sessionId="sess-code-1"
        sessionMode="ExamPrepTimedSimulation"
        onAttachCode={onAttachCode}
      />
    );

    expect(await screen.findByText(/SyntaxError: invalid syntax/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ask Aristotle About Error/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Timed exam simulation/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Run Code/i })).not.toBeDisabled();
  });

  it('enables the Code tab in StudyDeskPage and wires "Ask Aristotle About Error" into composer and WS turn.send', async () => {
    const fakeSession: HydratedSessionDto = {
      id: 'sess-code-ui',
      courseId: 'course-1',
      mode: 'AssignmentCoach',
      stage: 'CoreWork',
      energyLevel: 'Normal',
      status: 'Active',
      targetDurationMin: 45,
      activeFocusSec: 90,
      idleTimeoutSec: 180,
      startedAt: '2026-11-21T10:00:00.000Z',
      lastActivityAt: '2026-11-21T10:01:30.000Z',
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
      code: '2IP90',
      name: 'Programming',
      ects: 5,
      archetype: 'ProgrammingSystems',
      colorHex: '#6366f1',
      targetGrade: 8.0,
      gradingRules: { components: [], passThresholds: [] },
      defaultCodeLanguage: 'python',
      notificationsMuted: false,
      archived: false,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    });
    vi.spyOn(apiClient, 'listAssets').mockResolvedValue([]);
    vi.spyOn(apiClient, 'getCourseConcepts').mockResolvedValue({ nodes: [], edges: [] });
    vi.spyOn(apiClient, 'listAssignments').mockResolvedValue([]);
    vi.spyOn(apiClient, 'getCodeWorkspace').mockResolvedValue(
      makeInitialWorkspace({
        id: 'cw-ui-1',
        sessionId: 'sess-code-ui',
        persisted: true,
        lastRun: {
          stdout: '',
          stderr: 'ZeroDivisionError: division by zero',
          exitCode: 1,
          durationMs: 19,
          timedOut: false,
          oomKilled: false,
          ranAt: '2026-11-21T10:01:00.000Z',
        },
      })
    );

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

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/sessions/sess-code-ui']}>
          <Routes>
            <Route path="/sessions/:sessionId" element={<StudyDeskPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const codeTab = await screen.findByRole('tab', { name: /^Code$/i });
    expect(codeTab).not.toBeDisabled();
    fireEvent.click(codeTab);

    const askBtn = await screen.findByRole('button', { name: /Ask Aristotle About Error/i });
    fireEvent.click(askBtn);

    // Attachment chip & pre-filled anti-spoiler composer prompt appear
    expect(await screen.findByText(/Code: main\.py/i)).toBeInTheDocument();
    const composer = screen.getByPlaceholderText(/Message Aristotle/i) as HTMLTextAreaElement;
    expect(composer.value).toMatch(/Don't write the full solution/i);

    // Send turn -> WS receives turn.send with code attachment
    fireEvent.click(screen.getByRole('button', { name: /^Send$/i }));
    const turnFrame = wsSentPayloads
      .map((raw) => JSON.parse(raw) as { type: string; text?: string; attachments?: Array<{ kind: string }> })
      .find((f) => f.type === 'turn.send');
    expect(turnFrame?.attachments?.[0]?.kind).toBe('code');
    expect(turnFrame?.text).toMatch(/Don't write the full solution/i);
  });
});
