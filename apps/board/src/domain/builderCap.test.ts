import { describe, expect, it } from "vite-plus/test";

import {
  MAX_BUILDER_CAP,
  MAX_CLOUD_BUILDER_CAP,
  parseBuilderCap,
  suggestedBuilders,
} from "./builderCap";

const GIB = 1024 ** 3;

describe("parseBuilderCap", () => {
  it.each([
    ["1", MAX_BUILDER_CAP, 1],
    [" 16 ", MAX_BUILDER_CAP, 16],
    ["0", MAX_BUILDER_CAP, null],
    ["17", MAX_BUILDER_CAP, null],
    ["17", MAX_CLOUD_BUILDER_CAP, 17],
    ["24", MAX_CLOUD_BUILDER_CAP, 24],
    ["100", MAX_CLOUD_BUILDER_CAP, 100],
    ["101", MAX_CLOUD_BUILDER_CAP, null],
    ["2.5", MAX_BUILDER_CAP, null],
    ["-1", MAX_BUILDER_CAP, null],
    ["", MAX_BUILDER_CAP, null],
    ["abc", MAX_BUILDER_CAP, null],
  ])("%j with max %j gives %j", (text, max, cap) => {
    expect(parseBuilderCap(text, max)).toBe(cap);
  });
});

describe("suggestedBuilders", () => {
  it.each([
    [{ availableMemoryBytes: 20 * GIB, cpuCount: 16 }, 5],
    [{ availableMemoryBytes: 64 * GIB, cpuCount: 4 }, 3],
    [{ availableMemoryBytes: 1 * GIB, cpuCount: 8 }, 1],
    [{ availableMemoryBytes: 512 * GIB, cpuCount: 128 }, 16],
    [{ availableMemoryBytes: 64 * GIB, cpuCount: 1 }, 1],
  ])("%j gives %j", (host, suggested) => {
    expect(suggestedBuilders(host)).toBe(suggested);
  });
});
