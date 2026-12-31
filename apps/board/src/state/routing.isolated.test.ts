import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { ServerProvider } from "@t3tools/contracts/server";
import { AtomRegistry } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { engineBridge } from "../connection/bridge";
import { serializeBoard } from "../domain/board";
import { EMPTY_PROJECT } from "../domain/projectCalls";
import { runOnePerKey } from "../worktrees/mergeCleanup";
import { EMPTY_LOCAL_STATE, localState } from "../store/localState";
import * as limitsCommandModule from "../usage/limitsCommand";
import * as refreshLimitsModule from "../usage/refreshLimits";
import * as boardsModule from "./boards";
import { engineEnvironmentIdAtom } from "./projects";
import { activeBoardsAtom } from "./roleTargets";
import { liveCatalogAtom, routingPaceWatcherAtom, runSettingChangeRequests } from "./routing";
import { engineProvidersAtom } from "./server";

const NOW = Date.parse("2026-12-27T12:00:00.000Z");

const exhaustedAntigravity = Schema.decodeUnknownSync(ServerProvider)({
  instanceId: "antigravity",
  driver: "antigravity",
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: new Date(NOW - 60_000).toISOString(),
  models: [{ slug: "claude-opus-5-6", name: "Claude Opus", isCustom: false, capabilities: {} }],
  usageLimits: {
    checkedAt: new Date(NOW - 60_000).toISOString(),
    windows: [
      {
        id: "3p-5h",
        kind: "session",
        label: "Claude and GPT session",
        usedPercent: 100,
        resetsAt: new Date(NOW + 60 * 60_000).toISOString(),
      },
    ],
  },
});

const boardWith = (autoRouting: boolean) => ({
  project: { id: "p", environmentId: "e", workspaceRoot: "/p", repositoryIdentity: null },
  listed: {
    ok: true as const,
    folder: "board",
    board: {
      id: "b",
      slug: "board",
      name: "Board",
      projectId: "p",
      orchestratorThreadId: null,
      createdAt: "2026-12-27T00:00:00Z",
      archived: false,
      builderCap: 2,
      autoRouting,
    },
  },
});

const timersArmedFor = (boards: ReadonlyArray<ReturnType<typeof boardWith>>) => {
  const registry = AtomRegistry.make({
    initialValues: [
      [engineProvidersAtom, [exhaustedAntigravity]],
      [engineEnvironmentIdAtom, EnvironmentId.make("e")],
      [activeBoardsAtom, boards],
      [liveCatalogAtom, null],
    ],
  });
  const before = vi.getTimerCount();
  const unmount = registry.mount(routingPaceWatcherAtom);
  const armed = vi.getTimerCount() - before;
  unmount();
  return armed;
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
});

it("arms one wake timer only while a board routes automatically", () => {
  vi.useFakeTimers({ now: NOW });
  expect(timersArmedFor([boardWith(false)])).toBe(0);
  expect(timersArmedFor([boardWith(true), boardWith(true)])).toBe(1);
});

it("fires refreshLimits when a used-up window resets on an exact 60-minute boundary", () => {
  vi.useFakeTimers({ now: NOW });
  const refreshLimitsSpy = vi
    .spyOn(refreshLimitsModule, "refreshLimits")
    .mockResolvedValue(refreshLimitsModule.IDLE);
  vi.spyOn(limitsCommandModule, "limitsCommand").mockReturnValue(vi.fn());
  const registry = AtomRegistry.make({
    initialValues: [
      [engineProvidersAtom, [exhaustedAntigravity]],
      [engineEnvironmentIdAtom, EnvironmentId.make("e")],
      [activeBoardsAtom, [boardWith(true)]],
      [liveCatalogAtom, null],
    ],
  });
  const before = vi.getTimerCount();
  const unmount = registry.mount(routingPaceWatcherAtom);
  vi.advanceTimersByTime(60 * 60_000);
  expect(refreshLimitsSpy).not.toHaveBeenCalled();
  vi.advanceTimersByTime(30_000);
  expect(refreshLimitsSpy).toHaveBeenCalledTimes(1);
  unmount();
  registry.dispose();
  expect(vi.getTimerCount()).toBe(before);
});

it("fires refreshLimits even if a reactive update arrives inside the reset jitter window", () => {
  vi.useFakeTimers({ now: NOW });
  const refreshLimitsSpy = vi
    .spyOn(refreshLimitsModule, "refreshLimits")
    .mockResolvedValue(refreshLimitsModule.IDLE);
  vi.spyOn(limitsCommandModule, "limitsCommand").mockReturnValue(vi.fn());
  const registry = AtomRegistry.make({
    initialValues: [
      [engineProvidersAtom, [exhaustedAntigravity]],
      [engineEnvironmentIdAtom, EnvironmentId.make("e")],
      [activeBoardsAtom, [boardWith(true)]],
      [liveCatalogAtom, null],
    ],
  });
  const before = vi.getTimerCount();
  const unmount = registry.mount(routingPaceWatcherAtom);
  vi.advanceTimersByTime(60 * 60_000 + 1_000);
  registry.refresh(routingPaceWatcherAtom);
  vi.advanceTimersByTime(30_000);
  expect(refreshLimitsSpy).toHaveBeenCalledTimes(1);
  unmount();
  registry.dispose();
  expect(vi.getTimerCount()).toBe(before);
});

it("lists the skills once while an item waits for the user, and again after a run that failed", async () => {
  const { project, listed } = boardWith(false);
  const forYou = JSON.stringify({
    id: "cap",
    kind: "setting_change",
    title: "Raise the cap",
    body: "",
    status: "open",
    createdAt: "2026-12-27T00:00:00Z",
    write: { scope: "board", key: "builderCap", value: 4 },
  });
  const listSkills = vi.spyOn(engineBridge, "listAgentSkills").mockResolvedValue("");
  vi.spyOn(localState, "read")
    .mockRejectedValueOnce(new Error("disk busy"))
    .mockResolvedValue(EMPTY_LOCAL_STATE);
  const read = async () => serializeBoard(listed.board);
  const real = boardsModule.boardEngine;
  vi.spyOn(boardsModule, "boardEngine").mockImplementation((...engine) => ({
    ...real(...engine),
    files: { read, list: async () => null, write: async () => undefined },
  }));
  const registry = AtomRegistry.make({
    initialValues: [
      [engineProvidersAtom, [exhaustedAntigravity]],
      [
        boardsModule.projectBoardsAtom("p"),
        { status: "ready", boards: [listed], project: EMPTY_PROJECT, projectIssue: null },
      ],
    ],
  });
  registry.mount(boardsModule.projectBoardsAtom("p"));
  registry.mount(engineProvidersAtom);
  const target = { ...project, id: ProjectId.make("p"), environmentId: EnvironmentId.make("e") };
  const round = () => {
    runSettingChangeRequests(registry, target, "p/board", "board", forYou);
    // A job under the same key starts once the run ends, and the key is free after its microtasks.
    return new Promise<void>((done) =>
      runOnePerKey("setting-changes:p/board", async () => void setImmediate(done)),
    );
  };
  await round();
  expect(listSkills).not.toHaveBeenCalled();
  await round();
  await round();
  expect(listSkills).toHaveBeenCalledTimes(1);
});
