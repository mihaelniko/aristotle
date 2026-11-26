import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Code2,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Lock,
  PenTool,
  RefreshCw,
  Save,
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
  type ExamAttemptDetailResponse,
  type MaterialAsset,
  type RecordExamPostmortemResponse,
  type SyntheticExamQuestion,
  type WsConnectionState,
} from '../lib/api-client.js';
import { PostMortemPanel } from '../components/exam/PostMortemPanel.js';
import { ProvenanceBadge } from '../components/exam/ProvenanceBadge.js';
import { TimedExamBanner } from '../components/exam/TimedExamBanner.js';
import { BrandMark } from '../components/BrandMark.js';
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
import { EndSessionConfirmModal } from '../components/study-desk/EndSessionConfirmModal.js';
import {
  IDLE_HEARTBEAT_INTERVAL_MS,
  createIdleHeartbeatController,
} from '../components/study-desk/idle-heartbeat.js';
import {
  MAX_STUDY_TEXT_SCALE,
  MIN_STUDY_TEXT_SCALE,
  useStudyTextSizeStore,
} from '../lib/study-text-size-store.js';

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

type LeftWorkspaceTab = 'slides' | 'exam_paper' | 'whiteboard' | 'code';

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
  const queryClient = useQueryClient();
  const textScale = useStudyTextSizeStore((s) => s.scale);
  const increaseTextSize = useStudyTextSizeStore((s) => s.increase);
  const decreaseTextSize = useStudyTextSizeStore((s) => s.decrease);
  const resetTextSize = useStudyTextSizeStore((s) => s.reset);

  const [session, setSession] = useState<HydratedSessionDto | null>(null);
  const [attemptDetail, setAttemptDetail] = useState<ExamAttemptDetailResponse | null>(null);
  const [examDraftAnswers, setExamDraftAnswers] = useState<Record<string, string>>({});
  const [savingDraftAnswers, setSavingDraftAnswers] = useState(false);
  const [draftSavedNotice, setDraftSavedNotice] = useState<string | null>(null);
  const [submittingExam, setSubmittingExam] = useState(false);
  const [postMortemOpen, setPostMortemOpen] = useState(false);
  const [turns, setTurns] = useState<SessionTurnDto[]>([]);
  const [proposals, setProposals] = useState<SessionProposalDto[]>([]);
  const [concepts, setConcepts] = useState<ConceptNodeDto[]>([]);
  const [activeFocusSec, setActiveFocusSec] = useState(0);
  const [autoPausedIdle, setAutoPausedIdle] = useState(false);
  const [hintTier, setHintTier] = useState<number>(0);
  const [activeAssetId, setActiveAssetId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [examPaperPage, setExamPaperPage] = useState<number>(1);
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
  const [pausingSession, setPausingSession] = useState(false);
  const [endingSession, setEndingSession] = useState(false);
  const [endSessionConfirmOpen, setEndSessionConfirmOpen] = useState(false);
  const [handingOff, setHandingOff] = useState(false);

  const wsRef = useRef<SessionWsClient | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isDraggingDividerRef = useRef(false);
  const hydratedAttemptIdRef = useRef<string | null>(null);
  const defaultExamTabAppliedRef = useRef<string | null>(null);
  const hasAutoOpenedAgendaRef = useRef(false);

  const sessionQuery = useQuery({
    queryKey: ['session', sessionId],
    queryFn: () => apiClient.getSession(sessionId),
    enabled: Boolean(sessionId),
    refetchOnWindowFocus: false,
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

  const linkedAttemptId = session?.linkedAttemptId ?? sessionQuery.data?.linkedAttemptId ?? null;

  const examAttemptQuery = useQuery({
    queryKey: ['exam-attempt', linkedAttemptId],
    queryFn: () => apiClient.getExamAttempt(linkedAttemptId!),
    enabled: Boolean(linkedAttemptId),
  });

  useEffect(() => {
    if (examAttemptQuery.data) {
      setAttemptDetail(examAttemptQuery.data);
      if (hydratedAttemptIdRef.current !== examAttemptQuery.data.attempt.id) {
        hydratedAttemptIdRef.current = examAttemptQuery.data.attempt.id;
        const rawAnswers = examAttemptQuery.data.attempt.answers ?? {};
        const nextDrafts: Record<string, string> = {};
        for (const [k, v] of Object.entries(rawAnswers)) {
          if (typeof v === 'string') {
            nextDrafts[k] = v;
          }
        }
        setExamDraftAnswers(nextDrafts);
      }
      if (examAttemptQuery.data.attempt.status !== 'InProgress') {
        setPostMortemOpen(true);
      }
    }
  }, [examAttemptQuery.data]);

  const effectiveSessionMode = session?.mode ?? sessionQuery.data?.mode ?? null;
  const isTimedExamSession = effectiveSessionMode === 'ExamPrepTimedSimulation';
  const isCoachedExamSession = effectiveSessionMode === 'ExamPrepCoached';
  const linkedAttempt = attemptDetail?.attempt ?? null;
  const linkedExam = attemptDetail?.exam ?? null;
  const pastExamSourceAsset =
    linkedAttempt?.provenance === 'PastExam' && attemptDetail?.sourceAsset?.kind === 'PastExam'
      ? attemptDetail.sourceAsset
      : null;
  const hasExamPaper = Boolean(attemptDetail?.syntheticPaper || pastExamSourceAsset);
  // Fail-closed while attempt details are loading during TimedSimulation so slides can NEVER leak!
  const isExamLocked = Boolean(
    isTimedExamSession && (!linkedAttempt || linkedAttempt.status === 'InProgress')
  );
  const effectiveAllowedAids = linkedExam?.allowedAids ?? 'ClosedBook';
  const isSlidesLocked = isExamLocked && effectiveAllowedAids === 'ClosedBook';
  const isFormulaSheetOnly = isExamLocked && effectiveAllowedAids === 'FormulaSheet';

  // Default to Exam Paper tab once when entering a locked ClosedBook PastExam or Synthetic TimedSimulation
  useEffect(() => {
    if (!linkedAttempt || !isSlidesLocked || !hasExamPaper) return;
    if (defaultExamTabAppliedRef.current === linkedAttempt.id) return;
    defaultExamTabAppliedRef.current = linkedAttempt.id;
    setActiveLeftTab('exam_paper');
  }, [linkedAttempt, isSlidesLocked, hasExamPaper]);

  const hydrateFromSession = useCallback((hydrated: HydratedSessionDto) => {
    setSession(hydrated);
    setTurns(hydrated.turns ?? []);
    setProposals(hydrated.proposals ?? []);
    setActiveFocusSec(hydrated.activeFocusSec ?? 0);
    setActiveAssetId((prev) => hydrated.activeAssetId ?? prev ?? null);
    setCurrentPage((prev) =>
      hydrated.activePageNumber && hydrated.activePageNumber >= 1
        ? hydrated.activePageNumber
        : prev || 1
    );
    if (
      hydrated.status === 'Active' ||
      hydrated.status === 'Completed' ||
      hydrated.status === 'Abandoned'
    ) {
      setAutoPausedIdle(false);
      setRuntimeError(null);
    }
    if (hydrated.status === 'Completed' || hydrated.status === 'Abandoned') {
      setEndSessionConfirmOpen(false);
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

  // Enforce ClosedBook slide lock immediately if activeAssetId was ever populated
  useEffect(() => {
    if (isSlidesLocked && activeAssetId !== null) {
      setActiveAssetId(null);
    } else if (
      isFormulaSheetOnly &&
      activeAssetId !== null &&
      activeAssetId !== linkedExam?.formulaSheetAssetId
    ) {
      setActiveAssetId(linkedExam?.formulaSheetAssetId ?? null);
    }
  }, [isSlidesLocked, isFormulaSheetOnly, activeAssetId, linkedExam?.formulaSheetAssetId]);

  // Select first PDF asset automatically if none is currently selected for the active course
  // NEVER auto-select slides while ClosedBook exam proctor lock is active!
  useEffect(() => {
    if (!courseId || activeAssetId || !assetsQuery.data || isSlidesLocked) return;
    if (isFormulaSheetOnly) {
      const sheetId = linkedExam?.formulaSheetAssetId;
      if (sheetId && assetsQuery.data.some((a) => a.id === sheetId)) {
        setActiveAssetId(sheetId);
      }
      return;
    }
    const firstPdf = assetsQuery.data.find(
      (a) =>
        a.mimeType === 'application/pdf' || a.originalFilename.toLowerCase().endsWith('.pdf')
    );
    if (firstPdf) {
      setActiveAssetId(firstPdf.id);
    }
  }, [
    courseId,
    activeAssetId,
    assetsQuery.data,
    isSlidesLocked,
    isFormulaSheetOnly,
    linkedExam?.formulaSheetAssetId,
  ]);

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
    hydratedAttemptIdRef.current = null;
    defaultExamTabAppliedRef.current = null;
    hasAutoOpenedAgendaRef.current = false;
    setSession(null);
    setAttemptDetail(null);
    setExamDraftAnswers({});
    setDraftSavedNotice(null);
    setPostMortemOpen(false);
    setTurns([]);
    setProposals([]);
    setConcepts([]);
    setActiveFocusSec(0);
    setHintTier(0);
    setActiveAssetId(null);
    setCurrentPage(1);
    setExamPaperPage(1);
    setStreaming(null);
    setRuntimeError(null);
    setRecommendHandoff(false);
    setPendingAttachments([]);
    setComposerText('');
    setAutoPausedIdle(false);
    setPausingSession(false);
    setEndSessionConfirmOpen(false);
    setAhaNotice(null);
    setActiveLeftTab('slides');
    setWhiteboardMounted(false);
    setCodeMounted(false);

    if (!sessionId) return;

    let wsActive = true;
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
          if (!hasAutoOpenedAgendaRef.current) {
            hasAutoOpenedAgendaRef.current = true;
            setAgendaOpen(true);
          }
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
          void queryClient.invalidateQueries({
            queryKey: ['course-concepts', frame.concept.courseId],
          });
          void queryClient.invalidateQueries({
            queryKey: ['concept-detail', frame.concept.id],
          });
          void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
          void queryClient.invalidateQueries({ queryKey: ['gamification'] });
          void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
          break;
        case 'hint_tier.updated':
          setHintTier(frame.tier);
          break;
        case 'aha.logged':
          setAhaNotice(`Aha! logged: ${frame.entry.studentInsight}`);
          setTimeout(() => setAhaNotice(null), 5000);
          void queryClient.invalidateQueries({ queryKey: ['aha'] });
          void queryClient.invalidateQueries({ queryKey: ['gamification'] });
          void queryClient.invalidateQueries({ queryKey: ['concept-detail'] });
          void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
          void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
          break;
        case 'stage.changed':
          setSession((prev) => (prev ? { ...prev, stage: frame.stage } : prev));
          if (frame.stage === 'WrapUp') {
            void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
            void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
            void queryClient.invalidateQueries({ queryKey: ['gamification'] });
            void queryClient.invalidateQueries({ queryKey: ['catchup'] });
          }
          break;
        case 'timer.tick':
          setActiveFocusSec(frame.activeFocusSec);
          setAutoPausedIdle(frame.autoPausedIdle);
          setSession((prev) => (prev ? { ...prev, status: frame.status } : prev));
          break;
        case 'exam.submitted':
          if (frame.attemptId) {
            void apiClient
              .getExamAttempt(frame.attemptId)
              .then((fresh) => {
                if (!wsActive) return;
                setAttemptDetail(fresh);
                setPostMortemOpen(true);
                void queryClient.invalidateQueries({ queryKey: ['exam-attempt', frame.attemptId] });
              })
              .catch(() => {});
          }
          break;
      }
    });

    client.connect();

    return () => {
      wsActive = false;
      unsubFrames();
      unsubState();
      client.close();
      wsRef.current = null;
    };
  }, [sessionId, hydrateFromSession, queryClient]);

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

  // Auto-grow composer textarea smoothly up to 180px
  useEffect(() => {
    const ta = composerTextareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(180, Math.max(40, ta.scrollHeight))}px`;
  }, [composerText, textScale]);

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

  const agendaSolidCount = useMemo(
    () =>
      agendaConcepts.filter(
        (c) => c.masteryState === 'Solid' || c.masteryState === 'ExamReady'
      ).length,
    [agendaConcepts]
  );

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
      if (isSlidesLocked) return;
      if (isFormulaSheetOnly && assetId !== linkedExam?.formulaSheetAssetId) return;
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
    [isSlidesLocked, isFormulaSheetOnly, linkedExam?.formulaSheetAssetId, syncWithAristotle]
  );

  const handleJumpToSlide = useCallback(
    (pageNumber: number, assetId?: string | null) => {
      if (isSlidesLocked) return;
      if (
        isFormulaSheetOnly &&
        assetId &&
        assetId !== linkedExam?.formulaSheetAssetId
      ) {
        return;
      }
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
    [
      isSlidesLocked,
      isFormulaSheetOnly,
      linkedExam?.formulaSheetAssetId,
      activeAssetId,
      syncWithAristotle,
    ]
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

  const handlePauseSession = useCallback(async () => {
    if (!session || session.status === 'Paused' || pausingSession) return;
    setPausingSession(true);
    try {
      const paused = await apiClient.pauseSession(session.id);
      hydrateFromSession(paused);
      setAutoPausedIdle(false);
    } catch {
      wsRef.current?.send({ type: 'timer.pause' });
    } finally {
      setPausingSession(false);
    }
  }, [session, pausingSession, hydrateFromSession]);

  const handleTogglePause = useCallback(async () => {
    if (!session) return;
    if (session.status === 'Paused') {
      await handleResumeSession();
      return;
    }
    await handlePauseSession();
  }, [session, handleResumeSession, handlePauseSession]);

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
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['gamification'] });
      if (ended.courseId) {
        void queryClient.invalidateQueries({ queryKey: ['course-concepts', ended.courseId] });
      }
      void queryClient.invalidateQueries({ queryKey: ['concept-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['aha'] });
      void queryClient.invalidateQueries({ queryKey: ['catchup'] });
      void queryClient.invalidateQueries({ queryKey: ['learner-profile'] });
    } catch (err) {
      setRuntimeError({
        code: 'INTERNAL',
        message: err instanceof Error ? err.message : 'Unable to wrap up session.',
        recoverable: true,
      });
    } finally {
      setEndingSession(false);
      setEndSessionConfirmOpen(false);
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
    queryClient,
  ]);

  const handlePauseInstead = useCallback(async () => {
    if (!session) return;
    if (session.status !== 'Paused') {
      await handlePauseSession();
    }
    setEndSessionConfirmOpen(false);
  }, [session, handlePauseSession]);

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

  const handleCheckpointAnswers = useCallback(async () => {
    if (!linkedAttempt || linkedAttempt.status !== 'InProgress' || savingDraftAnswers) return;
    setSavingDraftAnswers(true);
    setDraftSavedNotice(null);
    try {
      const res = await apiClient.checkpointExamAttemptAnswers(linkedAttempt.id, {
        answers: examDraftAnswers,
        timeSpentSec: activeFocusSec,
      });
      setAttemptDetail((prev) => (prev ? { ...prev, attempt: res.attempt } : prev));
      setDraftSavedNotice('Answers checkpointed.');
      setTimeout(() => setDraftSavedNotice(null), 2500);
    } catch (err) {
      setRuntimeError({
        code: 'INTERNAL',
        message: err instanceof Error ? err.message : 'Unable to checkpoint exam answers.',
        recoverable: true,
      });
    } finally {
      setSavingDraftAnswers(false);
    }
  }, [linkedAttempt, savingDraftAnswers, examDraftAnswers, activeFocusSec]);

  const handleSubmitExamAttempt = useCallback(
    async (elapsedSec: number) => {
      if (!linkedAttempt || submittingExam) return;
      setSubmittingExam(true);
      try {
        const res = await apiClient.submitExamAttempt(linkedAttempt.id, {
          answers: examDraftAnswers,
          timeSpentSec: elapsedSec,
        });
        setAttemptDetail((prev) => (prev ? { ...prev, attempt: res.attempt } : prev));
        setPostMortemOpen(true);
        void queryClient.invalidateQueries({ queryKey: ['exam-attempt', linkedAttempt.id] });
        if (linkedExam) {
          void queryClient.invalidateQueries({ queryKey: ['exam-blueprint', linkedExam.id] });
        }
      } catch (err) {
        setRuntimeError({
          code: 'INTERNAL',
          message: err instanceof Error ? err.message : 'Unable to submit exam attempt.',
          recoverable: true,
        });
      } finally {
        setSubmittingExam(false);
      }
    },
    [linkedAttempt, submittingExam, examDraftAnswers, queryClient, linkedExam]
  );

  const handleFinishCoachedAttempt = useCallback(async () => {
    if (!linkedAttempt) return;
    if (linkedAttempt.status === 'InProgress') {
      await handleSubmitExamAttempt(activeFocusSec);
      return;
    }
    setPostMortemOpen((prev) => !prev);
  }, [linkedAttempt, handleSubmitExamAttempt, activeFocusSec]);

  const handlePostMortemSaved = useCallback(
    (result: RecordExamPostmortemResponse) => {
      setAttemptDetail((prev) => (prev ? { ...prev, attempt: result.attempt } : prev));
      if (result.downgradedConcepts.length > 0) {
        setConcepts((prev) => {
          const map = new Map(prev.map((c) => [c.id, c]));
          for (const downgraded of result.downgradedConcepts) {
            map.set(downgraded.id, downgraded);
          }
          return Array.from(map.values());
        });
      }
      if (courseId) {
        void queryClient.invalidateQueries({ queryKey: ['course-concepts', courseId] });
      }
      if (linkedExam) {
        void queryClient.invalidateQueries({ queryKey: ['exam-blueprint', linkedExam.id] });
      }
      void queryClient.invalidateQueries({ queryKey: ['exams'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['gamification'] });
      void queryClient.invalidateQueries({ queryKey: ['concept-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['aha'] });
      void queryClient.invalidateQueries({ queryKey: ['catchup'] });
      void queryClient.invalidateQueries({ queryKey: ['learner-profile'] });
    },
    [courseId, linkedExam, queryClient]
  );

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
      <div className="flex-1 flex items-center justify-center p-8 text-sm" style={{ color: 'var(--ink-muted)' }}>
        Opening Study Desk session…
      </div>
    );
  }

  if (sessionQuery.isError && !session) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <div className="desk-pane p-6 max-w-sm w-full space-y-3">
          <p className="text-sm font-medium m-0">Session not found.</p>
          <Link
            to="/"
            className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs no-underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Back to Dashboard
          </Link>
        </div>
      </div>
    );
  }

  if (!session) return null;

  const assets: MaterialAsset[] = assetsQuery.data ?? [];
  const visibleAssets: MaterialAsset[] = isSlidesLocked
    ? []
    : isFormulaSheetOnly
      ? assets.filter((a) => a.id === linkedExam?.formulaSheetAssetId)
      : assets;
  const syntheticPaper = attemptDetail?.syntheticPaper ?? null;
  const syntheticQuestions: SyntheticExamQuestion[] = Array.isArray(
    syntheticPaper?.paper?.questions
  )
    ? syntheticPaper.paper.questions
    : [];
  const showTimedBanner = Boolean(isTimedExamSession && linkedAttempt && linkedExam);
  const showCoachedBanner = Boolean(isCoachedExamSession && linkedAttempt && linkedExam);
  const showPostMortemPanel = Boolean(
    linkedAttempt &&
      (linkedAttempt.status !== 'InProgress' || linkedAttempt.mode === 'CoachedWalkthrough') &&
      postMortemOpen
  );
  const isCompleted = session.status === 'Completed' || session.status === 'Abandoned';
  const showRecoveryBanner =
    Boolean(runtimeError) ||
    (session.status === 'Paused' && !autoPausedIdle && !isCompleted);

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Flush Session Top Bar */}
      <SessionTopBar
        courseId={session.courseId}
        courseCode={courseQuery.data?.code ?? session.courseId}
        courseName={courseQuery.data?.name}
        mode={session.mode}
        hintTier={hintTier}
        stage={session.stage}
        activeFocusSec={activeFocusSec}
        status={session.status}
        autoPausedIdle={autoPausedIdle}
        onTogglePause={() => void handleTogglePause()}
        onEndSession={() => setEndSessionConfirmOpen(true)}
        onStageChange={handleStageChange}
        onToggleAgenda={() => setAgendaOpen((o) => !o)}
        agendaOpen={agendaOpen}
        agendaCount={agendaConcepts.length}
        agendaSolidCount={agendaSolidCount}
        textScale={textScale}
        minTextScale={MIN_STUDY_TEXT_SCALE}
        maxTextScale={MAX_STUDY_TEXT_SCALE}
        onDecreaseTextSize={decreaseTextSize}
        onIncreaseTextSize={increaseTextSize}
        onResetTextSize={resetTextSize}
        connectionState={connectionState}
        endingSession={endingSession}
      />

      {/* Timed Exam Proctor Banner */}
      {showTimedBanner && linkedAttempt && linkedExam && (
        <TimedExamBanner
          exam={linkedExam}
          attempt={linkedAttempt}
          sourceFilename={attemptDetail?.sourceAsset?.originalFilename}
          sourceLectures={syntheticPaper?.sourceLectures}
          sourceSummary={syntheticPaper?.title}
          submitting={submittingExam}
          onSubmitExam={(elapsedSec) => void handleSubmitExamAttempt(elapsedSec)}
          onOpenPostMortem={() => setPostMortemOpen((prev) => !prev)}
        />
      )}

      {/* Coached Walkthrough Exam Banner */}
      {showCoachedBanner && linkedAttempt && linkedExam && (
        <section
          aria-label="Coached exam walkthrough banner"
          data-testid="coached-exam-banner"
          className="px-4 py-2 border-b flex flex-wrap items-center justify-between gap-3 shrink-0"
          style={{
            backgroundColor: 'var(--bg-pane-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="text-xs font-semibold" style={{ color: 'var(--ink-primary)' }}>
              {linkedExam.title}
            </span>
            <ProvenanceBadge
              provenance={linkedAttempt.provenance}
              sourceFilename={attemptDetail?.sourceAsset?.originalFilename}
              sourceLectures={syntheticPaper?.sourceLectures}
              sourceSummary={syntheticPaper?.title}
              compact
            />
            <span
              className="text-[11px] px-1.5 py-0.5 rounded font-medium"
              style={{
                backgroundColor:
                  linkedAttempt.status === 'Graded'
                    ? 'var(--accent-emerald-soft)'
                    : linkedAttempt.status === 'Submitted'
                      ? 'var(--accent-sky-soft)'
                      : 'var(--accent-primary-soft)',
                color:
                  linkedAttempt.status === 'Graded'
                    ? 'var(--accent-emerald)'
                    : linkedAttempt.status === 'Submitted'
                      ? 'var(--accent-sky)'
                      : 'var(--accent-primary)',
              }}
            >
              Coached Walkthrough · {linkedAttempt.status}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={submittingExam}
              onClick={() => void handleFinishCoachedAttempt()}
              className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1 text-xs cursor-pointer"
            >
              <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
              {submittingExam
                ? 'Finishing…'
                : linkedAttempt.status === 'InProgress'
                  ? 'Finish & Record Post-Mortem'
                  : postMortemOpen
                    ? 'Hide Error Post-Mortem'
                    : linkedAttempt.status === 'Graded'
                      ? 'View Error Post-Mortem'
                      : 'Open Error Post-Mortem'}
            </button>
            <Link
              to={`/exams/${linkedExam.id}`}
              className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs no-underline"
            >
              Exam Hub
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </Link>
          </div>
        </section>
      )}

      {/* Post-Submit / Coached Structured Error Post-Mortem Panel */}
      {showPostMortemPanel && linkedAttempt && (
        <div
          className="border-b max-h-[45vh] overflow-y-auto px-4 py-4 shrink-0"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <PostMortemPanel
            attempt={linkedAttempt}
            examTitle={linkedExam?.title}
            courseId={session.courseId}
            concepts={concepts}
            syntheticPaper={syntheticPaper}
            sourceFilename={attemptDetail?.sourceAsset?.originalFilename}
            sourceLectures={syntheticPaper?.sourceLectures}
            sourceSummary={syntheticPaper?.title}
            onSaved={handlePostMortemSaved}
          />
        </div>
      )}

      {/* Full-Bleed Edge-to-Edge Resizable Split Desk */}
      <div
        ref={splitContainerRef}
        data-testid="study-desk-workspace"
        data-text-scale={textScale.toFixed(1)}
        style={{ '--study-text-scale': String(textScale) } as CSSProperties}
        className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden"
      >
        {/* Left Pane: PDF Slides / Exam Paper / Whiteboard / Code */}
        <section
          aria-label="Study material workspace"
          className="flex flex-col min-h-[380px] lg:min-h-0 overflow-hidden border-b lg:border-b-0"
          style={{
            flexBasis: `${leftPanePct}%`,
            flexShrink: 0,
            backgroundColor: 'var(--bg-pane)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          {/* Slim Left Pane Tabs */}
          <div
            role="tablist"
            aria-label="Study workspace tabs"
            className="h-10 px-2 border-b flex items-center gap-0.5 shrink-0 overflow-x-auto"
            style={{
              backgroundColor: 'var(--bg-rail)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeLeftTab === 'slides'}
              onClick={() => setActiveLeftTab('slides')}
              className="relative h-full inline-flex items-center gap-1.5 px-3 text-xs font-medium cursor-pointer transition-colors shrink-0"
              style={{
                color:
                  activeLeftTab === 'slides' ? 'var(--ink-primary)' : 'var(--ink-muted)',
              }}
            >
              {isSlidesLocked ? (
                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <FileText className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              PDF Slides
              {activeLeftTab === 'slides' && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-1.5 bottom-0 h-[2px] rounded-full"
                  style={{ backgroundColor: 'var(--accent-primary)' }}
                />
              )}
            </button>

            {hasExamPaper && (
              <button
                type="button"
                role="tab"
                aria-selected={activeLeftTab === 'exam_paper'}
                onClick={() => setActiveLeftTab('exam_paper')}
                className="relative h-full inline-flex items-center gap-1.5 px-3 text-xs font-medium cursor-pointer transition-colors shrink-0"
                style={{
                  color:
                    activeLeftTab === 'exam_paper' ? 'var(--ink-primary)' : 'var(--ink-muted)',
                }}
              >
                <ClipboardList className="w-3.5 h-3.5" aria-hidden="true" />
                Exam Paper
                {activeLeftTab === 'exam_paper' && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-1.5 bottom-0 h-[2px] rounded-full"
                    style={{ backgroundColor: 'var(--accent-primary)' }}
                  />
                )}
              </button>
            )}

            <button
              type="button"
              role="tab"
              aria-selected={activeLeftTab === 'whiteboard'}
              onClick={() => {
                setWhiteboardMounted(true);
                setActiveLeftTab('whiteboard');
              }}
              className="relative h-full inline-flex items-center gap-1.5 px-3 text-xs font-medium cursor-pointer transition-colors shrink-0"
              style={{
                color:
                  activeLeftTab === 'whiteboard' ? 'var(--ink-primary)' : 'var(--ink-muted)',
              }}
            >
              <PenTool className="w-3.5 h-3.5" aria-hidden="true" />
              Whiteboard
              {activeLeftTab === 'whiteboard' && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-1.5 bottom-0 h-[2px] rounded-full"
                  style={{ backgroundColor: 'var(--accent-primary)' }}
                />
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeLeftTab === 'code'}
              onClick={() => {
                setCodeMounted(true);
                setActiveLeftTab('code');
              }}
              className="relative h-full inline-flex items-center gap-1.5 px-3 text-xs font-medium cursor-pointer transition-colors shrink-0"
              style={{
                color:
                  activeLeftTab === 'code' ? 'var(--ink-primary)' : 'var(--ink-muted)',
              }}
            >
              <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
              Code
              {activeLeftTab === 'code' && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-1.5 bottom-0 h-[2px] rounded-full"
                  style={{ backgroundColor: 'var(--accent-primary)' }}
                />
              )}
            </button>
          </div>

          <div className={activeLeftTab === 'slides' ? 'flex-1 flex flex-col min-h-0' : 'hidden'}>
            {isSlidesLocked ? (
              <div
                data-testid="proctor-slides-locked"
                className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3"
              >
                <div
                  className="w-11 h-11 rounded-lg flex items-center justify-center"
                  style={{
                    backgroundColor: 'var(--accent-amber-soft)',
                    color: 'var(--accent-amber)',
                  }}
                >
                  <Lock className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="space-y-1 max-w-sm">
                  <h2 className="text-sm font-semibold m-0">Slides Locked (Closed Book)</h2>
                  <p className="text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
                    Submit your exam to unlock lecture slides and grading.
                  </p>
                </div>
                {hasExamPaper && (
                  <button
                    type="button"
                    onClick={() => setActiveLeftTab('exam_paper')}
                    className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
                  >
                    <ClipboardList className="w-3.5 h-3.5" aria-hidden="true" />
                    Open Exam Paper
                  </button>
                )}
              </div>
            ) : (
              <>
                {isFormulaSheetOnly && (
                  <div
                    role="status"
                    className="px-3 py-1.5 border-b flex items-center gap-2 text-xs shrink-0"
                    style={{
                      backgroundColor: 'var(--accent-amber-soft)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--accent-amber)',
                    }}
                  >
                    <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Formula Sheet Only — Course slides are locked until submission. Only your
                      designated Formula Sheet is accessible.
                    </span>
                  </div>
                )}
                <PdfSlideViewer
                  assets={visibleAssets}
                  activeAssetId={activeAssetId}
                  pageNumber={currentPage}
                  onSelectAsset={handleSelectAsset}
                  onPageChange={handlePageChange}
                  onAttachImage={handleAttachImage}
                  syncWithAristotle={syncWithAristotle}
                  onToggleSync={setSyncWithAristotle}
                />
              </>
            )}
          </div>

          {hasExamPaper && (
            <div
              data-testid="exam-paper-panel"
              className={
                activeLeftTab === 'exam_paper'
                  ? 'flex-1 flex flex-col min-h-0 overflow-hidden'
                  : 'hidden'
              }
            >
              {syntheticPaper ? (
                <>
                  <div
                    className="px-4 py-2 border-b flex flex-wrap items-center justify-between gap-2 shrink-0"
                    style={{
                      backgroundColor: 'var(--bg-pane)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <ProvenanceBadge
                        provenance="Synthetic"
                        sourceLectures={syntheticPaper.sourceLectures}
                        sourceSummary={syntheticPaper.title}
                      />
                      <span className="text-xs font-semibold truncate">{syntheticPaper.title}</span>
                    </div>

                    {linkedAttempt?.status === 'InProgress' && (
                      <div className="flex items-center gap-2">
                        {draftSavedNotice && (
                          <span className="text-[11px]" style={{ color: 'var(--accent-emerald)' }}>
                            {draftSavedNotice}
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={savingDraftAnswers}
                          onClick={() => void handleCheckpointAnswers()}
                          className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs cursor-pointer"
                        >
                          <Save className="w-3 h-3" aria-hidden="true" />
                          {savingDraftAnswers ? 'Saving…' : 'Save Draft'}
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex-1 overflow-y-auto p-4 space-y-4">
                    {syntheticQuestions.map((q) => (
                      <div key={q.ref} className="desk-pane-subtle p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-mono-code font-semibold" style={{ color: 'var(--accent-primary)' }}>
                            {q.ref}
                            {q.format ? ` · ${q.format}` : ''}
                          </span>
                          <span className="font-mono-code tabular-nums" style={{ color: 'var(--ink-muted)' }}>
                            {q.points} pts
                          </span>
                        </div>

                        <RichTutorMessage markdown={q.prompt_md} />

                        {!isExamLocked && q.source_citations.length > 0 && (
                          <p className="text-[11px] m-0" style={{ color: 'var(--ink-muted)' }}>
                            Grounded sources: {q.source_citations.join(' · ')}
                          </p>
                        )}

                        <label className="block space-y-1 text-xs">
                          <span className="wb-field-label">Your Answer ({q.ref})</span>
                          <textarea
                            rows={3}
                            value={examDraftAnswers[q.ref] ?? ''}
                            disabled={linkedAttempt?.status !== 'InProgress'}
                            onChange={(e) =>
                              setExamDraftAnswers((prev) => ({ ...prev, [q.ref]: e.target.value }))
                            }
                            placeholder="Draft your proof, derivation, or final answer here…"
                            className="desk-input study-exam-answer w-full resize-y"
                          />
                        </label>
                      </div>
                    ))}
                  </div>
                </>
              ) : pastExamSourceAsset ? (
                <>
                  <div
                    className="px-4 py-2 border-b flex flex-wrap items-center justify-between gap-2 shrink-0"
                    style={{
                      backgroundColor: 'var(--bg-pane)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <ProvenanceBadge
                        provenance="PastExam"
                        sourceFilename={pastExamSourceAsset.originalFilename}
                      />
                      <span className="text-xs font-semibold truncate">
                        {pastExamSourceAsset.originalFilename}
                      </span>
                    </div>
                    {isExamLocked && (
                      <span
                        className="inline-flex items-center gap-1 text-[11px]"
                        style={{ color: 'var(--ink-muted)' }}
                      >
                        <Lock className="w-3 h-3" aria-hidden="true" />
                        Exam paper (read-only during timed simulation)
                      </span>
                    )}
                  </div>
                  <PdfSlideViewer
                    assets={[pastExamSourceAsset]}
                    activeAssetId={pastExamSourceAsset.id}
                    pageNumber={examPaperPage}
                    onPageChange={setExamPaperPage}
                    onAttachImage={isExamLocked ? undefined : handleAttachImage}
                    syncWithAristotle={false}
                  />
                </>
              ) : null}
            </div>
          )}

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
                  examLocked={isExamLocked}
                  defaultLanguage={courseQuery.data?.defaultCodeLanguage ?? 'python'}
                  onAttachCode={handleAttachCode}
                  disabled={isCompleted}
                  visible={activeLeftTab === 'code'}
                />
              </Suspense>
            </div>
          )}
        </section>

        {/* Flush Hairline Drag Divider (desktop) */}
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
          className="hidden lg:flex w-[5px] shrink-0 items-stretch justify-center cursor-col-resize group select-none"
          style={{ backgroundColor: 'var(--bg-pane)' }}
        >
          <span
            className="w-px h-full transition-colors group-hover:w-[2px]"
            style={{ backgroundColor: 'var(--border-subtle)' }}
          />
        </div>

        {/* Right Pane: Editorial Tutor Chat, Agenda, Proposals, Recovery, Composer */}
        <section
          aria-label="Aristotle tutor chat"
          className="flex-1 flex flex-col min-w-0 min-h-[420px] lg:min-h-0 overflow-hidden"
          style={{ backgroundColor: 'var(--bg-pane)' }}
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
              className="px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-3 shrink-0"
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
                  <p className="font-semibold m-0" style={{ color: 'var(--ink-primary)' }}>
                    Session paused — Reconnect tutor runtime
                  </p>
                  <p className="m-0 mt-0.5" style={{ color: 'var(--ink-secondary)' }}>
                    {runtimeError?.message ??
                      'Your focus timer and transcript are safely preserved. Resume to continue.'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={resumingSession}
                onClick={() => void handleResumeSession()}
                className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1 text-xs cursor-pointer"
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
              className="px-4 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-xs shrink-0"
              style={{
                backgroundColor: 'var(--accent-primary-soft)',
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
                className="desk-btn-primary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs cursor-pointer"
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
              className="px-4 py-2 border-b flex items-center gap-2 text-xs shrink-0"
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

          {/* Editorial Card-Free Message Feed */}
          <div ref={chatScrollRef} className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-6">
            {turns.length === 0 && !streaming && !isCompleted && (
              <div className="py-8 max-w-md space-y-2.5">
                <div className="flex items-center gap-2">
                  <BrandMark size={20} />
                  <p className="font-semibold text-sm m-0" style={{ color: 'var(--ink-primary)' }}>
                    Aristotle is ready
                  </p>
                </div>
                <p className="study-secondary-text leading-relaxed m-0" style={{ color: 'var(--ink-secondary)' }}>
                  Ask about any theorem, proof step, or exercise—or crop a region from the slides
                  on the left to examine it together.
                </p>
              </div>
            )}

            {turns.map((turn) => {
              const isStudent = turn.role === 'student';
              const turnAttachments = Array.isArray(turn.attachments) ? turn.attachments : [];

              if (isStudent) {
                return (
                  <div key={turn.id} className="flex flex-col items-end">
                    <div
                      className="max-w-[85%] rounded-lg px-3.5 py-2.5"
                      style={{
                        backgroundColor: 'var(--bg-pane-elevated)',
                        border: '1px solid var(--border-subtle)',
                        color: 'var(--ink-primary)',
                      }}
                    >
                      <div
                        className="text-[11px] font-medium mb-1"
                        style={{ color: 'var(--ink-muted)' }}
                      >
                        You
                      </div>

                      {turnAttachments.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 mb-2">
                          {turnAttachments.map((att, idx) => (
                            <span
                              key={`${turn.id}-att-${idx}`}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px]"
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

                      <p className="study-student-message whitespace-pre-wrap m-0 leading-relaxed">
                        {turn.contentMd}
                      </p>
                    </div>
                  </div>
                );
              }

              return (
                <div key={turn.id} className="space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="w-1.5 h-1.5 rounded-full"
                      style={{
                        backgroundColor:
                          turn.role === 'system' ? 'var(--ink-muted)' : 'var(--accent-primary)',
                      }}
                      aria-hidden="true"
                    />
                    <span
                      className="text-xs font-medium"
                      style={{ color: 'var(--ink-secondary)' }}
                    >
                      {turn.role === 'system' ? 'System' : 'Aristotle'}
                    </span>
                  </div>

                  {turnAttachments.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mb-1.5">
                      {turnAttachments.map((att, idx) => (
                        <span
                          key={`${turn.id}-att-${idx}`}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px]"
                          style={{
                            backgroundColor: 'var(--bg-pane-elevated)',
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

                  <RichTutorMessage
                    markdown={turn.contentMd}
                    onJumpToSlide={(page) => handleJumpToSlide(page)}
                  />
                </div>
              );
            })}

            {/* In-Flight Streaming Tutor Turn (Editorial, card-free) */}
            {streaming && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="inline-flex items-center gap-1.5 text-xs font-medium"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full animate-pulse"
                      style={{ backgroundColor: 'var(--accent-primary)' }}
                      aria-hidden="true"
                    />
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
                    className="pl-3 border-l-2 py-1 text-xs"
                    style={{ borderColor: 'var(--border-strong)' }}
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
                        className="study-trace-text mt-1.5 whitespace-pre-wrap font-mono-code m-0"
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
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono-code"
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
              <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }} aria-label="Academic proposals">
                <p
                  className="text-xs font-medium m-0"
                  style={{ color: 'var(--ink-secondary)' }}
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
                  borderLeft: '2px solid var(--accent-emerald)',
                  borderColor: 'color-mix(in srgb, var(--accent-emerald) 35%, var(--border-subtle))',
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
                    className="p-2.5 rounded text-xs"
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

          {/* Unified Auto-Growing Workbench Composer */}
          <form
            onSubmit={handleSendTurn}
            className="px-4 sm:px-5 py-3 border-t shrink-0"
            style={{
              backgroundColor: 'var(--bg-pane)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div
              className="rounded-lg border transition-colors"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-strong)',
              }}
            >
              {/* Pending Crop/Page/Code Attachments inside Composer */}
              {pendingAttachments.length > 0 && (
                <div
                  className="px-2.5 py-2 border-b flex flex-wrap items-center gap-1.5"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {pendingAttachments.map((att, index) => (
                    <div
                      key={`${att.refId ?? att.kind}-${index}`}
                      className="inline-flex items-center gap-1.5 pl-1 pr-2 py-0.5 rounded text-xs"
                      style={{
                        backgroundColor: 'var(--bg-pane-elevated)',
                        border: '1px solid var(--border-subtle)',
                      }}
                    >
                      {att.base64Data ? (
                        <img
                          src={`data:${att.mimeType};base64,${att.base64Data}`}
                          alt={att.caption || 'Slide attachment'}
                          className="w-6 h-6 object-cover rounded-sm"
                        />
                      ) : att.kind === 'code' ? (
                        <Code2 className="w-3.5 h-3.5" style={{ color: 'var(--accent-primary)' }} />
                      ) : (
                        <ImageIcon className="w-3.5 h-3.5" style={{ color: 'var(--accent-sky)' }} />
                      )}
                      <span className="max-w-[180px] truncate text-[11px]" style={{ color: 'var(--ink-secondary)' }}>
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
                        <X className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <textarea
                ref={composerTextareaRef}
                rows={1}
                value={composerText}
                onChange={(e) => setComposerText(e.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder="Message Aristotle..."
                disabled={isCompleted}
                className="study-composer-input w-full bg-transparent border-0 outline-none resize-none px-3 pt-2.5 pb-1.5 leading-relaxed"
                style={{
                  color: 'var(--ink-primary)',
                  minHeight: '40px',
                  maxHeight: '180px',
                }}
              />

              <div className="px-2.5 pb-2 flex items-center justify-between gap-2">
                <span className="text-[11px] hidden sm:inline-flex items-center gap-1.5" style={{ color: 'var(--ink-muted)' }}>
                  <kbd className="wb-kbd">↵</kbd>
                  <span>send</span>
                  <span aria-hidden="true">·</span>
                  <kbd className="wb-kbd">⇧↵</kbd>
                  <span>newline</span>
                </span>
                <button
                  type="submit"
                  disabled={
                    isCompleted ||
                    streaming !== null ||
                    (!composerText.trim() && pendingAttachments.length === 0)
                  }
                  className="desk-btn-primary ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer shrink-0"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  Send
                </button>
              </div>
            </div>
          </form>
        </section>
      </div>

      <EndSessionConfirmModal
        open={endSessionConfirmOpen && !isCompleted}
        isPaused={session.status === 'Paused'}
        endingSession={endingSession}
        pausingSession={pausingSession}
        onCancel={() => setEndSessionConfirmOpen(false)}
        onPauseInstead={() => void handlePauseInstead()}
        onConfirmEnd={() => void handleEndSession()}
      />
    </div>
  );
}
