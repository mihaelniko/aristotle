export interface ActiveFocusIncrementResult {
  deltaSec: number;
  autoPaused: boolean;
}

export function computeActiveFocusIncrement(
  prevActivityAtMs: number,
  nowMs: number,
  idleTimeoutSec: number,
  isPaused: boolean
): ActiveFocusIncrementResult {
  if (
    !Number.isFinite(prevActivityAtMs) ||
    !Number.isFinite(nowMs) ||
    !Number.isFinite(idleTimeoutSec)
  ) {
    return { deltaSec: 0, autoPaused: false };
  }

  if (isPaused || nowMs <= prevActivityAtMs) {
    return { deltaSec: 0, autoPaused: false };
  }

  const elapsedSec = Math.floor((nowMs - prevActivityAtMs) / 1000);
  if (elapsedSec > idleTimeoutSec) {
    return { deltaSec: 0, autoPaused: true };
  }

  return { deltaSec: elapsedSec, autoPaused: false };
}
