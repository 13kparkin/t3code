import { describe, expect, it } from "vite-plus/test";

import { type Board, parseBoard, serializeBoard } from "../domain/board";
import type { RoleContext } from "../orchestrator/boardRoles";
import { type ProjectFiles, updateBoard } from "./boardFiles";
import {
  applySettingChangeRequests,
  boardMutationForSetting,
  resetSettingRateLimitsForTests,
} from "./settingRequests";

function memoryFiles(initial: Board): ProjectFiles & { current: () => Board } {
  const store = new Map<string, string>([[".agentboard/b/board.json", serializeBoard(initial)]]);
  return {
    read: async (_cwd, path) => store.get(path) ?? null,
    write: async (_cwd, path, contents) => {
      store.set(path, contents);
    },
    list: async () => [],
    current: () => {
      const parsed = parseBoard(store.get(".agentboard/b/board.json") ?? "");
      if (parsed._tag !== "Success") throw new Error(parsed.failure.message);
      return parsed.success;
    },
  };
}

const baseBoard = (): Board => ({
  id: "b-1",
  slug: "b",
  name: "Board",
  projectId: "p-1",
  orchestratorThreadId: "t-1",
  createdAt: "2026-12-19T12:00:00Z",
  archived: false,
  builderCap: 2,
});

const roleCtx: RoleContext = {
  instances: [
    {
      instanceId: "claudeAgent",
      name: "Claude Code",
      signIn: "signed-in",
      unavailable: null,
      offered: ["claude-sonnet-5-5"],
      models: [
        {
          slug: "claude-sonnet-5-5",
          effort: { id: "effort", choices: [{ id: "medium" }] },
          usageOut: null,
        },
      ],
    },
  ],
  drivers: { claudeAgent: "claudeAgent" },
  boardInstanceId: "claudeAgent",
  nowMs: Date.parse("2026-12-19T12:00:00Z"),
};

describe("applySettingChangeRequests", () => {
  it("auto-applies Tier 1, rejects Tier 3, and leaves valid Tier 2 open", async () => {
    resetSettingRateLimitsForTests();
    const files = memoryFiles(baseBoard());
    const forYou = [
      JSON.stringify({
        id: "sc-auto",
        kind: "setting_change",
        title: "Enable auto routing",
        body: "",
        status: "open",
        createdAt: "2026-12-19T12:00:00Z",
        write: { scope: "board", key: "autoRouting", value: true },
      }),
      JSON.stringify({
        id: "sc-approve",
        kind: "setting_change",
        title: "Raise cap",
        body: "Need 4",
        status: "open",
        createdAt: "2026-12-19T12:00:01Z",
        write: { scope: "board", key: "builderCap", value: 4 },
      }),
      JSON.stringify({
        id: "sc-forbid",
        kind: "setting_change",
        title: "Enable LAN",
        body: "",
        status: "open",
        createdAt: "2026-12-19T12:00:02Z",
        write: { scope: "app", key: "setNetworkAccess", value: true },
      }),
    ].join("\n");

    const outcome = await applySettingChangeRequests({
      files,
      cwd: "/repo",
      folder: "b",
      boardKey: "p-1/b",
      roleContext: roleCtx,
      knownReviewTemplates: ["Review loop", "Strict"],
      knownTicketSkills: ["create-ticket"],
      forYou,
      held: files.current(),
      nowMs: 1_000_000,
    });
    expect(outcome).toEqual({ changed: true, registryDirty: true });
    const saved = files.current();
    expect(saved.autoRouting).toBe(true);
    expect(saved.builderCap).toBe(2);
    expect(saved.settingRequests?.["sc-auto"]).toContain("Applied:");
    expect(saved.settingRequests?.["sc-forbid"]).toContain("Rejected:");
    expect(saved.settingRequests?.["sc-approve"]).toBeUndefined();
  });

  it("rate-limits Tier 1 auto-apply past 5 changes in 60s", async () => {
    resetSettingRateLimitsForTests();
    const files = memoryFiles(baseBoard());
    const lines = Array.from({ length: 6 }, (_, i) =>
      JSON.stringify({
        id: `sc-${i}`,
        kind: "setting_change",
        title: `Toggle ${i}`,
        body: "",
        status: "open",
        createdAt: new Date(1_000_000 + i * 1_000).toISOString(),
        write: { scope: "board", key: "autoRouting", value: i % 2 === 0 },
      }),
    ).join("\n");

    await applySettingChangeRequests({
      files,
      cwd: "/repo",
      folder: "b",
      boardKey: "p-rate/b",
      roleContext: roleCtx,
      knownReviewTemplates: ["Review loop"],
      knownTicketSkills: ["create-ticket"],
      forYou: lines,
      held: files.current(),
      nowMs: 1_010_000,
    });
    const requests = files.current().settingRequests ?? {};
    expect(requests["sc-4"]).toContain("Applied:");
    expect(requests["sc-5"]).toContain("rate limit");
  });

  it("defers defaultOrchestrator validation while its target provider is still loading models", async () => {
    resetSettingRateLimitsForTests();
    const files = memoryFiles(baseBoard());
    const forYou = JSON.stringify({
      id: "sc-orch",
      kind: "setting_change",
      title: "Switch default orchestrator",
      body: "",
      status: "open",
      createdAt: "2026-12-19T12:00:00Z",
      write: {
        scope: "app",
        key: "defaultOrchestrator",
        value: { instanceId: "antigravity", model: "gemini-4-neon", effort: "high" },
      },
    });
    const partialCtx = {
      ...roleCtx,
      instances: [
        ...roleCtx.instances,
        {
          instanceId: "antigravity",
          name: "Antigravity",
          signIn: "signed-in",
          unavailable: null,
          offered: [],
          models: [],
        },
      ],
      drivers: { ...roleCtx.drivers, antigravity: "antigravity" },
    };
    const outcome = await applySettingChangeRequests({
      files,
      cwd: "/repo",
      folder: "b",
      boardKey: "p-partial/b",
      roleContext: partialCtx,
      knownReviewTemplates: ["Review loop"],
      knownTicketSkills: ["create-ticket"],
      forYou,
      held: files.current(),
      nowMs: 1_000_000,
    });
    expect(outcome).toEqual({ changed: false, registryDirty: false });
    expect(files.current().settingRequests?.["sc-orch"]).toBeUndefined();
  });

  it.each([
    ["one bad entry", { "sc-old": 1 }],
    ["a ledger that is not an object", []],
  ])(
    "writes nothing on %s, and replays nothing after a user save",
    async (_case, settingRequests) => {
      resetSettingRateLimitsForTests();
      const files = memoryFiles(baseBoard());
      const text = JSON.stringify({ ...baseBoard(), settingRequests });
      await files.write("/repo", ".agentboard/b/board.json", text);
      const apply = (held: Board | null) =>
        applySettingChangeRequests({
          files,
          cwd: "/repo",
          folder: "b",
          boardKey: "p-lost/b",
          roleContext: roleCtx,
          knownReviewTemplates: [],
          knownTicketSkills: [],
          forYou: JSON.stringify({
            id: "sc-old",
            kind: "setting_change",
            title: "Old",
            body: "",
            status: "open",
            createdAt: "2026-12-19T12:00:00Z",
            write: { scope: "board", key: "autoRouting", value: true },
          }),
          held,
          nowMs: 2_000_000,
        });
      expect(await apply(null)).toEqual({ changed: false, registryDirty: false });
      expect(await files.read("/repo", ".agentboard/b/board.json")).toBe(text);
      await updateBoard(files, "/repo", "b", { builderCap: 3 });
      expect(await apply(files.current())).toEqual({ changed: false, registryDirty: false });
      expect(files.current().autoRouting).toBeUndefined();
    },
  );

  it("mutates and deletes antigravityProject in boardMutationForSetting without writing null", () => {
    const setMutate = boardMutationForSetting({
      scope: "board",
      key: "antigravityProject",
      value: "My Project",
    });
    const withProject = setMutate?.(baseBoard());
    expect(withProject?.antigravityProject).toBe("My Project");

    const clearMutate = boardMutationForSetting({
      scope: "board",
      key: "antigravityProject",
      value: null,
    });
    const cleared = clearMutate?.(withProject ?? baseBoard());
    expect(cleared).toBeDefined();
    expect("antigravityProject" in (cleared ?? {})).toBe(false);
  });
});
