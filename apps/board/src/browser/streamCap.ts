export interface StreamCap {
  readonly width: number;
  readonly height: number;
}

export const RESIZE_THROTTLE_MS = 150;
// Shrink hysteresis avoids thrashing the stream frame cap on small layout jitter.
export const CAP_SHRINK_HYSTERESIS = 0.85;

/** Converts container CSS size and DPR into positive integer pixel caps. */
export function computeStreamCap(width: number, height: number, dpr: number): StreamCap | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  const scale = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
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
