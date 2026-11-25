import type { Quartile } from './api-client.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DEFAULT_QUARTILE_WEEKS = 10;

export type QuartileWeekPhase = 'upcoming' | 'active' | 'exam' | 'ended';

export interface QuartileWeekInfo {
  quartileNumber: number;
  phase: QuartileWeekPhase;
  /** 1-based week number within the quartile, or null when before start / invalid dates. */
  weekNumber: number | null;
  totalWeeks: number | null;
  daysUntilStart: number | null;
  isExamPeriod: boolean;
  /** Human-readable week status, e.g. "Week 3 of 12", "Starts in 4 days", "Ended". */
  weekLabel: string;
  /** Full combined label, e.g. "Q2 · Week 3 of 12" or "Q2 · Week 11 of 12 · Exam period". */
  fullLabel: string;
  /** Compact label for narrow surfaces, e.g. "Q2 · W3/12". */
  shortLabel: string;
  /** 0-100 week progress percentage, or null if dates are invalid. */
  progressPct: number | null;
}

function parseCalendarDayUtc(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (match) {
    const year = Number.parseInt(match[1]!, 10);
    const month = Number.parseInt(match[2]!, 10);
    const day = Number.parseInt(match[3]!, 10);
    const utcMs = Date.UTC(year, month - 1, day);
    const check = new Date(utcMs);
    if (
      check.getUTCFullYear() === year &&
      check.getUTCMonth() === month - 1 &&
      check.getUTCDate() === day
    ) {
      return utcMs;
    }
    return null;
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate());
}

export function getQuartileWeekInfo(
  quartile: Quartile | null | undefined,
  now: Date = new Date()
): QuartileWeekInfo | null {
  if (!quartile) return null;

  const startDayUtc = parseCalendarDayUtc(quartile.startDate);
  if (startDayUtc === null) {
    return {
      quartileNumber: quartile.number,
      phase: 'active',
      weekNumber: null,
      totalWeeks: null,
      daysUntilStart: null,
      isExamPeriod: false,
      weekLabel: `Quartile Q${quartile.number}`,
      fullLabel: `Q${quartile.number}`,
      shortLabel: `Q${quartile.number}`,
      progressPct: null,
    };
  }

  const endDayUtc = parseCalendarDayUtc(quartile.endDate);
  const examStartUtc = parseCalendarDayUtc(quartile.examStartDate);
  const examEndUtc = parseCalendarDayUtc(quartile.examEndDate);

  const totalWeeks =
    endDayUtc !== null && endDayUtc >= startDayUtc
      ? Math.max(1, Math.ceil((Math.floor((endDayUtc - startDayUtc) / MS_PER_DAY) + 1) / 7))
      : DEFAULT_QUARTILE_WEEKS;

  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.floor((todayUtc - startDayUtc) / MS_PER_DAY);

  if (diffDays < 0) {
    const daysUntilStart = -diffDays;
    const weekLabel =
      daysUntilStart === 1 ? 'Starts tomorrow' : `Starts in ${daysUntilStart} days`;
    return {
      quartileNumber: quartile.number,
      phase: 'upcoming',
      weekNumber: null,
      totalWeeks,
      daysUntilStart,
      isExamPeriod: false,
      weekLabel,
      fullLabel: `Q${quartile.number} · ${weekLabel}`,
      shortLabel: `Q${quartile.number} · In ${daysUntilStart}d`,
      progressPct: 0,
    };
  }

  if (endDayUtc !== null && todayUtc > endDayUtc) {
    return {
      quartileNumber: quartile.number,
      phase: 'ended',
      weekNumber: totalWeeks,
      totalWeeks,
      daysUntilStart: null,
      isExamPeriod: false,
      weekLabel: 'Ended',
      fullLabel: `Q${quartile.number} · Ended`,
      shortLabel: `Q${quartile.number} · Ended`,
      progressPct: 100,
    };
  }

  const weekNumber = Math.max(1, Math.min(totalWeeks, Math.floor(diffDays / 7) + 1));
  const isExamPeriod =
    examStartUtc !== null &&
    todayUtc >= examStartUtc &&
    (examEndUtc === null || todayUtc <= examEndUtc);
  const weekLabel = `Week ${weekNumber} of ${totalWeeks}`;

  return {
    quartileNumber: quartile.number,
    phase: isExamPeriod ? 'exam' : 'active',
    weekNumber,
    totalWeeks,
    daysUntilStart: null,
    isExamPeriod,
    weekLabel,
    fullLabel: isExamPeriod
      ? `Q${quartile.number} · ${weekLabel} · Exam period`
      : `Q${quartile.number} · ${weekLabel}`,
    shortLabel: isExamPeriod
      ? `Q${quartile.number} · W${weekNumber}/${totalWeeks} · Exams`
      : `Q${quartile.number} · W${weekNumber}/${totalWeeks}`,
    progressPct: Math.round((weekNumber / totalWeeks) * 100),
  };
}
