import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  EXAM_FORMAT_TAGS,
  SYNTHETIC_EXAM_DIFFICULTIES,
  type AssetKind,
  type ExamAttemptMode,
  type ExamAttemptProvenance,
  type MasteryState,
  type SyntheticExamDifficulty,
} from '@aristotle/shared';
import {
  ArrowLeft,
  Calendar,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  ExternalLink,
  FileDown,
  FileText,
  FlaskConical,
  Lock,
  Play,
  Plus,
  ShieldAlert,
  Sparkles,
  Target,
  Upload,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { PostMortemPanel } from '../components/exam/PostMortemPanel.js';
import { ProvenanceBadge } from '../components/exam/ProvenanceBadge.js';
import {
  apiClient,
  type ExamCheatSheetResponse,
  type SyntheticExamScope,
} from '../lib/api-client.js';

const MASTERY_COLOR: Record<MasteryState, string> = {
  Untouched: 'var(--mastery-untouched)',
  Exposed: 'var(--mastery-exposed)',
  Shaky: 'var(--mastery-shaky)',
  Solid: 'var(--mastery-solid)',
  ExamReady: 'var(--mastery-exam-ready)',
};

const PAST_EXAM_UPLOAD_KINDS: ReadonlyArray<{ value: AssetKind; label: string }> = [
  { value: 'PastExam', label: 'Past Exam PDF' },
  { value: 'AnswerModel', label: 'Answer Model / Rubric' },
  { value: 'FormulaSheet', label: 'Formula Sheet' },
];

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function ExamDetailPage() {
  const { examId = '' } = useParams<{ examId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Synthetic Mock Generator Form state
  const [synScope, setSynScope] = useState<SyntheticExamScope>('FullExam');
  const [synDifficulty, setSynDifficulty] = useState<SyntheticExamDifficulty>('Standard');
  const [synDuration, setSynDuration] = useState<string>('');
  const [synQuestionCount, setSynQuestionCount] = useState<number>(3);

  // Past Exam Upload state
  const [uploadKind, setUploadKind] = useState<AssetKind>('PastExam');

  // Question Mapping form state
  const [mapSourceAssetId, setMapSourceAssetId] = useState<string>('');
  const [mapQuestionRef, setMapQuestionRef] = useState<string>('Q1');
  const [mapConceptId, setMapConceptId] = useState<string>('');
  const [mapPoints, setMapPoints] = useState<number>(20);
  const [mapFormat, setMapFormat] = useState<string>('FormalProof');
  const [mapNotes, setMapNotes] = useState<string>('');

  // Attempt expansion & status message
  const [expandedAttemptId, setExpandedAttemptId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [cheatSheet, setCheatSheet] = useState<ExamCheatSheetResponse | null>(null);
  const activeExamIdRef = useRef(examId);
  activeExamIdRef.current = examId;

  useEffect(() => {
    setCheatSheet(null);
    setActionNotice(null);
    setActionError(null);
    setExpandedAttemptId(null);
  }, [examId]);

  const blueprintQuery = useQuery({
    queryKey: ['exam-blueprint', examId],
    queryFn: () => apiClient.getExamBlueprint(examId),
    enabled: Boolean(examId),
  });

  const courseId = blueprintQuery.data?.course.id ?? '';

  const conceptsQuery = useQuery({
    queryKey: ['course-concepts', courseId],
    queryFn: () => apiClient.getCourseConcepts(courseId),
    enabled: Boolean(courseId),
  });

  const allConcepts = conceptsQuery.data?.nodes ?? blueprintQuery.data?.coveredConcepts ?? [];

  const refreshBlueprint = async () => {
    await queryClient.invalidateQueries({ queryKey: ['exam-blueprint', examId] });
    if (courseId) {
      await queryClient.invalidateQueries({ queryKey: ['course-concepts', courseId] });
    }
    await queryClient.invalidateQueries({ queryKey: ['exams'] });
    await queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
    await queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
    await queryClient.invalidateQueries({ queryKey: ['gamification'] });
    await queryClient.invalidateQueries({ queryKey: ['catchup'] });
    await queryClient.invalidateQueries({ queryKey: ['concept-detail'] });
    await queryClient.invalidateQueries({ queryKey: ['learner-profile'] });
  };

  const uploadMutation = useMutation({
    mutationFn: (files: File[]) =>
      apiClient.uploadAssets(courseId, files, { kind: uploadKind, examId }),
    onSuccess: async (res) => {
      setActionError(null);
      setActionNotice(`Uploaded ${res.assets.length} exam file(s) to the Past Exam Vault.`);
      await refreshBlueprint();
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'Unable to upload exam file.');
    },
  });

  const mapQuestionMutation = useMutation({
    mutationFn: () => {
      const targetConcept = mapConceptId || allConcepts[0]?.id || '';
      if (!targetConcept) {
        throw new Error('Select a concept to map this past-exam question.');
      }
      return apiClient.mapExamQuestions(examId, {
        sourceAssetId: mapSourceAssetId || null,
        mappings: [
          {
            sourceAssetId: mapSourceAssetId || null,
            questionRef: mapQuestionRef.trim() || 'Q1',
            conceptId: targetConcept,
            points: Math.max(1, Number(mapPoints) || 10),
            questionFormat: mapFormat,
            notes: mapNotes.trim(),
          },
        ],
      });
    },
    onSuccess: async () => {
      setActionError(null);
      setActionNotice('Mapped past-exam question and recomputed exam yield weights.');
      setMapQuestionRef((prev) => {
        const match = prev.match(/^Q(\d+)$/i);
        return match ? `Q${Number.parseInt(match[1]!, 10) + 1}` : prev;
      });
      setMapNotes('');
      await refreshBlueprint();
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'Unable to map exam question.');
    },
  });

  const generateSyntheticMutation = useMutation({
    mutationFn: () =>
      apiClient.generateSyntheticExam(examId, {
        scope: synScope,
        difficulty: synDifficulty,
        durationMinutes: synDuration.trim()
          ? Math.max(10, Number.parseInt(synDuration, 10))
          : undefined,
        questionCount: Math.max(1, Math.min(12, Number(synQuestionCount) || 3)),
      }),
    onSuccess: async (paper) => {
      setActionError(null);
      setActionNotice(`Generated synthetic practice paper: "${paper.title}".`);
      await refreshBlueprint();
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'Unable to generate synthetic paper.');
    },
  });

  const startAttemptMutation = useMutation({
    mutationFn: (params: {
      provenance: ExamAttemptProvenance;
      mode: ExamAttemptMode;
      sourceAssetId?: string | null;
      syntheticPaperId?: string | null;
    }) =>
      apiClient.startExamAttempt(examId, {
        provenance: params.provenance,
        mode: params.mode,
        sourceAssetId: params.sourceAssetId ?? null,
        syntheticPaperId: params.syntheticPaperId ?? null,
        launchSession: true,
      }),
    onSuccess: (res) => {
      setActionError(null);
      if (res.session) {
        navigate(`/sessions/${res.session.id}`);
      } else {
        void refreshBlueprint();
      }
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'Unable to launch exam attempt.');
    },
  });

  const generateCheatSheetMutation = useMutation({
    mutationFn: (targetExamId: string) => apiClient.generateExamCheatSheet(targetExamId),
    onSuccess: (data, targetExamId) => {
      if (targetExamId !== activeExamIdRef.current) return;
      setActionError(null);
      setCheatSheet(data);
      setActionNotice(`Saved pre-exam cheat sheet to ${data.relativePath}.`);
    },
    onError: (err, targetExamId) => {
      if (targetExamId !== activeExamIdRef.current) return;
      setActionNotice(null);
      setActionError(
        err instanceof Error ? err.message : 'Unable to generate pre-exam cheat sheet.'
      );
    },
  });

  const activeCheatSheet = cheatSheet?.examId === examId ? cheatSheet : null;

  const handleDownloadCheatSheet = () => {
    if (!activeCheatSheet) return;
    const blob = new Blob([activeCheatSheet.markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const link = document.createElement('a');
      link.href = url;
      link.download = activeCheatSheet.filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  if (blueprintQuery.isLoading) {
    return (
      <div className="desk-pane p-8 text-sm" style={{ color: 'var(--ink-muted)' }}>
        Loading exam blueprint…
      </div>
    );
  }

  if (blueprintQuery.isError || !blueprintQuery.data) {
    return (
      <div className="desk-pane p-8 space-y-3">
        <p className="text-sm font-medium m-0">Exam not found.</p>
        <Link
          to="/exams"
          className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs no-underline"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          Back to Exam Hub
        </Link>
      </div>
    );
  }

  const bp = blueprintQuery.data;
  const pastExamPdfs = bp.pastExamAssets.filter((a) => a.kind === 'PastExam');
  const readinessPct = Math.max(0, Math.min(100, Math.round(bp.readiness.overallReadinessPct)));

  const handleMapSubmit = (e: FormEvent) => {
    e.preventDefault();
    mapQuestionMutation.mutate();
  };

  const handleGenerateSynthetic = (e: FormEvent) => {
    e.preventDefault();
    generateSyntheticMutation.mutate();
  };

  return (
    <div className="space-y-6">
      {/* 1. Overview & Blueprint Header */}
      <section className="desk-pane p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-3 text-xs">
              <Link
                to="/exams"
                className="inline-flex items-center gap-1 no-underline"
                style={{ color: 'var(--ink-muted)' }}
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                Exam Hub
              </Link>
              <span style={{ color: 'var(--border-strong)' }}>·</span>
              <Link
                to={`/courses/${bp.course.id}`}
                className="inline-flex items-center gap-1 no-underline"
                style={{ color: 'var(--accent-indigo)' }}
              >
                {bp.course.code} Workspace
              </Link>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className="font-mono-code text-xs font-semibold px-1.5 py-0.5 rounded"
                style={{
                  backgroundColor: 'var(--accent-primary-soft)',
                  color: 'var(--accent-primary)',
                }}
              >
                {bp.course.code}
              </span>
              <h1 className="text-xl font-semibold tracking-tight m-0">{bp.exam.title}</h1>
              <span
                className="text-xs px-1.5 py-0.5 rounded font-medium"
                style={{
                  backgroundColor: 'var(--bg-pane-elevated)',
                  color: 'var(--ink-secondary)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                {bp.exam.kind}
              </span>
            </div>

            <div
              className="flex flex-wrap items-center gap-3 text-xs tabular-nums"
              style={{ color: 'var(--ink-muted)' }}
            >
              <span className="inline-flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
                {formatDate(bp.exam.examAt)} ({bp.daysRemaining}d remaining)
              </span>
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                {bp.exam.durationMinutes} min
              </span>
              <span className="inline-flex items-center gap-1">
                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                {bp.exam.allowedAids}
              </span>
              {bp.exam.passThreshold !== null && (
                <span className="font-mono-code">Min {bp.exam.passThreshold.toFixed(1)}</span>
              )}
            </div>
          </div>

          <div
            className="desk-pane-subtle px-4 py-3 min-w-[230px] space-y-1.5"
          >
            <div className="flex items-center justify-between text-xs">
              <span style={{ color: 'var(--ink-secondary)' }}>Exam Readiness</span>
              <span className="font-mono-code font-semibold tabular-nums" style={{ color: 'var(--accent-primary)' }}>
                {readinessPct}%
              </span>
            </div>
            <div
              className="w-full h-1.5 rounded-full overflow-hidden"
              style={{ backgroundColor: 'var(--bg-subtle)' }}
            >
              <div
                className="h-full rounded-full"
                style={{
                  width: `${readinessPct}%`,
                  backgroundColor:
                    readinessPct >= 80
                      ? 'var(--accent-emerald)'
                      : readinessPct >= 55
                        ? 'var(--accent-primary)'
                        : 'var(--accent-amber)',
                }}
              />
            </div>
            <p className="text-[11px] m-0 flex items-center gap-1" style={{ color: 'var(--ink-muted)' }}>
              <ShieldAlert className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>
                {bp.readiness.passRiskLevel} risk · {bp.readiness.summaryText}
              </span>
            </p>
          </div>
        </div>

        {actionError && (
          <div
            role="alert"
            className="rounded-lg px-3.5 py-2.5 text-xs"
            style={{
              backgroundColor: 'var(--accent-amber-soft)',
              color: 'var(--accent-amber)',
            }}
          >
            {actionError}
          </div>
        )}

        {actionNotice && (
          <div
            role="status"
            className="rounded-lg px-3.5 py-2.5 text-xs"
            style={{
              backgroundColor: 'var(--accent-emerald-soft)',
              color: 'var(--accent-emerald)',
            }}
          >
            {actionNotice}
          </div>
        )}
      </section>

      {/* 1b. Pre-Exam Cheat-Sheet Exporter */}
      <section className="desk-pane p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold inline-flex items-center gap-2 m-0">
              <FileDown
                className="w-4 h-4"
                style={{ color: 'var(--accent-indigo)' }}
                aria-hidden="true"
              />
              Pre-Exam Cheat Sheet
            </h2>
            <p className="text-xs mt-0.5 mb-0" style={{ color: 'var(--ink-muted)' }}>
              Export a printable Markdown sheet combining verified Solid &amp; ExamReady concepts,
              grounded slide citations, Aha! intuitions, post-mortem warnings, and calm focus
              checks.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={generateCheatSheetMutation.isPending}
              onClick={() => generateCheatSheetMutation.mutate(examId)}
              className="desk-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
              {generateCheatSheetMutation.isPending
                ? 'Generating Cheat Sheet…'
                : 'Generate Pre-Exam Cheat Sheet'}
            </button>

            {activeCheatSheet && (
              <button
                type="button"
                onClick={handleDownloadCheatSheet}
                className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Download .md
              </button>
            )}
          </div>
        </div>

        {activeCheatSheet && (
          <div className="desk-pane-subtle p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-mono-code" style={{ color: 'var(--ink-secondary)' }}>
                Saved to: {activeCheatSheet.relativePath}
              </span>
              <div
                className="flex flex-wrap items-center gap-2 text-[11px]"
                style={{ color: 'var(--ink-muted)' }}
              >
                <span>
                  Verified:{' '}
                  {activeCheatSheet.stats.examReadyConceptCount +
                    activeCheatSheet.stats.solidConceptCount}
                </span>
                <span>·</span>
                <span>Aha!: {activeCheatSheet.stats.ahaCount}</span>
                <span>·</span>
                <span>Warnings: {activeCheatSheet.stats.postMortemWarningCount}</span>
                <span>·</span>
                <span>Focus checks: {activeCheatSheet.stats.focusCheckCount}</span>
              </div>
            </div>

            <pre
              className="text-xs font-mono-code overflow-x-auto whitespace-pre-wrap rounded-lg p-3.5 m-0 max-h-96 overflow-y-auto"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                color: 'var(--ink-primary)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              {activeCheatSheet.markdown}
            </pre>
          </div>
        )}
      </section>

      {/* 2. Mock & Past Exam Launcher (Strict Provenance Separation) */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Past Exam Vault Launcher */}
        <div className="desk-pane p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold inline-flex items-center gap-2 m-0">
                <FileText className="w-4 h-4" style={{ color: 'var(--accent-emerald)' }} aria-hidden="true" />
                Past Exam Vault ({bp.pastExamAssets.length})
              </h2>
              <p className="text-xs mt-0.5 mb-0" style={{ color: 'var(--ink-muted)' }}>
                Official past exams, answer models, and formula sheets from your course vault.
              </p>
            </div>
          </div>

          {/* Upload Past Exam / Answer Model / Formula Sheet */}
          <div className="desk-pane-subtle p-3 flex flex-wrap items-center justify-between gap-2">
            <select
              aria-label="Exam vault file kind"
              value={uploadKind}
              onChange={(e) => setUploadKind(e.target.value as AssetKind)}
              className="desk-input text-xs py-1"
            >
              {PAST_EXAM_UPLOAD_KINDS.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </select>

            <label className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer">
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              {uploadMutation.isPending ? 'Uploading…' : 'Upload Exam PDF'}
              <input
                aria-label="Upload past exam or formula sheet PDF"
                type="file"
                accept=".pdf"
                multiple
                className="sr-only"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    uploadMutation.mutate(Array.from(e.target.files));
                    e.target.value = '';
                  }
                }}
              />
            </label>
          </div>

          {bp.pastExamAssets.length === 0 ? (
            <p className="text-xs m-0 py-2" style={{ color: 'var(--ink-muted)' }}>
              No past exams or formula sheets uploaded yet. Upload a Past Exam PDF above to run
              real-paper simulations or map question weights.
            </p>
          ) : (
            <ul className="space-y-2.5 list-none p-0 m-0">
              {bp.pastExamAssets.map((asset) => (
                <li key={asset.id} className="desk-pane-subtle p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      {asset.kind === 'PastExam' ? (
                        <ProvenanceBadge
                          provenance="PastExam"
                          sourceFilename={asset.originalFilename}
                        />
                      ) : (
                        <span
                          className="text-[11px] px-2 py-0.5 rounded-full font-medium"
                          style={{
                            backgroundColor: 'var(--accent-sky-soft)',
                            color: 'var(--accent-sky)',
                          }}
                        >
                          {asset.kind}: {asset.originalFilename}
                        </span>
                      )}
                    </div>
                    <a
                      href={apiClient.getAssetFileUrl(asset.id)}
                      target="_blank"
                      rel="noreferrer"
                      className="desk-btn-secondary p-1"
                      title="Open PDF"
                    >
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    </a>
                  </div>

                  {asset.kind === 'PastExam' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={startAttemptMutation.isPending}
                        onClick={() =>
                          startAttemptMutation.mutate({
                            provenance: 'PastExam',
                            mode: 'TimedSimulation',
                            sourceAssetId: asset.id,
                          })
                        }
                        className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
                      >
                        <Play className="w-3 h-3" aria-hidden="true" />
                        Start Timed Simulation
                      </button>
                      <button
                        type="button"
                        disabled={startAttemptMutation.isPending}
                        onClick={() =>
                          startAttemptMutation.mutate({
                            provenance: 'PastExam',
                            mode: 'CoachedWalkthrough',
                            sourceAssetId: asset.id,
                          })
                        }
                        className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
                      >
                        Start Coached Walkthrough
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Synthetic Mock Generator & Saved Synthetic Papers */}
        <div className="desk-pane p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold inline-flex items-center gap-2 m-0">
              <FlaskConical className="w-4 h-4" style={{ color: 'var(--accent-violet)' }} aria-hidden="true" />
              Synthetic Practice Mocks ({bp.syntheticPapers.length})
            </h2>
            <p className="text-xs mt-0.5 mb-0" style={{ color: 'var(--ink-muted)' }}>
              Grounded strictly in your course lectures and blueprint—clearly labeled as Synthetic
              Practice so they are never confused with official past exams.
            </p>
          </div>

          <form onSubmit={handleGenerateSynthetic} className="desk-pane-subtle p-3.5 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="space-y-1 text-xs">
                <span className="font-medium block" style={{ color: 'var(--ink-secondary)' }}>
                  Scope
                </span>
                <select
                  aria-label="Synthetic mock scope"
                  value={synScope}
                  onChange={(e) => setSynScope(e.target.value as SyntheticExamScope)}
                  className="desk-input w-full text-xs py-1.5"
                >
                  <option value="FullExam">Full Exam</option>
                  <option value="WeakSpotMiniMock">Weak-Spot Mini-Mock</option>
                </select>
              </label>

              <label className="space-y-1 text-xs">
                <span className="font-medium block" style={{ color: 'var(--ink-secondary)' }}>
                  Difficulty
                </span>
                <select
                  aria-label="Synthetic mock difficulty"
                  value={synDifficulty}
                  onChange={(e) => setSynDifficulty(e.target.value as SyntheticExamDifficulty)}
                  className="desk-input w-full text-xs py-1.5"
                >
                  {SYNTHETIC_EXAM_DIFFICULTIES.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1 text-xs">
                <span className="font-medium block" style={{ color: 'var(--ink-secondary)' }}>
                  Questions
                </span>
                <input
                  aria-label="Synthetic mock question count"
                  type="number"
                  min={1}
                  max={12}
                  value={synQuestionCount}
                  onChange={(e) =>
                    setSynQuestionCount(Math.max(1, Number.parseInt(e.target.value, 10) || 3))
                  }
                  className="desk-input w-full text-xs font-mono-code py-1.5"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="font-medium block" style={{ color: 'var(--ink-secondary)' }}>
                  Duration (min, optional)
                </span>
                <input
                  aria-label="Synthetic mock duration"
                  type="number"
                  min={10}
                  max={300}
                  value={synDuration}
                  onChange={(e) => setSynDuration(e.target.value)}
                  placeholder={`${bp.exam.durationMinutes}`}
                  className="desk-input w-full text-xs font-mono-code py-1.5"
                />
              </label>
            </div>

            <button
              type="submit"
              disabled={generateSyntheticMutation.isPending}
              className="desk-btn-primary w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              {generateSyntheticMutation.isPending ? 'Generating…' : 'Generate Synthetic Mock'}
            </button>
          </form>

          {bp.syntheticPapers.length === 0 ? (
            <p className="text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
              No synthetic mocks generated yet. Configure scope and difficulty above to create a
              grounded practice paper.
            </p>
          ) : (
            <ul className="space-y-2.5 list-none p-0 m-0">
              {bp.syntheticPapers.map((paper) => {
                const qCount = Array.isArray(paper.paper?.questions)
                  ? paper.paper.questions.length
                  : 0;
                return (
                  <li key={paper.id} className="desk-pane-subtle p-3.5 space-y-2.5">
                    <div className="space-y-1">
                      <ProvenanceBadge
                        provenance="Synthetic"
                        sourceLectures={paper.sourceLectures}
                        sourceSummary={paper.provenanceLabel}
                      />
                      <p className="text-sm font-semibold m-0">{paper.title}</p>
                      <p className="text-[11px] m-0" style={{ color: 'var(--ink-muted)' }}>
                        {paper.difficulty} · {paper.durationMinutes} min · {qCount} question
                        {qCount === 1 ? '' : 's'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={startAttemptMutation.isPending}
                        onClick={() =>
                          startAttemptMutation.mutate({
                            provenance: 'Synthetic',
                            mode: 'TimedSimulation',
                            syntheticPaperId: paper.id,
                          })
                        }
                        className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
                      >
                        <Play className="w-3 h-3" aria-hidden="true" />
                        Start Timed Simulation
                      </button>
                      <button
                        type="button"
                        disabled={startAttemptMutation.isPending}
                        onClick={() =>
                          startAttemptMutation.mutate({
                            provenance: 'Synthetic',
                            mode: 'CoachedWalkthrough',
                            syntheticPaperId: paper.id,
                          })
                        }
                        className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
                      >
                        Start Coached Walkthrough
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* 3. Priority Drill Queue & Topic Frequency (Past-Exam Mapping) */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Priority Drill Queue */}
        <div className="desk-pane p-5 space-y-3">
          <div>
            <h2 className="text-sm font-semibold inline-flex items-center gap-2 m-0">
              <Target className="w-4 h-4" style={{ color: 'var(--accent-indigo)' }} aria-hidden="true" />
              Priority Drill Queue ({bp.priorityDrillQueue.length})
            </h2>
            <p className="text-xs mt-0.5 mb-0" style={{ color: 'var(--ink-muted)' }}>
              Ordered by High Exam Yield + Low Mastery so every study hour pays off.
            </p>
          </div>

          {bp.priorityDrillQueue.length === 0 ? (
            <p className="text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
              No concepts mapped to this course yet. Start a lecture session or map exam questions to
              populate your priority drill queue.
            </p>
          ) : (
            <ul className="space-y-2 list-none p-0 m-0">
              {bp.priorityDrillQueue.map((item) => (
                <li key={item.conceptId} className="desk-pane-subtle p-3 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium">{item.title}</span>
                    <div className="flex items-center gap-2 text-[11px]">
                      <span
                        className="inline-flex items-center gap-1 font-medium"
                        style={{ color: MASTERY_COLOR[item.masteryState] }}
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: MASTERY_COLOR[item.masteryState] }}
                        />
                        {item.masteryState}
                      </span>
                      <span className="font-mono-code" style={{ color: 'var(--ink-muted)' }}>
                        {item.examYieldWeight}x yield
                      </span>
                    </div>
                  </div>
                  <p className="text-xs m-0" style={{ color: 'var(--ink-secondary)' }}>
                    {item.priorityReason}
                  </p>
                  <p className="text-[11px] m-0" style={{ color: 'var(--accent-indigo)' }}>
                    Next step: {item.recommendedAction}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Past-Exam Question Mapping & Topic Frequency */}
        <div className="desk-pane p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold m-0">Topic Frequency &amp; Question Mapping</h2>
            <p className="text-xs mt-0.5 mb-0" style={{ color: 'var(--ink-muted)' }}>
              Map past-exam questions to concepts to automatically weight exam yield.
            </p>
          </div>

          {allConcepts.length > 0 && (
            <form onSubmit={handleMapSubmit} className="desk-pane-subtle p-3 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                <div className="sm:col-span-3">
                  <label htmlFor="exam-map-ref" className="wb-field-label">Question</label>
                  <input
                    id="exam-map-ref"
                    aria-label="Past exam question ref"
                    type="text"
                    value={mapQuestionRef}
                    onChange={(e) => setMapQuestionRef(e.target.value)}
                    placeholder="Q1a"
                    className="desk-input w-full text-xs font-mono-code py-1"
                  />
                </div>
                <div className="sm:col-span-6">
                  <label htmlFor="exam-map-concept" className="wb-field-label">Concept</label>
                  <select
                    id="exam-map-concept"
                    aria-label="Concept to map"
                    value={mapConceptId || allConcepts[0]?.id || ''}
                    onChange={(e) => setMapConceptId(e.target.value)}
                    className="desk-input w-full text-xs py-1"
                  >
                    {allConcepts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-3">
                  <label htmlFor="exam-map-points" className="wb-field-label">Points</label>
                  <input
                    id="exam-map-points"
                    aria-label="Question points"
                    type="number"
                    min={1}
                    value={mapPoints}
                    onChange={(e) => setMapPoints(Math.max(1, Number.parseFloat(e.target.value) || 10))}
                    className="desk-input w-full text-xs font-mono-code py-1 tabular-nums"
                    title="Points"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                <div className="sm:col-span-4">
                  <label htmlFor="exam-map-format" className="wb-field-label">Format</label>
                  <select
                    id="exam-map-format"
                    aria-label="Question format"
                    value={mapFormat}
                    onChange={(e) => setMapFormat(e.target.value)}
                    className="desk-input w-full text-xs py-1"
                  >
                    {EXAM_FORMAT_TAGS.map((fmt) => (
                      <option key={fmt} value={fmt}>
                        {fmt}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-5">
                  <label htmlFor="exam-map-source" className="wb-field-label">Source PDF</label>
                  <select
                    id="exam-map-source"
                    aria-label="Source past exam PDF"
                    value={mapSourceAssetId}
                    onChange={(e) => setMapSourceAssetId(e.target.value)}
                    className="desk-input w-full text-xs py-1"
                  >
                    <option value="">Blueprint (no PDF)</option>
                    {pastExamPdfs.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.originalFilename}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <button
                    type="submit"
                    disabled={mapQuestionMutation.isPending}
                    className="desk-btn-secondary w-full inline-flex items-center justify-center gap-1 px-2.5 py-1 text-xs cursor-pointer"
                  >
                    <Plus className="w-3 h-3" aria-hidden="true" />
                    Map
                  </button>
                </div>
              </div>
            </form>
          )}

          {bp.topicFrequency.length === 0 ? (
            <p className="text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
              No past-exam questions mapped yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr
                    className="border-b text-left"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--ink-muted)' }}
                  >
                    <th className="py-1.5 pr-2 font-medium">Concept</th>
                    <th className="py-1.5 px-2 font-medium">Qs</th>
                    <th className="py-1.5 px-2 font-medium">Points</th>
                    <th className="py-1.5 pl-2 font-medium">Share</th>
                  </tr>
                </thead>
                <tbody>
                  {bp.topicFrequency.map((row) => (
                    <tr
                      key={row.conceptId}
                      className="border-b"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <td className="py-2 pr-2 font-medium">{row.conceptTitle}</td>
                      <td className="py-2 px-2 font-mono-code">{row.questionCount}</td>
                      <td className="py-2 px-2 font-mono-code">{row.totalPoints}</td>
                      <td className="py-2 pl-2 font-mono-code">{row.sharePct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* 4. Attempt History & Error Post-Mortems */}
      <section className="desk-pane p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold m-0">
            Attempt History &amp; Error Post-Mortems ({bp.attempts.length})
          </h2>
          <p className="text-xs mt-0.5 mb-0" style={{ color: 'var(--ink-muted)' }}>
            Review past timed simulations and coached walkthroughs, or complete an error
            post-mortem.
          </p>
        </div>

        {bp.attempts.length === 0 ? (
          <p className="text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
            No exam attempts yet. Launch a Timed Simulation or Coached Walkthrough above.
          </p>
        ) : (
          <ul className="space-y-3 list-none p-0 m-0">
            {bp.attempts.map((attempt) => {
              const isExpanded = expandedAttemptId === attempt.id;
              const canOpenPostMortem =
                attempt.status !== 'InProgress' || attempt.mode === 'CoachedWalkthrough';
              const matchedPaper = attempt.syntheticPaperId
                ? (bp.syntheticPapers.find((p) => p.id === attempt.syntheticPaperId) ?? null)
                : null;
              const matchedAsset = attempt.sourceAssetId
                ? (bp.pastExamAssets.find((a) => a.id === attempt.sourceAssetId) ?? null)
                : null;

              return (
                <li key={attempt.id} className="desk-pane-subtle p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <ProvenanceBadge
                          provenance={attempt.provenance}
                          sourceFilename={matchedAsset?.originalFilename}
                          sourceLectures={matchedPaper?.sourceLectures}
                          sourceSummary={attempt.sourceLabel}
                        />
                        <span
                          className="text-[11px] px-2 py-0.5 rounded-full font-medium"
                          style={{
                            backgroundColor: 'var(--bg-canvas)',
                            color: 'var(--ink-secondary)',
                            border: '1px solid var(--border-subtle)',
                          }}
                        >
                          {attempt.mode === 'TimedSimulation'
                            ? 'Timed Simulation'
                            : 'Coached Walkthrough'}
                        </span>
                        <span
                          className="text-[11px] px-2 py-0.5 rounded-full font-semibold"
                          style={{
                            backgroundColor:
                              attempt.status === 'Graded'
                                ? 'var(--accent-emerald-soft)'
                                : attempt.status === 'Submitted'
                                  ? 'var(--accent-sky-soft)'
                                  : 'var(--accent-amber-soft)',
                            color:
                              attempt.status === 'Graded'
                                ? 'var(--accent-emerald)'
                                : attempt.status === 'Submitted'
                                  ? 'var(--accent-sky)'
                                  : 'var(--accent-amber)',
                          }}
                        >
                          {attempt.status}
                        </span>
                      </div>

                      <p className="text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
                        Started {formatDate(attempt.startedAt)}
                        {attempt.scoreObtained !== null && attempt.scoreMax !== null
                          ? ` · Score ${attempt.scoreObtained} / ${attempt.scoreMax}`
                          : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      {attempt.status === 'InProgress' && attempt.sessionId && (
                        <Link
                          to={`/sessions/${attempt.sessionId}`}
                          className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs no-underline"
                        >
                          <Play className="w-3 h-3" aria-hidden="true" />
                          Resume Session
                        </Link>
                      )}

                      {canOpenPostMortem && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedAttemptId(isExpanded ? null : attempt.id)
                          }
                          className="desk-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 text-xs cursor-pointer"
                        >
                          {isExpanded ? (
                            <>
                              Hide Post-Mortem
                              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                            </>
                          ) : (
                            <>
                              {attempt.status === 'Graded'
                                ? 'View Post-Mortem'
                                : 'Record Post-Mortem'}
                              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {isExpanded && canOpenPostMortem && (
                    <PostMortemPanel
                      attempt={attempt}
                      examTitle={bp.exam.title}
                      courseId={bp.course.id}
                      concepts={allConcepts}
                      syntheticPaper={matchedPaper}
                      sourceFilename={matchedAsset?.originalFilename}
                      sourceLectures={matchedPaper?.sourceLectures}
                      sourceSummary={attempt.sourceLabel}
                      onSaved={() => void refreshBlueprint()}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
