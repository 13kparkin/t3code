import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";

import { type Board, parseBoard, serializeBoard } from "../domain/board";
import { SYSTEM_TEMPLATE } from "../domain/reviewTemplate";
import { type ProjectFiles, updateBoard } from "../store/boardFiles";
import {
  type LaunchPorts,
  type LaunchProjection,
  type LaunchRequest,
  launchOrchestrator,
  readLaunchSignal,
} from "./launch";
import { ROLES } from "./roles";
import { rolesForBoard } from "./roleSpecs";

const CWD = "/work/project";
const BOARD: Board = {
  id: "b1",
  slug: "claude-connector",
  name: "Claude connector",
  projectId: "p1",
  orchestratorThreadId: null,
  createdAt: "2026-11-20T06:00:00.000Z",
  archived: false,
  builderCap: 2,
};
const SELECTION = {
  instanceId: "claudeAgent",
  driver: "claudeAgent",
  model: "claude-sonnet-5-5",
  offered: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5", "claude-fable-5-1"],
  options: [{ id: "effort", value: "medium" }],
};

const PENDING: LaunchProjection = { runs: [], messages: [], failures: [] };

function harness(
  answers: ReadonlyArray<LaunchProjection>,
  whileLaunching?: (files: ProjectFiles) => Promise<Board>,
) {
  const store = new Map([[".agentboard/claude-connector/board.json", serializeBoard(BOARD)]]);
  const launched: LaunchRequest[] = [];
  const discarded: string[] = [];
  let polls = 0;
  const files: ProjectFiles = {
    list: async () => null,
    read: async (_cwd, path) => store.get(path) ?? null,
    write: async (_cwd, path, contents) => void store.set(path, contents),
  };
  const ports: LaunchPorts = {
    files,
    launchThread: async (request) => {
      launched.push(request);
      await whileLaunching?.(files);
      return "thread-1";
    },
    orchestratorInstance: async (selection) =>
      selection.driver === "claudeAgent"
        ? { instanceId: `board-orchestrator-${selection.instanceId}`, standing: null }
        : { instanceId: selection.instanceId, standing: "STANDING RULES" },
    projection: async () => answers[Math.min(polls++, answers.length - 1)] ?? PENDING,
    discard: async (id) => void discarded.push(id),
    sleep: async () => undefined,
  };
  return { ports, store, launched, discarded };
}

const boardJson = (store: Map<string, string>) => {
  const parsed = parseBoard(store.get(".agentboard/claude-connector/board.json") ?? "");
  return Result.isSuccess(parsed) ? parsed.success : null;
};

const target = {
  cwd: CWD,
  folder: "claude-connector",
  board: BOARD,
  project: "Connector",
  reviewTemplate: SYSTEM_TEMPLATE,
  ticketSkill: null,
  usage: [],
};

describe("launching an orchestrator", () => {
  it("Given a board, when the orchestrator launches, then the roles are copied, the first message holds only the board facts, it runs on the orchestrator instance, and the thread id and ticket skill are saved", async () => {
    const { ports, store, launched } = harness([
      { ...PENDING, messages: [{ role: "assistant", text: "Ready." }] },
    ]);
    const ticketSkill = { name: "acme-ticket", projectSkill: true };
    const board = await launchOrchestrator(ports, { ...target, ticketSkill }, SELECTION);
    expect(board.orchestratorThreadId).toBe("thread-1");
    expect(boardJson(store)?.orchestratorThreadId).toBe("thread-1");
    expect(boardJson(store)?.ticketSkill).toEqual(ticketSkill);
    for (const role of rolesForBoard(ROLES, false)) {
      expect(store.has(`.agentboard/claude-connector/roles/${role.file}`)).toBe(true);
    }
    expect(store.has(".agentboard/claude-connector/roles/supervisor.md")).toBe(false);
    expect(launched).toHaveLength(1);
    expect(launched[0]).toMatchObject({
      instanceId: "board-orchestrator-claudeAgent",
      runtimeMode: "full-access",
      model: "claude-sonnet-5-5",
      options: [{ id: "effort", value: "medium" }],
      title: "Orchestrator: Claude connector",
    });
    expect(launched[0]?.firstMessage).toContain("/work/project/.agentboard/claude-connector");
    expect(launched[0]?.firstMessage).toContain(
      "at most 2 local builders and 5 cloud builders at once",
    );
    expect(launched[0]?.firstMessage).toContain("`Connector`, at `/work/project`");
    expect(launched[0]?.firstMessage).not.toContain("delegate_task");
  });

  it("Given a provider that cannot carry standing rules, when the orchestrator launches, then it runs on the picked instance with full access, and the rules come before the facts", async () => {
    const { ports, launched } = harness([
      { ...PENDING, messages: [{ role: "assistant", text: "Ready." }] },
    ]);
    await launchOrchestrator(ports, target, { ...SELECTION, instanceId: "codex", driver: "codex" });
    expect(launched[0]?.instanceId).toBe("codex");
    expect(launched[0]?.runtimeMode).toBe("full-access");
    expect(launched[0]?.firstMessage).toMatch(/^STANDING RULES\n\n.*\/work\/project/s);
  });

  it("Given a board whose role copy the user edited, when the orchestrator launches, then the edit is kept and the other roles are written", async () => {
    const { ports, store } = harness([
      { ...PENDING, messages: [{ role: "assistant", text: "Ready." }] },
    ]);
    const edited = ".agentboard/claude-connector/roles/reviewer.md";
    store.set(edited, "my reviewer edits");
    store.set(".agentboard/claude-connector/roles/.app-written.json", "{}");
    await launchOrchestrator(ports, target, SELECTION);
    expect(store.get(edited)).toBe("my reviewer edits");
    expect(store.has(".agentboard/claude-connector/roles/task.md")).toBe(true);
  });

  it("Given a model the instance does not offer, when the first run fails, then the engine's reason is thrown and the board has no orchestrator", async () => {
    const { ports, store, discarded } = harness([
      PENDING,
      {
        ...PENDING,
        runs: [{ status: "failed" }],
        failures: [
          {
            message:
              "There is an issue with the selected model (gpt-nope). It may not exist or you may not have access to it.",
          },
        ],
      },
    ]);
    await expect(launchOrchestrator(ports, target, SELECTION)).rejects.toThrow(
      "There is an issue with the selected model (gpt-nope). It may not exist or you may not have access to it.",
    );
    expect(boardJson(store)?.orchestratorThreadId).toBeNull();
    expect(discarded).toEqual(["thread-1"]);
  });
});

describe("a cap saved while the orchestrator launches", () => {
  const saveCap = (files: ProjectFiles) =>
    updateBoard(files, CWD, "claude-connector", { builderCap: 5 });
  const ready = { ...PENDING, messages: [{ role: "assistant", text: "Ready." }] };

  it("Given a cap saved from the card during the launch, when the launch succeeds, then the cap and the thread id are both saved", async () => {
    const { ports, store } = harness([ready], saveCap);
    await launchOrchestrator(ports, target, SELECTION);
    expect(boardJson(store)).toMatchObject({ builderCap: 5, orchestratorThreadId: "thread-1" });
  });

  it("Given a cap saved from the card during the launch, when the launch fails, then the cap stays and the thread id is cleared", async () => {
    const failed = {
      ...PENDING,
      runs: [{ status: "failed" }],
      failures: [{ message: "no model" }],
    };
    const { ports, store } = harness([failed], saveCap);
    await expect(launchOrchestrator(ports, target, SELECTION)).rejects.toThrow("no model");
    expect(boardJson(store)).toMatchObject({ builderCap: 5, orchestratorThreadId: null });
  });
});

describe("the first signal of a launch", () => {
  it("Given a run that is still starting, when it is read, then it is pending", () => {
    expect(readLaunchSignal({ ...PENDING, runs: [{ status: "starting" }] })).toEqual({
      state: "pending",
    });
  });

  it("Given a plain-text failure, when it is read, then the text is kept", () => {
    const signal = readLaunchSignal({
      ...PENDING,
      runs: [{ status: "failed" }],
      failures: [{ message: "Claude gave up after repeated API errors." }],
    });
    expect(signal).toEqual({
      state: "failed",
      message: "Claude gave up after repeated API errors.",
    });
  });
});
