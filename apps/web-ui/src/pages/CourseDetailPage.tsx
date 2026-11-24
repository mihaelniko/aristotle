import { useState, type DragEvent, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ALLOWED_AIDS,
  ASSET_KINDS,
  ASSIGNMENT_PLATFORMS,
  ASSIGNMENT_STATUSES,
  DBL_STATUSES,
  EXAM_KINDS,
  LECTURE_STATUSES,
  type AllowedAids,
  type AssetKind,
  type AssignmentPlatform,
  type AssignmentStatus,
  type DblStatus,
  type ExamKind,
  type LectureStatus,
} from '@aristotle/shared';
import {
  ArrowLeft,
  BookOpen,
  ClipboardList,
  ExternalLink,
  FileText,
  GitBranch,
  GraduationCap,
  Play,
  ShieldAlert,
  Upload,
  Users,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ARCHETYPE_LABELS } from '../components/QuartileCourseModals.js';
import { CourseSkillTree } from '../components/skill-tree/CourseSkillTree.js';
import { apiClient, type MaterialAsset } from '../lib/api-client.js';

type DetailTab = 'lectures' | 'skill-tree' | 'assignments' | 'exams' | 'dbl';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function ExamReadinessInline({ examId }: { examId: string }) {
  const readinessQuery = useQuery({
    queryKey: ['exam-readiness', examId],
    queryFn: () => apiClient.getExamReadiness(examId),
  });

  if (readinessQuery.isLoading || !readinessQuery.data) {
    return (
      <span className="text-xs" style={{ color: 'var(--ink-muted)' }}>
        Computing readiness...
      </span>
    );
  }

  const r = readinessQuery.data;
  const riskColor =
    r.passRiskLevel === 'High'
      ? 'var(--accent-amber)'
      : r.passRiskLevel === 'Medium'
        ? 'var(--accent-sky)'
        : 'var(--accent-emerald)';

  return (
    <div className="mt-1.5 space-y-0.5">
      <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
        <span className="font-mono-code font-semibold" style={{ color: 'var(--accent-primary)' }}>
          {Math.round(r.overallReadinessPct)}% Ready
        </span>
        <span style={{ color: riskColor }}>· {r.passRiskLevel} risk</span>
        <span style={{ color: 'var(--ink-muted)' }}>· {r.daysRemaining}d left</span>
        {r.estimatedHoursTo85 > 0 && (
          <span style={{ color: 'var(--ink-muted)' }}>
            · ~{r.estimatedHoursTo85}h to 85%
          </span>
        )}
      </div>
      <p className="text-xs m-0" style={{ color: 'var(--ink-muted)' }}>
        {r.summaryText}
      </p>
    </div>
  );
}

export function CourseDetailPage() {
  const { courseId = '' } = useParams<{ courseId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<DetailTab>('lectures');
  const [dragActive, setDragActive] = useState(false);
  const [uploadKind, setUploadKind] = useState<AssetKind | ''>('');
  const [actionError, setActionError] = useState<string | null>(null);

  // Quick-add form states
  const [lectureTitle, setLectureTitle] = useState('');
  const [lectureWeek, setLectureWeek] = useState(1);

  const [assignmentTitle, setAssignmentTitle] = useState('');
  const [assignmentDueAt, setAssignmentDueAt] = useState('');
  const [assignmentWeight, setAssignmentWeight] = useState(10);
  const [assignmentPlatform, setAssignmentPlatform] = useState<AssignmentPlatform>('Canvas');

  const [examTitle, setExamTitle] = useState('');
  const [examKind, setExamKind] = useState<ExamKind>('Final');
  const [examAt, setExamAt] = useState('');
  const [examAids, setExamAids] = useState<AllowedAids>('ClosedBook');
  const [examPassThreshold, setExamPassThreshold] = useState('5.0');

  const [dblTitle, setDblTitle] = useState('');
  const [dblDueAt, setDblDueAt] = useState('');
  const [dblDeliverables, setDblDeliverables] = useState('');

  const courseQuery = useQuery({
    queryKey: ['course', courseId],
    queryFn: () => apiClient.getCourse(courseId),
    enabled: Boolean(courseId),
  });

  const passRiskQuery = useQuery({
    queryKey: ['course-pass-risk', courseId],
    queryFn: () => apiClient.getCoursePassRisk(courseId),
    enabled: Boolean(courseId),
  });

  const assetsQuery = useQuery({
    queryKey: ['course-assets', courseId],
    queryFn: () => apiClient.listAssets(courseId),
    enabled: Boolean(courseId),
  });

  const lecturesQuery = useQuery({
    queryKey: ['course-lectures', courseId],
    queryFn: () => apiClient.listLectures(courseId),
    enabled: Boolean(courseId),
  });

  const assignmentsQuery = useQuery({
    queryKey: ['course-assignments', courseId],
    queryFn: () => apiClient.listAssignments(courseId),
    enabled: Boolean(courseId),
  });

  const examsQuery = useQuery({
    queryKey: ['course-exams', courseId],
    queryFn: () => apiClient.listExams(courseId),
    enabled: Boolean(courseId),
  });

  const dblQuery = useQuery({
    queryKey: ['course-dbl', courseId],
    queryFn: () => apiClient.listDblMilestones(courseId),
    enabled: Boolean(courseId),
  });

  const conceptsQuery = useQuery({
    queryKey: ['course-concepts', courseId],
    queryFn: () => apiClient.getConceptGraph(courseId),
    enabled: Boolean(courseId),
  });

  const uploadMutation = useMutation({
    mutationFn: (files: File[]) =>
      apiClient.uploadAssets(courseId, files, uploadKind ? { kind: uploadKind } : undefined),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['course-assets', courseId] });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'File upload failed.');
    },
  });

  const createLectureMutation = useMutation({
    mutationFn: () =>
      apiClient.createLecture(courseId, {
        weekNumber: lectureWeek,
        title: lectureTitle.trim(),
      }),
    onSuccess: () => {
      setLectureTitle('');
      void queryClient.invalidateQueries({ queryKey: ['course-lectures', courseId] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
    },
  });

  const updateLectureMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: LectureStatus }) =>
      apiClient.updateLecture(id, { status }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['course-lectures', courseId] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
    },
  });

  const createAssignmentMutation = useMutation({
    mutationFn: () =>
      apiClient.createAssignment(courseId, {
        title: assignmentTitle.trim(),
        dueAt: assignmentDueAt ? new Date(assignmentDueAt).toISOString() : null,
        weightPct: assignmentWeight,
        platform: assignmentPlatform,
      }),
    onSuccess: () => {
      setAssignmentTitle('');
      setAssignmentDueAt('');
      void queryClient.invalidateQueries({ queryKey: ['course-assignments', courseId] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
    },
  });

  const updateAssignmentMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: AssignmentStatus }) =>
      apiClient.updateAssignment(id, { status }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['course-assignments', courseId] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
    },
  });

  const createExamMutation = useMutation({
    mutationFn: () =>
      apiClient.createExam(courseId, {
        kind: examKind,
        title: examTitle.trim(),
        examAt: examAt ? new Date(examAt).toISOString() : new Date(Date.now() + 14 * 86400_000).toISOString(),
        durationMinutes: 180,
        allowedAids: examAids,
        passThreshold: examPassThreshold ? Number.parseFloat(examPassThreshold) : null,
      }),
    onSuccess: () => {
      setExamTitle('');
      setExamAt('');
      void queryClient.invalidateQueries({ queryKey: ['course-exams', courseId] });
      void queryClient.invalidateQueries({ queryKey: ['exams'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
    },
  });

  const createDblMutation = useMutation({
    mutationFn: () =>
      apiClient.createDblMilestone(courseId, {
        title: dblTitle.trim(),
        dueAt: dblDueAt ? new Date(dblDueAt).toISOString() : null,
        ownedDeliverables: dblDeliverables
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      }),
    onSuccess: () => {
      setDblTitle('');
      setDblDueAt('');
      setDblDeliverables('');
      void queryClient.invalidateQueries({ queryKey: ['course-dbl', courseId] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
    },
  });

  const updateDblMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: DblStatus }) =>
      apiClient.updateDblMilestone(id, { status }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['course-dbl', courseId] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-today'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-overview'] });
    },
  });

  const startSessionMutation = useMutation({
    mutationFn: (params: {
      mode: 'LectureLearning' | 'AssignmentCoach' | 'ExamPrepCoached';
      lectureId?: string;
      targetConceptIds?: string[];
      assignmentId?: string;
      examId?: string;
      activeAssetId?: string | null;
      activePageNumber?: number | null;
    }) =>
      apiClient.createSession({
        courseId,
        mode: params.mode,
        linkedLectureIds: params.lectureId ? [params.lectureId] : undefined,
        targetConceptIds: params.targetConceptIds,
        linkedAssignmentId: params.assignmentId ?? null,
        linkedExamId: params.examId ?? null,
        activeAssetId: params.activeAssetId ?? null,
        activePageNumber: params.activePageNumber ?? null,
      }),
    onSuccess: (session) => {
      navigate(`/sessions/${session.id}`);
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'Could not start study session.');
    },
  });

  const assets: MaterialAsset[] = assetsQuery.data ?? [];
  const lectures = lecturesQuery.data ?? [];
  const assignments = assignmentsQuery.data ?? [];
  const exams = examsQuery.data ?? [];
  const dblMilestones = dblQuery.data ?? [];
  const conceptCount = conceptsQuery.data?.nodes.length ?? 0;

  const newestPdfAsset = [...assets]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .find(
      (a) =>
        a.mimeType === 'application/pdf' ||
        a.originalFilename.toLowerCase().endsWith('.pdf')
    );

  const handleFilesSelected = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    uploadMutation.mutate(Array.from(fileList));
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    handleFilesSelected(e.dataTransfer.files);
  };

  if (courseQuery.isLoading) {
    return (
      <div className="desk-pane p-8 text-xs" style={{ color: 'var(--ink-muted)' }}>
        Loading course workspace...
      </div>
    );
  }

  if (courseQuery.isError || !courseQuery.data) {
    return (
      <div className="desk-pane p-8 space-y-3">
        <p className="text-sm font-medium m-0">Course not found.</p>
        <Link to="/courses" className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs no-underline">
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          Back to Courses
        </Link>
      </div>
    );
  }

  const course = courseQuery.data;
  const passRisk = passRiskQuery.data;

  const handleLectureAdd = (e: FormEvent) => {
    e.preventDefault();
    if (!lectureTitle.trim()) return;
    createLectureMutation.mutate();
  };

  const handleAssignmentAdd = (e: FormEvent) => {
    e.preventDefault();
    if (!assignmentTitle.trim()) return;
    createAssignmentMutation.mutate();
  };

  const handleExamAdd = (e: FormEvent) => {
    e.preventDefault();
    if (!examTitle.trim()) return;
    createExamMutation.mutate();
  };

  const handleDblAdd = (e: FormEvent) => {
    e.preventDefault();
    if (!dblTitle.trim()) return;
    createDblMutation.mutate();
  };

  return (
    <div className="space-y-5">
      {/* Compact Course Header */}
      <div className="desk-pane p-5 space-y-3.5" style={{ borderTop: `2px solid ${course.colorHex}` }}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <Link
              to="/courses"
              className="inline-flex items-center gap-1 text-xs mb-2 no-underline hover:underline"
              style={{ color: 'var(--ink-muted)' }}
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              All Courses
            </Link>
            <div className="flex items-center gap-2.5 flex-wrap">
              <span
                className="font-mono-code text-xs font-semibold px-2 py-0.5 rounded"
                style={{ backgroundColor: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
              >
                {course.code}
              </span>
              <h1 className="text-xl font-semibold tracking-tight m-0">{course.name}</h1>
            </div>
            <p className="text-xs mt-1.5 mb-0 tabular-nums" style={{ color: 'var(--ink-muted)' }}>
              {ARCHETYPE_LABELS[course.archetype]} · {course.ects} ECTS · Target {course.targetGrade} · Default code: {course.defaultCodeLanguage}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={startSessionMutation.isPending}
              onClick={() =>
                startSessionMutation.mutate({
                  mode: 'LectureLearning',
                  lectureId: newestPdfAsset?.lectureId ?? undefined,
                  activeAssetId: newestPdfAsset?.id ?? null,
                })
              }
              className="desk-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              Start Lecture Session
            </button>

            <button
              type="button"
              disabled={startSessionMutation.isPending}
              onClick={() => {
                const openAssignment = assignments.find((a) => a.status !== 'Submitted');
                startSessionMutation.mutate({
                  mode: 'AssignmentCoach',
                  assignmentId: openAssignment?.id,
                  activeAssetId: newestPdfAsset?.id ?? null,
                });
              }}
              className="desk-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs cursor-pointer"
            >
              <ClipboardList className="w-3.5 h-3.5" aria-hidden="true" />
              Start Assignment Coach
            </button>
          </div>
        </div>

        {/* Calm Pass-Risk Alert */}
        {passRisk?.evaluation.passRiskWarning && (
          <div
            className="rounded-md px-3.5 py-2.5 flex items-start gap-2.5 text-xs"
            style={{
              backgroundColor: 'var(--accent-amber-soft)',
              border: '1px solid color-mix(in srgb, var(--accent-amber) 35%, transparent)',
            }}
          >
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--accent-amber)' }} aria-hidden="true" />
            <div>
              <p className="font-medium m-0" style={{ color: 'var(--ink-primary)' }}>
                Pass-Floor Insight ({passRisk.verifiedExamMasteryPct}% verified exam mastery)
              </p>
              <p className="mt-0.5 mb-0" style={{ color: 'var(--ink-secondary)' }}>
                {passRisk.evaluation.passRiskWarning}
              </p>
            </div>
          </div>
        )}

        {actionError && (
          <div
            role="alert"
            className="rounded-md px-3.5 py-2 text-xs"
            style={{ backgroundColor: 'var(--accent-amber-soft)', color: 'var(--accent-amber)' }}
          >
            {actionError}
          </div>
        )}
      </div>

      {/* Compact Drag-and-Drop Materials Strip (always-mounted file input so tabs sit above the fold) */}
      <section
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
        className="desk-pane overflow-hidden transition-colors"
        style={{
          borderColor: dragActive ? 'var(--accent-primary)' : 'var(--border-subtle)',
          backgroundColor: dragActive ? 'var(--accent-primary-soft)' : 'var(--bg-pane)',
        }}
      >
        <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileText className="w-4 h-4 shrink-0" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="wb-section-heading m-0">
                Course Materials &amp; Slides ({assets.length})
              </h2>
              <p className="text-[11px] m-0 mt-0.5" style={{ color: 'var(--ink-muted)' }}>
                {uploadMutation.isPending
                  ? 'Uploading & indexing files…'
                  : 'Drop lecture PDFs, past exams, code starters, or Canvas ZIP bundles anywhere on this bar.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="upload-asset-kind" className="text-xs" style={{ color: 'var(--ink-muted)' }}>
              Tag as
            </label>
            <select
              id="upload-asset-kind"
              value={uploadKind}
              onChange={(e) => setUploadKind(e.target.value as AssetKind | '')}
              className="desk-input text-xs py-1"
            >
              <option value="">Auto-detect</option>
              {ASSET_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {kind}
                </option>
              ))}
            </select>

            <label
              htmlFor="course-asset-file-input"
              className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              Choose Files
              <input
                id="course-asset-file-input"
                aria-label="Upload course material files"
                type="file"
                multiple
                accept=".pdf,.zip,.png,.jpg,.jpeg,.webp,.py,.java,.c,.cpp,.h,.sql,.ts,.js,.md,.txt"
                onChange={(e) => {
                  handleFilesSelected(e.target.files);
                  e.target.value = '';
                }}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        {assets.length > 0 && (
          <ul
            className="border-t divide-y list-none p-0 m-0"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {assets.map((asset) => (
              <li
                key={asset.id}
                className="wb-row px-4 py-2 flex items-center justify-between gap-3 text-xs"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-medium truncate" style={{ color: 'var(--ink-primary)' }}>
                    {asset.originalFilename}
                  </span>
                  <span
                    className="text-[11px] px-1.5 py-0.5 rounded shrink-0"
                    style={{
                      backgroundColor: 'var(--bg-pane-elevated)',
                      color: 'var(--ink-secondary)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    {asset.kind}
                  </span>
                  <span className="text-[11px] font-mono-code tabular-nums hidden sm:inline" style={{ color: 'var(--ink-muted)' }}>
                    {asset.pageCount > 0 ? `${asset.pageCount}p · ` : ''}
                    {formatBytes(asset.byteSize)} · {asset.textIndexStatus}
                  </span>
                </div>

                <a
                  href={apiClient.getAssetFileUrl(asset.id)}
                  target="_blank"
                  rel="noreferrer"
                  className="desk-btn-ghost p-1 shrink-0"
                  title="Open raw file"
                  aria-label={`Open ${asset.originalFilename}`}
                >
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Academic Sub-Panels Tabs */}
      <section className="desk-pane overflow-hidden">
        <div
          className="px-4 border-b flex flex-wrap items-center gap-1"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-rail)' }}
        >
          {(
            [
              { id: 'lectures', label: `Lectures (${lectures.length})`, icon: BookOpen },
              { id: 'skill-tree', label: `Skill Tree (${conceptCount})`, icon: GitBranch },
              { id: 'assignments', label: `Assignments (${assignments.length})`, icon: ClipboardList },
              { id: 'exams', label: `Exams (${exams.length})`, icon: GraduationCap },
              { id: 'dbl', label: `DBL Milestones (${dblMilestones.length})`, icon: Users },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className="relative inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium cursor-pointer transition-colors"
                style={{
                  color: active ? 'var(--ink-primary)' : 'var(--ink-muted)',
                }}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                {label}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-1.5 bottom-0 h-[2px] rounded-full"
                    style={{ backgroundColor: 'var(--accent-primary)' }}
                  />
                )}
              </button>
            );
          })}
        </div>

        <div className="p-4 sm:p-5">
          {/* Lectures Tab */}
          {activeTab === 'lectures' && (
            <div className="space-y-4">
              <form
                onSubmit={handleLectureAdd}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
              >
                <div className="sm:col-span-2">
                  <label htmlFor="course-lecture-week" className="wb-field-label">
                    Week
                  </label>
                  <input
                    id="course-lecture-week"
                    aria-label="Lecture week number"
                    type="number"
                    min={1}
                    max={12}
                    value={lectureWeek}
                    onChange={(e) => setLectureWeek(Number.parseInt(e.target.value, 10) || 1)}
                    className="desk-input w-full font-mono-code tabular-nums"
                  />
                </div>
                <div className="sm:col-span-8">
                  <label htmlFor="course-lecture-title" className="wb-field-label">
                    Lecture title
                  </label>
                  <input
                    id="course-lecture-title"
                    aria-label="Lecture title"
                    type="text"
                    value={lectureTitle}
                    onChange={(e) => setLectureTitle(e.target.value)}
                    placeholder="e.g. Lecture 4: Natural Deduction"
                    className="desk-input w-full"
                  />
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={createLectureMutation.isPending || !lectureTitle.trim()}
                    className="desk-btn-primary w-full px-3 py-2 text-xs cursor-pointer"
                  >
                    Add Lecture
                  </button>
                </div>
              </form>

              {lectures.length === 0 ? (
                <p className="text-xs py-2 m-0" style={{ color: 'var(--ink-muted)' }}>
                  No lectures recorded yet. Add your weekly lectures above to schedule them in Today&apos;s Queue.
                </p>
              ) : (
                <ul
                  className="border rounded-md divide-y list-none p-0 m-0"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {lectures.map((lec) => (
                    <li
                      key={lec.id}
                      className="wb-row px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="flex items-baseline gap-2.5 min-w-0">
                        <span className="font-mono-code text-xs shrink-0 tabular-nums" style={{ color: 'var(--ink-muted)' }}>
                          Week {lec.weekNumber}
                        </span>
                        <p className="text-sm font-medium m-0 truncate">{lec.title}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          aria-label={`Status for ${lec.title}`}
                          value={lec.status}
                          onChange={(e) =>
                            updateLectureMutation.mutate({
                              id: lec.id,
                              status: e.target.value as LectureStatus,
                            })
                          }
                          className="desk-input text-xs py-1"
                        >
                          {LECTURE_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            startSessionMutation.mutate({
                              mode: 'LectureLearning',
                              lectureId: lec.id,
                              activeAssetId: newestPdfAsset?.id ?? null,
                            })
                          }
                          className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs cursor-pointer"
                        >
                          <Play className="w-3 h-3" aria-hidden="true" />
                          Study
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Skill Tree Tab */}
          {activeTab === 'skill-tree' && (
            <CourseSkillTree
              courseId={courseId}
              lectures={lectures}
              assets={assets}
              studyPending={startSessionMutation.isPending}
              onStudyConcept={(concept) =>
                startSessionMutation.mutate({
                  mode: 'LectureLearning',
                  lectureId: concept.lectureId ?? undefined,
                  targetConceptIds: [concept.id],
                  activeAssetId: concept.sourceAssetId ?? newestPdfAsset?.id ?? null,
                  activePageNumber: concept.sourcePageStart ?? null,
                })
              }
            />
          )}

          {/* Assignments Tab */}
          {activeTab === 'assignments' && (
            <div className="space-y-4">
              <form
                onSubmit={handleAssignmentAdd}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
              >
                <div className="sm:col-span-4">
                  <label htmlFor="course-asgn-title" className="wb-field-label">
                    Title
                  </label>
                  <input
                    id="course-asgn-title"
                    aria-label="Assignment title"
                    type="text"
                    value={assignmentTitle}
                    onChange={(e) => setAssignmentTitle(e.target.value)}
                    placeholder="e.g. Homework 3: Structural Induction"
                    className="desk-input w-full"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label htmlFor="course-asgn-due" className="wb-field-label">
                    Due date
                  </label>
                  <input
                    id="course-asgn-due"
                    aria-label="Assignment due date"
                    type="date"
                    value={assignmentDueAt}
                    onChange={(e) => setAssignmentDueAt(e.target.value)}
                    className="desk-input w-full font-mono-code"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="course-asgn-platform" className="wb-field-label">
                    Platform
                  </label>
                  <select
                    id="course-asgn-platform"
                    aria-label="Assignment platform"
                    value={assignmentPlatform}
                    onChange={(e) => setAssignmentPlatform(e.target.value as AssignmentPlatform)}
                    className="desk-input w-full"
                  >
                    {ASSIGNMENT_PLATFORMS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-1">
                  <label htmlFor="course-asgn-weight" className="wb-field-label">
                    Weight %
                  </label>
                  <input
                    id="course-asgn-weight"
                    aria-label="Assignment weight percent"
                    type="number"
                    min={0}
                    max={100}
                    value={assignmentWeight}
                    onChange={(e) => setAssignmentWeight(Number.parseFloat(e.target.value) || 0)}
                    className="desk-input w-full font-mono-code tabular-nums"
                    title="Weight %"
                  />
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={createAssignmentMutation.isPending || !assignmentTitle.trim()}
                    className="desk-btn-primary w-full px-3 py-2 text-xs cursor-pointer"
                  >
                    Add
                  </button>
                </div>
              </form>

              {assignments.length === 0 ? (
                <p className="text-xs py-2 m-0" style={{ color: 'var(--ink-muted)' }}>
                  No assignments added yet.
                </p>
              ) : (
                <ul
                  className="border rounded-md divide-y list-none p-0 m-0"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {assignments.map((a) => (
                    <li
                      key={a.id}
                      className="wb-row px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium m-0">{a.title}</p>
                        <p className="text-xs mt-0.5 mb-0 tabular-nums" style={{ color: 'var(--ink-muted)' }}>
                          {a.platform} · {a.weightPct}% weight
                          {a.dueAt ? ` · Due ${new Date(a.dueAt).toLocaleDateString()}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          aria-label={`Status for ${a.title}`}
                          value={a.status}
                          onChange={(e) =>
                            updateAssignmentMutation.mutate({
                              id: a.id,
                              status: e.target.value as AssignmentStatus,
                            })
                          }
                          className="desk-input text-xs py-1"
                        >
                          {ASSIGNMENT_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            startSessionMutation.mutate({
                              mode: 'AssignmentCoach',
                              assignmentId: a.id,
                              activeAssetId: newestPdfAsset?.id ?? null,
                            })
                          }
                          className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs cursor-pointer"
                        >
                          <Play className="w-3 h-3" aria-hidden="true" />
                          Coach
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Exams Tab */}
          {activeTab === 'exams' && (
            <div className="space-y-4">
              <form
                onSubmit={handleExamAdd}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
              >
                <div className="sm:col-span-2">
                  <label htmlFor="course-exam-kind" className="wb-field-label">
                    Kind
                  </label>
                  <select
                    id="course-exam-kind"
                    aria-label="Exam kind"
                    value={examKind}
                    onChange={(e) => setExamKind(e.target.value as ExamKind)}
                    className="desk-input w-full"
                  >
                    {EXAM_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-3">
                  <label htmlFor="course-exam-title" className="wb-field-label">
                    Exam title
                  </label>
                  <input
                    id="course-exam-title"
                    aria-label="Exam title"
                    type="text"
                    value={examTitle}
                    onChange={(e) => setExamTitle(e.target.value)}
                    placeholder="e.g. Final Written Exam"
                    className="desk-input w-full"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="course-exam-date" className="wb-field-label">
                    Date
                  </label>
                  <input
                    id="course-exam-date"
                    aria-label="Exam date"
                    type="date"
                    value={examAt}
                    onChange={(e) => setExamAt(e.target.value)}
                    className="desk-input w-full font-mono-code"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="course-exam-aids" className="wb-field-label">
                    Allowed aids
                  </label>
                  <select
                    id="course-exam-aids"
                    aria-label="Allowed aids"
                    value={examAids}
                    onChange={(e) => setExamAids(e.target.value as AllowedAids)}
                    className="desk-input w-full"
                  >
                    {ALLOWED_AIDS.map((aid) => (
                      <option key={aid} value={aid}>
                        {aid}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-1">
                  <label htmlFor="course-exam-min" className="wb-field-label">
                    Min grade
                  </label>
                  <input
                    id="course-exam-min"
                    aria-label="Min pass grade"
                    type="number"
                    min={1}
                    max={10}
                    step={0.1}
                    value={examPassThreshold}
                    onChange={(e) => setExamPassThreshold(e.target.value)}
                    className="desk-input w-full font-mono-code tabular-nums"
                    title="Pass threshold"
                  />
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={createExamMutation.isPending || !examTitle.trim()}
                    className="desk-btn-primary w-full px-3 py-2 text-xs cursor-pointer"
                  >
                    Add Exam
                  </button>
                </div>
              </form>

              {exams.length === 0 ? (
                <p className="text-xs py-2 m-0" style={{ color: 'var(--ink-muted)' }}>
                  No exams configured yet. Add midterms or finals to track live readiness and pass-risk.
                </p>
              ) : (
                <ul
                  className="border rounded-md divide-y list-none p-0 m-0"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {exams.map((exam) => (
                    <li
                      key={exam.id}
                      className="wb-row px-4 py-3 flex flex-wrap items-start justify-between gap-3"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className="text-[11px] px-1.5 py-0.5 rounded font-medium"
                            style={{ backgroundColor: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                          >
                            {exam.kind}
                          </span>
                          <Link
                            to={`/exams/${exam.id}`}
                            className="text-sm font-semibold no-underline hover:underline"
                            style={{ color: 'var(--ink-primary)' }}
                          >
                            {exam.title}
                          </Link>
                        </div>
                        <p className="text-xs mt-1 mb-0 tabular-nums" style={{ color: 'var(--ink-muted)' }}>
                          {new Date(exam.examAt).toLocaleDateString()} · {exam.durationMinutes} min · {exam.allowedAids}
                          {exam.passThreshold !== null ? ` · Min grade ${exam.passThreshold.toFixed(1)}` : ''}
                        </p>
                        <ExamReadinessInline examId={exam.id} />
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/exams/${exam.id}`}
                          className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs no-underline"
                        >
                          Open Exam Hub
                        </Link>
                        <button
                          type="button"
                          onClick={() =>
                            startSessionMutation.mutate({
                              mode: 'ExamPrepCoached',
                              examId: exam.id,
                              activeAssetId: newestPdfAsset?.id ?? null,
                            })
                          }
                          className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
                        >
                          <Play className="w-3 h-3" aria-hidden="true" />
                          Exam Prep
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* DBL Milestones Tab */}
          {activeTab === 'dbl' && (
            <div className="space-y-4">
              <form
                onSubmit={handleDblAdd}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
              >
                <div className="sm:col-span-4">
                  <label htmlFor="course-dbl-title" className="wb-field-label">
                    Title
                  </label>
                  <input
                    id="course-dbl-title"
                    aria-label="Milestone title"
                    type="text"
                    value={dblTitle}
                    onChange={(e) => setDblTitle(e.target.value)}
                    placeholder="e.g. Sprint 2 Architecture Review"
                    className="desk-input w-full"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label htmlFor="course-dbl-due" className="wb-field-label">
                    Due date
                  </label>
                  <input
                    id="course-dbl-due"
                    aria-label="Milestone due date"
                    type="date"
                    value={dblDueAt}
                    onChange={(e) => setDblDueAt(e.target.value)}
                    className="desk-input w-full font-mono-code"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label htmlFor="course-dbl-deliv" className="wb-field-label">
                    Deliverables
                  </label>
                  <input
                    id="course-dbl-deliv"
                    aria-label="Owned deliverables"
                    type="text"
                    value={dblDeliverables}
                    onChange={(e) => setDblDeliverables(e.target.value)}
                    placeholder="Comma-separated"
                    className="desk-input w-full"
                  />
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={createDblMutation.isPending || !dblTitle.trim()}
                    className="desk-btn-primary w-full px-3 py-2 text-xs cursor-pointer"
                  >
                    Add
                  </button>
                </div>
              </form>

              {dblMilestones.length === 0 ? (
                <p className="text-xs py-2 m-0" style={{ color: 'var(--ink-muted)' }}>
                  No DBL milestones yet.
                </p>
              ) : (
                <ul
                  className="border rounded-md divide-y list-none p-0 m-0"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {dblMilestones.map((ms) => (
                    <li
                      key={ms.id}
                      className="wb-row px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium m-0">{ms.title}</p>
                        <p className="text-xs mt-0.5 mb-0" style={{ color: 'var(--ink-muted)' }}>
                          {ms.dueAt ? `Due ${new Date(ms.dueAt).toLocaleDateString()}` : 'No due date'}
                          {ms.ownedDeliverables.length > 0
                            ? ` · Deliverables: ${ms.ownedDeliverables.join(', ')}`
                            : ''}
                        </p>
                      </div>
                      <select
                        aria-label={`Status for ${ms.title}`}
                        value={ms.status}
                        onChange={(e) =>
                          updateDblMutation.mutate({
                            id: ms.id,
                            status: e.target.value as DblStatus,
                          })
                        }
                        className="desk-input text-xs py-1"
                      >
                        {DBL_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
