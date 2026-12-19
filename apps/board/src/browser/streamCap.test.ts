import { describe, expect, it } from "vite-plus/test";

import { computeStreamCap, shouldUpdateStreamCap } from "./streamCap";

describe("streamCap", () => {
  it("computes positive integer pixel caps and rejects empty bounds", () => {
    expect(computeStreamCap(0, 400, 2)).toBeNull();
    expect(computeStreamCap(640.2, 480.6, 1.5)).toEqual({ width: 960, height: 721 });
  });

  it("grows immediately, ignores tiny shrinks, and shrinks past hysteresis", () => {
    const prev = { width: 1000, height: 800 };
    expect(shouldUpdateStreamCap(prev, { width: 1010, height: 800 })).toBe(true);
    expect(shouldUpdateStreamCap(prev, { width: 900, height: 750 })).toBe(false);
    expect(shouldUpdateStreamCap(prev, { width: 840, height: 750 })).toBe(true);
    expect(shouldUpdateStreamCap(null, prev)).toBe(true);
  });
});
