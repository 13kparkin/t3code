import { DEFAULT_CLOUD_BUILDER_CAP } from "@agent-board/app/domain/board";
import { expect, it } from "vite-plus/test";

import { NEEDS_CLAUDE, notClaude, updateBuilders } from "./builders";

const BOARD = {
  id: "b1",
  slug: "main",
  name: "Main",
  projectId: "p1",
  orchestratorThreadId: "thread-1",
  createdAt: "2026-12-01T00:00:00Z",
  archived: false,
  builderCap: 2,
  cardStates: { "T-1": "archived" },
  roleTargets: { builder: { instanceId: "claudeAgent", model: "opus" } },
  freeAgents: [{ threadId: "free-1", x: 10, y: 20 }],
  calls: [],
};

function setup(text: string | null = JSON.stringify(BOARD)) {
  const writes: string[] = [];
  const io = {
    read: async () => text,
    write: async (contents: string) => {
      writes.push(contents);
    },
  };
  return { io, writes };
}

it("saves Prefer cloud and leaves every other board.json field as it was", async () => {
  const { io, writes } = setup();
  expect(await updateBuilders(io, () => ({ preferCloud: true }))).toBeNull();
  expect(writes).toHaveLength(1);
  expect(JSON.parse(writes[0] ?? "")).toEqual({ ...BOARD, preferCloud: true });
});

it("computes each cap from the board as just read, so a stale screen cannot undo a save", async () => {
  const { io, writes } = setup(JSON.stringify({ ...BOARD, builderCap: 4, cloudBuilderCap: 7 }));
  await updateBuilders(io, (board) => ({
    builderCap: board.builderCap + 1,
    cloudBuilderCap: (board.cloudBuilderCap ?? 0) - 1,
  }));
  expect(JSON.parse(writes[0] ?? "")).toMatchObject({ builderCap: 5, cloudBuilderCap: 6 });
});

it("starts a missing cloud cap at the desktop's default", async () => {
  const { io, writes } = setup();
  await updateBuilders(io, (board) => ({
    cloudBuilderCap: (board.cloudBuilderCap ?? DEFAULT_CLOUD_BUILDER_CAP) + 1,
  }));
  expect(JSON.parse(writes[0] ?? "")).toMatchObject({ cloudBuilderCap: 6 });
});

it.each([
  [{ builderCap: 0 }, "from 1 to 16"],
  [{ builderCap: 17 }, "from 1 to 16"],
  [{ cloudBuilderCap: 0 }, "from 1 to 20"],
  [{ cloudBuilderCap: 21 }, "from 1 to 20"],
])("refuses %j with the desktop's range and writes nothing", async (fields, range) => {
  const { io, writes } = setup();
  expect(await updateBuilders(io, () => fields)).toContain(range);
  expect(writes).toEqual([]);
});

it("returns the parse failure and writes nothing when board.json is invalid or missing", async () => {
  const invalid = setup("{ not json");
  expect(await updateBuilders(invalid.io, () => ({ preferCloud: true }))).toContain("board.json");
  const missing = setup(null);
  expect(await updateBuilders(missing.io, () => ({ preferCloud: true }))).toContain("board.json");
  expect([...invalid.writes, ...missing.writes]).toEqual([]);
});

it("returns a failed read or write as text instead of throwing", async () => {
  const read = await updateBuilders(
    {
      read: async () => {
        throw new Error("Connection lost.");
      },
      write: async () => undefined,
    },
    () => ({ preferCloud: true }),
  );
  expect(read).toBe("Connection lost.");
  const write = await updateBuilders(
    {
      read: async () => JSON.stringify(BOARD),
      write: async () => {
        throw new Error("Disk full.");
      },
    },
    () => ({ preferCloud: true }),
  );
  expect(write).toBe("Disk full.");
});

it("calls an orchestrator not Claude only when its driver is known and is not Claude", () => {
  expect(NEEDS_CLAUDE).toBe("Needs a Claude orchestrator");
  expect(notClaude("codex")).toBe(true);
  expect(notClaude("claudeAgent")).toBe(false);
  expect(notClaude(null)).toBe(false);
});
