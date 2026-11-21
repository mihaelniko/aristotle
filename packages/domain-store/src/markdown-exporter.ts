import fs from 'node:fs';
import path from 'node:path';
import type { AristotleDb } from './db.js';
import { nowIso } from './ids.js';

export interface MarkdownExporter {
  exportSessionNote(sessionId: string): string;
  exportAhaJournal(courseId: string): string;
}

interface SessionExportRow {
  id: string;
  course_id: string;
  mode: string;
  stage: string;
  energy_level: string;
  status: string;
  active_focus_sec: number;
  started_at: string;
  ended_at: string | null;
  linked_lecture_ids_json: string;
  summary_md: string;
}

interface CourseExportRow {
  id: string;
  code: string;
  name: string;
}

interface LectureExportRow {
  id: string;
  week_number: number;
  title: string;
}

interface TurnExportRow {
  seq: number;
  role: string;
  content_md: string;
  created_at: string;
}

interface MasteryExportRow {
  concept_title: string;
  method: string;
  outcome: string;
  previous_state: string;
  new_state: string;
  evidence_note: string;
  created_at: string;
}

interface AhaExportRow {
  id: string;
  concept_title: string | null;
  student_insight: string;
  trigger_analogy: string;
  created_at: string;
}

interface ProposalExportRow {
  kind: string;
  summary_text: string;
  status: string;
}

function sanitizeFilenameSegment(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned || 'course';
}

function parseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === 'string')
      : [];
  } catch {
    return [];
  }
}

export function createMarkdownExporter(db: AristotleDb, dataRoot: string): MarkdownExporter {
  const resolvedDataRoot = path.resolve(dataRoot);

  function exportSessionNote(sessionId: string): string {
    const session = db.raw
      .prepare(
        `SELECT id, course_id, mode, stage, energy_level, status,
                active_focus_sec, started_at, ended_at,
                linked_lecture_ids_json, summary_md
         FROM study_sessions WHERE id = ?`
      )
      .get(sessionId) as unknown as SessionExportRow | undefined;

    if (!session) {
      throw new Error(`ERR_SESSION_NOT_FOUND: Study session ${sessionId} not found.`);
    }

    const course = db.raw
      .prepare('SELECT id, code, name FROM courses WHERE id = ?')
      .get(session.course_id) as unknown as CourseExportRow | undefined;

    if (!course) {
      throw new Error(`ERR_COURSE_NOT_FOUND: Course ${session.course_id} not found.`);
    }

    const lectureIds = parseStringArray(session.linked_lecture_ids_json);
    const linkedLectures: LectureExportRow[] = [];
    if (lectureIds.length > 0) {
      const placeholders = lectureIds.map(() => '?').join(', ');
      const rows = db.raw
        .prepare(
          `SELECT id, week_number, title FROM lectures
           WHERE id IN (${placeholders})
           ORDER BY week_number ASC, title ASC`
        )
        .all(...lectureIds) as unknown as LectureExportRow[];
      linkedLectures.push(...rows);
    }

    const masteryEvents = db.raw
      .prepare(
        `SELECT cn.title AS concept_title, m.method, m.outcome,
                m.previous_state, m.new_state, m.evidence_note, m.created_at
         FROM mastery_check_events m
         INNER JOIN concept_nodes cn ON cn.id = m.concept_id
         WHERE m.session_id = ?
         ORDER BY m.created_at ASC, m.id ASC`
      )
      .all(sessionId) as unknown as MasteryExportRow[];

    const ahaEntries = db.raw
      .prepare(
        `SELECT a.id, cn.title AS concept_title, a.student_insight,
                a.trigger_analogy, a.created_at
         FROM aha_entries a
         LEFT JOIN concept_nodes cn ON cn.id = a.concept_id
         WHERE a.session_id = ?
         ORDER BY a.created_at ASC, a.id ASC`
      )
      .all(sessionId) as unknown as AhaExportRow[];

    const proposals = db.raw
      .prepare(
        `SELECT kind, summary_text, status FROM session_proposals
         WHERE session_id = ?
         ORDER BY created_at ASC, id ASC`
      )
      .all(sessionId) as unknown as ProposalExportRow[];

    const turns = db.raw
      .prepare(
        `SELECT seq, role, content_md, created_at FROM session_turns
         WHERE session_id = ?
         ORDER BY seq ASC`
      )
      .all(sessionId) as unknown as TurnExportRow[];

    const dateStr = (session.ended_at ?? session.started_at).slice(0, 10);
    const safeCourseCode = sanitizeFilenameSegment(course.code);
    const sessionsDir = path.join(resolvedDataRoot, 'exports', 'sessions');
    fs.mkdirSync(sessionsDir, { recursive: true });

    const filePath = path.join(sessionsDir, `${dateStr}-${safeCourseCode}-${session.id}.md`);
    const activeMinutes = Math.round(session.active_focus_sec / 60);

    const lines: string[] = [
      '---',
      `sessionId: "${session.id}"`,
      `courseCode: "${course.code}"`,
      `courseName: "${course.name.replace(/"/g, '\\"')}"`,
      `mode: "${session.mode}"`,
      `stage: "${session.stage}"`,
      `status: "${session.status}"`,
      `startedAt: "${session.started_at}"`,
      `endedAt: ${session.ended_at ? `"${session.ended_at}"` : 'null'}`,
      `activeFocusMinutes: ${activeMinutes}`,
      '---',
      '',
      `# ${course.code} — ${course.name} (${session.mode})`,
      '',
      `- **Date:** ${dateStr}`,
      `- **Stage / Status:** ${session.stage} (${session.status})`,
      `- **Active Focus:** ${activeMinutes} min (${session.active_focus_sec}s)`,
      '',
    ];

    if (linkedLectures.length > 0) {
      lines.push('## Linked Lectures', '');
      for (const lec of linkedLectures) {
        lines.push(`- Week ${lec.week_number}: ${lec.title}`);
      }
      lines.push('');
    }

    lines.push('## Session Summary', '');
    lines.push(session.summary_md.trim() || '_No wrap-up summary recorded yet._', '');

    if (masteryEvents.length > 0) {
      lines.push('## Mastery Checks', '');
      lines.push('| Concept | Method | Outcome | Transition | Evidence |');
      lines.push('| --- | --- | --- | --- | --- |');
      for (const ev of masteryEvents) {
        const safeEvidence = ev.evidence_note.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
        lines.push(
          `| ${ev.concept_title} | ${ev.method} | ${ev.outcome} | ${ev.previous_state} -> ${ev.new_state} | ${safeEvidence} |`
        );
      }
      lines.push('');
    }

    if (ahaEntries.length > 0) {
      lines.push('## Aha! Moments', '');
      for (const entry of ahaEntries) {
        const heading = entry.concept_title ? `**${entry.concept_title}**` : '**Insight**';
        lines.push(`- ${heading}: ${entry.student_insight} _(Trigger: ${entry.trigger_analogy})_`);
      }
      lines.push('');
    }

    if (proposals.length > 0) {
      lines.push('## Academic Proposals', '');
      for (const p of proposals) {
        lines.push(`- [${p.status}] (${p.kind}) ${p.summary_text}`);
      }
      lines.push('');
    }

    if (turns.length > 0) {
      lines.push('## Session Transcript', '');
      for (const turn of turns) {
        lines.push(`### #${turn.seq} — ${turn.role}`, '');
        lines.push(turn.content_md.trim(), '');
      }
    }

    fs.writeFileSync(filePath, `${lines.join('\n').trimEnd()}\n`, 'utf8');

    db.raw
      .prepare('UPDATE study_sessions SET markdown_export_path = ?, updated_at = ? WHERE id = ?')
      .run(filePath, nowIso(), sessionId);

    return filePath;
  }

  function exportAhaJournal(courseId: string): string {
    const course = db.raw
      .prepare('SELECT id, code, name FROM courses WHERE id = ?')
      .get(courseId) as unknown as CourseExportRow | undefined;

    if (!course) {
      throw new Error(`ERR_COURSE_NOT_FOUND: Course ${courseId} not found.`);
    }

    const entries = db.raw
      .prepare(
        `SELECT a.id, cn.title AS concept_title, a.student_insight,
                a.trigger_analogy, a.created_at
         FROM aha_entries a
         LEFT JOIN concept_nodes cn ON cn.id = a.concept_id
         WHERE a.course_id = ?
         ORDER BY a.created_at ASC, a.id ASC`
      )
      .all(courseId) as unknown as AhaExportRow[];

    const safeCourseCode = sanitizeFilenameSegment(course.code);
    const ahaDir = path.join(resolvedDataRoot, 'exports', 'aha');
    fs.mkdirSync(ahaDir, { recursive: true });

    const filePath = path.join(ahaDir, `${safeCourseCode}-aha-journal.md`);

    const lines: string[] = [
      '---',
      `courseId: "${course.id}"`,
      `courseCode: "${course.code}"`,
      `courseName: "${course.name.replace(/"/g, '\\"')}"`,
      `entryCount: ${entries.length}`,
      '---',
      '',
      `# ${course.code} — ${course.name} Aha! Journal`,
      '',
    ];

    if (entries.length === 0) {
      lines.push('_No Aha! moments recorded yet._', '');
    } else {
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const label = entry.concept_title
          ? `${i + 1}. ${entry.concept_title}`
          : `${i + 1}. Breakthrough (${entry.created_at.slice(0, 10)})`;
        lines.push(`## ${label}`, '');
        lines.push(`- **Recorded:** ${entry.created_at}`);
        lines.push(`- **Trigger / Analogy:** ${entry.trigger_analogy}`);
        lines.push(`- **Student Insight:** ${entry.student_insight}`);
        lines.push('');
      }
    }

    fs.writeFileSync(filePath, `${lines.join('\n').trimEnd()}\n`, 'utf8');

    db.raw
      .prepare('UPDATE aha_entries SET markdown_export_ref = ?, updated_at = ? WHERE course_id = ?')
      .run(filePath, nowIso(), courseId);

    return filePath;
  }

  return {
    exportSessionNote,
    exportAhaJournal,
  };
}
