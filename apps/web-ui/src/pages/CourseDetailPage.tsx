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
  Plus,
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
    <div className="mt-2 space-y-1">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-mono-code font-semibold" style={{ color: 'var(--accent-indigo)' }}>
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
      <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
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
      <div className="desk-pane p-8 text-sm" style={{ color: 'var(--ink-muted)' }}>
        Loading course workspace...
      </div>
    );
  }

  if (courseQuery.isError || !courseQuery.data) {
    return (
      <div className="desk-pane p-8 space-y-3">
        <p className="text-sm font-medium">Course not found.</p>
        <Link to="/courses" className="desk-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs no-underline">
          <ArrowLeft className="w-3.5 h-3.5" />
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
    <div className="space-y-6">
      {/* Course Header */}
      <div className="desk-pane p-5 space-y-4" style={{ borderTop: `3px solid ${course.colorHex}` }}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <Link
              to="/courses"
              className="inline-flex items-center gap-1 text-xs mb-2 no-underline"
              style={{ color: 'var(--ink-muted)' }}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              All Courses
            </Link>
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="font-mono-code text-sm font-semibold px-2 py-0.5 rounded" style={{ backgroundColor: 'var(--bg-pane-elevated)', color: 'var(--accent-indigo)' }}>
                {course.code}
              </span>
              <h1 className="text-2xl font-semibold tracking-tight">{course.name}</h1>
            </div>
            <p className="text-xs mt-1.5" style={{ color: 'var(--ink-muted)' }}>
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
                  activeAssetId: newestPdfAsset?.id ?? null,
                })
              }
              className="desk-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs cursor-pointer"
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
              className="desk-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-xs cursor-pointer"
            >
              <ClipboardList className="w-3.5 h-3.5" aria-hidden="true" />
              Start Assignment Coach
            </button>
          </div>
        </div>

        {/* Calm Pass-Risk Alert */}
        {passRisk?.evaluation.passRiskWarning && (
          <div
            className="rounded-xl px-4 py-3 flex items-start gap-2.5 text-xs"
            style={{
              backgroundColor: 'var(--accent-amber-soft)',
              border: '1px solid color-mix(in srgb, var(--accent-amber) 35%, transparent)',
            }}
          >
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--accent-amber)' }} />
            <div>
              <p className="font-semibold" style={{ color: 'var(--ink-primary)' }}>
                Pass-Floor Insight ({passRisk.verifiedExamMasteryPct}% verified exam mastery)
              </p>
              <p className="mt-0.5" style={{ color: 'var(--ink-secondary)' }}>
                {passRisk.evaluation.passRiskWarning}
              </p>
            </div>
          </div>
        )}

        {actionError && (
          <div
            role="alert"
            className="rounded-xl px-4 py-2.5 text-xs"
            style={{ backgroundColor: 'var(--accent-amber-soft)', color: 'var(--accent-amber)' }}
          >
            {actionError}
          </div>
        )}
      </div>

      {/* Materials & Drag-and-Drop PDF/ZIP Uploader */}
      <section className="desk-pane p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold inline-flex items-center gap-2">
              <FileText className="w-4 h-4" style={{ color: 'var(--accent-sky)' }} aria-hidden="true" />
              Course Materials &amp; Slides ({assets.length})
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--ink-muted)' }}>
              Drop lecture PDFs, past exams, code starters, or Canvas ZIP bundles. PDFs are indexed per page automatically.
            </p>
          </div>

          <div className="flex items-center gap-2">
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
          </div>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          className="rounded-xl border-2 border-dashed p-6 text-center transition-colors"
          style={{
            borderColor: dragActive ? 'var(--accent-indigo)' : 'var(--border-strong)',
            backgroundColor: dragActive ? 'var(--accent-indigo-soft)' : 'var(--bg-pane-elevated)',
          }}
        >
          <Upload className="w-6 h-6 mx-auto mb-2" style={{ color: 'var(--accent-indigo)' }} aria-hidden="true" />
          <p className="text-sm font-medium">
            {uploadMutation.isPending ? 'Uploading & indexing...' : 'Drag and drop PDFs, ZIPs, or images here'}
          </p>
          <p className="text-xs mt-1 mb-3" style={{ color: 'var(--ink-muted)' }}>
            Stored locally in your Aristotle vault and available immediately in Study Desk sessions.
          </p>
          <label
            htmlFor="course-asset-file-input"
            className="desk-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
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

        {assets.length > 0 && (
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {assets.map((asset) => (
              <li
                key={asset.id}
                className="desk-pane-subtle p-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium truncate">{asset.originalFilename}</span>
                    <span
                      className="text-[10px] px-1.5 py-0.5 rounded shrink-0"
                      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--ink-secondary)' }}
                    >
                      {asset.kind}
                    </span>
                  </div>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--ink-muted)' }}>
                    {asset.pageCount > 0 ? `${asset.pageCount} pages · ` : ''}
                    {formatBytes(asset.byteSize)} · {asset.textIndexStatus}
                  </p>
                </div>

                <a
                  href={apiClient.getAssetFileUrl(asset.id)}
                  target="_blank"
                  rel="noreferrer"
                  className="desk-btn-secondary p-1.5 shrink-0"
                  title="Open raw file"
                  aria-label={`Open ${asset.originalFilename}`}
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Academic Sub-Panels Tabs */}
      <section className="desk-pane p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-2 border-b pb-3" style={{ borderColor: 'var(--border-subtle)' }}>
          {(
            [
              { id: 'lectures', label: `Lectures (${lectures.length})`, icon: BookOpen },
              { id: 'skill-tree', label: `Skill Tree (${conceptCount})`, icon: GitBranch },
              { id: 'assignments', label: `Assignments (${assignments.length})`, icon: ClipboardList },
              { id: 'exams', label: `Exams (${exams.length})`, icon: GraduationCap },
              { id: 'dbl', label: `DBL Milestones (${dblMilestones.length})`, icon: Users },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
              style={{
                backgroundColor:
                  activeTab === id ? 'var(--accent-indigo-soft)' : 'transparent',
                color: activeTab === id ? 'var(--accent-indigo)' : 'var(--ink-secondary)',
              }}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>

        {/* Lectures Tab */}
        {activeTab === 'lectures' && (
          <div className="space-y-4">
            <form onSubmit={handleLectureAdd} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <input
                aria-label="Lecture week number"
                type="number"
                min={1}
                max={12}
                value={lectureWeek}
                onChange={(e) => setLectureWeek(Number.parseInt(e.target.value, 10) || 1)}
                className="desk-input sm:col-span-2"
                placeholder="Week"
              />
              <input
                aria-label="Lecture title"
                type="text"
                value={lectureTitle}
                onChange={(e) => setLectureTitle(e.target.value)}
                placeholder="e.g. Lecture 4: Natural Deduction"
                className="desk-input sm:col-span-8"
              />
              <button
                type="submit"
                disabled={createLectureMutation.isPending || !lectureTitle.trim()}
                className="desk-btn-primary sm:col-span-2 px-3 py-2 text-xs cursor-pointer"
              >
                Add Lecture
              </button>
            </form>

            {lectures.length === 0 ? (
              <p className="text-xs py-2" style={{ color: 'var(--ink-muted)' }}>
                No lectures recorded yet. Add your weekly lectures above to schedule them in Today&apos;s Queue.
              </p>
            ) : (
              <ul className="space-y-2">
                {lectures.map((lec) => (
                  <li
                    key={lec.id}
                    className="desk-pane-subtle p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <span className="font-mono-code text-xs" style={{ color: 'var(--ink-muted)' }}>
                        Week {lec.weekNumber}
                      </span>
                      <p className="text-sm font-medium">{lec.title}</p>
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
                        className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs cursor-pointer"
                      >
                        <Play className="w-3 h-3" />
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
            <form onSubmit={handleAssignmentAdd} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <input
                aria-label="Assignment title"
                type="text"
                value={assignmentTitle}
                onChange={(e) => setAssignmentTitle(e.target.value)}
                placeholder="e.g. Homework 3: Structural Induction"
                className="desk-input sm:col-span-4"
              />
              <input
                aria-label="Assignment due date"
                type="date"
                value={assignmentDueAt}
                onChange={(e) => setAssignmentDueAt(e.target.value)}
                className="desk-input sm:col-span-3"
              />
              <select
                aria-label="Assignment platform"
                value={assignmentPlatform}
                onChange={(e) => setAssignmentPlatform(e.target.value as AssignmentPlatform)}
                className="desk-input sm:col-span-2"
              >
                {ASSIGNMENT_PLATFORMS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <input
                aria-label="Assignment weight percent"
                type="number"
                min={0}
                max={100}
                value={assignmentWeight}
                onChange={(e) => setAssignmentWeight(Number.parseFloat(e.target.value) || 0)}
                className="desk-input sm:col-span-1"
                title="Weight %"
              />
              <button
                type="submit"
                disabled={createAssignmentMutation.isPending || !assignmentTitle.trim()}
                className="desk-btn-primary sm:col-span-2 px-3 py-2 text-xs cursor-pointer"
              >
                Add
              </button>
            </form>

            {assignments.length === 0 ? (
              <p className="text-xs py-2" style={{ color: 'var(--ink-muted)' }}>
                No assignments added yet.
              </p>
            ) : (
              <ul className="space-y-2">
                {assignments.map((a) => (
                  <li
                    key={a.id}
                    className="desk-pane-subtle p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-sm font-medium">{a.title}</p>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--ink-muted)' }}>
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
                        className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs cursor-pointer"
                      >
                        <Play className="w-3 h-3" />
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
            <form onSubmit={handleExamAdd} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <select
                aria-label="Exam kind"
                value={examKind}
                onChange={(e) => setExamKind(e.target.value as ExamKind)}
                className="desk-input sm:col-span-2"
              >
                {EXAM_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
              <input
                aria-label="Exam title"
                type="text"
                value={examTitle}
                onChange={(e) => setExamTitle(e.target.value)}
                placeholder="e.g. Final Written Exam"
                className="desk-input sm:col-span-3"
              />
              <input
                aria-label="Exam date"
                type="date"
                value={examAt}
                onChange={(e) => setExamAt(e.target.value)}
                className="desk-input sm:col-span-2"
              />
              <select
                aria-label="Allowed aids"
                value={examAids}
                onChange={(e) => setExamAids(e.target.value as AllowedAids)}
                className="desk-input sm:col-span-2"
              >
                {ALLOWED_AIDS.map((aid) => (
                  <option key={aid} value={aid}>
                    {aid}
                  </option>
                ))}
              </select>
              <input
                aria-label="Min pass grade"
                type="number"
                min={1}
                max={10}
                step={0.1}
                value={examPassThreshold}
                onChange={(e) => setExamPassThreshold(e.target.value)}
                className="desk-input sm:col-span-1"
                title="Pass threshold"
              />
              <button
                type="submit"
                disabled={createExamMutation.isPending || !examTitle.trim()}
                className="desk-btn-primary sm:col-span-2 px-3 py-2 text-xs cursor-pointer"
              >
                Add Exam
              </button>
            </form>

            {exams.length === 0 ? (
              <p className="text-xs py-2" style={{ color: 'var(--ink-muted)' }}>
                No exams configured yet. Add midterms or finals to track live readiness and pass-risk.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {exams.map((exam) => (
                  <li key={exam.id} className="desk-pane-subtle p-4 flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span
                          className="text-[11px] px-2 py-0.5 rounded font-medium"
                          style={{ backgroundColor: 'var(--accent-indigo-soft)', color: 'var(--accent-indigo)' }}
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
                      <p className="text-xs mt-1" style={{ color: 'var(--ink-muted)' }}>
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
                        <Play className="w-3 h-3" />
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
            <form onSubmit={handleDblAdd} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <input
                aria-label="Milestone title"
                type="text"
                value={dblTitle}
                onChange={(e) => setDblTitle(e.target.value)}
                placeholder="e.g. Sprint 2 Architecture Review"
                className="desk-input sm:col-span-4"
              />
              <input
                aria-label="Milestone due date"
                type="date"
                value={dblDueAt}
                onChange={(e) => setDblDueAt(e.target.value)}
                className="desk-input sm:col-span-3"
              />
              <input
                aria-label="Owned deliverables"
                type="text"
                value={dblDeliverables}
                onChange={(e) => setDblDeliverables(e.target.value)}
                placeholder="Deliverables (comma-separated)"
                className="desk-input sm:col-span-3"
              />
              <button
                type="submit"
                disabled={createDblMutation.isPending || !dblTitle.trim()}
                className="desk-btn-primary sm:col-span-2 px-3 py-2 text-xs cursor-pointer"
              >
                Add
              </button>
            </form>

            {dblMilestones.length === 0 ? (
              <p className="text-xs py-2" style={{ color: 'var(--ink-muted)' }}>
                No DBL milestones yet.
              </p>
            ) : (
              <ul className="space-y-2">
                {dblMilestones.map((ms) => (
                  <li
                    key={ms.id}
                    className="desk-pane-subtle p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-sm font-medium">{ms.title}</p>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--ink-muted)' }}>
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
      </section>
    </div>
  );
}
