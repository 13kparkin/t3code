import { describe, expect, it } from "vite-plus/test";

import { PROJECT_DIR, PROJECT_FILE } from "../domain/projectCalls";
import {
  changeCardState,
  changeProject,
  createBoard,
  listBoards,
  markCallRecorded,
  type ProjectFiles,
  putCall,
  removeCall,
} from "./boardFiles";
import { syncProjectReviewTemplates } from "./projectReviewTemplates";

const CWD = "/work/project";
const SYNC = {
  id: "c1",
  title: "Design sync",
  start: "2026-11-26T15:00:00.000Z",
  app: "zoom",
} as const;

function fakeFiles(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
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
    write: async (_cwd, path, contents) => void store.set(path, contents),
  };
  return { files, store };
}

describe("project calls", () => {
  it("Given folder _project, when calls change, then project.json holds them, keeps their routing, and listBoards does not list it", async () => {
    const { files, store } = fakeFiles();
    const { folder } = await createBoard(files, CWD, {
      id: "b1",
      projectId: "p1",
      name: "Api",
      createdAt: SYNC.start,
    });
    await putCall(files, CWD, PROJECT_DIR, SYNC);
    await changeProject(files, CWD, (project) => ({
      ...project,
      calls: project.calls.map((call) => ({
        ...call,
        routing: { host: folder, askedAt: SYNC.start },
      })),
    }));
    await putCall(files, CWD, PROJECT_DIR, { ...SYNC, title: "Renamed" });
    await markCallRecorded(files, CWD, PROJECT_DIR, SYNC.id, SYNC.start);
    await changeCardState(files, CWD, PROJECT_DIR, SYNC.id, "archived");
    expect(JSON.parse(store.get(PROJECT_FILE) ?? "")).toEqual({
      calls: [
        {
          ...SYNC,
          title: "Renamed",
          recordedAt: SYNC.start,
          routing: { host: folder, askedAt: SYNC.start },
        },
      ],
      cardStates: { [SYNC.id]: "archived" },
    });
    expect(JSON.parse(store.get(`.agentboard/${folder}/board.json`) ?? "").calls).toBeUndefined();
    expect((await listBoards(files, CWD, false)).map((listed) => listed.folder)).toEqual([folder]);
    await removeCall(files, CWD, PROJECT_DIR, SYNC.id);
    expect(JSON.parse(store.get(PROJECT_FILE) ?? "")).toEqual({ calls: [], cardStates: {} });
  });

  it("Given a broken project.json, when a call is put, then the write fails and the file stays", async () => {
    const { files, store } = fakeFiles({ [PROJECT_FILE]: '{"calls":[{"id":""}]}' });
    await expect(putCall(files, CWD, PROJECT_DIR, SYNC)).rejects.toThrow(
      /project\.json is invalid/,
    );
    expect(store.get(PROJECT_FILE)).toBe('{"calls":[{"id":""}]}');
  });

  it("Given syncProjectReviewTemplates, then non-board projects are untouched, .gitignore is ensured, unchanged writes skip, and corrupt project.json is isolated", async () => {
    const nonBoard = fakeFiles();
    const custom = [{ name: "Lean", authorChecks: ["simplify"], lanes: [] }];
    await syncProjectReviewTemplates(nonBoard.files, CWD, custom);
    expect(nonBoard.store.size).toBe(0);

    const boardWithoutIgnore = fakeFiles({ ".agentboard/alpha/board.json": "{}" });
    await syncProjectReviewTemplates(boardWithoutIgnore.files, CWD, custom);
    expect(boardWithoutIgnore.store.get(".agentboard/.gitignore")).toBe("*\n");
    expect(JSON.parse(boardWithoutIgnore.store.get(PROJECT_FILE) ?? "")).toEqual({
      calls: [],
      reviewTemplates: custom,
    });

    const beforeWrite = boardWithoutIgnore.store.get(PROJECT_FILE);
    let writeCount = 0;
    const countingFiles: ProjectFiles = {
      ...boardWithoutIgnore.files,
      write: async (cwd, path, contents) => {
        writeCount += 1;
        await boardWithoutIgnore.files.write(cwd, path, contents);
      },
    };
    await syncProjectReviewTemplates(countingFiles, CWD, custom);
    expect(writeCount).toBe(0);
    expect(boardWithoutIgnore.store.get(PROJECT_FILE)).toBe(beforeWrite);

    const corrupt = fakeFiles({ [PROJECT_FILE]: '{"calls":[{"id":""}]}' });
    await expect(syncProjectReviewTemplates(corrupt.files, CWD, custom)).resolves.toBeUndefined();
    expect(corrupt.store.get(PROJECT_FILE)).toBe('{"calls":[{"id":""}]}');
  });
});
