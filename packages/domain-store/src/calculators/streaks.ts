export interface StreakRow {
  dayDate: string;
  activeStudySec: number;
  winSessionCompleted: boolean;
  dailyGoalMet: boolean;
  freezeTokenUsed: boolean;
  freezeTokensBalance: number;
  streakCount: number;
  xpEarned: number;
}

export interface StreakDayInput {
  dayDate: string;
  activeStudySec: number;
  winSessionCompleted: boolean;
  dailyGoalMin: number;
  xpEarned?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_FREEZE_TOKENS = 2;

function parseDayDateUtcMs(dayDate: string): number {
  return Date.parse(`${dayDate}T00:00:00Z`);
}

function clampFreezeBalance(balance: number): number {
  return Math.min(MAX_FREEZE_TOKENS, Math.max(0, balance));
}

export function advanceStreakLedger(
  prevDay: StreakRow | null,
  today: StreakDayInput
): StreakRow {
  let enteringStreak = prevDay ? Math.max(0, prevDay.streakCount) : 0;
  let enteringBalance = prevDay
    ? clampFreezeBalance(prevDay.freezeTokensBalance)
    : 0;

  if (prevDay) {
    const prevMs = parseDayDateUtcMs(prevDay.dayDate);
    const todayMs = parseDayDateUtcMs(today.dayDate);
    if (!Number.isNaN(prevMs) && !Number.isNaN(todayMs)) {
      const dayDiff = Math.round((todayMs - prevMs) / DAY_MS);
      if (dayDiff > 1) {
        const missedIntermediateDays = dayDiff - 1;
        if (enteringStreak > 0) {
          if (missedIntermediateDays <= enteringBalance) {
            enteringBalance -= missedIntermediateDays;
          } else {
            enteringBalance = 0;
            enteringStreak = 0;
          }
        }
      }
    }
  }

  const goalThresholdSec = Math.max(0, today.dailyGoalMin) * 60;
  const dailyGoalMet =
    today.activeStudySec >= goalThresholdSec || today.winSessionCompleted;

  let streakCount: number;
  let freezeTokenUsed: boolean;
  let freezeTokensBalance: number;

  if (dailyGoalMet) {
    streakCount = enteringStreak + 1;
    freezeTokenUsed = false;
    const earnedFreezeToken =
      streakCount > 0 && streakCount % 5 === 0 ? 1 : 0;
    freezeTokensBalance = clampFreezeBalance(
      enteringBalance + earnedFreezeToken
    );
  } else if (enteringStreak > 0 && enteringBalance > 0) {
    streakCount = enteringStreak;
    freezeTokenUsed = true;
    freezeTokensBalance = clampFreezeBalance(enteringBalance - 1);
  } else {
    streakCount = 0;
    freezeTokenUsed = false;
    freezeTokensBalance = clampFreezeBalance(enteringBalance);
  }

  return {
    dayDate: today.dayDate,
    activeStudySec: today.activeStudySec,
    winSessionCompleted: today.winSessionCompleted,
    dailyGoalMet,
    freezeTokenUsed,
    freezeTokensBalance,
    streakCount,
    xpEarned: today.xpEarned ?? 0,
  };
}
