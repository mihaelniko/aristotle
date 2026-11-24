import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDomainStore } from '../src/index.js';

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

function createTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-repo-'));
  tmpDirs.push(dir);
  const store = createDomainStore(path.join(dir, 'aristotle.sqlite'), dir);
  return { dir, store };
}

function seedCourseFixture(store: ReturnType<typeof createDomainStore>) {
  const year = store.academic.createAcademicYear('2026-2027');
  const quartile = store.academic.createQuartile({
    academicYearId: year.id,
    number: 2,
    startDate: '2026-11-09',
    endDate: '2027-01-24',
    examStartDate: '2027-01-11',
    examEndDate: '2027-01-24',
    status: 'Active',
  });
  const course = store.academic.createCourse({
    quartileId: quartile.id,
    code: '2IT60',
    name: 'Logic & Set Theory',
    ects: 5,
    archetype: 'MathTheory',
  });
  const lecture = store.academic.createLecture({
    courseId: course.id,
    weekNumber: 2,
    title: 'Implication & Proofs',
    scheduledAt: '2026-11-21T10:00:00Z',
  });
  return { year, quartile, course, lecture };
}

describe('domain-store repositories, DAG cycles, proposals, and Markdown export', () => {
  it('rejects DAG cycles, commits confirmed Exam proposals, caps dashboard catch-up to 1 Critical item, and exports Markdown', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aristotle-repo-'));
    tmpDirs.push(dir);
    const store = createDomainStore(path.join(dir, 'aristotle.sqlite'), dir);

    const year = store.academic.createAcademicYear('2026-2027');
    const q = store.academic.createQuartile({
      academicYearId: year.id,
      number: 2,
      startDate: '2026-11-09',
      endDate: '2027-01-24',
      examStartDate: '2027-01-11',
      examEndDate: '2027-01-24',
      status: 'Active',
    });
    const course = store.academic.createCourse({
      quartileId: q.id,
      code: '2IT60',
      name: 'Logic & Set Theory',
      ects: 5,
      archetype: 'MathTheory',
    });
    const lecture = store.academic.createLecture({
      courseId: course.id,
      weekNumber: 2,
      title: 'Implication & Proofs',
    });

    const [cA, cB] = store.concepts.upsertLectureConcepts(lecture.id, [
      { title: 'Truth Tables', summary: '3-row concrete evaluation' },
      { title: 'Contrapositive', summary: 'Equivalent reversed implication' },
    ]);
    store.concepts.addConceptEdge(course.id, cA.id, cB.id);
    expect(() => store.concepts.addConceptEdge(course.id, cB.id, cA.id)).toThrow(
      /ERR_CONCEPT_CYCLE/
    );

    const session = store.sessions.createSession({
      courseId: course.id,
      mode: 'LectureLearning',
      linkedLectureIds: [lecture.id],
    });
    store.sessions.appendTurn({
      sessionId: session.id,
      role: 'student',
      contentMd: 'Let us start.',
    });
    const prop = store.sessions.createProposal({
      sessionId: session.id,
      courseId: course.id,
      kind: 'Exam',
      summaryText: 'Midterm 1 on Dec 10',
      payload: {
        kind: 'Midterm',
        title: 'Midterm 1',
        examAt: '2026-12-10T13:30:00Z',
        allowedAids: 'ClosedBook',
      },
    });
    expect(store.academic.listExams(course.id)).toHaveLength(0);
    store.sessions.resolveProposal(prop.id, { action: 'Confirm' });
    expect(store.academic.listExams(course.id)).toHaveLength(1);

    store.queue.addCatchUpItem({
      courseId: course.id,
      kind: 'MissedLecture',
      description: 'Missed W1',
      triageTier: 'Critical',
      estMinutes: 20,
    });
    store.queue.addCatchUpItem({
      courseId: course.id,
      kind: 'FailedCheck',
      description: 'Retry induction',
      triageTier: 'Critical',
      estMinutes: 15,
    });
    const todayQueue = store.queue.buildTodayQueue('2026-11-21T09:00:00Z');
    expect(todayQueue.topCatchUpItem).not.toBeNull();

    store.sessions.finalizeWrapUp(session.id, {
      summaryMd: 'Mastered truth tables cleanly.',
      completedConceptIds: [cA.id],
    });
    const mdPath = store.exporter.exportSessionNote(session.id);
    expect(fs.existsSync(mdPath)).toBe(true);
    expect(fs.readFileSync(mdPath, 'utf8')).toContain('2IT60');
    expect(store.sessions.getSession(session.id)?.markdownExportPath).toBe(mdPath);
    store.close();
  });

  it('enforces transitive and self-loop DAG cycle rejection, mastery gates, and anti-grind XP idempotency', () => {
    const { store } = createTempStore();
    const { course, lecture } = seedCourseFixture(store);

    const [cA, cB, cC] = store.concepts.upsertLectureConcepts(lecture.id, [
      { title: 'Propositions', summary: 'Boolean statements' },
      { title: 'Logical Equivalence', summary: 'Same truth table' },
      { title: 'Natural Deduction', summary: 'Formal proof rules' },
    ]);

    expect(() => store.concepts.addConceptEdge(course.id, cA.id, cA.id)).toThrow(
      /ERR_CONCEPT_CYCLE/
    );
    store.concepts.addConceptEdge(course.id, cA.id, cB.id);
    store.concepts.addConceptEdge(course.id, cB.id, cC.id);
    expect(() => store.concepts.addConceptEdge(course.id, cC.id, cA.id)).toThrow(
      /ERR_CONCEPT_CYCLE/
    );

    const graph = store.concepts.getConceptGraph(course.id);
    expect(graph.nodes).toHaveLength(3);
    expect(graph.edges).toHaveLength(2);

    const session = store.sessions.createSession({
      courseId: course.id,
      mode: 'LectureLearning',
      linkedLectureIds: [lecture.id],
    });

    // Reject self-report evidence
    const rejectedSelfReport = store.concepts.recordMasteryCheck({
      conceptId: cA.id,
      sessionId: session.id,
      method: 'TeachBack',
      outcome: 'Pass',
      requestedState: 'Solid',
      evidenceNote: 'Student said yeah I get it',
      nowIso: '2026-11-21T10:00:00Z',
    });
    expect(rejectedSelfReport.ok).toBe(false);
    if (!rejectedSelfReport.ok) {
      expect(rejectedSelfReport.code).toBe('ERR_SELF_REPORT_ONLY');
    }

    // Pass Solid check
    const solidRes = store.concepts.recordMasteryCheck({
      conceptId: cA.id,
      sessionId: session.id,
      method: 'TeachBack',
      outcome: 'Pass',
      requestedState: 'Solid',
      evidenceNote: 'Student independently constructed a full truth table for (P -> Q) and proved equivalence.',
      nowIso: '2026-11-21T10:00:00Z',
    });
    expect(solidRes.ok).toBe(true);
    if (solidRes.ok) {
      expect(solidRes.concept.masteryState).toBe('Solid');
      expect(solidRes.concept.firstSolidAt).toBe('2026-11-21T10:00:00Z');
      expect(solidRes.concept.reviewIntervalDays).toBe(2);
    }

    // Anti-grind idempotency: second Solid pass on same concept must not create duplicate MasterySolid XP row
    const solidRepeat = store.concepts.recordMasteryCheck({
      conceptId: cA.id,
      sessionId: session.id,
      method: 'MiniTwist',
      outcome: 'Pass',
      requestedState: 'Solid',
      evidenceNote: 'Student solved a twisted negation variant cleanly without any hints.',
      nowIso: '2026-11-21T11:00:00Z',
    });
    expect(solidRepeat.ok).toBe(true);
    const xpRowsAfterRepeat = store.db.raw
      .prepare("SELECT COUNT(*) as cnt FROM gamification_events WHERE kind = 'MasterySolid' AND ref_id = ?")
      .get(cA.id) as { cnt: number };
    expect(xpRowsAfterRepeat.cnt).toBe(1);

    // ColdRecall before 48h cannot promote to ExamReady
    const prematureExamReady = store.concepts.recordMasteryCheck({
      conceptId: cA.id,
      sessionId: session.id,
      method: 'ColdRecall',
      outcome: 'Pass',
      requestedState: 'ExamReady',
      evidenceNote: 'Student recalled the definition and solved a quick check from memory.',
      nowIso: '2026-11-22T10:00:00Z',
    });
    expect(prematureExamReady.ok).toBe(false);
    if (!prematureExamReady.ok) {
      expect(prematureExamReady.code).toBe('ERR_EXAM_READY_GATE');
    }

    // Due cold recalls check after 48h
    const dueRecalls = store.concepts.listDueColdRecalls(course.id, '2026-11-24T12:00:00Z');
    expect(dueRecalls.map((c) => c.id)).toContain(cA.id);

    // ColdRecall after 48h promotes to ExamReady and awards MasteryExamReady XP once
    const examReadyRes = store.concepts.recordMasteryCheck({
      conceptId: cA.id,
      sessionId: session.id,
      method: 'ColdRecall',
      outcome: 'Pass',
      requestedState: 'ExamReady',
      evidenceNote: 'Student reconstructed contrapositive and equivalence proof completely from cold memory after 72h.',
      nowIso: '2026-11-24T12:00:00Z',
    });
    expect(examReadyRes.ok).toBe(true);
    if (examReadyRes.ok) {
      expect(examReadyRes.concept.masteryState).toBe('ExamReady');
    }

    store.close();
  });

  it('enforces atomic seq increments, focus heartbeat accounting with time_log_slices, and hint tier guards', () => {
    const { store } = createTempStore();
    const { course, lecture } = seedCourseFixture(store);

    const assignment = store.academic.createAssignment({
      courseId: course.id,
      title: 'Homework 2: Induction',
      dueAt: '2026-11-24T23:59:00Z',
      weightPct: 10,
      platform: 'Ans',
    });

    const session = store.sessions.createSession({
      courseId: course.id,
      mode: 'AssignmentCoach',
      linkedLectureIds: [lecture.id],
      linkedAssignmentId: assignment.id,
      startedAt: '2026-11-21T09:00:00Z',
      idleTimeoutSec: 300,
    });

    // Atomic seq allocation
    const t1 = store.sessions.appendTurn({ sessionId: session.id, role: 'student', contentMd: 'First' });
    const t2 = store.sessions.appendTurn({ sessionId: session.id, role: 'tutor', contentMd: 'Second' });
    const t3 = store.sessions.appendTurn({ sessionId: session.id, role: 'student', contentMd: 'Third' });
    expect([t1.seq, t2.seq, t3.seq]).toEqual([1, 2, 3]);
    expect(store.sessions.listTurns(session.id).map((t) => t.seq)).toEqual([1, 2, 3]);

    // Focus heartbeats & time_log_slices
    const hb1 = store.sessions.recordFocusHeartbeat(session.id, '2026-11-21T09:02:00Z', true);
    expect(hb1.deltaSec).toBe(120);
    expect(hb1.autoPaused).toBe(false);
    expect(hb1.activeFocusSec).toBe(120);

    const hb2 = store.sessions.recordFocusHeartbeat(session.id, '2026-11-21T09:04:00Z', true);
    expect(hb2.deltaSec).toBe(120);
    expect(hb2.activeFocusSec).toBe(240);

    const slices = store.sessions.listTimeLogs({ sessionId: session.id });
    expect(slices).toHaveLength(1);
    expect(slices[0].activeSec).toBe(240);
    expect(slices[0].activityType).toBe('Assignment');

    // Active interaction after an unpolled idle gap discards the gap and keeps session Active
    const hbActiveAfterIdle = store.sessions.recordFocusHeartbeat(
      session.id,
      '2026-11-21T09:15:00Z',
      true
    );
    expect(hbActiveAfterIdle.autoPaused).toBe(false);
    expect(hbActiveAfterIdle.deltaSec).toBe(0);
    expect(hbActiveAfterIdle.activeFocusSec).toBe(240);
    expect(hbActiveAfterIdle.session.status).toBe('Active');
    expect(hbActiveAfterIdle.session.pausedAt).toBeNull();
    expect(hbActiveAfterIdle.session.lastActivityAt).toBe('2026-11-21T09:15:00Z');

    // Non-interactive heartbeat after idle timeout exceeded -> auto-pause, no time added
    const hbIdle = store.sessions.recordFocusHeartbeat(session.id, '2026-11-21T09:26:00Z', false);
    expect(hbIdle.autoPaused).toBe(true);
    expect(hbIdle.deltaSec).toBe(0);
    expect(store.sessions.getSession(session.id)?.status).toBe('Paused');

    // Manual time log
    const manual = store.sessions.addManualTimeLog({
      courseId: course.id,
      activityType: 'Lecture',
      startedAt: '2026-11-20T14:00:00Z',
      endedAt: '2026-11-20T14:30:00Z',
      activeSec: 1800,
      note: 'Read textbook chapter 2',
    });
    expect(manual.isManual).toBe(true);

    // Hint tier guards
    expect(() =>
      store.sessions.recordHintTierEvent({
        assignmentId: assignment.id,
        sessionId: session.id,
        problemRef: 'Q3',
        tier: 5 as unknown as 4,
        studentAttemptSummary: 'I tried rewriting the inductive step using strong induction.',
      })
    ).toThrow(/ERR_HINT_CEILING_EXCEEDED/);

    expect(() =>
      store.sessions.recordHintTierEvent({
        assignmentId: assignment.id,
        sessionId: session.id,
        problemRef: 'Q3',
        tier: 1,
        studentAttemptSummary: 'stuck',
      })
    ).toThrow(/ERR_ATTEMPT_GATE_REQUIRED/);

    expect(() =>
      store.sessions.recordHintTierEvent({
        assignmentId: assignment.id,
        sessionId: session.id,
        problemRef: 'Q3',
        tier: 2,
        studentAttemptSummary: 'I set up the base case n=1 and got stuck at the inductive hypothesis.',
      })
    ).toThrow(/ERR_HINT_TIER_JUMP/);

    // Valid progression 1 -> 2
    const h1 = store.sessions.recordHintTierEvent({
      assignmentId: assignment.id,
      sessionId: session.id,
      problemRef: 'Q3',
      tier: 1,
      studentAttemptSummary: 'I set up the base case n=1 and got stuck at the inductive hypothesis.',
    });
    expect(h1.tier).toBe(1);
    expect(store.academic.getAssignment(assignment.id)?.hintTiers['Q3']).toBe(1);

    const h2 = store.sessions.recordHintTierEvent({
      assignmentId: assignment.id,
      sessionId: session.id,
      problemRef: 'Q3',
      tier: 2,
      studentAttemptSummary: 'I substituted k+1 into the recurrence but could not factor the sum.',
    });
    expect(h2.tier).toBe(2);
    expect(store.academic.getAssignment(assignment.id)?.hintTiers['Q3']).toBe(2);

    store.close();
  });

  it('handles proposal Confirm/Edit/Dismiss across all 5 kinds with camelCase and snake_case payloads', () => {
    const { store } = createTempStore();
    const { course, lecture } = seedCourseFixture(store);
    const session = store.sessions.createSession({
      courseId: course.id,
      mode: 'LectureLearning',
      linkedLectureIds: [lecture.id],
    });

    // Dismiss never commits
    const pDismiss = store.sessions.createProposal({
      sessionId: session.id,
      courseId: course.id,
      kind: 'Exam',
      summaryText: 'Bogus quiz',
      payload: { kind: 'Quiz', title: 'Bogus Quiz', exam_at: '2026-12-01T10:00:00Z' },
    });
    store.sessions.resolveProposal(pDismiss.id, { action: 'Dismiss' });
    expect(store.academic.listExams(course.id)).toHaveLength(0);
    expect(() => store.sessions.resolveProposal(pDismiss.id, { action: 'Confirm' })).toThrow();

    // Assignment with snake_case + Edit
    const pAssignment = store.sessions.createProposal({
      sessionId: session.id,
      courseId: course.id,
      kind: 'Assignment',
      summaryText: 'HW 3 due Dec 2',
      payload: { title: 'HW 3', due_at: '2026-12-02T23:59:00Z', weight_pct: 10 },
    });
    store.sessions.resolveProposal(pAssignment.id, {
      action: 'Edit',
      editedPayload: { weight_pct: 15, platform: 'Canvas' },
    });
    const assignments = store.academic.listAssignments(course.id);
    expect(assignments).toHaveLength(1);
    expect(assignments[0].weightPct).toBe(15);
    expect(assignments[0].dueAt).toBe('2026-12-02T23:59:00Z');

    // LectureUpdate with snake_case
    const pLecture = store.sessions.createProposal({
      sessionId: session.id,
      courseId: course.id,
      kind: 'LectureUpdate',
      summaryText: 'Mark lecture attended',
      payload: { lecture_id: lecture.id, status: 'Attended', notes: 'Covered proofs by contradiction' },
    });
    store.sessions.resolveProposal(pLecture.id, { action: 'Confirm' });
    expect(store.academic.getLecture(lecture.id)?.status).toBe('Attended');
    expect(store.academic.getLecture(lecture.id)?.notes).toContain('contradiction');

    // DblMilestone with snake_case
    const pDbl = store.sessions.createProposal({
      sessionId: session.id,
      courseId: course.id,
      kind: 'DblMilestone',
      summaryText: 'Sprint 1 Demo',
      payload: { title: 'Sprint 1 Demo', due_at: '2026-11-27T15:00:00Z' },
    });
    store.sessions.resolveProposal(pDbl.id, { action: 'Confirm' });
    expect(store.academic.listDblMilestones(course.id)).toHaveLength(1);

    // SyllabusRule with snake_case
    const pSyllabus = store.sessions.createProposal({
      sessionId: session.id,
      courseId: course.id,
      kind: 'SyllabusRule',
      summaryText: 'Final exam 5.0 hard floor',
      payload: {
        grading_rules: {
          components: [{ id: 'final', name: 'Final Exam', category: 'FinalExam', weightPct: 100, dropLowestK: 0 }],
          passThresholds: [{ scope: 'component', componentId: 'final', minGrade: 5.0 }],
        },
      },
    });
    store.sessions.resolveProposal(pSyllabus.id, { action: 'Confirm' });
    const updatedCourse = store.academic.getCourse(course.id);
    expect(updatedCourse?.gradingRules.components).toHaveLength(1);
    expect(updatedCourse?.gradingRules.passThresholds[0].minGrade).toBe(5.0);

    // Cross-course mutation bypass must be blocked with ERR_CROSS_COURSE_DENIED
    const otherCourse = store.academic.createCourse({
      quartileId: course.quartileId,
      code: '2IL50',
      name: 'Data Structures',
      archetype: 'ProgrammingSystems',
    });
    const otherExam = store.academic.createExam({
      courseId: otherCourse.id,
      kind: 'Final',
      title: '2IL50 Final',
      examAt: '2027-01-20T09:00:00Z',
    });
    const otherAssign = store.academic.createAssignment({
      courseId: otherCourse.id,
      title: '2IL50 Lab 1',
    });
    const otherLec = store.academic.createLecture({
      courseId: otherCourse.id,
      weekNumber: 1,
      title: '2IL50 Trees',
    });
    const otherMilestone = store.academic.createDblMilestone({
      courseId: otherCourse.id,
      title: '2IL50 Milestone 1',
    });

    const pBadCourseId = store.sessions.createProposal({
      sessionId: session.id,
      courseId: course.id,
      kind: 'Exam',
      summaryText: 'Cross-course courseId spoof',
      payload: { courseId: otherCourse.id, title: 'Spoofed Exam', examAt: '2027-01-10T09:00:00Z' },
    });
    expect(() => store.sessions.resolveProposal(pBadCourseId.id, { action: 'Confirm' })).toThrow(
      /ERR_CROSS_COURSE_DENIED/
    );

    const pBadExamId = store.sessions.createProposal({
      sessionId: session.id,
      courseId: course.id,
      kind: 'Exam',
      summaryText: 'Cross-course examId spoof',
      payload: { examId: otherExam.id, title: 'Hijacked' },
    });
    expect(() => store.sessions.resolveProposal(pBadExamId.id, { action: 'Confirm' })).toThrow(
      /ERR_CROSS_COURSE_DENIED/
    );
    expect(store.academic.getExam(otherExam.id)?.title).toBe('2IL50 Final');

    const pBadAssignId = store.sessions.createProposal({
      sessionId: session.id,
      courseId: course.id,
      kind: 'Assignment',
      summaryText: 'Cross-course assignmentId spoof',
      payload: { assignment_id: otherAssign.id, title: 'Hijacked' },
    });
    expect(() => store.sessions.resolveProposal(pBadAssignId.id, { action: 'Confirm' })).toThrow(
      /ERR_CROSS_COURSE_DENIED/
    );
    expect(store.academic.getAssignment(otherAssign.id)?.title).toBe('2IL50 Lab 1');

    const pBadLecId = store.sessions.createProposal({
      sessionId: session.id,
      courseId: course.id,
      kind: 'LectureUpdate',
      summaryText: 'Cross-course lectureId spoof',
      payload: { lecture_id: otherLec.id, title: 'Hijacked' },
    });
    expect(() => store.sessions.resolveProposal(pBadLecId.id, { action: 'Confirm' })).toThrow(
      /ERR_CROSS_COURSE_DENIED/
    );
    expect(store.academic.getLecture(otherLec.id)?.title).toBe('2IL50 Trees');

    const pBadMilestoneId = store.sessions.createProposal({
      sessionId: session.id,
      courseId: course.id,
      kind: 'DblMilestone',
      summaryText: 'Cross-course milestoneId spoof',
      payload: { milestone_id: otherMilestone.id, title: 'Hijacked' },
    });
    expect(() => store.sessions.resolveProposal(pBadMilestoneId.id, { action: 'Confirm' })).toThrow(
      /ERR_CROSS_COURSE_DENIED/
    );
    expect(store.academic.getDblMilestone(otherMilestone.id)?.title).toBe('2IL50 Milestone 1');

    store.close();
  });

  it('deduplicates learner profile observations, builds full Today Queue, exports Aha! journal, and runs rolling backup', () => {
    const { dir, store } = createTempStore();
    const { course, lecture } = seedCourseFixture(store);

    // Learner profile deduplication (case-insensitive)
    store.queue.appendLearnerObservation('EffectivePattern', '3-row concrete examples before definitions');
    store.queue.appendLearnerObservation('EffectivePattern', '  3-ROW CONCRETE EXAMPLES BEFORE DEFINITIONS  ');
    store.queue.appendLearnerObservation('AvoidPattern', 'Wall of symbols without intuition');
    store.queue.appendLearnerObservation('BlindSpot', 'Forgetting base case in induction', 'proofs');
    store.queue.appendLearnerObservation('BlindSpot', 'forgetting base case in induction', 'proofs');

    const profile = store.queue.getLearnerProfile();
    expect(profile.effectivePatterns).toHaveLength(1);
    expect(profile.avoidPatterns).toHaveLength(1);
    expect(profile.blindSpots).toHaveLength(1);

    // Aha! Journal export & idempotent XP
    const [cA] = store.concepts.upsertLectureConcepts(lecture.id, [
      { title: 'Induction', summary: 'Base case + inductive step' },
    ]);
    const session = store.sessions.createSession({
      courseId: course.id,
      mode: 'LowEnergyWin',
      linkedLectureIds: [lecture.id],
    });
    const aha1 = store.concepts.logAhaMoment({
      courseId: course.id,
      conceptId: cA.id,
      sessionId: session.id,
      studentInsight: 'Induction is like dominoes where the base case knocks over the first tile.',
      triggerAnalogy: 'Domino chain',
    });
    expect(aha1.id).toBeTruthy();

    const ahaPath = store.exporter.exportAhaJournal(course.id);
    expect(fs.existsSync(ahaPath)).toBe(true);
    expect(ahaPath).toContain(path.join('exports', 'aha', '2IT60-aha-journal.md'));
    const ahaContent = fs.readFileSync(ahaPath, 'utf8');
    expect(ahaContent).toContain('Domino chain');
    expect(ahaContent).toContain('Induction');
    expect(store.concepts.listAhaEntries(course.id)[0].markdownExportRef).toBe(ahaPath);

    // Today queue: only Important catch-up item -> topCatchUpItem must be null!
    store.queue.addCatchUpItem({
      courseId: course.id,
      kind: 'UnfinishedSlides',
      description: 'Read optional slides',
      triageTier: 'Important',
      estMinutes: 15,
    });
    const exam = store.academic.createExam({
      courseId: course.id,
      kind: 'Midterm',
      title: 'Midterm',
      examAt: '2026-11-28T13:30:00Z',
      rampUpLeadDays: 14,
    });
    store.academic.linkExamConcepts(exam.id, [cA.id]);

    store.sessions.finalizeWrapUp(session.id, {
      summaryMd: 'Quick win session.',
      completedConceptIds: [],
      nowIso: '2026-11-21T11:00:00Z',
    });

    const queue = store.queue.buildTodayQueue('2026-11-21T12:00:00Z');
    expect(queue.todaysLectures).toHaveLength(1);
    expect(queue.examPrepBlocks).toHaveLength(1);
    expect(queue.topCatchUpItem).toBeNull();
    expect(queue.streak.streakCount).toBe(1);

    // Rolling backup defaults to <dataRoot>/backups
    const backup = store.backup(5, 'test-snap-1');
    expect(backup.backupPath.startsWith(path.join(dir, 'backups'))).toBe(true);
    expect(fs.existsSync(backup.backupPath)).toBe(true);

    // Whiteboard & Code Workspace & MCP Audit Log
    const wb = store.sessions.saveWhiteboardSnapshot({
      sessionId: session.id,
      courseId: course.id,
      title: 'Venn Diagram',
      sceneRelPath: 'wb/scene.json',
      pngRelPath: 'wb/scene.png',
    });
    expect(store.sessions.getLatestWhiteboardSnapshot(session.id)?.id).toBe(wb.id);

    const cw = store.sessions.upsertCodeWorkspace({
      sessionId: session.id,
      courseId: course.id,
      language: 'python',
      filename: 'main.py',
      sourceCode: 'print(42)',
    });
    expect(store.sessions.getCodeWorkspace(session.id)?.sourceCode).toBe('print(42)');
    expect(cw.filename).toBe('main.py');

    const audit = store.sessions.logMcpAudit({
      sessionId: session.id,
      toolName: 'get_session_dossier',
      mode: 'LowEnergyWin',
      allowed: true,
      args: {},
      resultSummary: 'OK',
    });
    expect(store.sessions.listMcpAuditLogs(session.id)).toHaveLength(1);
    expect(audit.allowed).toBe(true);

    store.close();
  });

  it('supports materials/pages, exam mappings, synthetic papers, attempts, archiveQuartile, and deterministic re-export', () => {
    const { store } = createTempStore();
    const { quartile, course, lecture } = seedCourseFixture(store);

    const sameYear = store.academic.getOrCreateAcademicYear('2026-2027');
    expect(store.academic.listAcademicYears()).toHaveLength(1);
    expect(sameYear.label).toBe('2026-2027');

    // Material assets & pages
    const asset = store.academic.createMaterialAsset({
      courseId: course.id,
      lectureId: lecture.id,
      kind: 'Slides',
      originalFilename: 'week2.pdf',
      vaultRelPath: 'vault/2IT60/week2.pdf',
      mimeType: 'application/pdf',
      byteSize: 4096,
      pageCount: 2,
      sha256: 'abc123',
      outline: [{ pageNumber: 1, title: 'Intro' }],
      textIndexStatus: 'Indexed',
    });
    const pages = store.academic.saveMaterialPages(asset.id, [
      { pageNumber: 1, heading: 'Intro', extractedText: 'Implication P -> Q' },
      { pageNumber: 2, heading: 'Proofs', extractedText: 'Contrapositive ~Q -> ~P' },
    ]);
    expect(pages).toHaveLength(2);
    expect(store.academic.getMaterialPage(asset.id, 2)?.heading).toBe('Proofs');

    // Concepts with prerequisiteIds inside upsertLectureConcepts
    const [baseConcept] = store.concepts.upsertLectureConcepts(lecture.id, [
      { title: 'Implication', summary: 'P -> Q' },
    ]);
    const [depConcept] = store.concepts.upsertLectureConcepts(lecture.id, [
      { title: 'Contrapositive', summary: '~Q -> ~P', prerequisiteIds: [baseConcept.id] },
    ]);
    expect(store.concepts.getConceptGraph(course.id).edges).toHaveLength(1);

    // Exam mappings, synthetic paper, and attempt lifecycle
    const exam = store.academic.createExam({
      courseId: course.id,
      kind: 'Final',
      title: 'Final Exam',
      examAt: '2027-01-15T13:30:00Z',
    });
    store.academic.linkExamLectures(exam.id, [lecture.id]);
    store.academic.linkExamConcepts(exam.id, [baseConcept.id, depConcept.id]);
    expect(store.academic.listExamLectures(exam.id)).toHaveLength(1);
    expect(store.academic.listExamConcepts(exam.id)).toHaveLength(2);

    const mappings = store.academic.upsertExamQuestionMappings(exam.id, [
      { questionRef: 'Q1a', conceptId: baseConcept.id, points: 10, questionFormat: 'FormalProof' },
      { questionRef: 'Q1b', conceptId: depConcept.id, points: 15, questionFormat: 'FormalProof' },
    ]);
    expect(mappings).toHaveLength(2);

    const synth = store.academic.createSyntheticExamPaper({
      examId: exam.id,
      title: 'Practice Paper A',
      sourceLectureIds: [lecture.id],
      difficulty: 'Standard',
      durationMinutes: 120,
      paper: { questions: [{ ref: 'Q1', points: 25 }] },
    });
    expect(store.academic.listSyntheticExamPapers(exam.id)).toHaveLength(1);

    const attempt = store.academic.createExamAttempt({
      examId: exam.id,
      provenance: 'Synthetic',
      syntheticPaperId: synth.id,
      mode: 'TimedSimulation',
      durationLimitSec: 7200,
    });
    const graded = store.academic.updateExamAttempt(attempt.id, {
      status: 'Graded',
      scoreObtained: 20,
      scoreMax: 25,
      errorTags: [{ questionRef: 'Q1', conceptId: depConcept.id, rootCause: 'ProofNotationGap', note: 'Forgot quantifier scope' }],
    });
    expect(graded?.scoreObtained).toBe(20);
    expect(store.academic.listExamAttempts(exam.id)).toHaveLength(1);

    // Finalize wrap-up with unfinishedItems + deterministic Markdown re-export
    const session = store.sessions.createSession({
      courseId: course.id,
      mode: 'LectureLearning',
      linkedLectureIds: [lecture.id],
    });
    store.sessions.finalizeWrapUp(session.id, {
      summaryMd: 'Covered implication and contrapositive.',
      completedConceptIds: [baseConcept.id],
      unfinishedItems: [
        {
          kind: 'UnfinishedSlides',
          description: 'Finish slide 18 proof exercises',
          triageTier: 'Critical',
          estMinutes: 15,
        },
      ],
      nowIso: '2026-11-21T16:00:00Z',
    });
    expect(store.queue.listCatchUpItems({ courseId: course.id })).toHaveLength(1);

    const export1 = store.exporter.exportSessionNote(session.id);
    const content1 = fs.readFileSync(export1, 'utf8');
    const export2 = store.exporter.exportSessionNote(session.id);
    const content2 = fs.readFileSync(export2, 'utf8');
    expect(export1).toBe(export2);
    expect(content1).toBe(content2);

    // Archive quartile
    const archivedQ = store.academic.archiveQuartile(quartile.id);
    expect(archivedQ?.status).toBe('Archived');

    store.close();
  });

  it('rejects inverted slide page ranges in createConcept and partial updateConcept with ERR_INVALID_PAGE_RANGE', () => {
    const { store } = createTempStore();
    const { course, lecture } = seedCourseFixture(store);

    expect(() =>
      store.concepts.createConcept({
        courseId: course.id,
        lectureId: lecture.id,
        title: 'Inverted Create',
        sourcePageStart: 12,
        sourcePageEnd: 10,
      })
    ).toThrow(/ERR_INVALID_PAGE_RANGE/);

    const created = store.concepts.createConcept({
      courseId: course.id,
      lectureId: lecture.id,
      title: 'Valid Range',
      sourcePageStart: 10,
      sourcePageEnd: 15,
    });

    expect(() => store.concepts.updateConcept(created.id, { sourcePageEnd: 5 })).toThrow(
      /ERR_INVALID_PAGE_RANGE/
    );
    expect(() => store.concepts.updateConcept(created.id, { sourcePageStart: 20 })).toThrow(
      /ERR_INVALID_PAGE_RANGE/
    );

    const unchanged = store.concepts.getConcept(created.id);
    expect(unchanged?.sourcePageStart).toBe(10);
    expect(unchanged?.sourcePageEnd).toBe(15);

    const updated = store.concepts.updateConcept(created.id, { sourcePageEnd: 18 });
    expect(updated?.sourcePageStart).toBe(10);
    expect(updated?.sourcePageEnd).toBe(18);

    store.close();
  });

  it('supports course-level upsertCourseConcepts with lectureId=null and syncs session agenda in SQLite', () => {
    const { store } = createTempStore();
    const { course, lecture } = seedCourseFixture(store);

    // Upsert course-scoped concepts with lectureId = null
    const initial = store.concepts.upsertCourseConcepts(course.id, null, [
      { title: 'Alphabets & Languages', summary: 'Sigma, Sigma*, epsilon vs empty set', sourcePageStart: 2, sourcePageEnd: 5 },
      { title: 'Deterministic Finite Automata', summary: '5-tuple DFA and totality of delta', sourcePageStart: 14, sourcePageEnd: 21 },
    ]);
    expect(initial).toHaveLength(2);
    expect(initial[0].lectureId).toBeNull();
    expect(initial[1].sourcePageStart).toBe(14);

    // Re-upserting same title without lectureId deduplicates instead of creating duplicate rows
    const deduped = store.concepts.upsertCourseConcepts(course.id, null, [
      { title: 'alphabets & languages', summary: 'Updated summary', sourcePageStart: 2, sourcePageEnd: 5 },
    ]);
    expect(deduped).toHaveLength(1);
    expect(deduped[0].id).toBe(initial[0].id);
    expect(store.concepts.getConceptGraph(course.id).nodes).toHaveLength(2);

    // Re-upserting with a concrete lectureId attaches the existing unlinked concept cleanly
    const linked = store.concepts.upsertCourseConcepts(course.id, lecture.id, [
      { title: 'Alphabets & Languages', summary: 'Attached to Lecture 1' },
    ]);
    expect(linked[0].id).toBe(initial[0].id);
    expect(linked[0].lectureId).toBe(lecture.id);

    // Syncing session agenda persists new concepts and updates statuses cleanly
    const session = store.sessions.createSession({
      courseId: course.id,
      mode: 'LectureLearning',
    });
    expect(session.agenda).toEqual([]);

    const withAgenda = store.sessions.syncAgendaConcepts(
      session.id,
      initial.map((c) => ({ conceptId: c.id, title: c.title, status: c.masteryState }))
    );
    expect(withAgenda?.agenda).toHaveLength(2);
    expect(withAgenda?.agenda[0].status).toBe('Untouched');

    const updatedAgenda = store.sessions.syncAgendaConcepts(
      session.id,
      [{ conceptId: initial[0].id, title: initial[0].title, status: 'Solid' }],
      { updateOnly: true }
    );
    expect(updatedAgenda?.agenda[0].status).toBe('Solid');
    expect(updatedAgenda?.agenda[1].status).toBe('Untouched');

    store.close();
  });
});
