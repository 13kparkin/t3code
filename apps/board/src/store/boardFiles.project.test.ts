import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { PROJECT_DIR, PROJECT_FILE } from "../domain/projectCalls";
import { REGISTRY_FILE } from "../domain/roleRegistry";
import {
  ROLES_MANIFEST,
  SUPERVISOR_BUNDLE_FILES,
  SUPERVISOR_RULES_PATH,
  syncManifestFiles,
} from "../domain/supervisorAssets";
import { REGISTRY_TEXT, roleFiles } from "../orchestrator/roles";
import {
  changeCardState,
  changeProject,
  createBoard,
  listBoards,
  markCallRecorded,
  type ProjectFiles,
  putCall,
  refreshRoles,
  removeCall,
  seedBoard,
  sha256,
  updateBoard,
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
    expect((await listBoards(files, CWD)).map((listed) => listed.folder)).toEqual([folder]);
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

describe("off-board AC2 board files baseline (origin/main)", () => {
  it("Given a board with supervisors off, when created and seeded, then the written file list and manifest match the pre-supervisor baseline", async () => {
    const { files, store } = fakeFiles();
    const created = await createBoard(files, CWD, {
      id: "board-ac2-baseline",
      projectId: "586df7d0-cfc5-44b8-957a-ae03fb872e67",
      name: "Off board",
      createdAt: "2026-11-20T06:00:00.000Z",
    });
    await seedBoard(files, CWD, created.folder);
    expect([...store.keys()].toSorted()).toMatchInlineSnapshot(`
      [
        ".agentboard/.gitignore",
        ".agentboard/off-board/additions.json",
        ".agentboard/off-board/bin/agy-cloud.mjs",
        ".agentboard/off-board/bin/claude-cloud.mjs",
        ".agentboard/off-board/bin/cloud-copy.mjs",
        ".agentboard/off-board/bin/quality-blind.mjs",
        ".agentboard/off-board/bin/quality.mjs",
        ".agentboard/off-board/bin/store-compact.mjs",
        ".agentboard/off-board/board.json",
        ".agentboard/off-board/cloud-runs.json",
        ".agentboard/off-board/decisions.tsv",
        ".agentboard/off-board/foryou.jsonl",
        ".agentboard/off-board/gates.md",
        ".agentboard/off-board/preferences.md",
        ".agentboard/off-board/quality.md",
        ".agentboard/off-board/roles/.app-written.json",
        ".agentboard/off-board/roles/blind-mutator.md",
        ".agentboard/off-board/roles/call-notes.md",
        ".agentboard/off-board/roles/call-router.md",
        ".agentboard/off-board/roles/comment-sicko.md",
        ".agentboard/off-board/roles/designer.md",
        ".agentboard/off-board/roles/egm-bootstrap-orchestrator.md",
        ".agentboard/off-board/roles/egm-codebase-details.md",
        ".agentboard/off-board/roles/egm-comprehension.md",
        ".agentboard/off-board/roles/egm-design.md",
        ".agentboard/off-board/roles/egm-implementation-readiness.md",
        ".agentboard/off-board/roles/egm-structural.md",
        ".agentboard/off-board/roles/egm-style.md",
        ".agentboard/off-board/roles/egm-synthesizer.md",
        ".agentboard/off-board/roles/egm-zoom-out.md",
        ".agentboard/off-board/roles/poteto-agent.md",
        ".agentboard/off-board/roles/registry.md",
        ".agentboard/off-board/roles/reviewer.md",
        ".agentboard/off-board/roles/scout.md",
        ".agentboard/off-board/roles/security-reviewer.md",
        ".agentboard/off-board/roles/sonic.md",
        ".agentboard/off-board/roles/task.md",
        ".agentboard/off-board/roles/verifier.md",
        ".agentboard/off-board/smoke.md",
        ".agentboard/off-board/ticket-details.json",
        ".agentboard/off-board/tickets.json",
      ]
    `);
    expect(store.get(`.agentboard/${created.folder}/roles/${REGISTRY_FILE}`)).toBe(REGISTRY_TEXT);
    expect(store.has(`.agentboard/${created.folder}/roles/supervisor.md`)).toBe(false);
  });

  it("Given a board with supervisors on, when seeded or refreshed, then roles/supervisor.md is written and user edits to it are kept", async () => {
    const { files, store } = fakeFiles();
    const created = await createBoard(files, CWD, {
      id: "board-sup-on",
      projectId: "586df7d0-cfc5-44b8-957a-ae03fb872e67",
      name: "On board",
      createdAt: "2026-11-20T06:00:00.000Z",
    });
    await updateBoard(files, CWD, created.folder, { supervisors: true });
    await seedBoard(files, CWD, created.folder);
    const supPath = `.agentboard/${created.folder}/roles/supervisor.md`;
    const rulesPath = `.agentboard/${created.folder}/${SUPERVISOR_RULES_PATH}`;
    expect(store.get(supPath)).toBe(roleFiles.get("supervisor.md"));
    expect(store.get(rulesPath)).toContain("# Supervisor mode rules");

    store.set(supPath, "custom supervisor rules");
    await refreshRoles(files, CWD, created.folder);
    expect(store.get(supPath)).toBe("custom supervisor rules");
  });

  it("keeps the Metro-safe supervisor bundle byte-identical to the files on disk", () => {
    const boardRoot = NodePath.resolve(import.meta.dirname, "../..");
    const diskMap = new Map([
      ["roles/supervisor.md", "roles/supervisor.md"],
      ["bin/supervisor-rules.md", "scripts/supervisor-rules.md"],
      ["bin/cloud-wait.mjs", "scripts/cloud-wait.mjs"],
      ["bin/live-test-lock.mjs", "scripts/live-test-lock.mjs"],
    ]);
    for (const asset of SUPERVISOR_BUNDLE_FILES) {
      const relative = diskMap.get(asset.path);
      expect(relative).toBeDefined();
      const onDisk = NodeFS.readFileSync(NodePath.join(boardRoot, relative!), "utf8");
      expect(asset.text).toBe(onDisk);
    }
  });

  it("syncManifestFiles records written supervisor bundle files in roles/.app-written.json and preserves user edits", async () => {
    const { files, store } = fakeFiles();
    const dir = ".agentboard/phone-board";
    const ports = {
      dir,
      assets: SUPERVISOR_BUNDLE_FILES,
      read: (path: string) => files.read(CWD, path),
      write: (path: string, contents: string) => files.write(CWD, path, contents),
      sha256,
    };
    await syncManifestFiles(ports);
    const manifest = JSON.parse(store.get(`${dir}/${ROLES_MANIFEST}`) ?? "{}");
    expect(Object.keys(manifest).toSorted()).toEqual(
      SUPERVISOR_BUNDLE_FILES.map((file) => file.key).toSorted(),
    );
    store.set(`${dir}/${SUPERVISOR_RULES_PATH}`, "custom rules");
    await syncManifestFiles(ports);
    expect(store.get(`${dir}/${SUPERVISOR_RULES_PATH}`)).toBe("custom rules");
  });
});
