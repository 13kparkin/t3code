import { describe, expect, it, vi } from "vite-plus/test";

import {
  computeStreamCap,
  createStreamCapController,
  MAX_STREAM_CAP_HEIGHT,
  MAX_STREAM_CAP_WIDTH,
  RESIZE_THROTTLE_MS,
  shouldUpdateStreamCap,
  type StreamCap,
} from "./streamCap";

describe("streamCap", () => {
  it("computes positive integer pixel caps with 2x motion headroom and clamps to max bounds", () => {
    expect(computeStreamCap(0, 400, 2)).toBeNull();
    expect(computeStreamCap(1280, 720, 1)).toEqual({ width: 2560, height: 1440 });
    expect(computeStreamCap(640.2, 480.6, 1.5)).toEqual({ width: 1921, height: 1442 });
    expect(computeStreamCap(1920, 1080, 2)).toEqual({
      width: MAX_STREAM_CAP_WIDTH,
      height: MAX_STREAM_CAP_HEIGHT,
    });
  });

  it("grows immediately, ignores tiny shrinks, and shrinks past hysteresis", () => {
    const prev = { width: 1000, height: 800 };
    expect(shouldUpdateStreamCap(prev, { width: 1010, height: 800 })).toBe(true);
    expect(shouldUpdateStreamCap(prev, { width: 900, height: 750 })).toBe(false);
    expect(shouldUpdateStreamCap(prev, { width: 840, height: 750 })).toBe(true);
    expect(shouldUpdateStreamCap(null, prev)).toBe(true);
  });
});

describe("createStreamCapController", () => {
  it("waits for non-zero bounds, keeps live connections when setFrameCap succeeds, reconnects when it fails, and cleans up timers", () => {
    vi.useFakeTimers();
    try {
      let liveCapAccepts = false;
      const liveCalls: StreamCap[] = [];
      const reconnects: StreamCap[] = [];
      const controller = createStreamCapController({
        setLiveCap: (cap) => {
          liveCalls.push(cap);
          return liveCapAccepts;
        },
        onReconnect: (cap) => reconnects.push(cap),
      });

      controller.measure(0, 0, 1);
      expect(controller.current()).toBeNull();
      expect(liveCalls).toEqual([]);
      expect(reconnects).toEqual([]);

      controller.measure(640, 360, 1);
      expect(liveCalls).toEqual([{ width: 1280, height: 720 }]);
      expect(reconnects).toEqual([{ width: 1280, height: 720 }]);

      liveCapAccepts = true;
      controller.measure(800, 450, 1);
      expect(liveCalls).toHaveLength(1);
      vi.advanceTimersByTime(RESIZE_THROTTLE_MS);
      expect(liveCalls).toEqual([
        { width: 1280, height: 720 },
        { width: 1600, height: 900 },
      ]);
      expect(reconnects).toHaveLength(1);

      liveCapAccepts = false;
      controller.measure(1000, 500, 1);
      vi.advanceTimersByTime(RESIZE_THROTTLE_MS);
      expect(reconnects).toEqual([
        { width: 1280, height: 720 },
        { width: 2000, height: 1000 },
      ]);

      controller.measure(1200, 600, 1);
      controller.measure(0, 0, 1);
      vi.advanceTimersByTime(RESIZE_THROTTLE_MS * 2);
      expect(reconnects).toHaveLength(2);

      controller.measure(1200, 600, 1);
      controller.measure(980, 490, 1);
      vi.advanceTimersByTime(RESIZE_THROTTLE_MS * 2);
      expect(reconnects).toHaveLength(2);

      controller.measure(1200, 600, 1);
      controller.dispose();
      vi.advanceTimersByTime(RESIZE_THROTTLE_MS * 2);
      expect(reconnects).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves the latest live-resized cap for subsequent reconnects without calling onReconnect", () => {
    vi.useFakeTimers();
    try {
      let liveCapAccepts = false;
      let latestCap: StreamCap | null = null;
      let reconnectCount = 0;
      const controller = createStreamCapController({
        setLiveCap: (cap) => {
          latestCap = cap;
          return liveCapAccepts;
        },
        onReconnect: (cap) => {
          latestCap = cap;
          reconnectCount += 1;
        },
      });

      controller.measure(640, 360, 1);
      expect(latestCap).toEqual({ width: 1280, height: 720 });
      expect(reconnectCount).toBe(1);

      liveCapAccepts = true;
      controller.measure(1000, 500, 1);
      vi.advanceTimersByTime(RESIZE_THROTTLE_MS);
      expect(latestCap).toEqual({ width: 2000, height: 1000 });
      expect(controller.current()).toEqual({ width: 2000, height: 1000 });
      expect(reconnectCount).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
