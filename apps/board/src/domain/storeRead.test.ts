import { describe, expect, it } from "vite-plus/test";

import {
  createStoreReader,
  FileTooLargeError,
  fileText,
  nullIfTooLarge,
  oversizeNotice,
  settleStoreFiles,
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
  it("omits the file's own byte count so two sizes in the same band match, and says whether the board still shows a file past the cap", () => {
    expect(oversizeNotice({ name: "decisions.tsv", byteLength: 790_000 }, true)).toBe(
      "decisions.tsv is close to the engine's 1,048,576-byte read limit. Ask the orchestrator to compact the store.",
    );
    expect(oversizeNotice({ name: "decisions.tsv", byteLength: 850_000 }, true)).toBe(
      oversizeNotice({ name: "decisions.tsv", byteLength: 790_000 }, true),
    );
    expect(oversizeNotice({ name: "decisions.tsv", byteLength: 1_100_000 }, true)).toBe(
      "decisions.tsv is past the engine's 1,048,576-byte read limit. The board shows its last full read. Ask the orchestrator to compact the store.",
    );
    expect(oversizeNotice({ name: "decisions.tsv", byteLength: 1_200_000 }, true)).toBe(
      oversizeNotice({ name: "decisions.tsv", byteLength: 1_100_000 }, true),
    );
    expect(oversizeNotice({ name: "decisions.tsv", byteLength: 1_100_000 }, false)).toBe(
      "decisions.tsv is past the engine's 1,048,576-byte read limit. The board cannot show it until the orchestrator compacts the store.",
    );
    expect(oversizeNotice({ name: "decisions.tsv", byteLength: 1_200_000 }, false)).toBe(
      oversizeNotice({ name: "decisions.tsv", byteLength: 1_100_000 }, false),
    );
  });
});

describe("settleStoreFiles", () => {
  const names = { decisions: "decisions.tsv", tickets: "tickets.json" };
  const big = "x".repeat(800_000);
  const tooLarge = new FileTooLargeError("decisions.tsv", 1_100_000);

  it("warns past 768 KiB, keeps the last text of a file past the cap, and gives up when every read fails", async () => {
    const first = await settleStoreFiles(
      names,
      async (name) => (name === "decisions.tsv" ? big : "[]"),
      null,
    );
    expect(first?.files.oversize).toEqual([{ name: "decisions.tsv", byteLength: 800_000 }]);
    const again = await settleStoreFiles(
      names,
      async (name) => (name === "decisions.tsv" ? big : "[]"),
      first?.files ?? null,
    );
    expect(again?.files.oversize).toEqual([{ name: "decisions.tsv", byteLength: 800_000 }]);
    const cut = await settleStoreFiles(
      names,
      async (name) => {
        if (name === "decisions.tsv") throw tooLarge;
        return "[1]";
      },
      first?.files ?? null,
    );
    expect(cut?.files).toEqual({
      decisions: big,
      tickets: "[1]",
      oversize: [{ name: "decisions.tsv", byteLength: 1_100_000 }],
    });
    expect(cut?.fresh).toEqual(new Set(["tickets"]));
    const offline = await settleStoreFiles(
      names,
      async () => {
        throw new Error("Connection lost.");
      },
      cut?.files ?? null,
    );
    expect(offline).toBeNull();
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

it("skips a store file whose size has not moved, and reads one again after its read failed", async () => {
  const names = { tickets: "tickets.json", docs: "docs.json" };
  let failing = true;
  const reads: string[] = [];
  const read = createStoreReader(names, async (name) => {
    reads.push(name);
    if (name === "docs.json" && failing) throw new Error("socket closed");
    return "[]";
  });
  const sizes = new Map([
    ["tickets.json", 2],
    ["docs.json", 2],
  ]);
  const plan = { always: [], fullMs: 30_000, now: 0 };
  const round = async (last: Parameters<typeof read>[0], at = 0) => {
    reads.length = 0;
    const settled = await read(last, sizes, { ...plan, now: at });
    return settled?.files ?? null;
  };
  const first = await round(null);
  failing = false;
  const second = await round(first);
  expect(reads).toEqual(["docs.json"]);
  expect(second).toMatchObject({ tickets: "[]", docs: "[]" });
  await round(second);
  expect(reads).toEqual([]);
  sizes.set("tickets.json", 3);
  await round(second);
  expect(reads).toEqual(["tickets.json"]);
  await round(second, 30_000);
  expect(reads).toEqual(["tickets.json", "docs.json"]);
});
