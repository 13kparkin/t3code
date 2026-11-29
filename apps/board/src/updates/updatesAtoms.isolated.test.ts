import { EnvironmentId } from "@t3tools/contracts";
import { type Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import { latestEngineReleaseAtom } from "./engineUpdateAtoms";
import { settingsPageAtom } from "../settings/settingsPage";
import { checkOnOpenAtom } from "./updatesAtoms";

const mocks = vi.hoisted(() => {
  const counts = { appChecks: 0, lookups: new Map<string, number>() };
  Object.assign(globalThis, {
    window: { board: { appUpdate: { check: () => void (counts.appChecks += 1) } } },
  });
  return counts;
});

vi.mock("../state/projects", async () => {
  const { Atom } = await import("effect/reactivity");
  return { engineEnvironmentIdAtom: Atom.make("engine") };
});
vi.mock("../state/server", async () => {
  const { Atom } = await import("effect/reactivity");
  const queries = new Map<string, Atom.Atom<null>>();
  const npmRelease = (target: { environmentId: string; input: { spec: string } }) => {
    const key = `${target.environmentId} ${target.input.spec}`;
    const query =
      queries.get(key) ??
      Atom.make(() => {
        mocks.lookups.set(key, (mocks.lookups.get(key) ?? 0) + 1);
        return null;
      });
    queries.set(key, query);
    return query;
  };
  return { serverEnvironment: { npmRelease } };
});

const settle = () => new Promise<void>((resolve) => queueMicrotask(resolve));
const checks = () => [mocks.appChecks, mocks.lookups.get("engine latest")];

describe("checking for updates when Settings > Updates opens", () => {
  it("Given the board, when Updates opens, closes and opens again, then each opening checks the app and the engine once", async () => {
    const registry = AtomRegistry.make();
    registry.mount(latestEngineReleaseAtom(EnvironmentId.make("engine")));
    registry.mount(checkOnOpenAtom);
    registry.set(settingsPageAtom, "worktrees");
    await settle();
    expect(checks()).toEqual([0, 1]);

    registry.set(settingsPageAtom, "updates");
    await settle();
    expect(checks()).toEqual([1, 2]);

    registry.set(settingsPageAtom, "voice");
    registry.set(settingsPageAtom, "updates");
    await settle();
    expect(checks()).toEqual([2, 3]);
    expect([...mocks.lookups.keys()]).toEqual(["engine latest"]);
  });
});
