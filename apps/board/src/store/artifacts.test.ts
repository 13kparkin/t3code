import { describe, expect, it } from "vite-plus/test";

import type { ProjectFiles } from "./boardFiles";
import {
  type Artifact,
  type FolderTree,
  listFolders,
  readmeTarget,
  treeOf,
  treePaths,
  unlistedFolders,
} from "./artifacts";

const ROOT = "/p/app";

/** An engine that lists a tree by `cwd` and project-relative directory, and refuses an absolute one as the real engine does. */
function engine(tree: Readonly<Record<string, ReadonlyArray<string>>>) {
  const calls: Array<{ cwd: string; directory: string }> = [];
  const files: ProjectFiles = {
    list: async (cwd, directory) => {
      calls.push({ cwd, directory });
      if (directory.startsWith("/")) throw new Error("path must be relative to the project");
      const prefix = `${cwd}:${directory}/`;
      const children = new Map<string, "file" | "directory">();
      for (const path of tree[cwd] ?? []) {
        const full = `${cwd}:${path}`;
        if (!full.startsWith(prefix)) continue;
        const rest = full.slice(prefix.length);
        const [head = ""] = rest.split("/");
        children.set(head, rest.includes("/") ? "directory" : "file");
      }
      if (children.size === 0) return null;
      return [...children].map(([name, kind]) => ({ path: `${directory}/${name}`, kind }));
    },
    read: async () => null,
    write: async () => undefined,
  };
  return { files, calls };
}

const BOARD = ".agentboard/main";
const tree = {
  [ROOT]: [
    `${BOARD}/board.json`,
    `${BOARD}/tickets.json`,
    `${BOARD}/design.md`,
    `${BOARD}/decisions.tsv`,
    `${BOARD}/roles/task.md`,
    `${BOARD}/artifacts/T-1/shot.png`,
    `${BOARD}/artifacts/T-1/fix1/proof.txt`,
    `${BOARD}/review/T-1/round-1.md`,
    `${BOARD}/inbox/note.md`,
  ],
};

describe("listFolders", () => {
  const target = { workspaceRoot: ROOT, folder: "main" };
  const EVIDENCE = [
    "artifacts/T-1/fix1/proof.txt",
    "artifacts/T-1/shot.png",
    "inbox/note.md",
    "review/T-1/round-1.md",
  ];

  it("Given a store with evidence, when every folder is listed, then the tree reaches its files and never roles/", async () => {
    const { files, calls } = engine(tree);
    const listed: FolderTree = new Map();
    for (let next: ReadonlyArray<string> = [""]; next.length > 0; next = unlistedFolders(listed)) {
      await listFolders(files, target, listed, next);
    }
    expect(treePaths(listed).toSorted()).toEqual(
      [...EVIDENCE, "board.json", "decisions.tsv", "design.md", "tickets.json"].toSorted(),
    );
    expect(calls.every((call) => !call.directory.startsWith("/"))).toBe(true);
  });

  it("Given the host's full list, when a folder is gone from its parent, then its files go too", async () => {
    const { files } = engine({ [ROOT]: [`${BOARD}/artifacts/T-1/shot.png`] });
    const listed = treeOf(EVIDENCE);
    expect(treePaths(listed).toSorted()).toEqual(EVIDENCE);
    await listFolders(files, target, listed, ["", "artifacts/T-1"]);
    expect(treePaths(listed)).toEqual(["artifacts/T-1/shot.png"]);
  });

  it("Given a ticket opened before it has a folder, when its parent is listed after an agent adds one, then the folder is listed again", async () => {
    const listed: FolderTree = new Map();
    await listFolders(engine(tree).files, target, listed, ["", "artifacts", "artifacts/T-2"]);
    const later = engine({ [ROOT]: [...tree[ROOT], `${BOARD}/artifacts/T-2/x.png`] });
    await listFolders(later.files, target, listed, ["artifacts"]);
    expect(unlistedFolders(listed)).toContain("artifacts/T-2");
  });

  it("Given a walk under way, when the board is left, then at most one more batch is asked for", async () => {
    const leave = new AbortController();
    let asked = 0;
    const files = {
      list: async () => {
        asked += 1;
        leave.abort();
        return [];
      },
    };
    const folders = Array.from({ length: 50 }, (_, at) => `artifacts/T-${at}`);
    await expect(listFolders(files, target, new Map(), folders, leave.signal)).rejects.toThrow();
    expect(asked).toBe(4);
  });
});

describe("readmeTarget", () => {
  const at = (absolutePath: string): Artifact => ({
    absolutePath,
    path: absolutePath,
    name: absolutePath.slice(absolutePath.lastIndexOf("/") + 1),
    kind: "proof",
    ticketKey: "T-1",
  });
  const readme = at("/s/artifacts/T-1/README.txt");
  const shot = at("/s/artifacts/T-1/pr-screenshots/a.png");
  const sibling = at("/s/artifacts/T-1/b.txt");

  it("Given README lines naming a nested file, a sibling, and one that is not listed, when they are resolved, then only the listed files resolve", () => {
    const all = {
      byName: new Map([readme, shot, sibling].map((artifact) => [artifact.name, [artifact]])),
    };
    expect(readmeTarget(readme, "pr-screenshots/a.png", all)).toBe(shot);
    expect(readmeTarget(readme, "./b.txt", all)).toBe(sibling);
    expect(readmeTarget(readme, "../T-1/b.txt", all)).toBe(sibling);
    expect(readmeTarget(readme, "gone.txt", all)).toBeUndefined();
  });
});
