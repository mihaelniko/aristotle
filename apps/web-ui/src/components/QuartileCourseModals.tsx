import { useEffect, useState, type FormEvent } from 'react';
import {
  ASSESSMENT_CATEGORIES,
  CODE_LANGUAGES,
  COURSE_ARCHETYPES,
  QUARTILE_STATUSES,
  type AssessmentCategory,
  type CodeLanguage,
  type CourseArchetype,
  type GradingComponent,
  type GradingPassThreshold,
  type GradingRules,
  type QuartileStatus,
} from '@aristotle/shared';
import { Plus, Trash2, X } from 'lucide-react';
import type {
  Course,
  CreateCourseRequest,
  CreateQuartileRequest,
  Quartile,
} from '../lib/api-client.js';

// ── Smart Date Defaults for TU/e Quartiles ────────────────────────────────────

function computeSmartQuartileDates(academicYearLabel: string, quartileNumber: number) {
  const match = academicYearLabel.match(/(\d{4})\s*-\s*(\d{4})/);
  const startYear = match ? Number.parseInt(match[1], 10) : new Date().getFullYear();
  const nextYear = match ? Number.parseInt(match[2], 10) : startYear + 1;

  switch (quartileNumber) {
    case 1:
      return {
        startDate: `${startYear}-09-01`,
        endDate: `${startYear}-11-08`,
        examStartDate: `${startYear}-10-26`,
        examEndDate: `${startYear}-11-08`,
      };
    case 2:
      return {
        startDate: `${startYear}-11-09`,
        endDate: `${nextYear}-01-31`,
        examStartDate: `${nextYear}-01-18`,
        examEndDate: `${nextYear}-01-31`,
      };
    case 3:
      return {
        startDate: `${nextYear}-02-01`,
        endDate: `${nextYear}-04-18`,
        examStartDate: `${nextYear}-04-05`,
        examEndDate: `${nextYear}-04-18`,
      };
    default:
      return {
        startDate: `${nextYear}-04-19`,
        endDate: `${nextYear}-07-04`,
        examStartDate: `${nextYear}-06-21`,
        examEndDate: `${nextYear}-07-04`,
      };
  }
}

export function defaultGradingRulesForArchetype(archetype: CourseArchetype): GradingRules {
  if (archetype === 'DblGroupProject') {
    return {
      components: [
        {
          id: 'dbl-deliverables',
          name: 'DBL Milestones & Report',
          category: 'DblDeliverable',
          weightPct: 70,
          dropLowestK: 0,
        },
        {
          id: 'dbl-individual',
          name: 'Individual Assessment',
          category: 'FinalExam',
          weightPct: 30,
          dropLowestK: 0,
        },
      ],
      passThresholds: [
        { scope: 'component', componentId: 'dbl-individual', minGrade: 5.0 },
        { scope: 'overall', minGrade: 5.5 },
      ],
    };
  }

  return {
    components: [
      {
        id: 'final-exam',
        name: 'Final Exam',
        category: 'FinalExam',
        weightPct: 70,
        dropLowestK: 0,
      },
      {
        id: 'weekly-quizzes',
        name: 'Weekly Quizzes / Homework',
        category: 'WeeklyQuiz',
        weightPct: 30,
        dropLowestK: 1,
      },
    ],
    passThresholds: [
      { scope: 'component', componentId: 'final-exam', minGrade: 5.0 },
      { scope: 'overall', minGrade: 5.5 },
    ],
  };
}

export const COURSE_COLOR_SWATCHES = [
  '#818CF8',
  '#38BDF8',
  '#10B981',
  '#F59E0B',
  '#A78BFA',
  '#FB7185',
];

export const ARCHETYPE_LABELS: Record<CourseArchetype, string> = {
  MathTheory: 'Math / Theory',
  ProgrammingSystems: 'Programming & Systems',
  Hybrid: 'Hybrid (Theory + Labs)',
  DblGroupProject: 'DBL Group Project',
};

// ── Quartile Modal ────────────────────────────────────────────────────────────

export interface QuartileFormModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (payload: CreateQuartileRequest) => Promise<void>;
  submitting?: boolean;
  errorMessage?: string | null;
}

export function QuartileFormModal({
  open,
  onClose,
  onSubmit,
  submitting = false,
  errorMessage = null,
}: QuartileFormModalProps) {
  const [academicYearLabel, setAcademicYearLabel] = useState('2026-2027');
  const [number, setNumber] = useState(2);
  const [status, setStatus] = useState<QuartileStatus>('Active');
  const initialDates = computeSmartQuartileDates('2026-2027', 2);
  const [startDate, setStartDate] = useState(initialDates.startDate);
  const [endDate, setEndDate] = useState(initialDates.endDate);
  const [examStartDate, setExamStartDate] = useState(initialDates.examStartDate);
  const [examEndDate, setExamEndDate] = useState(initialDates.examEndDate);
  const [datesTouched, setDatesTouched] = useState(false);

  useEffect(() => {
    if (!datesTouched) {
      const smart = computeSmartQuartileDates(academicYearLabel, number);
      setStartDate(smart.startDate);
      setEndDate(smart.endDate);
      setExamStartDate(smart.examStartDate);
      setExamEndDate(smart.examEndDate);
    }
  }, [academicYearLabel, number, datesTouched]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!academicYearLabel.trim()) return;
    await onSubmit({
      academicYearLabel: academicYearLabel.trim(),
      number,
      startDate,
      endDate,
      examStartDate,
      examEndDate,
      status,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(9, 11, 16, 0.72)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="quartile-modal-title"
    >
      <div className="desk-pane w-full max-w-lg p-6 shadow-2xl">
        <div className="flex items-center justify-between gap-4 mb-5">
          <div>
            <h2 id="quartile-modal-title" className="text-lg font-semibold">
              New Quartile
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--ink-muted)' }}>
              TU/e 10-week quartile schedule with pre-filled exam block dates.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quartile dialog"
            className="p-1.5 rounded-lg cursor-pointer"
            style={{ color: 'var(--ink-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label
                htmlFor="quartile-academic-year"
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--ink-secondary)' }}
              >
                Academic Year
              </label>
              <input
                id="quartile-academic-year"
                type="text"
                required
                value={academicYearLabel}
                onChange={(e) => setAcademicYearLabel(e.target.value)}
                placeholder="2026-2027"
                className="desk-input w-full"
              />
            </div>

            <div>
              <label
                htmlFor="quartile-number"
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--ink-secondary)' }}
              >
                Quartile Number
              </label>
              <select
                id="quartile-number"
                value={number}
                onChange={(e) => setNumber(Number.parseInt(e.target.value, 10))}
                className="desk-input w-full"
              >
                {[1, 2, 3, 4].map((q) => (
                  <option key={q} value={q}>
                    Q{q}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label
                htmlFor="quartile-start-date"
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--ink-secondary)' }}
              >
                Start Date
              </label>
              <input
                id="quartile-start-date"
                type="date"
                required
                value={startDate}
                onChange={(e) => {
                  setDatesTouched(true);
                  setStartDate(e.target.value);
                }}
                className="desk-input w-full"
              />
            </div>
            <div>
              <label
                htmlFor="quartile-end-date"
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--ink-secondary)' }}
              >
                End Date
              </label>
              <input
                id="quartile-end-date"
                type="date"
                required
                value={endDate}
                onChange={(e) => {
                  setDatesTouched(true);
                  setEndDate(e.target.value);
                }}
                className="desk-input w-full"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label
                htmlFor="quartile-exam-start"
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--ink-secondary)' }}
              >
                Exam Weeks Start
              </label>
              <input
                id="quartile-exam-start"
                type="date"
                required
                value={examStartDate}
                onChange={(e) => {
                  setDatesTouched(true);
                  setExamStartDate(e.target.value);
                }}
                className="desk-input w-full"
              />
            </div>
            <div>
              <label
                htmlFor="quartile-exam-end"
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--ink-secondary)' }}
              >
                Exam Weeks End
              </label>
              <input
                id="quartile-exam-end"
                type="date"
                required
                value={examEndDate}
                onChange={(e) => {
                  setDatesTouched(true);
                  setExamEndDate(e.target.value);
                }}
                className="desk-input w-full"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="quartile-status"
              className="block text-xs font-medium mb-1.5"
              style={{ color: 'var(--ink-secondary)' }}
            >
              Status
            </label>
            <select
              id="quartile-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as QuartileStatus)}
              className="desk-input w-full"
            >
              {QUARTILE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          {errorMessage && (
            <p
              role="alert"
              className="text-xs px-3 py-2 rounded-lg"
              style={{ backgroundColor: 'var(--accent-amber-soft)', color: 'var(--accent-amber)' }}
            >
              {errorMessage}
            </p>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="desk-btn-secondary px-4 py-2 text-sm cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="desk-btn-primary px-4 py-2 text-sm cursor-pointer"
            >
              {submitting ? 'Saving...' : 'Save Quartile'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Course Form Modal (Create & Edit with TU/e Pass-Rule Editor) ──────────────

export interface CourseFormModalProps {
  open: boolean;
  quartiles: Quartile[];
  defaultQuartileId?: string;
  initialCourse?: Course | null;
  onClose: () => void;
  onSubmit: (payload: CreateCourseRequest) => Promise<void>;
  submitting?: boolean;
  errorMessage?: string | null;
}

function createUniqueComponentId(existing: ReadonlyArray<GradingComponent>): string {
  const existingIds = new Set(existing.map((c) => c.id));
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    let candidate = `comp-${crypto.randomUUID()}`;
    while (existingIds.has(candidate)) {
      candidate = `comp-${crypto.randomUUID()}`;
    }
    return candidate;
  }
  let counter = existing.length + 1;
  while (existingIds.has(`comp-${counter}`)) {
    counter += 1;
  }
  return `comp-${counter}`;
}

export function CourseFormModal({
  open,
  quartiles,
  defaultQuartileId,
  initialCourse = null,
  onClose,
  onSubmit,
  submitting = false,
  errorMessage = null,
}: CourseFormModalProps) {
  const activeOrFirstQuartile =
    defaultQuartileId ??
    quartiles.find((q) => q.status === 'Active')?.id ??
    quartiles[0]?.id ??
    '';

  const [quartileId, setQuartileId] = useState(initialCourse?.quartileId ?? activeOrFirstQuartile);
  const [code, setCode] = useState(initialCourse?.code ?? '');
  const [name, setName] = useState(initialCourse?.name ?? '');
  const [ects, setEcts] = useState(initialCourse?.ects ?? 5);
  const [archetype, setArchetype] = useState<CourseArchetype>(
    initialCourse?.archetype ?? 'MathTheory'
  );
  const [defaultCodeLanguage, setDefaultCodeLanguage] = useState<CodeLanguage>(
    initialCourse?.defaultCodeLanguage ?? 'python'
  );
  const [targetGrade, setTargetGrade] = useState(initialCourse?.targetGrade ?? 7.5);
  const [colorHex, setColorHex] = useState(initialCourse?.colorHex ?? COURSE_COLOR_SWATCHES[0]);
  const [components, setComponents] = useState<GradingComponent[]>(
    initialCourse?.gradingRules?.components?.length
      ? initialCourse.gradingRules.components
      : defaultGradingRulesForArchetype(initialCourse?.archetype ?? 'MathTheory').components
  );
  const [passThresholds, setPassThresholds] = useState<GradingPassThreshold[]>(
    initialCourse?.gradingRules?.passThresholds?.length
      ? initialCourse.gradingRules.passThresholds
      : defaultGradingRulesForArchetype(initialCourse?.archetype ?? 'MathTheory').passThresholds
  );

  useEffect(() => {
    if (!open) return;
    if (initialCourse) {
      setQuartileId(initialCourse.quartileId);
      setCode(initialCourse.code);
      setName(initialCourse.name);
      setEcts(initialCourse.ects);
      setArchetype(initialCourse.archetype);
      setDefaultCodeLanguage(initialCourse.defaultCodeLanguage);
      setTargetGrade(initialCourse.targetGrade);
      setColorHex(initialCourse.colorHex);
      setComponents(
        initialCourse.gradingRules.components.length
          ? initialCourse.gradingRules.components
          : defaultGradingRulesForArchetype(initialCourse.archetype).components
      );
      setPassThresholds(
        initialCourse.gradingRules.passThresholds.length
          ? initialCourse.gradingRules.passThresholds
          : defaultGradingRulesForArchetype(initialCourse.archetype).passThresholds
      );
    } else {
      setQuartileId(activeOrFirstQuartile);
      setCode('');
      setName('');
      setEcts(5);
      setArchetype('MathTheory');
      setDefaultCodeLanguage('python');
      setTargetGrade(7.5);
      setColorHex(COURSE_COLOR_SWATCHES[0]);
      const defaults = defaultGradingRulesForArchetype('MathTheory');
      setComponents(defaults.components);
      setPassThresholds(defaults.passThresholds);
    }
  }, [open, initialCourse, activeOrFirstQuartile]);

  if (!open) return null;

  const totalWeight = components.reduce((sum, c) => sum + (Number.isFinite(c.weightPct) ? c.weightPct : 0), 0);

  const handleAddComponent = () => {
    setComponents((prev) => [
      ...prev,
      {
        id: createUniqueComponentId(prev),
        name: 'Midterm / Lab',
        category: 'Midterm',
        weightPct: 20,
        dropLowestK: 0,
      },
    ]);
  };

  const handleUpdateComponent = (index: number, patch: Partial<GradingComponent>) => {
    setComponents((prev) => prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
  };

  const handleRemoveComponent = (index: number) => {
    const removed = components[index];
    setComponents((prev) => prev.filter((_, idx) => idx !== index));
    if (removed) {
      setPassThresholds((prev) =>
        prev.filter((t) => !(t.scope === 'component' && t.componentId === removed.id))
      );
    }
  };

  const handleAddThreshold = () => {
    const firstCompId = components[0]?.id;
    setPassThresholds((prev) => [
      ...prev,
      firstCompId
        ? { scope: 'component', componentId: firstCompId, minGrade: 5.0 }
        : { scope: 'overall', minGrade: 5.5 },
    ]);
  };

  const handleUpdateThreshold = (index: number, patch: Partial<GradingPassThreshold>) => {
    setPassThresholds((prev) =>
      prev.map((item, idx) => {
        if (idx !== index) return item;
        const next = { ...item, ...patch };
        if (next.scope === 'overall') {
          delete next.componentId;
        } else if (!next.componentId && components[0]?.id) {
          next.componentId = components[0].id;
        }
        return next;
      })
    );
  };

  const handleRemoveThreshold = (index: number) => {
    setPassThresholds((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!quartileId || !code.trim() || !name.trim()) return;
    const usedIds = new Set<string>();
    const sanitizedComponents = components
      .filter((c) => c.name.trim().length > 0)
      .map((c) => {
        let id = c.id.trim();
        if (!id || usedIds.has(id)) {
          id = createUniqueComponentId(
            Array.from(usedIds).map((existingId) => ({
              id: existingId,
              name: '',
              category: 'Midterm',
              weightPct: 0,
              dropLowestK: 0,
            }))
          );
        }
        usedIds.add(id);
        return {
          id,
          name: c.name.trim(),
          category: c.category,
          weightPct: Math.min(100, Math.max(0, Number(c.weightPct) || 0)),
          dropLowestK: Math.max(0, Math.floor(Number(c.dropLowestK) || 0)),
        };
      });
    const validIds = new Set(sanitizedComponents.map((c) => c.id));
    const sanitizedThresholds = passThresholds
      .filter((t) => t.scope === 'overall' || (t.componentId && validIds.has(t.componentId)))
      .map((t) => ({
        scope: t.scope,
        ...(t.scope === 'component' && t.componentId ? { componentId: t.componentId } : {}),
        minGrade: Math.min(10, Math.max(1, Number(t.minGrade) || 5.0)),
      }));

    await onSubmit({
      quartileId,
      code: code.trim().toUpperCase(),
      name: name.trim(),
      ects: Number(ects) || 5,
      archetype,
      colorHex,
      targetGrade: Math.min(10, Math.max(1, Number(targetGrade) || 7.5)),
      defaultCodeLanguage,
      gradingRules: {
        components: sanitizedComponents,
        passThresholds: sanitizedThresholds,
      },
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto"
      style={{ backgroundColor: 'rgba(9, 11, 16, 0.72)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="course-modal-title"
    >
      <div className="desk-pane w-full max-w-2xl p-6 shadow-2xl my-8 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-4 mb-5">
          <div>
            <h2 id="course-modal-title" className="text-lg font-semibold">
              {initialCourse ? `Edit ${initialCourse.code}` : 'Add Course'}
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--ink-muted)' }}>
              Configure TU/e course archetype, grading components, and hard pass floors (e.g. Final Exam &ge; 5.0).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close course dialog"
            className="p-1.5 rounded-lg cursor-pointer"
            style={{ color: 'var(--ink-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label
                htmlFor="course-quartile"
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--ink-secondary)' }}
              >
                Quartile
              </label>
              <select
                id="course-quartile"
                value={quartileId}
                onChange={(e) => setQuartileId(e.target.value)}
                required
                className="desk-input w-full"
              >
                {quartiles.map((q) => (
                  <option key={q.id} value={q.id}>
                    Q{q.number} ({q.startDate.slice(0, 4)} · {q.status})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="course-code"
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--ink-secondary)' }}
              >
                Course Code
              </label>
              <input
                id="course-code"
                type="text"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="2IT60"
                className="desk-input w-full font-mono-code"
              />
            </div>

            <div>
              <label
                htmlFor="course-ects"
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--ink-secondary)' }}
              >
                ECTS
              </label>
              <input
                id="course-ects"
                type="number"
                min={1}
                max={30}
                step={0.5}
                value={ects}
                onChange={(e) => setEcts(Number.parseFloat(e.target.value))}
                className="desk-input w-full"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label
                htmlFor="course-name"
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--ink-secondary)' }}
              >
                Course Name
              </label>
              <input
                id="course-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Logic & Set Theory"
                className="desk-input w-full"
              />
            </div>

            <div>
              <label
                htmlFor="course-archetype"
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--ink-secondary)' }}
              >
                TU/e Archetype
              </label>
              <select
                id="course-archetype"
                value={archetype}
                onChange={(e) => {
                  const next = e.target.value as CourseArchetype;
                  setArchetype(next);
                  if (!initialCourse) {
                    const preset = defaultGradingRulesForArchetype(next);
                    setComponents(preset.components);
                    setPassThresholds(preset.passThresholds);
                  }
                }}
                className="desk-input w-full"
              >
                {COURSE_ARCHETYPES.map((arch) => (
                  <option key={arch} value={arch}>
                    {ARCHETYPE_LABELS[arch]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 items-end">
            <div>
              <label
                htmlFor="course-language"
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--ink-secondary)' }}
              >
                Default Code Language
              </label>
              <select
                id="course-language"
                value={defaultCodeLanguage}
                onChange={(e) => setDefaultCodeLanguage(e.target.value as CodeLanguage)}
                className="desk-input w-full"
              >
                {CODE_LANGUAGES.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="course-target-grade"
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--ink-secondary)' }}
              >
                Target Grade (1-10)
              </label>
              <input
                id="course-target-grade"
                type="number"
                min={5.5}
                max={10}
                step={0.5}
                value={targetGrade}
                onChange={(e) => setTargetGrade(Number.parseFloat(e.target.value))}
                className="desk-input w-full"
              />
            </div>

            <div>
              <span className="block text-xs font-medium mb-1.5" style={{ color: 'var(--ink-secondary)' }}>
                Accent Color
              </span>
              <div className="flex items-center gap-2 py-1">
                {COURSE_COLOR_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setColorHex(hex)}
                    aria-label={`Select color ${hex}`}
                    className="w-6 h-6 rounded-full cursor-pointer transition-transform"
                    style={{
                      backgroundColor: hex,
                      outline: colorHex === hex ? '2px solid var(--ink-primary)' : 'none',
                      outlineOffset: '2px',
                    }}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Grading Components */}
          <div className="desk-pane-subtle p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--ink-secondary)' }}>
                  Grading Components
                </h3>
                <p className="text-xs" style={{ color: totalWeight === 100 ? 'var(--ink-muted)' : 'var(--accent-amber)' }}>
                  Total weight: {totalWeight}% {totalWeight !== 100 ? '(aim for 100%)' : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddComponent}
                className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Component
              </button>
            </div>

            <div className="space-y-2">
              {components.map((comp, idx) => (
                <div
                  key={comp.id + idx}
                  className="grid grid-cols-12 gap-2 items-center"
                >
                  <input
                    aria-label={`Component ${idx + 1} name`}
                    type="text"
                    value={comp.name}
                    onChange={(e) => handleUpdateComponent(idx, { name: e.target.value })}
                    className="desk-input col-span-4"
                    placeholder="Component name"
                  />
                  <select
                    aria-label={`Component ${idx + 1} category`}
                    value={comp.category}
                    onChange={(e) =>
                      handleUpdateComponent(idx, { category: e.target.value as AssessmentCategory })
                    }
                    className="desk-input col-span-3"
                  >
                    {ASSESSMENT_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                  <input
                    aria-label={`Component ${idx + 1} weight percent`}
                    type="number"
                    min={0}
                    max={100}
                    value={comp.weightPct}
                    onChange={(e) =>
                      handleUpdateComponent(idx, { weightPct: Number.parseFloat(e.target.value) || 0 })
                    }
                    className="desk-input col-span-2"
                    title="Weight %"
                  />
                  <input
                    aria-label={`Component ${idx + 1} drop lowest`}
                    type="number"
                    min={0}
                    max={10}
                    value={comp.dropLowestK}
                    onChange={(e) =>
                      handleUpdateComponent(idx, {
                        dropLowestK: Number.parseInt(e.target.value, 10) || 0,
                      })
                    }
                    className="desk-input col-span-2"
                    title="Drop lowest K"
                  />
                  <button
                    type="button"
                    onClick={() => handleRemoveComponent(idx)}
                    aria-label={`Remove component ${comp.name}`}
                    className="col-span-1 p-1.5 rounded-lg flex justify-center cursor-pointer"
                    style={{ color: 'var(--ink-muted)' }}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Hard Pass Thresholds */}
          <div className="desk-pane-subtle p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--ink-secondary)' }}>
                  Hard Pass Thresholds
                </h3>
                <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
                  Tracks TU/e pass floors (e.g. Final Exam &ge; 5.0, Overall &ge; 5.5) to flag pass-risk early.
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddThreshold}
                className="desk-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Floor
              </button>
            </div>

            <div className="space-y-2">
              {passThresholds.map((threshold, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <select
                    aria-label={`Threshold ${idx + 1} scope`}
                    value={threshold.scope}
                    onChange={(e) =>
                      handleUpdateThreshold(idx, {
                        scope: e.target.value as 'component' | 'overall',
                      })
                    }
                    className="desk-input col-span-4"
                  >
                    <option value="component">Component floor</option>
                    <option value="overall">Overall grade floor</option>
                  </select>

                  {threshold.scope === 'component' ? (
                    <select
                      aria-label={`Threshold ${idx + 1} component`}
                      value={threshold.componentId ?? ''}
                      onChange={(e) =>
                        handleUpdateThreshold(idx, { componentId: e.target.value })
                      }
                      className="desk-input col-span-4"
                    >
                      {components.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div
                      className="col-span-4 text-xs px-2.5 py-2 rounded-lg"
                      style={{ color: 'var(--ink-muted)', backgroundColor: 'var(--bg-canvas)' }}
                    >
                      Weighted Overall
                    </div>
                  )}

                  <input
                    aria-label={`Threshold ${idx + 1} min grade`}
                    type="number"
                    min={1}
                    max={10}
                    step={0.1}
                    value={threshold.minGrade}
                    onChange={(e) =>
                      handleUpdateThreshold(idx, {
                        minGrade: Number.parseFloat(e.target.value) || 5.0,
                      })
                    }
                    className="desk-input col-span-3"
                  />

                  <button
                    type="button"
                    onClick={() => handleRemoveThreshold(idx)}
                    aria-label={`Remove threshold ${idx + 1}`}
                    className="col-span-1 p-1.5 rounded-lg flex justify-center cursor-pointer"
                    style={{ color: 'var(--ink-muted)' }}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {errorMessage && (
            <p
              role="alert"
              className="text-xs px-3 py-2 rounded-lg"
              style={{ backgroundColor: 'var(--accent-amber-soft)', color: 'var(--accent-amber)' }}
            >
              {errorMessage}
            </p>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="desk-btn-secondary px-4 py-2 text-sm cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || quartiles.length === 0}
              className="desk-btn-primary px-4 py-2 text-sm cursor-pointer"
            >
              {submitting ? 'Saving...' : initialCourse ? 'Save Changes' : 'Create Course'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
