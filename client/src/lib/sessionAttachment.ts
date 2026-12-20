// Session attachment acknowledgements belong to one attempt on one live socket.
export const isCurrentAttachAttempt = (
  attempt: number,
  current: number,
  socketId: string | undefined,
  connected: boolean,
  currentSocketId: string | undefined
): boolean => attempt === current && connected && !!socketId && socketId === currentSocketId;

export const isAttachedSocket = (
  attachedId: string | null,
  connected: boolean,
  currentSocketId: string | undefined
): boolean => connected && !!attachedId && attachedId === currentSocketId;

export interface AttachWatchdogTimers {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

export interface AttachWatchdogOptions {
  ackTimeoutMs?: number;
  maxRetriesBeforeReconnect?: number;
  timers?: AttachWatchdogTimers;
}

const DEFAULT_WATCHDOG_TIMERS: AttachWatchdogTimers = {
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (handle) => window.clearTimeout(handle as number),
};

/**
 * Prevents lost or stalled session:attach acknowledgements from permanently
 * stranding a player in 'reconnecting' with all actions paused.
 */
export function createAttachWatchdog(options: AttachWatchdogOptions = {}) {
  const ackTimeoutMs = options.ackTimeoutMs ?? 6000;
  const maxRetriesBeforeReconnect = options.maxRetriesBeforeReconnect ?? 2;
  const timers = options.timers ?? DEFAULT_WATCHDOG_TIMERS;

  let timer: unknown = null;
  let retries = 0;

  const clear = () => {
    if (timer !== null) {
      timers.clearTimeout(timer);
      timer = null;
    }
  };

  return {
    reset() {
      clear();
      retries = 0;
    },
    clear,
    arm(isStillPending: () => boolean, onRetry: () => void, onForceReconnect: () => void) {
      clear();
      timer = timers.setTimeout(() => {
        timer = null;
        if (!isStillPending()) return;
        if (retries < maxRetriesBeforeReconnect) {
          retries += 1;
          onRetry();
        } else {
          retries = 0;
          onForceReconnect();
        }
      }, ackTimeoutMs);
    },
    getRetryCount() {
      return retries;
    },
  };
}
