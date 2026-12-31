import { FileTooLargeError } from "@agent-board/app/domain/storeRead";
import { Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  boardKey,
  createBoardStore,
  listBoards,
  type ProjectFiles,
  STORE_POLL_MS,
} from "./boardAtoms";

const firstFiles = async (path: string) => (path.endsWith("/tickets.json") ? "[]" : null);

function setup(answer: (path: string) => Promise<string | null> = firstFiles) {
  vi.useFakeTimers();
  const reads: Array<string> = [];
  let fail = false;
  const files: ProjectFiles = {
    list: async () => null,
    read: async (_cwd, path) => {
      reads.push(path);
      if (fail) throw new Error("Connection lost.");
      return answer(path);
    },
  };
  const active = Atom.make(true);
  const key = boardKey("/repo", "board");
  const board = createBoardStore(Atom.make<ProjectFiles | null>(files), active);
  const store = board.files(key);
  const registry = AtomRegistry.make();
  const unmount = registry.mount(board.poll(key));
  return {
    reads,
    active,
    store,
    registry,
    unmount,
    failReads: () => {
      fail = true;
    },
    [Symbol.dispose]: () => {
      unmount();
      vi.useRealTimers();
    },
  };
}

it("lists a board with a bad optional field as openable, with a warning", async () => {
  const text = JSON.stringify({
    id: "b1",
    slug: "board",
    name: "Board",
    projectId: "p1",
    orchestratorThreadId: null,
    createdAt: "2026-12-01T00:00:00Z",
    archived: false,
    builderCap: 2,
    cloudBuilderCap: 200,
  });
  const listed = await listBoards(
    {
      list: async () => [{ path: ".agentboard/board", kind: "directory" }],
      read: async () => text,
    },
    "/repo",
  );
  expect(listed).toMatchObject([
    { ok: true, board: { cloudBuilderCap: 100 }, warnings: [{ field: "cloudBuilderCap" }] },
  ]);
});

describe("createBoardStore", () => {
  it("reads the tickets, decisions, For you and cloud run files each tick while the app is active", async () => {
    using board = setup();
    await vi.advanceTimersByTimeAsync(0);
    expect(board.reads).toEqual([
      ".agentboard/board/tickets.json",
      ".agentboard/board/decisions.tsv",
      ".agentboard/board/foryou.jsonl",
      ".agentboard/board/cloud-runs.json",
    ]);
    await vi.advanceTimersByTimeAsync(STORE_POLL_MS);
    expect(board.reads).toHaveLength(8);
  });

  it("reads nothing while the app is in the background", async () => {
    using board = setup();
    await vi.advanceTimersByTimeAsync(0);
    board.reads.length = 0;
    board.registry.set(board.active, false);
    await vi.advanceTimersByTimeAsync(STORE_POLL_MS * 20);
    expect(board.reads).toEqual([]);
  });

  it("keeps the last files when a read fails and after polling stops", async () => {
    using board = setup();
    await vi.advanceTimersByTimeAsync(0);
    const loaded = { tickets: "[]", decisions: null, forYou: null, cloudRuns: null, oversize: [] };
    expect(board.registry.get(board.store)).toEqual(loaded);
    board.failReads();
    await vi.advanceTimersByTimeAsync(STORE_POLL_MS);
    expect(board.reads).toHaveLength(8);
    expect(board.registry.get(board.store)).toEqual(loaded);
    board.unmount();
    expect(board.registry.get(board.store)).toEqual(loaded);
  });

  it("keeps updating the other files while decisions.tsv is past the read limit", async () => {
    let round = 1;
    using board = setup(async (path) => {
      if (path.endsWith("/decisions.tsv") && round > 1) {
        throw new FileTooLargeError("decisions.tsv", 1_100_000);
      }
      if (path.endsWith("/decisions.tsv")) return "time\tdecision\n";
      return path.endsWith("/cloud-runs.json") ? null : `round ${round}`;
    });
    await vi.advanceTimersByTimeAsync(0);
    round = 2;
    await vi.advanceTimersByTimeAsync(STORE_POLL_MS);
    expect(board.registry.get(board.store)).toEqual({
      tickets: "round 2",
      decisions: "time\tdecision\n",
      forYou: "round 2",
      cloudRuns: null,
      oversize: [{ name: "decisions.tsv", byteLength: 1_100_000 }],
    });
  });
});
