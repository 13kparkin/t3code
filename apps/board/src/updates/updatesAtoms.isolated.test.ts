import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import { engineEnvironmentIdAtom } from "../state/projects";
import { serverEnvironment } from "../state/server";

import { latestEngineReleaseAtom } from "./engineUpdateAtoms";
import { settingsPageAtom } from "../settings/settingsPage";
import { EMPTY_LOCAL_STATE, type LocalState, localState } from "../store/localState";
import { changeUpdatePrefs, checkOnOpenAtom, updatePrefsAtom } from "./updatesAtoms";

const counts = vi.hoisted(() => {
  const prereleases: boolean[] = [];
  const counts = {
    appChecks: 0,
    lookups: new Map<string, number>(),
    prereleases,
  };
  Object.assign(globalThis, {
    window: {
      board: {
        appUpdate: {
          check: () => void (counts.appChecks += 1),
          setPrereleases: (value: boolean) => void prereleases.push(value),
        },
      },
    },
  });
  return counts;
});

const queries = new Map<string, Atom.Atom<null>>();
const npmRelease = (target: { environmentId: string; input: { spec: string } }) => {
  const key = `${target.environmentId} ${target.input.spec}`;
  const query =
    queries.get(key) ??
    Atom.make(() => {
      counts.lookups.set(key, (counts.lookups.get(key) ?? 0) + 1);
      return null;
    });
  queries.set(key, query);
  return query;
};

const settle = () => new Promise<void>((resolve) => queueMicrotask(resolve));
const checks = () => [counts.appChecks, counts.lookups.get("engine latest")];

describe("checking for updates when Settings > Updates opens", () => {
  it("Given the board, when Updates opens, closes and opens again, then each opening checks the app and the engine once", async () => {
    // SAFETY: the stand-in answers only the lookups this test counts.
    using _release = vi
      .spyOn(serverEnvironment, "npmRelease")
      .mockImplementation(npmRelease as never);
    const registry = AtomRegistry.make({ initialValues: [[engineEnvironmentIdAtom, "engine"]] });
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
    expect([...counts.lookups.keys()]).toEqual(["engine latest"]);
  });

  it("Given unhydrated updatePrefsAtom (null), when changeUpdatePrefs runs, then it hydrates from localState.read() and persists the update", async () => {
    let written: LocalState | null = null;
    using _read = vi.spyOn(localState, "read").mockResolvedValue(EMPTY_LOCAL_STATE);
    using _update = vi.spyOn(localState, "update").mockImplementation(async (fn) => {
      written = fn(EMPTY_LOCAL_STATE);
      return written;
    });
    const registry = AtomRegistry.make({ initialValues: [[updatePrefsAtom, null]] });
    await changeUpdatePrefs(registry, (prefs) => ({
      ...prefs,
      autoUpdate: { ...prefs.autoUpdate, engine: true },
      appPrereleases: true,
    }));
    expect(registry.get(updatePrefsAtom)).toEqual({
      autoUpdate: { engine: true, providers: false },
      appPrereleases: true,
      announced: {},
      automatic: {},
    });
    expect(written).toMatchObject({
      autoUpdate: { engine: true, providers: false },
      appPrereleases: true,
    });
    expect(counts.prereleases).toContain(true);
  });
});
