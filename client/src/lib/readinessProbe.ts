export interface ReadinessProbeCallbacks {
  hasSnapshot: () => boolean;
  onReady: () => void;
  onShow: () => void;
  onElapsed: (elapsedSec: number) => void;
  onDown: () => void;
}

export interface ReadinessProbeTimers {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
  now: () => number;
}

export interface ReadinessProbeOptions {
  url?: string;
  showDelayMs?: number;
  tickIntervalMs?: number;
  requestTimeoutMs?: number;
  maxAttempts?: number;
  retryDelayMs?: (attempt: number) => number;
  fetchImpl?: typeof fetch;
  timers?: ReadinessProbeTimers;
}

const DEFAULT_TIMERS: ReadinessProbeTimers = {
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (handle) => window.clearTimeout(handle as number),
  setInterval: (fn, ms) => window.setInterval(fn, ms),
  clearInterval: (handle) => window.clearInterval(handle as number),
  now: () => Date.now(),
};

/**
 * Probes backend readiness for cold starts and only surfaces the wake overlay
 * if the probe stays unresolved past showDelayMs. Cancelling or receiving a
 * successful response clears all timers so the overlay can never reappear late.
 */
export function startBackendReadinessProbe(
  callbacks: ReadinessProbeCallbacks,
  options: ReadinessProbeOptions = {}
): () => void {
  const {
    url = '/api/ready',
    showDelayMs = 1200,
    tickIntervalMs = 1000,
    requestTimeoutMs = 8000,
    maxAttempts = 18,
    retryDelayMs = (attempt: number) => Math.min(3500, 1200 + attempt * 400),
    fetchImpl = fetch,
    timers = DEFAULT_TIMERS,
  } = options;

  if (callbacks.hasSnapshot()) {
    callbacks.onReady();
    return () => {};
  }

  let cancelled = false;
  let activeController: AbortController | null = null;
  let abortTimer: unknown = null;
  let retryTimer: unknown = null;
  let resolveRetry: (() => void) | null = null;
  const startedAt = timers.now();

  const clearTimerState = () => {
    timers.clearTimeout(showTimer);
    timers.clearInterval(tickTimer);
    if (abortTimer !== null) {
      timers.clearTimeout(abortTimer);
      abortTimer = null;
    }
    if (retryTimer !== null) {
      timers.clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (resolveRetry) {
      const done = resolveRetry;
      resolveRetry = null;
      done();
    }
  };

  const showTimer = timers.setTimeout(() => {
    if (!cancelled && !callbacks.hasSnapshot()) {
      callbacks.onShow();
    }
  }, showDelayMs);

  const tickTimer = timers.setInterval(() => {
    if (!cancelled) {
      callbacks.onElapsed(Math.floor((timers.now() - startedAt) / 1000));
    }
  }, tickIntervalMs);

  const waitRetry = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      if (cancelled) {
        resolve();
        return;
      }
      resolveRetry = resolve;
      retryTimer = timers.setTimeout(() => {
        retryTimer = null;
        if (resolveRetry === resolve) {
          resolveRetry = null;
          resolve();
        }
      }, ms);
    });

  const probe = async () => {
    for (let attempt = 0; attempt < maxAttempts && !cancelled; attempt++) {
      const ctrl = new AbortController();
      activeController = ctrl;
      try {
        abortTimer = timers.setTimeout(() => ctrl.abort(), requestTimeoutMs);
        const res = await fetchImpl(url, { cache: 'no-store', signal: ctrl.signal });
        if (res.ok) {
          if (!cancelled) {
            cancelled = true;
            clearTimerState();
            callbacks.onReady();
          }
          return;
        }
      } catch {
        // Render cold start or transient network hiccup; keep retrying gently
      } finally {
        if (abortTimer !== null) {
          timers.clearTimeout(abortTimer);
          abortTimer = null;
        }
        if (activeController === ctrl) {
          activeController = null;
        }
      }
      if (cancelled) return;
      if (attempt < maxAttempts - 1) {
        await waitRetry(retryDelayMs(attempt));
      }
    }
    if (!cancelled) {
      cancelled = true;
      clearTimerState();
      if (!callbacks.hasSnapshot()) {
        callbacks.onDown();
      }
    }
  };

  void probe();

  return () => {
    cancelled = true;
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
    clearTimerState();
  };
}
