import { AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

const engine = await vi.hoisted(async () => {
  const { Atom } = await import("effect/reactivity");
  return {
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
  runAtomCommand: async () => ({ _tag: "Success", value: { exists: false, entries: [] } }),
}));
vi.mock("../state/projects", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    engineConnectionAtom: engine.connection,
    engineEnvironmentIdAtom: Atom.make("e1"),
    environmentProjects: { projectsAtom: engine.projects },
    projectEnvironment: {},
  };
});

import { projectBoardsAtom } from "./boards";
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
