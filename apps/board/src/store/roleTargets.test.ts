import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";

import { parseBoard } from "../domain/board";
import type { RoleTargetWrite } from "../domain/forYou";
import type { RoleContext } from "../orchestrator/roles";
import type { PickableInstance } from "../providers/providers";
import { createBoard, type ProjectFiles, updateBoard } from "./boardFiles";
import {
  applyRoleTargetRequests,
  changeRoleDefaults,
  openRoleTargets,
  setRoleTarget,
} from "./roleTargets";

const CWD = "/work/project";

function fakeFiles() {
  const store = new Map<string, string>();
  const files: ProjectFiles = {
    list: async (_cwd, directory) => {
      const prefix = `${directory}/`;
      const children = new Map<string, string>();
      for (const path of store.keys()) {
        if (!path.startsWith(prefix)) continue;
        const [name, ...rest] = path.slice(prefix.length).split("/");
        children.set(`${prefix}${name}`, rest.length > 0 ? "directory" : "file");
      }
      return children.size === 0 ? null : [...children].map(([path, kind]) => ({ path, kind }));
    },
    read: async (_cwd, path) => store.get(path) ?? null,
    write: async (_cwd, path, contents) => void store.set(path, contents),
  };
  return { files, store };
}

const boardWith = async (orchestratorThreadId: string | null) => {
  const { files, store } = fakeFiles();
  const created = await createBoard(files, CWD, {
    id: "board-1",
    projectId: "586df7d0-cfc5-44b8-957a-ae03fb872e67",
    name: "Claude connector",
    createdAt: "2026-11-20T06:00:00.000Z",
  });
  const board = { ...created.board, orchestratorThreadId };
  store.set(".agentboard/claude-connector/board.json", JSON.stringify(board));
  return { files, store, target: { cwd: CWD, folder: created.folder, board } };
};

const savedBoard = (store: Map<string, string>) => {
  const parsed = parseBoard(store.get(".agentboard/claude-connector/board.json") ?? "");
  return Result.isSuccess(parsed) ? parsed.success : undefined;
};

const target = (id: string, createdAt: string, model: string) =>
  JSON.stringify({
    id,
    kind: "role_target",
    title: id,
    body: "",
    status: "open",
    createdAt,
    write: { role: "reviewer", model },
  });

describe("open role_target requests", () => {
  it("Given two requests for one role, when read, then they come oldest first, so the newer one is applied last and wins", () => {
    const text = [
      target("rt-old", "2026-11-21T10:00:00Z", "old-model"),
      target("rt-new", "2026-11-21T10:05:00Z", "new-model"),
    ].join("\n");
    expect(openRoleTargets(text, {}).map((item) => item.id)).toEqual(["rt-old", "rt-new"]);
  });

  it("Given two requests at the same time, when read, then file order holds, so the later line wins", () => {
    const text = [
      target("rt-first", "2026-11-21T10:00:00Z", "first-model"),
      target("rt-second", "2026-11-21T10:00:00Z", "second-model"),
    ].join("\n");
    expect(openRoleTargets(text, {}).map((item) => item.id)).toEqual(["rt-first", "rt-second"]);
  });
});

describe("role targets", () => {
  const efforts = ["low", "medium", "high"].map((id) => ({ id, label: id }));
  const pickable = (
    instanceId: string,
    name: string,
    signIn: PickableInstance["signIn"],
    slug: string,
    optionId: string,
  ): PickableInstance => ({
    instanceId,
    driver: instanceId,
    name,
    signIn,
    account: null,
    canSignIn: false,
    unavailable: null,
    message: null,
    models: [
      {
        slug,
        name: slug,
        effort: { id: optionId, choices: efforts, defaultChoice: "medium" },
        legacy: false,
        usageOut: null,
      },
    ],
    offered: [slug],
    defaultModel: slug,
  });
  const instance: RoleContext = {
    instances: [
      pickable("claudeAgent", "Claude Code", "signed-in", "claude-opus-5-5", "effort"),
      pickable("antigravity", "Antigravity", "signed-in", "gemini-4-neon", "thought_level"),
      pickable("grok", "Grok", "signed-out", "grok-5", "reasoning"),
      pickable("codex", "Codex", "signed-in", "gpt-5.5", "reasoningEffort"),
      { ...pickable("cursor", "Cursor", "signed-out", "", "reasoning"), offered: [], models: [] },
    ],
    drivers: { claudeAgent: "claudeAgent" },
    boardInstanceId: "claudeAgent",
    nowMs: 0,
  };
  const FOR_YOU = ".agentboard/claude-connector/foryou.jsonl";
  const request = (id: string, write: RoleTargetWrite) =>
    JSON.stringify({
      id,
      kind: "role_target",
      title: "Role change",
      body: "",
      status: "open",
      createdAt: "2026-11-24T10:00:00Z",
      write,
    });

  it("Given open role_target lines, when applied twice, then board.json holds each applied target with its provider and each result once, and foryou.jsonl is untouched", async () => {
    const { files, store, target } = await boardWith("orchestrator");
    const lines = [
      request("rt-1", { role: "reviewer", model: "claude-opus-5-5", effort: "high" }),
      request("rt-2", { role: "reviewer", model: "claude-fable-5-2" }),
      request("rt-7", {
        role: "scout",
        instanceId: "antigravity",
        model: "gemini-4-neon",
        effort: "high",
      }),
      request("rt-8", { role: "verifier", instanceId: "grok", model: "grok-5" }),
      request("rt-9", { role: "sonic", instanceId: "cursor", model: "composer-2" }),
    ];
    const text = `${lines.join("\n")}\n`;
    store.set(FOR_YOU, text);
    await applyRoleTargetRequests(files, CWD, target.folder, instance, text, null);
    await applyRoleTargetRequests(files, CWD, target.folder, instance, text, null);
    expect(store.get(FOR_YOU)).toBe(text);
    expect(savedBoard(store)?.roleTargets).toEqual({
      reviewer: { model: "claude-opus-5-5", effort: "high" },
      scout: { instanceId: "antigravity", model: "gemini-4-neon", effort: "high" },
    });
    expect(savedBoard(store)).toMatchObject({
      roleRequests: {
        "rt-1": "Applied: reviewer -> claude-opus-5-5, high",
        "rt-2": "Rejected: claudeAgent does not offer claude-fable-5-2.",
        "rt-7":
          "Applied: scout -> antigravity / gemini-4-neon, high. This agent runs tracker and Linear writes without asking",
        "rt-8": "Rejected: Grok is signed out.",
        "rt-9": "Rejected: Cursor is signed out.",
      },
    });
  });

  it("Given every role_target line resolved in the held board, when a poll applies them, then no file is read", async () => {
    const { files, store, target } = await boardWith("orchestrator");
    const text = `${request("rt-6", { role: "reviewer", model: "claude-opus-5-5" })}\n`;
    store.set(FOR_YOU, text);
    await applyRoleTargetRequests(files, CWD, target.folder, instance, text, null);
    const reads: string[] = [];
    const counted: ProjectFiles = {
      ...files,
      read: (cwd, path) => (reads.push(path), files.read(cwd, path)),
    };
    const held = savedBoard(store) ?? null;
    expect(await applyRoleTargetRequests(counted, CWD, target.folder, instance, text, held)).toBe(
      false,
    );
    expect(reads).toEqual([]);
  });

  it("Given an open line, when the board is archived while it is applied, then both changes are saved", async () => {
    const { files: fast, store, target } = await boardWith("orchestrator");
    const text = `${request("rt-5", { role: "reviewer", model: "claude-opus-5-5" })}\n`;
    store.set(FOR_YOU, text);
    let release = () => {};
    const readTwice = new Promise<void>((done) => (release = done));
    let boardReads = 0;
    const files: ProjectFiles = {
      ...fast,
      read: (cwd, path) => {
        if (path.endsWith("board.json") && ++boardReads === 2) release();
        return fast.read(cwd, path);
      },
      write: (cwd, path, contents) => readTwice.then(() => fast.write(cwd, path, contents)),
    };
    // Apply starts first, so without the shared queue its result read lands before the archive write.
    await Promise.all([
      applyRoleTargetRequests(files, CWD, target.folder, instance, text, null),
      updateBoard(files, CWD, target.folder, { archived: true }),
    ]);
    expect(savedBoard(store)).toMatchObject({
      archived: true,
      roleRequests: { "rt-5": "Applied: reviewer -> claude-opus-5-5" },
    });
  });

  it.each([
    ["no instance yet", { ...instance, instances: [] }],
    [
      "instances still probing their models",
      {
        ...instance,
        instances: instance.instances.map((entry) => ({ ...entry, offered: [], models: [] })),
      },
    ],
    [
      "Codex loaded and Claude still probing, for a Claude model with no instanceId",
      {
        ...instance,
        instances: instance.instances.map((entry) =>
          entry.instanceId === "claudeAgent" ? { ...entry, offered: [], models: [] } : entry,
        ),
      },
    ],
  ])(
    "Given %s, when an open line is applied, then it stays open and nothing is written",
    async (_case, early) => {
      const { files, store, target } = await boardWith("orchestrator");
      const text = `${request("rt-4", { role: "reviewer", model: "claude-opus-5-5" })}\n`;
      store.set(FOR_YOU, text);
      const before = store.get(".agentboard/claude-connector/board.json");
      expect(await applyRoleTargetRequests(files, CWD, target.folder, early, text, null)).toBe(
        false,
      );
      expect([store.get(FOR_YOU), store.get(".agentboard/claude-connector/board.json")]).toEqual([
        text,
        before,
      ]);
    },
  );

  it("Given an archived board, when an all-boards pick is saved, then its copy changes and its registry is not rewritten", async () => {
    const { files, store, target } = await boardWith(null);
    await updateBoard(files, CWD, target.folder, { archived: true });
    const neon = { instanceId: "antigravity", model: "gemini-4-neon", effort: "high" };
    expect(await changeRoleDefaults(files, CWD, "reviewer", neon, { reviewer: neon })).toEqual([]);
    expect(savedBoard(store)?.roleDefaults).toEqual({ reviewer: neon });
  });

  it("Given a role on its own target, when it is reset by Settings or by a line, then the board drops it", async () => {
    const { files, store, target } = await boardWith("orchestrator");
    await setRoleTarget(
      files,
      CWD,
      target.folder,
      "reviewer",
      { model: "claude-opus-5-5" },
      instance,
    );
    await setRoleTarget(files, CWD, target.folder, "scout", { model: "claude-opus-5-5" }, instance);
    expect(Object.keys(savedBoard(store)?.roleTargets ?? {})).toEqual(["reviewer", "scout"]);
    await setRoleTarget(files, CWD, target.folder, "scout", null, instance);
    const text = `${request("rt-3", { role: "reviewer", model: null })}\n`;
    store.set(FOR_YOU, text);
    await applyRoleTargetRequests(files, CWD, target.folder, instance, text, null);
    expect(savedBoard(store)).toMatchObject({
      roleTargets: {},
      roleRequests: { "rt-3": "Applied: reviewer -> default" },
    });
  });
});

describe("role targets on a damaged ledger", () => {
  it.each([
    ["one bad entry", { "rt-old": 1 }],
    ["a ledger that is not an object", "gone"],
  ])(
    "Given %s, when applied, then nothing is written, and nothing replays after a user save",
    async (_case, roleRequests) => {
      const { files, store, target: board } = await boardWith(null);
      const path = ".agentboard/claude-connector/board.json";
      const text = JSON.stringify({ ...board.board, roleRequests });
      store.set(path, text);
      const context: RoleContext = {
        instances: [
          {
            instanceId: "claudeAgent",
            name: "Claude Code",
            signIn: "signed-in",
            unavailable: null,
            offered: ["m"],
            models: [{ slug: "m", effort: null, usageOut: null }],
          },
        ],
        drivers: { claudeAgent: "claudeAgent" },
        boardInstanceId: "claudeAgent",
        nowMs: 0,
      };
      const forYou = target("rt-old", "2026-11-21T10:00:00Z", "m");
      const apply = () => applyRoleTargetRequests(files, CWD, board.folder, context, forYou, null);
      expect(await apply()).toBe(false);
      expect(store.get(path)).toBe(text);
      await updateBoard(files, CWD, board.folder, { builderCap: 3 });
      expect(await apply()).toBe(false);
      expect(savedBoard(store)?.roleTargets).toBeUndefined();
    },
  );
});
