import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  FileText,
  Image as ImageIcon,
  PenTool,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Wrench,
  X,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type {
  ConceptNodeDto,
  HydratedSessionDto,
  SessionProposalDto,
  SessionStage,
  SessionTurnDto,
  TurnAttachmentInput,
  WsServerFrame,
} from '@aristotle/shared';
import {
  SessionWsClient,
  apiClient,
  type MaterialAsset,
  type WsConnectionState,
} from '../lib/api-client.js';
import {
  AcademicProposalCard,
  type AcademicProposalResolutionBody,
} from '../components/study-desk/AcademicProposalCard.js';
import {
  ConceptAgendaDrawer,
  type AgendaConceptItem,
} from '../components/study-desk/ConceptAgendaDrawer.js';
import { PdfSlideViewer } from '../components/study-desk/PdfSlideViewer.js';
import { RichTutorMessage } from '../components/study-desk/RichTutorMessage.js';
import { SessionTopBar } from '../components/study-desk/SessionTopBar.js';
import {
  IDLE_HEARTBEAT_INTERVAL_MS,
  createIdleHeartbeatController,
} from '../components/study-desk/idle-heartbeat.js';

const LazyWhiteboardPane = lazy(() =>
  import('../components/study-desk/WhiteboardPane.js').then((mod) => ({
    default: mod.WhiteboardPane,
  }))
);

const LazyCodeWorkspacePane = lazy(() =>
  import('../components/study-desk/CodeWorkspacePane.js').then((mod) => ({
    default: mod.CodeWorkspacePane,
  }))
);

type LeftWorkspaceTab = 'slides' | 'whiteboard' | 'code';

interface StreamingToolCall {
  callId: string;
  toolName: string;
  argsPreview: string;
  ok: boolean | null;
  summary: string;
}

interface StreamingTurnState {
  turnId: string;
  seq: number;
  text: string;
  thought: string;
  toolCalls: StreamingToolCall[];
}

interface RuntimeErrorBanner {
  code: string;
  message: string;
  recoverable: boolean;
}

function createClientMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function StudyDeskPage() {
  const { sessionId = '' } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();

  const [session, setSession] = useState<HydratedSessionDto | null>(null);
  const [turns, setTurns] = useState<SessionTurnDto[]>([]);
  const [proposals, setProposals] = useState<SessionProposalDto[]>([]);
  const [concepts, setConcepts] = useState<ConceptNodeDto[]>([]);
  const [activeFocusSec, setActiveFocusSec] = useState(0);
  const [autoPausedIdle, setAutoPausedIdle] = useState(false);
  const [hintTier, setHintTier] = useState<number>(0);
  const [activeAssetId, setActiveAssetId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [syncWithAristotle, setSyncWithAristotle] = useState<boolean>(true);
  const [activeLeftTab, setActiveLeftTab] = useState<LeftWorkspaceTab>('slides');
  const [whiteboardMounted, setWhiteboardMounted] = useState<boolean>(false);
  const [codeMounted, setCodeMounted] = useState<boolean>(false);
  const [agendaOpen, setAgendaOpen] = useState<boolean>(false);
  const [leftPanePct, setLeftPanePct] = useState<number>(52);
  const [connectionState, setConnectionState] = useState<WsConnectionState>('idle');
  const [streaming, setStreaming] = useState<StreamingTurnState | null>(null);
  const [thoughtExpanded, setThoughtExpanded] = useState(false);
  const [runtimeError, setRuntimeError] = useState<RuntimeErrorBanner | null>(null);
  const [recommendHandoff, setRecommendHandoff] = useState(false);
  const [ahaNotice, setAhaNotice] = useState<string | null>(null);
  const [composerText, setComposerText] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<TurnAttachmentInput[]>([]);
  const [resolvingProposalId, setResolvingProposalId] = useState<string | null>(null);
  const [resumingSession, setResumingSession] = useState(false);
  const [endingSession, setEndingSession] = useState(false);
  const [handingOff, setHandingOff] = useState(false);

  const wsRef = useRef<SessionWsClient | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const isDraggingDividerRef = useRef(false);

  const sessionQuery = useQuery({
    queryKey: ['session', sessionId],
    queryFn: () => apiClient.getSession(sessionId),
    enabled: Boolean(sessionId),
  });

  const courseId = session?.courseId ?? sessionQuery.data?.courseId ?? '';

  const courseQuery = useQuery({
    queryKey: ['course', courseId],
    queryFn: () => apiClient.getCourse(courseId),
    enabled: Boolean(courseId),
  });

  const assetsQuery = useQuery({
    queryKey: ['course-assets', courseId],
    queryFn: () => apiClient.listAssets(courseId),
    enabled: Boolean(courseId),
  });

  const conceptsQuery = useQuery({
    queryKey: ['course-concepts', courseId],
    queryFn: () => apiClient.getCourseConcepts(courseId),
    enabled: Boolean(courseId),
  });

  const assignmentsQuery = useQuery({
    queryKey: ['course-assignments', courseId],
    queryFn: () => apiClient.listAssignments(courseId),
    enabled: Boolean(courseId && session?.mode === 'AssignmentCoach'),
  });

  const hydrateFromSession = useCallback((hydrated: HydratedSessionDto) => {
    setSession(hydrated);
    setTurns(hydrated.turns ?? []);
    setProposals(hydrated.proposals ?? []);
    setActiveFocusSec(hydrated.activeFocusSec ?? 0);
    setActiveAssetId(hydrated.activeAssetId ?? null);
    setCurrentPage(
      hydrated.activePageNumber && hydrated.activePageNumber >= 1
        ? hydrated.activePageNumber
        : 1
    );
    if (hydrated.status === 'Active') {
      setAutoPausedIdle(false);
      setRuntimeError(null);
    }
  }, []);

  useEffect(() => {
    if (sessionQuery.data) {
      hydrateFromSession(sessionQuery.data);
    }
  }, [sessionQuery.data, hydrateFromSession]);

  useEffect(() => {
    if (conceptsQuery.data?.nodes) {
      setConcepts(conceptsQuery.data.nodes);
    }
  }, [conceptsQuery.data]);

  // Select first PDF asset automatically if none is currently selected for the active course
  useEffect(() => {
    if (!courseId || activeAssetId || !assetsQuery.data) return;
    const firstPdf = assetsQuery.data.find(
      (a) =>
        a.mimeType === 'application/pdf' || a.originalFilename.toLowerCase().endsWith('.pdf')
    );
    if (firstPdf) {
      setActiveAssetId(firstPdf.id);
    }
  }, [courseId, activeAssetId, assetsQuery.data]);

  // Initialize hint tier from linked assignment if present
  useEffect(() => {
    if (!session?.linkedAssignmentId || !assignmentsQuery.data) return;
    const linked = assignmentsQuery.data.find((a) => a.id === session.linkedAssignmentId);
    if (!linked?.hintTiers) return;
    const tiers = Object.values(linked.hintTiers);
    if (tiers.length > 0) {
      setHintTier(Math.max(...tiers));
    }
  }, [session?.linkedAssignmentId, assignmentsQuery.data]);

  // WebSocket lifecycle (also resets all session/course UI state when switching sessions)
  useEffect(() => {
    setSession(null);
    setTurns([]);
    setProposals([]);
    setConcepts([]);
    setActiveFocusSec(0);
    setHintTier(0);
    setActiveAssetId(null);
    setCurrentPage(1);
    setStreaming(null);
    setRuntimeError(null);
    setRecommendHandoff(false);
    setPendingAttachments([]);
    setComposerText('');
    setAutoPausedIdle(false);
    setAhaNotice(null);
    setActiveLeftTab('slides');
    setWhiteboardMounted(false);
    setCodeMounted(false);

    if (!sessionId) return;

    const client = new SessionWsClient(sessionId);
    wsRef.current = client;

    const unsubState = client.subscribeState((state) => {
      setConnectionState(state);
    });

    const unsubFrames = client.subscribe((frame: WsServerFrame) => {
      switch (frame.type) {
        case 'session.snapshot':
          hydrateFromSession(frame.session);
          break;
        case 'turn.started':
          setRuntimeError(null);
          setStreaming({
            turnId: frame.turnId,
            seq: frame.seq,
            text: '',
            thought: '',
            toolCalls: [],
          });
          break;
        case 'turn.delta':
          setStreaming((prev) =>
            prev && prev.turnId === frame.turnId
              ? { ...prev, text: prev.text + frame.textDelta }
              : {
                  turnId: frame.turnId,
                  seq: 0,
                  text: frame.textDelta,
                  thought: '',
                  toolCalls: [],
                }
          );
          break;
        case 'turn.thought':
          setStreaming((prev) =>
            prev && prev.turnId === frame.turnId
              ? { ...prev, thought: prev.thought + frame.thoughtDelta }
              : prev
          );
          break;
        case 'tool.call':
          setStreaming((prev) =>
            prev && prev.turnId === frame.turnId
              ? {
                  ...prev,
                  toolCalls: [
                    ...prev.toolCalls,
                    {
                      callId: frame.callId,
                      toolName: frame.toolName,
                      argsPreview: frame.argsPreview,
                      ok: null,
                      summary: '',
                    },
                  ],
                }
              : prev
          );
          break;
        case 'tool.result':
          setStreaming((prev) =>
            prev && prev.turnId === frame.turnId
              ? {
                  ...prev,
                  toolCalls: prev.toolCalls.map((tc) =>
                    tc.callId === frame.callId
                      ? { ...tc, ok: frame.ok, summary: frame.summary }
                      : tc
                  ),
                }
              : prev
          );
          break;
        case 'turn.completed':
          setStreaming(null);
          setTurns((prev) => {
            if (prev.some((t) => t.id === frame.turn.id)) {
              return prev;
            }
            return [...prev, frame.turn];
          });
          if (frame.recommendHandoff) {
            setRecommendHandoff(true);
          }
          break;
        case 'turn.error':
          setStreaming(null);
          setRuntimeError({
            code: frame.code,
            message: frame.message,
            recoverable: frame.recoverable,
          });
          if (frame.code === 'SUBPROCESS_CRASHED' || frame.code === 'AUTH_REQUIRED') {
            setSession((prev) => (prev ? { ...prev, status: 'Paused' } : prev));
          }
          break;
        case 'proposal.created':
          setProposals((prev) => {
            const exists = prev.some((p) => p.id === frame.proposal.id);
            return exists
              ? prev.map((p) => (p.id === frame.proposal.id ? frame.proposal : p))
              : [...prev, frame.proposal];
          });
          break;
        case 'proposal.resolved':
          setProposals((prev) =>
            prev.map((p) => (p.id === frame.proposal.id ? frame.proposal : p))
          );
          break;
        case 'concept.updated':
          setConcepts((prev) => {
            const exists = prev.some((c) => c.id === frame.concept.id);
            return exists
              ? prev.map((c) => (c.id === frame.concept.id ? frame.concept : c))
              : [...prev, frame.concept];
          });
          setSession((prev) => {
            if (!prev) return prev;
            const existingAgenda = prev.agenda ?? [];
            const existsInAgenda = existingAgenda.some(
              (item) => item.conceptId === frame.concept.id
            );
            const agenda = existsInAgenda
              ? existingAgenda.map((item) =>
                  item.conceptId === frame.concept.id
                    ? { ...item, title: frame.concept.title, status: frame.concept.masteryState }
                    : item
                )
              : [
                  ...existingAgenda,
                  {
                    conceptId: frame.concept.id,
                    title: frame.concept.title,
                    status: frame.concept.masteryState,
                  },
                ];
            return { ...prev, agenda };
          });
          break;
        case 'hint_tier.updated':
          setHintTier(frame.tier);
          break;
        case 'aha.logged':
          setAhaNotice(`Aha! logged: ${frame.entry.studentInsight}`);
          setTimeout(() => setAhaNotice(null), 5000);
          break;
        case 'stage.changed':
          setSession((prev) => (prev ? { ...prev, stage: frame.stage } : prev));
          break;
        case 'timer.tick':
          setActiveFocusSec(frame.activeFocusSec);
          setAutoPausedIdle(frame.autoPausedIdle);
          setSession((prev) => (prev ? { ...prev, status: frame.status } : prev));
          break;
        case 'exam.submitted':
          break;
      }
    });

    client.connect();

    return () => {
      unsubFrames();
      unsubState();
      client.close();
      wsRef.current = null;
    };
  }, [sessionId, hydrateFromSession]);

  // Idle-aware 15s focus timer heartbeat while Active
  useEffect(() => {
    if (session?.status !== 'Active') return;

    const controller = createIdleHeartbeatController({
      intervalMs: IDLE_HEARTBEAT_INTERVAL_MS,
      onHeartbeat: (activeInteraction) => {
        wsRef.current?.send({
          type: 'timer.heartbeat',
          activeInteraction,
        });
      },
    });
    controller.start();
    return () => controller.stop();
  }, [session?.status]);

  // Smooth local 1s timer tick while Active (authoritatively synced by timer.tick frames)
  useEffect(() => {
    if (session?.status !== 'Active') return;
    const id = setInterval(() => {
      setActiveFocusSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [session?.status]);

  // Auto-scroll chat feed when messages or stream advance
  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [turns.length, streaming?.text, proposals.length]);

  const agendaConcepts: AgendaConceptItem[] = useMemo(() => {
    const byId = new Map(concepts.map((c) => [c.id, c]));
    const agenda = session?.agenda ?? [];
    if (agenda.length > 0) {
      return agenda.map((item) => {
        const node = byId.get(item.conceptId);
        return {
          id: item.conceptId,
          title: node?.title ?? item.title,
          masteryState: node?.masteryState ?? item.status,
          sourcePageStart: node?.sourcePageStart ?? null,
          sourcePageEnd: node?.sourcePageEnd ?? null,
          sourceAssetId: node?.sourceAssetId ?? null,
        };
      });
    }
    return concepts.map((node) => ({
      id: node.id,
      title: node.title,
      masteryState: node.masteryState,
      sourcePageStart: node.sourcePageStart ?? null,
      sourcePageEnd: node.sourcePageEnd ?? null,
      sourceAssetId: node.sourceAssetId ?? null,
    }));
  }, [concepts, session?.agenda]);

  const handlePageChange = useCallback(
    (nextPage: number) => {
      setCurrentPage(nextPage);
      if (activeAssetId && syncWithAristotle) {
        wsRef.current?.send({
          type: 'slide.focus',
          assetId: activeAssetId,
          pageNumber: nextPage,
        });
      }
    },
    [activeAssetId, syncWithAristotle]
  );

  const handleSelectAsset = useCallback(
    (assetId: string) => {
      setActiveAssetId(assetId);
      setCurrentPage(1);
      if (syncWithAristotle) {
        wsRef.current?.send({
          type: 'slide.focus',
          assetId,
          pageNumber: 1,
        });
      }
    },
    [syncWithAristotle]
  );

  const handleJumpToSlide = useCallback(
    (pageNumber: number, assetId?: string | null) => {
      setActiveLeftTab('slides');
      if (assetId && assetId !== activeAssetId) {
        setActiveAssetId(assetId);
      }
      setCurrentPage(pageNumber);
      const targetAsset = assetId ?? activeAssetId;
      if (targetAsset && syncWithAristotle) {
        wsRef.current?.send({
          type: 'slide.focus',
          assetId: targetAsset,
          pageNumber,
        });
      }
    },
    [activeAssetId, syncWithAristotle]
  );

  const handleAttachImage = useCallback((attachment: TurnAttachmentInput) => {
    setPendingAttachments((prev) => [...prev, attachment]);
  }, []);

  const handleAttachCode = useCallback(
    (attachment: TurnAttachmentInput, suggestedPrompt?: string) => {
      setPendingAttachments((prev) => [...prev, attachment]);
      if (suggestedPrompt) {
        setComposerText((prev) => (prev.trim().length === 0 ? suggestedPrompt : prev));
      }
    },
    []
  );

  const handleSendTurn = useCallback(
    (e?: FormEvent) => {
      e?.preventDefault();
      if (streaming !== null) return;
      const trimmed = composerText.trim();
      if (!trimmed && pendingAttachments.length === 0) return;
      if (!session || session.status === 'Completed' || session.status === 'Abandoned') return;

      const clientMessageId = createClientMessageId();
      const hasCode = pendingAttachments.some((a) => a.kind === 'code');
      const hasWhiteboard = pendingAttachments.some((a) => a.kind === 'whiteboard');
      const hasSlides = pendingAttachments.some(
        (a) => a.kind === 'slide_crop' || a.kind === 'slide_page'
      );
      const defaultAttachmentPrompt =
        hasCode && !hasWhiteboard && !hasSlides
          ? session.mode === 'AssignmentCoach'
            ? "Please look at my attached code attempt. Don't write the full solution — give me a small debugging hint."
            : 'Please help me examine my attached code and output.'
          : hasWhiteboard && !hasSlides && !hasCode
            ? pendingAttachments.length === 1
              ? 'Please critique my attached whiteboard sketch.'
              : 'Please critique my attached whiteboard sketches.'
            : hasWhiteboard && hasSlides
              ? 'Please examine my attached whiteboard sketch and slide.'
              : `Please examine the attached ${pendingAttachments.length === 1 ? 'study material' : 'study materials'}.`;
      const textToSend = trimmed || defaultAttachmentPrompt;
      const attachmentsToSend = [...pendingAttachments];

      // Optimistically render student message immediately
      const optimisticTurn: SessionTurnDto = {
        id: clientMessageId,
        sessionId: session.id,
        seq: turns.length + 1,
        role: 'student',
        contentMd: textToSend,
        attachments: attachmentsToSend.map((att) => ({
          kind: att.kind,
          mimeType: att.mimeType,
          caption: att.caption ?? '',
        })),
        citations: [],
        toolCalls: [],
        tokenEstimate: Math.max(1, Math.ceil(textToSend.length / 4)),
        createdAt: new Date().toISOString(),
      };

      setTurns((prev) => [...prev, optimisticTurn]);
      setComposerText('');
      setPendingAttachments([]);
      setRuntimeError(null);

      wsRef.current?.send({
        type: 'turn.send',
        clientMessageId,
        text: textToSend,
        ...(attachmentsToSend.length > 0 ? { attachments: attachmentsToSend } : {}),
      });
    },
    [composerText, pendingAttachments, session, streaming, turns.length]
  );

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendTurn();
    }
  };

  const handleResumeSession = useCallback(async () => {
    if (!sessionId || resumingSession) return;
    setResumingSession(true);
    try {
      const resumed = await apiClient.resumeSession(sessionId);
      hydrateFromSession(resumed);
      setRuntimeError(null);
      setAutoPausedIdle(false);
    } catch (err) {
      setRuntimeError({
        code: 'INTERNAL',
        message: err instanceof Error ? err.message : 'Unable to resume session.',
        recoverable: true,
      });
    } finally {
      setResumingSession(false);
    }
  }, [sessionId, resumingSession, hydrateFromSession]);

  const handleTogglePause = useCallback(async () => {
    if (!session) return;
    if (session.status === 'Paused') {
      await handleResumeSession();
      return;
    }
    try {
      const paused = await apiClient.pauseSession(session.id);
      hydrateFromSession(paused);
      setAutoPausedIdle(false);
    } catch {
      wsRef.current?.send({ type: 'timer.pause' });
    }
  }, [session, handleResumeSession, hydrateFromSession]);

  const handleStageChange = useCallback((nextStage: SessionStage) => {
    wsRef.current?.send({
      type: 'session.transition',
      nextStage,
    });
  }, []);

  const handleResolveProposal = useCallback(
    async (proposalId: string, body: AcademicProposalResolutionBody) => {
      if (!sessionId) return;
      setResolvingProposalId(proposalId);
      try {
        const res = await apiClient.resolveProposal(sessionId, proposalId, body);
        setProposals((prev) =>
          prev.map((p) => (p.id === res.proposal.id ? res.proposal : p))
        );
      } catch (err) {
        setRuntimeError({
          code: 'INTERNAL',
          message: err instanceof Error ? err.message : 'Failed to resolve proposal.',
          recoverable: true,
        });
      } finally {
        setResolvingProposalId(null);
      }
    },
    [sessionId]
  );

  const handleEndSession = useCallback(async () => {
    if (!sessionId || endingSession) return;
    setEndingSession(true);
    try {
      const completedConceptIds = agendaConcepts
        .filter((c) => c.masteryState === 'Solid' || c.masteryState === 'ExamReady')
        .map((c) => c.id);
      const courseLabel = courseQuery.data
        ? `${courseQuery.data.code} — ${courseQuery.data.name}`
        : 'Study Session';
      const defaultSummary = [
        `## Session Wrap-Up (${courseLabel})`,
        `- Active Focus Time: ${Math.floor(activeFocusSec / 60)}m ${activeFocusSec % 60}s`,
        `- Turns Completed: ${turns.length}`,
        `- Concepts Solidified: ${completedConceptIds.length}`,
      ].join('\n');

      const ended = await apiClient.endSession(sessionId, {
        summaryMd: session?.summaryMd || defaultSummary,
        completedConceptIds,
      });
      hydrateFromSession(ended);
      setStreaming(null);
    } catch (err) {
      setRuntimeError({
        code: 'INTERNAL',
        message: err instanceof Error ? err.message : 'Unable to wrap up session.',
        recoverable: true,
      });
    } finally {
      setEndingSession(false);
    }
  }, [
    sessionId,
    endingSession,
    agendaConcepts,
    courseQuery.data,
    activeFocusSec,
    turns.length,
    session?.summaryMd,
    hydrateFromSession,
  ]);

  const handleHandoffPart2 = useCallback(async () => {
    if (!sessionId || handingOff) return;
    setHandingOff(true);
    try {
      const part2 = await apiClient.handoffSessionPart2(sessionId);
      setRecommendHandoff(false);
      navigate(`/sessions/${part2.id}`);
    } catch (err) {
      setRuntimeError({
        code: 'INTERNAL',
        message: err instanceof Error ? err.message : 'Unable to start Part 2 session.',
        recoverable: true,
      });
    } finally {
      setHandingOff(false);
    }
  }, [sessionId, handingOff, navigate]);

  // Resizable split divider handlers (constrained to 35%..70%)
  const handleDividerPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    isDraggingDividerRef.current = true;
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handleDividerPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDraggingDividerRef.current || !splitContainerRef.current) return;
    const rect = splitContainerRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((e.clientX - rect.left) / rect.width) * 100;
    setLeftPanePct(Math.max(35, Math.min(70, pct)));
  };

  const handleDividerPointerUp = () => {
    isDraggingDividerRef.current = false;
  };

  if (sessionQuery.isLoading && !session) {
    return (
      <div className="desk-pane p-8 text-sm" style={{ color: 'var(--ink-muted)' }}>
        Opening Study Desk session…
      </div>
    );
  }

  if (sessionQuery.isError && !session) {
    return (
      <div className="desk-pane p-8 space-y-3">
        <p className="text-sm font-medium">Session not found.</p>
        <Link
          to="/"
          className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs no-underline"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          Back to Dashboard
        </Link>
      </div>
    );
  }

  if (!session) return null;

  const assets: MaterialAsset[] = assetsQuery.data ?? [];
  const isCompleted = session.status === 'Completed' || session.status === 'Abandoned';
  const showRecoveryBanner =
    Boolean(runtimeError) ||
    (session.status === 'Paused' && !autoPausedIdle && !isCompleted);

  return (
    <div className="flex flex-col gap-3">
      {/* Top Bar */}
      <SessionTopBar
        courseCode={courseQuery.data?.code ?? session.courseId}
        courseName={courseQuery.data?.name}
        mode={session.mode}
        hintTier={hintTier}
        stage={session.stage}
        activeFocusSec={activeFocusSec}
        status={session.status}
        autoPausedIdle={autoPausedIdle}
        onTogglePause={() => void handleTogglePause()}
        onEndSession={() => void handleEndSession()}
        onStageChange={handleStageChange}
        onToggleAgenda={() => setAgendaOpen((o) => !o)}
        agendaOpen={agendaOpen}
        connectionState={connectionState}
        endingSession={endingSession}
      />

      {/* Resizable Split Desk */}
      <div
        ref={splitContainerRef}
        className="flex flex-col lg:flex-row min-h-[560px] lg:h-[calc(100vh-11.5rem)] gap-3 lg:gap-0"
      >
        {/* Left Pane: PDF Slides + Phase 2 Tabs */}
        <section
          aria-label="Study material workspace"
          className="desk-pane flex flex-col min-h-[420px] lg:min-h-0 overflow-hidden"
          style={{ flexBasis: `${leftPanePct}%`, flexShrink: 0 }}
        >
          {/* Left Pane Tabs */}
          <div
            role="tablist"
            aria-label="Study workspace tabs"
            className="px-3 pt-2 border-b flex items-center gap-1.5"
            style={{
              backgroundColor: 'var(--bg-pane-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeLeftTab === 'slides'}
              onClick={() => setActiveLeftTab('slides')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-t-lg cursor-pointer transition-colors ${
                activeLeftTab === 'slides' ? 'border-b-2' : 'hover:opacity-90'
              }`}
              style={
                activeLeftTab === 'slides'
                  ? {
                      borderColor: 'var(--accent-indigo)',
                      color: 'var(--accent-indigo)',
                      backgroundColor: 'var(--bg-pane)',
                    }
                  : {
                      color: 'var(--ink-muted)',
                    }
              }
            >
              <FileText className="w-3.5 h-3.5" aria-hidden="true" />
              PDF Slides
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeLeftTab === 'whiteboard'}
              onClick={() => {
                setWhiteboardMounted(true);
                setActiveLeftTab('whiteboard');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-t-lg cursor-pointer transition-colors ${
                activeLeftTab === 'whiteboard' ? 'border-b-2' : 'hover:opacity-90'
              }`}
              style={
                activeLeftTab === 'whiteboard'
                  ? {
                      borderColor: 'var(--accent-indigo)',
                      color: 'var(--accent-indigo)',
                      backgroundColor: 'var(--bg-pane)',
                    }
                  : {
                      color: 'var(--ink-muted)',
                    }
              }
            >
              <PenTool className="w-3.5 h-3.5" aria-hidden="true" />
              Whiteboard
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeLeftTab === 'code'}
              onClick={() => {
                setCodeMounted(true);
                setActiveLeftTab('code');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-t-lg cursor-pointer transition-colors ${
                activeLeftTab === 'code' ? 'border-b-2' : 'hover:opacity-90'
              }`}
              style={
                activeLeftTab === 'code'
                  ? {
                      borderColor: 'var(--accent-indigo)',
                      color: 'var(--accent-indigo)',
                      backgroundColor: 'var(--bg-pane)',
                    }
                  : {
                      color: 'var(--ink-muted)',
                    }
              }
            >
              <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
              Code
            </button>
          </div>

          <div className={activeLeftTab === 'slides' ? 'flex-1 flex flex-col min-h-0' : 'hidden'}>
            <PdfSlideViewer
              assets={assets}
              activeAssetId={activeAssetId}
              pageNumber={currentPage}
              onSelectAsset={handleSelectAsset}
              onPageChange={handlePageChange}
              onAttachImage={handleAttachImage}
              syncWithAristotle={syncWithAristotle}
              onToggleSync={setSyncWithAristotle}
            />
          </div>

          {whiteboardMounted && (
            <div
              className={
                activeLeftTab === 'whiteboard' ? 'flex-1 flex flex-col min-h-0' : 'hidden'
              }
            >
              <Suspense
                fallback={
                  <div
                    className="flex-1 flex items-center justify-center p-8 text-xs"
                    style={{ color: 'var(--ink-muted)' }}
                  >
                    Loading whiteboard canvas…
                  </div>
                }
              >
                <LazyWhiteboardPane
                  sessionId={session.id}
                  onAttachImage={handleAttachImage}
                  disabled={isCompleted}
                  visible={activeLeftTab === 'whiteboard'}
                />
              </Suspense>
            </div>
          )}

          {codeMounted && (
            <div
              className={activeLeftTab === 'code' ? 'flex-1 flex flex-col min-h-0' : 'hidden'}
            >
              <Suspense
                fallback={
                  <div
                    className="flex-1 flex items-center justify-center p-8 text-xs"
                    style={{ color: 'var(--ink-muted)' }}
                  >
                    Loading code workspace…
                  </div>
                }
              >
                <LazyCodeWorkspacePane
                  sessionId={session.id}
                  sessionMode={session.mode}
                  defaultLanguage={courseQuery.data?.defaultCodeLanguage ?? 'python'}
                  onAttachCode={handleAttachCode}
                  disabled={isCompleted}
                  visible={activeLeftTab === 'code'}
                />
              </Suspense>
            </div>
          )}
        </section>

        {/* Drag Divider (desktop) */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize study panes"
          aria-valuenow={Math.round(leftPanePct)}
          aria-valuemin={35}
          aria-valuemax={70}
          tabIndex={0}
          onPointerDown={handleDividerPointerDown}
          onPointerMove={handleDividerPointerMove}
          onPointerUp={handleDividerPointerUp}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') setLeftPanePct((p) => Math.max(35, p - 2));
            if (e.key === 'ArrowRight') setLeftPanePct((p) => Math.min(70, p + 2));
          }}
          className="hidden lg:flex w-3 shrink-0 items-center justify-center cursor-col-resize group select-none"
        >
          <span
            className="w-1 h-12 rounded-full transition-colors group-hover:opacity-100 opacity-50"
            style={{ backgroundColor: 'var(--border-strong)' }}
          />
        </div>

        {/* Right Pane: Tutor Chat, Agenda, Proposals, Recovery, Composer */}
        <section
          aria-label="Aristotle tutor chat"
          className="desk-pane flex-1 flex flex-col min-w-0 min-h-[460px] lg:min-h-0 overflow-hidden"
        >
          {/* Concept Agenda Drawer */}
          <ConceptAgendaDrawer
            concepts={agendaConcepts}
            open={agendaOpen}
            onToggle={() => setAgendaOpen((o) => !o)}
            onJumpToPage={handleJumpToSlide}
          />

          {/* Crash / Disconnect Recovery Banner */}
          {showRecoveryBanner && (
            <div
              role="alert"
              className="px-4 py-3 border-b flex flex-wrap items-center justify-between gap-3"
              style={{
                backgroundColor: 'var(--accent-amber-soft)',
                borderColor: 'color-mix(in srgb, var(--accent-amber) 35%, transparent)',
              }}
            >
              <div className="flex items-start gap-2 text-xs">
                <AlertTriangle
                  className="w-4 h-4 mt-0.5 shrink-0"
                  style={{ color: 'var(--accent-amber)' }}
                  aria-hidden="true"
                />
                <div>
                  <p className="font-semibold" style={{ color: 'var(--ink-primary)' }}>
                    Session paused — Reconnect tutor runtime
                  </p>
                  <p style={{ color: 'var(--ink-secondary)' }}>
                    {runtimeError?.message ??
                      'Your focus timer and transcript are safely preserved. Resume to continue.'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={resumingSession}
                onClick={() => void handleResumeSession()}
                className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${resumingSession ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                {resumingSession ? 'Reconnecting…' : 'Resume Session'}
              </button>
            </div>
          )}

          {/* Part 2 Context Handoff Banner */}
          {recommendHandoff && !isCompleted && (
            <div
              role="status"
              className="px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs"
              style={{
                backgroundColor: 'var(--accent-indigo-soft)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <span style={{ color: 'var(--ink-primary)' }}>
                Long session context reached. Hand off cleanly to keep Aristotle sharp.
              </span>
              <button
                type="button"
                disabled={handingOff}
                onClick={() => void handleHandoffPart2()}
                className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1 text-xs cursor-pointer"
              >
                Continue in Fresh Session (Part 2)
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Aha Notice */}
          {ahaNotice && (
            <div
              role="status"
              className="px-4 py-2 border-b flex items-center gap-2 text-xs"
              style={{
                backgroundColor: 'var(--accent-emerald-soft)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--accent-emerald)',
              }}
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{ahaNotice}</span>
            </div>
          )}

          {/* Message Feed */}
          <div ref={chatScrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
            {turns.length === 0 && !streaming && !isCompleted && (
              <div
                className="desk-pane-subtle p-4 text-xs space-y-1.5"
                style={{ color: 'var(--ink-secondary)' }}
              >
                <p className="font-medium text-sm" style={{ color: 'var(--ink-primary)' }}>
                  Aristotle is ready
                </p>
                <p>
                  Ask about any theorem, proof step, or exercise—or crop a region from the slides
                  on the left to examine it together.
                </p>
              </div>
            )}

            {turns.map((turn) => {
              const isStudent = turn.role === 'student';
              const turnAttachments = Array.isArray(turn.attachments) ? turn.attachments : [];

              return (
                <div
                  key={turn.id}
                  className={`flex flex-col ${isStudent ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[92%] rounded-xl px-3.5 py-2.5 ${
                      isStudent ? '' : 'w-full'
                    }`}
                    style={
                      isStudent
                        ? {
                            backgroundColor: 'var(--accent-indigo-soft)',
                            border:
                              '1px solid color-mix(in srgb, var(--accent-indigo) 35%, transparent)',
                            color: 'var(--ink-primary)',
                          }
                        : {
                            backgroundColor: 'var(--bg-pane-elevated)',
                            border: '1px solid var(--border-subtle)',
                            color: 'var(--ink-primary)',
                          }
                    }
                  >
                    <div
                      className="text-[11px] font-semibold mb-1 uppercase tracking-wide"
                      style={{ color: isStudent ? 'var(--accent-indigo)' : 'var(--ink-muted)' }}
                    >
                      {isStudent ? 'You' : turn.role === 'system' ? 'System' : 'Aristotle'}
                    </div>

                    {turnAttachments.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mb-2">
                        {turnAttachments.map((att, idx) => (
                          <span
                            key={`${turn.id}-att-${idx}`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px]"
                            style={{
                              backgroundColor: 'var(--bg-canvas)',
                              border: '1px solid var(--border-subtle)',
                              color: 'var(--ink-secondary)',
                            }}
                          >
                            {att.kind === 'code' ? (
                              <Code2 className="w-3 h-3" aria-hidden="true" />
                            ) : (
                              <ImageIcon className="w-3 h-3" aria-hidden="true" />
                            )}
                            {typeof att.caption === 'string' && att.caption
                              ? att.caption
                              : String(att.kind ?? 'attachment')}
                          </span>
                        ))}
                      </div>
                    )}

                    {isStudent ? (
                      <p className="text-sm whitespace-pre-wrap m-0 leading-relaxed">
                        {turn.contentMd}
                      </p>
                    ) : (
                      <RichTutorMessage
                        markdown={turn.contentMd}
                        onJumpToSlide={(page) => handleJumpToSlide(page)}
                      />
                    )}
                  </div>
                </div>
              );
            })}

            {/* In-Flight Streaming Tutor Turn */}
            {streaming && (
              <div
                className="rounded-xl px-3.5 py-3 space-y-2"
                style={{
                  backgroundColor: 'var(--bg-pane-elevated)',
                  border: '1px solid color-mix(in srgb, var(--accent-indigo) 40%, var(--border-subtle))',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="text-[11px] font-semibold uppercase tracking-wide"
                    style={{ color: 'var(--accent-indigo)' }}
                  >
                    Aristotle · Thinking…
                  </span>
                  <button
                    type="button"
                    onClick={() => wsRef.current?.send({ type: 'turn.cancel' })}
                    className="desk-btn-secondary inline-flex items-center gap-1 px-2 py-0.5 text-[11px] cursor-pointer"
                  >
                    <Square className="w-2.5 h-2.5" aria-hidden="true" />
                    Stop
                  </button>
                </div>

                {streaming.thought && (
                  <div
                    className="rounded-lg p-2 text-xs"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setThoughtExpanded((v) => !v)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer"
                      style={{ color: 'var(--ink-muted)' }}
                    >
                      {thoughtExpanded ? (
                        <ChevronDown className="w-3 h-3" />
                      ) : (
                        <ChevronRight className="w-3 h-3" />
                      )}
                      <Brain className="w-3 h-3" aria-hidden="true" />
                      Reasoning trace
                    </button>
                    {thoughtExpanded && (
                      <p
                        className="mt-1.5 whitespace-pre-wrap font-mono-code text-[11px] m-0"
                        style={{ color: 'var(--ink-muted)' }}
                      >
                        {streaming.thought}
                      </p>
                    )}
                  </div>
                )}

                {streaming.toolCalls.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {streaming.toolCalls.map((tc) => (
                      <span
                        key={tc.callId}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono-code"
                        style={{
                          backgroundColor:
                            tc.ok === null
                              ? 'var(--accent-sky-soft)'
                              : tc.ok
                                ? 'var(--accent-emerald-soft)'
                                : 'var(--accent-amber-soft)',
                          color:
                            tc.ok === null
                              ? 'var(--accent-sky)'
                              : tc.ok
                                ? 'var(--accent-emerald)'
                                : 'var(--accent-amber)',
                        }}
                        title={tc.summary || tc.argsPreview}
                      >
                        <Wrench className="w-3 h-3" aria-hidden="true" />
                        {tc.toolName}
                      </span>
                    ))}
                  </div>
                )}

                {streaming.text ? (
                  <RichTutorMessage
                    markdown={streaming.text}
                    onJumpToSlide={(page) => handleJumpToSlide(page)}
                  />
                ) : (
                  <p className="text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
                    Drafting response…
                  </p>
                )}
              </div>
            )}

            {/* Staged Academic Proposals */}
            {proposals.length > 0 && (
              <div className="space-y-2.5 pt-1" aria-label="Academic proposals">
                <p
                  className="text-[11px] font-semibold uppercase tracking-wider m-0"
                  style={{ color: 'var(--ink-muted)' }}
                >
                  Academic Proposals
                </p>
                {proposals.map((proposal) => (
                  <AcademicProposalCard
                    key={proposal.id}
                    proposal={proposal}
                    disabled={resolvingProposalId === proposal.id}
                    onResolve={(id, body) => void handleResolveProposal(id, body)}
                  />
                ))}
              </div>
            )}

            {/* Wrap-Up Summary & Export Card */}
            {isCompleted && (
              <div
                className="desk-pane-subtle p-4 space-y-3"
                style={{
                  borderColor: 'color-mix(in srgb, var(--accent-emerald) 45%, var(--border-subtle))',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-2">
                    <CheckCircle2
                      className="w-4 h-4"
                      style={{ color: 'var(--accent-emerald)' }}
                      aria-hidden="true"
                    />
                    <h2 className="text-sm font-semibold m-0">Session Wrap-Up Completed</h2>
                  </div>
                  <Link
                    to={`/courses/${session.courseId}`}
                    className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs no-underline"
                  >
                    <ArrowLeft className="w-3 h-3" aria-hidden="true" />
                    Back to Course
                  </Link>
                </div>

                {session.summaryMd && (
                  <RichTutorMessage
                    markdown={session.summaryMd}
                    onJumpToSlide={(page) => handleJumpToSlide(page)}
                  />
                )}

                {session.markdownExportPath && (
                  <div
                    className="p-2.5 rounded-lg text-xs"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <span className="font-medium" style={{ color: 'var(--ink-muted)' }}>
                      Markdown Study Note Export:{' '}
                    </span>
                    <code className="font-mono-code break-all" style={{ color: 'var(--accent-emerald)' }}>
                      {session.markdownExportPath}
                    </code>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Pending Crop/Page Attachment Chips */}
          {pendingAttachments.length > 0 && (
            <div
              className="px-4 py-2 border-t flex flex-wrap items-center gap-2"
              style={{
                backgroundColor: 'var(--bg-pane-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              {pendingAttachments.map((att, index) => (
                <div
                  key={`${att.refId ?? att.kind}-${index}`}
                  className="inline-flex items-center gap-2 pl-1.5 pr-2 py-1 rounded-lg text-xs"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    border: '1px solid var(--border-strong)',
                  }}
                >
                  {att.base64Data ? (
                    <img
                      src={`data:${att.mimeType};base64,${att.base64Data}`}
                      alt={att.caption || 'Slide attachment'}
                      className="w-7 h-7 object-cover rounded"
                    />
                  ) : att.kind === 'code' ? (
                    <Code2 className="w-4 h-4" style={{ color: 'var(--accent-indigo)' }} />
                  ) : (
                    <ImageIcon className="w-4 h-4" style={{ color: 'var(--accent-sky)' }} />
                  )}
                  <span className="max-w-[180px] truncate" style={{ color: 'var(--ink-secondary)' }}>
                    {att.caption || att.kind}
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove attachment ${att.caption || index + 1}`}
                    onClick={() =>
                      setPendingAttachments((prev) => prev.filter((_, i) => i !== index))
                    }
                    className="hover:opacity-80 cursor-pointer"
                    style={{ color: 'var(--ink-muted)' }}
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Chat Composer */}
          <form
            onSubmit={handleSendTurn}
            className="p-3 border-t flex items-end gap-2"
            style={{
              backgroundColor: 'var(--bg-pane-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <textarea
              rows={2}
              value={composerText}
              onChange={(e) => setComposerText(e.target.value)}
              onKeyDown={handleComposerKeyDown}
              placeholder="Message Aristotle..."
              disabled={isCompleted}
              className="desk-input flex-1 resize-none text-sm"
            />
            <button
              type="submit"
              disabled={
                isCompleted ||
                streaming !== null ||
                (!composerText.trim() && pendingAttachments.length === 0)
              }
              className="desk-btn-primary inline-flex items-center gap-1.5 px-4 py-2.5 text-xs cursor-pointer shrink-0"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              Send
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
