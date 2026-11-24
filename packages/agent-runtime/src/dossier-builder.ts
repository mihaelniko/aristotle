import {
  nowIso,
  resolveExamFormulaSheetAssetId,
  type Course,
  type DomainStore,
} from '@aristotle/domain-store';
import {
  SessionDossierSchema,
  type AllowedAids,
  type SessionDossier,
  type SessionMode,
} from '@aristotle/shared';

export const MAX_SESSION_DOSSIER_BYTES = 12_288;

const DAY_MS = 24 * 60 * 60 * 1000;

function utf8ByteLength(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

function truncateText(text: string, maxChars: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxChars) {
    return normalized;
  }
  if (maxChars <= 3) {
    return normalized.slice(0, Math.max(1, maxChars));
  }
  return `${normalized.slice(0, maxChars - 3).trimEnd()}...`;
}

function formatPassRulesSummary(course: Course): string {
  const { components, passThresholds } = course.gradingRules;
  const parts: string[] = [];

  if (components.length > 0) {
    const compStr = components
      .map((c) => `${c.name} ${c.weightPct}%${c.dropLowestK > 0 ? ` (drop ${c.dropLowestK})` : ''}`)
      .join(', ');
    parts.push(compStr);
  }

  if (passThresholds.length > 0) {
    const threshStr = passThresholds
      .map((t) =>
        t.scope === 'overall'
          ? `Overall >= ${t.minGrade}`
          : `Component(${t.componentId ?? 'exam'}) >= ${t.minGrade}`
      )
      .join('; ');
    parts.push(`Pass: ${threshStr}`);
  }

  return parts.length > 0 ? parts.join(' | ') : 'Overall >= 5.5';
}

function defaultModeContractRules(
  mode: SessionMode,
  examLock?: { allowedAids: AllowedAids; submitted: boolean }
): string[] {
  switch (mode) {
    case 'LectureLearning':
      return [
        'Use the 5-Step Bottom-Up Atomic Concept Ladder: concrete intuition before formal definitions.',
        'Populate the live Session Agenda on turn 1 via upsert_lecture_concepts (lecture_id optional) and update stages via transition_session_stage.',
        'Pace to one atomic step per turn and cite exact slide pages ([p.N]).',
        'Require active mastery verification (TeachBack/MiniTwist/SpotFlaw) before calling record_mastery_check to mark Solid.',
        'Never drop an unanswered question after a side remark or earlier revelation; address the aside and return to the open task.',
        'Never agree with or charitably rewrite wrong/vague answers: explain why errors fail, probe vague wording, and hold the step.',
      ];
    case 'AssignmentCoach':
      return [
        'NEVER output copy-pasteable graded solutions, complete proofs, or drop-in assignment code.',
        'Enforce Mandatory Attempt Gate (>= 15 chars concrete student attempt) before any Hint Tier >= 1.',
        'Track hint escalation via advance_hint_tier and stop at hard ceiling Tier 4 (Structural Skeleton).',
        'Never validate or silently fix wrong/vague attempts; diagnose errors plainly, probe vagueness, and hold unanswered tasks.',
      ];
    case 'ExamPrepCoached':
      return [
        'Coach exam problems step-by-step with TU/e rubric alignment and time awareness.',
        'Classify errors by root cause (ConceptGap, CarelessSlip, MisreadQuestion, TimePressure, ProofNotationGap).',
        'Never rubber-stamp wrong or hand-wavy exam answers; explain plainly where reasoning fails, probe vague steps, and hold the task.',
      ];
    case 'ExamPrepTimedSimulation': {
      const submitted = examLock?.submitted ?? false;
      const aids = examLock?.allowedAids ?? 'ClosedBook';
      return submitted
        ? [
            'Exam attempt submitted: grading and rubric post-mortem are unlocked.',
            'Classify every missed or partial question via record_exam_postmortem.',
          ]
        : [
            `Proctor Lock ACTIVE (pre-submit, allowedAids=${aids}): NO hints, NO conceptual help, NO grading.`,
            'Respect allowedAids strictly; do not surface forbidden course materials.',
          ];
    }
    case 'LowEnergyWin':
      return [
        'Deliver a gentle, zero-guilt ~15-minute minimum viable win (1 tiny concept or 2 quick recalls).',
        'Skip heavy warm-ups and keep each turn extra concrete and bite-sized.',
        'Stay gentle yet honest: correct errors clearly, probe vague answers, and return to unanswered checks instead of skipping ahead.',
      ];
    case 'CatchUpTriage':
      return [
        'Review the Catch-Up Ledger with zero guilt and triage items into Critical, Important, or Skippable.',
        'Build a realistic recovery plan and offer a quick 15-minute mini-win.',
      ];
  }
}

function sampleOutline(
  outline: Array<{ pageNumber: number; title: string }>,
  maxEntries: number,
  maxTitleChars: number
): Array<{ pageNumber: number; title: string }> {
  if (maxEntries <= 0 || outline.length === 0) {
    return [];
  }
  if (outline.length <= maxEntries) {
    return outline.map((entry) => ({
      pageNumber: entry.pageNumber,
      title: truncateText(entry.title, maxTitleChars),
    }));
  }

  // Deterministically keep evenly spaced pages including first and last
  const selected: Array<{ pageNumber: number; title: string }> = [];
  if (maxEntries === 1) {
    const first = outline[0];
    return [{ pageNumber: first.pageNumber, title: truncateText(first.title, maxTitleChars) }];
  }

  const step = (outline.length - 1) / (maxEntries - 1);
  const seenIdx = new Set<number>();
  for (let i = 0; i < maxEntries; i++) {
    const idx = Math.min(outline.length - 1, Math.round(i * step));
    if (!seenIdx.has(idx)) {
      seenIdx.add(idx);
      const entry = outline[idx];
      selected.push({
        pageNumber: entry.pageNumber,
        title: truncateText(entry.title, maxTitleChars),
      });
    }
  }
  return selected;
}

function trimDossierToBudget(dossier: SessionDossier, maxBytes: number): SessionDossier {
  if (utf8ByteLength(dossier) <= maxBytes) {
    return dossier;
  }

  // Stage 1: progressively trim material outlines (biggest source of bloat)
  const outlineSteps: Array<{ maxAssets: number; maxPages: number; maxTitleChars: number }> = [
    { maxAssets: 8, maxPages: 40, maxTitleChars: 80 },
    { maxAssets: 6, maxPages: 24, maxTitleChars: 64 },
    { maxAssets: 5, maxPages: 14, maxTitleChars: 56 },
    { maxAssets: 4, maxPages: 8, maxTitleChars: 48 },
    { maxAssets: 3, maxPages: 4, maxTitleChars: 40 },
    { maxAssets: 2, maxPages: 2, maxTitleChars: 32 },
    { maxAssets: 2, maxPages: 0, maxTitleChars: 24 },
  ];

  for (const step of outlineSteps) {
    dossier.materialOutlines = dossier.materialOutlines.slice(0, step.maxAssets).map((asset) => ({
      ...asset,
      filename: truncateText(asset.filename, 80) || 'material',
      outline: sampleOutline(asset.outline, step.maxPages, step.maxTitleChars),
    }));
    if (utf8ByteLength(dossier) <= maxBytes) {
      return dossier;
    }
  }

  // Stage 2: trim learner profile strings, contract rules, catch-up descriptions, deadlines
  dossier.course.name = truncateText(dossier.course.name, 120) || dossier.course.code;
  dossier.course.passRulesSummary = truncateText(dossier.course.passRulesSummary, 160);
  dossier.modeContractRules = dossier.modeContractRules
    .slice(0, 6)
    .map((r) => truncateText(r, 140));
  dossier.learnerProfileSlice.effectivePatterns = dossier.learnerProfileSlice.effectivePatterns
    .slice(0, 6)
    .map((p) => truncateText(p, 100));
  dossier.learnerProfileSlice.avoidPatterns = dossier.learnerProfileSlice.avoidPatterns
    .slice(0, 6)
    .map((p) => truncateText(p, 100));
  dossier.learnerProfileSlice.relevantBlindSpots = dossier.learnerProfileSlice.relevantBlindSpots
    .slice(0, 6)
    .map((b) => truncateText(b, 120));
  dossier.openCourseContext.upcomingDeadlines14d = dossier.openCourseContext.upcomingDeadlines14d
    .slice(0, 8)
    .map((d) => ({ ...d, title: truncateText(d.title, 80) }));
  dossier.openCourseContext.topCatchUpItems = dossier.openCourseContext.topCatchUpItems
    .slice(0, 5)
    .map((c) => ({ ...c, description: truncateText(c.description, 100) }));
  if (dossier.linkedAssignment) {
    dossier.linkedAssignment = {
      ...dossier.linkedAssignment,
      title: truncateText(dossier.linkedAssignment.title, 100) || 'Assignment',
    };
  }
  if (dossier.linkedExam) {
    dossier.linkedExam = {
      ...dossier.linkedExam,
      title: truncateText(dossier.linkedExam.title, 100) || 'Exam',
    };
  }
  if (dossier.linkedLectures) {
    dossier.linkedLectures = dossier.linkedLectures.slice(0, 12).map((lec) => ({
      ...lec,
      title: truncateText(lec.title, 80) || 'Lecture',
    }));
  }

  if (utf8ByteLength(dossier) <= maxBytes) {
    return dossier;
  }

  // Stage 3: cap and shorten concept lists
  const conceptSteps = [
    { targets: 20, prereqs: 12, recalls: 10, titleChars: 80 },
    { targets: 12, prereqs: 6, recalls: 6, titleChars: 60 },
    { targets: 8, prereqs: 4, recalls: 4, titleChars: 48 },
    { targets: 4, prereqs: 2, recalls: 2, titleChars: 40 },
  ];

  for (const step of conceptSteps) {
    dossier.targetConcepts = dossier.targetConcepts.slice(0, step.targets).map((c) => ({
      ...c,
      title: truncateText(c.title, step.titleChars) || 'Concept',
    }));
    dossier.prerequisiteSnapshots = dossier.prerequisiteSnapshots
      .slice(0, step.prereqs)
      .map((p) => ({
        ...p,
        title: truncateText(p.title, step.titleChars) || 'Prerequisite',
      }));
    dossier.dueColdRecalls = dossier.dueColdRecalls.slice(0, step.recalls).map((r) => ({
      ...r,
      title: truncateText(r.title, step.titleChars) || 'Recall',
    }));
    if (utf8ByteLength(dossier) <= maxBytes) {
      return dossier;
    }
  }

  // Stage 4: aggressive deterministic shedding until strictly <= maxBytes
  const shedOrder: Array<() => boolean> = [
    () => {
      if (dossier.materialOutlines.length === 0) return false;
      dossier.materialOutlines.pop();
      return true;
    },
    () => {
      if (dossier.dueColdRecalls.length === 0) return false;
      dossier.dueColdRecalls.pop();
      return true;
    },
    () => {
      if (dossier.prerequisiteSnapshots.length === 0) return false;
      dossier.prerequisiteSnapshots.pop();
      return true;
    },
    () => {
      if (dossier.openCourseContext.topCatchUpItems.length === 0) return false;
      dossier.openCourseContext.topCatchUpItems.pop();
      return true;
    },
    () => {
      if (dossier.openCourseContext.upcomingDeadlines14d.length === 0) return false;
      dossier.openCourseContext.upcomingDeadlines14d.pop();
      return true;
    },
    () => {
      if (dossier.learnerProfileSlice.avoidPatterns.length === 0) return false;
      dossier.learnerProfileSlice.avoidPatterns.pop();
      return true;
    },
    () => {
      if (dossier.learnerProfileSlice.effectivePatterns.length === 0) return false;
      dossier.learnerProfileSlice.effectivePatterns.pop();
      return true;
    },
    () => {
      if (dossier.learnerProfileSlice.relevantBlindSpots.length === 0) return false;
      dossier.learnerProfileSlice.relevantBlindSpots.pop();
      return true;
    },
    () => {
      if (dossier.modeContractRules.length === 0) return false;
      dossier.modeContractRules.pop();
      return true;
    },
    () => {
      if (dossier.targetConcepts.length === 0) return false;
      dossier.targetConcepts.pop();
      return true;
    },
  ];

  for (const shed of shedOrder) {
    while (utf8ByteLength(dossier) > maxBytes && shed()) {
      // keep shedding this bucket
    }
    if (utf8ByteLength(dossier) <= maxBytes) {
      return dossier;
    }
  }

  // Final scalar safety clamp (keep linked entity IDs intact while trimming excess metadata)
  if (utf8ByteLength(dossier) > maxBytes) {
    dossier.course.name = truncateText(dossier.course.name, 48) || dossier.course.code;
    dossier.course.passRulesSummary = truncateText(dossier.course.passRulesSummary, 64);
    if (dossier.linkedAssignment) {
      const tierEntries = Object.entries(dossier.linkedAssignment.hintTiers).slice(0, 10);
      dossier.linkedAssignment = {
        id: dossier.linkedAssignment.id,
        title: truncateText(dossier.linkedAssignment.title, 48) || 'Assignment',
        hintTiers: Object.fromEntries(tierEntries),
      };
    }
    if (dossier.linkedExam) {
      dossier.linkedExam = {
        ...dossier.linkedExam,
        title: truncateText(dossier.linkedExam.title, 48) || 'Exam',
      };
    }
    if (dossier.linkedLectures) {
      dossier.linkedLectures = dossier.linkedLectures.map((lec) => ({
        ...lec,
        title: truncateText(lec.title, 32) || 'Lecture',
      }));
      while (utf8ByteLength(dossier) > maxBytes && dossier.linkedLectures.length > 1) {
        dossier.linkedLectures.pop();
      }
    }
  }

  return dossier;
}

/**
 * Builds the strictly bounded (<= 12,288 UTF-8 bytes) SessionDossier for a study session,
 * respecting ExamPrepTimedSimulation allowedAids pre-submission lock rules.
 */
export function buildSessionDossier(
  store: DomainStore,
  sessionId: string,
  nowIsoOverride?: string
): SessionDossier {
  const session = store.sessions.getSession(sessionId);
  if (!session) {
    throw new Error(`ERR_SESSION_NOT_FOUND: Session '${sessionId}' not found.`);
  }

  const course = store.academic.getCourse(session.courseId);
  if (!course) {
    throw new Error(`ERR_COURSE_NOT_FOUND: Course '${session.courseId}' not found.`);
  }

  // Resolve exam & attempt state (matches aristotle-mcp permission resolution)
  let exam = session.linkedExamId ? store.academic.getExam(session.linkedExamId) : null;
  let attempt = session.linkedAttemptId
    ? store.academic.getExamAttempt(session.linkedAttemptId)
    : null;

  if (!attempt && exam) {
    const attempts = store.academic.listExamAttempts(exam.id);
    attempt = attempts.find((a) => a.sessionId === session.id) ?? null;
  }
  if (!exam && attempt) {
    exam = store.academic.getExam(attempt.examId);
  }

  const attemptSubmitted =
    attempt !== null && (attempt.status === 'Submitted' || attempt.status === 'Graded');
  const allowedAids: AllowedAids = exam?.allowedAids ?? 'ClosedBook';
  const formulaSheetAssetId = resolveExamFormulaSheetAssetId(store, exam);
  const isPreSubmitTimedSim =
    session.mode === 'ExamPrepTimedSimulation' && !attemptSubmitted;

  // Materials — strictly enforce allowedAids in pre-submit TimedSimulation
  const allAssets = store.academic.listMaterialAssets({ courseId: session.courseId });
  const visibleAssets = isPreSubmitTimedSim
    ? allowedAids === 'ClosedBook'
      ? []
      : allowedAids === 'FormulaSheet'
        ? allAssets.filter((a) => formulaSheetAssetId !== null && a.id === formulaSheetAssetId)
        : allAssets
    : allAssets;

  // Prioritize activeAssetId and linked lectures first so trimming retains the most relevant materials
  const linkedLectureSet = new Set(session.linkedLectureIds);
  const sortedAssets = [...visibleAssets].sort((a, b) => {
    const aActive = a.id === session.activeAssetId ? 0 : 1;
    const bActive = b.id === session.activeAssetId ? 0 : 1;
    if (aActive !== bActive) return aActive - bActive;
    const aLinked = a.lectureId && linkedLectureSet.has(a.lectureId) ? 0 : 1;
    const bLinked = b.lectureId && linkedLectureSet.has(b.lectureId) ? 0 : 1;
    if (aLinked !== bLinked) return aLinked - bLinked;
    return a.createdAt.localeCompare(b.createdAt);
  });

  const materialOutlines: SessionDossier['materialOutlines'] = sortedAssets.map((asset) => ({
    assetId: asset.id,
    kind: asset.kind,
    filename: asset.originalFilename,
    pageCount: asset.pageCount,
    outline: asset.outline.map((entry) => ({
      pageNumber: entry.pageNumber,
      title: entry.title,
    })),
  }));

  // Concepts & prerequisites
  const graph = store.concepts.getConceptGraph(session.courseId);
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));

  const agendaNodes: typeof graph.nodes = [];
  if (session.agenda.length > 0) {
    const seenAgendaIds = new Set<string>();
    for (const item of session.agenda) {
      if (seenAgendaIds.has(item.conceptId)) continue;
      const node = nodeById.get(item.conceptId);
      if (node) {
        seenAgendaIds.add(node.id);
        agendaNodes.push(node);
      }
    }
  }

  const lectureFiltered =
    linkedLectureSet.size > 0
      ? graph.nodes.filter((n) => n.lectureId !== null && linkedLectureSet.has(n.lectureId))
      : [];
  const targetNodes =
    agendaNodes.length > 0
      ? agendaNodes
      : lectureFiltered.length > 0
        ? lectureFiltered
        : graph.nodes.slice(0, 20);

  const targetIdSet = new Set(targetNodes.map((n) => n.id));
  const prereqIds = new Set<string>();
  for (const edge of graph.edges) {
    if (targetIdSet.has(edge.dependentId) && !targetIdSet.has(edge.prerequisiteId)) {
      prereqIds.add(edge.prerequisiteId);
    }
  }
  const prerequisiteSnapshots: SessionDossier['prerequisiteSnapshots'] = Array.from(prereqIds)
    .map((id) => nodeById.get(id))
    .filter((n): n is NonNullable<typeof n> => Boolean(n))
    .map((n) => ({
      id: n.id,
      title: n.title,
      masteryState: n.masteryState,
    }));

  // Learner profile (used for warmup concept cap and dossier learnerProfileSlice)
  const profile = store.queue.getLearnerProfile();
  const warmupLimit = Number.isFinite(profile.pacingProfile.warmupConcepts)
    ? Math.max(0, Math.floor(profile.pacingProfile.warmupConcepts))
    : 2;

  // Due cold recalls (bounded by learner's warmupConcepts pacing preference)
  const nowStr = nowIsoOverride ?? nowIso();
  const parsedNowMs = Date.parse(nowStr);
  const nowMs = Number.isNaN(parsedNowMs) ? Date.now() : parsedNowMs;

  const dueColdRecalls: SessionDossier['dueColdRecalls'] =
    warmupLimit === 0
      ? []
      : store.concepts
          .listDueColdRecalls(session.courseId, nowStr)
          .slice(0, warmupLimit)
          .map((n) => {
            const refTime = n.lastVerifiedAt ?? n.updatedAt;
            const refMs = Date.parse(refTime);
            const daysSinceVerified = Number.isNaN(refMs)
              ? 0
              : Math.max(0, Number(((nowMs - refMs) / DAY_MS).toFixed(1)));
            return {
              id: n.id,
              title: n.title,
              daysSinceVerified,
            };
          });

  // Upcoming deadlines within 14d
  const cutoffMs = nowMs + 14 * DAY_MS;
  const upcomingDeadlines14d: SessionDossier['openCourseContext']['upcomingDeadlines14d'] = [];

  for (const a of store.academic.listAssignments(session.courseId)) {
    if (a.dueAt && a.status !== 'Submitted' && a.status !== 'Missed') {
      const ms = Date.parse(a.dueAt);
      if (!Number.isNaN(ms) && ms >= nowMs - DAY_MS && ms <= cutoffMs) {
        upcomingDeadlines14d.push({ kind: 'Assignment', title: a.title, dueAt: a.dueAt });
      }
    }
  }
  for (const e of store.academic.listExams(session.courseId)) {
    if (e.status !== 'Completed') {
      const ms = Date.parse(e.examAt);
      if (!Number.isNaN(ms) && ms >= nowMs - DAY_MS && ms <= cutoffMs) {
        upcomingDeadlines14d.push({ kind: 'Exam', title: e.title, dueAt: e.examAt });
      }
    }
  }
  for (const m of store.academic.listDblMilestones(session.courseId)) {
    if (m.dueAt && m.status !== 'Done') {
      const ms = Date.parse(m.dueAt);
      if (!Number.isNaN(ms) && ms >= nowMs - DAY_MS && ms <= cutoffMs) {
        upcomingDeadlines14d.push({ kind: 'DblMilestone', title: m.title, dueAt: m.dueAt });
      }
    }
  }
  upcomingDeadlines14d.sort((a, b) => a.dueAt.localeCompare(b.dueAt));

  // Top open catch-up items
  const topCatchUpItems: SessionDossier['openCourseContext']['topCatchUpItems'] = store.queue
    .getRankedCatchUpItems(session.courseId)
    .slice(0, 8)
    .map((item) => ({
      id: item.id,
      triageTier: item.triageTier,
      description: item.description,
      estMinutes: Math.max(1, item.estMinutes),
    }));

  // Learner profile slice (filter blind spots relevant to this course or general)
  const relevantBlindSpots = profile.blindSpots
    .filter((spot) => !spot.courseCode || spot.courseCode === course.code)
    .map((spot) => `[${spot.domain}] ${spot.description}`);

  // Mode contract rules: prefer session snapshot rules if non-empty, else deterministic defaults
  const rawRules = session.dossierSnapshot.modeContractRules;
  const snapshotRules =
    Array.isArray(rawRules) && rawRules.every((r): r is string => typeof r === 'string')
      ? rawRules.filter((r) => r.trim().length > 0)
      : [];
  const modeContractRules =
    snapshotRules.length > 0
      ? snapshotRules
      : defaultModeContractRules(session.mode, { allowedAids, submitted: attemptSubmitted });

  const assignment = session.linkedAssignmentId
    ? store.academic.getAssignment(session.linkedAssignmentId)
    : null;
  const linkedAssignment: SessionDossier['linkedAssignment'] = assignment
    ? {
        id: assignment.id,
        title: assignment.title,
        hintTiers: { ...assignment.hintTiers },
      }
    : undefined;

  const resolvedLinkedLectures = session.linkedLectureIds
    .map((lectureId) => store.academic.getLecture(lectureId))
    .filter((lec): lec is NonNullable<typeof lec> => Boolean(lec))
    .map((lec) => ({
      id: lec.id,
      weekNumber: lec.weekNumber,
      title: lec.title,
    }));
  const linkedLectures: SessionDossier['linkedLectures'] =
    resolvedLinkedLectures.length > 0 ? resolvedLinkedLectures : undefined;

  const linkedExam: SessionDossier['linkedExam'] = exam
    ? {
        id: exam.id,
        title: exam.title,
        kind: exam.kind,
        allowedAids: exam.allowedAids,
      }
    : undefined;

  const examLockContext: SessionDossier['examLockContext'] =
    exam && attempt
      ? {
          examId: exam.id,
          attemptId: attempt.id,
          allowedAids,
          formulaSheetAssetId,
          submitted: attemptSubmitted,
        }
      : undefined;

  const dossier: SessionDossier = {
    schemaVersion: 1,
    sessionId: session.id,
    mode: session.mode,
    stage: session.stage,
    energyLevel: session.energyLevel,
    targetDurationMin: session.targetDurationMin,
    course: {
      id: course.id,
      code: course.code,
      name: course.name,
      archetype: course.archetype,
      passRulesSummary: formatPassRulesSummary(course),
    },
    modeContractRules,
    learnerProfileSlice: {
      effectivePatterns: [...profile.effectivePatterns],
      avoidPatterns: [...profile.avoidPatterns],
      relevantBlindSpots,
      preferredStepMinutes: Math.max(1, profile.pacingProfile.preferredStepMinutes),
    },
    materialOutlines,
    targetConcepts: targetNodes.map((n) => ({
      id: n.id,
      title: n.title,
      masteryState: n.masteryState,
      sourcePages:
        n.sourcePageStart !== null
          ? n.sourcePageEnd !== null && n.sourcePageEnd !== n.sourcePageStart
            ? `p.${n.sourcePageStart}-${n.sourcePageEnd}`
            : `p.${n.sourcePageStart}`
          : null,
    })),
    prerequisiteSnapshots,
    dueColdRecalls,
    openCourseContext: {
      upcomingDeadlines14d,
      topCatchUpItems,
    },
    ...(linkedAssignment ? { linkedAssignment } : {}),
    ...(linkedLectures ? { linkedLectures } : {}),
    ...(linkedExam ? { linkedExam } : {}),
    ...(examLockContext ? { examLockContext } : {}),
  };

  const bounded = trimDossierToBudget(dossier, MAX_SESSION_DOSSIER_BYTES);
  const validated = SessionDossierSchema.parse(bounded);
  const finalBytes = utf8ByteLength(validated);
  if (finalBytes > MAX_SESSION_DOSSIER_BYTES) {
    throw new Error(
      `ERR_DOSSIER_OVER_BUDGET: Serialized dossier (${finalBytes} bytes) exceeds ${MAX_SESSION_DOSSIER_BYTES} bytes.`
    );
  }
  return validated;
}
