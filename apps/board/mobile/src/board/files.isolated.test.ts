import { AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { type BoardList, boardListAtom, chooseBoard, shownBoardAtom } from "./files";

vi.mock("react-native", () => ({ AppState: {} }));
vi.mock("@react-navigation/native", () => ({}));
vi.mock("../connection/engine", async () => {
  const { Atom } = await import("effect/reactivity");
  const board = (name: string, archived = false) =>
    JSON.stringify({
      id: name,
      slug: name,
      name,
      projectId: "project",
      orchestratorThreadId: null,
      createdAt: "2026-12-01T00:00:00Z",
      archived,
      builderCap: 2,
    });
  const files = new Map([
    ["/app/.agentboard/alpha/board.json", board("alpha")],
    ["/app/.agentboard/beta/board.json", board("beta")],
    ["/app/.agentboard/old/board.json", board("old", true)],
    ["/gone/.agentboard/hidden/board.json", board("hidden")],
  ]);
  const project = (workspaceRoot: string, archivedAt: string | null) => ({
    project: { title: workspaceRoot, workspaceRoot, archivedAt },
    error: null,
  });
  return {
    boardProjectsAtom: Atom.make([project("/app", null), project("/gone", "2026-12-02T00:00:00Z")]),
    engineStatusAtom: Atom.make({ kind: "connected", environmentId: "env" }),
    engineFiles: () => ({
      list: async (cwd: string) =>
        [...files.keys()]
          .filter((path) => path.startsWith(`${cwd}/`))
          .map((path) => ({ path: path.slice(0, path.lastIndexOf("/")), kind: "directory" })),
      read: async (cwd: string, path: string) => files.get(`${cwd}/${path}`) ?? null,
    }),
  };
});

function loadBoards(registry: AtomRegistry.AtomRegistry) {
  return new Promise<BoardList>((resolve) => {
    registry.subscribe(
      boardListAtom,
      (list) => {
        if (list !== null && !(list instanceof Error)) resolve(list);
      },
      { immediate: true },
    );
  });
}

it("lists no archived board and no board of an archived project", async () => {
  const { boards } = await loadBoards(AtomRegistry.make());
  expect(boards.map((choice) => choice.listed.folder)).toEqual(["alpha", "beta"]);
});

it("choosing a board makes it the one For you, Running and Chat show, then opens Running", async () => {
  const registry = AtomRegistry.make();
  const { boards } = await loadBoards(registry);
  registry.mount(shownBoardAtom);
  expect(registry.get(shownBoardAtom)?.listed.folder).toBe("alpha");
  const opened: Array<ReadonlyArray<string | undefined>> = [];
  chooseBoard(
    registry,
    { navigate: (tab) => opened.push([tab, registry.get(shownBoardAtom)?.listed.folder]) },
    boards[1]!.key,
  );
  expect(opened).toEqual([["Running", "beta"]]);
});
