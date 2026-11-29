import { describe, expect, it } from "vite-plus/test";

import {
  createBoard,
  listBoards,
  type ProjectFiles,
  retargetReviewTemplate,
  updateBoard,
} from "./boardFiles";

const CWD = "/work/project";

function fakeFiles() {
  const store = new Map<string, string>();
  const writes: string[] = [];
  const files: ProjectFiles = {
    list: async (_cwd, directory) => {
      const children = new Map<string, string>();
      for (const path of store.keys()) {
        if (!path.startsWith(`${directory}/`)) continue;
        const [name, ...rest] = path.slice(directory.length + 1).split("/");
        children.set(`${directory}/${name}`, rest.length > 0 ? "directory" : "file");
      }
      return children.size === 0 ? null : [...children].map(([path, kind]) => ({ path, kind }));
    },
    read: async (_cwd, path) => store.get(path) ?? null,
    write: async (_cwd, path, contents) => {
      writes.push(path);
      store.set(path, contents);
    },
  };
  return { files, writes };
}

const boardsPicking = async (picks: ReadonlyArray<[string, string | undefined]>) => {
  const { files, writes } = fakeFiles();
  for (const [name, reviewTemplate] of picks) {
    const { folder } = await createBoard(files, CWD, {
      id: `board-${name}`,
      projectId: "586df7d0-cfc5-44b8-957a-ae03fb872e67",
      name,
      createdAt: "2026-11-20T06:00:00.000Z",
    });
    await updateBoard(files, CWD, folder, { reviewTemplate, orchestratorThreadId: `o-${folder}` });
  }
  return { files, writes };
};

describe("review template picks", () => {
  it("Given boards that picked a template, when it is renamed, then every pick moves to the new name and other picks stay", async () => {
    const { files } = await boardsPicking([
      ["A", "Lean"],
      ["B", "Lean"],
      ["C", "Strict"],
      ["D", undefined],
    ]);
    const moved = await retargetReviewTemplate(files, CWD, "Lean", "Lean v2");
    expect(moved.map((listed) => listed.folder)).toEqual(["a", "b"]);
    const picks = (await listBoards(files, CWD, false)).map(
      (listed) => listed.ok && listed.board.reviewTemplate,
    );
    expect(picks).toEqual(["Lean v2", "Lean v2", "Strict", undefined]);
  });

  it("Given an edit that keeps the name, when the picks are retargeted, then nothing is written and the boards to tell are the ones that use it, with their orchestrators", async () => {
    const { files, writes } = await boardsPicking([
      ["A", "Lean"],
      ["C", "Strict"],
    ]);
    writes.length = 0;
    const moved = await retargetReviewTemplate(files, CWD, "Lean", "Lean");
    expect(moved.map((listed) => listed.board.orchestratorThreadId)).toEqual(["o-a"]);
    expect(writes).toEqual([]);
  });
});
