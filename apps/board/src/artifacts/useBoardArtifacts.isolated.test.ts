import { RegistryProvider } from "@effect/atom-react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";

import type { Ticket } from "../domain/ticket";
import { boardArtifactsAtom, boardArtifactsKey } from "../state/artifacts";
import { threadFamilies } from "../state/family";
import { worktreesOnDiskAtom } from "../worktrees/vcsAtoms";
import { useBoardArtifacts } from "./useBoardArtifacts";

it("Given a ticket whose worktree is found, when the board's roots are built, then the main view's tabs can read it", () => {
  const ticket: Ticket = { key: "T-1", title: "t", stage: "building", branch: "feat/a" };
  const project = { id: "p", environmentId: "e", title: "demo", workspaceRoot: "/work/demo" };
  const listed = { folder: "f", board: { id: "b", orchestratorThreadId: null } };
  const model = { lanes: { building: [{ ticket }] } };
  const initialValues = [
    [boardArtifactsAtom(boardArtifactsKey(project.id, listed.folder)), null],
    // SAFETY: the atom family only keys on the id string.
    [threadFamilies.snapshotAtom(project.environmentId as never), { threads: [] }],
    [
      worktreesOnDiskAtom(JSON.stringify([project.environmentId, project.workspaceRoot])),
      new Map([["/w/a", "feat/a"]]),
    ],
  ] as const;
  let roots: ReadonlyArray<string> = [];
  function Probe() {
    // SAFETY: the hook reads only these fields of its arguments.
    const { files } = useBoardArtifacts(project as never, listed as never, model as never);
    roots = files.roots.map((root) => root.cwd);
    return null;
  }
  renderToStaticMarkup(createElement(RegistryProvider, { initialValues }, createElement(Probe)));
  expect(roots).toEqual(["/work/demo", "/w/a"]);
});
