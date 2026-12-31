import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

const engine = await vi.hoisted(async () => {
  Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => undefined } });
  const { Atom } = await import("effect/reactivity");
  type Input = {
    readonly relativePath?: string;
    readonly directoryPath?: string;
    readonly contents?: string;
  };
  const answer: (input: Input) => Promise<object> = async () => ({ exists: false, entries: [] });
  return {
    answer,
    connection: Atom.make({ state: { phase: "connecting" } }),
    projects: Atom.make<
      ReadonlyArray<{ id: string; environmentId: string; workspaceRoot: string }>
    >([]),
  };
});

vi.mock("../connection/runtime", async () => {
  const { Atom } = await import("effect/reactivity");
  const Layer = await import("effect/Layer");
  return { connectionAtomRuntime: Atom.runtime(Layer.empty) };
});
vi.mock("@t3tools/client-runtime/state/runtime", async (original) => ({
  ...(await original<object>()),
  runAtomCommand: (
    ...[, , { input }]: [object, object, { input: Parameters<typeof engine.answer>[0] }]
  ) =>
    engine.answer(input).then(
      (value) => ({ _tag: "Success", value }),
      (cause) => AsyncResult.failure(Cause.fail(cause)),
    ),
}));
vi.mock("../state/projects", () => ({
  engineConnectionAtom: engine.connection,
  environmentProjects: { projectsAtom: engine.projects },
  projectEnvironment: {},
}));

import { type Board, serializeBoard } from "../domain/board";
import { updateBoard } from "../store/boardFiles";
import { unattended } from "../store/unattended";
import { boardEngine, projectBoardsAtom, reloadBoard, saveBoardChange } from "./boards";
import { boardArtifactsAtom, boardArtifactsKey } from "./artifacts";
import { boardStoreAtom } from "./orchestrator";

const PROJECT = { id: "p1", environmentId: "e1", workspaceRoot: "/home/user/openshorts" };

const SITES = [
  {
    site: "projectBoardsAtom",
    mount: (registry: AtomRegistry.AtomRegistry) => registry.mount(projectBoardsAtom("p1")),
    loaded: (registry: AtomRegistry.AtomRegistry) =>
      registry.get(projectBoardsAtom("p1")).status === "ready",
  },
  {
    site: "boardArtifactsAtom",
    mount: (registry: AtomRegistry.AtomRegistry) =>
      registry.mount(boardArtifactsAtom(boardArtifactsKey("p1", "dev"))),
    loaded: (registry: AtomRegistry.AtomRegistry) =>
      registry.get(boardArtifactsAtom(boardArtifactsKey("p1", "dev"))) !== null,
  },
  {
    site: "boardStoreAtom",
    mount: (registry: AtomRegistry.AtomRegistry) => registry.mount(boardStoreAtom("p1/dev")),
    loaded: (registry: AtomRegistry.AtomRegistry) =>
      registry.get(boardStoreAtom("p1/dev")) !== null,
  },
];

// The saved last-opened board mounts these atoms at launch, before the shell snapshot lands.
it.each(
  SITES.flatMap((site) => [
    { ...site, order: "the project list lands first", projectsFirst: true },
    { ...site, order: "the engine connects first", projectsFirst: false },
  ]),
)("$site loads when $order", async ({ mount, loaded, projectsFirst }) => {
  const registry = AtomRegistry.make();
  const unmount = mount(registry);
  const connect = () => registry.set(engine.connection, { state: { phase: "connected" } });
  const publish = () => registry.set(engine.projects, [PROJECT]);
  if (projectsFirst) {
    publish();
    connect();
  } else {
    connect();
    publish();
  }
  await vi.waitFor(() => expect(loaded(registry)).toBe(true));
  unmount();
});

const BOARD: Board = {
  id: "b1",
  slug: "dev",
  name: "Dev",
  projectId: "p1",
  orchestratorThreadId: null,
  createdAt: "2026-12-30T00:00:00.000Z",
  archived: false,
  builderCap: 2,
};
const BOARD_PATH = ".agentboard/dev/board.json";

/** One saved board on a connected engine. A path in `held` answers once its promise settles. */
async function savedBoard() {
  let text = serializeBoard(BOARD);
  const held: Array<{ kind: "read" | "write"; until: Promise<unknown> }> = [];
  const wait = (kind: "read" | "write") => {
    const at = held.findIndex((entry) => entry.kind === kind);
    return at === -1 ? undefined : held.splice(at, 1)[0]?.until;
  };
  engine.answer = async ({ directoryPath, relativePath, contents }) => {
    if (directoryPath !== undefined) {
      const entries =
        directoryPath === ".agentboard" ? [{ path: ".agentboard/dev", kind: "directory" }] : [];
      return { entries };
    }
    if (relativePath !== BOARD_PATH) return { exists: false, truncated: false, contents: "" };
    if (contents === undefined) {
      const read = { exists: true, truncated: false, byteLength: text.length, contents: text };
      await wait("read");
      return read;
    }
    await wait("write");
    text = contents;
    return {};
  };
  const registry = AtomRegistry.make();
  registry.set(engine.projects, [PROJECT]);
  registry.set(engine.connection, { state: { phase: "connected" } });
  registry.mount(projectBoardsAtom("p1"));
  const shown = () => {
    const boards = registry.get(projectBoardsAtom("p1"));
    const listed = boards.status === "ready" ? boards.boards[0] : undefined;
    return listed?.ok === true ? listed.board : null;
  };
  await vi.waitFor(() => expect(shown()).not.toBeNull());
  return { registry, held, shown, setFile: (next: string) => (text = next) };
}
const project = { ...PROJECT, id: ProjectId.make("p1"), environmentId: EnvironmentId.make("e1") };

it("shows a change at once, and a failed save takes back only that change", async () => {
  const { registry, held, shown } = await savedBoard();
  const failed = Promise.withResolvers<never>();
  held.push({ kind: "write", until: failed.promise });
  const cap = saveBoardChange(registry, project, "dev", (board) => ({ ...board, builderCap: 5 }));
  const cloud = saveBoardChange(registry, project, "dev", (board) => ({
    ...board,
    preferCloud: true,
  }));
  expect(shown()).toMatchObject({ builderCap: 5, preferCloud: true });
  failed.reject(new Error("disk full"));
  await expect(cap).rejects.toThrow("disk full");
  expect(shown()).toMatchObject({ builderCap: 2, preferCloud: true });
  await cloud;
  expect(shown()).toMatchObject({ builderCap: 2, preferCloud: true });
});

it("keeps a saved board when a list that began before the save ends after it", async () => {
  const { registry, held, shown } = await savedBoard();
  const slow = Promise.withResolvers<void>();
  held.push({ kind: "read", until: slow.promise });
  registry.refresh(projectBoardsAtom("p1"));
  await vi.waitFor(() => expect(held).toEqual([]));
  await saveBoardChange(registry, project, "dev", (board) => ({ ...board, builderCap: 5 }));
  const saved = registry.get(projectBoardsAtom("p1"));
  slow.resolve();
  await vi.waitFor(() => expect(registry.get(projectBoardsAtom("p1"))).not.toBe(saved));
  expect(shown()?.builderCap).toBe(5);
});

it("shows what the file holds after a write the user did not ask for was skipped", async () => {
  const { registry, shown, setFile } = await savedBoard();
  // A damaged ledger loads with a warning, which makes the write skip.
  setFile(JSON.stringify({ ...BOARD, builderCap: 3, roleRequests: "gone" }));
  const written = await updateBoard(
    unattended(boardEngine(registry, project.environmentId).files),
    PROJECT.workspaceRoot,
    "dev",
    { builderCap: 9 },
  );
  expect(written.builderCap).toBe(9);
  await reloadBoard(registry, project, "dev");
  expect(shown()?.builderCap).toBe(3);
});
