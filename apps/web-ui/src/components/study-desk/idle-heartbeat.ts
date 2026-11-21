export const IDLE_HEARTBEAT_INTERVAL_MS = 15_000;

export interface IdleHeartbeatControllerOptions {
  intervalMs?: number;
  onHeartbeat: (activeInteraction: boolean) => void;
  target?: EventTarget | null;
}

export interface IdleHeartbeatController {
  start(): void;
  stop(): void;
  recordInteraction(): void;
  isRunning(): boolean;
}

const INTERACTION_EVENTS = [
  'pointerdown',
  'pointermove',
  'keydown',
  'wheel',
  'scroll',
  'touchstart',
  'focus',
] as const;

/**
 * Tracks pointer, keyboard, and scroll activity across 15-second windows
 * and reports `activeInteraction: true | false` to the session focus timer.
 */
export function createIdleHeartbeatController(
  options: IdleHeartbeatControllerOptions
): IdleHeartbeatController {
  const intervalMs = options.intervalMs ?? IDLE_HEARTBEAT_INTERVAL_MS;
  const target =
    options.target !== undefined
      ? options.target
      : typeof window !== 'undefined'
        ? window
        : null;

  let timerId: ReturnType<typeof setInterval> | null = null;
  let interactedSinceLastTick = false;

  const handleInteraction = () => {
    interactedSinceLastTick = true;
  };

  return {
    start() {
      if (timerId !== null) return;
      interactedSinceLastTick = false;

      if (target) {
        for (const eventName of INTERACTION_EVENTS) {
          target.addEventListener(eventName, handleInteraction, { passive: true });
        }
      }

      timerId = setInterval(() => {
        const active = interactedSinceLastTick;
        interactedSinceLastTick = false;
        options.onHeartbeat(active);
      }, intervalMs);
    },

    stop() {
      if (timerId !== null) {
        clearInterval(timerId);
        timerId = null;
      }
      if (target) {
        for (const eventName of INTERACTION_EVENTS) {
          target.removeEventListener(eventName, handleInteraction);
        }
      }
      interactedSinceLastTick = false;
    },

    recordInteraction() {
      interactedSinceLastTick = true;
    },

    isRunning() {
      return timerId !== null;
    },
  };
}
