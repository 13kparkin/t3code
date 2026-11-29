import { EnvironmentId } from "@t3tools/contracts";
import { AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import { serverEnvironment } from "../../state/server";
import { settingsPageAtom } from "../../state/settingsPage";
import { checkOnOpenAtom } from "./updateCheck";

const mocks = vi.hoisted(() => ({ engineLookups: 0 }));

vi.mock("../../state/projects", async () => {
  const { Atom } = await import("effect/reactivity");
  return { engineEnvironmentIdAtom: Atom.make("engine") };
});
vi.mock("../../state/server", async () => {
  const { Atom } = await import("effect/reactivity");
  const release = Atom.make(() => {
    mocks.engineLookups += 1;
    return null;
  });
  return { serverEnvironment: { npmRelease: () => release } };
});

const settle = () => new Promise<void>((resolve) => queueMicrotask(resolve));

describe("checking for updates when Settings > Updates opens", () => {
  it("Given the board, when Updates opens, closes and opens again, then each opening checks the app and the engine once", async () => {
    let appChecks = 0;
    vi.stubGlobal("window", { board: { appUpdate: { check: () => void (appChecks += 1) } } });
    try {
      const registry = AtomRegistry.make();
      const engine = { environmentId: EnvironmentId.make("engine"), input: { spec: "latest" } };
      registry.mount(serverEnvironment.npmRelease(engine));
      registry.mount(checkOnOpenAtom);
      registry.set(settingsPageAtom, "worktrees");
      await settle();
      expect([appChecks, mocks.engineLookups]).toEqual([0, 1]);

      registry.set(settingsPageAtom, "updates");
      await settle();
      expect([appChecks, mocks.engineLookups]).toEqual([1, 2]);

      registry.set(settingsPageAtom, "voice");
      registry.set(settingsPageAtom, "updates");
      await settle();
      expect([appChecks, mocks.engineLookups]).toEqual([2, 3]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
