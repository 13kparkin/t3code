import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

import type { Ticket } from "../domain/ticket";

vi.mock("../state/artifacts", async () => {
  const { Atom } = await import("effect/reactivity");
  const listing = Atom.make(null);
  return { boardArtifactsAtom: () => listing, boardArtifactsKey: () => "", NO_ARTIFACTS: [] };
});
vi.mock("../state/family", async () => {
  const { Atom } = await import("effect/reactivity");
  const snapshot = Atom.make({ threads: [] });
  return { threadFamilies: { snapshotAtom: () => snapshot } };
});
vi.mock("../worktrees/vcsAtoms", async () => {
  const { Atom } = await import("effect/reactivity");
  const onDisk = Atom.make(new Map([["/w/a", "feat/a"]]));
  return { worktreesOnDiskAtom: () => onDisk };
});
const { useBoardArtifacts } = await import("./useBoardArtifacts");

it("Given a ticket whose worktree is found, when the board's roots are built, then the main view's tabs can read it", () => {
  const ticket: Ticket = { key: "T-1", title: "t", stage: "building", branch: "feat/a" };
  const project = { id: "p", environmentId: "e", title: "demo", workspaceRoot: "/work/demo" };
  const listed = { folder: "f", board: { id: "b", orchestratorThreadId: null } };
  const model = { lanes: { building: [{ ticket }] } };
  let roots: ReadonlyArray<string> = [];
  function Probe() {
    // SAFETY: the hook reads only these fields of its arguments.
    const { files } = useBoardArtifacts(project as never, listed as never, model as never);
    roots = files.roots.map((root) => root.cwd);
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  expect(roots).toEqual(["/work/demo", "/w/a"]);
});
