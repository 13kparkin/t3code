export interface StreamCap {
  readonly width: number;
  readonly height: number;
}

export const RESIZE_THROTTLE_MS = 150;
// Shrink hysteresis avoids thrashing the stream frame cap on small layout jitter.
export const CAP_SHRINK_HYSTERESIS = 0.85;
// The engine halves screencast dimensions during motion; 2x headroom keeps motion frames native resolution.
export const MOTION_HEADROOM_SCALE = 2;
export const MAX_STREAM_CAP_WIDTH = 3840;
export const MAX_STREAM_CAP_HEIGHT = 2160;

/** Converts container CSS size and DPR into positive integer pixel caps with motion headroom. */
export function computeStreamCap(width: number, height: number, dpr: number): StreamCap | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  const scale = (Number.isFinite(dpr) && dpr > 0 ? dpr : 1) * MOTION_HEADROOM_SCALE;
  return {
    width: Math.min(MAX_STREAM_CAP_WIDTH, Math.max(1, Math.round(width * scale))),
    height: Math.min(MAX_STREAM_CAP_HEIGHT, Math.max(1, Math.round(height * scale))),
  };
}

/** Updates immediately on growth and only on shrink beyond hysteresis to prevent jumping. */
export function shouldUpdateStreamCap(previous: StreamCap | null, next: StreamCap): boolean {
  if (previous === null) return true;
  if (next.width > previous.width || next.height > previous.height) return true;
  return (
    next.width < previous.width * CAP_SHRINK_HYSTERESIS ||
    next.height < previous.height * CAP_SHRINK_HYSTERESIS
  );
}

export interface StreamCapController {
  readonly current: () => StreamCap | null;
  readonly measure: (width: number, height: number, dpr: number) => void;
  readonly dispose: () => void;
}

/** Coordinates measured container caps: waits for non-zero bounds, throttles resizes, and reconnects when live cap updates fail. */
export function createStreamCapController(options: {
  readonly setLiveCap: (cap: StreamCap) => boolean;
  readonly onReconnect: (cap: StreamCap) => void;
  readonly setTimeoutFn?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimeoutFn?: (id: ReturnType<typeof setTimeout>) => void;
  readonly throttleMs?: number;
}): StreamCapController {
  const setTimeoutFn = options.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimeoutFn = options.clearTimeoutFn ?? ((id) => clearTimeout(id));
  const throttleMs = options.throttleMs ?? RESIZE_THROTTLE_MS;
  let currentCap: StreamCap | null = null;
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;

  const commit = (next: StreamCap) => {
    pendingTimer = null;
    currentCap = next;
    if (!options.setLiveCap(next)) {
      options.onReconnect(next);
    }
  };

  return {
    current: () => currentCap,
    measure: (width, height, dpr) => {
      const next = computeStreamCap(width, height, dpr);
      if (next === null || !shouldUpdateStreamCap(currentCap, next)) return;
      if (pendingTimer !== null) clearTimeoutFn(pendingTimer);
      if (currentCap === null) {
        commit(next);
      } else {
        pendingTimer = setTimeoutFn(() => commit(next), throttleMs);
      }
    },
    dispose: () => {
      if (pendingTimer !== null) {
        clearTimeoutFn(pendingTimer);
        pendingTimer = null;
      }
    },
  };
}
