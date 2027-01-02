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

function setup(
  answer: (path: string) => Promise<string | null> = firstFiles,
  onBoardChange?: (registry: AtomRegistry.AtomRegistry, key: string) => void,
) {
  vi.useFakeTimers();
  const reads: Array<string> = [];
  let fail = false;
  const sizes = new Map<string, number>();
  const files: ProjectFiles = {
    sizes: async (paths) => paths.map((path) => sizes.get(path) ?? null),
    list: async () => null,
    read: async (_cwd, path) => {
      reads.push(path);
      if (fail) throw new Error("Connection lost.");
      return answer(path);
    },
  };
  const active = Atom.make(true);
  const key = boardKey("/repo", "board");
  const board = createBoardStore(Atom.make<ProjectFiles | null>(files), active, onBoardChange);
  const store = board.files(key);
  const registry = AtomRegistry.make();
  const unmount = registry.mount(board.poll(key));
  return {
    reads,
    sizes,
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
  const [listed] = await listBoards(
    {
      list: async () => [{ path: ".agentboard/board", kind: "directory" }],
      read: async () => text,
    },
    ["/repo"],
  );
  expect(listed).toMatchObject([
    { ok: true, board: { cloudBuilderCap: 100 }, warnings: [{ field: "cloudBuilderCap" }] },
  ]);
});

it("lists projects and boards in order when the engine answers out of order, and names a project that failed", async () => {
  const board = (name: string) =>
    JSON.stringify({
      id: name,
      slug: name,
      name,
      projectId: "p1",
      orchestratorThreadId: null,
      createdAt: "2026-12-01T00:00:00Z",
      archived: false,
      builderCap: 2,
    });
  const first = Promise.withResolvers<void>();
  const listing = listBoards(
    {
      list: async (cwd) => {
        if (cwd === "/down") throw new Error("offline");
        return ["b", "a"].map((folder) => ({ path: `.agentboard/${folder}`, kind: "directory" }));
      },
      read: async (cwd, path) => {
        if (cwd === "/one" && path.includes("/b/")) await first.promise;
        else if (cwd === "/two") first.resolve();
        return board(`${cwd}${path.split("/")[1]}`);
      },
    },
    ["/one", "/down", "/two"],
  );
  expect(
    (await listing).map((listed) =>
      listed instanceof Error
        ? listed.message
        : listed.map((entry) => entry.ok && entry.board.name),
    ),
  ).toEqual([["/onea", "/oneb"], "offline", ["/twoa", "/twob"]]);
});

describe("createBoardStore", () => {
  it("reads every file at first, then each tick the tickets, the cloud runs and a file whose size changed", async () => {
    using board = setup();
    await vi.advanceTimersByTimeAsync(0);
    expect(board.reads).toEqual([
      ".agentboard/board/tickets.json",
      ".agentboard/board/decisions.tsv",
      ".agentboard/board/foryou.jsonl",
      ".agentboard/board/cloud-runs.json",
      ".agentboard/board/additions.json",
    ]);
    // The first tick has sizes to compare with later ones, so it reads everything once more.
    await vi.advanceTimersByTimeAsync(STORE_POLL_MS);
    board.reads.length = 0;
    board.sizes.set("/repo/.agentboard/board/foryou.jsonl", 10);
    await vi.advanceTimersByTimeAsync(STORE_POLL_MS);
    expect(board.reads).toEqual([
      ".agentboard/board/tickets.json",
      ".agentboard/board/foryou.jsonl",
      ".agentboard/board/cloud-runs.json",
      ".agentboard/board/additions.json",
    ]);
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
    const loaded = {
      tickets: "[]",
      decisions: null,
      forYou: null,
      cloudRuns: null,
      additions: null,
      oversize: [],
    };
    expect(board.registry.get(board.store)).toEqual(loaded);
    board.failReads();
    await vi.advanceTimersByTimeAsync(STORE_POLL_MS);
    expect(board.reads).toHaveLength(10);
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
      return path.endsWith("/cloud-runs.json") || path.endsWith("/additions.json")
        ? null
        : `round ${round}`;
    });
    await vi.advanceTimersByTimeAsync(0);
    round = 2;
    await vi.advanceTimersByTimeAsync(STORE_POLL_MS);
    expect(board.registry.get(board.store)).toEqual({
      tickets: "round 2",
      decisions: "time\tdecision\n",
      forYou: "round 2",
      cloudRuns: null,
      additions: null,
      oversize: [{ name: "decisions.tsv", byteLength: 1_100_000 }],
    });
  });

  it("notifies when board.json changes size so desktop stop state syncs to the phone", async () => {
    const changed: string[] = [];
    using board = setup(firstFiles, (_registry, key) => changed.push(key));
    board.sizes.set("/repo/.agentboard/board/board.json", 120);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(STORE_POLL_MS);
    expect(changed).toEqual([]);
    board.sizes.set("/repo/.agentboard/board/board.json", 160);
    await vi.advanceTimersByTimeAsync(STORE_POLL_MS);
    expect(changed).toEqual(["/repo/.agentboard/board"]);
  });
});
