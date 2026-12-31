import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

const engine = await vi.hoisted(async () => {
  const saved = { text: "" };
  Object.assign(globalThis, {
    localStorage: { getItem: () => saved.text, setItem: () => undefined },
  });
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
    saved,
    catalog: Atom.make({ entries: new Map() }),
    nothing: Atom.make(null),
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
  environmentCatalog: { catalogValueAtom: engine.catalog },
  engineEnvironmentIdAtom: engine.nothing,
  environmentSnapshotAtom: () => engine.nothing,
}));

import { type Board, serializeBoard } from "../domain/board";
import { EMPTY_LOCAL_STATE } from "../store/localState";
import { projectBoardsAtom, saveBoardChange } from "./boards";
import { saveEveryBoard, writeBoardRegistry } from "./roleTargets";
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
const pathOf = (folder: string) => `.agentboard/${folder}/board.json`;

/** A connected engine that holds `boards`. A read or a write in `held` answers once its promise settles. */
async function savedBoards(boards: ReadonlyArray<Board> = [BOARD]) {
  const store = new Map(boards.map((board) => [pathOf(board.slug), serializeBoard(board)]));
  const held: Array<{ kind: "read" | "write"; until: Promise<unknown> }> = [];
  const wait = (kind: "read" | "write") => {
    const at = held.findIndex((entry) => entry.kind === kind);
    return at === -1 ? undefined : held.splice(at, 1)[0]?.until;
  };
  engine.answer = async ({ directoryPath, relativePath = "", contents }) => {
    if (directoryPath !== undefined) {
      const folders = directoryPath === ".agentboard" ? boards.map((board) => board.slug) : [];
      return {
        entries: folders.map((slug) => ({ path: `.agentboard/${slug}`, kind: "directory" })),
      };
    }
    const isBoard = relativePath.endsWith("/board.json");
    if (contents === undefined) {
      const text = store.get(relativePath);
      if (isBoard) await wait("read");
      return {
        exists: text !== undefined,
        truncated: false,
        byteLength: text?.length ?? 0,
        contents: text ?? "",
      };
    }
    if (isBoard) await wait("write");
    store.set(relativePath, contents);
    return {};
  };
  const registry = AtomRegistry.make();
  registry.set(engine.projects, [PROJECT]);
  registry.set(engine.connection, { state: { phase: "connected" } });
  registry.mount(projectBoardsAtom("p1"));
  const shown = (folder = "dev") => {
    const listing = registry.get(projectBoardsAtom("p1"));
    const listed =
      listing.status === "ready"
        ? listing.boards.find((entry) => entry.folder === folder)
        : undefined;
    return listed?.ok === true ? listed.board : null;
  };
  await vi.waitFor(() => expect(shown(boards[0]?.slug)).not.toBeNull());
  return { registry, held, shown, store };
}
const project = { ...PROJECT, id: ProjectId.make("p1"), environmentId: EnvironmentId.make("e1") };

it("shows a change at once, and a failed save takes back only that change", async () => {
  const { registry, held, shown } = await savedBoards();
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
  const { registry, held, shown } = await savedBoards();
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
  const { registry, shown, store } = await savedBoards();
  // A damaged ledger loads with a warning, which makes the write skip.
  store.set(pathOf("dev"), JSON.stringify({ ...BOARD, builderCap: 3, roleRequests: "gone" }));
  // Picks the board has no copy of yet are what the app writes to it unasked.
  engine.saved.text = JSON.stringify({
    ...EMPTY_LOCAL_STATE,
    roleDefaults: { reviewer: { model: "m" } },
  });
  onTestFinished(() => {
    engine.saved.text = "";
  });
  await writeBoardRegistry(registry, project, "dev");
  await vi.waitFor(() => expect(shown()?.builderCap).toBe(3));
  expect(shown()?.roleDefaults).toBeUndefined();
});

it("saves an all-boards change on archived boards too, and rewrites only a live board's registry", async () => {
  const { registry, shown, store } = await savedBoards([
    BOARD,
    { ...BOARD, id: "b2", slug: "old", name: "Old", archived: true },
  ]);
  const saving = saveEveryBoard(registry, (board) => ({ ...board, autoRoutingDefault: false }));
  expect([shown("dev")?.autoRoutingDefault, shown("old")?.autoRoutingDefault]).toEqual([
    false,
    false,
  ]);
  expect(await saving).toBeNull();
  expect(store.get(pathOf("dev"))).toContain('"autoRoutingDefault": false');
  expect(store.get(pathOf("old"))).toContain('"autoRoutingDefault": false');
  expect([...store.keys()].filter((path) => path.endsWith("/roles/registry.md"))).toEqual([
    ".agentboard/dev/roles/registry.md",
  ]);
});

it.each([
  { build: "a dev build", dev: true },
  { build: "the installed app", dev: false },
])("lists a board in $build, and writes its missing files only when installed", async ({ dev }) => {
  vi.stubEnv("DEV", dev);
  onTestFinished(() => void vi.unstubAllEnvs());
  const seeded = { ...BOARD, slug: dev ? "seed-dev" : "seed-app" };
  const { store, shown } = await savedBoards([seeded]);
  expect(shown(seeded.slug)).not.toBeNull();
  if (dev) expect([...store.keys()]).toEqual([pathOf(seeded.slug)]);
  else {
    await vi.waitFor(() =>
      expect(store.has(`.agentboard/${seeded.slug}/roles/.app-written.json`)).toBe(true),
    );
  }
});
