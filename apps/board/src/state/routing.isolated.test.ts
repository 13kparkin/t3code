import { EnvironmentId, ServerProvider } from "@t3tools/contracts";
import { AtomRegistry } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { engineEnvironmentIdAtom } from "./projects";
import { activeBoardsAtom } from "./roleTargets";
import { liveCatalogAtom, routingPaceWatcherAtom } from "./routing";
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
  vi.useRealTimers();
});

it("arms one wake timer only while a board routes automatically", () => {
  vi.useFakeTimers({ now: NOW });
  expect(timersArmedFor([boardWith(false)])).toBe(0);
  expect(timersArmedFor([boardWith(true), boardWith(true)])).toBe(1);
});
