import { DEFAULT_CLOUD_BUILDER_CAP } from "@agent-board/app/domain/board";
import {
  cannotOrchestrateCloud,
  NEEDS_CLOUD_ORCHESTRATOR,
} from "@agent-board/app/domain/roleRegistry";
import { expect, it } from "vite-plus/test";

import { updateBuilders } from "./builders";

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

const REGISTRY = [
  "| Role | Use for | `role` | `isolation` | `target` | Read-only | Runs |",
  "| --- | --- | --- | --- | --- | --- | --- |",
  '| `task` | Do work. | `worker` | `worktree` | `{"providerInstanceId":"board-agents-claudeAgent","model":"opus"}` | no | `local` |',
  '| `call-notes` | Notes. | `worker` | `none` | `{"providerInstanceId":"board-agents-claudeAgent"}` | yes | `local` |',
  '| `scout` | Scout. | `research` | `shared` | `{"providerInstanceId":"antigravity","model":"gemini-4-neon"}` | yes | `local` |',
  '| `reviewer` | Review. | `worker` | `none` | `{"providerInstanceId":"codex","model":"gpt"}` | yes | `local` |',
].join("\n");
const DRIVERS = { claudeAgent: "claudeAgent", antigravity: "antigravity", codex: "codex" };
const runsOf = (text: string) =>
  text
    .split("\n")
    .filter((line) => line.startsWith("| `") && !line.startsWith("| `role`"))
    .map((line) => line.slice(line.lastIndexOf("| `") + 3, -3));

function setup(
  text: string | null = JSON.stringify(BOARD),
  {
    registry = REGISTRY,
    drivers = DRIVERS,
    told = null,
  }: {
    registry?: string | null;
    drivers?: Record<string, string> | null;
    told?: string | null;
  } = {},
) {
  const writes: string[] = [];
  const registryWrites: string[] = [];
  const sent: Array<[string, string]> = [];
  const io = {
    read: async () => text,
    write: async (contents: string) => {
      writes.push(contents);
    },
    readRegistry: async () => registry,
    writeRegistry: async (contents: string) => {
      registryWrites.push(contents);
    },
    drivers,
    tell: async (threadId: string, message: string) => {
      sent.push([threadId, message]);
      return told;
    },
  };
  return { io, writes, registryWrites, sent };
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
  [{ cloudBuilderCap: 0 }, "from 1 to 100"],
  [{ cloudBuilderCap: 101 }, "from 1 to 100"],
])("refuses %j with the desktop's range and writes nothing", async (fields, range) => {
  const { io, writes } = setup();
  expect(await updateBuilders(io, () => fields)).toContain(range);
  expect(writes).toEqual([]);
});

it("saves over an invalid optional field, which a recovered board drops", async () => {
  const { io, writes } = setup(JSON.stringify({ ...BOARD, cloudBuilderCap: 200 }));
  expect(await updateBuilders(io, () => ({ preferCloud: false }))).toBeNull();
  expect(JSON.parse(writes[0] ?? "")).toEqual({
    ...BOARD,
    cloudBuilderCap: 100,
    preferCloud: false,
  });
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
      ...setup().io,
      read: async () => {
        throw new Error("Connection lost.");
      },
    },
    () => ({ preferCloud: true }),
  );
  expect(read).toBe("Connection lost.");
  const write = await updateBuilders(
    {
      ...setup().io,
      write: async () => {
        throw new Error("Disk full.");
      },
    },
    () => ({ preferCloud: true }),
  );
  expect(write).toBe("Disk full.");
});

it("a Prefer cloud flip sets each row's Runs from its driver, and a cap leaves the registry alone", async () => {
  const on = setup();
  await updateBuilders(on.io, () => ({ preferCloud: true }));
  expect(runsOf(on.registryWrites[0] ?? "")).toEqual(["cloud", "local", "cloud", "local"]);
  const off = setup(undefined, { registry: on.registryWrites[0] ?? "" });
  await updateBuilders(off.io, () => ({ preferCloud: false }));
  expect(off.registryWrites[0]).toBe(REGISTRY);
  const cap = setup();
  await updateBuilders(cap.io, (board) => ({ builderCap: board.builderCap + 1 }));
  expect(cap.registryWrites).toEqual([]);
});

it("saves nothing when the switch flips before the engine's providers load", async () => {
  const { io, writes, registryWrites, sent } = setup(undefined, { drivers: null });
  expect(await updateBuilders(io, () => ({ preferCloud: true }))).toContain("providers");
  expect([...writes, ...registryWrites, ...sent]).toEqual([]);
});

it("skips the registry when the board has none yet", async () => {
  const { io, writes, registryWrites } = setup(undefined, { registry: null });
  expect(await updateBuilders(io, () => ({ preferCloud: true }))).toBeNull();
  expect([writes.length, registryWrites.length]).toEqual([1, 0]);
});

it("tells the orchestrator the saved board, and nobody when the board has none", async () => {
  const told = setup();
  await updateBuilders(told.io, () => ({ preferCloud: true, builderCap: 3 }));
  expect(told.sent).toEqual([["thread-1", "Builders: prefer cloud on, cloud 5, local 3."]]);
  const none = setup(JSON.stringify({ ...BOARD, orchestratorThreadId: null }));
  expect(await updateBuilders(none.io, () => ({ preferCloud: true }))).toBeNull();
  expect(none.sent).toEqual([]);
});

it.each([
  ["returns", async () => "Offline."],
  [
    "throws",
    async () => {
      throw new Error("Offline.");
    },
  ],
])("keeps the save and names the failure when telling the orchestrator %s", async (_how, tell) => {
  const { io, writes } = setup();
  expect(await updateBuilders({ ...io, tell }, () => ({ builderCap: 3 }))).toBe(
    "Saved, but the orchestrator was not told: Offline.",
  );
  expect(writes).toHaveLength(1);
});

it("allows Claude and Antigravity orchestrators and blocks other known drivers", () => {
  expect(NEEDS_CLOUD_ORCHESTRATOR).toBe("Needs a Claude or Antigravity orchestrator");
  expect(cannotOrchestrateCloud("codex")).toBe(true);
  expect(cannotOrchestrateCloud("claudeAgent")).toBe(false);
  expect(cannotOrchestrateCloud("antigravity")).toBe(false);
  expect(cannotOrchestrateCloud(null)).toBe(false);
});

it("turning supervisors on from phone writes supervisor files and rewrites registry before messaging the orchestrator with the rules path", async () => {
  const order: string[] = [];
  const base = setup();
  const failure = await updateBuilders(
    {
      ...base.io,
      boardDir: "/work/.agentboard/main",
      syncSupervisorFiles: async () => {
        order.push("sync-files");
      },
      rewriteRegistry: async (saved) => {
        order.push(`rewrite-registry:${String(saved.supervisors)}`);
      },
      tell: async (threadId, message) => {
        order.push(`tell:${threadId}`);
        return base.io.tell(threadId, message);
      },
    },
    () => ({ supervisors: true }),
  );
  expect(failure).toBeNull();
  expect(order).toEqual(["sync-files", "rewrite-registry:true", "tell:thread-1"]);
  expect(base.sent).toEqual([
    [
      "thread-1",
      "Builders: prefer cloud off, cloud 5, local 2, supervisors on. Read /work/.agentboard/main/bin/supervisor-rules.md before you start work.",
    ],
  ]);
});
