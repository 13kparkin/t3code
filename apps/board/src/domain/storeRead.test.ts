import { describe, expect, it } from "vite-plus/test";

import {
  FileTooLargeError,
  fileText,
  nullIfTooLarge,
  oversizeNotice,
  settleStoreFile,
} from "./storeRead";

const read = { truncated: false, byteLength: 3, contents: "abc" };

describe("fileText", () => {
  it("returns null for a missing file, the text for a whole read, and throws for a cut one", () => {
    expect(fileText("tickets.json", { ...read, exists: false })).toBeNull();
    expect(fileText("tickets.json", read)).toBe("abc");
    expect(() =>
      fileText("decisions.tsv", { ...read, truncated: true, byteLength: 1_100_000 }),
    ).toThrow(expect.objectContaining({ path: "decisions.tsv", byteLength: 1_100_000 }));
    expect(() => fileText("decisions.tsv", { ...read, truncated: true })).toThrow(
      FileTooLargeError,
    );
  });
});

describe("oversizeNotice", () => {
  it("warns under the cap and says whether the board still shows a file past it", () => {
    expect(oversizeNotice({ name: "decisions.tsv", byteLength: 790_000 }, true)).toBe(
      "decisions.tsv is 790,000 bytes of the engine's 1,048,576-byte read limit. Ask the orchestrator to compact the store.",
    );
    expect(oversizeNotice({ name: "decisions.tsv", byteLength: 1_100_000 }, true)).toBe(
      "decisions.tsv is 1,100,000 bytes, past the engine's 1,048,576-byte read limit. The board shows its last full read. Ask the orchestrator to compact the store.",
    );
    expect(oversizeNotice({ name: "decisions.tsv", byteLength: 1_100_000 }, false)).toBe(
      "decisions.tsv is 1,100,000 bytes, past the engine's 1,048,576-byte read limit. The board cannot show it until the orchestrator compacts the store.",
    );
  });
});

describe("settleStoreFile", () => {
  it("flags a whole read past the warning line and keeps the flag while the text is unchanged", () => {
    const text = "x".repeat(800_000);
    const first = settleStoreFile("decisions.tsv", { status: "fulfilled", value: text }, null, []);
    expect(first.oversize).toEqual({ name: "decisions.tsv", byteLength: 800_000 });
    const again = settleStoreFile("decisions.tsv", { status: "fulfilled", value: text }, text, [
      { name: "decisions.tsv", byteLength: 800_000 },
    ]);
    expect(again.oversize).toEqual({ name: "decisions.tsv", byteLength: 800_000 });
    const shrunk = settleStoreFile("decisions.tsv", { status: "fulfilled", value: "x" }, text, [
      { name: "decisions.tsv", byteLength: 800_000 },
    ]);
    expect(shrunk.oversize).toBeNull();
  });
});

describe("nullIfTooLarge", () => {
  it("reads a file past the cap as missing and passes every other failure on", async () => {
    await expect(
      nullIfTooLarge(Promise.reject(new FileTooLargeError("tickets.json", 1_100_000))),
    ).resolves.toBeNull();
    await expect(nullIfTooLarge(Promise.reject(new Error("Connection lost.")))).rejects.toThrow(
      "Connection lost.",
    );
  });
});
